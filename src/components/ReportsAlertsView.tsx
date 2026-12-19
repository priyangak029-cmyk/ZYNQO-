import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Download, FileSpreadsheet, Printer, CheckCheck, Bell } from 'lucide-react';
import { daysUntil, exportToCSV, exportToExcel, formatINR, round2 } from '../lib/format';
import { t } from '../lib/i18n';
import type { LanguageCode, Shop } from '../lib/types';
import { markAlertRead, type ShopCollectionsSnapshot } from '../services/shopService';
import { btnPrimaryCls, btnSecondaryCls, StatusLabel } from './ui/Primitives';

interface ReportsAlertsViewProps {
  mode: 'reports' | 'alerts';
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  language: LanguageCode;
  canViewReports: boolean;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function ReportsAlertsView({
  mode,
  shop,
  snapshot,
  selectedBranchId,
  language,
  canViewReports,
  onRefresh,
  onToast,
}: ReportsAlertsViewProps) {
  const [reportTab, setReportTab] = useState<'pnl' | 'product' | 'category' | 'branch' | 'employee' | 'gst'>('pnl');

  const computed = useMemo(() => {
    const branchMatch = (bId: string) => selectedBranchId === 'all' || bId === selectedBranchId;
    const activeBills = snapshot.bills.filter((b) => branchMatch(b.branchId) && b.status !== 'cancelled');
    const returns = snapshot.returns.filter((r) => branchMatch(r.branchId));
    const expenses = snapshot.expenses.filter((e) => branchMatch(e.branchId));
    const purchases = snapshot.purchases.filter((p) => branchMatch(p.branchId) && p.status !== 'returned');

    const totalSales = round2(activeBills.reduce((a, b) => a + b.totalAmount, 0));
    const totalReturns = round2(returns.reduce((a, r) => a + r.totalRefund, 0));
    const totalTaxCollected = round2(activeBills.reduce((a, b) => a + (b.taxAmount || 0), 0));
    const totalTaxInput = round2(purchases.reduce((a, p) => a + (p.taxAmount || 0), 0));
    const totalDiscounts = round2(activeBills.reduce((a, b) => a + (b.discountAmount || 0), 0));
    const grossProfit = round2(activeBills.reduce((a, b) => a + (b.grossProfit || 0), 0));
    const totalExpenses = round2(expenses.reduce((a, e) => a + e.amount, 0));
    const totalPurchases = round2(purchases.reduce((a, p) => a + p.totalAmount, 0));
    const netProfit = round2(grossProfit - totalExpenses - totalReturns * 0.15);

    const inventoryValue = round2(
      snapshot.batches
        .filter((bt) => branchMatch(bt.branchId) && bt.quantity > 0)
        .reduce((a, bt) => a + bt.quantity * bt.purchaseRate, 0)
    );

    // Breakdown maps
    const byProduct = new Map<string, { name: string; qty: number; revenue: number; gst: number }>();
    const byCategory = new Map<string, { category: string; revenue: number; qty: number }>();
    const byEmployee = new Map<string, { name: string; bills: number; revenue: number }>();
    const byBranch = new Map<string, { branch: string; bills: number; revenue: number }>();
    const byPayment = new Map<string, number>();

    activeBills.forEach((b) => {
      const emp = b.cashierName || 'Staff';
      const eCur = byEmployee.get(emp) ?? { name: emp, bills: 0, revenue: 0 };
      eCur.bills++;
      eCur.revenue = round2(eCur.revenue + b.totalAmount);
      byEmployee.set(emp, eCur);

      const brName = snapshot.branches.find((br) => br.id === b.branchId)?.name ?? 'Branch';
      const bCur = byBranch.get(brName) ?? { branch: brName, bills: 0, revenue: 0 };
      bCur.bills++;
      bCur.revenue = round2(bCur.revenue + b.totalAmount);
      byBranch.set(brName, bCur);

      (b.payments ?? []).forEach((p) => {
        byPayment.set(p.method, round2((byPayment.get(p.method) ?? 0) + p.amount));
      });

      b.items.forEach((it) => {
        const netQty = Math.max(0, it.qty - (it.returnedQty || 0));
        const rev = round2((it.lineTotal / it.qty) * netQty);
        const pCur = byProduct.get(it.productId) ?? { name: it.name, qty: 0, revenue: 0, gst: 0 };
        pCur.qty = round2(pCur.qty + netQty);
        pCur.revenue = round2(pCur.revenue + rev);
        pCur.gst = round2(pCur.gst + (it.unitPrice * netQty * it.gstRate) / 100);
        byProduct.set(it.productId, pCur);

        const cat = snapshot.products.find((p) => p.id === it.productId)?.category ?? 'General';
        const cCur = byCategory.get(cat) ?? { category: cat, revenue: 0, qty: 0 };
        cCur.qty = round2(cCur.qty + netQty);
        cCur.revenue = round2(cCur.revenue + rev);
        byCategory.set(cat, cCur);
      });
    });

    return {
      totalSales,
      totalReturns,
      totalTaxCollected,
      totalTaxInput,
      totalDiscounts,
      grossProfit,
      totalExpenses,
      totalPurchases,
      netProfit,
      inventoryValue,
      byProduct: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue),
      byCategory: [...byCategory.values()].sort((a, b) => b.revenue - a.revenue),
      byEmployee: [...byEmployee.values()].sort((a, b) => b.revenue - a.revenue),
      byBranch: [...byBranch.values()].sort((a, b) => b.revenue - a.revenue),
      byPayment: [...byPayment.entries()].map(([method, amount]) => ({ method: method.toUpperCase(), amount })),
    };
  }, [snapshot, selectedBranchId]);

