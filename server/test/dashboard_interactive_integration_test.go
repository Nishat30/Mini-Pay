package test_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/minipay/minipay/internal/api"
	"github.com/minipay/minipay/internal/ledger"
	"github.com/minipay/minipay/internal/outbox"
	"github.com/minipay/minipay/internal/platform"
	"github.com/minipay/minipay/internal/platform/db"
	"github.com/minipay/minipay/internal/processor"
)

func TestInteractiveDashboardAndSettlementIntegration(t *testing.T) {
	pool, queries, merchant, apiKey, ts := setupTestEnvironment(t)
	ctx := context.Background()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	// 1. Create a payment that succeeds (amount ending in 00, e.g. 2500)
	key1 := fmt.Sprintf("idemp_succ_%d", time.Now().UnixNano())
	req1, _ := http.NewRequest("POST", ts.URL+"/v1/payments", bytes.NewReader([]byte(`{"amount":2500,"currency":"usd"}`)))
	req1.Header.Set("Authorization", "Bearer "+apiKey)
	req1.Header.Set("Idempotency-Key", key1)
	resp1, err := http.DefaultClient.Do(req1)
	if err != nil {
		t.Fatalf("failed to create payment 1: %v", err)
	}
	defer resp1.Body.Close()
	if resp1.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d", resp1.StatusCode)
	}
	var p1 api.PaymentResponse
	_ = json.NewDecoder(resp1.Body).Decode(&p1)

	// 2. Create a payment that fails with card_declined (amount ending in 99, e.g. 1999)
	key2 := fmt.Sprintf("idemp_fail_%d", time.Now().UnixNano())
	req2, _ := http.NewRequest("POST", ts.URL+"/v1/payments", bytes.NewReader([]byte(`{"amount":1999,"currency":"usd"}`)))
	req2.Header.Set("Authorization", "Bearer "+apiKey)
	req2.Header.Set("Idempotency-Key", key2)
	resp2, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatalf("failed to create payment 2: %v", err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d", resp2.StatusCode)
	}
	var p2 api.PaymentResponse
	_ = json.NewDecoder(resp2.Body).Decode(&p2)

	// 3. Create a high-amount payment ($600.00 = 60000 cents) that lands in requires_review
	key3 := fmt.Sprintf("idemp_risk_%d", time.Now().UnixNano())
	req3, _ := http.NewRequest("POST", ts.URL+"/v1/payments", bytes.NewReader([]byte(`{"amount":60000,"currency":"usd"}`)))
	req3.Header.Set("Authorization", "Bearer "+apiKey)
	req3.Header.Set("Idempotency-Key", key3)
	resp3, err := http.DefaultClient.Do(req3)
	if err != nil {
		t.Fatalf("failed to create payment 3: %v", err)
	}
	defer resp3.Body.Close()
	if resp3.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d", resp3.StatusCode)
	}
	var p3 api.PaymentResponse
	_ = json.NewDecoder(resp3.Body).Decode(&p3)
	if p3.Status != "requires_review" {
		t.Fatalf("expected payment 3 to be in requires_review, got %s", p3.Status)
	}

	// 4. Process outbox worker to settle processing payments (p1 and p2)
	ledgerService := ledger.NewService(queries)
	psp := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        0,
		MinDelay:         0,
		MaxDelay:         0,
	})
	worker := outbox.NewWorker(pool, queries, ledgerService, psp, platform.RealClock{}, logger)

	for i := 0; i < 5; i++ {
		_, _ = worker.ProcessBatch(ctx)
	}

	// 5. Verify states after worker settlement
	pay1, err := queries.GetPaymentByID(ctx, db.GetPaymentByIDParams{ID: p1.ID, MerchantID: merchant.ID})
	if err != nil || pay1.Status != "succeeded" {
		t.Fatalf("expected pay1 to be succeeded, got status=%s, err=%v", pay1.Status, err)
	}
	pay2, err := queries.GetPaymentByID(ctx, db.GetPaymentByIDParams{ID: p2.ID, MerchantID: merchant.ID})
	if err != nil || pay2.Status != "failed" || pay2.FailureCode.String != "card_declined" {
		t.Fatalf("expected pay2 to be failed with card_declined, got status=%s, code=%s, err=%v", pay2.Status, pay2.FailureCode.String, err)
	}

	// 6. Assert ledger invariant: succeeded payment has balanced entries, failed payment has zero entries
	var pay1EntriesCount int
	_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM ledger_entries e JOIN ledger_transactions t ON e.transaction_id = t.id WHERE t.payment_id = $1", pay1.ID).Scan(&pay1EntriesCount)
	if pay1EntriesCount == 0 {
		t.Fatalf("expected ledger entries for succeeded payment, got 0")
	}

	var pay2EntriesCount int
	_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM ledger_entries e JOIN ledger_transactions t ON e.transaction_id = t.id WHERE t.payment_id = $1", pay2.ID).Scan(&pay2EntriesCount)
	if pay2EntriesCount != 0 {
		t.Fatalf("expected 0 ledger entries for failed payment, got %d", pay2EntriesCount)
	}

	violations, err := ledgerService.CheckInvariants(ctx)
	if err != nil || len(violations) > 0 {
		t.Fatalf("ledger invariants violated: count=%d, err=%v", len(violations), err)
	}

	// 7. Verify outbox events emitted
	var succEventCount int
	_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM outbox_events WHERE aggregate_id = $1 AND type = 'payment.succeeded'", pay1.ID).Scan(&succEventCount)
	if succEventCount != 1 {
		t.Errorf("expected 1 payment.succeeded event for pay1, got %d", succEventCount)
	}

	var failEventCount int
	_ = pool.QueryRow(ctx, "SELECT COUNT(*) FROM outbox_events WHERE aggregate_id = $1 AND type = 'payment.failed'", pay2.ID).Scan(&failEventCount)
	if failEventCount != 1 {
		t.Errorf("expected 1 payment.failed event for pay2, got %d", failEventCount)
	}

	// 8. Test SearchPaymentsAdmin query
	searchResults, err := queries.SearchPaymentsAdmin(ctx, db.SearchPaymentsAdminParams{
		Limit:      10,
		Status:     pgtype.Text{String: "succeeded", Valid: true},
		MerchantID: pgtype.Text{String: merchant.ID, Valid: true},
		Search:     pgtype.Text{Valid: false},
	})
	if err != nil || len(searchResults) == 0 {
		t.Fatalf("SearchPaymentsAdmin failed: err=%v, count=%d", err, len(searchResults))
	}

	// 9. Test Payment Detail Queries:
	events, err := queries.ListPaymentEventsByPaymentID(ctx, pay1.ID)
	if err != nil || len(events) == 0 {
		t.Fatalf("ListPaymentEventsByPaymentID failed: err=%v, count=%d", err, len(events))
	}

	ledgerEntries, err := queries.ListLedgerEntriesForPayment(ctx, pay1.ID)
	if err != nil || len(ledgerEntries) == 0 {
		t.Fatalf("ListLedgerEntriesForPayment failed: err=%v, count=%d", err, len(ledgerEntries))
	}

	idempKeyRow, err := queries.GetIdempotencyKeyByPaymentID(ctx, pay1.ID)
	if err != nil || idempKeyRow.Key != key1 {
		t.Fatalf("GetIdempotencyKeyByPaymentID failed: err=%v, key=%s", err, idempKeyRow.Key)
	}

	// 10. Test Concurrent Retry Storm against PaymentsHandler:
	paymentsHandler := api.NewPaymentsHandler(pool, queries)
	const concurrentAttempts = 3
	stormKey := fmt.Sprintf("storm_interactive_%d", time.Now().UnixNano())
	bodyBytes := []byte(`{"amount":3000,"currency":"usd"}`)

	var stormWG sync.WaitGroup
	stormResults := make([]int, concurrentAttempts)
	stormReplays := make([]bool, concurrentAttempts)

	for i := 0; i < concurrentAttempts; i++ {
		stormWG.Add(1)
		go func(idx int) {
			defer stormWG.Done()
			req := httptest.NewRequest("POST", "/v1/payments", bytes.NewReader(bodyBytes))
			req.Header.Set("Idempotency-Key", stormKey)
			req.Header.Set("Content-Type", "application/json")
			req = req.WithContext(api.ContextWithMerchant(req.Context(), merchant))

			rec := httptest.NewRecorder()
			paymentsHandler.CreatePayment(rec, req)

			stormResults[idx] = rec.Code
			stormReplays[idx] = rec.Header().Get("Idempotent-Replayed") == "true"
		}(i)
	}
	stormWG.Wait()

	created := 0
	replayed := 0
	for i := 0; i < concurrentAttempts; i++ {
		if stormResults[i] == http.StatusCreated {
			if stormReplays[i] {
				replayed++
			} else {
				created++
			}
		}
	}
	if created != 1 || replayed != concurrentAttempts-1 {
		t.Fatalf("expected exactly 1 created and %d replays, got created=%d, replayed=%d", concurrentAttempts-1, created, replayed)
	}

	// 11. Test Webhook Retry Query:
	outboxEvent, err := queries.CreateOutboxEvent(ctx, db.CreateOutboxEventParams{
		MerchantID:  merchant.ID,
		AggregateID: pay1.ID,
		Type:        "payment.test_delivery",
		Payload:     []byte(`{}`),
	})
	if err != nil {
		t.Fatalf("failed to create outbox event: %v", err)
	}

	deliveryID := platform.NewID(platform.PrefixWebhookDelivery)
	_, err = queries.CreateWebhookDelivery(ctx, db.CreateWebhookDeliveryParams{
		ID:         deliveryID,
		MerchantID: merchant.ID,
		EventID:    outboxEvent.ID,
	})
	if err != nil {
		t.Fatalf("failed to create webhook delivery: %v", err)
	}
	_ = queries.UpdateDeliveryFailure(ctx, db.UpdateDeliveryFailureParams{
		ID:            deliveryID,
		State:         "dead",
		NextAttemptAt: pgtype.Timestamptz{Time: time.Now().Add(-1 * time.Hour), Valid: true},
		LastStatus:    pgtype.Int4{Int32: 500, Valid: true},
		LastError:     pgtype.Text{String: "Internal Server Error", Valid: true},
	})
	retriedDelivery, err := queries.RetryWebhookDelivery(ctx, deliveryID)
	if err != nil || retriedDelivery.State != "pending" || retriedDelivery.Attempts != 0 {
		t.Fatalf("RetryWebhookDelivery failed: state=%s, attempts=%d, err=%v", retriedDelivery.State, retriedDelivery.Attempts, err)
	}
}
