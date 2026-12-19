import React, { useMemo, useState } from 'react';
import {
  Search,
  Camera,
  Plus,
  Minus,
  Trash2,
  Printer,
  RotateCcw,
  Ban,
  CheckCircle2,
  AlertTriangle,
  History,
  ShoppingCart,
} from 'lucide-react';
import { formatDateTime, formatINR, round2, safeId } from '../lib/format';
import { t } from '../lib/i18n';
import type {
  Bill,
  BillItem,
  BillPaymentSplit,
  LanguageCode,
  PaymentMethod,
  Product,
  ReturnCondition,
  ReturnReasonCode,
  Shop,
} from '../lib/types';
import {
  cancelBillAtomic,
  createBillAtomic,
  logBillReprintAtomic,
  processSalesReturnAtomic,
  type ActorContext,
  type ShopCollectionsSnapshot,
} from '../services/shopService';
import {
  BarcodeScannerModal,
  btnDangerCls,
  btnPrimaryCls,
  btnSecondaryCls,
  Field,
  ImageWithFallback,
  inputCls,
  Modal,
  StatusLabel,
} from './ui/Primitives';

interface BillingPosViewProps {
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  actor: ActorContext;
  language: LanguageCode;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  onOpenReceipt: (bill: Bill, isDuplicate?: boolean) => void;
}

const REASON_CODES: Array<{ value: ReturnReasonCode; label: string }> = [
  { value: 'damaged_packaging', label: 'Damaged Packaging' },
  { value: 'expired', label: 'Expired / Near Expiry' },
  { value: 'wrong_item', label: 'Wrong Item Sold' },
  { value: 'quality_issue', label: 'Quality Issue' },
  { value: 'customer_changed_mind', label: 'Customer Changed Mind' },
  { value: 'billing_error', label: 'Billing Error' },
  { value: 'other', label: 'Other' },
];

