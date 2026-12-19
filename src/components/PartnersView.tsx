import React, { useMemo, useState } from 'react';
import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import {
  Plus,
  IndianRupee,
  RotateCcw,
  Trash2,
  Edit2,
  CheckCircle2,
  History,
  Search,
  Eye,
  AlertCircle,
  FileText,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatDateTime, formatINR, round2, safeId, todayISO } from '../lib/format';
import { t } from '../lib/i18n';
import type {
  Customer,
  LanguageCode,
  Purchase,
  Shop,
  Supplier,
} from '../lib/types';
import {
  createPurchaseAtomic,
  loadSupplierPayments,
  processPurchaseReturnAtomic,
  receivePurchaseOrderAtomic,
  recordPartyPaymentAtomic,
  type ActorContext,
  type PurchaseLineDraft,
  type ShopCollectionsSnapshot,
} from '../services/shopService';
import {
  btnPrimaryCls,
  btnSecondaryCls,
  Field,
  inputCls,
  Modal,
  StatusLabel,
} from './ui/Primitives';

interface PartnersViewProps {
  mode: 'purchases' | 'suppliers' | 'customers';
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  actor: ActorContext;
  language: LanguageCode;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

interface ReceiptDraftLine {
  productId: string;
  productName: string;
  gstRate: number;
  orderedQty: number;
  qty: number;
  purchaseRate: number;
  sellingRate: number;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  targetBatchId: string;
}

interface SupplierPaymentRow {
  id: string;
  partyId: string;
  referenceId?: string;
  amount: number;
  method: 'cash' | 'upi' | 'bank' | 'card';
  reference?: string;
  notes?: string;
  actorUid: string;
  actorName?: string;
  createdAt?: import('firebase/firestore').Timestamp;
}

const GST_SLABS = [0, 5, 12, 18, 28];

export function PartnersView({
  mode,
  shop,
  snapshot,
  selectedBranchId,
  actor,
  language,
  onRefresh,
  onToast,
}: PartnersViewProps) {
  const activeBranchId =
    selectedBranchId === 'all' ? snapshot.branches[0]?.id ?? '' : selectedBranchId;
  const canManagePurchases = actor.role === 'owner' || actor.permissions.canManagePurchases;
  const canBill = actor.role === 'owner' || actor.permissions.canBill;

  // Filters / Search
  const [searchTerm, setSearchTerm] = useState('');
  const [purStatusFilter, setPurStatusFilter] = useState<'all' | 'ordered' | 'received' | 'returned'>('all');

  // Supplier / Customer modal (Add + Edit)
  const [partyModal, setPartyModal] = useState(false);
  const [editingPartyId, setEditingPartyId] = useState<string | null>(null);
  const [partyModalType, setPartyModalType] = useState<'supplier' | 'customer'>(
    mode === 'customers' ? 'customer' : 'supplier'
  );
  const [partyName, setPartyName] = useState('');
  const [partyContact, setPartyContact] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [partyEmail, setPartyEmail] = useState('');
  const [partyAddress, setPartyAddress] = useState('');
  const [partyGstin, setPartyGstin] = useState('');
  const [partyLines, setPartyLines] = useState('');
  const [partyCreditLimit, setPartyCreditLimit] = useState(5000);
  const [partyBusy, setPartyBusy] = useState(false);

  // History modals
  const [historySupplier, setHistorySupplier] = useState<Supplier | null>(null);
  const [supplierHistoryTab, setSupplierHistoryTab] = useState<'purchases' | 'payments'>('purchases');
  const [supplierPayments, setSupplierPayments] = useState<SupplierPaymentRow[]>([]);
  const [loadingSupPay, setLoadingSupPay] = useState(false);
  const [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null);

  // Payment ledger modal
  const [payTarget, setPayTarget] = useState<{
    type: 'supplier' | 'customer';
    id: string;
    name: string;
    balance: number;
  } | null>(null);
  const [payAmt, setPayAmt] = useState(0);
  const [payMethod, setPayMethod] = useState<'cash' | 'upi' | 'bank' | 'card'>('upi');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  // New Purchase Order / Supplier Invoice modal
  const [purModal, setPurModal] = useState(false);
  const [purSupplier, setPurSupplier] = useState('');
  const [purInvoice, setPurInvoice] = useState('');
  const [purDate, setPurDate] = useState(todayISO());
  const [purDiscount, setPurDiscount] = useState(0);
  const [purPaid, setPurPaid] = useState(0);
  const [purPayMethod, setPurPayMethod] = useState<'cash' | 'upi' | 'bank' | 'card'>('bank');
  const [purPayRef, setPurPayRef] = useState('');
  const [purReceiveNow, setPurReceiveNow] = useState(true);
  const [purNotes, setPurNotes] = useState('');
  const [purItems, setPurItems] = useState<PurchaseLineDraft[]>([]);
  const [purProdId, setPurProdId] = useState('');
  const [purQty, setPurQty] = useState(10);
  const [purRate, setPurRate] = useState(0);
  const [purSellRate, setPurSellRate] = useState(0);
  const [purGstRate, setPurGstRate] = useState(5);
  const [purBatchNo, setPurBatchNo] = useState('');
  const [purTargetBatchId, setPurTargetBatchId] = useState('');
  const [purExpiry, setPurExpiry] = useState('');
  const [purMfg, setPurMfg] = useState('');
  const [purBusy, setPurBusy] = useState(false);

  // View PO Detail modal
  const [detailPurchase, setDetailPurchase] = useState<Purchase | null>(null);

  // Confirm Receipt modal (for ordered POs)
  const [receiptTarget, setReceiptTarget] = useState<Purchase | null>(null);
  const [receiptLines, setReceiptLines] = useState<ReceiptDraftLine[]>([]);
  const [receiptPayNow, setReceiptPayNow] = useState(0);
  const [receiptPayMethod, setReceiptPayMethod] = useState<'cash' | 'upi' | 'bank' | 'card'>('bank');
  const [receiptPayRef, setReceiptPayRef] = useState('');
  const [receiptNotes, setReceiptNotes] = useState('');
  const [receiptBusy, setReceiptBusy] = useState(false);

  // Purchase Return modal
  const [returnTarget, setReturnTarget] = useState<Purchase | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnBusy, setReturnBusy] = useState(false);

  const openPurchaseModal = (preselectSupplierId?: string) => {
    const defaultSup = preselectSupplierId || snapshot.suppliers[0]?.id || '';
    const defaultProd = snapshot.products[0];
    setPurSupplier(defaultSup);
    setPurProdId(defaultProd?.id ?? '');
    setPurRate(defaultProd?.purchasePrice ?? 0);
    setPurSellRate(defaultProd?.sellingPrice ?? 0);
    setPurGstRate(defaultProd?.gstRate ?? 5);
    setPurTargetBatchId('');
    setPurBatchNo('');
    setPurMfg('');
    setPurExpiry('');
    setPurQty(10);
    setPurInvoice('');
    setPurDate(todayISO());
    setPurItems([]);
    setPurReceiveNow(true);
    setPurDiscount(0);
    setPurPaid(0);
    setPurPayMethod('bank');
    setPurPayRef('');
    setPurNotes('');
    setPurModal(true);
  };

