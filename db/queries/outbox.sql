-- name: CreateOutboxEvent :one
INSERT INTO outbox_events (merchant_id, aggregate_id, type, payload, created_at, available_at)
VALUES ($1, $2, $3, $4, now(), now())
RETURNING *;

-- name: ClaimOutboxEvents :many
UPDATE outbox_events
SET available_at = now() + interval '60 seconds', attempts = attempts + 1
WHERE id IN (
  SELECT sub.id FROM outbox_events sub
  WHERE sub.processed_at IS NULL AND sub.available_at <= now() AND sub.type = $2
  ORDER BY sub.id LIMIT $1
  FOR UPDATE SKIP LOCKED
)
RETURNING *;

-- name: ClaimOutboxEventsForWebhooks :many
UPDATE outbox_events
SET available_at = now() + interval '60 seconds', attempts = attempts + 1
WHERE id IN (
  SELECT sub.id FROM outbox_events sub
  WHERE sub.processed_at IS NULL AND sub.available_at <= now() AND sub.type != 'payment.process'
  ORDER BY sub.id LIMIT $1
  FOR UPDATE SKIP LOCKED
)
RETURNING *;

-- name: GetOutboxEventByID :one
SELECT * FROM outbox_events
WHERE id = $1;

-- name: MarkOutboxProcessed :exec
UPDATE outbox_events
SET processed_at = now()
WHERE id = $1;

-- name: MarkOutboxProcessedByAggregate :exec
UPDATE outbox_events
SET processed_at = now()
WHERE aggregate_id = $1 AND processed_at IS NULL;

-- name: ScheduleOutboxRetry :exec
UPDATE outbox_events
SET available_at = $2
WHERE id = $1;

-- name: GetOutboxStats :one
SELECT
  COUNT(*) FILTER (WHERE processed_at IS NULL)::bigint AS pending_count,
  COUNT(*) FILTER (WHERE processed_at IS NOT NULL)::bigint AS processed_count,
  COUNT(*)::bigint AS total_count
FROM outbox_events;
