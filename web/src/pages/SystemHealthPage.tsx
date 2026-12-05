import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Server,
  Cpu,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  HelpCircle,
} from 'lucide-react';
import { healthService } from '@/services/health';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type { SystemHealthResponse } from '@/types/minipay';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, Skeleton } from '@/components/ui/EmptyState';
import { parsePrometheusMetrics } from '@/utils/format';

function serviceBadge(state: string) {
  if (state === 'ok') {
    return (
      <Badge variant="success" dot>
        Healthy
      </Badge>
    );
  }
  if (state === 'unavailable') {
    return (
      <Badge variant="neutral" dot>
        Unavailable
      </Badge>
    );
  }
  return (
    <Badge variant="danger" dot>
      Unhealthy
    </Badge>
  );
}

export const SystemHealthPage: React.FC = () => {
  const { livePolling } = useAppStore();
  const [data, setData] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRawMetrics, setShowRawMetrics] = useState(false);

  const fetchHealth = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await healthService.getSystemHealth();
      setData(res);
      setError(null);
    } catch (err) {
      if (!silent) setError(extractErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth(false);
  }, [fetchHealth]);

  useEffect(() => {
    if (!livePolling) return;
    const id = setInterval(() => void fetchHealth(true), 4000);
    return () => clearInterval(id);
  }, [livePolling, fetchHealth]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <Card className="p-8 text-center">
        <AlertCircle className="h-8 w-8 text-rose-400 mx-auto mb-3" />
        <h2 className="text-sm font-semibold text-slate-100">Unable to fetch system health</h2>
        <p className="mt-1 text-xs text-slate-400">{error}</p>
        <Button size="sm" className="mt-4" onClick={() => void fetchHealth(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </Button>
      </Card>
    );
  }

  const parsedMetrics = parsePrometheusMetrics(data?.metrics.raw ?? '');
  const pgOk = data?.postgres === 'ok';
  const redisState =
    data?.redis === 'ok' ? 'ok' : data?.redis === 'unavailable' ? 'unavailable' : 'unhealthy';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">System Health & Telemetry</h2>
          <p className="text-xs text-slate-400">
            Live dependency probes (`/healthz`, `/readyz`), outbox queue depth, and Prometheus `/metrics`.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void fetchHealth(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Probe Now
        </Button>
      </div>

      {/* Infrastructure Probes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400 flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 text-indigo-400" /> PostgreSQL
              </span>
              {serviceBadge(pgOk ? 'ok' : 'unhealthy')}
            </div>
            <div className="mt-2.5 text-sm font-semibold text-slate-100">
              {pgOk ? 'Connected & Ready' : 'Connection Error'}
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500 truncate">
              {pgOk ? 'pgxpool ping succeeded' : data?.postgres}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400 flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-indigo-400" /> Redis Rate Limiter
              </span>
              {serviceBadge(redisState)}
            </div>
            <div className="mt-2.5 text-sm font-semibold text-slate-100">
              {redisState === 'ok'
                ? 'Connected'
                : redisState === 'unavailable'
                ? 'Not Configured'
                : 'Unreachable'}
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500 truncate">
              {redisState === 'ok' ? 'Token bucket active' : data?.redis}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400 flex items-center gap-1.5">
                <Server className="h-3.5 w-3.5 text-indigo-400" /> API `/healthz`
              </span>
              {serviceBadge(data?.api_healthz.state ?? 'unavailable')}
            </div>
            <div className="mt-2.5 text-sm font-semibold text-slate-100">
              Port {data?.api_port}
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500 truncate">
              {data?.api_healthz.state === 'unavailable'
                ? 'API process not running on port ' + data?.api_port
                : `HTTP ${data?.api_healthz.status_code} · ${data?.api_healthz.body}`}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400 flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-indigo-400" /> API `/readyz`
              </span>
              {serviceBadge(data?.api_readyz.state ?? 'unavailable')}
            </div>
            <div className="mt-2.5 text-sm font-semibold text-slate-100">
              Processor: {data?.processor}
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500 truncate">
              {data?.api_readyz.state === 'unavailable'
                ? 'Start with: minipay api'
                : `HTTP ${data?.api_readyz.status_code}`}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Queue & Processing Telemetry */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Transactional Outbox Queue</CardTitle>
            <Badge variant={data!.outbox_stats.pending_count === 0 ? 'success' : 'info'}>
              {data!.outbox_stats.pending_count} pending
            </Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Pending</div>
              <div className="mt-1 text-lg font-semibold text-indigo-400">
                {data!.outbox_stats.pending_count}
              </div>
            </div>
            <div className="rounded bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Processed</div>
              <div className="mt-1 text-lg font-semibold text-emerald-400">
                {data!.outbox_stats.processed_count}
              </div>
            </div>
            <div className="rounded bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Total Events</div>
              <div className="mt-1 text-lg font-semibold text-slate-200">
                {data!.outbox_stats.total_count}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Webhook & Payment Summary</CardTitle>
            <Badge variant="warning">Test Mode</Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">WH Succeeded</div>
              <div className="mt-1 text-lg font-semibold text-emerald-400">
                {data!.webhook_stats.succeeded_count}
              </div>
            </div>
            <div className="rounded bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">WH Dead</div>
              <div className="mt-1 text-lg font-semibold text-rose-400">
                {data!.webhook_stats.dead_count}
              </div>
            </div>
            <div className="rounded bg-[#090d16] border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">Total Payments</div>
              <div className="mt-1 text-lg font-semibold text-slate-200">
                {data!.payment_summary.total_count}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Prometheus Metrics */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>Prometheus `/metrics` Collector</CardTitle>
            {serviceBadge(data?.metrics.state ?? 'unavailable')}
          </div>
          {parsedMetrics.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowRawMetrics((s) => !s)}
            >
              {showRawMetrics ? 'Parsed Table' : 'Raw Exposition'}
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {data?.metrics.state !== 'ok' ? (
            <EmptyState
              icon={<HelpCircle className="h-5 w-5 text-slate-400" />}
              title="API `/metrics` endpoint unavailable"
              description={`Start the API server (\`minipay api\`) on port ${data?.api_port} to stream live Prometheus counters and histograms.`}
            />
          ) : showRawMetrics ? (
            <pre className="p-4 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-96 bg-[#090d16]">
              {data.metrics.raw}
            </pre>
          ) : parsedMetrics.length > 0 ? (
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b] sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Metric</th>
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 font-medium">Labels</th>
                    <th className="px-4 py-2.5 font-medium text-right">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {parsedMetrics.map((m, i) => (
                    <tr key={`${m.name}-${i}`} className="hover:bg-slate-800/30">
                      <td className="px-4 py-2 font-mono text-indigo-300">{m.name}</td>
                      <td className="px-4 py-2 text-slate-400">{m.type || 'gauge'}</td>
                      <td className="px-4 py-2 font-mono text-[11px] text-slate-400">
                        {Object.keys(m.labels).length > 0
                          ? Object.entries(m.labels)
                              .map(([k, v]) => `${k}="${v}"`)
                              .join(', ')
                          : '—'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-slate-100">
                        {m.value}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <span>Endpoint reachable, no metric samples emitted yet.</span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