  const openAddParty = (type: 'supplier' | 'customer') => {
    setPartyModalType(type);
    setEditingPartyId(null);
    setPartyName('');
    setPartyContact('');
    setPartyPhone('');
    setPartyEmail('');
    setPartyAddress('');
    setPartyGstin('');
    setPartyLines('');
    setPartyCreditLimit(5000);
    setPartyModal(true);
  };

  const openEditSupplier = (s: Supplier) => {
    setPartyModalType('supplier');
    setEditingPartyId(s.id);
    setPartyName(s.name);
    setPartyContact(s.contactName ?? '');
    setPartyPhone(s.phone ?? '');
    setPartyEmail(s.email ?? '');
    setPartyAddress(s.address ?? '');
    setPartyGstin(s.gstin ?? '');
    setPartyLines(s.productLines ?? '');
    setPartyModal(true);
  };

  const openEditCustomer = (c: Customer) => {
    setPartyModalType('customer');
    setEditingPartyId(c.id);
    setPartyName(c.name);
    setPartyPhone(c.phone ?? '');
    setPartyEmail(c.email ?? '');
    setPartyAddress(c.address ?? '');
    setPartyCreditLimit(c.creditLimit ?? 5000);
    setPartyModal(true);
  };

  const openSupplierHistory = async (s: Supplier) => {
    setHistorySupplier(s);
    setSupplierHistoryTab('purchases');
    setSupplierPayments([]);
    if (!canManagePurchases && actor.role !== 'owner' && !actor.permissions.canViewReports) {
      return;
    }
    setLoadingSupPay(true);
    try {
      const rows = await loadSupplierPayments(shop.id, s.id);
      setSupplierPayments(rows);
    } catch {
      setSupplierPayments([]);
    } finally {
      setLoadingSupPay(false);
    }
  };

  const openConfirmReceipt = (p: Purchase) => {
    setReceiptTarget(p);
    setReceiptLines(
      p.items.map((it, idx) => ({
        productId: it.productId,
        productName: it.productName,
        gstRate: Number(it.gstRate || 0),
        orderedQty: it.qty,
        qty: it.qty,
        purchaseRate: it.purchaseRate,
        sellingRate: it.sellingRate,
        batchNumber: it.batchNumber || `B-${todayISO().replace(/-/g, '')}-${idx + 1}`,
        mfgDate: it.mfgDate ?? '',
        expiryDate: it.expiryDate ?? '',
        targetBatchId: '',
      }))
    );
    setReceiptPayNow(0);
    setReceiptPayMethod('bank');
    setReceiptPayRef(p.invoiceNumber ?? '');
    setReceiptNotes(p.notes ?? '');
  };

