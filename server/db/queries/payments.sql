-- name: CreatePayment :one
INSERT INTO payments (id, merchant_id, amount, amount_refunded, currency, status, processor, processor_ref, failure_code, metadata, version, created_at, updated_at)
VALUES ($1, $2, $3, 0, $4, $5, $6, $7, $8, $9, 1, now(), now())
RETURNING *;

-- name: GetPaymentByID :one
SELECT * FROM payments
WHERE id = $1 AND merchant_id = $2;

-- name: GetPaymentByIDForUpdate :one
SELECT * FROM payments
WHERE id = $1 AND merchant_id = $2
FOR UPDATE;

-- name: ListPayments :many
SELECT * FROM payments
WHERE merchant_id = $1
  AND (sqlc.narg('starting_after_id')::text IS NULL OR id < sqlc.narg('starting_after_id'))
ORDER BY created_at DESC, id DESC
LIMIT $2;

-- name: UpdatePaymentStatus :one
UPDATE payments
SET status = @to_status,
    processor_ref = COALESCE(@processor_ref, processor_ref),
    failure_code = COALESCE(@failure_code, failure_code),
    version = version + 1,
    updated_at = now()
WHERE id = @id AND status = @from_status
RETURNING *;

-- name: InsertPaymentEvent :one
INSERT INTO payment_events (payment_id, from_status, to_status, reason, created_at)
VALUES ($1, $2, $3, $4, now())
RETURNING *;

-- name: CreateRefund :one
INSERT INTO refunds (id, payment_id, amount, created_at)
VALUES ($1, $2, $3, now())
RETURNING *;

-- name: UpdatePaymentRefund :one
UPDATE payments
SET amount_refunded = amount_refunded + @refund_amount,
    status = CASE WHEN amount_refunded + @refund_amount = amount THEN 'refunded' ELSE status END,
    version = version + 1,
    updated_at = now()
WHERE id = @id AND merchant_id = @merchant_id
RETURNING *;

-- name: ListRefundsForPayment :many
SELECT * FROM refunds
WHERE payment_id = $1
ORDER BY created_at ASC;

-- name: GetRefundByID :one
SELECT * FROM refunds
WHERE id = $1;

-- name: ListPaymentsByStatus :many
SELECT * FROM payments
WHERE status = $1
ORDER BY created_at ASC;

-- name: GetPaymentByIDAdmin :one
SELECT * FROM payments
WHERE id = $1;

-- name: ListRecentPaymentsAdmin :many
SELECT * FROM payments
ORDER BY created_at DESC
LIMIT $1;

-- name: ListPaymentEventsByPaymentID :many
SELECT * FROM payment_events
WHERE payment_id = $1
ORDER BY created_at ASC;

-- name: SearchPaymentsAdmin :many
SELECT * FROM payments
WHERE (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))
  AND (sqlc.narg('merchant_id')::text IS NULL OR merchant_id = sqlc.narg('merchant_id'))
  AND (sqlc.narg('search')::text IS NULL OR id ILIKE '%' || sqlc.narg('search') || '%' OR processor_ref ILIKE '%' || sqlc.narg('search') || '%')
ORDER BY created_at DESC
LIMIT $1;

-- name: GetPaymentAnalytics :one
SELECT
  COUNT(*)::bigint AS total_count,
  COALESCE(SUM(CASE WHEN status IN ('succeeded', 'refunded') THEN amount ELSE 0 END), 0)::bigint AS total_volume,
  COUNT(*) FILTER (WHERE status = 'succeeded')::bigint AS succeeded_count,
  COUNT(*) FILTER (WHERE status = 'failed')::bigint AS failed_count,
  COUNT(*) FILTER (WHERE status = 'processing')::bigint AS processing_count,
  COUNT(*) FILTER (WHERE status = 'requires_review')::bigint AS requires_review_count,
  COUNT(*) FILTER (WHERE status = 'refunded')::bigint AS refunded_count
FROM payments;

-- name: GetPaymentVolumeSeries :many
SELECT
  date_trunc('hour', created_at)::timestamptz AS bucket,
  COALESCE(SUM(CASE WHEN status IN ('succeeded', 'refunded') THEN amount ELSE 0 END), 0)::bigint AS volume,
  COUNT(*)::bigint AS total_count,
  COUNT(*) FILTER (WHERE status = 'succeeded')::bigint AS succeeded_count,
  COUNT(*) FILTER (WHERE status = 'failed')::bigint AS failed_count
FROM payments
WHERE created_at >= now() - interval '7 days'
GROUP BY 1
ORDER BY 1 ASC;

-- name: SearchPaymentsAdminPaginated :many
SELECT * FROM payments
WHERE (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))
  AND (sqlc.narg('merchant_id')::text IS NULL OR merchant_id = sqlc.narg('merchant_id'))
  AND (sqlc.narg('search')::text IS NULL OR id ILIKE '%' || sqlc.narg('search') || '%' OR merchant_id ILIKE '%' || sqlc.narg('search') || '%' OR processor_ref ILIKE '%' || sqlc.narg('search') || '%')
  AND (sqlc.narg('min_amount')::bigint IS NULL OR amount >= sqlc.narg('min_amount'))
  AND (sqlc.narg('max_amount')::bigint IS NULL OR amount <= sqlc.narg('max_amount'))
  AND (sqlc.narg('date_from')::timestamptz IS NULL OR created_at >= sqlc.narg('date_from'))
  AND (sqlc.narg('date_to')::timestamptz IS NULL OR created_at <= sqlc.narg('date_to'))
ORDER BY
  CASE WHEN @sort_by::text = 'amount_asc' THEN amount END ASC,
  CASE WHEN @sort_by::text = 'amount_desc' THEN amount END DESC,
  CASE WHEN @sort_by::text = 'created_asc' THEN created_at END ASC,
  created_at DESC
LIMIT $1 OFFSET $2;

-- name: CountPaymentsAdminFiltered :one
SELECT COUNT(*)::bigint AS total
FROM payments
WHERE (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))
  AND (sqlc.narg('merchant_id')::text IS NULL OR merchant_id = sqlc.narg('merchant_id'))
  AND (sqlc.narg('search')::text IS NULL OR id ILIKE '%' || sqlc.narg('search') || '%' OR merchant_id ILIKE '%' || sqlc.narg('search') || '%' OR processor_ref ILIKE '%' || sqlc.narg('search') || '%')
  AND (sqlc.narg('min_amount')::bigint IS NULL OR amount >= sqlc.narg('min_amount'))
  AND (sqlc.narg('max_amount')::bigint IS NULL OR amount <= sqlc.narg('max_amount'))
  AND (sqlc.narg('date_from')::timestamptz IS NULL OR created_at >= sqlc.narg('date_from'))
  AND (sqlc.narg('date_to')::timestamptz IS NULL OR created_at <= sqlc.narg('date_to'));



