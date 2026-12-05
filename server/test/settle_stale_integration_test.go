package test_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/minipay/minipay/internal/ledger"
	"github.com/minipay/minipay/internal/platform"
	"github.com/minipay/minipay/internal/platform/db"
	"github.com/minipay/minipay/internal/processor"
)

func TestAdminSettleStalePayments(t *testing.T) {
	pool, queries, merchant, _, _ := setupTestEnvironment(t)
	ctx := context.Background()

	// 1. Create a payment that should fail (amount ending in 99)
	failPayID := platform.NewID(platform.PrefixPayment)
	_, err := queries.CreatePayment(ctx, db.CreatePaymentParams{
		ID:         failPayID,
		MerchantID: merchant.ID,
		Amount:     1999,
		Currency:   "usd",
		Status:     "processing",
		Processor:  "simulator",
		Metadata:   []byte("{}"),
	})
	if err != nil {
		t.Fatalf("failed to create fail payment: %v", err)
	}

	// 2. Create a payment that should succeed (amount ending in 00)
	succPayID := platform.NewID(platform.PrefixPayment)
	_, err = queries.CreatePayment(ctx, db.CreatePaymentParams{
		ID:         succPayID,
		MerchantID: merchant.ID,
		Amount:     2500,
		Currency:   "usd",
		Status:     "processing",
		Processor:  "simulator",
		Metadata:   []byte("{}"),
	})
	if err != nil {
		t.Fatalf("failed to create succ payment: %v", err)
	}

	// Also enqueue dummy outbox events for them to ensure settle-stale marks them processed
	_, _ = queries.CreateOutboxEvent(ctx, db.CreateOutboxEventParams{
		MerchantID:  merchant.ID,
		AggregateID: failPayID,
		Type:        "payment.process",
		Payload:     []byte(`{"payment_id":"` + failPayID + `"}`),
	})
	_, _ = queries.CreateOutboxEvent(ctx, db.CreateOutboxEventParams{
		MerchantID:  merchant.ID,
		AggregateID: succPayID,
		Type:        "payment.process",
		Payload:     []byte(`{"payment_id":"` + succPayID + `"}`),
	})

	// 3. Execute settle-stale logic
	stalePayments, err := queries.ListPaymentsByStatus(ctx, "processing")
	if err != nil {
		t.Fatalf("failed to query processing payments: %v", err)
	}

	psp := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        0,
		MinDelay:         0,
		MaxDelay:         0,
	})
	ledgerService := ledger.NewService(queries)

	for _, p := range stalePayments {
		if p.ID != failPayID && p.ID != succPayID {
			continue
		}

		chargeRes, chargeErr := psp.Charge(ctx, processor.ChargeRequest{
			PaymentID: p.ID,
			Amount:    p.Amount,
			Currency:  p.Currency,
		})
		if chargeErr != nil {
			t.Fatalf("unexpected charge error: %v", chargeErr)
		}

		err = platform.WithTx(ctx, pool, func(tx pgx.Tx) error {
			txQueries := queries.WithTx(tx)
			if chargeRes.Success {
				_, err = txQueries.UpdatePaymentStatus(ctx, db.UpdatePaymentStatusParams{
					ID:           p.ID,
					FromStatus:   "processing",
					ToStatus:     "succeeded",
					ProcessorRef: pgtype.Text{String: chargeRes.ProcessorRef, Valid: true},
				})
				if err != nil {
					return fmt.Errorf("failed to update payment to succeeded: %w", err)
				}

				return ledgerService.PostCapture(ctx, txQueries, p.ID, p.MerchantID, p.Currency, p.Amount)
			}

			_, err = txQueries.UpdatePaymentStatus(ctx, db.UpdatePaymentStatusParams{
				ID:          p.ID,
				FromStatus:  "processing",
				ToStatus:    "failed",
				FailureCode: pgtype.Text{String: chargeRes.FailureCode, Valid: true},
			})
			return err
		})
		if err != nil {
			t.Fatalf("failed to settle payment: %v", err)
		}

		_ = queries.MarkOutboxProcessedByAggregate(ctx, p.ID)
	}

	// 4. Verify outcomes
	pFail, err := queries.GetPaymentByID(ctx, db.GetPaymentByIDParams{ID: failPayID, MerchantID: merchant.ID})
	if err != nil {
		t.Fatalf("failed to get failed payment: %v", err)
	}
	if pFail.Status != "failed" || pFail.FailureCode.String != "card_declined" {
		t.Errorf("expected status=failed, failure_code=card_declined; got status=%s, code=%s", pFail.Status, pFail.FailureCode.String)
	}

	pSucc, err := queries.GetPaymentByID(ctx, db.GetPaymentByIDParams{ID: succPayID, MerchantID: merchant.ID})
	if err != nil {
		t.Fatalf("failed to get succeeded payment: %v", err)
	}
	if pSucc.Status != "succeeded" {
		t.Errorf("expected status=succeeded; got %s", pSucc.Status)
	}

	// 5. Invariant check: failed payment has NO ledger entries
	var failEntriesCount int
	err = pool.QueryRow(ctx, "SELECT COUNT(*) FROM ledger_entries e JOIN ledger_transactions t ON e.transaction_id = t.id WHERE t.payment_id = $1", failPayID).Scan(&failEntriesCount)
	if err != nil {
		t.Fatalf("failed to count ledger entries for failed payment: %v", err)
	}
	if failEntriesCount != 0 {
		t.Errorf("expected 0 ledger entries for failed payment, got %d", failEntriesCount)
	}

	// Succeeded payment has balanced ledger entries
	var succSum int64
	err = pool.QueryRow(ctx, "SELECT COALESCE(SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END), 0) FROM ledger_entries e JOIN ledger_transactions t ON e.transaction_id = t.id WHERE t.payment_id = $1", succPayID).Scan(&succSum)
	if err != nil {
		t.Fatalf("failed to sum ledger entries: %v", err)
	}
	if succSum != 0 {
		t.Errorf("expected ledger entry balance 0, got %d", succSum)
	}

	// Verify global ledger invariant
	violations, err := ledgerService.CheckInvariants(ctx)
	if err != nil {
		t.Fatalf("invariant check error: %v", err)
	}
	if len(violations) > 0 {
		t.Fatalf("expected 0 ledger violations, got %d: %+v", len(violations), violations)
	}
}