  // Live computed alerts combined with stored Firestore alerts
  const liveAlerts = useMemo(() => {
    const items: Array<{ id: string; severity: 'critical' | 'warning' | 'info'; type: string; title: string; message: string; stored?: boolean; isRead?: boolean }> = [];
    const expDays = shop.expiryWarningDays ?? 30;

    const qtyByProd = new Map<string, number>();
    snapshot.batches
      .filter((b) => selectedBranchId === 'all' || b.branchId === selectedBranchId)
      .forEach((b) => {
        qtyByProd.set(b.productId, (qtyByProd.get(b.productId) ?? 0) + b.quantity);
        if (b.quantity > 0 && b.expiryDate) {
          const du = daysUntil(b.expiryDate);
          const prodName = snapshot.products.find((p) => p.id === b.productId)?.name ?? 'Product';
          if (du !== null && du < 0) {
            items.push({
              id: `exp-${b.id}`,
              severity: 'critical',
              type: 'Expired Batch',
              title: `${prodName} expired`,
              message: `Batch ${b.batchNumber} expired on ${b.expiryDate} (${b.quantity} units left). Remove from shelves.`,
            });
          } else if (du !== null && du <= expDays) {
            items.push({
              id: `near-${b.id}`,
              severity: 'warning',
              type: 'Near Expiry',
              title: `${prodName} expires in ${du}d`,
              message: `Batch ${b.batchNumber} expires on ${b.expiryDate} (${b.quantity} units left).`,
            });
          }
        }
      });

    snapshot.products.forEach((p) => {
      const qty = qtyByProd.get(p.id) ?? 0;
      if (qty <= 0) {
        items.push({
          id: `oos-${p.id}`,
          severity: 'critical',
          type: 'Out of Stock',
          title: `${p.name} is out of stock`,
          message: `Current quantity is 0 ${p.unit} (minimum threshold: ${p.minStockLevel}).`,
        });
      } else if (qty <= p.minStockLevel) {
        items.push({
          id: `low-${p.id}`,
          severity: 'warning',
          type: 'Low Stock',
          title: `${p.name} is running low`,
          message: `${qty} ${p.unit} remaining (threshold: ${p.minStockLevel}).`,
        });
      }
    });

    snapshot.customers
      .filter((c) => c.outstandingBalance > 0)
      .forEach((c) => {
        items.push({
          id: `cdue-${c.id}`,
          severity: 'info',
          type: 'Customer Due',
          title: `Credit balance: ${c.name}`,
          message: `Outstanding balance ${formatINR(c.outstandingBalance)} (Limit: ${formatINR(c.creditLimit, false)}).`,
        });
      });

    snapshot.suppliers
      .filter((s) => s.outstandingBalance > 0)
      .forEach((s) => {
        items.push({
          id: `sdue-${s.id}`,
          severity: 'warning',
          type: 'Supplier Payable',
          title: `Payment due: ${s.name}`,
          message: `Outstanding payable balance of ${formatINR(s.outstandingBalance)}.`,
        });
      });

    snapshot.alerts.forEach((a) => {
      items.unshift({
        id: a.id,
        severity: a.severity,
        type: a.type.replace(/_/g, ' '),
        title: a.title,
        message: a.message,
        stored: true,
        isRead: a.isRead,
      });
    });

    return items;
  }, [snapshot, shop.expiryWarningDays, selectedBranchId]);

