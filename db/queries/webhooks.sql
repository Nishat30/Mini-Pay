-- name: CreateWebhookDelivery :one
INSERT INTO webhook_deliveries (id, merchant_id, event_id, state, attempts, next_attempt_at, created_at)
VALUES ($1, $2, $3, 'pending', 0, now(), now())
ON CONFLICT (merchant_id, event_id) DO UPDATE
SET merchant_id = EXCLUDED.merchant_id
RETURNING *;

-- name: GetWebhookDeliveryByEvent :one
SELECT * FROM webhook_deliveries
WHERE merchant_id = $1 AND event_id = $2;

-- name: GetWebhookDelivery :one
SELECT * FROM webhook_deliveries
WHERE id = $1;

-- name: ClaimPendingDeliveries :many
UPDATE webhook_deliveries
SET next_attempt_at = now() + interval '60 seconds', attempts = attempts + 1
WHERE id IN (
  SELECT sub.id FROM webhook_deliveries sub
  WHERE sub.state = 'pending' AND sub.next_attempt_at <= now()
  ORDER BY sub.next_attempt_at ASC, sub.id ASC LIMIT $1
  FOR UPDATE SKIP LOCKED
)
RETURNING *;

-- name: UpdateDeliverySuccess :exec
UPDATE webhook_deliveries
SET state = 'succeeded',
    last_status = $2,
    last_error = NULL
WHERE id = $1;

-- name: UpdateDeliveryFailure :exec
UPDATE webhook_deliveries
SET state = $2,
    next_attempt_at = $3,
    last_status = $4,
    last_error = $5
WHERE id = $1;

-- name: ListRecentWebhookDeliveries :many
SELECT * FROM webhook_deliveries
ORDER BY created_at DESC
LIMIT $1;

-- name: ListWebhookDeliveriesForPayment :many
SELECT d.*, e.type as event_type
FROM webhook_deliveries d
JOIN outbox_events e ON d.event_id = e.id
WHERE e.aggregate_id = $1
ORDER BY d.created_at DESC;

-- name: RetryWebhookDelivery :one
UPDATE webhook_deliveries
SET state = 'pending',
    attempts = 0,
    next_attempt_at = now(),
    last_error = NULL
WHERE id = $1
RETURNING *;

-- name: ListWebhookDeliveriesAdmin :many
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
WHERE (sqlc.narg('state')::text IS NULL OR d.state = sqlc.narg('state'))
  AND (sqlc.narg('search')::text IS NULL OR d.id ILIKE '%' || sqlc.narg('search') || '%' OR e.aggregate_id ILIKE '%' || sqlc.narg('search') || '%' OR e.type ILIKE '%' || sqlc.narg('search') || '%')
ORDER BY d.created_at DESC
LIMIT $1 OFFSET $2;

-- name: GetWebhookStatsAdmin :one
SELECT
  COUNT(*)::bigint AS total_count,
  COUNT(*) FILTER (WHERE state = 'pending')::bigint AS pending_count,
  COUNT(*) FILTER (WHERE state = 'succeeded')::bigint AS succeeded_count,
  COUNT(*) FILTER (WHERE state = 'dead')::bigint AS dead_count
FROM webhook_deliveries;


