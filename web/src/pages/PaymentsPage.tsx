import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Filter,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ArrowUpDown,
} from 'lucide-react';
import { paymentsService } from '@/services/payments';
import { extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import type { PaymentsPageResponse } from '@/types/minipay';
import { Card } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, Skeleton } from '@/components/ui/EmptyState';
import { formatCurrency, formatDateTime, unwrapText } from '@/utils/format';

export const PaymentsPage: React.FC = () => {
  const { openPaymentDetail, livePolling } = useAppStore();
  const [data, setData] = useState<PaymentsPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [merchantId, setMerchantId] = useState('all');
  const [search, setSearch] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('created_desc');

  const fetchPayments = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await paymentsService.listPayments({
        page,
        limit: 20,
        status: status !== 'all' ? status : undefined,
        merchant_id: merchantId !== 'all' ? merchantId : undefined,
        search: search.trim() || undefined,
        min_amount: minAmount.trim() || undefined,
        max_amount: maxAmount.trim() || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        sort_by: sortBy,
      });
      setData(res);
      setError(null);
    } catch (err) {
      if (!silent) setError(extractErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, status, merchantId, search, minAmount, maxAmount, dateFrom, dateTo, sortBy]);

  useEffect(() => {
    void fetchPayments(false);
  }, [fetchPayments]);

  useEffect(() => {
    if (!livePolling) return;
    const id = setInterval(() => void fetchPayments(true), 4000);
    return () => clearInterval(id);
  }, [livePolling, fetchPayments]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  const resetFilters = () => {
    setPage(1);
    setStatus('all');
    setMerchantId('all');
    setSearch('');
    setMinAmount('');
    setMaxAmount('');
    setDateFrom('');
    setDateTo('');
    setSortBy('created_desc');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Payments Explorer</h2>
          <p className="text-xs text-slate-400">
            Search, filter, and inspect every transaction, lifecycle event, and ledger posting.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void fetchPayments(false)}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search payment ID, merchant, ref..."
              className="w-full rounded-md border border-slate-700/80 bg-[#090d16] pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="processing">processing</option>
            <option value="requires_review">requires_review</option>
            <option value="succeeded">succeeded</option>
            <option value="failed">failed</option>
            <option value="refunded">refunded</option>
          </select>

          <select
            value={merchantId}
            onChange={(e) => {
              setMerchantId(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Merchants</option>
            {(data?.merchants ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.id.slice(0, 12)}...)
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="created_desc">Newest First</option>
              <option value="created_asc">Oldest First</option>
              <option value="amount_desc">Amount: High to Low</option>
              <option value="amount_asc">Amount: Low to High</option>
            </select>
          </div>

          <input
            type="number"
            value={minAmount}
            onChange={(e) => {
              setMinAmount(e.target.value);
              setPage(1);
            }}
            placeholder="Min amount (cents)"
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />

          <input
            type="number"
            value={maxAmount}
            onChange={(e) => {
              setMaxAmount(e.target.value);
              setPage(1);
            }}
            placeholder="Max amount (cents)"
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            title="From date"
          />

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="flex-1 rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              title="To date"
            />
            <Button variant="ghost" size="sm" onClick={resetFilters} title="Clear filters">
              <Filter className="h-3.5 w-3.5" /> Clear
            </Button>
          </div>
        </div>
      </Card>

      {/* Table */}
      <Card>
        {loading && !data ? (
          <div className="p-4 space-y-2.5">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : error && !data ? (
          <div className="p-6 text-center text-xs text-rose-400">{error}</div>
        ) : data?.payments && data.payments.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0b101b]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Payment ID</th>
                    <th className="px-4 py-3 font-medium">Merchant</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Processor</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium text-right">Refunded</th>
                    <th className="px-4 py-3 font-medium text-right">Created At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.payments.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => openPaymentDetail(p.id)}
                      className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-indigo-300">{p.id}</td>
                      <td className="px-4 py-3 font-mono text-slate-400">{p.merchant_id}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        <span>{p.processor}</span>
                        {unwrapText(p.failure_code) && (
                          <span className="ml-1.5 text-[10px] font-mono text-rose-400">
                            ({unwrapText(p.failure_code)})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium text-slate-100">
                        {formatCurrency(p.amount, p.currency)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-400">
                        {p.amount_refunded > 0 ? formatCurrency(p.amount_refunded, p.currency) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-400">
                        {formatDateTime(p.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-800 text-xs text-slate-400">
              <span>
                Showing {(data.page - 1) * data.limit + 1}–
                {Math.min(data.page * data.limit, data.total)} of {data.total} payments
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <span className="font-mono text-[11px]">
                  {page} / {totalPages}
                </span>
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
            title="No matching payments"
            description="Try adjusting your filters or create a payment in the Playground."
            action={
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Reset Filters
              </Button>
            }
          />
        )}
      </Card>
    </div>
  );
};

