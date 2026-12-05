import React, { useCallback, useEffect, useState } from 'react';
import {
  Play,
  RefreshCw,
  Copy,
  CheckCircle2,
  XCircle,
  KeyRound,
  ShieldAlert,
  Webhook as WebhookIcon,
  Zap,
  RotateCcw,
  BookOpen,
} from 'lucide-react';
import { paymentsService } from '@/services/payments';
import { riskService } from '@/services/risk';
import { webhooksService } from '@/services/webhooks';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type {
  MerchantSummary,
  PaymentDetailResponse,
  PlaygroundExecuteResponse,
  WebhookDelivery,
} from '@/types/minipay';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { formatCurrency, formatDateTime, unwrapInt, unwrapText } from '@/utils/format';

function randomKey(prefix = 'pg') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export const PlaygroundPage: React.FC = () => {
  const { addToast, openPaymentDetail } = useAppStore();

  const [merchants, setMerchants] = useState<MerchantSummary[]>([]);
  const [merchantId, setMerchantId] = useState('');
  const [amount, setAmount] = useState('4200');
  const [currency, setCurrency] = useState('usd');
  const [description, setDescription] = useState('Order #1042');
  const [idempotencyKey, setIdempotencyKey] = useState(() => randomKey('pay'));
  const [autoSettle, setAutoSettle] = useState(true);
  const [concurrency, setConcurrency] = useState(1);

  const [executing, setExecuting] = useState(false);
  const [execHistory, setExecHistory] = useState<PlaygroundExecuteResponse[]>([]);
  const [batchSummary, setBatchSummary] = useState<{
    payments_created: number;
    replays_served: number;
    idempotency_key: string;
    payment_id: string;
  } | null>(null);

  const [activeDetail, setActiveDetail] = useState<PaymentDetailResponse | null>(null);
  const [deadWebhooks, setDeadWebhooks] = useState<WebhookDelivery[]>([]);
  const [confirmReview, setConfirmReview] = useState<'approve' | 'decline' | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const loadContext = useCallback(async () => {
    try {
      const [payPage, whPage] = await Promise.all([
        paymentsService.listPayments({ page: 1, limit: 1 }),
        webhooksService.listWebhooks({ state: 'dead' }),
      ]);
      setMerchants(payPage.merchants);
      if (!merchantId && payPage.merchants.length > 0) {
        setMerchantId(payPage.merchants[0].id);
      }
      setDeadWebhooks(whPage.deliveries ?? []);
    } catch {
      // ignore initial background load failures
    }
  }, [merchantId]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const loadPaymentDetail = async (id: string) => {
    try {
      const detail = await paymentsService.getPaymentDetail(id);
      setActiveDetail(detail);
    } catch {
      // ignore if payment not created (e.g., 409 conflict)
    }
  };

  const runSingle = async (overrides?: {
    amount?: number;
    currency?: string;
    description?: string;
    idempotency_key?: string;
    auto_settle?: boolean;
  }) => {
    const amt = overrides?.amount ?? parseInt(amount, 10);
    if (!amt || amt <= 0) {
      addToast({ title: 'Invalid Amount', description: 'Enter a positive integer in minor units.', variant: 'error' });
      return;
    }
    const key = overrides?.idempotency_key ?? idempotencyKey.trim();
    if (!key) {
      addToast({ title: 'Missing Key', description: 'Idempotency-Key is required.', variant: 'error' });
      return;
    }

    setExecuting(true);
    setBatchSummary(null);
    try {
      const res = await paymentsService.executePlayground({
        merchant_id: merchantId || undefined,
        amount: amt,
        currency: overrides?.currency ?? currency,
        description: overrides?.description ?? description,
        idempotency_key: key,
        auto_settle: overrides?.auto_settle ?? autoSettle,
      });
      setExecHistory((prev) => [res, ...prev].slice(0, 6));
      if (res.payment_id) {
        await loadPaymentDetail(res.payment_id);
      }
      if (res.idempotent_replayed) {
        addToast({
          title: 'Idempotent Replay (No Double Charge)',
          description: `HTTP ${res.status_code} · Replayed cached response for ${res.payment_id}`,
          variant: 'info',
        });
      } else if (res.status_code >= 400) {
        addToast({
          title: `Rejected (HTTP ${res.status_code})`,
          description: 'Idempotency key reused with a different request body.',
          variant: 'warning',
        });
      } else {
        addToast({
          title: `Payment Executed (HTTP ${res.status_code})`,
          description: `Payment ${res.payment_id} processed.`,
          variant: 'success',
        });
      }
      await loadContext();
    } catch (err) {
      addToast({ title: 'Execution Failed', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setExecuting(false);
    }
  };

  const runBatchStorm = async () => {
    const amt = parseInt(amount, 10);
    if (!amt || amt <= 0) return;
    setExecuting(true);
    try {
      const res = await paymentsService.createPaymentBatch({
        merchant_id: merchantId || undefined,
        amount: amt,
        currency,
        idempotency_key: idempotencyKey,
        concurrency,
      });
      setBatchSummary({
        payments_created: res.payments_created,
        replays_served: res.replays_served,
        idempotency_key: res.idempotency_key,
        payment_id: res.payment_id,
      });
      if (res.payment_id) {
        await loadPaymentDetail(res.payment_id);
      }
      addToast({
        title: `Concurrent Storm (${concurrency}x)`,
        description: `Created ${res.payments_created} payment, served ${res.replays_served} safe replays.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({ title: 'Batch Failed', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setExecuting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (concurrency > 1) {
      await runBatchStorm();
    } else {
      await runSingle();
    }
  };

  const handleScenario = async (scenario: 1 | 2 | 3 | 4 | 5 | 6) => {
    if (scenario === 1) {
      const k = randomKey('sc1_ok');
      setAmount('4200');
      setCurrency('usd');
      setDescription('Scenario 1: Normal checkout');
      setIdempotencyKey(k);
      setConcurrency(1);
      setAutoSettle(true);
      await runSingle({ amount: 4200, idempotency_key: k, auto_settle: true, description: 'Scenario 1: Normal checkout' });
    } else if (scenario === 2) {
      const k = randomKey('sc2_idem');
      setAmount('2500');
      setCurrency('usd');
      setIdempotencyKey(k);
      setConcurrency(1);
      setAutoSettle(true);
      await runSingle({ amount: 2500, idempotency_key: k, auto_settle: true, description: 'Scenario 2: Idempotency' });
    } else if (scenario === 3) {
      const k = randomKey('sc3_review');
      setAmount('60000');
      setCurrency('usd');
      setDescription('Scenario 3: High-value review ($600)');
      setIdempotencyKey(k);
      setConcurrency(1);
      setAutoSettle(false);
      await runSingle({ amount: 60000, idempotency_key: k, auto_settle: false, description: 'Scenario 3: High-value review ($600)' });
    } else if (scenario === 4) {
      const k = randomKey('sc4_block');
      setAmount('600000');
      setCurrency('usd');
      setDescription('Scenario 4: Risk cap block ($6,000)');
      setIdempotencyKey(k);
      setConcurrency(1);
      setAutoSettle(false);
      await runSingle({ amount: 600000, idempotency_key: k, auto_settle: false, description: 'Scenario 4: Risk cap block ($6,000)' });
    } else if (scenario === 5) {
      const k = randomKey('sc5_fail');
      setAmount('1999');
      setCurrency('usd');
      setDescription('Scenario 5: Simulator decline (..99)');
      setIdempotencyKey(k);
      setConcurrency(1);
      setAutoSettle(true);
      await runSingle({ amount: 1999, idempotency_key: k, auto_settle: true, description: 'Scenario 5: Simulator decline (..99)' });
    } else if (scenario === 6) {
      if (deadWebhooks.length === 0) {
        await paymentsService.generateDemoTraffic();
        await loadContext();
        addToast({
          title: 'Seeded Dead Webhook',
          description: 'Generated demo dead webhook delivery. Click Retry below to dispatch.',
          variant: 'info',
        });
      } else {
        const target = deadWebhooks[0];
        const res = await webhooksService.retryWebhook(target.id);
        addToast({ title: 'Webhook Retried', description: res.message, variant: 'success' });
        await loadContext();
      }
    }
  };

  const handleConfirmReview = async () => {
    if (!confirmReview || !activeDetail) return;
    setReviewing(true);
    try {
      const res = await riskService.reviewPayment(activeDetail.payment.id, confirmReview);
      addToast({ title: 'Review Complete', description: res.message, variant: 'success' });
      setConfirmReview(null);
      await loadPaymentDetail(activeDetail.payment.id);
    } catch (err) {
      addToast({ title: 'Review Failed', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setReviewing(false);
    }
  };

  const latestExec = execHistory[0];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-slate-100">Interactive Payment Playground</h2>
        <p className="text-xs text-slate-400">
          Execute real requests against the Go backend to verify idempotency, risk rules, settlement, double-entry ledger, and webhooks.
        </p>
      </div>

      {/* 6 Guided Scenarios */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <button
          onClick={() => void handleScenario(1)}
          disabled={executing}
          className="text-left rounded-lg border border-slate-800 bg-[#0f1623] hover:border-emerald-500/40 p-3.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-400">Scenario 1 · Success</span>
            <Badge variant="success">$42.00</Badge>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Submit valid payment, settle via simulator, and inspect balanced ledger postings.
          </p>
        </button>

        <button
          onClick={() => void handleScenario(2)}
          disabled={executing}
          className="text-left rounded-lg border border-slate-800 bg-[#0f1623] hover:border-indigo-500/40 p-3.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-400">Scenario 2 · Idempotency</span>
            <Badge variant="info">Replay & Conflict</Badge>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Create payment with key, then use Replay or Conflict buttons below to test safety.
          </p>
        </button>

        <button
          onClick={() => void handleScenario(3)}
          disabled={executing}
          className="text-left rounded-lg border border-slate-800 bg-[#0f1623] hover:border-amber-500/40 p-3.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-400">Scenario 3 · Risk Review</span>
            <Badge variant="warning">$600.00</Badge>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Triggers `amount_cap` (&ge; $500) → `requires_review`, then approve or decline live.
          </p>
        </button>

        <button
          onClick={() => void handleScenario(4)}
          disabled={executing}
          className="text-left rounded-lg border border-slate-800 bg-[#0f1623] hover:border-rose-500/40 p-3.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-400">Scenario 4 · Risk Block</span>
            <Badge variant="danger">$6,000.00</Badge>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Triggers `amount_cap` (&ge; $5,000) → immediate `failed` (`risk_blocked`).
          </p>
        </button>

        <button
          onClick={() => void handleScenario(5)}
          disabled={executing}
          className="text-left rounded-lg border border-slate-800 bg-[#0f1623] hover:border-rose-500/40 p-3.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-400">Scenario 5 · Card Decline</span>
            <Badge variant="danger">$19.99 (..99)</Badge>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Deterministic simulator suffix `99` → `card_declined` with zero ledger movement.
          </p>
        </button>

        <button
          onClick={() => void handleScenario(6)}
          disabled={executing}
          className="text-left rounded-lg border border-slate-800 bg-[#0f1623] hover:border-indigo-500/40 p-3.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-400">Scenario 6 · Webhook Retry</span>
            <Badge variant="neutral">{deadWebhooks.length} dead</Badge>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            {deadWebhooks.length > 0
              ? `Retry dead webhook ${deadWebhooks[0].id} and reset to pending.`
              : 'Seed a dead-letter webhook and queue immediate retry.'}
          </p>
        </button>
      </div>

      {/* Main Split: Request Builder + Live Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Request Form */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Payment Request Builder</CardTitle>
            <Badge variant="info">POST /v1/payments</Badge>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Merchant</label>
                <select
                  value={merchantId}
                  onChange={(e) => setMerchantId(e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  {merchants.length === 0 && <option value="">Default Demo Merchant</option>}
                  {merchants.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Amount (minor units)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-xs font-mono text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  <div className="mt-1 text-[11px] text-slate-400">
                    Preview: {formatCurrency(Number(amount) || 0, currency)}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-xs font-mono text-slate-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="usd">USD</option>
                    <option value="eur">EUR</option>
                    <option value="gbp">GBP</option>
                    <option value="inr">INR</option>
                    <option value="jpy">JPY</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-300">Idempotency-Key</label>
                  <button
                    type="button"
                    onClick={() => setIdempotencyKey(randomKey('pay'))}
                    className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    Generate new key
                  </button>
                </div>
                <input
                  type="text"
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-xs font-mono text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Concurrency</label>
                  <select
                    value={concurrency}
                    onChange={(e) => setConcurrency(Number(e.target.value))}
                    className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value={1}>1x (Single Request)</option>
                    <option value={5}>5x Concurrent Storm</option>
                    <option value={10}>10x Concurrent Storm</option>
                    <option value={20}>20x Concurrent Storm</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 pt-5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSettle}
                    onChange={(e) => setAutoSettle(e.target.checked)}
                    className="rounded border-slate-700 bg-[#090d16] text-indigo-600"
                  />
                  <span>Auto-settle via PSP</span>
                </label>
              </div>

              <div className="pt-2 space-y-2">
                <Button type="submit" className="w-full" disabled={executing}>
                  <Play className="h-3.5 w-3.5" />
                  {executing
                    ? 'Executing...'
                    : concurrency > 1
                    ? `Fire ${concurrency}x Concurrent Requests`
                    : 'Submit Payment'}
                </Button>

                {concurrency === 1 && (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={executing}
                      onClick={() => void runSingle()}
                      title="Re-send exact same payload and Idempotency-Key"
                    >
                      <Copy className="h-3 w-3" /> Replay Same Key
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={executing}
                      onClick={() =>
                        void runSingle({
                          amount: (parseInt(amount, 10) || 1000) + 500,
                        })
                      }
                      title="Reuse same key with modified amount to trigger conflict"
                    >
                      <Zap className="h-3 w-3 text-amber-400" /> Conflict (Alter Body)
                    </Button>
                  </div>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Right: Response & Deep Inspection */}
        <div className="lg:col-span-7 space-y-5">
          {/* Batch Storm Result */}
          {batchSummary && (
            <Card className="border-indigo-500/30 bg-indigo-500/5">
              <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-indigo-300">
                    Concurrent Retry Storm Result
                  </div>
                  <div className="mt-1 text-xs text-slate-300">
                    Created <span className="font-semibold text-white">{batchSummary.payments_created}</span> payment ·
                    Served <span className="font-semibold text-emerald-400">{batchSummary.replays_served}</span> replays ·
                    Key <span className="font-mono text-slate-400">{batchSummary.idempotency_key}</span>
                  </div>
                </div>
                {batchSummary.payment_id && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openPaymentDetail(batchSummary.payment_id)}
                  >
                    Inspect {batchSummary.payment_id}
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {/* Latest Request & Response Viewer */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <CardTitle>Request & Response Inspector</CardTitle>
                {latestExec && (
                  <>
                    <Badge variant={latestExec.status_code < 300 ? 'success' : 'danger'}>
                      HTTP {latestExec.status_code}
                    </Badge>
                    {latestExec.idempotent_replayed && (
                      <Badge variant="info">Idempotent-Replayed: true</Badge>
                    )}
                  </>
                )}
              </div>
              {execHistory.length > 0 && (
                <span className="text-[11px] text-slate-400">{execHistory.length} recent runs</span>
              )}
            </CardHeader>
            <CardContent className="space-y-3">
              {latestExec ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] font-medium text-slate-400 mb-1">
                      Request Payload (Key: <span className="font-mono">{latestExec.idempotency_key}</span>)
                    </div>
                    <pre className="rounded-md border border-slate-800 bg-[#090d16] p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-48">
                      {JSON.stringify(latestExec.request_payload, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-400 mb-1">API Response Body</div>
                    <pre className="rounded-md border border-slate-800 bg-[#090d16] p-3 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-48">
                      {JSON.stringify(latestExec.response, null, 2)}
                    </pre>
                  </div>
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-slate-500">
                  Submit a payment or select a scenario above to inspect the live HTTP request & response.
                </div>
              )}

              {execHistory.length > 1 && (
                <div className="pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-medium text-slate-400 mb-1.5">Execution Log</div>
                  <div className="space-y-1">
                    {execHistory.map((item, idx) => (
                      <div
                        key={`${item.idempotency_key}-${idx}`}
                        className="flex items-center justify-between text-[11px] font-mono px-2.5 py-1.5 rounded bg-[#090d16] border border-slate-800/80"
                      >
                        <span className="text-slate-300 truncate max-w-[200px]">{item.idempotency_key}</span>
                        <div className="flex items-center gap-2">
                          {item.idempotent_replayed && <Badge variant="info">REPLAYED</Badge>}
                          <Badge variant={item.status_code < 300 ? 'success' : 'danger'}>
                            HTTP {item.status_code}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Active Payment Deep State: Lifecycle + Risk + Ledger + Webhooks */}
          {activeDetail && (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <CardTitle>Live Payment State</CardTitle>
                  <StatusBadge status={activeDetail.payment.status} />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void loadPaymentDetail(activeDetail.payment.id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openPaymentDetail(activeDetail.payment.id)}
                  >
                    Full Drawer
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-5 text-xs">
                {activeDetail.payment.status === 'requires_review' && (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-amber-300 font-medium">
                      <ShieldAlert className="h-4 w-4" />
                      <span>Payment paused in `requires_review`</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="danger" onClick={() => setConfirmReview('decline')}>
                        <XCircle className="h-3.5 w-3.5" /> Decline
                      </Button>
                      <Button size="sm" variant="success" onClick={() => setConfirmReview('approve')}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Settle
                      </Button>
                    </div>
                  </div>
                )}

                {/* Lifecycle Events */}
                <div>
                  <div className="font-semibold text-slate-200 mb-2 flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                    <span>State Transitions ({activeDetail.payment.id})</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(activeDetail.events ?? []).map((ev, i) => (
                      <React.Fragment key={ev.id}>
                        {i > 0 && <span className="text-slate-600">→</span>}
                        <div className="inline-flex items-center gap-1.5 rounded border border-slate-800 bg-[#090d16] px-2.5 py-1">
                          <StatusBadge status={ev.to_status} />
                          {unwrapText(ev.reason) && (
                            <span className="text-[10px] text-slate-400">({unwrapText(ev.reason)})</span>
                          )}
                        </div>
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                {/* Ledger Entries */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                      <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Double-Entry Ledger Postings</span>
                    </span>
                    <Badge variant={activeDetail.ledger_balanced ? 'success' : 'danger'}>
                      {activeDetail.ledger_balanced ? 'Balanced' : 'Unbalanced'}
                    </Badge>
                  </div>
                  {activeDetail.ledger_entries && activeDetail.ledger_entries.length > 0 ? (
                    <div className="rounded border border-slate-800 overflow-x-auto">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-[#090d16] text-slate-400 border-b border-slate-800">
                          <tr>
                            <th className="px-3 py-1.5">Account</th>
                            <th className="px-3 py-1.5">Direction</th>
                            <th className="px-3 py-1.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {activeDetail.ledger_entries.map((le) => (
                            <tr key={le.id}>
                              <td className="px-3 py-1.5 font-mono text-slate-200">{le.account_kind}</td>
                              <td className="px-3 py-1.5">
                                <Badge variant={le.direction === 'debit' ? 'info' : 'success'}>
                                  {le.direction}
                                </Badge>
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono text-slate-100">
                                {formatCurrency(le.amount, le.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-slate-500">No ledger entries posted for this state.</div>
                  )}
                </div>

                {/* Webhooks */}
                <div>
                  <div className="font-semibold text-slate-200 mb-2 flex items-center gap-1.5">
                    <WebhookIcon className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Webhook Deliveries</span>
                  </div>
                  {activeDetail.webhooks && activeDetail.webhooks.length > 0 ? (
                    <div className="space-y-1.5">
                      {activeDetail.webhooks.map((wh) => (
                        <div
                          key={wh.id}
                          className="flex items-center justify-between rounded border border-slate-800 bg-[#090d16] px-3 py-2"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-slate-200">{wh.event_type || wh.id}</span>
                            <StatusBadge status={wh.state} />
                            <span className="text-slate-400">
                              Attempts: {wh.attempts} · HTTP {unwrapInt(wh.last_status) ?? '—'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-slate-500">{formatDateTime(wh.created_at)}</span>
                            {wh.state === 'dead' && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void webhooksService.retryWebhook(wh.id).then(() => loadPaymentDetail(activeDetail.payment.id))}
                              >
                                <RotateCcw className="h-3 w-3" /> Retry
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-500">No webhook deliveries linked yet.</div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmReview)}
        title={confirmReview === 'approve' ? 'Approve Payment' : 'Decline Payment'}
        description={
          confirmReview === 'approve'
            ? `Approve ${activeDetail?.payment.id} and settle via simulator?`
            : `Decline ${activeDetail?.payment.id} and transition to failed?`
        }
        variant={confirmReview === 'approve' ? 'success' : 'danger'}
        loading={reviewing}
        onConfirm={() => void handleConfirmReview()}
        onCancel={() => setConfirmReview(null)}
      />
    </div>
  );
};

