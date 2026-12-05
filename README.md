# MiniPay

A payments backend in Go demonstrating correctness under retries and races, double-entry accounting, reliable webhook delivery, and production engineering habits.

## The Problem

When a client initiates a payment over an unreliable network, connection drops and HTTP timeouts leave the client uncertain whether the charge succeeded. If the client retries blindly without end-to-end idempotency, the payment gateway creates a second charge, resulting in customer double-billing and costly dispute fees. Payment backends must safely absorb network drops, client retries, and concurrent retry storms while guaranteeing that money moves exactly once. MiniPay solves this by combining single-transaction idempotency keys, atomic row locks, and immutable double-entry ledger bookkeeping.

```mermaid
flowchart TD
  subgraph WithoutIdempotency["WITHOUT Idempotency (Double Charge Bug)"]
    direction TB
    C1["Client"] -->|"1. POST /v1/payments ($50)"| S1["Backend"]
    S1 -->|"Charge $50"| B1[("Bank / Ledger")]
    S1 -.-x|"Network Timeout (Dropped)"| C1
    C1 -->|"2. Retry POST /v1/payments ($50)"| S1
    S1 -->|"Duplicate charge $50"| B1
    Note1["Result: Customer billed $100 (2 charges)!"]
  end

  subgraph WithIdempotency["WITH MiniPay Idempotency (Safe Retries)"]
    direction TB
    C2["Client"] -->|"1. POST /v1/payments (Key: ABC)"| S2["MiniPay"]
    S2 -->|"Atomic Lock + Charge $50"| B2[("Postgres Ledger")]
    S2 -.-x|"Network Timeout (Dropped)"| C2
    C2 -->|"2. Retry POST /v1/payments (Key: ABC)"| S2
    S2 -->|"Key ABC cached: replay 201 response"| C2
    Note2["Result: Customer billed $50 (1 charge, 0 duplicates)!"]
  end
```

### What This Project Guarantees

- **Zero Duplicate Charges Under Concurrent Retries**: An incoming `Idempotency-Key` locks the request atomically within a single PostgreSQL transaction; identical concurrent retries wait on the row lock and receive the cached response without re-executing charges (*Proven by `test/idempotency_admin_integration_test.go` and Admin Dashboard "Simulate 20x Concurrent Retry Storm" displaying 1 payment + 19 replays $\to$ 0 duplicate charges*).
- **Immutable Double-Entry Ledger Invariants**: Money movement is never stored as loose balance numbers; every settled payment and refund posts balanced debit/credit entries strictly enforcing $\sum \text{debits} - \sum \text{credits} = 0$ via deferred database triggers (*Proven by `test/phase1_integration_test.go::TestLedgerTriggers` and CLI `minipay admin check-ledger`*).
- **Reliable Webhook Delivery with SSRF Defense**: Transactional outbox pattern guarantees at-least-once webhook delivery with HMAC-SHA256 signatures, exponential backoff, and full RFC 1918/link-local/metadata SSRF filtering (*Proven by `test/phase2_integration_test.go::TestWebhookDeliverySuccess` and `TestSSRFPrevention`*).
- **Race-Safe State Machine & Non-Over-Refund Guarantee**: Payments transition deterministically through validated states, and concurrent refunds cannot exceed captured amounts even under parallel execution (*Proven by `test/phase3_integration_test.go::TestConcurrentPartialRefunds` and DB constraint `assert_refund_cap`*).

## Architecture

```mermaid
flowchart LR
  M[Merchant server] -->|"POST /v1/payments with Idempotency-Key"| A1
  subgraph API["API process: minipay api"]
    A1[Auth and rate limit] --> A2[Idempotency layer] --> A3[Payment handlers]
  end
  subgraph WK["Worker: minipay worker"]
    W1[Outbox relay]
    W2[Webhook dispatcher]
    W3[Processor adapter]
  end
  A1 -->|token bucket| R[(Redis)]
  A3 -->|one transaction| PG[(PostgreSQL)]
  W1 -->|claim with lease| PG
  W2 -->|"signed POST, retried"| H[Merchant webhook endpoint]
  W3 --> S[Simulator or Stripe test mode]
  S -.->|webhook callback| A1
```

## Quickstart

### 1. Prerequisites & Infrastructure

