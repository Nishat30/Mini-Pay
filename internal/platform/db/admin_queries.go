package db

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"
)

type PaymentAnalyticsRow struct {
	TotalCount          int64 `json:"total_count"`
	TotalVolume         int64 `json:"total_volume"`
	SucceededCount      int64 `json:"succeeded_count"`
	FailedCount         int64 `json:"failed_count"`
	ProcessingCount     int64 `json:"processing_count"`
	RequiresReviewCount int64 `json:"requires_review_count"`
	RefundedCount       int64 `json:"refunded_count"`
}

func (q *Queries) GetPaymentAnalytics(ctx context.Context) (PaymentAnalyticsRow, error) {
	const query = `
SELECT
  COUNT(*)::bigint AS total_count,
  COALESCE(SUM(CASE WHEN status IN ('succeeded', 'refunded') THEN amount ELSE 0 END), 0)::bigint AS total_volume,
  COUNT(*) FILTER (WHERE status = 'succeeded')::bigint AS succeeded_count,
  COUNT(*) FILTER (WHERE status = 'failed')::bigint AS failed_count,
  COUNT(*) FILTER (WHERE status = 'processing')::bigint AS processing_count,
  COUNT(*) FILTER (WHERE status = 'requires_review')::bigint AS requires_review_count,
  COUNT(*) FILTER (WHERE status = 'refunded')::bigint AS refunded_count
FROM payments`
	var row PaymentAnalyticsRow
	err := q.db.QueryRow(ctx, query).Scan(
		&row.TotalCount,
		&row.TotalVolume,
		&row.SucceededCount,
		&row.FailedCount,
		&row.ProcessingCount,
		&row.RequiresReviewCount,
		&row.RefundedCount,
	)
	return row, err
}

type PaymentVolumeBucket struct {
	Bucket         pgtype.Timestamptz `json:"bucket"`
	Volume         int64              `json:"volume"`
	TotalCount     int64              `json:"total_count"`
	SucceededCount int64              `json:"succeeded_count"`
	FailedCount    int64              `json:"failed_count"`
}

func (q *Queries) GetPaymentVolumeSeries(ctx context.Context) ([]PaymentVolumeBucket, error) {
	const query = `
SELECT
  date_trunc('hour', created_at)::timestamptz AS bucket,
  COALESCE(SUM(CASE WHEN status IN ('succeeded', 'refunded') THEN amount ELSE 0 END), 0)::bigint AS volume,
  COUNT(*)::bigint AS total_count,
  COUNT(*) FILTER (WHERE status = 'succeeded')::bigint AS succeeded_count,
  COUNT(*) FILTER (WHERE status = 'failed')::bigint AS failed_count
FROM payments
WHERE created_at >= now() - interval '7 days'
GROUP BY 1
ORDER BY 1 ASC`
	rows, err := q.db.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var items []PaymentVolumeBucket
	for rows.Next() {
		var b PaymentVolumeBucket
		if err := rows.Scan(&b.Bucket, &b.Volume, &b.TotalCount, &b.SucceededCount, &b.FailedCount); err != nil {
			return nil, err
		}
		items = append(items, b)
	}
	return items, rows.Err()
}

type SearchPaymentsPaginatedParams struct {
	Limit      int32
	Offset     int32
	Status     pgtype.Text
	MerchantID pgtype.Text
	Search     pgtype.Text
	MinAmount  pgtype.Int8
	MaxAmount  pgtype.Int8
	DateFrom   pgtype.Timestamptz
	DateTo     pgtype.Timestamptz
	SortBy     string
}

