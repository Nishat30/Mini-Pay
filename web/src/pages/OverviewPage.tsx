import React, { useCallback, useEffect, useState } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
} from 'recharts';
import {
  DollarSign,
  Activity,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldCheck,
  KeyRound,
  Sparkles,
  RefreshCw,
  ArrowUpRight,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { paymentsService } from '@/services/payments';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type { OverviewResponse } from '@/types/minipay';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { StatusBadge, Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, Skeleton } from '@/components/ui/EmptyState';
import { formatCurrency, formatDateTime, formatShortTime, unwrapInt, unwrapText } from '@/utils/format';

export const OverviewPage: React.FC = () => {
  const { livePolling, setLastUpdatedAt, openPaymentDetail, addToast } = useAppStore();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const fetchOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await paymentsService.getOverview();
      setData(res);
      setError(null);
      setLastUpdatedAt(new Date().toLocaleTimeString());
    } catch (err) {
      if (!silent) setError(extractErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [setLastUpdatedAt]);

  useEffect(() => {
    void fetchOverview(false);
  }, [fetchOverview]);

  useEffect(() => {
    if (!livePolling) return;
    const id = setInterval(() => void fetchOverview(true), 3000);
    return () => clearInterval(id);
  }, [livePolling, fetchOverview]);

  const handleGenerateDemo = async () => {
    setSeeding(true);
    try {
      const res = await paymentsService.generateDemoTraffic();
      addToast({ title: 'Demo Traffic Generated', description: res.message, variant: 'success' });
      await fetchOverview(true);
    } catch (err) {
      addToast({ title: 'Failed to Generate Traffic', description: extractErrorMessage(err), variant: 'error' });
    } finally {
      setSeeding(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <Card className="p-8 text-center">
        <AlertTriangle className="h-8 w-8 text-rose-400 mx-auto mb-3" />
        <h2 className="text-sm font-semibold text-slate-100">Unable to load overview</h2>
        <p className="mt-1 text-xs text-slate-400">{error}</p>
        <Button size="sm" className="mt-4" onClick={() => void fetchOverview(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </Button>
      </Card>
    );
  }

  const a = data!.analytics;
  const completedCount = a.succeeded_count + a.failed_count + a.refunded_count;
  const successRate =
    completedCount > 0 ? (((a.succeeded_count + a.refunded_count) / completedCount) * 100).toFixed(1) : '0.0';

  const chartSeries = (data?.volume_series ?? []).map((b) => ({
    time: formatShortTime(b.bucket),
    volumeUsd: Number((b.volume / 100).toFixed(2)),
    count: b.total_count,
  }));

  const statusDistribution = [
    { name: 'Succeeded', value: a.succeeded_count, color: '#10b981' },
    { name: 'Processing', value: a.processing_count, color: '#6366f1' },
    { name: 'Review', value: a.requires_review_count, color: '#f59e0b' },
    { name: 'Failed', value: a.failed_count, color: '#f43f5e' },
    { name: 'Refunded', value: a.refunded_count, color: '#94a3b8' },
  ];

  const recentWebhooks = data?.recent_webhooks ?? [];
  const webhookFailures = recentWebhooks.filter((w) => w.state === 'dead' || unwrapText(w.last_error) !== '');

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Infrastructure Overview</h2>
          <p className="text-xs text-slate-400">
            Real-time payment processing, idempotency protection, and ledger invariants.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" size="sm" onClick={() => void fetchOverview(false)}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          <Button variant="primary" size="sm" onClick={() => void handleGenerateDemo()} disabled={seeding}>
            <Sparkles className="h-3.5 w-3.5" />
            {seeding ? 'Generating...' : 'Generate Demo Traffic'}
          </Button>
        </div>
      </div>

      {/* Primary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Settled Volume</span>
              <DollarSign className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-white">
              {formatCurrency(a.total_volume, 'usd')}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Across {a.total_count} total transactions
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Success Rate</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-white">{successRate}%</div>
            <div className="mt-1 text-[11px] text-slate-400">
              {a.succeeded_count} succeeded · {a.failed_count} failed · {a.refunded_count} refunded
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>In-Flight & Review</span>
              <Clock className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-white">
              {a.processing_count + a.requires_review_count}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {a.processing_count} processing · {a.requires_review_count} awaiting review
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Ledger & Idempotency</span>
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className="text-lg font-semibold text-white">
                {data!.ledger_ok ? 'Balanced' : `${data!.violation_count} Violations`}
              </span>
              <Badge variant={data!.ledger_ok ? 'success' : 'danger'}>
                {data!.ledger_ok ? '0 violations' : 'Action needed'}
              </Badge>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {data!.duplicate_check.total_retries} retries → {data!.duplicate_check.duplicate_payments} duplicates
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Guarantee & Health Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="bg-[#0c121e]">
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-md bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-200">Idempotency Protection</div>
                <div className="text-[11px] text-slate-400">
                  {data!.idempotency_stats.total_keys} keys · {data!.idempotency_stats.total_replays} replays · {data!.idempotency_stats.total_conflicts} conflicts
                </div>
              </div>
            </div>
            <Link to="/playground" className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-0.5">
              Test <ArrowUpRight className="h-3 w-3" />
            </Link>
          </CardContent>
        </Card>

        <Card className="bg-[#0c121e]">
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                <Activity className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-200">Outbox Queue</div>
                <div className="text-[11px] text-slate-400">
                  {data!.outbox_stats.pending_count} pending · {data!.outbox_stats.processed_count} processed
                </div>
              </div>
            </div>
            <Link to="/health" className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-0.5">
              Health <ArrowUpRight className="h-3 w-3" />
            </Link>
          </CardContent>
        </Card>

        <Card className="bg-[#0c121e]">
          <CardContent className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-200">Webhook Deliveries</div>
                <div className="text-[11px] text-slate-400">
                  {data!.webhook_stats.succeeded_count} ok · {data!.webhook_stats.pending_count} pending · {data!.webhook_stats.dead_count} dead
                </div>
              </div>
            </div>
            <Link to="/webhooks" className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-0.5">
              Inspect <ArrowUpRight className="h-3 w-3" />
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Transaction Volume Over Time (7 Days)</CardTitle>
            <span className="text-[11px] text-slate-400">Settled USD equivalent</span>
          </CardHeader>
          <CardContent className="h-64">
            {chartSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="volFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="time" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis
                    stroke="#64748b"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f1623',
                      borderColor: '#1e293b',
                      borderRadius: '6px',
                      fontSize: '12px',
                    }}
                    formatter={(value: number) => [`$${value.toFixed(2)}`, 'Volume']}
                  />
                  <Area
                    type="monotone"
                    dataKey="volumeUsd"
                    stroke="#6366f1"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#volFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState
                title="No volume data yet"
                description="Create a payment or generate demo traffic to see volume over time."
                className="h-full py-6"
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment Status Distribution</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {a.total_count > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={statusDistribution} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                  <XAxis type="number" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    stroke="#94a3b8"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    width={72}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f1623',
                      borderColor: '#1e293b',
                      borderRadius: '6px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={18}>
                    {statusDistribution.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState
                title="No payments recorded"
                description="Status distribution will populate once transactions are created."
                className="h-full py-6"
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bottom Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Recent Transactions</CardTitle>
            <Link to="/payments" className="text-xs text-indigo-400 hover:text-indigo-300">
              View all
            </Link>
          </CardHeader>
          <div className="overflow-x-auto">
            {data?.recent_payments && data.recent_payments.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Payment ID</th>
                    <th className="px-4 py-2.5 font-medium">Merchant</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                    <th className="px-4 py-2.5 font-medium text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.recent_payments.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => openPaymentDetail(p.id)}
                      className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5 font-mono text-indigo-300">{p.id}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-400">{p.merchant_id}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-100">
                        {formatCurrency(p.amount, p.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-400">
                        {formatDateTime(p.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <EmptyState
                title="No recent transactions"
                description="Run a payment in the Playground or generate demo traffic."
              />
            )}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Webhook Failures</CardTitle>
            <Link to="/webhooks" className="text-xs text-indigo-400 hover:text-indigo-300">
              View all
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {webhookFailures.length > 0 ? (
              <div className="divide-y divide-slate-800/70">
                {webhookFailures.slice(0, 6).map((w) => (
                  <div key={w.id} className="px-4 py-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-slate-200">{w.event_type || w.id}</span>
                      <StatusBadge status={w.state} />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>{w.merchant_name || w.merchant_id}</span>
                      <span>
                        {unwrapInt(w.last_status) !== null ? `HTTP ${unwrapInt(w.last_status)}` : 'Network err'} · {w.attempts} attempts
                      </span>
                    </div>
                    {unwrapText(w.last_error) && (
                      <div className="mt-1 text-[11px] font-mono text-rose-400 truncate">
                        {unwrapText(w.last_error)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title="No webhook failures"
                description="All recent webhook deliveries succeeded or are pending."
                className="py-10"
              />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

