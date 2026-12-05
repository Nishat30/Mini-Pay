import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Search,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { ledgerService } from '@/services/ledger';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type { LedgerResponse } from '@/types/minipay';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, Skeleton } from '@/components/ui/EmptyState';
import { formatCurrency, formatDateTime } from '@/utils/format';

export const LedgerPage: React.FC = () => {
  const { openPaymentDetail, livePolling } = useAppStore();
  const [data, setData] = useState<LedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [direction, setDirection] = useState('all');
  const [search, setSearch] = useState('');

  const fetchLedger = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await ledgerService.getLedger({
        page,
        direction: direction !== 'all' ? direction : undefined,
        search: search.trim() || undefined,
      });
      setData(res);
      setError(null);
    } catch (err) {
      if (!silent) setError(extractErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, direction, search]);

  useEffect(() => {
    void fetchLedger(false);
  }, [fetchLedger]);

  useEffect(() => {
    if (!livePolling) return;
    const id = setInterval(() => void fetchLedger(true), 4500);
    return () => clearInterval(id);
  }, [livePolling, fetchLedger]);

  const totals = data?.totals;
  const entries = data?.entries ?? [];
  const totalPages = totals ? Math.max(1, Math.ceil(totals.total_entries / (data?.limit ?? 30))) : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Double-Entry Ledger</h2>
          <p className="text-xs text-slate-400">
            Immutable debit/credit postings enforced at PostgreSQL commit time (`assert_ledger_balanced`).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void fetchLedger(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Verify & Refresh
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Total Debits</div>
            <div className="mt-1.5 text-xl font-semibold font-mono text-indigo-300">
              {formatCurrency(totals?.total_debits ?? 0, 'usd')}
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500">
              {totals?.total_debits ?? 0} minor units
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Total Credits</div>
            <div className="mt-1.5 text-xl font-semibold font-mono text-emerald-300">
              {formatCurrency(totals?.total_credits ?? 0, 'usd')}
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500">
              {totals?.total_credits ?? 0} minor units
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Ledger Postings</div>
            <div className="mt-1.5 text-xl font-semibold text-white">{totals?.total_entries ?? 0}</div>
            <div className="mt-1 text-[11px] text-slate-400">
              Across {totals?.total_transactions ?? 0} balanced transactions
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-slate-400">Backend Integrity Check</div>
            <div className="mt-1.5 flex items-center gap-2">
              {!data?.invariant_verified ? (
                <Badge variant="neutral">Unavailable</Badge>
              ) : data.ledger_ok ? (
                <>
                  <ShieldCheck className="h-5 w-5 text-emerald-400" />
                  <span className="text-sm font-semibold text-emerald-300">Verified Balanced</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-5 w-5 text-rose-400" />
                  <span className="text-sm font-semibold text-rose-300">
                    {data.violations?.length ?? 0} Violations
                  </span>
                </>
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              Computed via `ledgerService.CheckInvariants()`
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
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search payment ID, transaction ID, or reference..."
              className="w-full rounded-md border border-slate-700/80 bg-[#090d16] pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <select
            value={direction}
            onChange={(e) => {
              setDirection(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Directions</option>
            <option value="debit">debit</option>
            <option value="credit">credit</option>
          </select>
        </div>
      </Card>

      {/* Ledger Table */}
      <Card>
        {loading && !data ? (
          <div className="p-4 space-y-2.5">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : error && !data ? (
          <div className="p-6 text-center text-xs text-rose-400">{error}</div>
        ) : entries.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Transaction Ref</th>
                    <th className="px-4 py-3 font-medium">Payment</th>
                    <th className="px-4 py-3 font-medium">Account</th>
                    <th className="px-4 py-3 font-medium">Tx Kind</th>
                    <th className="px-4 py-3 font-medium">Direction</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium text-right">Posted At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {entries.map((e) => (
                    <tr
                      key={e.id}
                      onClick={() => openPaymentDetail(e.payment_id || '')}
                      className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-mono text-slate-200">{e.transaction_id}</div>
                        <div className="text-[11px] font-mono text-slate-500">{e.reference}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-indigo-300">{e.payment_id}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">{e.account_kind}</td>
                      <td className="px-4 py-2.5 text-slate-400">{e.transaction_kind}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={e.direction === 'debit' ? 'info' : 'success'}>
                          {e.direction}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-medium text-slate-100">
                        {formatCurrency(e.amount, e.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-400">
                        {formatDateTime(e.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-800 text-xs text-slate-400">
              <span>Page {page} of {totalPages}</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </>
        ) : (
          <EmptyState
            icon={<BookOpen className="h-5 w-5" />}
            title="No ledger entries yet"
            description="Succeeded and refunded payments generate balanced debit/credit postings here."
          />
        )}
      </Card>
    </div>
  );
};

