-- name: CreateAccountLazy :one
INSERT INTO ledger_accounts (id, merchant_id, kind, currency)
VALUES ($1, $2, $3, $4)
ON CONFLICT (merchant_id, kind, currency) DO NOTHING
RETURNING *;

-- name: GetAccount :one
SELECT * FROM ledger_accounts
WHERE (merchant_id = $1 OR (merchant_id IS NULL AND $1::varchar IS NULL))
  AND kind = $2
  AND currency = $3;

-- name: CreateLedgerTransaction :one
INSERT INTO ledger_transactions (id, payment_id, kind, reference, created_at)
VALUES ($1, $2, $3, $4, now())
ON CONFLICT (reference) DO NOTHING
RETURNING *;

-- name: GetLedgerTransactionByRef :one
SELECT * FROM ledger_transactions
WHERE reference = $1;

-- name: CreateLedgerEntry :one
INSERT INTO ledger_entries (transaction_id, account_id, direction, amount, currency)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetAccountBalance :one
SELECT COALESCE(SUM(CASE direction WHEN 'credit' THEN amount ELSE -amount END), 0)::bigint AS balance
FROM ledger_entries
WHERE account_id = $1;

-- name: CheckUnbalancedTransactions :many
SELECT transaction_id,
       COALESCE(SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END), 0)::bigint AS diff
FROM ledger_entries
GROUP BY transaction_id
HAVING COALESCE(SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END), 0) <> 0;

-- name: CheckCurrencyMismatchEntries :many
SELECT e.id, e.transaction_id, e.currency AS entry_currency, a.currency AS account_currency
FROM ledger_entries e
JOIN ledger_accounts a ON e.account_id = a.id
WHERE e.currency <> a.currency;

-- name: ListLedgerEntriesForPayment :many
SELECT e.id, e.transaction_id, e.account_id, e.direction, e.amount, e.currency, a.kind as account_kind, t.kind as transaction_kind, t.reference, t.created_at
FROM ledger_entries e
JOIN ledger_transactions t ON e.transaction_id = t.id
JOIN ledger_accounts a ON e.account_id = a.id
WHERE t.payment_id = $1
ORDER BY e.id ASC;

-- name: ListRecentLedgerEntriesAdmin :many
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
WHERE (sqlc.narg('direction')::text IS NULL OR e.direction = sqlc.narg('direction'))
  AND (sqlc.narg('search')::text IS NULL OR t.payment_id ILIKE '%' || sqlc.narg('search') || '%' OR t.reference ILIKE '%' || sqlc.narg('search') || '%' OR e.transaction_id ILIKE '%' || sqlc.narg('search') || '%')
ORDER BY e.id DESC
LIMIT $1 OFFSET $2;

-- name: GetLedgerTotals :one
SELECT
  COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE 0 END), 0)::bigint AS total_debits,
  COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE 0 END), 0)::bigint AS total_credits,
  COUNT(*)::bigint AS total_entries,
  COUNT(DISTINCT transaction_id)::bigint AS total_transactions
FROM ledger_entries;

