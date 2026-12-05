export type PaymentStatus =
  | 'processing'
  | 'requires_review'
  | 'succeeded'
  | 'failed'
  | 'refunded';

export interface PgTimestamptz {
  Time?: string;
  Valid?: boolean;
}

export interface PgText {
  String?: string;
  Valid?: boolean;
}

export interface PgInt4 {
  Int32?: number;
  Valid?: boolean;
}

export interface Payment {
  id: string;
  merchant_id: string;
  amount: number;
  amount_refunded: number;
  currency: string;
  status: PaymentStatus;
  processor: string;
  processor_ref: PgText | string | null;
  failure_code: PgText | string | null;
  metadata: Record<string, unknown> | string | null;
  version: number;
  created_at: PgTimestamptz | string;
  updated_at: PgTimestamptz | string;
}

export interface MerchantSummary {
  id: string;
  name: string;
  webhook_url: string;
}

export interface PaymentEvent {
  id: number;
  payment_id: string;
  from_status: PgText | string | null;
  to_status: string;
  reason: PgText | string | null;
  created_at: PgTimestamptz | string;
}

export interface LedgerEntry {
  id: number;
  transaction_id: string;
  account_id: string;
  direction: 'debit' | 'credit';
  amount: number;
  currency: string;
  account_kind: string;
  merchant_id?: PgText | string | null;
  payment_id?: string;
  transaction_kind: string;
  reference: string;
  created_at: PgTimestamptz | string;
}

export interface WebhookDelivery {
  id: string;
  merchant_id: string;
  merchant_name?: string;
  webhook_url?: PgText | string | null;
  event_id: number;
  event_type?: string;
  payment_id?: string;
  state: 'pending' | 'succeeded' | 'dead';
  attempts: number;
  next_attempt_at: PgTimestamptz | string;
  last_status: PgInt4 | number | null;
  last_error: PgText | string | null;
  created_at: PgTimestamptz | string;
}

export interface RiskDecision {
  id: number;
  payment_id: string;
  rule: string;
  outcome: 'allow' | 'review' | 'block';
  detail: unknown;
  created_at: PgTimestamptz | string;
  merchant_id?: string;
  amount?: number;
  currency?: string;
  payment_status?: PaymentStatus;
}

export interface IdempotencyRecord {
  merchant_id?: string;
  key?: string;
  endpoint?: string;
  request_hash?: string;
  state?: string;
  status_code?: PgInt4 | number | null;
  replay_count?: number;
  conflict_count?: number;
  last_replayed_at?: PgTimestamptz | string;
  created_at?: PgTimestamptz | string;
}

export interface PaymentAnalytics {
  total_count: number;
  total_volume: number;
  succeeded_count: number;
  failed_count: number;
  processing_count: number;
  requires_review_count: number;
  refunded_count: number;
}

export interface VolumeBucket {
  bucket: PgTimestamptz | string;
  volume: number;
  total_count: number;
  succeeded_count: number;
  failed_count: number;
}

export interface IdempotencyStats {
  total_keys: number;
  total_replays: number;
  total_conflicts: number;
  in_flight_count: number;
}

export interface DuplicateCheck {
  total_retries: number;
  duplicate_payments: number;
}

export interface WebhookStats {
  total_count: number;
  pending_count: number;
  succeeded_count: number;
  dead_count: number;
}

export interface OutboxStats {
  pending_count: number;
  processed_count: number;
  total_count: number;
}

export interface OverviewResponse {
  analytics: PaymentAnalytics;
  volume_series: VolumeBucket[] | null;
  ledger_ok: boolean;
  violation_count: number;
  idempotency_stats: IdempotencyStats;
  duplicate_check: DuplicateCheck;
  webhook_stats: WebhookStats;
  outbox_stats: OutboxStats;
  recent_payments: Payment[] | null;
  recent_webhooks: WebhookDelivery[] | null;
}

export interface PaymentsPageResponse {
  payments: Payment[] | null;
  total: number;
  page: number;
  limit: number;
  merchants: MerchantSummary[];
}

export interface PaymentDetailResponse {
  payment: Payment;
  merchant: MerchantSummary;
  events: PaymentEvent[] | null;
  ledger_entries: LedgerEntry[] | null;
  ledger_balanced: boolean;
  debits_total: number;
  credits_total: number;
  idempotency: IdempotencyRecord;
  webhooks: WebhookDelivery[] | null;
  risk_decisions: RiskDecision[] | null;
}

export interface RiskRuleInfo {
  name: string;
  description: string;
  review_at?: number;
  block_at?: number;
  max_count?: number;
  window?: string;
}

export interface RiskResponse {
  reviews: Payment[] | null;
  decisions: RiskDecision[] | null;
  rules: RiskRuleInfo[];
}

export interface WebhooksResponse {
  deliveries: WebhookDelivery[] | null;
  stats: WebhookStats;
}

export interface LedgerTotals {
  total_debits: number;
  total_credits: number;
  total_entries: number;
  total_transactions: number;
}

export interface LedgerViolation {
  check: string;
  description: string;
}

export interface LedgerResponse {
  entries: LedgerEntry[] | null;
  totals: LedgerTotals;
  invariant_verified: boolean;
  ledger_ok: boolean;
  violations: LedgerViolation[] | null;
  page: number;
  limit: number;
}

export interface SystemHealthResponse {
  environment: string;
  api_port: number;
  admin_port: number;
  processor: string;
  postgres: string;
  redis: string;
  api_healthz: { state: string; status_code: number; body: string };
  api_readyz: { state: string; status_code: number; body: string };
  metrics: { state: string; raw: string };
  outbox_stats: OutboxStats;
  webhook_stats: WebhookStats;
  payment_summary: PaymentAnalytics;
}

export interface PlaygroundExecuteResponse {
  status_code: number;
  idempotent_replayed: boolean;
  idempotency_key: string;
  payment_id: string;
  request_payload: Record<string, unknown>;
  response: Record<string, unknown>;
}

export interface CreatePaymentBatchResponse {
  success: boolean;
  payment_id: string;
  payments_created: number;
  replays_served: number;
  idempotency_key: string;
  response: Record<string, unknown>;
}