  const handleExportCSV = () => {
    exportToCSV(`zynqo-sales-report-${new Date().toISOString().slice(0, 10)}.csv`, computed.byProduct);
    onToast('success', 'Exported CSV report.');
  };

  const handleExportExcel = () => {
    exportToExcel(`zynqo-analytics-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: 'Summary PnL',
        rows: [
          { Metric: 'Total Sales (INR)', Value: computed.totalSales },
          { Metric: 'Returns / Refunds (INR)', Value: computed.totalReturns },
          { Metric: 'Discounts (INR)', Value: computed.totalDiscounts },
          { Metric: 'Est. Gross Profit (INR)', Value: computed.grossProfit },
          { Metric: 'Operational Expenses (INR)', Value: computed.totalExpenses },
          { Metric: 'Est. Net Profit (INR)', Value: computed.netProfit },
          { Metric: 'Inventory Valuation (INR)', Value: computed.inventoryValue },
        ],
      },
      { name: 'Product Sales', rows: computed.byProduct },
      { name: 'Category Sales', rows: computed.byCategory },
      { name: 'Branch Sales', rows: computed.byBranch },
      { name: 'Employee Sales', rows: computed.byEmployee },
    ]);
    onToast('success', 'Exported multi-sheet Excel (.xlsx) report.');
  };

  if (mode === 'alerts') {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {t(language, 'nav.alerts')}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {liveAlerts.length} active stock, expiry, adjustment, and payment alert(s)
            </p>
          </div>
          {snapshot.alerts.some((a) => !a.isRead) && (
            <button
              onClick={async () => {
                for (const a of snapshot.alerts.filter((x) => !x.isRead)) {
                  await markAlertRead(shop.id, a.id);
                }
                await onRefresh();
                onToast('success', 'Marked all stored alerts as read.');
              }}
              className={btnSecondaryCls + ' text-xs'}
            >
              <CheckCheck className="w-4 h-4" />
              {t(language, 'alerts.markAllRead')}
            </button>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {liveAlerts.map((al) => (
            <div key={al.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 text-xs">
                  <StatusLabel
                    tone={al.severity === 'critical' ? 'red' : al.severity === 'warning' ? 'amber' : 'slate'}
                    label={al.type}
                  />
                  {al.isRead && <span className="text-[10px] text-slate-400">· Read</span>}
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{al.title}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{al.message}</div>
              </div>
              {al.stored && !al.isRead && (
                <button
                  onClick={async () => {
                    await markAlertRead(shop.id, al.id);
                    await onRefresh();
                  }}
                  className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
                >
                  Mark read
                </button>
              )}
            </div>
          ))}
          {liveAlerts.length === 0 && (
            <div className="py-12 text-center text-sm text-slate-400 flex flex-col items-center gap-2">
              <Bell className="w-5 h-5 opacity-50" />
              {t(language, 'alerts.empty')}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!canViewReports) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <h2 className="font-display text-lg font-bold">Reports Restricted</h2>
        <p className="text-sm text-slate-500">
          Your current role does not have permission to view financial and profit reports. Ask the store owner to grant access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t(language, 'nav.reports')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Estimated figures use recorded batch purchase rates, discounts, returns, and operational expenses.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 no-print">
          <button onClick={handleExportCSV} className={btnSecondaryCls + ' text-xs'}>
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button onClick={handleExportExcel} className={btnSecondaryCls + ' text-xs'}>
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel (.xlsx)
          </button>
          <button onClick={() => window.print()} className={btnPrimaryCls + ' text-xs'}>
            <Printer className="w-3.5 h-3.5" /> Print / PDF
          </button>
        </div>
      </div>

      {/* Report statement tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto self-start max-w-full">
        {([
          ['pnl', 'Gross & Net Profit'],
          ['product', 'Product-wise'],
          ['category', 'Category-wise'],
          ['branch', 'Branch-wise'],
          ['employee', 'Employee-wise'],
          ['gst', 'GST & Inventory'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setReportTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              reportTab === id ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {reportTab === 'pnl' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2 text-sm">
            <h2 className="font-semibold mb-3">Profit &amp; Loss Statement (Estimated)</h2>
            {[
              ['Gross Sales Revenue', computed.totalSales, 'text-slate-900 dark:text-slate-100'],
              ['Less: Sales Returns / Refunds', -computed.totalReturns, 'text-red-700 dark:text-red-400'],
              ['Less: Discounts Given', -computed.totalDiscounts, 'text-amber-700 dark:text-amber-400'],
              ['Estimated Gross Profit (excl. GST)', computed.grossProfit, 'text-emerald-700 dark:text-emerald-400'],
              ['Less: Operational Expenses', -computed.totalExpenses, 'text-red-700 dark:text-red-400'],
              ['Estimated Net Profit', computed.netProfit, 'text-emerald-700 dark:text-emerald-400 font-bold text-base'],
            ].map(([label, val, cls]) => (
              <div key={String(label)} className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0 tabular-nums">
                <span className="text-slate-600 dark:text-slate-300">{label}</span>
                <span className={`font-mono ${cls}`}>{formatINR(Number(val))}</span>
              </div>
            ))}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <h2 className="text-sm font-semibold mb-3">Payment Method Summary</h2>
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={computed.byPayment}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="method" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} width={52} />
                  <Tooltip formatter={(v: unknown) => formatINR(Number(v || 0))} />
                  <Bar dataKey="amount" fill="#047857" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'product' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium text-right">Net Qty Sold</th>
                <th className="px-4 py-3 font-medium text-right">Est. GST</th>
                <th className="px-4 py-3 font-medium text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {computed.byProduct.map((r, idx) => (
                <tr key={idx}>
                  <td className="px-4 py-2.5 text-xs font-medium">{r.name}</td>
                  <td className="px-4 py-2.5 text-xs font-mono text-right tabular-nums">{r.qty}</td>
                  <td className="px-4 py-2.5 text-xs font-mono text-right tabular-nums">{formatINR(r.gst)}</td>
                  <td className="px-4 py-2.5 text-xs font-mono font-semibold text-right tabular-nums">{formatINR(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportTab === 'category' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium text-right">Units Sold</th>
                <th className="px-4 py-3 font-medium text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {computed.byCategory.map((r, idx) => (
                <tr key={idx}>
                  <td className="px-4 py-2.5 text-xs font-medium">{r.category}</td>
                  <td className="px-4 py-2.5 text-xs font-mono text-right tabular-nums">{r.qty}</td>
                  <td className="px-4 py-2.5 text-xs font-mono font-semibold text-right tabular-nums">{formatINR(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportTab === 'branch' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Branch</th>
                <th className="px-4 py-3 font-medium text-right">Bills</th>
                <th className="px-4 py-3 font-medium text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {computed.byBranch.map((r, idx) => (
                <tr key={idx}>
                  <td className="px-4 py-2.5 text-xs font-medium">{r.branch}</td>
                  <td className="px-4 py-2.5 text-xs font-mono text-right tabular-nums">{r.bills}</td>
                  <td className="px-4 py-2.5 text-xs font-mono font-semibold text-right tabular-nums">{formatINR(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportTab === 'employee' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium text-right">Bills Completed</th>
                <th className="px-4 py-3 font-medium text-right">Sales Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {computed.byEmployee.map((r, idx) => (
                <tr key={idx}>
                  <td className="px-4 py-2.5 text-xs font-medium">{r.name}</td>
                  <td className="px-4 py-2.5 text-xs font-mono text-right tabular-nums">{r.bills}</td>
                  <td className="px-4 py-2.5 text-xs font-mono font-semibold text-right tabular-nums">{formatINR(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {reportTab === 'gst' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
          {[
            ['Output GST (Sales)', computed.totalTaxCollected],
            ['Input GST (Purchases)', computed.totalTaxInput],
            ['Net GST Liability (Est.)', round2(computed.totalTaxCollected - computed.totalTaxInput)],
            ['Inventory Valuation (Cost)', computed.inventoryValue],
          ].map(([label, val]) => (
            <div key={String(label)} className="p-5 space-y-1">
              <div className="text-xs text-slate-500">{label}</div>
              <div className="font-mono text-xl font-semibold tabular-nums">{formatINR(Number(val))}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
