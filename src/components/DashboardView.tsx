import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { ArrowRight, Receipt, AlertTriangle } from 'lucide-react';
import {
  daysUntil,
  formatDateTime,
  formatINR,
  formatNumberIN,
  timestampToDate,
  todayISO,
} from '../lib/format';
import { t } from '../lib/i18n';
import type { Bill, LanguageCode, NavRoute, Shop } from '../lib/types';
import type { ShopCollectionsSnapshot } from '../services/shopService';
import { StatusLabel, btnPrimaryCls, btnSecondaryCls } from './ui/Primitives';

type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

interface DashboardViewProps {
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  language: LanguageCode;
  canViewReports: boolean;
  onNavigate: (route: NavRoute) => void;
  onViewBill: (bill: Bill) => void;
}

export function DashboardView({
  shop,
  snapshot,
  selectedBranchId,
  language,
  canViewReports,
  onNavigate,
  onViewBill,
}: DashboardViewProps) {
  const [preset, setPreset] = useState<DatePreset>('month');
  const [customStart, setCustomStart] = useState(todayISO());
  const [customEnd, setCustomEnd] = useState(todayISO());

  const dateRange = useMemo(() => {
    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    if (preset === 'today') {
      start.setHours(0, 0, 0, 0);
    } else if (preset === 'yesterday') {
      start.setDate(start.getDate() - 1);
      start.setHours(0, 0, 0, 0);
      end.setDate(end.getDate() - 1);
      end.setHours(23, 59, 59, 999);
    } else if (preset === 'week') {
      start.setDate(start.getDate() - 6);
      start.setHours(0, 0, 0, 0);
    } else if (preset === 'month') {
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
    } else {
      const s = new Date(`${customStart}T00:00:00`);
      const e = new Date(`${customEnd}T23:59:59`);
      return { start: s, end: e };
    }
    return { start, end };
  }, [preset, customStart, customEnd]);

  const metrics = useMemo(() => {
    const branchFilter = (bId: string) => selectedBranchId === 'all' || bId === selectedBranchId;

    const inRange = (ts?: unknown) => {
      const d = timestampToDate(ts as Parameters<typeof timestampToDate>[0]);
      if (!d) return false;
      return d >= dateRange.start && d <= dateRange.end;
    };

    const bills = snapshot.bills.filter((b) => branchFilter(b.branchId) && inRange(b.createdAt));
    const activeBills = bills.filter((b) => b.status !== 'cancelled');
    const returnsInRange = snapshot.returns.filter((r) => branchFilter(r.branchId) && inRange(r.createdAt));
    const expensesInRange = snapshot.expenses.filter((e) => {
      if (!branchFilter(e.branchId)) return false;
      const d = new Date(`${e.expenseDate}T12:00:00`);
      return d >= dateRange.start && d <= dateRange.end;
    });

    const grossSales = activeBills.reduce((a, b) => a + Number(b.totalAmount || 0), 0);
    const totalRefunds = returnsInRange.reduce((a, r) => a + Number(r.totalRefund || 0), 0);
    const netSales = Math.max(0, grossSales - totalRefunds);
    const grossProfitRaw = activeBills.reduce((a, b) => a + Number(b.grossProfit || 0), 0);
    const estGrossProfit = grossProfitRaw - totalRefunds * 0.18;
    const totalExpenses = expensesInRange.reduce((a, e) => a + Number(e.amount || 0), 0);
    const estNetProfit = estGrossProfit - totalExpenses;

    // Stock status across selected branch
    const stockByProd = new Map<string, number>();
    snapshot.batches
      .filter((bt) => branchFilter(bt.branchId))
      .forEach((bt) => {
        stockByProd.set(bt.productId, (stockByProd.get(bt.productId) ?? 0) + Number(bt.quantity || 0));
      });

    let lowStockCount = 0;
    let outOfStockCount = 0;
    snapshot.products.forEach((p) => {
      const qty = stockByProd.get(p.id) ?? 0;
      if (qty <= 0) outOfStockCount++;
      else if (qty <= p.minStockLevel) lowStockCount++;
    });

    const expiryDays = shop.expiryWarningDays ?? 30;
    const nearExpiryCount = snapshot.batches.filter((bt) => {
      if (!branchFilter(bt.branchId) || bt.quantity <= 0) return false;
      const du = daysUntil(bt.expiryDate);
      return du !== null && du <= expiryDays;
    }).length;

    // Best-selling products
    const productSales = new Map<string, { name: string; qty: number; revenue: number }>();
    activeBills.forEach((b) => {
      b.items.forEach((it) => {
        const netQty = Math.max(0, it.qty - Number(it.returnedQty || 0));
        if (netQty <= 0) return;
        const curr = productSales.get(it.productId) ?? { name: it.name, qty: 0, revenue: 0 };
        curr.qty += netQty;
        curr.revenue += (it.lineTotal / it.qty) * netQty;
        productSales.set(it.productId, curr);
      });
    });
    const topProducts = [...productSales.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 6);

    // Chart data by date
    const daily = new Map<string, { date: string; sales: number; profit: number }>();
    activeBills.forEach((b) => {
      const d = timestampToDate(b.createdAt);
      if (!d) return;
      const key = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      const curr = daily.get(key) ?? { date: key, sales: 0, profit: 0 };
      curr.sales += Number(b.totalAmount || 0);
      curr.profit += Number(b.grossProfit || 0);
      daily.set(key, curr);
    });
    const chartData = [...daily.values()].reverse();

    return {
      bills,
      activeBillsCount: activeBills.length,
      cancelledCount: bills.length - activeBills.length,
      netSales,
      totalRefunds,
      estGrossProfit,
      totalExpenses,
      estNetProfit,
      lowStockCount,
      outOfStockCount,
      nearExpiryCount,
      topProducts,
      chartData,
    };
  }, [snapshot, selectedBranchId, dateRange, shop.expiryWarningDays]);

  const kpis = [
    { label: t(language, 'dash.todaySales'), value: formatINR(metrics.netSales), sub: metrics.totalRefunds > 0 ? `After ${formatINR(metrics.totalRefunds)} returns` : 'Completed net sales' },
    { label: t(language, 'dash.totalBills'), value: formatNumberIN(metrics.activeBillsCount), sub: metrics.cancelledCount > 0 ? `${metrics.cancelledCount} cancelled` : 'Active invoices' },
    { label: t(language, 'dash.estProfit'), value: canViewReports ? formatINR(metrics.estNetProfit) : 'Restricted', sub: canViewReports ? `Gross ${formatINR(metrics.estGrossProfit, false)} − Exp ${formatINR(metrics.totalExpenses, false)}` : 'Owner / Manager access' },
    { label: t(language, 'dash.totalProducts'), value: formatNumberIN(snapshot.products.length), sub: `${metrics.lowStockCount} low · ${metrics.outOfStockCount} out` },
  ];

  return (
    <div className="space-y-6">
      {/* Header row + Date filter segmented bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t(language, 'nav.dashboard')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {shop.name} · {selectedBranchId === 'all' ? t(language, 'dash.allBranches') : snapshot.branches.find((b) => b.id === selectedBranchId)?.name ?? 'Branch'}
            {shop.isDemo ? ' · Demo Workspace (isolated)' : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto max-w-full">
            {([
              ['today', t(language, 'dash.today')],
              ['yesterday', t(language, 'dash.yesterday')],
              ['week', t(language, 'dash.thisWeek')],
              ['month', t(language, 'dash.thisMonth')],
              ['custom', t(language, 'dash.customDate')],
            ] as Array<[DatePreset, string]>).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setPreset(id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                  preset === id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button onClick={() => onNavigate('billing')} className={btnPrimaryCls + ' text-xs py-1.5 min-h-[36px]'}>
            <Receipt className="w-3.5 h-3.5" />
            New Bill
          </button>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            From
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            To
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </label>
        </div>
      )}

      {/* Primary KPI row — hairline grid, no nested card boxes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        {kpis.map((k) => (
          <div key={k.label} className="p-5 space-y-1">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{k.label}</div>
            <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
              {k.value}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Actionable alert strip if any stock/expiry needs attention */}
      {(metrics.outOfStockCount > 0 || metrics.lowStockCount > 0 || metrics.nearExpiryCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20">
          <div className="flex items-center gap-2.5 text-sm text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {metrics.outOfStockCount > 0 && `${metrics.outOfStockCount} out of stock`}
              {metrics.outOfStockCount > 0 && metrics.lowStockCount > 0 && ' · '}
              {metrics.lowStockCount > 0 && `${metrics.lowStockCount} low stock`}
              {(metrics.outOfStockCount > 0 || metrics.lowStockCount > 0) && metrics.nearExpiryCount > 0 && ' · '}
              {metrics.nearExpiryCount > 0 && `${metrics.nearExpiryCount} batch(es) expiring within ${shop.expiryWarningDays} days`}
            </span>
          </div>
          <button
            onClick={() => onNavigate('alerts')}
            className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            Open Alerts <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sales Overview Chart & Best-Selling Products */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t(language, 'dash.salesOverview')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active bills revenue vs estimated gross profit (₹)
              </p>
            </div>
            {canViewReports && (
              <button onClick={() => onNavigate('reports')} className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline">
                Full reports
              </button>
            )}
          </div>
          <div className="h-[260px] w-full">
            {metrics.chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No completed bills in this date range yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metrics.chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} width={52} />
                  <Tooltip
                    formatter={(val: unknown) => formatINR(Number(val || 0))}
                    contentStyle={{ fontSize: 12, borderRadius: 8 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="sales"
                    name="Sales"
                    stroke="#047857"
                    fill="#10b981"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                  {canViewReports && (
                    <Area
                      type="monotone"
                      dataKey="profit"
                      name="Est. Gross Profit"
                      stroke="#0f766e"
                      fill="#0f766e"
                      fillOpacity={0.08}
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            {t(language, 'dash.bestSelling')}
          </h2>
          {metrics.topProducts.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400 py-8">
              Complete a bill to rank your top products.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.topProducts.map((tp, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-xs text-slate-400 w-4">{idx + 1}.</span>
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">{tp.name}</span>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {formatINR(tp.revenue, false)}
                    </div>
                    <div className="text-[11px] text-slate-500">{tp.qty} sold</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Transactions Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t(language, 'dash.recentBills')}
          </h2>
          <button onClick={() => onNavigate('billing')} className={btnSecondaryCls + ' text-xs py-1 px-3 min-h-[32px]'}>
            Manage Bills &amp; Returns
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Bill No</th>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 font-medium">Customer</th>
                <th className="px-4 py-2.5 font-medium">Cashier</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-5 py-2.5 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.bills.slice(0, 8).map((bill) => (
                <tr
                  key={bill.id}
                  onClick={() => onViewBill(bill)}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                >
                  <td className="px-5 py-3 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    {bill.billNumber}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                    {formatDateTime(bill.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                    {bill.customerName || 'Walk-in'}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {bill.cashierName || 'Staff'}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      tone={
                        bill.status === 'completed'
                          ? 'emerald'
                          : bill.status === 'cancelled'
                            ? 'red'
                            : 'amber'
                      }
                      label={
                        bill.status === 'completed'
                          ? 'Completed'
                          : bill.status === 'cancelled'
                            ? 'Cancelled'
                            : bill.status === 'returned'
                              ? 'Returned'
                              : 'Partial Return'
                      }
                    />
                  </td>
                  <td className="px-5 py-3 font-mono text-xs font-semibold text-right tabular-nums whitespace-nowrap">
                    {formatINR(bill.totalAmount)}
                  </td>
                </tr>
              ))}
              {metrics.bills.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-400">
                    No transactions found for the selected filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