```bash
# 1. Clone and enter the project
git clone https://github.com/Nishat30/Mini-Pay.git
cd Mini-Pay

# 2. Copy environment config
cp .env.example .env

# 3. Start dependencies (Postgres 16, Redis 7)
make up

# 4. Run database migrations
make migrate
```

### 2. Run the Backend Services (`server/`)

Open separate terminals inside `server/` for the backend processes:

```bash
# Terminal 1: Start the HTTP API server (:8080)
cd server && go run ./cmd/minipay api

# Terminal 2: Start the background worker (outbox settlement & webhook dispatcher)
cd server && go run ./cmd/minipay worker

# Terminal 3: Start the Admin Dashboard backend (:8081)
cd server && go run ./cmd/minipay admin dashboard -port 8081 -user admin -pass secret
```

### 3. Run the Frontend Console (`web/`)

```bash
# Terminal 4: Install dependencies and start the Vite dev server (:5173)
cd web
cp .env.example .env
npm install
npm run dev
```

Open **`http://localhost:5173`** in your browser and sign in with the admin credentials passed to `minipay admin dashboard` (default: `admin` / `secret`).

> **Note:** The Vite dev server proxies `/api` and `/simulate-retry-storm` requests to `http://localhost:8081` (or `VITE_API_BASE_URL` in `web/.env`). Start `minipay api` (:8080) if you want `/healthz`, `/readyz`, and Prometheus `/metrics` probes on the **System Health** page to report live status.

## Stack

| Component | Choice | Justification |
|-----------|--------|---------------|
| Language | Go 1.25 | Concurrency, single binary, strong stdlib |
| Database | PostgreSQL 16 | ACID, deferred triggers, FOR UPDATE SKIP LOCKED |
| Cache | Redis 7 | Rate limiting only, behind interface |
| SQL | pgx v5 + sqlc + golang-migrate | Type-safe generated code from SQL |
| HTTP | net/http (Go 1.22+ routing) | No extra dependency needed |
| Logging | log/slog | Standard library structured logging |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, Recharts, Zustand | Interactive infrastructure console in `web/` |
| Testing | testcontainers-go, k6, toxiproxy | Real dependencies, load testing, fault injection |

See [ADR 0001](docs/adr/0001-stack-and-why.md) for the full rationale.

## Development

```bash
make up               # Start Postgres and Redis
make down             # Stop services
make test             # Unit tests with -race
make test-integration # Integration tests (needs running services)
make lint             # golangci-lint + go vet
make migrate          # Apply migrations
make build            # Build binary to bin/
```

## Project Status

- [x] Phase 0: Bootstrap — project scaffold, health checks, CI
- [x] Phase 1: Foundation — payments, single-transaction idempotency, double-entry ledger, outbox worker
- [x] Phase 2: Webhooks — SSRF defense (RFC 1918, link-local, cloud metadata), HMAC-SHA256 signatures, retry dispatcher
- [x] Phase 3: Refunds & Stripe Adapter — concurrency protection (`FOR UPDATE` + DB check constraint), ledger reversals, Stripe testmode adapter
- [x] Phase 4: Production Habits & Polish — token-bucket rate limiting (Redis + in-memory fallback), multi-tier risk engine (`amount_cap`, `velocity`), Prometheus metrics (`/metrics`), admin CLI review workflow & dashboard

## Admin Operations

```bash
# Check ledger invariants across all accounts
go run ./cmd/minipay admin check-ledger

# Create a new merchant
go run ./cmd/minipay admin create-merchant -name "Acme Corp"

# List payments awaiting risk review
go run ./cmd/minipay admin list-reviews

# Approve or decline a payment under review
go run ./cmd/minipay admin review-payment -id pay_01M... -action approve

# Inspect risk rule evaluation decisions
go run ./cmd/minipay admin inspect-risk -id pay_01M...

# Launch the administrative web dashboard (:8081)
go run ./cmd/minipay admin dashboard -port 8081
```

## Documentation

- [Architecture](docs/architecture.md) — Component diagrams, state machine, sequences
- [Code Map](docs/code-map.md) — Every file and its purpose
- [Work Log](docs/work-log.md) — What was built and why
- [Design Decisions](docs/adr/) — ADRs for every non-obvious choice

## Security

- API keys stored as SHA-256 hashes only
- Stripe live keys (`sk_live_`) rejected at startup
- No secrets in git — see `.env.example`
- All secrets from `crypto/rand`, compared in constant time