export function BillingPosView({
  shop,
  snapshot,
  selectedBranchId,
  actor,
  language,
  onRefresh,
  onToast,
  onOpenReceipt,
}: BillingPosViewProps) {
  const [tab, setTab] = useState<'new' | 'history' | 'returns'>('new');
  const activeBranchId =
    selectedBranchId === 'all' ? snapshot.branches[0]?.id ?? '' : selectedBranchId;

  const activeShift = useMemo(
    () => snapshot.shifts.find((s) => s.branchId === activeBranchId && s.status === 'open'),
    [snapshot.shifts, activeBranchId]
  );

  // ---- POS Cart State ----
  const [search, setSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [cart, setCart] = useState<BillItem[]>([]);
  const [billDiscount, setBillDiscount] = useState(0);
  const [customerId, setCustomerId] = useState('');
  const [paymentMode, setPaymentMode] = useState<'single' | 'split'>('single');
  const [singleMethod, setSingleMethod] = useState<PaymentMethod>('cash');
  const [paymentRef, setPaymentRef] = useState('');
  const [splitCash, setSplitCash] = useState(0);
  const [splitUpi, setSplitUpi] = useState(0);
  const [splitCard, setSplitCard] = useState(0);
  const [splitCredit, setSplitCredit] = useState(0);
  const [idempotencyKey, setIdempotencyKey] = useState(() => safeId('idem'));
  const [submitting, setSubmitting] = useState(false);

  // ---- History Filters ----
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatus, setHistoryStatus] = useState<'all' | 'completed' | 'partially_returned' | 'returned' | 'cancelled'>('all');

  // ---- Cancel Bill Modal ----
  const [cancelTarget, setCancelTarget] = useState<Bill | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  // ---- Reprint Modal ----
  const [reprintTarget, setReprintTarget] = useState<Bill | null>(null);
  const [reprintReason, setReprintReason] = useState('Customer requested duplicate copy');

  // ---- Sales Return Modal / Tab ----
  const [returnTarget, setReturnTarget] = useState<Bill | null>(null);
  const [returnLookup, setReturnLookup] = useState('');
  const [returnLines, setReturnLines] = useState<
    Record<number, { qty: number; condition: ReturnCondition; reasonCode: ReturnReasonCode }>
  >({});
  const [refundMethod, setRefundMethod] = useState<'cash' | 'upi' | 'card' | 'credit_adjust'>('cash');
  const [returnNotes, setReturnNotes] = useState('');
  const [returnBusy, setReturnBusy] = useState(false);

  const branchBatches = useMemo(
    () => snapshot.batches.filter((b) => b.branchId === activeBranchId),
    [snapshot.batches, activeBranchId]
  );

  const productList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.products.filter((p) => {
      if (!p.isActive) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? '').toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.category ?? '').toLowerCase().includes(q)
      );
    });
  }, [snapshot.products, search]);

  const addProductToCart = (product: Product, specificBatchId?: string) => {
    const batches = branchBatches
      .filter((b) => b.productId === product.id)
      .sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
    const chosen = specificBatchId
      ? batches.find((b) => b.id === specificBatchId)
      : batches.find((b) => b.quantity > 0) ?? batches[0];

    if (!chosen) {
      onToast('error', `No inventory batch for "${product.name}" in this branch. Add a purchase or batch first.`);
      return;
    }
    if (!shop.allowNegativeStock && chosen.quantity <= 0) {
      onToast('error', `"${product.name}" (Batch ${chosen.batchNumber}) is out of stock.`);
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((it) => it.batchId === chosen.id);
      if (idx >= 0) {
        const nextQty = round2(prev[idx].qty + 1);
        if (!shop.allowNegativeStock && nextQty > chosen.quantity) {
          onToast('error', `Only ${chosen.quantity} ${product.unit} available in Batch ${chosen.batchNumber}.`);
          return prev;
        }
        const updated = [...prev];
        const base = nextQty * updated[idx].unitPrice - updated[idx].discountAmount;
        const tax = base * (updated[idx].gstRate / 100);
        updated[idx] = { ...updated[idx], qty: nextQty, lineTotal: round2(base + tax) };
        return updated;
      }
      const unitPrice = chosen.sellingRate || product.sellingPrice;
      const base = unitPrice;
      const tax = base * (product.gstRate / 100);
      return [
        ...prev,
        {
          productId: product.id,
          batchId: chosen.id,
          batchNumber: chosen.batchNumber,
          name: product.name,
          unit: product.unit,
          qty: 1,
          returnedQty: 0,
          purchasePrice: chosen.purchaseRate || product.purchasePrice,
          unitPrice,
          gstRate: product.gstRate,
          discountAmount: 0,
          lineTotal: round2(base + tax),
        },
      ];
    });
  };

  const handleBarcodeDetected = (code: string) => {
    const match = snapshot.products.find(
      (p) =>
        (p.barcode ?? '').toLowerCase() === code.toLowerCase() ||
        (p.sku ?? '').toLowerCase() === code.toLowerCase()
    );
    if (match) {
      addProductToCart(match);
      onToast('success', `Added ${match.name}`);
    } else {
      setSearch(code);
      onToast('info', `No exact barcode match for "${code}". Showing search results.`);
    }
  };

  const updateCartQty = (idx: number, nextQty: number) => {
    setCart((prev) => {
      if (nextQty <= 0) return prev.filter((_, i) => i !== idx);
      const item = prev[idx];
      const batch = branchBatches.find((b) => b.id === item.batchId);
      if (batch && !shop.allowNegativeStock && nextQty > batch.quantity) {
        onToast('error', `Max available in batch ${item.batchNumber}: ${batch.quantity} ${item.unit}.`);
        return prev;
      }
      const updated = [...prev];
      const base = Math.max(0, nextQty * item.unitPrice - item.discountAmount);
      const tax = base * (item.gstRate / 100);
      updated[idx] = { ...item, qty: round2(nextQty), lineTotal: round2(base + tax) };
      return updated;
    });
  };

  const totals = useMemo(() => {
    const subtotal = round2(cart.reduce((a, it) => a + it.unitPrice * it.qty, 0));
    const itemDisc = round2(cart.reduce((a, it) => a + it.discountAmount, 0));
    const totalDiscount = round2(itemDisc + Number(billDiscount || 0));
    const taxAmount = round2(
      cart.reduce((a, it) => {
        const base = Math.max(0, it.unitPrice * it.qty - it.discountAmount);
        return a + base * (it.gstRate / 100);
      }, 0)
    );
    const totalAmount = Math.max(0, round2(subtotal - totalDiscount + taxAmount));
    return { subtotal, totalDiscount, taxAmount, totalAmount };
  }, [cart, billDiscount]);

  const handleCheckout = async () => {
    if (!cart.length) return;
    if (!activeBranchId) {
      onToast('error', 'No active branch selected.');
      return;
    }
    let payments: BillPaymentSplit[] = [];
    if (paymentMode === 'single') {
      if (singleMethod === 'credit' && !customerId) {
        onToast('error', 'Select a customer record for credit sales.');
        return;
      }
      payments = [{ method: singleMethod, amount: totals.totalAmount, ref: paymentRef.trim() }];
    } else {
      const sum = round2(splitCash + splitUpi + splitCard + splitCredit);
      if (Math.abs(sum - totals.totalAmount) > 0.5) {
        onToast('error', `Split payments (${formatINR(sum)}) must match Grand Total (${formatINR(totals.totalAmount)}).`);
        return;
      }
      if (splitCredit > 0 && !customerId) {
        onToast('error', 'Select a customer record when splitting to credit.');
        return;
      }
      if (splitCash > 0) payments.push({ method: 'cash', amount: round2(splitCash) });
      if (splitUpi > 0) payments.push({ method: 'upi', amount: round2(splitUpi) });
      if (splitCard > 0) payments.push({ method: 'card', amount: round2(splitCard) });
      if (splitCredit > 0) payments.push({ method: 'credit', amount: round2(splitCredit) });
    }

    const cust = snapshot.customers.find((c) => c.id === customerId);
    setSubmitting(true);
    try {
      const res = await createBillAtomic({
        shopId: shop.id,
        branchId: activeBranchId,
        allowNegativeStock: shop.allowNegativeStock,
        actor,
        items: cart,
        subtotal: totals.subtotal,
        discountAmount: totals.totalDiscount,
        taxAmount: totals.taxAmount,
        totalAmount: totals.totalAmount,
        payments,
        customerId: cust?.id,
        customerName: cust?.name,
        customerPhone: cust?.phone,
        shiftId: activeShift?.id,
        idempotencyKey,
      });
      const builtBill: Bill = {
        id: res.billId,
        billNumber: res.billNumber,
        branchId: activeBranchId,
        customerId: cust?.id,
        customerName: cust?.name || 'Walk-in Customer',
        customerPhone: cust?.phone,
        cashierUid: actor.uid,
        cashierName: actor.name,
        items: cart.map((it) => ({ ...it, returnedQty: 0 })),
        subtotal: totals.subtotal,
        discountAmount: totals.totalDiscount,
        taxAmount: totals.taxAmount,
        totalAmount: totals.totalAmount,
        grossProfit: 0,
        payments,
        paymentStatus: payments.some((p) => p.method === 'credit')
          ? payments.some((p) => p.method !== 'credit')
            ? 'partial'
            : 'credit'
          : 'paid',
        creditDue: payments.filter((p) => p.method === 'credit').reduce((a, b) => a + b.amount, 0),
        status: 'completed',
        reprintCount: 0,
        createdAt: { toDate: () => new Date() } as Bill['createdAt'],
      };
      setCart([]);
      setBillDiscount(0);
      setCustomerId('');
      setPaymentRef('');
      setSplitCash(0);
      setSplitUpi(0);
      setSplitCard(0);
      setSplitCredit(0);
      setIdempotencyKey(safeId('idem'));
      onToast('success', `Bill ${res.billNumber} saved and stock deducted atomically.`);
      onOpenReceipt(builtBill, false);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save bill.');
    } finally {
      setSubmitting(false);
    }
  };

  // ---- Filtered Bill History ----
  const filteredBills = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return snapshot.bills.filter((b) => {
      if (selectedBranchId !== 'all' && b.branchId !== selectedBranchId) return false;
      if (historyStatus !== 'all' && b.status !== historyStatus) return false;
      if (!q) return true;
      return (
        b.billNumber.toLowerCase().includes(q) ||
        (b.customerName ?? '').toLowerCase().includes(q) ||
        (b.customerPhone ?? '').toLowerCase().includes(q) ||
        (b.cashierName ?? '').toLowerCase().includes(q)
      );
    });
  }, [snapshot.bills, selectedBranchId, historyStatus, historySearch]);

  const confirmCancelBill = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const res = await cancelBillAtomic({
        shopId: shop.id,
        billId: cancelTarget.id,
        reason: cancelReason,
        actor,
        activeShiftId: activeShift?.id,
      });
      onToast(
        'success',
        `Bill ${res.billNumber} cancelled. Atomically restored ${res.restoredQtyTotal} unit(s) to batch inventory & logged audit trail.`
      );
      setCancelTarget(null);
      setCancelReason('');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bill cancellation failed.');
    } finally {
      setCancelBusy(false);
    }
  };

  const confirmReprint = async () => {
    if (!reprintTarget) return;
    try {
      await logBillReprintAtomic({
        shopId: shop.id,
        billId: reprintTarget.id,
        billNumber: reprintTarget.billNumber,
        branchId: reprintTarget.branchId,
        reason: reprintReason,
        actor,
      });
      const updatedBill: Bill = {
        ...reprintTarget,
        reprintCount: (reprintTarget.reprintCount || 0) + 1,
      };
      setReprintTarget(null);
      onOpenReceipt(updatedBill, true);
      onToast('info', `Duplicate receipt logged for ${reprintTarget.billNumber}.`);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not log reprint.');
    }
  };

  const openReturnForBill = (bill: Bill) => {
    if (!actor.permissions.canProcessReturn && actor.role !== 'owner') {
      onToast('error', t(language, 'pos.noPermissionReturn'));
      return;
    }
    const init: Record<number, { qty: number; condition: ReturnCondition; reasonCode: ReturnReasonCode }> = {};
    bill.items.forEach((_, idx) => {
      init[idx] = { qty: 0, condition: 'restockable', reasonCode: 'customer_changed_mind' };
    });
    setReturnLines(init);
    setRefundMethod(bill.paymentStatus === 'credit' ? 'credit_adjust' : 'cash');
    setReturnNotes('');
    setReturnTarget(bill);
  };

  const submitSalesReturn = async () => {
    if (!returnTarget) return;
    const selected = Object.entries(returnLines)
      .map(([idxStr, v]) => ({ itemIndex: Number(idxStr), ...v }))
      .filter((x) => x.qty > 0);
    if (!selected.length) {
      onToast('error', 'Select quantity greater than 0 for at least one line item.');
      return;
    }
    setReturnBusy(true);
    try {
      const res = await processSalesReturnAtomic({
        shopId: shop.id,
        billId: returnTarget.id,
        items: selected,
        refundMethod,
        notes: returnNotes,
        actor,
        activeShiftId: activeShift?.id,
      });
      onToast(
        'success',
        `Return ${res.returnNumber} completed. Refund: ${formatINR(res.totalRefund)} (${res.restockedQty} restocked, ${res.damagedQty} damaged segregated).`
      );
      setReturnTarget(null);
      setReturnLookup('');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Sales return failed.');
    } finally {
      setReturnBusy(false);
    }
  };

  const returnPreviewTotal = useMemo(() => {
    if (!returnTarget) return 0;
    return round2(
      Object.entries(returnLines).reduce((acc, [idxStr, v]) => {
        const it = returnTarget.items[Number(idxStr)];
        if (!it || v.qty <= 0) return acc;
        return acc + (it.lineTotal / it.qty) * v.qty;
      }, 0)
    );
  }, [returnTarget, returnLines]);

  const canCancel = actor.role === 'owner' || actor.permissions.canCancelBill;
  const canReturn = actor.role === 'owner' || actor.permissions.canProcessReturn;

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t(language, 'nav.billing')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {activeShift
              ? `Open Register Shift · Opening ${formatINR(activeShift.openingBalance, false)}`
              : 'No active cash shift open in this branch'}
            {' · '}
            Role: <span className="capitalize font-medium">{actor.role}</span>
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {([
            ['new', t(language, 'pos.tabNewBill'), ShoppingCart],
            ['history', t(language, 'pos.tabHistory'), History],
            ['returns', t(language, 'pos.tabReturns'), RotateCcw],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ================= TAB 1: NEW BILL POS ================= */}
      {tab === 'new' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Product Picker */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && search.trim()) {
                      handleBarcodeDetected(search.trim());
                    }
                  }}
                  placeholder={t(language, 'pos.searchPlaceholder')}
                  className={inputCls + ' pl-9'}
                />
              </div>
              <button onClick={() => setScannerOpen(true)} className={btnSecondaryCls}>
                <Camera className="w-4 h-4" />
                <span className="hidden sm:inline">{t(language, 'action.scanBarcode')}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {productList.map((prod) => {
                const batches = branchBatches.filter((b) => b.productId === prod.id);
                const totalStock = round2(batches.reduce((a, b) => a + Number(b.quantity || 0), 0));
                const out = totalStock <= 0;
                const low = totalStock > 0 && totalStock <= prod.minStockLevel;
                return (
                  <button
                    key={prod.id}
                    onClick={() => addProductToCart(prod)}
                    disabled={out && !shop.allowNegativeStock}
                    className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 rounded-xl overflow-hidden transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex flex-col"
                  >
                    <div className="aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <ImageWithFallback src={prod.imageUrl} alt={prod.name} />
                    </div>
                    <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug">
                          {prod.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {prod.category} · {prod.unit}
                        </div>
                      </div>
                      <div className="flex items-end justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                        <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatINR(prod.sellingPrice, false)}
                        </span>
                        <StatusLabel
                          tone={out ? 'red' : low ? 'amber' : 'emerald'}
                          label={out ? 'Out' : `${totalStock} left`}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
              {productList.length === 0 && (
                <div className="col-span-full py-12 text-center text-sm text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
                  No matching products found. Add products or adjust your search.
                </div>
              )}
            </div>
          </div>

          {/* Checkout Cart */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 lg:sticky lg:top-20">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Current Cart ({cart.reduce((a, b) => a + b.qty, 0)})
              </h2>
              {cart.length > 0 && (
                <button
                  onClick={() => setCart([])}
                  className="text-xs text-red-600 dark:text-red-400 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                {t(language, 'pos.cartEmpty')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[280px] overflow-y-auto pr-1">
                {cart.map((it, idx) => (
                  <div key={it.batchId} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {it.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Batch {it.batchNumber} · {formatINR(it.unitPrice, false)}/{it.unit} · GST {it.gstRate}%
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          onClick={() => updateCartQty(idx, round2(it.qty - 1))}
                          className="w-7 h-7 flex items-center justify-center rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min="0.1"
                          step="any"
                          value={it.qty}
                          onChange={(e) => updateCartQty(idx, Number(e.target.value))}
                          className="w-16 text-center text-xs font-mono py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <button
                          onClick={() => updateCartQty(idx, round2(it.qty + 1))}
                          className="w-7 h-7 flex items-center justify-center rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          aria-label="Increase quantity"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-2">
                      <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatINR(it.lineTotal)}
                      </div>
                      <button
                        onClick={() => updateCartQty(idx, 0)}
                        className="text-slate-400 hover:text-red-600 transition-colors"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5 ml-auto" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Customer & Discount */}
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Field label={t(language, 'pos.customerOptional')}>
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className={inputCls + ' text-xs'}
                >
                  <option value="">{t(language, 'pos.walkIn')}</option>
                  {snapshot.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Bill Discount (₹)">
                <input
                  type="number"
                  min={0}
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(Math.max(0, Number(e.target.value)))}
                  className={inputCls + ' text-xs font-mono'}
                />
              </Field>
            </div>

            {/* Payment Method */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t(language, 'pos.paymentMethod')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = paymentMode === 'single' ? 'split' : 'single';
                    setPaymentMode(next);
                    if (next === 'split') setSplitCash(totals.totalAmount);
                  }}
                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  {paymentMode === 'single' ? t(language, 'pos.splitPayment') : 'Single Payment'}
                </button>
              </div>
              {paymentMode === 'single' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['cash', 'upi', 'card', 'credit'] as PaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSingleMethod(m)}
                        className={`py-2 text-xs font-semibold uppercase rounded-lg border transition-colors ${
                          singleMethod === m
                            ? 'bg-emerald-700 border-emerald-700 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  {(singleMethod === 'upi' || singleMethod === 'card') && (
                    <input
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="UTR / Reference ID (optional)"
                      className={inputCls + ' text-xs font-mono'}
                    />
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <Field label="Cash (₹)">
                    <input type="number" min={0} value={splitCash} onChange={(e) => setSplitCash(Number(e.target.value))} className={inputCls + ' text-xs font-mono'} />
                  </Field>
                  <Field label="UPI (₹)">
                    <input type="number" min={0} value={splitUpi} onChange={(e) => setSplitUpi(Number(e.target.value))} className={inputCls + ' text-xs font-mono'} />
                  </Field>
                  <Field label="Card (₹)">
                    <input type="number" min={0} value={splitCard} onChange={(e) => setSplitCard(Number(e.target.value))} className={inputCls + ' text-xs font-mono'} />
                  </Field>
                  <Field label="Credit (₹)">
                    <input type="number" min={0} value={splitCredit} onChange={(e) => setSplitCredit(Number(e.target.value))} className={inputCls + ' text-xs font-mono'} />
                  </Field>
                </div>
              )}
            </div>

            {/* Totals Summary */}
            <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs tabular-nums">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>{t(language, 'pos.subtotal')}</span>
                <span className="font-mono">{formatINR(totals.subtotal)}</span>
              </div>
              {totals.totalDiscount > 0 && (
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span>{t(language, 'pos.discount')}</span>
                  <span className="font-mono">-{formatINR(totals.totalDiscount)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>{t(language, 'pos.tax')}</span>
                <span className="font-mono">{formatINR(totals.taxAmount)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 dark:text-slate-100 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span>{t(language, 'pos.total')}</span>
                <span className="font-mono">{formatINR(totals.totalAmount)}</span>
              </div>
            </div>

            <button
              onClick={handleCheckout}
              disabled={!cart.length || submitting || (actor.role !== 'owner' && !actor.permissions.canBill)}
              className={btnPrimaryCls + ' w-full py-3 font-semibold'}
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Saving Transaction...' : t(language, 'pos.completeBill')}
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB 2: BILL HISTORY, CANCELLATION & REPRINT ================= */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search bill number, customer name, phone, or cashier..."
                className={inputCls + ' pl-9'}
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
              {(['all', 'completed', 'partially_returned', 'returned', 'cancelled'] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setHistoryStatus(s)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    historyStatus === s
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {s === 'all' ? 'All' : s === 'partially_returned' ? 'Partial Return' : s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Bill No</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Customer</th>
                    <th className="px-4 py-3 font-medium">Payment</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredBills.map((bill) => (
                    <tr key={bill.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {bill.billNumber}
                        </div>
                        {bill.reprintCount > 0 && (
                          <div className="text-[10px] text-slate-500">
                            Reprinted {bill.reprintCount}×
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        {formatDateTime(bill.createdAt)}
                        <div className="text-[10px] text-slate-400">by {bill.cashierName || 'Staff'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="text-slate-800 dark:text-slate-200">{bill.customerName || 'Walk-in'}</div>
                        {bill.customerPhone && <div className="text-[10px] text-slate-400">{bill.customerPhone}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs uppercase font-mono text-slate-600 dark:text-slate-300">
                        {(bill.payments ?? []).map((p) => p.method).join(' + ')}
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
                        {bill.cancelReason && (
                          <div className="text-[10px] text-red-600 dark:text-red-400 max-w-[160px] truncate mt-0.5">
                            {bill.cancelReason}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-right tabular-nums whitespace-nowrap">
                        {formatINR(bill.totalAmount)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setReprintTarget(bill)}
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={t(language, 'pos.reprintReceipt')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {(bill.status === 'completed' || bill.status === 'partially_returned') && (
                            <button
                              onClick={() => openReturnForBill(bill)}
                              disabled={!canReturn}
                              className="p-1.5 rounded-md border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-40"
                              title={canReturn ? t(language, 'pos.processReturn') : t(language, 'pos.noPermissionReturn')}
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {bill.status === 'completed' && (
                            <button
                              onClick={() => {
                                if (!canCancel) {
                                  onToast('error', t(language, 'pos.noPermissionCancel'));
                                  return;
                                }
                                setCancelReason('');
                                setCancelTarget(bill);
                              }}
                              disabled={!canCancel}
                              className="p-1.5 rounded-md border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40"
                              title={canCancel ? t(language, 'pos.cancelBill') : t(language, 'pos.noPermissionCancel')}
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredBills.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                        No bills match the current search or filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 3: SALES RETURNS & REFUNDS ================= */}
      {tab === 'returns' && (
        <div className="space-y-5">
          {/* Quick Invoice Lookup */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Start a Sales Return from Original Invoice
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Search an active bill number to select returned items, segregate restockable vs damaged stock, and issue an atomic refund.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={returnLookup}
                onChange={(e) => setReturnLookup(e.target.value)}
                placeholder="Enter bill number (e.g., ZYN-2026-0001) or customer name..."
                className={inputCls + ' flex-1 font-mono'}
              />
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
              {snapshot.bills
                .filter((b) => b.status === 'completed' || b.status === 'partially_returned')
                .filter((b) => {
                  const q = returnLookup.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    b.billNumber.toLowerCase().includes(q) ||
                    (b.customerName ?? '').toLowerCase().includes(q)
                  );
                })
                .slice(0, 6)
                .map((b) => (
                  <div key={b.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {b.billNumber} · {formatINR(b.totalAmount)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.customerName || 'Walk-in'} · {formatDateTime(b.createdAt)} · {b.items.length} item(s)
                      </div>
                    </div>
                    <button
                      onClick={() => openReturnForBill(b)}
                      disabled={!canReturn}
                      className={btnSecondaryCls + ' text-xs py-1.5 px-3 min-h-[34px]'}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Select Items
                    </button>
                  </div>
                ))}
            </div>
          </div>

          {/* Processed Returns History */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Processed Returns Ledger ({snapshot.returns.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Return No</th>
                    <th className="px-4 py-2.5 font-medium">Original Bill</th>
                    <th className="px-4 py-2.5 font-medium">Items &amp; Disposition</th>
                    <th className="px-4 py-2.5 font-medium">Method</th>
                    <th className="px-4 py-2.5 font-medium">Processed By</th>
                    <th className="px-4 py-2.5 font-medium text-right">Refund</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.returns.map((ret) => (
                    <tr key={ret.id}>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {ret.returnNumber}
                        <div className="text-[10px] font-sans font-normal text-slate-400">
                          {formatDateTime(ret.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-emerald-700 dark:text-emerald-400">
                        {ret.billNumber}
                      </td>
                      <td className="px-4 py-3 text-xs space-y-1">
                        {ret.items.map((it, idx) => (
                          <div key={idx} className="text-slate-700 dark:text-slate-300">
                            {it.qty}× {it.name} (Batch {it.batchNumber}) ·{' '}
                            <StatusLabel
                              tone={it.condition === 'restockable' ? 'emerald' : 'red'}
                              label={it.condition === 'restockable' ? 'Restocked' : 'Damaged'}
                            />
                            {' · '}
                            <span className="text-slate-400">{it.reasonCode.replace(/_/g, ' ')}</span>
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono uppercase text-slate-600 dark:text-slate-300">
                        {ret.refundMethod.replace('_', ' ')}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {ret.processedByName || 'Staff'}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-right tabular-nums text-red-700 dark:text-red-400">
                        -{formatINR(ret.totalRefund)}
                      </td>
                    </tr>
                  ))}
                  {snapshot.returns.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                        No sales returns processed yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODALS ================= */}
      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />

      {/* Permission-Guarded Bill Cancellation Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        title={t(language, 'pos.cancelConfirmTitle')}
        subtitle={cancelTarget ? `${cancelTarget.billNumber} · ${formatINR(cancelTarget.totalAmount)}` : ''}
        onClose={() => setCancelTarget(null)}
        size="md"
      >
        {cancelTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t(language, 'pos.cancelWarning')}</span>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Batches to be atomically restored:
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {cancelTarget.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between items-center px-3 py-2 text-xs">
                    <span>
                      {it.name} <span className="font-mono text-slate-400">({it.batchNumber})</span>
                    </span>
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      +{it.qty} {it.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <Field label={t(language, 'pos.cancelReason')} required>
              <textarea
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g., Duplicate billing entry or customer cancelled before pickup"
                className={inputCls}
                required
              />
            </Field>

            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setCancelTarget(null)} className={btnSecondaryCls}>
                Keep Bill
              </button>
              <button
                onClick={confirmCancelBill}
                disabled={cancelBusy || cancelReason.trim().length < 3}
                className={btnDangerCls}
              >
                <Ban className="w-4 h-4" />
                {cancelBusy ? 'Cancelling...' : 'Confirm Cancel & Restore Stock'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Duplicate Receipt Reprint Modal */}
      <Modal
        open={Boolean(reprintTarget)}
        title="Log Duplicate Receipt Reprint"
        subtitle={reprintTarget ? `${reprintTarget.billNumber} · Previous reprints: ${reprintTarget.reprintCount}` : ''}
        onClose={() => setReprintTarget(null)}
        size="sm"
      >
        <div className="space-y-4">
          <Field label="Reprint Reason" required>
            <input
              value={reprintReason}
              onChange={(e) => setReprintReason(e.target.value)}
              className={inputCls}
            />
          </Field>
          <p className="text-xs text-slate-500">
            This action records an immutable audit trail entry and stamps the receipt as a Duplicate Copy.
          </p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setReprintTarget(null)} className={btnSecondaryCls}>
              Cancel
            </button>
            <button onClick={confirmReprint} className={btnPrimaryCls}>
              <Printer className="w-4 h-4" />
              Log &amp; Print Copy
            </button>
          </div>
        </div>
      </Modal>

      {/* Sales Return Processing Modal */}
      <Modal
        open={Boolean(returnTarget)}
        title="Process Sales Return"
        subtitle={returnTarget ? `Invoice ${returnTarget.billNumber} · Original Total ${formatINR(returnTarget.totalAmount)}` : ''}
        onClose={() => setReturnTarget(null)}
        size="xl"
      >
        {returnTarget && (
          <div className="space-y-4">
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Item / Batch</th>
                    <th className="px-3 py-2 font-medium text-right">Returnable</th>
                    <th className="px-3 py-2 font-medium">Return Qty</th>
                    <th className="px-3 py-2 font-medium">Condition</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {returnTarget.items.map((it, idx) => {
                    const remaining = round2(it.qty - Number(it.returnedQty || 0));
                    const state = returnLines[idx] ?? {
                      qty: 0,
                      condition: 'restockable' as ReturnCondition,
                      reasonCode: 'customer_changed_mind' as ReturnReasonCode,
                    };
                    return (
                      <tr key={idx}>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{it.name}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            Batch {it.batchNumber} · Sold {it.qty} {it.unit}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {remaining} {it.unit}
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="number"
                            min={0}
                            max={remaining}
                            step="any"
                            disabled={remaining <= 0}
                            value={state.qty}
                            onChange={(e) => {
                              const val = Math.min(remaining, Math.max(0, Number(e.target.value)));
                              setReturnLines((prev) => ({
                                ...prev,
                                [idx]: { ...state, qty: val },
                              }));
                            }}
                            className="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <select
                            value={state.condition}
                            onChange={(e) =>
                              setReturnLines((prev) => ({
                                ...prev,
                                [idx]: { ...state, condition: e.target.value as ReturnCondition },
                              }))
                            }
                            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="restockable">Restockable (adds back to batch)</option>
                            <option value="damaged">Damaged / Scrap (do not restock)</option>
                          </select>
                        </td>
                        <td className="px-3 py-2.5">
                          <select
                            value={state.reasonCode}
                            onChange={(e) =>
                              setReturnLines((prev) => ({
                                ...prev,
                                [idx]: { ...state, reasonCode: e.target.value as ReturnReasonCode },
                              }))
                            }
                            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            {REASON_CODES.map((rc) => (
                              <option key={rc.value} value={rc.value}>
                                {rc.label}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t(language, 'pos.refundMethod')} required>
                <select
                  value={refundMethod}
                  onChange={(e) =>
                    setRefundMethod(e.target.value as 'cash' | 'upi' | 'card' | 'credit_adjust')
                  }
                  className={inputCls}
                >
                  <option value="cash">Cash Refund (Updates Open Shift)</option>
                  <option value="upi">UPI Refund</option>
                  <option value="card">Card Reversal</option>
                  <option value="credit_adjust">Adjust Customer Credit Balance</option>
                </select>
              </Field>
              <Field label="Notes (Optional)">
                <input
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="Inspection note or reference"
                  className={inputCls}
                />
              </Field>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="text-sm font-semibold tabular-nums">
                Refund Total:{' '}
                <span className="font-mono text-red-700 dark:text-red-400">
                  {formatINR(returnPreviewTotal)}
                </span>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setReturnTarget(null)} className={btnSecondaryCls}>
                  Cancel
                </button>
                <button
                  onClick={submitSalesReturn}
                  disabled={returnBusy || returnPreviewTotal <= 0}
                  className={btnPrimaryCls}
                >
                  <RotateCcw className="w-4 h-4" />
                  {returnBusy ? 'Processing...' : 'Confirm Return & Refund'}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
