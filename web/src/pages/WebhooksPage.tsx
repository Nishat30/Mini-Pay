import React, { useCallback, useEffect, useState } from 'react';
import {
  Webhook as WebhookIcon,
  RotateCcw,
  Search,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { webhooksService } from '@/services/webhooks';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type { WebhookDelivery, WebhooksResponse } from '@/types/minipay';
import { Card, CardContent } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState, Skeleton } from '@/components/ui/EmptyState';
import { formatDateTime, unwrapInt, unwrapText } from '@/utils/format';

export const WebhooksPage: React.FC = () => {
  const { openPaymentDetail, addToast, livePolling } = useAppStore();
  const [data, setData] = useState<WebhooksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [stateFilter, setStateFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedDelivery, setSelectedDelivery] = useState<WebhookDelivery | null>(null);
  const [retryTarget, setRetryTarget] = useState<WebhookDelivery | null>(null);
  const [retrying, setRetrying] = useState(false);

  const fetchWebhooks = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await webhooksService.listWebhooks({
        state: stateFilter !== 'all' ? stateFilter : undefined,
        search: search.trim() || undefined,
      });
      setData(res);
      setError(null);
    } catch (err) {
      if (!silent) setError(extractErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [stateFilter, search]);

  useEffect(() => {
    void fetchWebhooks(false);
  }, [fetchWebhooks]);

  useEffect(() => {
    if (!livePolling) return;
    const id = setInterval(() => void fetchWebhooks(true), 3500);
    return () => clearInterval(id);
  }, [livePolling, fetchWebhooks]);

  const handleConfirmRetry = async () => {
    if (!retryTarget) return;
    setRetrying(true);
    try {
      const res = await webhooksService.retryWebhook(retryTarget.id);
      addToast({ title: 'Webhook Queued', description: res.message, variant: 'success' });
      setRetryTarget(null);
      await fetchWebhooks(true);
    } catch (err) {
      addToast({ title: 'Retry Failed', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setRetrying(false);
    }
  };

  const stats = data?.stats;
  const deliveries = data?.deliveries ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Webhook Monitoring</h2>
          <p className="text-xs text-slate-400">
            Outbox-backed signed deliveries, exponential retry schedule, and dead-letter queue.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void fetchWebhooks(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Total Deliveries</div>
            <div className="mt-1.5 text-2xl font-semibold text-white">{stats?.total_count ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Succeeded</div>
            <div className="mt-1.5 text-2xl font-semibold text-emerald-400">
              {stats?.succeeded_count ?? 0}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Pending / Retrying</div>
            <div className="mt-1.5 text-2xl font-semibold text-indigo-400">
              {stats?.pending_count ?? 0}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Dead-Lettered</div>
            <div className="mt-1.5 text-2xl font-semibold text-rose-400">
              {stats?.dead_count ?? 0}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search delivery ID, payment ID, or event type..."
              className="w-full rounded-md border border-slate-700/80 bg-[#090d16] pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All States</option>
            <option value="pending">pending</option>
            <option value="succeeded">succeeded</option>
            <option value="dead">dead</option>
          </select>
        </div>
      </Card>

      {/* Table */}
      <Card>
        {loading && !data ? (
          <div className="p-4 space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : error && !data ? (
          <div className="p-6 text-center text-xs text-rose-400">{error}</div>
        ) : deliveries.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                <tr>
                  <th className="px-4 py-3 font-medium">Delivery / Event</th>
                  <th className="px-4 py-3 font-medium">Merchant Endpoint</th>
                  <th className="px-4 py-3 font-medium">State</th>
                  <th className="px-4 py-3 font-medium">HTTP</th>
                  <th className="px-4 py-3 font-medium">Attempts</th>
                  <th className="px-4 py-3 font-medium">Next Retry</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {deliveries.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => setSelectedDelivery(d)}
                    className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono text-slate-200">{d.event_type || 'webhook.event'}</div>
                      <div className="text-[11px] font-mono text-slate-500">{d.id}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-200">{d.merchant_name || d.merchant_id}</div>
                      <div className="text-[11px] font-mono text-slate-500 max-w-[220px] truncate">
                        {unwrapText(d.webhook_url) || 'No URL configured'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={d.state} />
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-300">
                      {unwrapInt(d.last_status) !== null ? unwrapInt(d.last_status) : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-300">{d.attempts}</td>
                    <td className="px-4 py-3 text-slate-400">{formatDateTime(d.next_attempt_at)}</td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      {d.state === 'dead' && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setRetryTarget(d)}
                        >
                          <RotateCcw className="h-3 w-3" /> Retry
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<WebhookIcon className="h-5 w-5" />}
            title="No webhook deliveries found"
            description="Webhook deliveries are created automatically when payments settle or fail."
          />
        )}
      </Card>

      {/* Delivery Detail Modal */}
      {selectedDelivery && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-800 bg-[#0f1623] shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-100">Webhook Delivery Details</span>
                <StatusBadge status={selectedDelivery.state} />
              </div>
              <button
                onClick={() => setSelectedDelivery(null)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-slate-400">Delivery ID</div>
                  <div className="mt-0.5 font-mono text-slate-200 break-all">{selectedDelivery.id}</div>
                </div>
                <div>
                  <div className="text-slate-400">Event Type</div>
                  <div className="mt-0.5 font-mono text-slate-200">{selectedDelivery.event_type}</div>
                </div>
                <div>
                  <div className="text-slate-400">Aggregate / Payment</div>
                  <button
                    onClick={() => {
                      if (selectedDelivery.payment_id) {
                        setSelectedDelivery(null);
                        openPaymentDetail(selectedDelivery.payment_id);
                      }
                    }}
                    className="mt-0.5 font-mono text-indigo-400 hover:underline cursor-pointer"
                  >
                    {selectedDelivery.payment_id || '—'}
                  </button>
                </div>
                <div>
                  <div className="text-slate-400">Attempts / Last HTTP</div>
                  <div className="mt-0.5 font-mono text-slate-200">
                    {selectedDelivery.attempts} attempts ·{' '}
                    {unwrapInt(selectedDelivery.last_status) ?? 'No response'}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-slate-400 mb-1">Destination Endpoint</div>
                <div className="rounded bg-[#090d16] border border-slate-800 px-3 py-2 font-mono text-slate-300 break-all">
                  {unwrapText(selectedDelivery.webhook_url) || 'Not configured'}
                </div>
              </div>

              {unwrapText(selectedDelivery.last_error) && (
                <div>
                  <div className="text-slate-400 mb-1">Last Error</div>
                  <div className="rounded bg-rose-500/10 border border-rose-500/25 px-3 py-2 font-mono text-rose-300 break-all">
                    {unwrapText(selectedDelivery.last_error)}
                  </div>
                </div>
              )}

              <div className="rounded-md border border-slate-800 bg-[#0b101b] p-3">
                <div className="flex items-center gap-1.5 font-medium text-slate-200 mb-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Signing & SSRF Protection</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Deliveries are signed with <code className="text-slate-300">X-MiniPay-Signature: t=&lt;unix&gt;,v1=&lt;hmac_sha256&gt;</code> and validated by the SSRF-safe dialer. Merchant signing secrets are never exposed in the UI.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-800 bg-[#0b101b] rounded-b-lg">
              {selectedDelivery.state === 'dead' && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    const target = selectedDelivery;
                    setSelectedDelivery(null);
                    setRetryTarget(target);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Queue Immediate Retry
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setSelectedDelivery(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(retryTarget)}
        title="Retry Dead-Letter Webhook"
        description={`Reset attempts to 0 and re-queue webhook delivery ${retryTarget?.id ?? ''} for immediate dispatch?`}
        confirmLabel="Queue Retry"
        variant="primary"
        loading={retrying}
        onConfirm={() => void handleConfirmRetry()}
        onCancel={() => setRetryTarget(null)}
      />
    </div>
  );
};
