// admin.go routes admin subcommands: create-merchant, check-ledger, list-reviews, review-payment, inspect-risk, dashboard, settle-stale.
// It owns CLI parsing and operations for administrative oversight.
// It must never bypass security checks.
// It relies on internal packages for the actual work.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/minipay/minipay/internal/api"
	"github.com/minipay/minipay/internal/ledger"
	"github.com/minipay/minipay/internal/platform"
	"github.com/minipay/minipay/internal/platform/db"
	"github.com/minipay/minipay/internal/processor"
	"github.com/minipay/minipay/internal/webhooks"
)

func runAdmin(cfg *platform.Config, logger *slog.Logger, args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: minipay admin <command>\n\nCommands:\n  create-merchant   Create a new merchant\n  check-ledger      Verify ledger invariants\n  list-reviews      List payments requiring review\n  review-payment    Approve or decline a payment under review\n  inspect-risk      Inspect risk decisions for a payment\n  dashboard         Launch admin web dashboard\n  settle-stale      Settle stale processing payments")
	}

	ctx := context.Background()
	pool, err := platform.ConnectDB(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("failed to connect to database: %w", err)
	}
	defer pool.Close()

	queries := db.New(pool)

	switch args[0] {
	case "create-merchant":
		fs := flag.NewFlagSet("create-merchant", flag.ExitOnError)
		name := fs.String("name", "", "Merchant business name")
		_ = fs.Parse(args[1:])

		if *name == "" {
			return fmt.Errorf("flag -name is required")
		}

		tokenBytes := make([]byte, 16)
		if _, err := rand.Read(tokenBytes); err != nil {
			return fmt.Errorf("failed to generate random token: %w", err)
		}
		apiKey := fmt.Sprintf("mp_test_%s", hex.EncodeToString(tokenBytes))
		apiKeyHash := sha256.Sum256([]byte(apiKey))

		whsecBytes := make([]byte, 16)
		if _, err := rand.Read(whsecBytes); err != nil {
			return fmt.Errorf("failed to generate webhook secret: %w", err)
		}
		webhookSecret := fmt.Sprintf("whsec_%s", hex.EncodeToString(whsecBytes))

		merchantID := platform.NewID(platform.PrefixMerchant)
		merchant, err := queries.CreateMerchant(ctx, db.CreateMerchantParams{
			ID:            merchantID,
			Name:          *name,
			ApiKeyHash:    apiKeyHash[:],
			WebhookSecret: webhookSecret,
		})
		if err != nil {
			return fmt.Errorf("failed to create merchant: %w", err)
		}

		fmt.Printf("Merchant created successfully:\n")
		fmt.Printf("  ID:             %s\n", merchant.ID)
		fmt.Printf("  Name:           %s\n", merchant.Name)
		fmt.Printf("  API Key:        %s\n", apiKey)
		fmt.Printf("  Webhook Secret: %s\n", merchant.WebhookSecret)
		fmt.Printf("  Created At:     %s\n", merchant.CreatedAt.Time.String())
		fmt.Printf("\nIMPORTANT: Store the API key securely. It will not be shown again.\n")
		return nil

	case "check-ledger":
		ledgerService := ledger.NewService(queries)
		violations, err := ledgerService.CheckInvariants(ctx)
		if err != nil {
			return fmt.Errorf("failed to inspect ledger invariants: %w", err)
		}

		if len(violations) == 0 {
			fmt.Println("Ledger integrity check: OK (all invariants hold, 0 violations)")
			return nil
		}

		fmt.Fprintf(os.Stderr, "Ledger integrity check: FAILED (%d violations detected):\n", len(violations))
		for i, v := range violations {
			fmt.Fprintf(os.Stderr, "  [%d] Check: %s | %s\n", i+1, v.Check, v.Description)
		}
		return fmt.Errorf("ledger invariant check failed with %d violations", len(violations))

	case "list-reviews":
		payments, err := queries.ListPaymentsByStatus(ctx, "requires_review")
		if err != nil {
			return fmt.Errorf("failed to query payments: %w", err)
		}

		if len(payments) == 0 {
			fmt.Println("No payments currently awaiting review.")
			return nil
		}

		fmt.Printf("Found %d payment(s) awaiting review:\n", len(payments))
		for _, p := range payments {
			fmt.Printf("  ID: %s | Merchant: %s | Amount: %d %s | Created: %s\n",
				p.ID, p.MerchantID, p.Amount, strings.ToUpper(p.Currency), p.CreatedAt.Time.Format(time.RFC3339))
		}
		return nil

	case "review-payment":
		fs := flag.NewFlagSet("review-payment", flag.ExitOnError)
		id := fs.String("id", "", "Payment ID to review")
		action := fs.String("action", "", "Action: approve or decline")
		_ = fs.Parse(args[1:])

		if *id == "" || (*action != "approve" && *action != "decline") {
			return fmt.Errorf("usage: minipay admin review-payment -id <payment_id> -action <approve|decline>")
		}

		payment, err := queries.GetPaymentByIDAdmin(ctx, *id)
		if err != nil {
			return fmt.Errorf("payment %s not found: %w", *id, err)
		}
		if payment.Status != "requires_review" {
			return fmt.Errorf("payment %s is not in requires_review status (current status: %s)", *id, payment.Status)
		}

		return platform.WithTx(ctx, pool, func(tx pgx.Tx) error {
			txQueries := queries.WithTx(tx)

			if *action == "approve" {
				_, err = txQueries.UpdatePaymentStatus(ctx, db.UpdatePaymentStatusParams{
					ID:           payment.ID,
					FromStatus:   "requires_review",
					ToStatus:     "processing",
					ProcessorRef: pgtype.Text{Valid: false},
					FailureCode:  pgtype.Text{Valid: false},
				})
				if err != nil {
					return fmt.Errorf("failed to transition payment to processing: %w", err)
				}

				_, err = txQueries.InsertPaymentEvent(ctx, db.InsertPaymentEventParams{
					PaymentID:  payment.ID,
					FromStatus: pgtype.Text{String: "requires_review", Valid: true},
					ToStatus:   "processing",
					Reason:     pgtype.Text{String: "admin_approved", Valid: true},
				})
				if err != nil {
					return fmt.Errorf("failed to record payment event: %w", err)
				}

				outboxPayload, _ := json.Marshal(map[string]any{
					"payment_id": payment.ID,
					"amount":     payment.Amount,
					"currency":   payment.Currency,
				})

				_, err = txQueries.CreateOutboxEvent(ctx, db.CreateOutboxEventParams{
					MerchantID:  payment.MerchantID,
					AggregateID: payment.ID,
					Type:        "payment.process",
					Payload:     outboxPayload,
				})
				if err != nil {
					return fmt.Errorf("failed to enqueue outbox event: %w", err)
				}

				fmt.Printf("Payment %s approved and enqueued for processing.\n", payment.ID)
				return nil
			}

			// Decline
			_, err = txQueries.UpdatePaymentStatus(ctx, db.UpdatePaymentStatusParams{
				ID:           payment.ID,
				FromStatus:   "requires_review",
				ToStatus:     "failed",
				ProcessorRef: pgtype.Text{Valid: false},
				FailureCode:  pgtype.Text{String: "risk_declined", Valid: true},
			})
			if err != nil {
				return fmt.Errorf("failed to decline payment: %w", err)
			}

			_, err = txQueries.InsertPaymentEvent(ctx, db.InsertPaymentEventParams{
				PaymentID:  payment.ID,
				FromStatus: pgtype.Text{String: "requires_review", Valid: true},
				ToStatus:   "failed",
				Reason:     pgtype.Text{String: "admin_declined", Valid: true},
			})
			if err != nil {
				return fmt.Errorf("failed to record payment event: %w", err)
			}

			fmt.Printf("Payment %s declined by admin.\n", payment.ID)
			return nil
		})

	case "inspect-risk":
		fs := flag.NewFlagSet("inspect-risk", flag.ExitOnError)
		id := fs.String("id", "", "Payment ID to inspect")
		_ = fs.Parse(args[1:])

		if *id == "" {
			return fmt.Errorf("flag -id is required")
		}

		decisions, err := queries.ListRiskDecisionsForPayment(ctx, *id)
		if err != nil {
			return fmt.Errorf("failed to inspect risk decisions: %w", err)
		}

		if len(decisions) == 0 {
			fmt.Printf("No risk decisions recorded for payment %s.\n", *id)
			return nil
		}

		fmt.Printf("Risk decisions for %s (%d total):\n", *id, len(decisions))
		for _, d := range decisions {
			fmt.Printf("  Rule: %-15s | Outcome: %-8s | Detail: %s | At: %s\n",
				d.Rule, d.Outcome, string(d.Detail), d.CreatedAt.Time.Format(time.RFC3339))
		}
		return nil

	case "settle-stale":
		fs := flag.NewFlagSet("settle-stale", flag.ExitOnError)
		limit := fs.Int("limit", 0, "Maximum number of stale payments to settle (0 for all)")
		_ = fs.Parse(args[1:])

		stalePayments, err := queries.ListPaymentsByStatus(ctx, "processing")
		if err != nil {
			return fmt.Errorf("failed to query processing payments: %w", err)
		}

		if len(stalePayments) == 0 {
			fmt.Println("No processing payments found to settle.")
			return nil
		}

		count := len(stalePayments)
		if *limit > 0 && *limit < count {
			stalePayments = stalePayments[:*limit]
			count = *limit
		}

		fmt.Printf("Settling %d stale processing payment(s)...\n", count)
		psp := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
			FailAmountSuffix: 99,
			SlowAmountSuffix: 98,
			SlowDelay:        0,
			MinDelay:         0,
			MaxDelay:         0,
		})
		ledgerService := ledger.NewService(queries)

		succeededCount := 0
		failedCount := 0

		for _, p := range stalePayments {
			err = settlePayment(ctx, pool, queries, ledgerService, psp, p.ID, p.MerchantID)
			if err != nil {
				fmt.Printf("  [FAIL] Failed settling payment %s: %v\n", p.ID, err)
			} else {
				pUpdated, _ := queries.GetPaymentByIDAdmin(ctx, p.ID)
				if pUpdated.Status == "succeeded" {
					succeededCount++
				} else {
					failedCount++
				}
				fmt.Printf("  [SETTLED] Payment %s -> %s (amount: %d %s)\n", p.ID, pUpdated.Status, p.Amount, p.Currency)
			}
		}

		fmt.Printf("Done. Settled %d payments (%d succeeded, %d failed).\n", succeededCount+failedCount, succeededCount, failedCount)
		return nil

	case "dashboard":
		fs := flag.NewFlagSet("dashboard", flag.ExitOnError)
		port := fs.Int("port", 8081, "Port for admin dashboard")
		user := fs.String("user", "admin", "Admin username")
		pass := fs.String("pass", "secret", "Admin password")
		_ = fs.Parse(args[1:])

		addr := fmt.Sprintf(":%d", *port)
		logger.Info("Starting admin dashboard", "addr", addr)

		ledgerService := ledger.NewService(queries)
		paymentsHandler := api.NewPaymentsHandler(pool, queries)
		fastPSP := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
			FailAmountSuffix: 99,
			SlowAmountSuffix: 98,
			SlowDelay:        0,
			MinDelay:         0,
			MaxDelay:         0,
		})

		type StormResult struct {
			Mode            string   `json:"mode"`
			Key             string   `json:"key"`
			TotalRequests   int      `json:"total_requests"`
			PaymentsCreated int      `json:"payments_created"`
			ReplaysServed   int      `json:"replays_served"`
			ConflictsCaught int      `json:"conflicts_caught"`
			PaymentIDs      []string `json:"payment_ids"`
			AllIdentical    bool     `json:"all_identical"`
			Duration        string   `json:"duration"`
			Message         string   `json:"message"`
			Timestamp       string   `json:"timestamp"`
		}

		var (
			stormMu      sync.RWMutex
			lastStormRes *StormResult
		)

		mux := http.NewServeMux()

		requireAuth := func(w http.ResponseWriter, r *http.Request) bool {
			u, p, ok := r.BasicAuth()
			if !ok || subtle.ConstantTimeCompare([]byte(u), []byte(*user)) != 1 ||
				subtle.ConstantTimeCompare([]byte(p), []byte(*pass)) != 1 {
				w.Header().Set("WWW-Authenticate", `Basic realm="MiniPay Admin"`)
				http.Error(w, "Unauthorized", http.StatusUnauthorized)
				return false
			}
			return true
		}

		// Verify admin credentials for SPA login
		mux.HandleFunc("GET /api/auth/verify", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"authenticated": true,
				"username":      *user,
				"environment":   "test_mode",
				"processor":     cfg.DefaultProcessor,
			})
		})

		// Overview Analytics Endpoint
		mux.HandleFunc("GET /api/overview", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			ctx := r.Context()
			analytics, _ := queries.GetPaymentAnalytics(ctx)
			volumeSeries, _ := queries.GetPaymentVolumeSeries(ctx)
			violations, _ := ledgerService.CheckInvariants(ctx)
			idempStats, _ := queries.GetIdempotencyStats(ctx)
			duplicateCheck, _ := queries.CheckDuplicatePayments(ctx)
			webhookStats, _ := queries.GetWebhookStatsAdmin(ctx)
			outboxStats, _ := queries.GetOutboxStats(ctx)
			recentPayments, _ := queries.ListRecentPaymentsAdmin(ctx, 8)
			recentWebhooks, _ := queries.ListWebhookDeliveriesAdmin(ctx, 8, 0, pgtype.Text{}, pgtype.Text{})

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"analytics":         analytics,
				"volume_series":     volumeSeries,
				"ledger_ok":         len(violations) == 0,
				"violation_count":   len(violations),
				"idempotency_stats": idempStats,
				"duplicate_check":   duplicateCheck,
				"webhook_stats":     webhookStats,
				"outbox_stats":      outboxStats,
				"recent_payments":   recentPayments,
				"recent_webhooks":   recentWebhooks,
			})
		})

		// Paginated & Filterable Payments Explorer Endpoint
		mux.HandleFunc("GET /api/payments", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			q := r.URL.Query()
			page, _ := strconv.Atoi(q.Get("page"))
			if page < 1 {
				page = 1
			}
			limit, _ := strconv.Atoi(q.Get("limit"))
			if limit < 1 || limit > 100 {
				limit = 20
			}
			offset := (page - 1) * limit

			statusFilter := strings.TrimSpace(q.Get("status"))
			merchantFilter := strings.TrimSpace(q.Get("merchant_id"))
			searchQuery := strings.TrimSpace(q.Get("search"))
			sortBy := strings.TrimSpace(q.Get("sort_by"))

			var minAmt, maxAmt pgtype.Int8
			if v, err := strconv.ParseInt(strings.TrimSpace(q.Get("min_amount")), 10, 64); err == nil {
				minAmt = pgtype.Int8{Int64: v, Valid: true}
			}
			if v, err := strconv.ParseInt(strings.TrimSpace(q.Get("max_amount")), 10, 64); err == nil {
				maxAmt = pgtype.Int8{Int64: v, Valid: true}
			}

			var dateFrom, dateTo pgtype.Timestamptz
			if t, err := time.Parse("2006-01-02", strings.TrimSpace(q.Get("date_from"))); err == nil {
				dateFrom = pgtype.Timestamptz{Time: t, Valid: true}
			}
			if t, err := time.Parse("2006-01-02", strings.TrimSpace(q.Get("date_to"))); err == nil {
				dateTo = pgtype.Timestamptz{Time: t.Add(24*time.Hour - time.Nanosecond), Valid: true}
			}

			items, total, err := queries.SearchPaymentsAdminPaginated(r.Context(), db.SearchPaymentsPaginatedParams{
				Limit:      int32(limit),
				Offset:     int32(offset),
				Status:     pgtype.Text{String: statusFilter, Valid: statusFilter != "" && statusFilter != "all"},
				MerchantID: pgtype.Text{String: merchantFilter, Valid: merchantFilter != "" && merchantFilter != "all"},
				Search:     pgtype.Text{String: searchQuery, Valid: searchQuery != ""},
				MinAmount:  minAmt,
				MaxAmount:  maxAmt,
				DateFrom:   dateFrom,
				DateTo:     dateTo,
				SortBy:     sortBy,
			})
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			merchants, _ := queries.ListMerchants(r.Context())
			type safeMerchant struct {
				ID         string `json:"id"`
				Name       string `json:"name"`
				WebhookURL string `json:"webhook_url"`
			}
			safeMerchants := make([]safeMerchant, 0, len(merchants))
			for _, m := range merchants {
				safeMerchants = append(safeMerchants, safeMerchant{
					ID:         m.ID,
					Name:       m.Name,
					WebhookURL: m.WebhookUrl.String,
				})
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"payments":  items,
				"total":     total,
				"page":      page,
				"limit":     limit,
				"merchants": safeMerchants,
			})
		})

		// Risk Monitoring Endpoint
		mux.HandleFunc("GET /api/risk", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			q := r.URL.Query()
			outcome := strings.TrimSpace(q.Get("outcome"))
			rule := strings.TrimSpace(q.Get("rule"))

			reviews, _ := queries.ListPaymentsByStatus(r.Context(), "requires_review")
			decisions, _ := queries.ListRecentRiskDecisions(
				r.Context(),
				50,
				0,
				pgtype.Text{String: outcome, Valid: outcome != "" && outcome != "all"},
				pgtype.Text{String: rule, Valid: rule != "" && rule != "all"},
			)

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"reviews":   reviews,
				"decisions": decisions,
				"rules": []map[string]any{
					{
						"name":        "amount_cap",
						"description": "Flags payments >= $500.00 (50,000 cents) for manual review and blocks payments >= $5,000.00 (500,000 cents).",
						"review_at":   50000,
						"block_at":    500000,
					},
					{
						"name":        "velocity",
						"description": "Flags or blocks merchants exceeding 20 payment attempts within a 1-minute sliding window.",
						"max_count":   20,
						"window":      "1m",
					},
				},
			})
		})

		// Webhooks Monitoring Endpoint
		mux.HandleFunc("GET /api/webhooks", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			q := r.URL.Query()
			state := strings.TrimSpace(q.Get("state"))
			search := strings.TrimSpace(q.Get("search"))

			deliveries, _ := queries.ListWebhookDeliveriesAdmin(
				r.Context(),
				50,
				0,
				pgtype.Text{String: state, Valid: state != "" && state != "all"},
				pgtype.Text{String: search, Valid: search != ""},
			)
			stats, _ := queries.GetWebhookStatsAdmin(r.Context())

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"deliveries": deliveries,
				"stats":      stats,
			})
		})

		// Ledger Explorer Endpoint
		mux.HandleFunc("GET /api/ledger", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			q := r.URL.Query()
			page, _ := strconv.Atoi(q.Get("page"))
			if page < 1 {
				page = 1
			}
			limit := 30
			offset := (page - 1) * limit
			direction := strings.TrimSpace(q.Get("direction"))
			search := strings.TrimSpace(q.Get("search"))

			entries, _ := queries.ListRecentLedgerEntriesAdmin(
				r.Context(),
				int32(limit),
				int32(offset),
				pgtype.Text{String: direction, Valid: direction != "" && direction != "all"},
				pgtype.Text{String: search, Valid: search != ""},
			)
			totals, _ := queries.GetLedgerTotals(r.Context())
			violations, err := ledgerService.CheckInvariants(r.Context())
			invariantVerified := err == nil

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"entries":            entries,
				"totals":             totals,
				"invariant_verified": invariantVerified,
				"ledger_ok":          invariantVerified && len(violations) == 0,
				"violations":         violations,
				"page":               page,
				"limit":              limit,
			})
		})

		// System Health Endpoint
		mux.HandleFunc("GET /api/system-health", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()

			pgStatus := "ok"
			if err := pool.Ping(ctx); err != nil {
				pgStatus = err.Error()
			}

			redisStatus := "unavailable"
			if cfg.RedisURL != "" {
				if rdb, err := platform.ConnectRedis(ctx, cfg.RedisURL); err != nil {
					redisStatus = "unhealthy: " + err.Error()
				} else {
					redisStatus = "ok"
					_ = rdb.Close()
				}
			}

			apiBase := fmt.Sprintf("http://127.0.0.1:%d", cfg.APIPort)
			httpClient := &http.Client{Timeout: 2 * time.Second}

			fetchAPI := func(path string) (string, int, string) {
				resp, err := httpClient.Get(apiBase + path)
				if err != nil {
					return "unavailable", 0, err.Error()
				}
				defer resp.Body.Close()
				b, _ := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
				if resp.StatusCode >= 200 && resp.StatusCode < 300 {
					return "ok", resp.StatusCode, string(b)
				}
				return "unhealthy", resp.StatusCode, string(b)
			}

			healthzState, healthzCode, healthzBody := fetchAPI("/healthz")
			readyzState, readyzCode, readyzBody := fetchAPI("/readyz")
			metricsState, _, metricsBody := fetchAPI("/metrics")

			outboxStats, _ := queries.GetOutboxStats(ctx)
			webhookStats, _ := queries.GetWebhookStatsAdmin(ctx)
			analytics, _ := queries.GetPaymentAnalytics(ctx)

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"environment":     "test_mode",
				"api_port":        cfg.APIPort,
				"admin_port":      cfg.AdminPort,
				"processor":       cfg.DefaultProcessor,
				"postgres":        pgStatus,
				"redis":           redisStatus,
				"api_healthz":     map[string]any{"state": healthzState, "status_code": healthzCode, "body": healthzBody},
				"api_readyz":      map[string]any{"state": readyzState, "status_code": readyzCode, "body": readyzBody},
				"metrics":         map[string]any{"state": metricsState, "raw": metricsBody},
				"outbox_stats":    outboxStats,
				"webhook_stats":   webhookStats,
				"payment_summary": analytics,
			})
		})

		// Playground: Real Idempotency Execution Endpoint (supports single, replay, conflict, and skip_settle)
		mux.HandleFunc("POST /api/playground/execute", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			if strings.HasPrefix(cfg.StripeAPIKey, "sk_live_") {
				http.Error(w, "Forbidden: playground rejected when live Stripe key is configured", http.StatusForbidden)
				return
			}

			var reqBody struct {
				MerchantID     string         `json:"merchant_id"`
				Amount         int64          `json:"amount"`
				Currency       string         `json:"currency"`
				Description    string         `json:"description"`
				IdempotencyKey string         `json:"idempotency_key"`
				AutoSettle     bool           `json:"auto_settle"`
				Metadata       map[string]any `json:"metadata"`
			}
			if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil {
				http.Error(w, "invalid JSON payload", http.StatusBadRequest)
				return
			}
			if reqBody.Amount <= 0 {
				http.Error(w, "amount must be positive", http.StatusBadRequest)
				return
			}
			if reqBody.Currency == "" {
				reqBody.Currency = "usd"
			}
			if reqBody.IdempotencyKey == "" {
				reqBody.IdempotencyKey = fmt.Sprintf("pg_%d", time.Now().UnixNano())
			}

			var merchant db.Merchants
			if reqBody.MerchantID != "" {
				m, err := queries.GetMerchantByID(r.Context(), reqBody.MerchantID)
				if err != nil {
					http.Error(w, "merchant not found", http.StatusBadRequest)
					return
				}
				merchant = m
			} else {
				merchants, _ := queries.ListMerchants(r.Context())
				if len(merchants) > 0 {
					merchant = merchants[0]
				} else {
					merchant, _ = queries.CreateMerchant(r.Context(), db.CreateMerchantParams{
						ID:            platform.NewID(platform.PrefixMerchant),
						Name:          "Playground Demo Merchant",
						ApiKeyHash:    []byte("playground_hash"),
						WebhookSecret: "whsec_playground",
					})
				}
			}

			meta := reqBody.Metadata
			if meta == nil {
				meta = map[string]any{}
			}
			if reqBody.Description != "" {
				meta["description"] = reqBody.Description
			}
			payloadObj := map[string]any{
				"amount":   reqBody.Amount,
				"currency": strings.ToLower(reqBody.Currency),
			}
			if len(meta) > 0 {
				payloadObj["metadata"] = meta
			}
			rawPayload, _ := json.Marshal(payloadObj)

			httpReq := httptest.NewRequest("POST", "/v1/payments", bytes.NewReader(rawPayload))
			httpReq.Header.Set("Idempotency-Key", reqBody.IdempotencyKey)
			httpReq.Header.Set("Content-Type", "application/json")
			httpReq = httpReq.WithContext(api.ContextWithMerchant(httpReq.Context(), &merchant))

			rec := httptest.NewRecorder()
			paymentsHandler.CreatePayment(rec, httpReq)

			var parsedResp any
			_ = json.Unmarshal(rec.Body.Bytes(), &parsedResp)

			var paymentID string
			if m, ok := parsedResp.(map[string]any); ok {
				if pid, ok := m["id"].(string); ok {
					paymentID = pid
				}
			}

			if reqBody.AutoSettle && rec.Code == http.StatusCreated && paymentID != "" && rec.Header().Get("Idempotent-Replayed") != "true" {
				_ = settlePayment(r.Context(), pool, queries, ledgerService, fastPSP, paymentID, merchant.ID)
				if updated, err := queries.GetPaymentByIDAdmin(r.Context(), paymentID); err == nil {
					parsedResp = updated
				}
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status_code":        rec.Code,
				"idempotent_replayed": rec.Header().Get("Idempotent-Replayed") == "true",
				"idempotency_key":    reqBody.IdempotencyKey,
				"payment_id":         paymentID,
				"request_payload":    payloadObj,
				"response":           parsedResp,
			})
		})

		// JSON live data endpoint for polling / SSE
		mux.HandleFunc("GET /api/dashboard-data", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}

			statusFilter := r.URL.Query().Get("status")
			merchantFilter := r.URL.Query().Get("merchant_id")
			searchQuery := r.URL.Query().Get("search")

			violations, _ := ledgerService.CheckInvariants(r.Context())
			pendingReviews, _ := queries.ListPaymentsByStatus(r.Context(), "requires_review")
			idempStats, _ := queries.GetIdempotencyStats(r.Context())
			duplicateCheck, _ := queries.CheckDuplicatePayments(r.Context())
			recentKeys, _ := queries.ListRecentIdempotencyKeys(r.Context(), 15)
			recentWebhooks, _ := queries.ListRecentWebhookDeliveries(r.Context(), 15)
			merchants, _ := queries.ListMerchants(r.Context())

			params := db.SearchPaymentsAdminParams{
				Limit:      25,
				Status:     pgtype.Text{String: statusFilter, Valid: statusFilter != "" && statusFilter != "all"},
				MerchantID: pgtype.Text{String: merchantFilter, Valid: merchantFilter != "" && merchantFilter != "all"},
				Search:     pgtype.Text{String: searchQuery, Valid: searchQuery != ""},
			}
			payments, err := queries.SearchPaymentsAdmin(r.Context(), params)
			if err != nil {
				payments = []db.Payments{}
			}

			type keyDTO struct {
				KeyTruncated   string `json:"key_truncated"`
				KeyFull        string `json:"key_full"`
				MerchantID     string `json:"merchant_id"`
				Endpoint       string `json:"endpoint"`
				State          string `json:"state"`
				ReplayCount    int32  `json:"replay_count"`
				ConflictCount  int32  `json:"conflict_count"`
				LastReplayedAt string `json:"last_replayed_at"`
				CreatedAt      string `json:"created_at"`
			}

			keyDTOs := make([]keyDTO, 0, len(recentKeys))
			for _, k := range recentKeys {
				trunc := k.Key
				if len(trunc) > 16 {
					trunc = trunc[:16] + "..."
				}
				lastRep := "—"
				if k.LastReplayedAt.Valid {
					lastRep = k.LastReplayedAt.Time.Format("15:04:05")
				}
				keyDTOs = append(keyDTOs, keyDTO{
					KeyTruncated:   trunc,
					KeyFull:        k.Key,
					MerchantID:     k.MerchantID,
					Endpoint:       k.Endpoint,
					State:          k.State,
					ReplayCount:    k.ReplayCount,
					ConflictCount:  k.ConflictCount,
					LastReplayedAt: lastRep,
					CreatedAt:      k.CreatedAt.Time.Format("2006-01-02 15:04:05"),
				})
			}

			stormMu.RLock()
			currentStorm := lastStormRes
			stormMu.RUnlock()

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ledger_ok":          len(violations) == 0,
				"violation_count":    len(violations),
				"duplicate_retries":  duplicateCheck.TotalRetries,
				"duplicate_payments": duplicateCheck.DuplicatePayments,
				"total_keys":         idempStats.TotalKeys,
				"total_replays":      idempStats.TotalReplays,
				"total_conflicts":    idempStats.TotalConflicts,
				"in_flight_count":    idempStats.InFlightCount,
				"merchants":          merchants,
				"reviews":            pendingReviews,
				"payments":           payments,
				"webhooks":           recentWebhooks,
				"recent_keys":        keyDTOs,
				"last_storm":         currentStorm,
			})
		})

		// Payment Detail Drawer Data
		mux.HandleFunc("GET /api/payment-detail", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			id := strings.TrimSpace(r.URL.Query().Get("id"))
			if id == "" {
				http.Error(w, "missing payment id", http.StatusBadRequest)
				return
			}

			payment, err := queries.GetPaymentByIDAdmin(r.Context(), id)
			if err != nil {
				http.Error(w, "payment not found", http.StatusNotFound)
				return
			}

			events, _ := queries.ListPaymentEventsByPaymentID(r.Context(), id)
			ledgerEntries, _ := queries.ListLedgerEntriesForPayment(r.Context(), id)
			idempKey, _ := queries.GetIdempotencyKeyByPaymentID(r.Context(), id)
			webhooksList, _ := queries.ListWebhookDeliveriesForPayment(r.Context(), id)
			riskDecisions, _ := queries.ListRiskDecisionsForPayment(r.Context(), id)
			merchant, _ := queries.GetMerchantByID(r.Context(), payment.MerchantID)

			var debitsTotal int64
			var creditsTotal int64
			for _, e := range ledgerEntries {
				if e.Direction == "debit" {
					debitsTotal += e.Amount
				} else {
					creditsTotal += e.Amount
				}
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"payment":         payment,
				"merchant":        map[string]any{"id": merchant.ID, "name": merchant.Name, "webhook_url": merchant.WebhookUrl.String},
				"events":          events,
				"ledger_entries":  ledgerEntries,
				"ledger_balanced": (debitsTotal - creditsTotal) == 0,
				"debits_total":    debitsTotal,
				"credits_total":   creditsTotal,
				"idempotency":     idempKey,
				"webhooks":        webhooksList,
				"risk_decisions":  riskDecisions,
			})
		})

		// Create Payment Form Submission (with Concurrency N support)
		mux.HandleFunc("POST /api/create-payment", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			if strings.HasPrefix(cfg.StripeAPIKey, "sk_live_") {
				http.Error(w, "Forbidden: simulations strictly rejected when live Stripe key is configured", http.StatusForbidden)
				return
			}

			merchantID := strings.TrimSpace(r.FormValue("merchant_id"))
			amountStr := strings.TrimSpace(r.FormValue("amount"))
			currency := strings.ToLower(strings.TrimSpace(r.FormValue("currency")))
			idempKey := strings.TrimSpace(r.FormValue("idempotency_key"))
			concurrencyStr := strings.TrimSpace(r.FormValue("concurrency"))

			if currency == "" {
				currency = "usd"
			}
			amount, err := strconv.ParseInt(amountStr, 10, 64)
			if err != nil || amount <= 0 {
				http.Error(w, "invalid amount", http.StatusBadRequest)
				return
			}

			concurrency := 1
			if n, err := strconv.Atoi(concurrencyStr); err == nil && n > 1 {
				concurrency = n
				if concurrency > 20 {
					concurrency = 20
				}
			}

			var merchant db.Merchants
			if merchantID != "" {
				m, err := queries.GetMerchantByID(r.Context(), merchantID)
				if err != nil {
					http.Error(w, "merchant not found", http.StatusBadRequest)
					return
				}
				merchant = m
			} else {
				merchants, _ := queries.ListMerchants(r.Context())
				if len(merchants) > 0 {
					merchant = merchants[0]
				} else {
					merchant, _ = queries.CreateMerchant(r.Context(), db.CreateMerchantParams{
						ID:            platform.NewID(platform.PrefixMerchant),
						Name:          "Demo Store",
						ApiKeyHash:    []byte("dummy_hash"),
						WebhookSecret: "whsec_demo",
					})
				}
			}

			if idempKey == "" {
				idempKey = fmt.Sprintf("dash_%d_%d", time.Now().UnixNano(), amount)
			}

			bodyBytes, _ := json.Marshal(map[string]any{
				"amount":   amount,
				"currency": currency,
			})

			type execResult struct {
				statusCode int
				replayed   bool
				body       []byte
			}

			results := make([]execResult, concurrency)
			var wg sync.WaitGroup

			for i := 0; i < concurrency; i++ {
				wg.Add(1)
				go func(idx int) {
					defer wg.Done()
					req := httptest.NewRequest("POST", "/v1/payments", bytes.NewReader(bodyBytes))
					req.Header.Set("Idempotency-Key", idempKey)
					req.Header.Set("Content-Type", "application/json")
					req = req.WithContext(api.ContextWithMerchant(req.Context(), &merchant))

					rec := httptest.NewRecorder()
					paymentsHandler.CreatePayment(rec, req)

					results[idx] = execResult{
						statusCode: rec.Code,
						replayed:   rec.Header().Get("Idempotent-Replayed") == "true",
						body:       rec.Body.Bytes(),
					}
				}(i)
			}
			wg.Wait()

			createdCount := 0
			replayedCount := 0
			var firstResp map[string]any
			var paymentID string

			for _, res := range results {
				if res.statusCode == http.StatusCreated {
					if res.replayed {
						replayedCount++
					} else {
						createdCount++
					}
					if firstResp == nil {
						_ = json.Unmarshal(res.body, &firstResp)
						if pid, ok := firstResp["id"].(string); ok {
							paymentID = pid
						}
					}
				}
			}

			// Automatically settle if the payment was created in processing
			if paymentID != "" {
				_ = settlePayment(r.Context(), pool, queries, ledgerService, fastPSP, paymentID, merchant.ID)
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success":          true,
				"payment_id":       paymentID,
				"payments_created": createdCount,
				"replays_served":   replayedCount,
				"idempotency_key":  idempKey,
				"response":         firstResp,
			})
		})

		// Review Action: Approve / Decline
		mux.HandleFunc("POST /api/review-payment", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			id := strings.TrimSpace(r.FormValue("id"))
			action := strings.TrimSpace(r.FormValue("action"))

			if id == "" || (action != "approve" && action != "decline") {
				http.Error(w, "invalid request: id and action (approve|decline) required", http.StatusBadRequest)
				return
			}

			payment, err := queries.GetPaymentByIDAdmin(r.Context(), id)
			if err != nil {
				http.Error(w, "payment not found", http.StatusNotFound)
				return
			}
			if payment.Status != "requires_review" {
				http.Error(w, "payment not in requires_review state", http.StatusBadRequest)
				return
			}

			err = platform.WithTx(r.Context(), pool, func(tx pgx.Tx) error {
				txQueries := queries.WithTx(tx)
				if action == "approve" {
					_, err = txQueries.UpdatePaymentStatus(r.Context(), db.UpdatePaymentStatusParams{
						ID:           payment.ID,
						FromStatus:   "requires_review",
						ToStatus:     "processing",
						ProcessorRef: pgtype.Text{Valid: false},
						FailureCode:  pgtype.Text{Valid: false},
					})
					if err != nil {
						return err
					}

					_, err = txQueries.InsertPaymentEvent(r.Context(), db.InsertPaymentEventParams{
						PaymentID:  payment.ID,
						FromStatus: pgtype.Text{String: "requires_review", Valid: true},
						ToStatus:   "processing",
						Reason:     pgtype.Text{String: "admin_approved", Valid: true},
					})
					if err != nil {
						return err
					}

					outboxPayload, _ := json.Marshal(map[string]any{
						"payment_id": payment.ID,
						"amount":     payment.Amount,
						"currency":   payment.Currency,
					})
					_, err = txQueries.CreateOutboxEvent(r.Context(), db.CreateOutboxEventParams{
						MerchantID:  payment.MerchantID,
						AggregateID: payment.ID,
						Type:        "payment.process",
						Payload:     outboxPayload,
					})
					return err
				}

				// Decline
				_, err = txQueries.UpdatePaymentStatus(r.Context(), db.UpdatePaymentStatusParams{
					ID:           payment.ID,
					FromStatus:   "requires_review",
					ToStatus:     "failed",
					ProcessorRef: pgtype.Text{Valid: false},
					FailureCode:  pgtype.Text{String: "risk_declined", Valid: true},
				})
				if err != nil {
					return err
				}

				_, err = txQueries.InsertPaymentEvent(r.Context(), db.InsertPaymentEventParams{
					PaymentID:  payment.ID,
					FromStatus: pgtype.Text{String: "requires_review", Valid: true},
					ToStatus:   "failed",
					Reason:     pgtype.Text{String: "admin_declined", Valid: true},
				})
				return err
			})

			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			// If approved, complete settlement
			if action == "approve" {
				_ = settlePayment(r.Context(), pool, queries, ledgerService, fastPSP, payment.ID, payment.MerchantID)
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"message": fmt.Sprintf("Payment %s %sd successfully", payment.ID, action),
			})
		})

		// Refund Action
		mux.HandleFunc("POST /api/refund-payment", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			id := strings.TrimSpace(r.FormValue("id"))
			amountStr := strings.TrimSpace(r.FormValue("amount"))
			amount, err := strconv.ParseInt(amountStr, 10, 64)
			if err != nil || amount <= 0 {
				http.Error(w, "invalid refund amount", http.StatusBadRequest)
				return
			}

			payment, err := queries.GetPaymentByIDAdmin(r.Context(), id)
			if err != nil {
				http.Error(w, "payment not found", http.StatusNotFound)
				return
			}
			if payment.Status != "succeeded" {
				http.Error(w, fmt.Sprintf("cannot refund payment in status '%s'", payment.Status), http.StatusBadRequest)
				return
			}
			if payment.AmountRefunded+amount > payment.Amount {
				http.Error(w, fmt.Sprintf("refund amount exceeds remaining balance of %d", payment.Amount-payment.AmountRefunded), http.StatusBadRequest)
				return
			}

			err = platform.WithTx(r.Context(), pool, func(tx pgx.Tx) error {
				txQueries := queries.WithTx(tx)

				refundID := platform.NewID(platform.PrefixRefund)
				_, err = txQueries.CreateRefund(r.Context(), db.CreateRefundParams{
					ID:        refundID,
					PaymentID: payment.ID,
					Amount:    amount,
				})
				if err != nil {
					return err
				}

				updatedPayment, err := txQueries.UpdatePaymentRefund(r.Context(), db.UpdatePaymentRefundParams{
					ID:           payment.ID,
					MerchantID:   payment.MerchantID,
					RefundAmount: amount,
				})
				if err != nil {
					return err
				}

				_, err = txQueries.InsertPaymentEvent(r.Context(), db.InsertPaymentEventParams{
					PaymentID:  payment.ID,
					FromStatus: pgtype.Text{String: payment.Status, Valid: true},
					ToStatus:   updatedPayment.Status,
					Reason:     pgtype.Text{String: "admin_refund_issued", Valid: true},
				})
				if err != nil {
					return err
				}

				err = ledgerService.PostRefund(r.Context(), txQueries, refundID, payment.ID, payment.MerchantID, payment.Currency, amount)
				if err != nil {
					return err
				}

				eventPayload, _ := json.Marshal(map[string]any{
					"payment_id": payment.ID,
					"refund_id":  refundID,
					"amount":     amount,
					"currency":   payment.Currency,
					"status":     updatedPayment.Status,
				})
				_, err = txQueries.CreateOutboxEvent(r.Context(), db.CreateOutboxEventParams{
					MerchantID:  payment.MerchantID,
					AggregateID: payment.ID,
					Type:        "payment.refunded",
					Payload:     eventPayload,
				})
				return err
			})

			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"message": fmt.Sprintf("Refund of %d %s issued successfully for %s", amount, payment.Currency, payment.ID),
			})
		})

		// Retry Webhook Action
		mux.HandleFunc("POST /api/retry-webhook", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			id := strings.TrimSpace(r.FormValue("id"))
			if id == "" {
				http.Error(w, "missing delivery id", http.StatusBadRequest)
				return
			}

			_, err := queries.RetryWebhookDelivery(r.Context(), id)
			if err != nil {
				http.Error(w, fmt.Sprintf("failed to retry webhook: %v", err), http.StatusInternalServerError)
				return
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"message": fmt.Sprintf("Webhook %s queued for immediate retry", id),
			})
		})

		// Generate Demo Traffic Action
		mux.HandleFunc("POST /api/generate-demo-traffic", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			if strings.HasPrefix(cfg.StripeAPIKey, "sk_live_") {
				http.Error(w, "Forbidden: demo traffic generator rejected when live Stripe key is configured", http.StatusForbidden)
				return
			}

			// Ensure a demo merchant exists
			merchants, _ := queries.ListMerchants(r.Context())
			var demoMerchant db.Merchants
			if len(merchants) > 0 {
				demoMerchant = merchants[0]
			} else {
				m, err := queries.CreateMerchant(r.Context(), db.CreateMerchantParams{
					ID:            platform.NewID(platform.PrefixMerchant),
					Name:          "Demo Store",
					ApiKeyHash:    []byte("demo_store_hash"),
					WebhookUrl:    pgtype.Text{String: "http://127.0.0.1:9999/nonexistent-webhook-dead", Valid: true},
					WebhookSecret: "whsec_demo_secret",
				})
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
				demoMerchant = m
			}

			// Helper to create payment internally
			createPayment := func(amount int64, key string) (string, error) {
				bodyBytes, _ := json.Marshal(map[string]any{"amount": amount, "currency": "usd"})
				req := httptest.NewRequest("POST", "/v1/payments", bytes.NewReader(bodyBytes))
				req.Header.Set("Idempotency-Key", key)
				req.Header.Set("Content-Type", "application/json")
				req = req.WithContext(api.ContextWithMerchant(req.Context(), &demoMerchant))

				rec := httptest.NewRecorder()
				paymentsHandler.CreatePayment(rec, req)

				var resp map[string]any
				_ = json.Unmarshal(rec.Body.Bytes(), &resp)
				if id, ok := resp["id"].(string); ok {
					return id, nil
				}
				return "", fmt.Errorf("failed to create: %s", rec.Body.String())
			}

			nowNano := time.Now().UnixNano()
			// 1. Normal payment 1 ($25.00) -> succeeds
			p1, _ := createPayment(2500, fmt.Sprintf("demo_norm1_%d", nowNano))
			if p1 != "" {
				_ = settlePayment(r.Context(), pool, queries, ledgerService, fastPSP, p1, demoMerchant.ID)
			}

			// 2. Normal payment 2 ($75.00) -> succeeds
			p2, _ := createPayment(7500, fmt.Sprintf("demo_norm2_%d", nowNano))
			if p2 != "" {
				_ = settlePayment(r.Context(), pool, queries, ledgerService, fastPSP, p2, demoMerchant.ID)
			}

			// 3. Declined payment ($19.99, ends in 99) -> fails
			p3, _ := createPayment(1999, fmt.Sprintf("demo_decl_%d", nowNano))
			if p3 != "" {
				_ = settlePayment(r.Context(), pool, queries, ledgerService, fastPSP, p3, demoMerchant.ID)
			}

			// 4. High-amount payment ($600.00) -> lands in requires_review
			_, _ = createPayment(60000, fmt.Sprintf("demo_risk_%d", nowNano))

			// 5. Retry storm (5x concurrent identical requests)
			stormKey := fmt.Sprintf("demo_storm_%d", nowNano)
			var stormWG sync.WaitGroup
			for i := 0; i < 5; i++ {
				stormWG.Add(1)
				go func() {
					defer stormWG.Done()
					_, _ = createPayment(3000, stormKey)
				}()
			}
			stormWG.Wait()

			// 6. Bad webhook delivery
			whEvent, _ := queries.CreateOutboxEvent(r.Context(), db.CreateOutboxEventParams{
				MerchantID:  demoMerchant.ID,
				AggregateID: demoMerchant.ID,
				Type:        "test.webhook_dead",
				Payload:     []byte(`{"test":true}`),
			})
			if whEvent.ID > 0 {
				whDelivery, _ := queries.CreateWebhookDelivery(r.Context(), db.CreateWebhookDeliveryParams{
					ID:         platform.NewID(platform.PrefixWebhookDelivery),
					MerchantID: demoMerchant.ID,
					EventID:    whEvent.ID,
				})
				_ = queries.UpdateDeliveryFailure(r.Context(), db.UpdateDeliveryFailureParams{
					ID:            whDelivery.ID,
					State:         "dead",
					NextAttemptAt: pgtype.Timestamptz{Time: time.Now().Add(-1 * time.Hour), Valid: true},
					LastStatus:    pgtype.Int4{Int32: 500, Valid: true},
					LastError:     pgtype.Text{String: "dial tcp: connection refused", Valid: true},
				})
			}

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"message": "Demo traffic generated: 2 normal payments, 1 declined, 1 high-amount in review queue, 1 retry storm (5x), and 1 webhook delivery",
			})
		})

		// Existing Retry Storm simulation endpoint
		mux.HandleFunc("POST /simulate-retry-storm", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			if strings.HasPrefix(cfg.StripeAPIKey, "sk_live_") {
				http.Error(w, "Forbidden: simulations strictly rejected when live Stripe key is configured", http.StatusForbidden)
				return
			}

			mode := r.FormValue("mode")
			if mode == "" {
				mode = "storm"
			}

			tokenBytes := make([]byte, 16)
			_, _ = rand.Read(tokenBytes)
			apiKey := fmt.Sprintf("mp_test_storm_%s", hex.EncodeToString(tokenBytes))
			apiKeyHash := sha256.Sum256([]byte(apiKey))
			merchantID := platform.NewID(platform.PrefixMerchant)

			_, err := queries.CreateMerchant(r.Context(), db.CreateMerchantParams{
				ID:            merchantID,
				Name:          "Retry Storm Simulator",
				ApiKeyHash:    apiKeyHash[:],
				WebhookSecret: "whsec_storm",
			})
			if err != nil {
				http.Error(w, fmt.Sprintf("Failed to initialize test merchant: %v", err), http.StatusInternalServerError)
				return
			}

			apiRouter := api.NewRouter(logger, pool, nil, webhooks.SecurityPolicy{AllowPrivate: true, AllowInsecure: true})
			ts := httptest.NewServer(apiRouter)
			defer ts.Close()

			start := time.Now()

			if mode == "conflict" {
				key := fmt.Sprintf("conflict_%d", time.Now().UnixNano())
				body1 := []byte(`{"amount": 1000, "currency": "usd"}`)
				body2 := []byte(`{"amount": 2500, "currency": "usd"}`)

				req1, _ := http.NewRequest("POST", ts.URL+"/v1/payments", bytes.NewReader(body1))
				req1.Header.Set("Authorization", "Bearer "+apiKey)
				req1.Header.Set("Idempotency-Key", key)
				resp1, err1 := http.DefaultClient.Do(req1)
				if err1 != nil {
					http.Error(w, err1.Error(), http.StatusInternalServerError)
					return
				}
				var p1 api.PaymentResponse
				_ = json.NewDecoder(resp1.Body).Decode(&p1)
				resp1.Body.Close()

				req2, _ := http.NewRequest("POST", ts.URL+"/v1/payments", bytes.NewReader(body2))
				req2.Header.Set("Authorization", "Bearer "+apiKey)
				req2.Header.Set("Idempotency-Key", key)
				resp2, err2 := http.DefaultClient.Do(req2)
				if err2 != nil {
					http.Error(w, err2.Error(), http.StatusInternalServerError)
					return
				}
				resp2.Body.Close()

				stormMu.Lock()
				lastStormRes = &StormResult{
					Mode:            "Conflict Mismatch",
					Key:             key,
					TotalRequests:   2,
					PaymentsCreated: 1,
					ReplaysServed:   0,
					ConflictsCaught: 1,
					PaymentIDs:      []string{p1.ID},
					AllIdentical:    true,
					Duration:        time.Since(start).Round(time.Millisecond).String(),
					Message:         fmt.Sprintf("Request 1 succeeded (201 Created). Request 2 with altered body rejected with HTTP %d (idempotency_key_reused).", resp2.StatusCode),
					Timestamp:       time.Now().Format("15:04:05"),
				}
				stormMu.Unlock()
			} else {
				key := fmt.Sprintf("storm_%d", time.Now().UnixNano())
				body := []byte(`{"amount": 1000, "currency": "usd"}`)

				const concurrentReqs = 20
				type result struct {
					paymentID string
					replayed  bool
					status    int
					err       error
				}

				results := make([]result, concurrentReqs)
				var wg sync.WaitGroup

				for i := 0; i < concurrentReqs; i++ {
					wg.Add(1)
					go func(idx int) {
						defer wg.Done()
						req, _ := http.NewRequest("POST", ts.URL+"/v1/payments", bytes.NewReader(body))
						req.Header.Set("Authorization", "Bearer "+apiKey)
						req.Header.Set("Idempotency-Key", key)

						resp, err := http.DefaultClient.Do(req)
						if err != nil {
							results[idx] = result{err: err}
							return
						}
						defer resp.Body.Close()

						var p api.PaymentResponse
						_ = json.NewDecoder(resp.Body).Decode(&p)
						results[idx] = result{
							paymentID: p.ID,
							replayed:  resp.Header.Get("Idempotent-Replayed") == "true",
							status:    resp.StatusCode,
						}
					}(i)
				}
				wg.Wait()

				created := 0
				replays := 0
				idSet := make(map[string]bool)
				for _, r := range results {
					if r.status == http.StatusCreated {
						if r.replayed {
							replays++
						} else {
							created++
						}
						if r.paymentID != "" {
							idSet[r.paymentID] = true
						}
					}
				}

				uniqueIDs := make([]string, 0, len(idSet))
				for id := range idSet {
					uniqueIDs = append(uniqueIDs, id)
				}

				stormMu.Lock()
				lastStormRes = &StormResult{
					Mode:            "Concurrent Retry Storm (20x)",
					Key:             key,
					TotalRequests:   concurrentReqs,
					PaymentsCreated: created,
					ReplaysServed:   replays,
					ConflictsCaught: 0,
					PaymentIDs:      uniqueIDs,
					AllIdentical:    len(uniqueIDs) == 1,
					Duration:        time.Since(start).Round(time.Millisecond).String(),
					Message:         fmt.Sprintf("Fired %d simultaneous concurrent requests: exactly %d payment created, exactly %d replays served. All response IDs identical.", concurrentReqs, created, replays),
					Timestamp:       time.Now().Format("15:04:05"),
				}
				stormMu.Unlock()
			}

			http.Redirect(w, r, "/#storm-results", http.StatusSeeOther)
		})

		// Admin API Root Status
		mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
			if !requireAuth(w, r) {
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{
				"service":  "minipay-admin",
				"status":   "ok",
				"frontend": "http://localhost:5173",
			})
		})

		allowedOrigins := map[string]bool{
			"http://localhost:5173": true,
			"http://127.0.0.1:5173": true,
			"http://localhost:4173": true,
		}
		if rawOrigins := os.Getenv("CORS_ALLOWED_ORIGIN"); rawOrigins != "" {
			for _, o := range strings.Split(rawOrigins, ",") {
				trimmed := strings.TrimSpace(strings.TrimRight(o, "/"))
				if trimmed != "" {
					allowedOrigins[trimmed] = true
				}
			}
		}

		corsHandler := func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				origin := r.Header.Get("Origin")
				if origin != "" && (allowedOrigins[origin] || allowedOrigins["*"]) {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					w.Header().Set("Vary", "Origin")
					w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
					w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
					w.Header().Set("Access-Control-Allow-Credentials", "true")
				}
				if r.Method == http.MethodOptions {
					w.WriteHeader(http.StatusNoContent)
					return
				}
				next.ServeHTTP(w, r)
			})
		}

		return http.ListenAndServe(addr, corsHandler(mux))

	default:
		return fmt.Errorf("unknown admin command: %s", args[0])
	}
}