func (q *Queries) SearchPaymentsAdminPaginated(ctx context.Context, arg SearchPaymentsPaginatedParams) ([]Payments, int64, error) {
	const countQuery = `
SELECT COUNT(*)::bigint AS total
FROM payments
WHERE ($1::text IS NULL OR status = $1)
  AND ($2::text IS NULL OR merchant_id = $2)
  AND ($3::text IS NULL OR id ILIKE '%' || $3 || '%' OR merchant_id ILIKE '%' || $3 || '%' OR processor_ref ILIKE '%' || $3 || '%')
  AND ($4::bigint IS NULL OR amount >= $4)
  AND ($5::bigint IS NULL OR amount <= $5)
  AND ($6::timestamptz IS NULL OR created_at >= $6)
  AND ($7::timestamptz IS NULL OR created_at <= $7)`

	var total int64
	if err := q.db.QueryRow(ctx, countQuery,
		arg.Status,
		arg.MerchantID,
		arg.Search,
		arg.MinAmount,
		arg.MaxAmount,
		arg.DateFrom,
		arg.DateTo,
	).Scan(&total); err != nil {
		return nil, 0, err
	}

	const listQuery = `
SELECT id, merchant_id, amount, amount_refunded, currency, status, processor, processor_ref, failure_code, metadata, version, created_at, updated_at
FROM payments
WHERE ($3::text IS NULL OR status = $3)
  AND ($4::text IS NULL OR merchant_id = $4)
  AND ($5::text IS NULL OR id ILIKE '%' || $5 || '%' OR merchant_id ILIKE '%' || $5 || '%' OR processor_ref ILIKE '%' || $5 || '%')
  AND ($6::bigint IS NULL OR amount >= $6)
  AND ($7::bigint IS NULL OR amount <= $7)
  AND ($8::timestamptz IS NULL OR created_at >= $8)
  AND ($9::timestamptz IS NULL OR created_at <= $9)
ORDER BY
  CASE WHEN $10::text = 'amount_asc' THEN amount END ASC,
  CASE WHEN $10::text = 'amount_desc' THEN amount END DESC,
  CASE WHEN $10::text = 'created_asc' THEN created_at END ASC,
  created_at DESC
LIMIT $1 OFFSET $2`

	rows, err := q.db.Query(ctx, listQuery,
		arg.Limit,
		arg.Offset,
		arg.Status,
		arg.MerchantID,
		arg.Search,
		arg.MinAmount,
		arg.MaxAmount,
		arg.DateFrom,
		arg.DateTo,
		arg.SortBy,
	)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var items []Payments
	for rows.Next() {
		var i Payments
		if err := rows.Scan(
			&i.ID,
			&i.MerchantID,
			&i.Amount,
			&i.AmountRefunded,
			&i.Currency,
			&i.Status,
			&i.Processor,
			&i.ProcessorRef,
			&i.FailureCode,
			&i.Metadata,
			&i.Version,
			&i.CreatedAt,
			&i.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		items = append(items, i)
	}
	return items, total, rows.Err()
}

type RiskDecisionAdminRow struct {
	ID            int64              `json:"id"`
	PaymentID     string             `json:"payment_id"`
	Rule          string             `json:"rule"`
	Outcome       string             `json:"outcome"`
	Detail        []byte             `json:"detail"`
	CreatedAt     pgtype.Timestamptz `json:"created_at"`
	MerchantID    string             `json:"merchant_id"`
	Amount        int64              `json:"amount"`
	Currency      string             `json:"currency"`
	PaymentStatus string             `json:"payment_status"`
}

func (q *Queries) ListRecentRiskDecisions(ctx context.Context, limit, offset int32, outcome, rule pgtype.Text) ([]RiskDecisionAdminRow, error) {
	const query = `
SELECT
  rd.id,
  rd.payment_id,
  rd.rule,
  rd.outcome,
  rd.detail,
  rd.created_at,
  p.merchant_id,
  p.amount,
  p.currency,
  p.status AS payment_status
FROM risk_decisions rd
JOIN payments p ON rd.payment_id = p.id
WHERE ($3::text IS NULL OR rd.outcome = $3)
  AND ($4::text IS NULL OR rd.rule = $4)
ORDER BY rd.created_at DESC
LIMIT $1 OFFSET $2`

	rows, err := q.db.Query(ctx, query, limit, offset, outcome, rule)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var items []RiskDecisionAdminRow
	for rows.Next() {
		var r RiskDecisionAdminRow
		if err := rows.Scan(
			&r.ID,
			&r.PaymentID,
			&r.Rule,
			&r.Outcome,
			&r.Detail,
			&r.CreatedAt,
			&r.MerchantID,
			&r.Amount,
			&r.Currency,
			&r.PaymentStatus,
		); err != nil {
			return nil, err
		}
		items = append(items, r)
	}
	return items, rows.Err()
}

type WebhookDeliveryAdminRow struct {
	ID            string             `json:"id"`
	MerchantID    string             `json:"merchant_id"`
	MerchantName  string             `json:"merchant_name"`
	WebhookURL    pgtype.Text        `json:"webhook_url"`
	EventID       int64              `json:"event_id"`
	EventType     string             `json:"event_type"`
	PaymentID     string             `json:"payment_id"`
	State         string             `json:"state"`
	Attempts      int32              `json:"attempts"`
	NextAttemptAt pgtype.Timestamptz `json:"next_attempt_at"`
	LastStatus    pgtype.Int4        `json:"last_status"`
	LastError     pgtype.Text        `json:"last_error"`
	CreatedAt     pgtype.Timestamptz `json:"created_at"`
}

func (q *Queries) ListWebhookDeliveriesAdmin(ctx context.Context, limit, offset int32, state, search pgtype.Text) ([]WebhookDeliveryAdminRow, error) {
	const query = `
SELECT
  d.id,
  d.merchant_id,
  m.name AS merchant_name,
  m.webhook_url,
  d.event_id,
  e.type AS event_type,
  e.aggregate_id AS payment_id,
  d.state,
  d.attempts,
  d.next_attempt_at,
  d.last_status,
  d.last_error,
  d.created_at
FROM webhook_deliveries d
JOIN outbox_events e ON d.event_id = e.id
JOIN merchants m ON d.merchant_id = m.id
WHERE ($3::text IS NULL OR d.state = $3)
  AND ($4::text IS NULL OR d.id ILIKE '%' || $4 || '%' OR e.aggregate_id ILIKE '%' || $4 || '%' OR e.type ILIKE '%' || $4 || '%')
ORDER BY d.created_at DESC
LIMIT $1 OFFSET $2`

	rows, err := q.db.Query(ctx, query, limit, offset, state, search)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var items []WebhookDeliveryAdminRow
	for rows.Next() {
		var w WebhookDeliveryAdminRow
		if err := rows.Scan(
			&w.ID,
			&w.MerchantID,
			&w.MerchantName,
			&w.WebhookURL,
			&w.EventID,
			&w.EventType,
			&w.PaymentID,
			&w.State,
			&w.Attempts,
			&w.NextAttemptAt,
			&w.LastStatus,
			&w.LastError,
			&w.CreatedAt,
		); err != nil {
			return nil, err
		}
		items = append(items, w)
	}
	return items, rows.Err()
}

type WebhookStatsRow struct {
	TotalCount     int64 `json:"total_count"`
	PendingCount   int64 `json:"pending_count"`
	SucceededCount int64 `json:"succeeded_count"`
	DeadCount      int64 `json:"dead_count"`
}

func (q *Queries) GetWebhookStatsAdmin(ctx context.Context) (WebhookStatsRow, error) {
	const query = `
SELECT
  COUNT(*)::bigint AS total_count,
  COUNT(*) FILTER (WHERE state = 'pending')::bigint AS pending_count,
  COUNT(*) FILTER (WHERE state = 'succeeded')::bigint AS succeeded_count,
  COUNT(*) FILTER (WHERE state = 'dead')::bigint AS dead_count
FROM webhook_deliveries`
	var row WebhookStatsRow
	err := q.db.QueryRow(ctx, query).Scan(&row.TotalCount, &row.PendingCount, &row.SucceededCount, &row.DeadCount)
	return row, err
}

type LedgerEntryAdminRow struct {
	ID              int64              `json:"id"`
	TransactionID   string             `json:"transaction_id"`
	AccountID       string             `json:"account_id"`
	Direction       string             `json:"direction"`
	Amount          int64              `json:"amount"`
	Currency        string             `json:"currency"`
	AccountKind     string             `json:"account_kind"`
	MerchantID      pgtype.Text        `json:"merchant_id"`
	PaymentID       string             `json:"payment_id"`
	TransactionKind string             `json:"transaction_kind"`
	Reference       string             `json:"reference"`
	CreatedAt       pgtype.Timestamptz `json:"created_at"`
}

func (q *Queries) ListRecentLedgerEntriesAdmin(ctx context.Context, limit, offset int32, direction, search pgtype.Text) ([]LedgerEntryAdminRow, error) {
	const query = `
SELECT
  e.id,
  e.transaction_id,
  e.account_id,
  e.direction,
  e.amount,
  e.currency,
  a.kind AS account_kind,
  a.merchant_id,
  t.payment_id,
  t.kind AS transaction_kind,
  t.reference,
  t.created_at
FROM ledger_entries e
JOIN ledger_transactions t ON e.transaction_id = t.id
JOIN ledger_accounts a ON e.account_id = a.id
WHERE ($3::text IS NULL OR e.direction = $3)
  AND ($4::text IS NULL OR t.payment_id ILIKE '%' || $4 || '%' OR t.reference ILIKE '%' || $4 || '%' OR e.transaction_id ILIKE '%' || $4 || '%')
ORDER BY e.id DESC
LIMIT $1 OFFSET $2`

	rows, err := q.db.Query(ctx, query, limit, offset, direction, search)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var items []LedgerEntryAdminRow
	for rows.Next() {
		var l LedgerEntryAdminRow
		if err := rows.Scan(
			&l.ID,
			&l.TransactionID,
			&l.AccountID,
			&l.Direction,
			&l.Amount,
			&l.Currency,
			&l.AccountKind,
			&l.MerchantID,
			&l.PaymentID,
			&l.TransactionKind,
			&l.Reference,
			&l.CreatedAt,
		); err != nil {
			return nil, err
		}
		items = append(items, l)
	}
	return items, rows.Err()
}

type LedgerTotalsRow struct {
	TotalDebits       int64 `json:"total_debits"`
	TotalCredits      int64 `json:"total_credits"`
	TotalEntries      int64 `json:"total_entries"`
	TotalTransactions int64 `json:"total_transactions"`
}

func (q *Queries) GetLedgerTotals(ctx context.Context) (LedgerTotalsRow, error) {
	const query = `
SELECT
  COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE 0 END), 0)::bigint AS total_debits,
  COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE 0 END), 0)::bigint AS total_credits,
  COUNT(*)::bigint AS total_entries,
  COUNT(DISTINCT transaction_id)::bigint AS total_transactions
FROM ledger_entries`
	var row LedgerTotalsRow
	err := q.db.QueryRow(ctx, query).Scan(&row.TotalDebits, &row.TotalCredits, &row.TotalEntries, &row.TotalTransactions)
	return row, err
}

type OutboxStatsRow struct {
	PendingCount   int64 `json:"pending_count"`
	ProcessedCount int64 `json:"processed_count"`
	TotalCount     int64 `json:"total_count"`
}

func (q *Queries) GetOutboxStats(ctx context.Context) (OutboxStatsRow, error) {
	const query = `
SELECT
  COUNT(*) FILTER (WHERE processed_at IS NULL)::bigint AS pending_count,
  COUNT(*) FILTER (WHERE processed_at IS NOT NULL)::bigint AS processed_count,
  COUNT(*)::bigint AS total_count
FROM outbox_events`
	var row OutboxStatsRow
	err := q.db.QueryRow(ctx, query).Scan(&row.PendingCount, &row.ProcessedCount, &row.TotalCount)
	return row, err
}

