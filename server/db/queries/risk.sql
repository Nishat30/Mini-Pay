-- name: InsertRiskDecision :one
INSERT INTO risk_decisions (payment_id, rule, outcome, detail, created_at)
VALUES ($1, $2, $3, $4, now())
RETURNING *;

-- name: ListRiskDecisionsForPayment :many
SELECT * FROM risk_decisions
WHERE payment_id = $1
ORDER BY created_at ASC;

-- name: ListRecentRiskDecisions :many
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
WHERE (sqlc.narg('outcome')::text IS NULL OR rd.outcome = sqlc.narg('outcome'))
  AND (sqlc.narg('rule')::text IS NULL OR rd.rule = sqlc.narg('rule'))
ORDER BY rd.created_at DESC
LIMIT $1 OFFSET $2;

