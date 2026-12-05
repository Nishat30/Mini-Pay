import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { riskService } from '@/services/risk';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type { Payment, RiskResponse } from '@/types/minipay';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { StatusBadge, Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState, Skeleton } from '@/components/ui/EmptyState';
import { decodeBase64Json, formatCurrency, formatDateTime } from '@/utils/format';

export const RiskPage: React.FC = () => {
  const { openPaymentDetail, addToast, livePolling } = useAppStore();
  const [data, setData] = useState<RiskResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [ruleFilter, setRuleFilter] = useState('all');

  const [pendingAction, setPendingAction] = useState<{
    payment: Payment;
    action: 'approve' | 'decline';
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fetchRisk = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await riskService.getRiskData({
        outcome: outcomeFilter !== 'all' ? outcomeFilter : undefined,
        rule: ruleFilter !== 'all' ? ruleFilter : undefined,
      });
      setData(res);
      setError(null);
    } catch (err) {
      if (!silent) setError(extractErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [outcomeFilter, ruleFilter]);

  useEffect(() => {
    void fetchRisk(false);
  }, [fetchRisk]);

  useEffect(() => {
    if (!livePolling) return;
    const id = setInterval(() => void fetchRisk(true), 3500);
    return () => clearInterval(id);
  }, [livePolling, fetchRisk]);

  const handleConfirmReview = async () => {
    if (!pendingAction) return;
    setSubmitting(true);
    try {
      const res = await riskService.reviewPayment(pendingAction.payment.id, pendingAction.action);
      addToast({ title: 'Risk Review Complete', description: res.message, variant: 'success' });
      setPendingAction(null);
      await fetchRisk(true);
    } catch (err) {
      addToast({ title: 'Review Action Failed', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const reviews = data?.reviews ?? [];
  const decisions = data?.decisions ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Risk Monitoring</h2>
          <p className="text-xs text-slate-400">
            Review flagged transactions, inspect rule triggers, and approve or decline payments.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void fetchRisk(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* Active Risk Rules */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(data?.rules ?? []).map((r) => (
          <Card key={r.name}>
            <CardContent className="p-4 flex items-start gap-3">
              <div className="h-8 w-8 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-semibold text-slate-100">{r.name}</span>
                  <Badge variant="info">Active Rule</Badge>
                </div>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">{r.description}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Review Queue */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>Pending Review Queue</CardTitle>
            <Badge variant={reviews.length > 0 ? 'warning' : 'success'}>
              {reviews.length} awaiting
            </Badge>
          </div>
        </CardHeader>
        {loading && !data ? (
          <div className="p-4 space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : error && !data ? (
          <div className="p-6 text-center text-xs text-rose-400">{error}</div>
        ) : reviews.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Payment ID</th>
                  <th className="px-4 py-2.5 font-medium">Merchant</th>
                  <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Created</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {reviews.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-800/30">
                    <td
                      onClick={() => openPaymentDetail(p.id)}
                      className="px-4 py-3 font-mono text-indigo-300 cursor-pointer hover:underline"
                    >
                      {p.id}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-400">{p.merchant_id}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-amber-300">
                      {formatCurrency(p.amount, p.currency)}
                    </td>
                    <td className="px-4 py-3 text-slate-400">{formatDateTime(p.created_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setPendingAction({ payment: p, action: 'decline' })}
                        >
                          <XCircle className="h-3.5 w-3.5" /> Decline
                        </Button>
                        <Button
                          variant="success"
                          size="sm"
                          onClick={() => setPendingAction({ payment: p, action: 'approve' })}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<ShieldCheck className="h-5 w-5 text-emerald-400" />}
            title="Review queue is clear"
            description="No payments are currently awaiting manual risk review."
          />
        )}
      </Card>

      {/* Risk Decision History */}
      <Card>
        <CardHeader className="flex-wrap gap-3">
          <CardTitle>Risk Decision History</CardTitle>
          <div className="flex items-center gap-2">
            <select
              value={ruleFilter}
              onChange={(e) => setRuleFilter(e.target.value)}
              className="rounded-md border border-slate-700/80 bg-[#090d16] px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All Rules</option>
              <option value="amount_cap">amount_cap</option>
              <option value="velocity">velocity</option>
            </select>
            <select
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value)}
              className="rounded-md border border-slate-700/80 bg-[#090d16] px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All Outcomes</option>
              <option value="allow">allow</option>
              <option value="review">review</option>
              <option value="block">block</option>
            </select>
          </div>
        </CardHeader>

        {decisions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Payment ID</th>
                  <th className="px-4 py-2.5 font-medium">Rule</th>
                  <th className="px-4 py-2.5 font-medium">Outcome</th>
                  <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Detail</th>
                  <th className="px-4 py-2.5 font-medium text-right">Evaluated At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {decisions.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => openPaymentDetail(d.payment_id)}
                    className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2.5 font-mono text-indigo-300">{d.payment_id}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-200">{d.rule}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={d.outcome} />
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-200">
                      {d.amount !== undefined ? formatCurrency(d.amount, d.currency) : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400 max-w-xs truncate">
                      {JSON.stringify(decodeBase64Json(d.detail))}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-400">
                      {formatDateTime(d.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No risk decisions recorded"
            description="Submit a payment >= $500 in the Playground to trigger amount_cap review or >= $5,000 to trigger block."
          />
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction?.action === 'approve'
            ? 'Approve Payment & Settle'
            : 'Decline Flagged Payment'
        }
        description={
          pendingAction
            ? pendingAction.action === 'approve'
              ? `Are you sure you want to approve ${pendingAction.payment.id} (${formatCurrency(
                  pendingAction.payment.amount,
                  pendingAction.payment.currency
                )})? It will transition to processing and settle via the processor.`
              : `Are you sure you want to decline ${pendingAction.payment.id} (${formatCurrency(
                  pendingAction.payment.amount,
                  pendingAction.payment.currency
                )})? It will transition to failed with code risk_declined.`
            : ''
        }
        confirmLabel={pendingAction?.action === 'approve' ? 'Approve & Settle' : 'Decline Payment'}
        variant={pendingAction?.action === 'approve' ? 'success' : 'danger'}
        loading={submitting}
        onConfirm={() => void handleConfirmReview()}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
};

