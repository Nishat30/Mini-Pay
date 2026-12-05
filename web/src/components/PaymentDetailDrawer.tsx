import React, { useEffect, useState } from 'react';
import {
  X,
  CheckCircle2,
  XCircle,
  RotateCcw,
  KeyRound,
  BookOpen,
  Webhook,
  ShieldAlert,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { paymentsService } from '@/services/payments';
import { riskService } from '@/services/risk';
import { webhooksService } from '@/services/webhooks';
import { extractErrorMessage } from '@/services/api';
import type { PaymentDetailResponse } from '@/types/minipay';
import { StatusBadge, Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Skeleton } from '@/components/ui/EmptyState';
import { formatCurrency, formatDateTime, unwrapInt, unwrapText, decodeBase64Json } from '@/utils/format';

export const PaymentDetailDrawer: React.FC<{ onActionComplete?: () => void }> = ({
  onActionComplete,
}) => {
  const { selectedPaymentId, closePaymentDetail, addToast } = useAppStore();
  const [data, setData] = useState<PaymentDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [refundAmount, setRefundAmount] = useState('');
  const [confirmAction, setConfirmAction] = useState<null | {
    type: 'approve' | 'decline' | 'refund';
    title: string;
    description: string;
  }>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadDetail = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await paymentsService.getPaymentDetail(id);
      setData(res);
      const remaining = res.payment.amount - res.payment.amount_refunded;
      setRefundAmount(remaining > 0 ? String(remaining) : '');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedPaymentId) {
      void loadDetail(selectedPaymentId);
    } else {
      setData(null);
    }
  }, [selectedPaymentId]);

  if (!selectedPaymentId) return null;

  const handleConfirm = async () => {
    if (!confirmAction || !data) return;
    setSubmitting(true);
    try {
      if (confirmAction.type === 'approve' || confirmAction.type === 'decline') {
        const res = await riskService.reviewPayment(data.payment.id, confirmAction.type);
        addToast({ title: 'Review Updated', description: res.message, variant: 'success' });
      } else if (confirmAction.type === 'refund') {
        const amt = parseInt(refundAmount, 10);
        const res = await paymentsService.refundPayment(data.payment.id, amt);
        addToast({ title: 'Refund Issued', description: res.message, variant: 'success' });
      }
      setConfirmAction(null);
      await loadDetail(data.payment.id);
      onActionComplete?.();
    } catch (err) {
      addToast({ title: 'Action Failed', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryWebhook = async (deliveryId: string) => {
    try {
      const res = await webhooksService.retryWebhook(deliveryId);
      addToast({ title: 'Webhook Queued', description: res.message, variant: 'success' });
      if (data) await loadDetail(data.payment.id);
    } catch (err) {
      addToast({ title: 'Retry Failed', description: extractErrorMessage(err), variant: 'error' });
    }
  };

  const p = data?.payment;
  const remainingRefundable = p ? p.amount - p.amount_refunded : 0;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[1px]">
      <div className="relative w-full max-w-2xl bg-[#0b101b] border-l border-slate-800 h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#0f1623]">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-semibold text-slate-100">Payment Details</h2>
              {p && <StatusBadge status={p.status} />}
            </div>
            <p className="mt-0.5 text-xs font-mono text-slate-400">{selectedPaymentId}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadDetail(selectedPaymentId)}
              title="Refresh"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            <button
              onClick={closePaymentDetail}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && !data && (
            <div className="space-y-4">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          )}

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
              {error}
            </div>
          )}

          {data && p && (
            <>
              {/* Summary Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3">
                  <div className="text-[11px] text-slate-400">Amount</div>
                  <div className="mt-1 text-base font-semibold text-white">
                    {formatCurrency(p.amount, p.currency)}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">{p.amount} minor units</div>
                </div>
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3">
                  <div className="text-[11px] text-slate-400">Refunded</div>
                  <div className="mt-1 text-base font-semibold text-slate-200">
                    {formatCurrency(p.amount_refunded, p.currency)}
                  </div>
                  <div className="text-[10px] text-slate-500">{p.currency.toUpperCase()}</div>
                </div>
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3">
                  <div className="text-[11px] text-slate-400">Merchant</div>
                  <div className="mt-1 text-xs font-medium text-slate-200 truncate">
                    {data.merchant?.name || p.merchant_id}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">{p.merchant_id}</div>
                </div>
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3">
                  <div className="text-[11px] text-slate-400">Processor</div>
                  <div className="mt-1 text-xs font-medium text-slate-200">{p.processor}</div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    {unwrapText(p.processor_ref) || unwrapText(p.failure_code) || '—'}
                  </div>
                </div>
              </div>

              {/* Contextual Admin Actions */}
              {p.status === 'requires_review' && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-amber-300">Manual Risk Review Required</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Approve to enqueue for settlement, or decline to mark failed (`risk_declined`).
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setConfirmAction({
                          type: 'decline',
                          title: 'Decline Flagged Payment',
                          description: `Decline ${p.id} (${formatCurrency(p.amount, p.currency)})? This transitions the payment to failed with code risk_declined.`,
                        })
                      }
                    >
                      <XCircle className="h-3.5 w-3.5" /> Decline
                    </Button>
                    <Button
                      variant="success"
                      size="sm"
                      onClick={() =>
                        setConfirmAction({
                          type: 'approve',
                          title: 'Approve Flagged Payment',
                          description: `Approve ${p.id} (${formatCurrency(p.amount, p.currency)}) and settle via processor?`,
                        })
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Settle
                    </Button>
                  </div>
                </div>
              )}

              {p.status === 'succeeded' && remainingRefundable > 0 && (
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Issue Partial or Full Refund</div>
                    <div className="text-[11px] text-slate-400">
                      Remaining refundable: {formatCurrency(remainingRefundable, p.currency)} ({remainingRefundable} minor units)
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={remainingRefundable}
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(e.target.value)}
                      className="w-28 rounded-md border border-slate-700 bg-[#090d16] px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:border-indigo-500 focus:outline-none"
                      placeholder="Cents"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!refundAmount || Number(refundAmount) <= 0 || Number(refundAmount) > remainingRefundable}
                      onClick={() =>
                        setConfirmAction({
                          type: 'refund',
                          title: 'Confirm Refund',
                          description: `Issue a refund of ${formatCurrency(Number(refundAmount), p.currency)} (${refundAmount} minor units) for payment ${p.id}?`,
                        })
                      }
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Refund
                    </Button>
                  </div>
                </div>
              )}

              {/* Idempotency Info */}
              <section className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Idempotency Record</span>
                </div>
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3.5 text-xs">
                  {data.idempotency && data.idempotency.key ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="col-span-2">
                        <div className="text-[11px] text-slate-400">Idempotency-Key</div>
                        <div className="mt-0.5 font-mono text-slate-200 break-all">{data.idempotency.key}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Replays Served</div>
                        <div className="mt-0.5 font-semibold text-indigo-400">{data.idempotency.replay_count ?? 0}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Conflicts Blocked</div>
                        <div className="mt-0.5 font-semibold text-amber-400">{data.idempotency.conflict_count ?? 0}</div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-slate-500">No idempotency key record linked.</span>
                  )}
                </div>
              </section>

              {/* Risk Decisions */}
              <section className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                  <span>Risk Decisions</span>
                </div>
                {data.risk_decisions && data.risk_decisions.length > 0 ? (
                  <div className="rounded-md border border-slate-800 bg-[#0f1623] divide-y divide-slate-800/80">
                    {data.risk_decisions.map((rd) => (
                      <div key={rd.id} className="p-3 flex items-start justify-between gap-3 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-medium text-slate-200">{rd.rule}</span>
                            <StatusBadge status={rd.outcome} />
                          </div>
                          <pre className="mt-1.5 text-[11px] font-mono text-slate-400 whitespace-pre-wrap">
                            {JSON.stringify(decodeBase64Json(rd.detail), null, 2)}
                          </pre>
                        </div>
                        <span className="text-[11px] text-slate-500 shrink-0">{formatDateTime(rd.created_at)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3 text-xs text-slate-500">
                    No risk rule violations recorded.
                  </div>
                )}
              </section>

              {/* Lifecycle Timeline */}
              <section className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Payment Lifecycle Timeline</span>
                </div>
                <div className="rounded-md border border-slate-800 bg-[#0f1623] p-4">
                  {data.events && data.events.length > 0 ? (
                    <div className="space-y-3">
                      {data.events.map((ev, idx) => (
                        <div key={ev.id} className="flex items-start gap-3">
                          <div className="flex flex-col items-center">
                            <div className="h-2.5 w-2.5 rounded-full bg-indigo-500 mt-1" />
                            {idx < (data.events?.length ?? 0) - 1 && (
                              <div className="w-px h-6 bg-slate-800 mt-1" />
                            )}
                          </div>
                          <div className="flex-1 flex items-center justify-between text-xs">
                            <div>
                              <span className="text-slate-400 font-mono">
                                {unwrapText(ev.from_status) || 'init'}
                              </span>
                              <span className="mx-1.5 text-slate-600">→</span>
                              <StatusBadge status={ev.to_status} />
                              {unwrapText(ev.reason) && (
                                <span className="ml-2 text-slate-400">({unwrapText(ev.reason)})</span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-500">{formatDateTime(ev.created_at)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-slate-500">No lifecycle events found.</span>
                  )}
                </div>
              </section>

              {/* Double-Entry Ledger Entries */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Double-Entry Ledger</span>
                  </div>
                  <Badge variant={data.ledger_balanced ? 'success' : 'danger'}>
                    {data.ledger_balanced
                      ? `Balanced (Debits = Credits = ${formatCurrency(data.debits_total, p.currency)})`
                      : 'Unbalanced'}
                  </Badge>
                </div>
                {data.ledger_entries && data.ledger_entries.length > 0 ? (
                  <div className="rounded-md border border-slate-800 bg-[#0f1623] overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                        <tr>
                          <th className="px-3 py-2 font-medium">Account</th>
                          <th className="px-3 py-2 font-medium">Tx Kind</th>
                          <th className="px-3 py-2 font-medium">Direction</th>
                          <th className="px-3 py-2 font-medium text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {data.ledger_entries.map((le) => (
                          <tr key={le.id}>
                            <td className="px-3 py-2 font-mono text-slate-200">{le.account_kind}</td>
                            <td className="px-3 py-2 text-slate-400">{le.transaction_kind}</td>
                            <td className="px-3 py-2">
                              <Badge variant={le.direction === 'debit' ? 'info' : 'success'}>
                                {le.direction}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-200">
                              {formatCurrency(le.amount, le.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3 text-xs text-slate-500">
                    No ledger movements recorded (only settled/refunded payments post ledger entries).
                  </div>
                )}
              </section>

              {/* Webhook Deliveries */}
              <section className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Webhook className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Webhook Deliveries</span>
                </div>
                {data.webhooks && data.webhooks.length > 0 ? (
                  <div className="rounded-md border border-slate-800 bg-[#0f1623] divide-y divide-slate-800/70">
                    {data.webhooks.map((wh) => (
                      <div key={wh.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-slate-200">{wh.event_type || wh.id}</span>
                            <StatusBadge status={wh.state} />
                            <span className="text-[11px] text-slate-400">Attempts: {wh.attempts}</span>
                            {unwrapInt(wh.last_status) !== null && (
                              <span className="font-mono text-[11px] text-slate-400">
                                HTTP {unwrapInt(wh.last_status)}
                              </span>
                            )}
                          </div>
                          {unwrapText(wh.last_error) && (
                            <div className="mt-1 text-[11px] text-rose-400 font-mono">
                              {unwrapText(wh.last_error)}
                            </div>
                          )}
                        </div>
                        {wh.state === 'dead' && (
                          <Button size="sm" variant="outline" onClick={() => void handleRetryWebhook(wh.id)}>
                            <RotateCcw className="h-3 w-3" /> Retry
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-md border border-slate-800 bg-[#0f1623] p-3 text-xs text-slate-500">
                    No webhook deliveries triggered for this payment yet.
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title ?? ''}
        description={confirmAction?.description ?? ''}
        variant={confirmAction?.type === 'decline' ? 'danger' : 'primary'}
        loading={submitting}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};