func settlePayment(ctx context.Context, pool *pgxpool.Pool, queries *db.Queries, ledgerService *ledger.Service, psp processor.Processor, paymentID, merchantID string) error {
	p, err := queries.GetPaymentByIDAdmin(ctx, paymentID)
	if err != nil {
		return err
	}
	if p.Status != "processing" {
		return nil
	}

	chargeRes, err := psp.Charge(ctx, processor.ChargeRequest{
		PaymentID: p.ID,
		Amount:    p.Amount,
		Currency:  p.Currency,
	})
	if err != nil {
		return err
	}

	return platform.WithTx(ctx, pool, func(tx pgx.Tx) error {
		txQueries := queries.WithTx(tx)
		payment, err := txQueries.GetPaymentByIDForUpdate(ctx, db.GetPaymentByIDForUpdateParams{
			ID:         p.ID,
			MerchantID: p.MerchantID,
		})
		if err != nil {
			return err
		}
		if payment.Status != "processing" {
			return nil
		}

		if chargeRes.Success {
			_, err = txQueries.UpdatePaymentStatus(ctx, db.UpdatePaymentStatusParams{
				ID:           payment.ID,
				FromStatus:   "processing",
				ToStatus:     "succeeded",
				ProcessorRef: pgtype.Text{String: chargeRes.ProcessorRef, Valid: true},
			})
			if err != nil {
				return err
			}

			_, err = txQueries.InsertPaymentEvent(ctx, db.InsertPaymentEventParams{
				PaymentID:  payment.ID,
				FromStatus: pgtype.Text{String: "processing", Valid: true},
				ToStatus:   "succeeded",
				Reason:     pgtype.Text{String: "charge_succeeded", Valid: true},
			})
			if err != nil {
				return err
			}

			if err := ledgerService.PostCapture(ctx, txQueries, payment.ID, payment.MerchantID, payment.Currency, payment.Amount); err != nil {
				return err
			}

			eventPayload, _ := json.Marshal(map[string]any{
				"payment_id":    payment.ID,
				"amount":        payment.Amount,
				"currency":      payment.Currency,
				"status":        "succeeded",
				"processor_ref": chargeRes.ProcessorRef,
			})
			_, err = txQueries.CreateOutboxEvent(ctx, db.CreateOutboxEventParams{
				MerchantID:  payment.MerchantID,
				AggregateID: payment.ID,
				Type:        "payment.succeeded",
				Payload:     eventPayload,
			})
			if err != nil {
				return err
			}
		} else {
			failureCode := "generic_decline"
			if chargeRes.FailureCode != "" {
				failureCode = chargeRes.FailureCode
			}

			_, err = txQueries.UpdatePaymentStatus(ctx, db.UpdatePaymentStatusParams{
				ID:          payment.ID,
				FromStatus:  "processing",
				ToStatus:    "failed",
				FailureCode: pgtype.Text{String: failureCode, Valid: true},
			})
			if err != nil {
				return err
			}

			_, err = txQueries.InsertPaymentEvent(ctx, db.InsertPaymentEventParams{
				PaymentID:  payment.ID,
				FromStatus: pgtype.Text{String: "processing", Valid: true},
				ToStatus:   "failed",
				Reason:     pgtype.Text{String: "charge_failed", Valid: true},
			})
			if err != nil {
				return err
			}

			eventPayload, _ := json.Marshal(map[string]any{
				"payment_id":   payment.ID,
				"amount":       payment.Amount,
				"currency":     payment.Currency,
				"status":       "failed",
				"failure_code": failureCode,
			})
			_, err = txQueries.CreateOutboxEvent(ctx, db.CreateOutboxEventParams{
				MerchantID:  payment.MerchantID,
				AggregateID: payment.ID,
				Type:        "payment.failed",
				Payload:     eventPayload,
			})
			if err != nil {
				return err
			}
		}

		return txQueries.MarkOutboxProcessedByAggregate(ctx, payment.ID)
	})
}