  const submitParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyName.trim()) return;
    setPartyBusy(true);
    try {
      if (partyModalType === 'supplier') {
        const cleanGstin = partyGstin.trim().toUpperCase().slice(0, 32);
        const data = {
          name: partyName.trim().slice(0, 160),
          contactName: partyContact.trim().slice(0, 120),
          phone: partyPhone.trim().slice(0, 32),
          email: partyEmail.trim().slice(0, 160),
          address: partyAddress.trim().slice(0, 300),
          gstin: cleanGstin,
          productLines: partyLines.trim().slice(0, 300),
          updatedAt: serverTimestamp(),
        };
        if (editingPartyId) {
          await updateDoc(doc(db, 'shops', shop.id, 'suppliers', editingPartyId), data);
          onToast('success', `Updated supplier ${partyName}.`);
        } else {
          const newSupId = safeId('sup');
          await setDoc(doc(db, 'shops', shop.id, 'suppliers', newSupId), {
            ...data,
            outstandingBalance: 0,
            isActive: true,
            createdAt: serverTimestamp(),
          });
          onToast('success', `Added supplier ${partyName}.`);
          if (purModal) setPurSupplier(newSupId);
        }
      } else {
        const data = {
          name: partyName.trim().slice(0, 140),
          phone: partyPhone.trim().slice(0, 32),
          email: partyEmail.trim().slice(0, 160),
          address: partyAddress.trim().slice(0, 300),
          creditLimit: Math.max(0, Number(partyCreditLimit)),
          updatedAt: serverTimestamp(),
        };
        if (editingPartyId) {
          await updateDoc(doc(db, 'shops', shop.id, 'customers', editingPartyId), data);
          onToast('success', `Updated customer ${partyName}.`);
        } else {
          await setDoc(doc(db, 'shops', shop.id, 'customers', safeId('cust')), {
            ...data,
            outstandingBalance: 0,
            totalPurchases: 0,
            totalVisits: 0,
            createdAt: serverTimestamp(),
          });
          onToast('success', `Added customer ${partyName}.`);
        }
      }
      setPartyModal(false);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `shops/${shop.id}/${partyModalType}s`);
    } finally {
      setPartyBusy(false);
    }
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || payAmt <= 0) return;
    setPayBusy(true);
    try {
      await recordPartyPaymentAtomic({
        shopId: shop.id,
        partyType: payTarget.type,
        partyId: payTarget.id,
        partyName: payTarget.name,
        amount: Number(payAmt),
        method: payMethod,
        reference: payRef,
        notes: payNotes,
        actor,
      });
      onToast('success', `Recorded ${formatINR(payAmt)} payment for ${payTarget.name}.`);
      setPayTarget(null);
      setPayAmt(0);
      setPayRef('');
      setPayNotes('');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Payment failed.');
    } finally {
      setPayBusy(false);
    }
  };

  const productBatchesInBranch = useMemo(
    () =>
      snapshot.batches.filter(
        (b) => b.productId === purProdId && b.branchId === activeBranchId && b.status !== 'expired'
      ),
    [snapshot.batches, purProdId, activeBranchId]
  );

  const addPurchaseLine = () => {
    const prod = snapshot.products.find((p) => p.id === purProdId);
    if (!prod || purQty <= 0) {
      onToast('error', 'Choose a product and enter a quantity above 0.');
      return;
    }
    const existingBatch = purTargetBatchId
      ? snapshot.batches.find((b) => b.id === purTargetBatchId)
      : undefined;
    const rate = purRate >= 0 ? purRate : prod.purchasePrice;
    const sellRate = purSellRate >= 0 ? purSellRate : prod.sellingPrice;
    const gst = Math.min(100, Math.max(0, Number(purGstRate)));
    const base = round2(rate * purQty);
    const tax = round2(base * (gst / 100));
    const batchLabel =
      existingBatch?.batchNumber ||
      purBatchNo.trim() ||
      `B-${todayISO().replace(/-/g, '')}-${purItems.length + 1}`;

    setPurItems((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        batchNumber: batchLabel,
        mfgDate: purMfg || existingBatch?.mfgDate || '',
        expiryDate: purExpiry || existingBatch?.expiryDate || '',
        qty: round2(purQty),
        purchaseRate: round2(rate),
        sellingRate: round2(sellRate),
        gstRate: gst,
        discountAmount: 0,
        lineTotal: round2(base + tax),
        targetBatchId: existingBatch?.id,
      },
    ]);
    setPurBatchNo('');
    setPurTargetBatchId('');
    setPurMfg('');
    setPurExpiry('');
  };

  const removePurchaseLine = (idx: number) => {
    setPurItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const purSubtotal = round2(purItems.reduce((a, b) => a + b.purchaseRate * b.qty, 0));
  const purTax = round2(
    purItems.reduce((a, b) => a + b.purchaseRate * b.qty * (b.gstRate / 100), 0)
  );
  const purTotal = Math.max(0, round2(purSubtotal - Number(purDiscount || 0) + purTax));

  const submitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purSupplier || !purItems.length || !activeBranchId) {
      onToast('error', 'Select a supplier, branch, and add at least one product line.');
      return;
    }
    const sup = snapshot.suppliers.find((s) => s.id === purSupplier);
    setPurBusy(true);
    try {
      const res = await createPurchaseAtomic({
        shopId: shop.id,
        branchId: activeBranchId,
        supplierId: purSupplier,
        supplierName: sup?.name ?? 'Supplier',
        invoiceNumber: purInvoice,
        purchaseDate: purDate,
        items: purItems,
        subtotal: purSubtotal,
        discountAmount: Math.max(0, Number(purDiscount || 0)),
        taxAmount: purTax,
        totalAmount: purTotal,
        paidAmount: Math.min(purTotal, Math.max(0, Number(purPaid))),
        paymentMethod: purPayMethod,
        paymentRef: purPayRef,
        receiveImmediately: purReceiveNow,
        notes: purNotes,
        actor,
      });
      onToast(
        'success',
        purReceiveNow
          ? `Purchase ${res.purchaseNumber} confirmed — updated ${res.batchesUpdated} inventory batch(es) and stock.`
          : `Purchase Order ${res.purchaseNumber} saved. Click "Confirm Receipt" on delivery to update stock.`
      );
      setPurModal(false);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Purchase entry failed.');
    } finally {
      setPurBusy(false);
    }
  };

  const receiptSubtotal = round2(
    receiptLines.reduce((a, l) => a + Math.max(0, l.purchaseRate) * Math.max(0, l.qty), 0)
  );
  const receiptTax = round2(
    receiptLines.reduce(
      (a, l) => a + Math.max(0, l.purchaseRate) * Math.max(0, l.qty) * (l.gstRate / 100),
      0
    )
  );
  const receiptTotal = Math.max(
    0,
    round2(receiptSubtotal - Number(receiptTarget?.discountAmount || 0) + receiptTax)
  );
  const receiptUnits = round2(receiptLines.reduce((a, l) => a + Math.max(0, l.qty), 0));

  const submitConfirmReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiptTarget) return;
    setReceiptBusy(true);
    try {
      const res = await receivePurchaseOrderAtomic({
        shopId: shop.id,
        purchaseId: receiptTarget.id,
        receivedLines: receiptLines.map((l) => ({
          batchNumber: l.batchNumber,
          mfgDate: l.mfgDate,
          expiryDate: l.expiryDate,
          qty: Number(l.qty),
          purchaseRate: Number(l.purchaseRate),
          sellingRate: Number(l.sellingRate),
          targetBatchId: l.targetBatchId || undefined,
        })),
        paidNowAmount: Math.max(0, Number(receiptPayNow || 0)),
        paymentMethod: receiptPayMethod,
        paymentRef: receiptPayRef,
        notes: receiptNotes,
        actor,
      });
      onToast(
        'success',
        `PO ${res.purchaseNumber} confirmed! Added ${res.totalUnits} units (${res.batchesCreated} new batch(es), ${res.batchesUpdated} restocked).`
      );
      setReceiptTarget(null);
      setDetailPurchase(null);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not confirm purchase receipt.');
    } finally {
      setReceiptBusy(false);
    }
  };

  const submitPurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    setReturnBusy(true);
    try {
      await processPurchaseReturnAtomic({
        shopId: shop.id,
        purchaseId: returnTarget.id,
        actor,
        reason: returnReason,
      });
      onToast(
        'success',
        `Purchase ${returnTarget.purchaseNumber} returned and batch stock deducted atomically.`
      );
      setReturnTarget(null);
      setReturnReason('');
      setDetailPurchase(null);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Purchase return failed.');
    } finally {
      setReturnBusy(false);
    }
  };

  const deleteSupplier = async (s: Supplier) => {
    try {
      await deleteDoc(doc(db, 'shops', shop.id, 'suppliers', s.id));
      onToast('info', `Deleted supplier ${s.name}.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `shops/${shop.id}/suppliers/${s.id}`);
    }
  };

  const deleteCustomer = async (c: Customer) => {
    try {
      await deleteDoc(doc(db, 'shops', shop.id, 'customers', c.id));
      onToast('info', `Deleted customer ${c.name}.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `shops/${shop.id}/customers/${c.id}`);
    }
  };

  // Computed filters & KPIs
  const branchPurchases = useMemo(
    () =>
      snapshot.purchases.filter(
        (p) => selectedBranchId === 'all' || p.branchId === selectedBranchId
      ),
    [snapshot.purchases, selectedBranchId]
  );

  const filteredPurchases = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return branchPurchases.filter((p) => {
      if (purStatusFilter !== 'all' && p.status !== purStatusFilter) return false;
      if (!q) return true;
      return (
        p.purchaseNumber.toLowerCase().includes(q) ||
        (p.invoiceNumber ?? '').toLowerCase().includes(q) ||
        (p.supplierName ?? '').toLowerCase().includes(q) ||
        p.items.some(
          (it) =>
            it.batchNumber.toLowerCase().includes(q) ||
            it.productName.toLowerCase().includes(q)
        )
      );
    });
  }, [branchPurchases, purStatusFilter, searchTerm]);

  const purKpis = useMemo(() => {
    const active = branchPurchases.filter((p) => p.status !== 'returned');
    const pendingPOs = active.filter((p) => p.status === 'ordered').length;
    const totalSpend = round2(active.reduce((a, b) => a + b.totalAmount, 0));
    const inputGst = round2(active.reduce((a, b) => a + Number(b.taxAmount || 0), 0));
    const totalPayables = round2(
      snapshot.suppliers.reduce((a, s) => a + Number(s.outstandingBalance || 0), 0)
    );
    return { pendingPOs, totalSpend, inputGst, totalPayables };
  }, [branchPurchases, snapshot.suppliers]);

  const filteredSuppliers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return snapshot.suppliers;
    return snapshot.suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.contactName ?? '').toLowerCase().includes(q) ||
        (s.phone ?? '').toLowerCase().includes(q) ||
        (s.gstin ?? '').toLowerCase().includes(q) ||
        (s.productLines ?? '').toLowerCase().includes(q)
    );
  }, [snapshot.suppliers, searchTerm]);

  const supplierMetrics = useMemo(() => {
    const byId = new Map<string, { poCount: number; totalAmount: number; linkedProducts: number }>();
    for (const s of snapshot.suppliers) {
      byId.set(s.id, { poCount: 0, totalAmount: 0, linkedProducts: 0 });
    }
    for (const p of snapshot.purchases) {
      if (p.status === 'returned') continue;
      const m = byId.get(p.supplierId);
      if (m) {
        m.poCount++;
        m.totalAmount = round2(m.totalAmount + p.totalAmount);
      }
    }
    for (const pr of snapshot.products) {
      if (pr.supplierId && byId.has(pr.supplierId)) {
        byId.get(pr.supplierId)!.linkedProducts++;
      }
    }
    return byId;
  }, [snapshot.suppliers, snapshot.purchases, snapshot.products]);

  const supKpis = useMemo(() => {
    const activeCount = snapshot.suppliers.filter((s) => s.isActive !== false).length;
    const withBalance = snapshot.suppliers.filter((s) => s.outstandingBalance > 0).length;
    const totalPayable = round2(
      snapshot.suppliers.reduce((a, s) => a + Number(s.outstandingBalance || 0), 0)
    );
    const totalPurchased = round2(
      snapshot.purchases
        .filter((p) => p.status !== 'returned')
        .reduce((a, p) => a + p.totalAmount, 0)
    );
    return { activeCount, withBalance, totalPayable, totalPurchased };
  }, [snapshot.suppliers, snapshot.purchases]);

  const selectedPurSupplier = snapshot.suppliers.find((s) => s.id === purSupplier);
  const activeBranchName =
    snapshot.branches.find((b) => b.id === activeBranchId)?.name ?? 'Main Branch';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {mode === 'purchases'
              ? t(language, 'nav.purchases')
              : mode === 'suppliers'
                ? t(language, 'nav.suppliers')
                : t(language, 'nav.customers')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {mode === 'purchases'
              ? 'Record purchase orders with GST & batch numbers — confirming receipt updates inventory batches atomically'
              : mode === 'suppliers'
                ? 'Vendor profiles, GSTIN, supplied products, purchase history, and payables ledger'
                : 'Customer directory, credit limits, purchase history, and outstanding balance ledger'}
          </p>
        </div>

        {mode === 'purchases' && canManagePurchases && (
          <button onClick={() => openPurchaseModal()} className={btnPrimaryCls + ' text-xs'}>
            <Plus className="w-4 h-4" />
            {t(language, 'pur.newPurchase')}
          </button>
        )}
        {mode === 'suppliers' && canManagePurchases && (
          <button onClick={() => openAddParty('supplier')} className={btnPrimaryCls + ' text-xs'}>
            <Plus className="w-4 h-4" />
            {t(language, 'sup.addSupplier')}
          </button>
        )}
        {mode === 'customers' && canBill && (
          <button onClick={() => openAddParty('customer')} className={btnPrimaryCls + ' text-xs'}>
            <Plus className="w-4 h-4" />
            {t(language, 'cust.addCustomer')}
          </button>
        )}
      </div>

      {/* PURCHASES */}
      {mode === 'purchases' && (
        <div className="space-y-4">
          {/* Hairline KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 divide-y lg:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Total Purchases
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatINR(purKpis.totalSpend)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Pending POs
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                {purKpis.pendingPOs}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Input GST Recorded
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatINR(purKpis.inputGst)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Supplier Payables
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatINR(purKpis.totalPayables)}
              </div>
            </div>
          </div>

          {/* Search & Status Filter */}
          <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                className={inputCls + ' pl-9 text-xs'}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search PO #, supplier, invoice, product, or batch #"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'ordered', 'received', 'returned'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setPurStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                    purStatusFilter === st
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {st === 'all' ? 'All' : st === 'ordered' ? 'Pending PO' : st[0].toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">PO Number</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Supplier</th>
                    <th className="px-4 py-3 font-medium">Items / Batches</th>
                    <th className="px-4 py-3 font-medium text-right">GST</th>
                    <th className="px-4 py-3 font-medium">Payment</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Total</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredPurchases.map((p) => (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold whitespace-nowrap">
                        <button
                          onClick={() => setDetailPurchase(p)}
                          className="text-emerald-700 dark:text-emerald-400 hover:underline text-left"
                        >
                          {p.purchaseNumber}
                        </button>
                        {p.invoiceNumber && (
                          <div className="text-[10px] text-slate-400">Inv: {p.invoiceNumber}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        {p.purchaseDate}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-800 dark:text-slate-200">
                        {p.supplierName || 'Supplier'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {p.items.length} line(s) ·{' '}
                        <span className="font-mono text-[11px]">
                          {p.items
                            .map((it) => it.batchNumber)
                            .slice(0, 2)
                            .join(', ')}
                          {p.items.length > 2 ? '…' : ''}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-right text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatINR(p.taxAmount || 0)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          tone={
                            p.paymentStatus === 'paid'
                              ? 'emerald'
                              : p.paymentStatus === 'partial'
                                ? 'amber'
                                : 'red'
                          }
                          label={p.paymentStatus.toUpperCase()}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          tone={
                            p.status === 'received'
                              ? 'emerald'
                              : p.status === 'returned'
                                ? 'red'
                                : 'amber'
                          }
                          label={
                            p.status === 'ordered'
                              ? 'Pending PO'
                              : p.status.replace('_', ' ')
                          }
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-right tabular-nums whitespace-nowrap">
                        {formatINR(p.totalAmount)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => setDetailPurchase(p)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="View PO details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {p.status === 'ordered' && canManagePurchases && (
                            <button
                              onClick={() => openConfirmReceipt(p)}
                              className={btnPrimaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Confirm Receipt
                            </button>
                          )}
                          {p.status === 'received' && canManagePurchases && (
                            <button
                              onClick={() => {
                                setReturnTarget(p);
                                setReturnReason('');
                              }}
                              className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                            >
                              <RotateCcw className="w-3 h-3" />
                              Return
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredPurchases.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-xs text-slate-400">
                        {branchPurchases.length === 0
                          ? 'No purchases recorded yet. Create a Purchase Order or supplier invoice to automatically update inventory batches.'
                          : 'No purchase orders match your search or filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUPPLIERS */}
      {mode === 'suppliers' && (
        <div className="space-y-4">
          {/* Hairline KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 divide-y lg:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Active Suppliers
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {supKpis.activeCount}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                With Dues
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                {supKpis.withBalance}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Total Payable
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatINR(supKpis.totalPayable)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Total Purchased
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatINR(supKpis.totalPurchased)}
              </div>
            </div>
          </div>

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className={inputCls + ' pl-9 text-xs'}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search supplier name, phone, GSTIN, or product lines"
            />
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Supplier</th>
                    <th className="px-4 py-3 font-medium">Contact</th>
                    <th className="px-4 py-3 font-medium">GSTIN</th>
                    <th className="px-4 py-3 font-medium">Products Supplied</th>
                    <th className="px-4 py-3 font-medium text-right">Total POs</th>
                    <th className="px-4 py-3 font-medium text-right">Payable</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredSuppliers.map((s) => {
                    const m = supplierMetrics.get(s.id) ?? {
                      poCount: 0,
                      totalAmount: 0,
                      linkedProducts: 0,
                    };
                    return (
                      <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 text-xs">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {s.name}
                          </div>
                          {s.address && (
                            <div className="text-[11px] text-slate-400 truncate max-w-[220px]">
                              {s.address}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">
                          <div>{s.contactName || '—'}</div>
                          <div className="font-mono text-[11px]">{s.phone || ''}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {s.gstin || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 max-w-xs">
                          <div className="truncate">{s.productLines || '—'}</div>
                          {m.linkedProducts > 0 && (
                            <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                              {m.linkedProducts} catalog SKU(s) linked
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right text-xs tabular-nums">
                          <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {formatINR(m.totalAmount)}
                          </div>
                          <div className="text-[10px] text-slate-400">{m.poCount} order(s)</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-right tabular-nums">
                          <StatusLabel
                            tone={s.outstandingBalance > 0 ? 'amber' : 'emerald'}
                            label={formatINR(s.outstandingBalance)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1.5">
                            {canManagePurchases && (
                              <button
                                onClick={() => openPurchaseModal(s.id)}
                                className="p-1.5 rounded border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                                title="New Purchase Order for this supplier"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => openSupplierHistory(s)}
                              className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Purchase & Payment History"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            {canManagePurchases && (
                              <button
                                onClick={() => openEditSupplier(s)}
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Edit Supplier"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {s.outstandingBalance > 0 && canManagePurchases && (
                              <button
                                onClick={() => {
                                  setPayTarget({
                                    type: 'supplier',
                                    id: s.id,
                                    name: s.name,
                                    balance: s.outstandingBalance,
                                  });
                                  setPayAmt(s.outstandingBalance);
                                  setPayNotes('');
                                }}
                                className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                              >
                                <IndianRupee className="w-3 h-3" />
                                Pay
                              </button>
                            )}
                            {actor.role === 'owner' && (
                              <button
                                onClick={() => deleteSupplier(s)}
                                className="p-1.5 rounded border border-red-200 dark:border-red-800 text-red-600"
                                title="Delete Supplier"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredSuppliers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                        {snapshot.suppliers.length === 0
                          ? 'No suppliers added yet. Create your first vendor profile to record purchase orders.'
                          : 'No suppliers match your search.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMERS */}
      {mode === 'customers' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Phone</th>
                  <th className="px-4 py-3 font-medium text-right">Credit Limit</th>
                  <th className="px-4 py-3 font-medium text-right">Total Purchases</th>
                  <th className="px-4 py-3 font-medium text-right">Outstanding Due</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {c.name}
                      <div className="text-[10px] font-normal text-slate-400">
                        {c.totalVisits || 0} visit(s)
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-500">
                      {c.phone || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">
                      {formatINR(c.creditLimit, false)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">
                      {formatINR(c.totalPurchases)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <StatusLabel
                        tone={c.outstandingBalance > 0 ? 'amber' : 'emerald'}
                        label={formatINR(c.outstandingBalance)}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button
                          onClick={() => setHistoryCustomer(c)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                          title="Purchase History"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        {canBill && (
                          <button
                            onClick={() => openEditCustomer(c)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                            title="Edit Customer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {c.outstandingBalance > 0 && canBill && (
                          <button
                            onClick={() => {
                              setPayTarget({
                                type: 'customer',
                                id: c.id,
                                name: c.name,
                                balance: c.outstandingBalance,
                              });
                              setPayAmt(c.outstandingBalance);
                              setPayNotes('');
                            }}
                            className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                          >
                            Settle
                          </button>
                        )}
                        {actor.role === 'owner' && (
                          <button
                            onClick={() => deleteCustomer(c)}
                            className="p-1.5 rounded border border-red-200 dark:border-red-800 text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {snapshot.customers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                      No customers recorded yet. Customers are optional for cash sales.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Supplier Purchase & Payment History Modal */}
      <Modal
        open={Boolean(historySupplier)}
        title={historySupplier ? `${historySupplier.name} — Ledger & History` : ''}
        subtitle={
          historySupplier
            ? `GSTIN: ${historySupplier.gstin || 'N/A'} · Outstanding Payable: ${formatINR(historySupplier.outstandingBalance)}`
            : ''
        }
        onClose={() => setHistorySupplier(null)}
        size="lg"
      >
        {historySupplier && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div className="flex gap-4">
                <button
                  onClick={() => setSupplierHistoryTab('purchases')}
                  className={`pb-2 text-xs font-semibold border-b-2 transition-colors ${
                    supplierHistoryTab === 'purchases'
                      ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                      : 'border-transparent text-slate-500'
                  }`}
                >
                  Purchase Orders ({snapshot.purchases.filter((p) => p.supplierId === historySupplier.id).length})
                </button>
                <button
                  onClick={() => setSupplierHistoryTab('payments')}
                  className={`pb-2 text-xs font-semibold border-b-2 transition-colors ${
                    supplierHistoryTab === 'payments'
                      ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                      : 'border-transparent text-slate-500'
                  }`}
                >
                  Payments ({supplierPayments.length})
                </button>
              </div>
              {canManagePurchases && (
                <button
                  onClick={() => {
                    const id = historySupplier.id;
                    setHistorySupplier(null);
                    openPurchaseModal(id);
                  }}
                  className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px] mb-1.5'}
                >
                  <Plus className="w-3 h-3" /> New PO
                </button>
              )}
            </div>

            {supplierHistoryTab === 'purchases' ? (
              snapshot.purchases.filter((p) => p.supplierId === historySupplier.id).length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  No purchase orders recorded for this supplier yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {snapshot.purchases
                    .filter((p) => p.supplierId === historySupplier.id)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setDetailPurchase(p)}
                        className="w-full text-left px-4 py-3 flex items-center justify-between text-xs gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {p.purchaseNumber} · {p.purchaseDate}
                          </div>
                          <div className="text-slate-500">
                            {p.items.length} batch line(s) · GST {formatINR(p.taxAmount || 0)} · {p.status} · {p.paymentStatus}
                          </div>
                        </div>
                        <div className="font-mono font-semibold">{formatINR(p.totalAmount)}</div>
                      </button>
                    ))}
                </div>
              )
            ) : loadingSupPay ? (
              <p className="text-xs text-slate-400 py-6 text-center">Loading payment ledger…</p>
            ) : supplierPayments.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                No payments recorded for this supplier yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {supplierPayments.map((pay) => (
                  <div key={pay.id} className="px-4 py-3 flex items-center justify-between text-xs gap-3">
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100 uppercase">
                        {pay.method} {pay.reference ? `· ${pay.reference}` : ''}
                      </div>
                      <div className="text-slate-500">
                        {pay.notes || 'Supplier settlement'} · {formatDateTime(pay.createdAt)}
                      </div>
                    </div>
                    <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatINR(pay.amount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Customer Purchase History Modal */}
      <Modal
        open={Boolean(historyCustomer)}
        title={historyCustomer ? `${historyCustomer.name} — Purchase History` : ''}
        subtitle={
          historyCustomer
            ? `Phone: ${historyCustomer.phone || 'N/A'} · Outstanding Due: ${formatINR(historyCustomer.outstandingBalance)}`
            : ''
        }
        onClose={() => setHistoryCustomer(null)}
        size="lg"
      >
        {historyCustomer && (
          <div className="space-y-3">
            {snapshot.bills.filter((b) => b.customerId === historyCustomer.id).length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                No bills linked to this customer yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {snapshot.bills
                  .filter((b) => b.customerId === historyCustomer.id)
                  .map((b) => (
                    <div key={b.id} className="px-4 py-3 flex items-center justify-between text-xs gap-3">
                      <div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {b.billNumber}
                        </div>
                        <div className="text-slate-500 capitalize">
                          {b.status.replace('_', ' ')} · {b.paymentStatus}
                        </div>
                      </div>
                      <div className="font-mono font-semibold">{formatINR(b.totalAmount)}</div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Supplier / Customer Add/Edit Modal */}
      <Modal
        open={partyModal}
        title={`${editingPartyId ? 'Edit' : 'Add'} ${partyModalType === 'supplier' ? 'Supplier Profile' : 'Customer'}`}
        onClose={() => setPartyModal(false)}
      >
        <form onSubmit={submitParty} className="space-y-3">
          <Field label={partyModalType === 'supplier' ? 'Supplier / Business Name' : 'Name'} required>
            <input
              className={inputCls}
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              placeholder={partyModalType === 'supplier' ? 'e.g. Sri Murugan Traders' : 'Customer name'}
              required
            />
          </Field>
          {partyModalType === 'supplier' && (
            <Field label="Contact Person">
              <input
                className={inputCls}
                value={partyContact}
                onChange={(e) => setPartyContact(e.target.value)}
                placeholder="e.g. S. Karthikeyan"
              />
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone">
              <input
                className={inputCls + ' font-mono'}
                value={partyPhone}
                onChange={(e) => setPartyPhone(e.target.value)}
                placeholder="98400 12345"
              />
            </Field>
            <Field label="Email">
              <input
                type="email"
                className={inputCls}
                value={partyEmail}
                onChange={(e) => setPartyEmail(e.target.value)}
              />
            </Field>
          </div>
          {partyModalType === 'supplier' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="GSTIN (15 chars)">
                <input
                  className={inputCls + ' font-mono uppercase'}
                  value={partyGstin}
                  maxLength={15}
                  onChange={(e) => setPartyGstin(e.target.value.toUpperCase())}
                  placeholder="33AABCS1429B1ZB"
                />
              </Field>
              <Field label="Supplied Product Lines">
                <input
                  className={inputCls}
                  value={partyLines}
                  onChange={(e) => setPartyLines(e.target.value)}
                  placeholder="e.g. Rice, Pulses, Spices"
                />
              </Field>
            </div>
          ) : (
            <Field label="Credit Limit (₹)">
              <input
                type="number"
                min={0}
                className={inputCls + ' font-mono'}
                value={partyCreditLimit}
                onChange={(e) => setPartyCreditLimit(Number(e.target.value))}
              />
            </Field>
          )}
          <Field label="Address">
            <input
              className={inputCls}
              value={partyAddress}
              onChange={(e) => setPartyAddress(e.target.value)}
              placeholder="Street, City, State, PIN"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPartyModal(false)} className={btnSecondaryCls}>
              Cancel
            </button>
            <button type="submit" disabled={partyBusy} className={btnPrimaryCls}>
              {partyBusy ? 'Saving…' : editingPartyId ? 'Save Changes' : `Create ${partyModalType === 'supplier' ? 'Supplier' : 'Customer'}`}
            </button>
          </div>
        </form>
      </Modal>

      {/* Party Payment Modal */}
      <Modal
        open={Boolean(payTarget)}
        title={`Record ${payTarget?.type === 'supplier' ? 'Supplier' : 'Customer'} Payment`}
        subtitle={
          payTarget
            ? `${payTarget.name} · Current Balance: ${formatINR(payTarget.balance)}`
            : ''
        }
        onClose={() => setPayTarget(null)}
        size="sm"
      >
        <form onSubmit={submitPayment} className="space-y-3">
          <Field label="Amount (₹)" required>
            <input
              type="number"
              step="0.01"
              min={0.01}
              className={inputCls + ' font-mono'}
              value={payAmt}
              onChange={(e) => setPayAmt(Number(e.target.value))}
              required
            />
          </Field>
          <Field label="Payment Method">
            <select
              className={inputCls}
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as 'cash' | 'upi' | 'bank' | 'card')}
            >
              <option value="upi">UPI</option>
              <option value="cash">Cash</option>
              <option value="bank">Bank Transfer / NEFT</option>
              <option value="card">Card</option>
            </select>
          </Field>
          <Field label="Reference / UTR">
            <input
              className={inputCls + ' font-mono'}
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
            />
          </Field>
          <Field label="Notes">
            <input
              className={inputCls}
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder="Optional payment note"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPayTarget(null)} className={btnSecondaryCls}>
              Cancel
            </button>
            <button type="submit" disabled={payBusy} className={btnPrimaryCls}>
              {payBusy ? 'Recording…' : 'Record Payment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* New Purchase Order / Supplier Invoice Modal */}
      <Modal
        open={purModal}
        title="New Purchase Order / Supplier Invoice"
        subtitle={`Target branch: ${activeBranchName}`}
        onClose={() => setPurModal(false)}
        size="xl"
      >
        <form onSubmit={submitPurchase} className="space-y-4">
          {(snapshot.suppliers.length === 0 || snapshot.products.length === 0) && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {snapshot.suppliers.length === 0
                    ? 'Add a supplier profile before creating a purchase order.'
                    : 'Add at least one product in the Products catalog to record purchase lines.'}
                </span>
              </div>
              {snapshot.suppliers.length === 0 && (
                <button
                  type="button"
                  onClick={() => openAddParty('supplier')}
                  className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                >
                  <Plus className="w-3 h-3" /> Add Supplier
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Supplier" required>
              <select
                className={inputCls}
                value={purSupplier}
                onChange={(e) => setPurSupplier(e.target.value)}
                required
              >
                <option value="">Select Supplier</option>
                {snapshot.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {selectedPurSupplier?.gstin && (
                <div className="text-[10px] font-mono text-slate-400 mt-1">
                  GSTIN: {selectedPurSupplier.gstin}
                </div>
              )}
            </Field>
            <Field label="Supplier Invoice No">
              <input
                className={inputCls + ' font-mono'}
                value={purInvoice}
                onChange={(e) => setPurInvoice(e.target.value)}
                placeholder="INV-2026-88"
              />
            </Field>
            <Field label="Purchase Date" required>
              <input
                type="date"
                className={inputCls}
                value={purDate}
                onChange={(e) => setPurDate(e.target.value)}
                required
              />
            </Field>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Add Product Batch Line
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
              <div className="col-span-2">
                <Field label="Product">
                  <select
                    className={inputCls + ' text-xs'}
                    value={purProdId}
                    onChange={(e) => {
                      setPurProdId(e.target.value);
                      setPurTargetBatchId('');
                      const p = snapshot.products.find((pr) => pr.id === e.target.value);
                      if (p) {
                        setPurRate(p.purchasePrice);
                        setPurSellRate(p.sellingPrice);
                        setPurGstRate(p.gstRate);
                      }
                    }}
                  >
                    {snapshot.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.unit})
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Qty">
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  className={inputCls + ' text-xs font-mono'}
                  value={purQty}
                  onChange={(e) => setPurQty(Number(e.target.value))}
                />
              </Field>
              <Field label="Buy Rate (₹)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={inputCls + ' text-xs font-mono'}
                  value={purRate}
                  onChange={(e) => setPurRate(Number(e.target.value))}
                />
              </Field>
              <Field label="Sell Rate (₹)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={inputCls + ' text-xs font-mono'}
                  value={purSellRate}
                  onChange={(e) => setPurSellRate(Number(e.target.value))}
                />
              </Field>
              <Field label="GST %">
                <select
                  className={inputCls + ' text-xs font-mono'}
                  value={purGstRate}
                  onChange={(e) => setPurGstRate(Number(e.target.value))}
                >
                  {GST_SLABS.map((slab) => (
                    <option key={slab} value={slab}>
                      {slab}%
                    </option>
                  ))}
                  {!GST_SLABS.includes(purGstRate) && (
                    <option value={purGstRate}>{purGstRate}%</option>
                  )}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
              <Field label="Batch Action">
                <select
                  className={inputCls + ' text-xs'}
                  value={purTargetBatchId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setPurTargetBatchId(id);
                    const b = productBatchesInBranch.find((bt) => bt.id === id);
                    if (b) {
                      setPurBatchNo(b.batchNumber);
                      setPurMfg(b.mfgDate ?? '');
                      setPurExpiry(b.expiryDate ?? '');
                    } else {
                      setPurBatchNo('');
                    }
                  }}
                >
                  <option value="">Create New Batch</option>
                  {productBatchesInBranch.map((b) => (
                    <option key={b.id} value={b.id}>
                      Restock {b.batchNumber} (Qty: {b.quantity})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Batch #">
                <input
                  className={inputCls + ' text-xs font-mono'}
                  value={purBatchNo}
                  onChange={(e) => setPurBatchNo(e.target.value)}
                  placeholder="Auto-generated"
                  disabled={Boolean(purTargetBatchId)}
                />
              </Field>
              <Field label="Mfg Date">
                <input
                  type="date"
                  value={purMfg}
                  onChange={(e) => setPurMfg(e.target.value)}
                  className={inputCls + ' text-xs'}
                />
              </Field>
              <Field label="Expiry Date">
                <input
                  type="date"
                  value={purExpiry}
                  onChange={(e) => setPurExpiry(e.target.value)}
                  className={inputCls + ' text-xs'}
                />
              </Field>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={addPurchaseLine}
                disabled={snapshot.products.length === 0}
                className={btnSecondaryCls + ' text-xs py-1.5 min-h-[34px]'}
              >
                <Plus className="w-3.5 h-3.5" /> Add Line
              </button>
            </div>
          </div>

          {purItems.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2">Batch / Expiry</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                    <th className="px-3 py-2 text-right">GST</th>
                    <th className="px-3 py-2 text-right">Line Total</th>
                    <th className="px-2 py-2 text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {purItems.map((it, idx) => {
                    const lineBase = it.purchaseRate * it.qty;
                    const lineGstAmt = round2(lineBase * (it.gstRate / 100));
                    return (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                          {it.productName}
                          <div className="text-[10px] text-slate-400">
                            {it.targetBatchId ? 'Restock existing batch' : 'New batch'} · Sell {formatINR(it.sellingRate, false)}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-500">
                          {it.batchNumber}
                          {it.expiryDate ? ` · Exp ${it.expiryDate}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{it.qty}</td>
                        <td className="px-3 py-2 text-right font-mono">
                          {formatINR(it.purchaseRate, false)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {it.gstRate}% ({formatINR(lineGstAmt, false)})
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {formatINR(it.lineTotal)}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => removePurchaseLine(idx)}
                            className="p-1 text-slate-400 hover:text-red-600"
                            title="Remove line"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Field label="Discount (₹)">
              <input
                type="number"
                min={0}
                step="0.01"
                className={inputCls + ' font-mono'}
                value={purDiscount}
                onChange={(e) => setPurDiscount(Number(e.target.value))}
              />
            </Field>
            <Field label={purReceiveNow ? 'Amount Paid Now (₹)' : 'Advance Paid (₹)'}>
              <input
                type="number"
                min={0}
                step="0.01"
                className={inputCls + ' font-mono'}
                value={purPaid}
                onChange={(e) => setPurPaid(Number(e.target.value))}
              />
            </Field>
            <Field label="Payment Method">
              <select
                className={inputCls}
                value={purPayMethod}
                onChange={(e) =>
                  setPurPayMethod(e.target.value as 'cash' | 'upi' | 'bank' | 'card')
                }
              >
                <option value="bank">Bank / NEFT</option>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </Field>
            <Field label="Payment Ref / UTR">
              <input
                className={inputCls + ' font-mono'}
                value={purPayRef}
                onChange={(e) => setPurPayRef(e.target.value)}
                placeholder="Optional"
              />
            </Field>
          </div>

          <Field label="Notes / Delivery Terms">
            <input
              className={inputCls}
              value={purNotes}
              onChange={(e) => setPurNotes(e.target.value)}
              placeholder="Lorry no., expected delivery date, credit terms"
            />
          </Field>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
            <label className="flex items-start sm:items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={purReceiveNow}
                onChange={(e) => setPurReceiveNow(e.target.checked)}
                className="w-4 h-4 mt-0.5 sm:mt-0 accent-emerald-700"
              />
              <span>
                Confirm &amp; immediately update inventory batches (uncheck to save as pending Purchase Order)
              </span>
            </label>
            <div className="text-right text-xs space-y-0.5 tabular-nums shrink-0">
              <div className="text-slate-500">
                Sub: <span className="font-mono">{formatINR(purSubtotal)}</span> · CGST/SGST:{' '}
                <span className="font-mono">{formatINR(purTax)}</span>
              </div>
              <div className="text-base font-bold">
                Total: <span className="font-mono">{formatINR(purTotal)}</span>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPurModal(false)} className={btnSecondaryCls}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={purBusy || !purItems.length || !purSupplier}
              className={btnPrimaryCls}
            >
              {purBusy
                ? 'Saving...'
                : purReceiveNow
                  ? 'Confirm & Receive into Stock'
                  : 'Save Purchase Order'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm PO Receipt Modal */}
      <Modal
        open={Boolean(receiptTarget)}
        title={receiptTarget ? `Confirm Receipt — ${receiptTarget.purchaseNumber}` : ''}
        subtitle={
          receiptTarget
            ? `Verify delivered quantities, batch numbers, and expiry dates from ${receiptTarget.supplierName ?? 'supplier'}. Stock updates atomically on confirmation.`
            : ''
        }
        onClose={() => setReceiptTarget(null)}
        size="xl"
      >
        {receiptTarget && (
          <form onSubmit={submitConfirmReceipt} className="space-y-4">
            <div className="space-y-3">
              {receiptLines.map((line, idx) => {
                const branchBatches = snapshot.batches.filter(
                  (b) =>
                    b.productId === line.productId &&
                    b.branchId === receiptTarget.branchId &&
                    b.status !== 'expired'
                );
                return (
                  <div
                    key={idx}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {line.productName}
                      </span>
                      <span className="text-slate-500 font-mono">
                        Ordered: {line.orderedQty} · GST {line.gstRate}%
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <Field label="Received Qty">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className={inputCls + ' text-xs font-mono'}
                          value={line.qty}
                          onChange={(e) =>
                            setReceiptLines((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, qty: Number(e.target.value) } : x))
                            )
                          }
                        />
                      </Field>
                      <Field label="Buy Rate (₹)">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className={inputCls + ' text-xs font-mono'}
                          value={line.purchaseRate}
                          onChange={(e) =>
                            setReceiptLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, purchaseRate: Number(e.target.value) } : x
                              )
                            )
                          }
                        />
                      </Field>
                      <Field label="Sell Rate (₹)">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className={inputCls + ' text-xs font-mono'}
                          value={line.sellingRate}
                          onChange={(e) =>
                            setReceiptLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, sellingRate: Number(e.target.value) } : x
                              )
                            )
                          }
                        />
                      </Field>
                      <Field label="Batch Action">
                        <select
                          className={inputCls + ' text-xs'}
                          value={line.targetBatchId}
                          onChange={(e) => {
                            const id = e.target.value;
                            const found = branchBatches.find((b) => b.id === id);
                            setReceiptLines((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      targetBatchId: id,
                                      batchNumber: found ? found.batchNumber : x.batchNumber,
                                    }
                                  : x
                              )
                            );
                          }}
                        >
                          <option value="">New Batch</option>
                          {branchBatches.map((b) => (
                            <option key={b.id} value={b.id}>
                              Merge: {b.batchNumber} ({b.quantity})
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Batch #">
                        <input
                          className={inputCls + ' text-xs font-mono'}
                          value={line.batchNumber}
                          disabled={Boolean(line.targetBatchId)}
                          onChange={(e) =>
                            setReceiptLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, batchNumber: e.target.value } : x
                              )
                            )
                          }
                        />
                      </Field>
                      <Field label="Expiry">
                        <input
                          type="date"
                          className={inputCls + ' text-xs'}
                          value={line.expiryDate}
                          onChange={(e) =>
                            setReceiptLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, expiryDate: e.target.value } : x
                              )
                            )
                          }
                        />
                      </Field>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Field label={`Pay on Delivery (₹) — Prior paid: ${formatINR(receiptTarget.paidAmount || 0)}`}>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={inputCls + ' font-mono'}
                  value={receiptPayNow}
                  onChange={(e) => setReceiptPayNow(Number(e.target.value))}
                />
              </Field>
              <Field label="Payment Method">
                <select
                  className={inputCls}
                  value={receiptPayMethod}
                  onChange={(e) =>
                    setReceiptPayMethod(e.target.value as 'cash' | 'upi' | 'bank' | 'card')
                  }
                >
                  <option value="bank">Bank / NEFT</option>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                </select>
              </Field>
              <Field label="Reference / UTR">
                <input
                  className={inputCls + ' font-mono'}
                  value={receiptPayRef}
                  onChange={(e) => setReceiptPayRef(e.target.value)}
                />
              </Field>
            </div>

            <Field label="Receipt Notes">
              <input
                className={inputCls}
                value={receiptNotes}
                onChange={(e) => setReceiptNotes(e.target.value)}
                placeholder="Condition of goods, short supply remarks, etc."
              />
            </Field>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Updating inventory with <span className="font-mono font-semibold">{receiptUnits}</span> total unit(s).
                Balance added to supplier payable:{' '}
                <span className="font-mono font-semibold">
                  {formatINR(
                    Math.max(
                      0,
                      round2(receiptTotal - Number(receiptTarget.paidAmount || 0) - Number(receiptPayNow || 0))
                    )
                  )}
                </span>
              </div>
              <div className="text-right text-xs tabular-nums">
                <span className="text-slate-500">GST: {formatINR(receiptTax)} · </span>
                <span className="text-base font-bold font-mono">{formatINR(receiptTotal)}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReceiptTarget(null)} className={btnSecondaryCls}>
                Cancel
              </button>
              <button type="submit" disabled={receiptBusy || receiptUnits <= 0} className={btnPrimaryCls}>
                <CheckCircle2 className="w-4 h-4" />
                {receiptBusy ? 'Confirming…' : 'Confirm & Update Stock'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Purchase Detail Modal */}
      <Modal
        open={Boolean(detailPurchase)}
        title={detailPurchase ? `${detailPurchase.purchaseNumber}` : ''}
        subtitle={
          detailPurchase
            ? `${detailPurchase.supplierName ?? 'Supplier'} · ${detailPurchase.purchaseDate}${detailPurchase.invoiceNumber ? ` · Inv ${detailPurchase.invoiceNumber}` : ''}`
            : ''
        }
        onClose={() => setDetailPurchase(null)}
        size="lg"
      >
        {detailPurchase && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <StatusLabel
                tone={
                  detailPurchase.status === 'received'
                    ? 'emerald'
                    : detailPurchase.status === 'returned'
                      ? 'red'
                      : 'amber'
                }
                label={detailPurchase.status === 'ordered' ? 'Pending PO' : detailPurchase.status}
              />
              <StatusLabel
                tone={
                  detailPurchase.paymentStatus === 'paid'
                    ? 'emerald'
                    : detailPurchase.paymentStatus === 'partial'
                      ? 'amber'
                      : 'red'
                }
                label={`Payment: ${detailPurchase.paymentStatus}`}
              />
              <span className="text-slate-500">
                Branch: {snapshot.branches.find((b) => b.id === detailPurchase.branchId)?.name ?? '—'}
              </span>
              <span className="text-slate-500">
                Created by: {detailPurchase.createdByName || 'Staff'}
              </span>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2">Batch / Expiry</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Buy Rate</th>
                    <th className="px-3 py-2 text-right">GST</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {detailPurchase.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                        {it.productName}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-500">
                        {it.batchNumber}
                        {it.expiryDate ? ` · Exp ${it.expiryDate}` : ''}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{it.qty}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {formatINR(it.purchaseRate, false)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{it.gstRate}%</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">
                        {formatINR(it.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row justify-between gap-3 text-xs">
              <div className="text-slate-500 max-w-md">
                {detailPurchase.notes ? `Notes: ${detailPurchase.notes}` : 'No notes recorded.'}
              </div>
              <div className="text-right space-y-1 tabular-nums">
                <div>Subtotal: <span className="font-mono">{formatINR(detailPurchase.subtotal)}</span></div>
                <div>Discount: <span className="font-mono">-{formatINR(detailPurchase.discountAmount || 0)}</span></div>
                <div>
                  GST (CGST {formatINR((detailPurchase.taxAmount || 0) / 2)} + SGST{' '}
                  {formatINR((detailPurchase.taxAmount || 0) / 2)})
                </div>
                <div className="text-base font-bold pt-1 border-t border-slate-200 dark:border-slate-800">
                  Total: <span className="font-mono">{formatINR(detailPurchase.totalAmount)}</span>
                </div>
                <div className="text-slate-500">
                  Paid: <span className="font-mono">{formatINR(detailPurchase.paidAmount || 0)}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              {detailPurchase.status === 'ordered' && canManagePurchases && (
                <button
                  onClick={() => openConfirmReceipt(detailPurchase)}
                  className={btnPrimaryCls + ' text-xs'}
                >
                  <CheckCircle2 className="w-4 h-4" /> Confirm Receipt
                </button>
              )}
              {detailPurchase.status === 'received' && canManagePurchases && (
                <button
                  onClick={() => {
                    setReturnTarget(detailPurchase);
                    setReturnReason('');
                  }}
                  className={btnSecondaryCls + ' text-xs'}
                >
                  <RotateCcw className="w-4 h-4" /> Return to Supplier
                </button>
              )}
              <button onClick={() => setDetailPurchase(null)} className={btnSecondaryCls + ' text-xs'}>
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Purchase Return Modal */}
      <Modal
        open={Boolean(returnTarget)}
        title={returnTarget ? `Return Purchase — ${returnTarget.purchaseNumber}` : ''}
        subtitle={
          returnTarget
            ? `This will deduct received stock from batch inventory and adjust the payable balance for ${returnTarget.supplierName ?? 'supplier'}.`
            : ''
        }
        onClose={() => setReturnTarget(null)}
        size="sm"
      >
        <form onSubmit={submitPurchaseReturn} className="space-y-3">
          <Field label="Reason for return" required>
            <textarea
              className={inputCls + ' min-h-[84px]'}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="e.g. Damaged shipment, near-expiry stock rejected, wrong item supplied"
              required
              minLength={3}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setReturnTarget(null)} className={btnSecondaryCls}>
              Cancel
            </button>
            <button type="submit" disabled={returnBusy} className={btnPrimaryCls}>
              {returnBusy ? 'Processing…' : 'Confirm Return'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
