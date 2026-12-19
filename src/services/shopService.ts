import {
  doc,
  collection,
  writeBatch,
  runTransaction,
  serverTimestamp,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  updateDoc,
  deleteDoc,
  setDoc,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { round2, safeId, todayISO } from '../lib/format';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type Bill,
  type BillItem,
  type BillPaymentSplit,
  type Branch,
  type Customer,
  type Expense,
  type LanguageCode,
  type Product,
  type ProductUnit,
  type Purchase,
  type PurchaseItem,
  type ReturnCondition,
  type ReturnReasonCode,
  type RolePermissions,
  type Shift,
  type Shop,
  type ShopMember,
  type StaffInvite,
  type Supplier,
  type UserRole,
} from '../lib/types';

export interface ActorContext {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: RolePermissions;
}

export interface ShopCollectionsSnapshot {
  branches: Branch[];
  members: ShopMember[];
  products: Product[];
  batches: Array<{
    id: string;
    productId: string;
    branchId: string;
    batchNumber: string;
    mfgDate?: string;
    expiryDate?: string;
    purchaseRate: number;
    sellingRate?: number;
    quantity: number;
    initialQuantity?: number;
    supplierId?: string;
    status: 'active' | 'depleted' | 'expired';
    createdAt?: Timestamp;
    updatedAt?: Timestamp;
  }>;
  stockMovements: Array<{
    id: string;
    productId: string;
    batchId: string;
    branchId: string;
    type:
      | 'sale'
      | 'bill_cancel'
      | 'sale_return'
      | 'damaged_return'
      | 'purchase'
      | 'purchase_return'
      | 'adjustment';
    qtyChange: number;
    previousQty: number;
    newQty: number;
    reason?: string;
    referenceType?: string;
    referenceId?: string;
    actorUid: string;
    actorName?: string;
    createdAt?: Timestamp;
  }>;
  bills: Bill[];
  returns: Array<{
    id: string;
    returnNumber: string;
    billId: string;
    billNumber: string;
    branchId: string;
    items: Array<{
      productId: string;
      batchId: string;
      batchNumber: string;
      name: string;
      unit: ProductUnit;
      qty: number;
      unitPrice: number;
      gstRate: number;
      refundAmount: number;
      condition: ReturnCondition;
      reasonCode: ReturnReasonCode;
    }>;
    totalRefund: number;
    refundMethod: 'cash' | 'upi' | 'card' | 'credit_adjust';
    notes?: string;
    status: 'completed';
    shiftId?: string;
    processedByUid: string;
    processedByName?: string;
    createdAt?: Timestamp;
  }>;
  suppliers: Supplier[];
  purchases: Purchase[];
  customers: Customer[];
  expenses: Expense[];
  shifts: Shift[];
  alerts: Array<{
    id: string;
    type:
      | 'low_stock'
      | 'out_of_stock'
      | 'near_expiry'
      | 'expired'
      | 'customer_due'
      | 'supplier_due'
      | 'unusual_adjustment';
    severity: 'info' | 'warning' | 'critical';
    title: string;
    message: string;
    entityId?: string;
    branchId?: string;
    isRead: boolean;
    createdAt?: Timestamp;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    module: string;
    entityType?: string;
    entityId?: string;
    summary: string;
    details?: Record<string, unknown>;
    actorUid: string;
    actorName?: string;
    actorRole: UserRole;
    branchId?: string;
    createdAt?: Timestamp;
  }>;
}

function yearPrefix(code: string): string {
  return `${code}-${new Date().getFullYear()}-`;
}

function formatSeq(prefix: string, seq: number): string {
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

export async function createShopWorkspace(params: {
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  shopName: string;
  gstin?: string;
  phone?: string;
  address?: string;
  branchName?: string;
  branchCode?: string;
  isDemo: boolean;
  language: LanguageCode;
}): Promise<{ shopId: string; branchId: string }> {
  const shopId = safeId(params.isDemo ? 'demo' : 'shop');
  const branchId = safeId('br');
  const path = `shops/${shopId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'shops', shopId), {
      name: params.shopName.trim().slice(0, 160),
      ownerId: params.ownerUid,
      gstin: (params.gstin ?? '').trim().slice(0, 32),
      phone: (params.phone ?? '').trim().slice(0, 32),
      address: (params.address ?? '').trim().slice(0, 400),
      currency: 'INR',
      allowNegativeStock: false,
      lowStockDefault: 10,
      expiryWarningDays: 30,
      taxInclusive: false,
      isDemo: params.isDemo,
      receiptFooter: 'Thank you for shopping with us! Visit again.',
      notificationPrefs: {
        lowStock: true,
        outOfStock: true,
        nearExpiry: true,
        expired: true,
        customerDue: true,
        supplierDue: true,
        whatsappReady: false,
        emailReady: false,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'shops', shopId, 'branches', branchId), {
      name: (params.branchName ?? 'Main Branch').trim().slice(0, 120),
      code: (params.branchCode ?? 'MAIN').trim().toUpperCase().slice(0, 24),
      address: (params.address ?? '').trim().slice(0, 300),
      phone: (params.phone ?? '').trim().slice(0, 32),
      isActive: true,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'shops', shopId, 'members', params.ownerUid), {
      uid: params.ownerUid,
      email: params.ownerEmail.slice(0, 200),
      displayName: (params.ownerName || 'Owner').slice(0, 120),
      role: 'owner',
      branchIds: [branchId],
      permissions: DEFAULT_ROLE_PERMISSIONS.owner,
      status: 'active',
      language: params.language,
      invitedBy: params.ownerUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'userShops', params.ownerUid, 'memberships', shopId), {
      shopId,
      shopName: params.shopName.trim().slice(0, 160),
      role: 'owner',
      isDemo: params.isDemo,
      joinedAt: serverTimestamp(),
    });

    await batch.commit();

    // Update user profile's active shop
    await setDoc(
      doc(db, 'users', params.ownerUid),
      {
        uid: params.ownerUid,
        email: params.ownerEmail.slice(0, 200),
        displayName: (params.ownerName || 'Owner').slice(0, 120),
        language: params.language,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        activeShopId: shopId,
        activeBranchId: branchId,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    return { shopId, branchId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadShopSnapshot(shopId: string): Promise<ShopCollectionsSnapshot> {
  const safeLoad = async <T,>(
    sub: string,
    opts?: { orderByField?: string; dir?: 'asc' | 'desc'; max?: number }
  ): Promise<T[]> => {
    const colPath = `shops/${shopId}/${sub}`;
    try {
      const ref = collection(db, 'shops', shopId, sub);
      const q = opts?.orderByField
        ? query(ref, orderBy(opts.orderByField, opts.dir ?? 'desc'), limit(opts.max ?? 200))
        : query(ref, limit(opts?.max ?? 200));
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colPath);
    }
  };

  const [
    branches,
    members,
    products,
    batches,
    stockMovements,
    bills,
    returns,
    suppliers,
    purchases,
    customers,
    expenses,
    shifts,
    alerts,
    auditLogs,
  ] = await Promise.all([
    safeLoad<Branch>('branches', { max: 50 }),
    safeLoad<ShopMember>('members', { max: 100 }),
    safeLoad<Product>('products', { max: 300 }),
    safeLoad<ShopCollectionsSnapshot['batches'][number]>('batches', { max: 400 }),
    safeLoad<ShopCollectionsSnapshot['stockMovements'][number]>('stockMovements', {
      orderByField: 'createdAt',
      dir: 'desc',
      max: 200,
    }),
    safeLoad<Bill>('bills', { orderByField: 'createdAt', dir: 'desc', max: 200 }),
    safeLoad<ShopCollectionsSnapshot['returns'][number]>('returns', {
      orderByField: 'createdAt',
      dir: 'desc',
      max: 150,
    }),
    safeLoad<Supplier>('suppliers', { max: 150 }),
    safeLoad<Purchase>('purchases', { orderByField: 'createdAt', dir: 'desc', max: 150 }),
    safeLoad<Customer>('customers', { max: 200 }),
    safeLoad<Expense>('expenses', { orderByField: 'createdAt', dir: 'desc', max: 200 }),
    safeLoad<Shift>('shifts', { orderByField: 'openedAt', dir: 'desc', max: 100 }),
    safeLoad<ShopCollectionsSnapshot['alerts'][number]>('alerts', {
      orderByField: 'createdAt',
      dir: 'desc',
      max: 100,
    }),
    safeLoad<ShopCollectionsSnapshot['auditLogs'][number]>('auditLogs', {
      orderByField: 'createdAt',
      dir: 'desc',
      max: 200,
    }),
  ]);

  return {
    branches,
    members,
    products,
    batches,
    stockMovements,
    bills,
    returns,
    suppliers,
    purchases,
    customers,
    expenses,
    shifts,
    alerts,
    auditLogs,
  };
}

/**
 * Atomic POS Bill Creation:
 * - Increments sequential bill counter
 * - Deducts exact batch quantities (preventing negative stock unless owner enabled)
 * - Records stock movements, updates customer credit, updates active cash shift
 * - Writes immutable audit trail
 */
export async function createBillAtomic(params: {
  shopId: string;
  branchId: string;
  allowNegativeStock: boolean;
  actor: ActorContext;
  items: BillItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  payments: BillPaymentSplit[];
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  shiftId?: string;
  idempotencyKey: string;
}): Promise<{ billId: string; billNumber: string }> {
  if (!params.actor.permissions.canBill && params.actor.role !== 'owner') {
    throw new Error('Permission denied: your role cannot create POS bills.');
  }
  if (!params.items.length) {
    throw new Error('Add at least one item before completing the bill.');
  }

  const billId = safeId('bill');
  const path = `shops/${params.shopId}/bills/${billId}`;

  try {
    return await runTransaction(db, async (tx) => {
      const counterRef = doc(db, 'shops', params.shopId, 'counters', 'bill');
      const counterSnap = await tx.get(counterRef);
      const nextSeq = counterSnap.exists() ? Number(counterSnap.data().seq || 0) + 1 : 1;
      const prefix = yearPrefix('ZYN');
      const billNumber = formatSeq(prefix, nextSeq);

      // Read all referenced batches first (Firestore requires all reads before writes)
      const batchSnaps = new Map<string, { ref: ReturnType<typeof doc>; qty: number; data: Record<string, unknown> }>();
      for (const item of params.items) {
        if (!item.batchId || item.qty <= 0) {
          throw new Error(`Invalid quantity or batch for ${item.name}.`);
        }
        if (!batchSnaps.has(item.batchId)) {
          const bRef = doc(db, 'shops', params.shopId, 'batches', item.batchId);
          const bSnap = await tx.get(bRef);
          if (!bSnap.exists()) {
            throw new Error(`Batch ${item.batchNumber} for "${item.name}" was not found.`);
          }
          const data = bSnap.data();
          batchSnaps.set(item.batchId, {
            ref: bRef,
            qty: Number(data.quantity || 0),
            data,
          });
        }
      }

      // Check stock availability
      const deductedByBatch = new Map<string, number>();
      for (const item of params.items) {
        deductedByBatch.set(item.batchId, round2((deductedByBatch.get(item.batchId) ?? 0) + item.qty));
      }
      for (const [bId, totalDeduct] of deductedByBatch.entries()) {
        const entry = batchSnaps.get(bId)!;
        const newQty = round2(entry.qty - totalDeduct);
        if (!params.allowNegativeStock && newQty < 0) {
          throw new Error(
            `Insufficient stock in batch ${String(entry.data.batchNumber || bId)}. Available: ${entry.qty}, Requested: ${totalDeduct}.`
          );
        }
      }

      // Optional reads: customer & active shift
      let customerRef: ReturnType<typeof doc> | null = null;
      let customerData: Record<string, unknown> | null = null;
      if (params.customerId) {
        customerRef = doc(db, 'shops', params.shopId, 'customers', params.customerId);
        const cSnap = await tx.get(customerRef);
        if (cSnap.exists()) customerData = cSnap.data();
      }

      let shiftRef: ReturnType<typeof doc> | null = null;
      let shiftData: Record<string, unknown> | null = null;
      if (params.shiftId) {
        shiftRef = doc(db, 'shops', params.shopId, 'shifts', params.shiftId);
        const sSnap = await tx.get(shiftRef);
        if (sSnap.exists() && sSnap.data().status === 'open') {
          shiftData = sSnap.data();
        }
      }

      const creditAmount = round2(
        params.payments.filter((p) => p.method === 'credit').reduce((acc, p) => acc + p.amount, 0)
      );
      const cashAmount = round2(
        params.payments.filter((p) => p.method === 'cash').reduce((acc, p) => acc + p.amount, 0)
      );
      const paidNonCredit = round2(params.totalAmount - creditAmount);
      const paymentStatus =
        creditAmount <= 0 ? 'paid' : paidNonCredit > 0 ? 'partial' : 'credit';

      const totalCost = round2(
        params.items.reduce((acc, it) => acc + it.purchasePrice * it.qty, 0)
      );
      const grossProfit = round2(params.totalAmount - params.taxAmount - totalCost);

      // 1. Update counter
      tx.set(counterRef, { seq: nextSeq, prefix, updatedAt: serverTimestamp() });

      // 2. Deduct batches & write stock movements
      for (const [bId, totalDeduct] of deductedByBatch.entries()) {
        const entry = batchSnaps.get(bId)!;
        const newQty = round2(entry.qty - totalDeduct);
        tx.update(entry.ref, {
          quantity: newQty,
          status: newQty <= 0 ? 'depleted' : 'active',
          updatedAt: serverTimestamp(),
        });
      }

      for (const item of params.items) {
        const entry = batchSnaps.get(item.batchId)!;
        const movId = safeId('mov');
        tx.set(doc(db, 'shops', params.shopId, 'stockMovements', movId), {
          productId: item.productId,
          batchId: item.batchId,
          branchId: params.branchId,
          type: 'sale',
          qtyChange: round2(-item.qty),
          previousQty: entry.qty,
          newQty: round2(entry.qty - (deductedByBatch.get(item.batchId) ?? item.qty)),
          reason: `Sold on bill ${billNumber}`,
          referenceType: 'bill',
          referenceId: billId,
          actorUid: params.actor.uid,
          actorName: params.actor.name.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }

      // 3. Create bill
      tx.set(doc(db, 'shops', params.shopId, 'bills', billId), {
        billNumber,
        branchId: params.branchId,
        customerId: params.customerId ?? '',
        customerName: (params.customerName ?? 'Walk-in Customer').slice(0, 120),
        customerPhone: (params.customerPhone ?? '').slice(0, 32),
        cashierUid: params.actor.uid,
        cashierName: params.actor.name.slice(0, 120),
        items: params.items.map((it) => ({ ...it, returnedQty: 0 })),
        subtotal: round2(params.subtotal),
        discountAmount: round2(params.discountAmount),
        taxAmount: round2(params.taxAmount),
        totalAmount: round2(params.totalAmount),
        grossProfit,
        payments: params.payments,
        paymentStatus,
        creditDue: creditAmount,
        status: 'completed',
        reprintCount: 0,
        reprintLog: [],
        shiftId: params.shiftId ?? '',
        idempotencyKey: params.idempotencyKey.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 4. Update customer stats & credit balance
      if (customerRef && customerData) {
        tx.update(customerRef, {
          totalPurchases: round2(Number(customerData.totalPurchases || 0) + params.totalAmount),
          totalVisits: Number(customerData.totalVisits || 0) + 1,
          outstandingBalance: round2(Number(customerData.outstandingBalance || 0) + creditAmount),
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Update active register shift cash inflow
      if (shiftRef && shiftData && cashAmount > 0) {
        tx.update(shiftRef, {
          cashSales: round2(Number(shiftData.cashSales || 0) + cashAmount),
        });
      }

      // 6. Immutable audit log
      const logId = safeId('log');
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', logId), {
        action: 'BILL_CREATED',
        module: 'billing',
        entityType: 'bill',
        entityId: billId,
        summary: `Completed bill ${billNumber} for ₹${round2(params.totalAmount).toFixed(2)} (${params.items.length} items)`,
        details: {
          billNumber,
          totalAmount: round2(params.totalAmount),
          paymentStatus,
          creditDue: creditAmount,
        },
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: params.branchId,
        createdAt: serverTimestamp(),
      });

      return { billId, billNumber };
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Atomic Permission-Guarded Bill Cancellation:
 * - Strictly requires Owner/Manager or `canCancelBill` permission
 * - Terminal lock prevents cancelling already cancelled/returned bills
 * - Atomically restores sold quantities back to original inventory batches
 * - Adjusts customer credit & active cash shift if applicable
 * - Writes immutable `stockMovements` + `auditLogs`
 */
export async function cancelBillAtomic(params: {
  shopId: string;
  billId: string;
  reason: string;
  actor: ActorContext;
  activeShiftId?: string;
}): Promise<{ billNumber: string; restoredQtyTotal: number }> {
  if (!params.actor.permissions.canCancelBill && params.actor.role !== 'owner') {
    throw new Error('Permission denied: only authorized roles can cancel bills.');
  }
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Please provide a clear reason for cancelling this bill.');
  }

  const billPath = `shops/${params.shopId}/bills/${params.billId}`;
  try {
    return await runTransaction(db, async (tx) => {
      const billRef = doc(db, 'shops', params.shopId, 'bills', params.billId);
      const billSnap = await tx.get(billRef);
      if (!billSnap.exists()) {
        throw new Error('Bill not found.');
      }
      const bill = billSnap.data() as Omit<Bill, 'id'>;
      if (bill.status !== 'completed') {
        throw new Error(
          `Bill ${bill.billNumber} cannot be cancelled because its current status is "${bill.status}".`
        );
      }

      // Read all unique batch docs before writes
      const batchSnaps = new Map<string, { ref: ReturnType<typeof doc>; qty: number }>();
      for (const item of bill.items) {
        if (!batchSnaps.has(item.batchId)) {
          const bRef = doc(db, 'shops', params.shopId, 'batches', item.batchId);
          const bSnap = await tx.get(bRef);
          if (bSnap.exists()) {
            batchSnaps.set(item.batchId, {
              ref: bRef,
              qty: Number(bSnap.data().quantity || 0),
            });
          }
        }
      }

      // Read customer if linked
      let customerRef: ReturnType<typeof doc> | null = null;
      let customerData: Record<string, unknown> | null = null;
      if (bill.customerId) {
        customerRef = doc(db, 'shops', params.shopId, 'customers', bill.customerId);
        const cSnap = await tx.get(customerRef);
        if (cSnap.exists()) customerData = cSnap.data();
      }

      // Read active shift if cash refund applies
      const cashPaid = round2(
        (bill.payments ?? []).filter((p) => p.method === 'cash').reduce((acc, p) => acc + p.amount, 0)
      );
      const targetShiftId = params.activeShiftId || bill.shiftId || '';
      let shiftRef: ReturnType<typeof doc> | null = null;
      let shiftData: Record<string, unknown> | null = null;
      if (targetShiftId && cashPaid > 0) {
        shiftRef = doc(db, 'shops', params.shopId, 'shifts', targetShiftId);
        const sSnap = await tx.get(shiftRef);
        if (sSnap.exists() && sSnap.data().status === 'open') {
          shiftData = sSnap.data();
        }
      }

      // Aggregate restoration per batch
      const restoreByBatch = new Map<string, number>();
      let restoredQtyTotal = 0;
      for (const item of bill.items) {
        restoreByBatch.set(item.batchId, round2((restoreByBatch.get(item.batchId) ?? 0) + item.qty));
        restoredQtyTotal = round2(restoredQtyTotal + item.qty);
      }

      // 1. Restore batches
      for (const [bId, addQty] of restoreByBatch.entries()) {
        const entry = batchSnaps.get(bId);
        if (!entry) continue;
        const newQty = round2(entry.qty + addQty);
        tx.update(entry.ref, {
          quantity: newQty,
          status: newQty > 0 ? 'active' : 'depleted',
          updatedAt: serverTimestamp(),
        });
      }

      // 2. Write stock movement records
      for (const item of bill.items) {
        const entry = batchSnaps.get(item.batchId);
        if (!entry) continue;
        const movId = safeId('mov');
        tx.set(doc(db, 'shops', params.shopId, 'stockMovements', movId), {
          productId: item.productId,
          batchId: item.batchId,
          branchId: bill.branchId,
          type: 'bill_cancel',
          qtyChange: round2(item.qty),
          previousQty: entry.qty,
          newQty: round2(entry.qty + (restoreByBatch.get(item.batchId) ?? item.qty)),
          reason: `Bill ${bill.billNumber} cancelled: ${cleanReason}`.slice(0, 300),
          referenceType: 'bill_cancel',
          referenceId: params.billId,
          actorUid: params.actor.uid,
          actorName: params.actor.name.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }

      // 3. Mark bill cancelled (terminal state)
      tx.update(billRef, {
        status: 'cancelled',
        cancelReason: cleanReason.slice(0, 400),
        cancelledByUid: params.actor.uid,
        cancelledByName: params.actor.name.slice(0, 120),
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 4. Reverse customer balance/purchases
      if (customerRef && customerData) {
        tx.update(customerRef, {
          totalPurchases: Math.max(0, round2(Number(customerData.totalPurchases || 0) - bill.totalAmount)),
          outstandingBalance: Math.max(
            0,
            round2(Number(customerData.outstandingBalance || 0) - Number(bill.creditDue || 0))
          ),
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Record cash refund on active shift
      if (shiftRef && shiftData && cashPaid > 0) {
        tx.update(shiftRef, {
          cashRefunds: round2(Number(shiftData.cashRefunds || 0) + cashPaid),
        });
      }

      // 6. Immutable audit log
      const logId = safeId('log');
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', logId), {
        action: 'BILL_CANCELLED',
        module: 'billing',
        entityType: 'bill',
        entityId: params.billId,
        summary: `Cancelled bill ${bill.billNumber} (₹${bill.totalAmount.toFixed(2)}). Restored ${restoredQtyTotal} units across ${restoreByBatch.size} batch(es). Reason: ${cleanReason}`.slice(
          0,
          400
        ),
        details: {
          billNumber: bill.billNumber,
          restoredQtyTotal,
          batchCount: restoreByBatch.size,
          reason: cleanReason,
          cashRefunded: cashPaid,
        },
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: bill.branchId,
        createdAt: serverTimestamp(),
      });

      return { billNumber: bill.billNumber, restoredQtyTotal };
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, billPath);
  }
}

/**
 * Atomic Sales Return & Refund Processing:
 * - Segregates restockable items (restored to batch) vs damaged items (logged without restocking)
 * - Validates return quantity <= sold - alreadyReturned
 * - Updates bill status (`partially_returned` or `returned`)
 * - Updates customer credit / active cash shift
 * - Writes immutable `returns`, `stockMovements`, and `auditLogs`
 */
export async function processSalesReturnAtomic(params: {
  shopId: string;
  billId: string;
  items: Array<{
    itemIndex: number;
    qty: number;
    condition: ReturnCondition;
    reasonCode: ReturnReasonCode;
  }>;
  refundMethod: 'cash' | 'upi' | 'card' | 'credit_adjust';
  notes?: string;
  actor: ActorContext;
  activeShiftId?: string;
}): Promise<{ returnId: string; returnNumber: string; totalRefund: number; restockedQty: number; damagedQty: number }> {
  if (!params.actor.permissions.canProcessReturn && params.actor.role !== 'owner') {
    throw new Error('Permission denied: your role cannot process sales returns.');
  }
  const activeLines = params.items.filter((l) => l.qty > 0);
  if (!activeLines.length) {
    throw new Error('Select at least one item and quantity to return.');
  }

  const returnId = safeId('ret');
  const path = `shops/${params.shopId}/returns/${returnId}`;

  try {
    return await runTransaction(db, async (tx) => {
      const counterRef = doc(db, 'shops', params.shopId, 'counters', 'return');
      const counterSnap = await tx.get(counterRef);
      const nextSeq = counterSnap.exists() ? Number(counterSnap.data().seq || 0) + 1 : 1;
      const prefix = yearPrefix('RET');
      const returnNumber = formatSeq(prefix, nextSeq);

      const billRef = doc(db, 'shops', params.shopId, 'bills', params.billId);
      const billSnap = await tx.get(billRef);
      if (!billSnap.exists()) throw new Error('Original bill not found.');
      const bill = billSnap.data() as Omit<Bill, 'id'>;
      if (bill.status === 'cancelled') {
        throw new Error('Cannot process a return on a cancelled bill.');
      }
      if (bill.status === 'returned') {
        throw new Error('All items on this bill have already been returned.');
      }

      // Validate quantities & prepare return payload
      const updatedBillItems: BillItem[] = bill.items.map((it) => ({ ...it }));
      const returnItems = [];
      let totalRefund = 0;
      let restockedQty = 0;
      let damagedQty = 0;
      const batchSnaps = new Map<string, { ref: ReturnType<typeof doc>; qty: number }>();

      for (const reqLine of activeLines) {
        const orig = updatedBillItems[reqLine.itemIndex];
        if (!orig) throw new Error('Invalid bill line item selected.');
        const remaining = round2(orig.qty - Number(orig.returnedQty || 0));
        if (reqLine.qty > remaining + 0.0001) {
          throw new Error(
            `Cannot return ${reqLine.qty} of "${orig.name}". Only ${remaining} remaining.`
          );
        }
        const unitEffective = round2(orig.lineTotal / orig.qty);
        const refundAmount = round2(unitEffective * reqLine.qty);
        totalRefund = round2(totalRefund + refundAmount);
        orig.returnedQty = round2(Number(orig.returnedQty || 0) + reqLine.qty);

        if (reqLine.condition === 'restockable') {
          restockedQty = round2(restockedQty + reqLine.qty);
        } else {
          damagedQty = round2(damagedQty + reqLine.qty);
        }

        returnItems.push({
          productId: orig.productId,
          batchId: orig.batchId,
          batchNumber: orig.batchNumber,
          name: orig.name,
          unit: orig.unit,
          qty: round2(reqLine.qty),
          unitPrice: orig.unitPrice,
          gstRate: orig.gstRate,
          refundAmount,
          condition: reqLine.condition,
          reasonCode: reqLine.reasonCode,
        });

        if (!batchSnaps.has(orig.batchId)) {
          const bRef = doc(db, 'shops', params.shopId, 'batches', orig.batchId);
          const bSnap = await tx.get(bRef);
          if (bSnap.exists()) {
            batchSnaps.set(orig.batchId, {
              ref: bRef,
              qty: Number(bSnap.data().quantity || 0),
            });
          }
        }
      }

      // Optional reads: customer & active shift
      let customerRef: ReturnType<typeof doc> | null = null;
      let customerData: Record<string, unknown> | null = null;
      if (bill.customerId) {
        customerRef = doc(db, 'shops', params.shopId, 'customers', bill.customerId);
        const cSnap = await tx.get(customerRef);
        if (cSnap.exists()) customerData = cSnap.data();
      }

      const targetShiftId = params.activeShiftId || bill.shiftId || '';
      let shiftRef: ReturnType<typeof doc> | null = null;
      let shiftData: Record<string, unknown> | null = null;
      if (targetShiftId && params.refundMethod === 'cash') {
        shiftRef = doc(db, 'shops', params.shopId, 'shifts', targetShiftId);
        const sSnap = await tx.get(shiftRef);
        if (sSnap.exists() && sSnap.data().status === 'open') {
          shiftData = sSnap.data();
        }
      }

      // Restock ONLY restockable items
      const restoreByBatch = new Map<string, number>();
      for (const rItem of returnItems) {
        if (rItem.condition === 'restockable') {
          restoreByBatch.set(rItem.batchId, round2((restoreByBatch.get(rItem.batchId) ?? 0) + rItem.qty));
        }
      }

      // 1. Update counter
      tx.set(counterRef, { seq: nextSeq, prefix, updatedAt: serverTimestamp() });

      // 2. Restore restockable batch stock
      for (const [bId, addQty] of restoreByBatch.entries()) {
        const entry = batchSnaps.get(bId);
        if (!entry) continue;
        const newQty = round2(entry.qty + addQty);
        tx.update(entry.ref, {
          quantity: newQty,
          status: newQty > 0 ? 'active' : 'depleted',
          updatedAt: serverTimestamp(),
        });
      }

      // 3. Log stock movements (separate restockable vs damaged)
      for (const rItem of returnItems) {
        const entry = batchSnaps.get(rItem.batchId);
        if (!entry) continue;
        const movId = safeId('mov');
        const isRestock = rItem.condition === 'restockable';
        tx.set(doc(db, 'shops', params.shopId, 'stockMovements', movId), {
          productId: rItem.productId,
          batchId: rItem.batchId,
          branchId: bill.branchId,
          type: isRestock ? 'sale_return' : 'damaged_return',
          qtyChange: isRestock ? round2(rItem.qty) : 0,
          previousQty: entry.qty,
          newQty: isRestock ? round2(entry.qty + (restoreByBatch.get(rItem.batchId) ?? rItem.qty)) : entry.qty,
          reason: `${returnNumber} (${rItem.condition} · ${rItem.reasonCode}) on ${bill.billNumber}`.slice(0, 300),
          referenceType: 'sale_return',
          referenceId: returnId,
          actorUid: params.actor.uid,
          actorName: params.actor.name.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }

      // 4. Create immutable sales return record
      tx.set(doc(db, 'shops', params.shopId, 'returns', returnId), {
        returnNumber,
        billId: params.billId,
        billNumber: bill.billNumber,
        branchId: bill.branchId,
        items: returnItems,
        totalRefund,
        refundMethod: params.refundMethod,
        notes: (params.notes ?? '').trim().slice(0, 400),
        status: 'completed',
        shiftId: targetShiftId,
        processedByUid: params.actor.uid,
        processedByName: params.actor.name.slice(0, 120),
        createdAt: serverTimestamp(),
      });

      // 5. Update bill status & item returned quantities
      const allReturned = updatedBillItems.every((it) => Number(it.returnedQty || 0) >= it.qty - 0.0001);
      tx.update(billRef, {
        items: updatedBillItems,
        status: allReturned ? 'returned' : 'partially_returned',
        updatedAt: serverTimestamp(),
      });

      // 6. Adjust customer balance if credit_adjust
      if (customerRef && customerData && params.refundMethod === 'credit_adjust') {
        tx.update(customerRef, {
          outstandingBalance: Math.max(0, round2(Number(customerData.outstandingBalance || 0) - totalRefund)),
          totalPurchases: Math.max(0, round2(Number(customerData.totalPurchases || 0) - totalRefund)),
          updatedAt: serverTimestamp(),
        });
      }

      // 7. Record cash refund on active shift
      if (shiftRef && shiftData && params.refundMethod === 'cash') {
        tx.update(shiftRef, {
          cashRefunds: round2(Number(shiftData.cashRefunds || 0) + totalRefund),
        });
      }

      // 8. Immutable audit log
      const logId = safeId('log');
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', logId), {
        action: 'SALES_RETURN_PROCESSED',
        module: 'returns',
        entityType: 'return',
        entityId: returnId,
        summary: `Return ${returnNumber} on ${bill.billNumber}: refunded ₹${totalRefund.toFixed(2)} via ${params.refundMethod} (${restockedQty} restocked, ${damagedQty} damaged)`.slice(
          0,
          400
        ),
        details: {
          returnNumber,
          billNumber: bill.billNumber,
          totalRefund,
          refundMethod: params.refundMethod,
          restockedQty,
          damagedQty,
        },
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: bill.branchId,
        createdAt: serverTimestamp(),
      });

      return { returnId, returnNumber, totalRefund, restockedQty, damagedQty };
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function logBillReprintAtomic(params: {
  shopId: string;
  billId: string;
  billNumber: string;
  branchId: string;
  reason: string;
  actor: ActorContext;
}): Promise<void> {
  const billRef = doc(db, 'shops', params.shopId, 'bills', params.billId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(billRef);
      if (!snap.exists()) return;
      const data = snap.data();
      const prevCount = Number(data.reprintCount || 0);
      const prevLog = Array.isArray(data.reprintLog) ? data.reprintLog : [];
      const entry = {
        reprintedAt: new Date().toISOString(),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        reason: params.reason.trim().slice(0, 120) || 'Customer duplicate copy',
      };
      tx.update(billRef, {
        reprintCount: prevCount + 1,
        reprintLog: [...prevLog.slice(-48), entry],
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: 'RECEIPT_REPRINTED',
        module: 'billing',
        entityType: 'bill',
        entityId: params.billId,
        summary: `Duplicate receipt #${prevCount + 1} printed for ${params.billNumber} (${entry.reason})`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: params.branchId,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${params.shopId}/bills/${params.billId}`);
  }
}

export async function adjustBatchStockAtomic(params: {
  shopId: string;
  branchId: string;
  batchId: string;
  productId: string;
  productName: string;
  qtyChange: number;
  reason: string;
  actor: ActorContext;
}): Promise<void> {
  if (!params.actor.permissions.canManageInventory && params.actor.role !== 'owner') {
    throw new Error('Permission denied: cannot adjust inventory.');
  }
  const path = `shops/${params.shopId}/batches/${params.batchId}`;
  try {
    await runTransaction(db, async (tx) => {
      const bRef = doc(db, 'shops', params.shopId, 'batches', params.batchId);
      const bSnap = await tx.get(bRef);
      if (!bSnap.exists()) throw new Error('Batch not found.');
      const prevQty = Number(bSnap.data().quantity || 0);
      const newQty = round2(prevQty + params.qtyChange);
      if (newQty < 0) throw new Error('Adjustment would make batch quantity negative.');

      tx.update(bRef, {
        quantity: newQty,
        status: newQty <= 0 ? 'depleted' : 'active',
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'shops', params.shopId, 'stockMovements', safeId('mov')), {
        productId: params.productId,
        batchId: params.batchId,
        branchId: params.branchId,
        type: 'adjustment',
        qtyChange: round2(params.qtyChange),
        previousQty: prevQty,
        newQty,
        reason: params.reason.trim().slice(0, 300),
        referenceType: 'manual_adjustment',
        referenceId: params.batchId,
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: 'STOCK_ADJUSTED',
        module: 'inventory',
        entityType: 'batch',
        entityId: params.batchId,
        summary: `Adjusted ${params.productName} by ${params.qtyChange > 0 ? '+' : ''}${params.qtyChange} (${prevQty} → ${newQty}). Reason: ${params.reason}`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: params.branchId,
        createdAt: serverTimestamp(),
      });

      // Flag unusual stock adjustments automatically
      if (Math.abs(params.qtyChange) >= 25) {
        tx.set(doc(db, 'shops', params.shopId, 'alerts', safeId('alt')), {
          type: 'unusual_adjustment',
          severity: 'warning',
          title: 'Large Stock Adjustment',
          message: `${params.actor.name} adjusted ${params.productName} by ${params.qtyChange} units. Reason: ${params.reason}`.slice(0, 400),
          entityId: params.batchId,
          branchId: params.branchId,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface PurchaseLineDraft extends PurchaseItem {
  targetBatchId?: string;
}

export async function loadSupplierPayments(
  shopId: string,
  supplierId?: string
): Promise<Array<{
  id: string;
  partyId: string;
  referenceId?: string;
  amount: number;
  method: 'cash' | 'upi' | 'bank' | 'card';
  reference?: string;
  notes?: string;
  actorUid: string;
  actorName?: string;
  createdAt?: Timestamp;
}>> {
  const path = `shops/${shopId}/supplierPayments`;
  try {
    const q = query(
      collection(db, 'shops', shopId, 'supplierPayments'),
      orderBy('createdAt', 'desc'),
      limit(150)
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        }) as {
          id: string;
          partyId: string;
          referenceId?: string;
          amount: number;
          method: 'cash' | 'upi' | 'bank' | 'card';
          reference?: string;
          notes?: string;
          actorUid: string;
          actorName?: string;
          createdAt?: Timestamp;
        }
    );
    return supplierId ? rows.filter((r) => r.partyId === supplierId) : rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPurchaseAtomic(params: {
  shopId: string;
  branchId: string;
  supplierId: string;
  supplierName: string;
  invoiceNumber?: string;
  purchaseDate: string;
  items: PurchaseLineDraft[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  paymentMethod?: 'cash' | 'upi' | 'bank' | 'card';
  paymentRef?: string;
  receiveImmediately: boolean;
  notes?: string;
  actor: ActorContext;
}): Promise<{ purchaseId: string; purchaseNumber: string; batchesUpdated: number }> {
  if (!params.actor.permissions.canManagePurchases && params.actor.role !== 'owner') {
    throw new Error('Permission denied: your role cannot record purchases.');
  }
  if (!params.items.length) {
    throw new Error('Add at least one product line before saving.');
  }
  for (const it of params.items) {
    if (!Number.isFinite(it.qty) || it.qty <= 0) {
      throw new Error(`Invalid quantity for "${it.productName}".`);
    }
    if (!Number.isFinite(it.purchaseRate) || it.purchaseRate < 0) {
      throw new Error(`Invalid purchase rate for "${it.productName}".`);
    }
    if (!Number.isFinite(it.gstRate) || it.gstRate < 0 || it.gstRate > 100) {
      throw new Error(`Invalid GST rate for "${it.productName}".`);
    }
  }

  const purchaseId = safeId('pur');
  const path = `shops/${params.shopId}/purchases/${purchaseId}`;
  try {
    return await runTransaction(db, async (tx) => {
      // ALL reads first (Firestore transaction requirement)
      const counterRef = doc(db, 'shops', params.shopId, 'counters', 'purchase');
      const counterSnap = await tx.get(counterRef);

      const supRef = doc(db, 'shops', params.shopId, 'suppliers', params.supplierId);
      const supSnap = await tx.get(supRef);

      const targetBatchSnaps = new Map<
        string,
        { ref: ReturnType<typeof doc>; qty: number; data: Record<string, unknown> }
      >();
      if (params.receiveImmediately) {
        for (const item of params.items) {
          if (item.targetBatchId && !targetBatchSnaps.has(item.targetBatchId)) {
            const bRef = doc(db, 'shops', params.shopId, 'batches', item.targetBatchId);
            const bSnap = await tx.get(bRef);
            if (bSnap.exists()) {
              targetBatchSnaps.set(item.targetBatchId, {
                ref: bRef,
                qty: Number(bSnap.data().quantity || 0),
                data: bSnap.data(),
              });
            }
          }
        }
      }

      const nextSeq = counterSnap.exists() ? Number(counterSnap.data().seq || 0) + 1 : 1;
      const prefix = yearPrefix('PO');
      const purchaseNumber = formatSeq(prefix, nextSeq);

      const currentDue = supSnap.exists() ? Number(supSnap.data().outstandingBalance || 0) : 0;
      const safePaid = Math.min(Math.max(0, round2(params.paidAmount)), round2(params.totalAmount));
      const unpaidDelta = Math.max(0, round2(params.totalAmount - safePaid));
      const paymentStatus =
        safePaid >= params.totalAmount - 0.01
          ? 'paid'
          : safePaid > 0
            ? 'partial'
            : 'unpaid';

      // Writes start
      tx.set(counterRef, { seq: nextSeq, prefix, updatedAt: serverTimestamp() });

      const enrichedItems: PurchaseItem[] = [];
      let batchesUpdated = 0;

      for (const item of params.items) {
        const cleanBatchNo =
          item.batchNumber.trim() || `B-${todayISO().replace(/-/g, '')}-${batchesUpdated + 1}`;
        let batchId = item.batchId ?? '';

        if (params.receiveImmediately) {
          const existingTarget = item.targetBatchId
            ? targetBatchSnaps.get(item.targetBatchId)
            : undefined;

          if (existingTarget) {
            batchId = item.targetBatchId!;
            const prevQty = existingTarget.qty;
            const newQty = round2(prevQty + item.qty);
            existingTarget.qty = newQty;
            tx.update(existingTarget.ref, {
              quantity: newQty,
              purchaseRate: round2(item.purchaseRate),
              sellingRate: round2(item.sellingRate),
              mfgDate: item.mfgDate || String(existingTarget.data.mfgDate ?? ''),
              expiryDate: item.expiryDate || String(existingTarget.data.expiryDate ?? ''),
              status: newQty > 0 ? 'active' : 'depleted',
              updatedAt: serverTimestamp(),
            });
            tx.set(doc(db, 'shops', params.shopId, 'stockMovements', safeId('mov')), {
              productId: item.productId,
              batchId,
              branchId: params.branchId,
              type: 'purchase',
              qtyChange: round2(item.qty),
              previousQty: prevQty,
              newQty,
              reason: `Restocked via ${purchaseNumber} (${params.supplierName})`.slice(0, 300),
              referenceType: 'purchase',
              referenceId: purchaseId,
              actorUid: params.actor.uid,
              actorName: params.actor.name.slice(0, 120),
              createdAt: serverTimestamp(),
            });
          } else {
            batchId = safeId('bat');
            tx.set(doc(db, 'shops', params.shopId, 'batches', batchId), {
              productId: item.productId,
              branchId: params.branchId,
              batchNumber: cleanBatchNo,
              mfgDate: item.mfgDate ?? '',
              expiryDate: item.expiryDate ?? '',
              purchaseRate: round2(item.purchaseRate),
              sellingRate: round2(item.sellingRate),
              quantity: round2(item.qty),
              initialQuantity: round2(item.qty),
              supplierId: params.supplierId,
              status: 'active',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            tx.set(doc(db, 'shops', params.shopId, 'stockMovements', safeId('mov')), {
              productId: item.productId,
              batchId,
              branchId: params.branchId,
              type: 'purchase',
              qtyChange: round2(item.qty),
              previousQty: 0,
              newQty: round2(item.qty),
              reason: `Received via ${purchaseNumber} (${params.supplierName})`.slice(0, 300),
              referenceType: 'purchase',
              referenceId: purchaseId,
              actorUid: params.actor.uid,
              actorName: params.actor.name.slice(0, 120),
              createdAt: serverTimestamp(),
            });
          }
          batchesUpdated++;
        }

        enrichedItems.push({
          productId: item.productId,
          productName: item.productName,
          batchNumber: cleanBatchNo,
          mfgDate: item.mfgDate ?? '',
          expiryDate: item.expiryDate ?? '',
          qty: round2(item.qty),
          returnedQty: 0,
          purchaseRate: round2(item.purchaseRate),
          sellingRate: round2(item.sellingRate),
          gstRate: round2(item.gstRate),
          discountAmount: round2(item.discountAmount ?? 0),
          lineTotal: round2(item.lineTotal),
          batchId,
        });
      }

      tx.set(doc(db, 'shops', params.shopId, 'purchases', purchaseId), {
        purchaseNumber,
        invoiceNumber: (params.invoiceNumber ?? '').trim().slice(0, 64),
        supplierId: params.supplierId,
        supplierName: params.supplierName.slice(0, 160),
        branchId: params.branchId,
        items: enrichedItems,
        subtotal: round2(params.subtotal),
        discountAmount: round2(params.discountAmount),
        taxAmount: round2(params.taxAmount),
        totalAmount: round2(params.totalAmount),
        paidAmount: safePaid,
        paymentStatus,
        status: params.receiveImmediately ? 'received' : 'ordered',
        purchaseDate: params.purchaseDate,
        notes: (params.notes ?? '').trim().slice(0, 400),
        createdByUid: params.actor.uid,
        createdByName: params.actor.name.slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (safePaid > 0) {
        tx.set(doc(db, 'shops', params.shopId, 'supplierPayments', safeId('pay')), {
          partyId: params.supplierId,
          referenceId: purchaseId,
          amount: safePaid,
          method: params.paymentMethod ?? 'bank',
          reference: (params.paymentRef ?? params.invoiceNumber ?? '').trim().slice(0, 120),
          notes: `${params.receiveImmediately ? 'Payment on receipt' : 'Advance on PO'} for ${purchaseNumber}`.slice(0, 300),
          actorUid: params.actor.uid,
          actorName: params.actor.name.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }

      if (supSnap.exists() && params.receiveImmediately && unpaidDelta > 0) {
        tx.update(supRef, {
          outstandingBalance: round2(currentDue + unpaidDelta),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: params.receiveImmediately ? 'PURCHASE_RECEIVED' : 'PURCHASE_ORDERED',
        module: 'purchases',
        entityType: 'purchase',
        entityId: purchaseId,
        summary: `${params.receiveImmediately ? `Received ${purchaseNumber} (${batchesUpdated} batch update(s))` : `Created PO ${purchaseNumber}`} from ${params.supplierName} for ₹${params.totalAmount.toFixed(2)} (GST ₹${params.taxAmount.toFixed(2)})`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: params.branchId,
        createdAt: serverTimestamp(),
      });

      return { purchaseId, purchaseNumber, batchesUpdated };
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function processPurchaseReturnAtomic(params: {
  shopId: string;
  purchaseId: string;
  actor: ActorContext;
  reason: string;
}): Promise<void> {
  if (!params.actor.permissions.canManagePurchases && params.actor.role !== 'owner') {
    throw new Error('Permission denied: your role cannot process purchase returns.');
  }
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Please enter a return reason.');
  }
  const path = `shops/${params.shopId}/purchases/${params.purchaseId}`;
  try {
    await runTransaction(db, async (tx) => {
      const pRef = doc(db, 'shops', params.shopId, 'purchases', params.purchaseId);
      const pSnap = await tx.get(pRef);
      if (!pSnap.exists()) throw new Error('Purchase not found.');
      const purchase = pSnap.data() as Omit<Purchase, 'id'>;
      if (purchase.status !== 'received') {
        throw new Error('Only received purchases can be returned.');
      }

      const batchSnaps = new Map<string, { ref: ReturnType<typeof doc>; qty: number }>();
      for (const item of purchase.items) {
        if (item.batchId && !batchSnaps.has(item.batchId)) {
          const bRef = doc(db, 'shops', params.shopId, 'batches', item.batchId);
          const bSnap = await tx.get(bRef);
          if (bSnap.exists()) {
            batchSnaps.set(item.batchId, { ref: bRef, qty: Number(bSnap.data().quantity || 0) });
          }
        }
      }

      const supRef = doc(db, 'shops', params.shopId, 'suppliers', purchase.supplierId);
      const supSnap = await tx.get(supRef);

      for (const item of purchase.items) {
        if (!item.batchId) continue;
        const entry = batchSnaps.get(item.batchId);
        if (!entry) continue;
        const prevQty = entry.qty;
        const deduct = Math.min(prevQty, item.qty);
        const newQty = round2(prevQty - deduct);
        entry.qty = newQty;
        tx.update(entry.ref, {
          quantity: newQty,
          status: newQty <= 0 ? 'depleted' : 'active',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'shops', params.shopId, 'stockMovements', safeId('mov')), {
          productId: item.productId,
          batchId: item.batchId,
          branchId: purchase.branchId,
          type: 'purchase_return',
          qtyChange: round2(-deduct),
          previousQty: prevQty,
          newQty,
          reason: `Purchase return on ${purchase.purchaseNumber}: ${cleanReason}`.slice(0, 300),
          referenceType: 'purchase_return',
          referenceId: params.purchaseId,
          actorUid: params.actor.uid,
          actorName: params.actor.name.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }

      tx.update(pRef, {
        status: 'returned',
        notes: `${purchase.notes ? purchase.notes + ' | ' : ''}Returned: ${cleanReason}`.slice(0, 400),
        updatedAt: serverTimestamp(),
      });

      if (supSnap.exists()) {
        const balance = Number(supSnap.data().outstandingBalance || 0);
        const unpaid = Math.max(0, round2(purchase.totalAmount - purchase.paidAmount));
        tx.update(supRef, {
          outstandingBalance: Math.max(0, round2(balance - unpaid)),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: 'PURCHASE_RETURNED',
        module: 'purchases',
        entityType: 'purchase',
        entityId: params.purchaseId,
        summary: `Returned purchase ${purchase.purchaseNumber} to ${purchase.supplierName ?? 'supplier'}. Reason: ${cleanReason}`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: purchase.branchId,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function receivePurchaseOrderAtomic(params: {
  shopId: string;
  purchaseId: string;
  receivedLines?: Array<{
    batchNumber: string;
    mfgDate?: string;
    expiryDate?: string;
    qty: number;
    purchaseRate: number;
    sellingRate: number;
    targetBatchId?: string;
  }>;
  paidNowAmount?: number;
  paymentMethod?: 'cash' | 'upi' | 'bank' | 'card';
  paymentRef?: string;
  notes?: string;
  actor: ActorContext;
}): Promise<{ purchaseNumber: string; batchesCreated: number; batchesUpdated: number; totalUnits: number }> {
  if (!params.actor.permissions.canManagePurchases && params.actor.role !== 'owner') {
    throw new Error('Permission denied: your role cannot confirm purchase receipts.');
  }
  const path = `shops/${params.shopId}/purchases/${params.purchaseId}`;
  try {
    return await runTransaction(db, async (tx) => {
      // ALL reads first
      const pRef = doc(db, 'shops', params.shopId, 'purchases', params.purchaseId);
      const pSnap = await tx.get(pRef);
      if (!pSnap.exists()) throw new Error('Purchase order not found.');
      const purchase = pSnap.data() as Omit<Purchase, 'id'>;
      if (purchase.status !== 'ordered') {
        throw new Error(`Purchase ${purchase.purchaseNumber} is already "${purchase.status}".`);
      }

      const supRef = doc(db, 'shops', params.shopId, 'suppliers', purchase.supplierId);
      const supSnap = await tx.get(supRef);
      const currentDue = supSnap.exists() ? Number(supSnap.data().outstandingBalance || 0) : 0;

      const targetBatchSnaps = new Map<
        string,
        { ref: ReturnType<typeof doc>; qty: number; data: Record<string, unknown> }
      >();
      if (params.receivedLines) {
        for (const rl of params.receivedLines) {
          if (rl.targetBatchId && !targetBatchSnaps.has(rl.targetBatchId)) {
            const bRef = doc(db, 'shops', params.shopId, 'batches', rl.targetBatchId);
            const bSnap = await tx.get(bRef);
            if (bSnap.exists()) {
              targetBatchSnaps.set(rl.targetBatchId, {
                ref: bRef,
                qty: Number(bSnap.data().quantity || 0),
                data: bSnap.data(),
              });
            }
          }
        }
      }

      // Compute confirmed lines & totals
      const updatedItems: PurchaseItem[] = [];
      let batchesCreated = 0;
      let batchesUpdated = 0;
      let totalUnits = 0;
      let nextSubtotal = 0;
      let nextTax = 0;

      for (let i = 0; i < purchase.items.length; i++) {
        const orig = purchase.items[i];
        const override = params.receivedLines?.[i];
        const qty = round2(override ? override.qty : orig.qty);
        if (qty < 0 || !Number.isFinite(qty)) {
          throw new Error(`Invalid received quantity for "${orig.productName}".`);
        }
        const purchaseRate = round2(override ? override.purchaseRate : orig.purchaseRate);
        const sellingRate = round2(override ? override.sellingRate : orig.sellingRate);
        const batchNumber = (override ? override.batchNumber : orig.batchNumber).trim() || `B-${todayISO().replace(/-/g, '')}-${i + 1}`;
        const mfgDate = override ? override.mfgDate ?? '' : orig.mfgDate ?? '';
        const expiryDate = override ? override.expiryDate ?? '' : orig.expiryDate ?? '';
        const lineBase = round2(purchaseRate * qty);
        const lineTax = round2(lineBase * (Number(orig.gstRate || 0) / 100));
        nextSubtotal = round2(nextSubtotal + lineBase);
        nextTax = round2(nextTax + lineTax);
        totalUnits = round2(totalUnits + qty);

        let batchId = '';
        if (qty > 0) {
          const existingTarget = override?.targetBatchId
            ? targetBatchSnaps.get(override.targetBatchId)
            : undefined;
          if (existingTarget) {
            batchId = override!.targetBatchId!;
            const prevQty = existingTarget.qty;
            const newQty = round2(prevQty + qty);
            existingTarget.qty = newQty;
            tx.update(existingTarget.ref, {
              quantity: newQty,
              purchaseRate,
              sellingRate,
              mfgDate: mfgDate || String(existingTarget.data.mfgDate ?? ''),
              expiryDate: expiryDate || String(existingTarget.data.expiryDate ?? ''),
              status: newQty > 0 ? 'active' : 'depleted',
              updatedAt: serverTimestamp(),
            });
            tx.set(doc(db, 'shops', params.shopId, 'stockMovements', safeId('mov')), {
              productId: orig.productId,
              batchId,
              branchId: purchase.branchId,
              type: 'purchase',
              qtyChange: qty,
              previousQty: prevQty,
              newQty,
              reason: `Confirmed PO ${purchase.purchaseNumber} — restocked existing batch (${purchase.supplierName ?? 'Supplier'})`.slice(0, 300),
              referenceType: 'purchase',
              referenceId: params.purchaseId,
              actorUid: params.actor.uid,
              actorName: params.actor.name.slice(0, 120),
              createdAt: serverTimestamp(),
            });
            batchesUpdated++;
          } else {
            batchId = safeId('bat');
            tx.set(doc(db, 'shops', params.shopId, 'batches', batchId), {
              productId: orig.productId,
              branchId: purchase.branchId,
              batchNumber,
              mfgDate,
              expiryDate,
              purchaseRate,
              sellingRate,
              quantity: qty,
              initialQuantity: qty,
              supplierId: purchase.supplierId,
              status: 'active',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            tx.set(doc(db, 'shops', params.shopId, 'stockMovements', safeId('mov')), {
              productId: orig.productId,
              batchId,
              branchId: purchase.branchId,
              type: 'purchase',
              qtyChange: qty,
              previousQty: 0,
              newQty: qty,
              reason: `Confirmed PO ${purchase.purchaseNumber} (${purchase.supplierName ?? 'Supplier'})`.slice(0, 300),
              referenceType: 'purchase',
              referenceId: params.purchaseId,
              actorUid: params.actor.uid,
              actorName: params.actor.name.slice(0, 120),
              createdAt: serverTimestamp(),
            });
            batchesCreated++;
          }
        }

        updatedItems.push({
          ...orig,
          batchNumber,
          mfgDate,
          expiryDate,
          qty,
          purchaseRate,
          sellingRate,
          lineTotal: round2(lineBase + lineTax),
          batchId,
        });
      }

      if (totalUnits <= 0) {
        throw new Error('At least one item must have received quantity greater than zero.');
      }

      const discountAmount = round2(Number(purchase.discountAmount || 0));
      const nextTotal = params.receivedLines
        ? Math.max(0, round2(nextSubtotal - discountAmount + nextTax))
        : round2(purchase.totalAmount);

      const extraPaid = Math.max(0, round2(params.paidNowAmount ?? 0));
      const newPaid = Math.min(nextTotal, round2(Number(purchase.paidAmount || 0) + extraPaid));
      const actualExtraPaid = round2(newPaid - Number(purchase.paidAmount || 0));
      const unpaidDelta = Math.max(0, round2(nextTotal - newPaid));
      const paymentStatus =
        newPaid >= nextTotal - 0.01 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';

      tx.update(pRef, {
        status: 'received',
        paymentStatus,
        paidAmount: newPaid,
        items: updatedItems,
        ...(params.receivedLines
          ? {
              subtotal: nextSubtotal,
              taxAmount: nextTax,
              totalAmount: nextTotal,
            }
          : {}),
        ...(params.notes !== undefined ? { notes: params.notes.trim().slice(0, 400) } : {}),
        updatedAt: serverTimestamp(),
      });

      if (actualExtraPaid > 0) {
        tx.set(doc(db, 'shops', params.shopId, 'supplierPayments', safeId('pay')), {
          partyId: purchase.supplierId,
          referenceId: params.purchaseId,
          amount: actualExtraPaid,
          method: params.paymentMethod ?? 'bank',
          reference: (params.paymentRef ?? purchase.invoiceNumber ?? '').trim().slice(0, 120),
          notes: `Payment on delivery for PO ${purchase.purchaseNumber}`.slice(0, 300),
          actorUid: params.actor.uid,
          actorName: params.actor.name.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }

      if (supSnap.exists() && unpaidDelta > 0) {
        tx.update(supRef, {
          outstandingBalance: round2(currentDue + unpaidDelta),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: 'PURCHASE_RECEIVED',
        module: 'purchases',
        entityType: 'purchase',
        entityId: params.purchaseId,
        summary: `Confirmed PO ${purchase.purchaseNumber}: +${totalUnits} units (${batchesCreated} new batch(es), ${batchesUpdated} restocked) from ${purchase.supplierName ?? 'supplier'}`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: purchase.branchId,
        createdAt: serverTimestamp(),
      });

      return { purchaseNumber: purchase.purchaseNumber, batchesCreated, batchesUpdated, totalUnits };
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordPartyPaymentAtomic(params: {
  shopId: string;
  partyType: 'supplier' | 'customer';
  partyId: string;
  partyName: string;
  amount: number;
  method: 'cash' | 'upi' | 'bank' | 'card';
  reference?: string;
  notes?: string;
  actor: ActorContext;
}): Promise<void> {
  if (
    params.partyType === 'supplier' &&
    !params.actor.permissions.canManagePurchases &&
    params.actor.role !== 'owner'
  ) {
    throw new Error('Permission denied: your role cannot record supplier payments.');
  }
  if (
    params.partyType === 'customer' &&
    !params.actor.permissions.canBill &&
    params.actor.role !== 'owner'
  ) {
    throw new Error('Permission denied: your role cannot record customer payments.');
  }
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }
  const partyCol = params.partyType === 'supplier' ? 'suppliers' : 'customers';
  const payCol = params.partyType === 'supplier' ? 'supplierPayments' : 'customerPayments';
  const path = `shops/${params.shopId}/${partyCol}/${params.partyId}`;
  try {
    await runTransaction(db, async (tx) => {
      const partyRef = doc(db, 'shops', params.shopId, partyCol, params.partyId);
      const pSnap = await tx.get(partyRef);
      if (!pSnap.exists()) throw new Error('Account not found.');
      const currentBal = Number(pSnap.data().outstandingBalance || 0);
      const nextBal = Math.max(0, round2(currentBal - params.amount));
      tx.update(partyRef, {
        outstandingBalance: nextBal,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(db, 'shops', params.shopId, payCol, safeId('pay')), {
        partyId: params.partyId,
        amount: round2(params.amount),
        method: params.method,
        reference: (params.reference ?? '').slice(0, 120),
        notes: (params.notes ?? '').slice(0, 300),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        createdAt: serverTimestamp(),
      });
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: params.partyType === 'supplier' ? 'SUPPLIER_PAYMENT' : 'CUSTOMER_PAYMENT',
        module: params.partyType === 'supplier' ? 'suppliers' : 'customers',
        entityType: params.partyType,
        entityId: params.partyId,
        summary: `Recorded ₹${params.amount.toFixed(2)} ${params.method} payment for ${params.partyName} (Balance: ₹${currentBal.toFixed(2)} → ₹${nextBal.toFixed(2)})`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function openShiftAtomic(params: {
  shopId: string;
  branchId: string;
  openingBalance: number;
  actor: ActorContext;
}): Promise<string> {
  const shiftId = safeId('shf');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'shops', params.shopId, 'shifts', shiftId), {
      branchId: params.branchId,
      cashierUid: params.actor.uid,
      cashierName: params.actor.name.slice(0, 120),
      status: 'open',
      openingBalance: round2(params.openingBalance),
      cashSales: 0,
      cashRefunds: 0,
      cashDeposits: 0,
      cashWithdrawals: 0,
      openedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
      action: 'SHIFT_OPENED',
      module: 'cash_register',
      entityType: 'shift',
      entityId: shiftId,
      summary: `${params.actor.name} opened cash register shift with ₹${params.openingBalance.toFixed(2)}`.slice(0, 400),
      actorUid: params.actor.uid,
      actorName: params.actor.name.slice(0, 120),
      actorRole: params.actor.role,
      branchId: params.branchId,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return shiftId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shops/${params.shopId}/shifts/${shiftId}`);
  }
}

export async function updateShiftCashEventAtomic(params: {
  shopId: string;
  shiftId: string;
  type: 'deposit' | 'withdrawal';
  amount: number;
  note: string;
  actor: ActorContext;
}): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const sRef = doc(db, 'shops', params.shopId, 'shifts', params.shiftId);
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists() || sSnap.data().status !== 'open') {
        throw new Error('Shift is not open.');
      }
      const field = params.type === 'deposit' ? 'cashDeposits' : 'cashWithdrawals';
      const nextVal = round2(Number(sSnap.data()[field] || 0) + params.amount);
      tx.update(sRef, { [field]: nextVal });
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: params.type === 'deposit' ? 'CASH_DEPOSIT' : 'CASH_WITHDRAWAL',
        module: 'cash_register',
        entityType: 'shift',
        entityId: params.shiftId,
        summary: `Cash ${params.type} of ₹${params.amount.toFixed(2)}: ${params.note}`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: String(sSnap.data().branchId || ''),
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${params.shopId}/shifts/${params.shiftId}`);
  }
}

export async function closeShiftAtomic(params: {
  shopId: string;
  shiftId: string;
  actualClosing: number;
  notes?: string;
  actor: ActorContext;
}): Promise<{ expectedClosing: number; discrepancy: number }> {
  try {
    return await runTransaction(db, async (tx) => {
      const sRef = doc(db, 'shops', params.shopId, 'shifts', params.shiftId);
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists() || sSnap.data().status !== 'open') {
        throw new Error('Shift is already closed or not found.');
      }
      const d = sSnap.data();
      const expectedClosing = round2(
        Number(d.openingBalance || 0) +
          Number(d.cashSales || 0) +
          Number(d.cashDeposits || 0) -
          Number(d.cashRefunds || 0) -
          Number(d.cashWithdrawals || 0)
      );
      const discrepancy = round2(params.actualClosing - expectedClosing);
      tx.update(sRef, {
        status: 'closed',
        expectedClosing,
        actualClosing: round2(params.actualClosing),
        discrepancy,
        notes: (params.notes ?? '').slice(0, 400),
        closedAt: serverTimestamp(),
      });
      tx.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
        action: 'SHIFT_CLOSED',
        module: 'cash_register',
        entityType: 'shift',
        entityId: params.shiftId,
        summary: `Closed register shift. Expected: ₹${expectedClosing.toFixed(2)}, Actual: ₹${params.actualClosing.toFixed(2)}, Variance: ₹${discrepancy.toFixed(2)}`.slice(0, 400),
        actorUid: params.actor.uid,
        actorName: params.actor.name.slice(0, 120),
        actorRole: params.actor.role,
        branchId: String(d.branchId || ''),
        createdAt: serverTimestamp(),
      });
      return { expectedClosing, discrepancy };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${params.shopId}/shifts/${params.shiftId}`);
  }
}

export async function saveShopSettings(
  shopId: string,
  updates: Partial<Pick<Shop, 'name' | 'gstin' | 'phone' | 'address' | 'allowNegativeStock' | 'lowStockDefault' | 'expiryWarningDays' | 'taxInclusive' | 'receiptFooter' | 'notificationPrefs'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'shops', shopId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${shopId}`);
  }
}

export async function markAlertRead(shopId: string, alertId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'shops', shopId, 'alerts', alertId), { isRead: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${shopId}/alerts/${alertId}`);
  }
}

export async function deleteDemoShop(uid: string, shopId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'userShops', uid, 'memberships', shopId));
    await deleteDoc(doc(db, 'shops', shopId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `shops/${shopId}`);
  }
}

// =========================================================
// EMPLOYEE INVITES & ACCESS MANAGEMENT
// =========================================================

export async function createStaffInvite(params: {
  shopId: string;
  shopName: string;
  email: string;
  displayName: string;
  role: Exclude<UserRole, 'owner'>;
  branchIds: string[];
  permissions: RolePermissions;
  actor: ActorContext;
}): Promise<string> {
  if (!params.actor.permissions.canManageStaff && params.actor.role !== 'owner') {
    throw new Error('Permission denied: your role cannot invite employees.');
  }
  const cleanEmail = params.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid employee email address.');
  }
  const inviteId = safeId('inv');
  const path = `invites/${inviteId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'invites', inviteId), {
      shopId: params.shopId,
      shopName: params.shopName.trim().slice(0, 160),
      email: cleanEmail.slice(0, 200),
      displayName: params.displayName.trim().slice(0, 120) || cleanEmail.split('@')[0],
      role: params.role,
      branchIds: params.branchIds.slice(0, 50),
      permissions: params.permissions,
      status: 'pending',
      invitedBy: params.actor.uid,
      invitedByName: params.actor.name.slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'shops', params.shopId, 'auditLogs', safeId('log')), {
      action: 'EMPLOYEE_INVITED',
      module: 'employees',
      entityType: 'invite',
      entityId: inviteId,
      summary: `Invited ${params.displayName} (${cleanEmail}) as ${params.role}`.slice(0, 400),
      actorUid: params.actor.uid,
      actorName: params.actor.name.slice(0, 120),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return inviteId;
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function loadShopInvites(shopId: string): Promise<StaffInvite[]> {
  try {
    const q = query(
      collection(db, 'invites'),
      where('shopId', '==', shopId),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `invites?shopId=${shopId}`);
  }
}

export async function loadMyPendingInvites(email: string): Promise<StaffInvite[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  try {
    const q = query(
      collection(db, 'invites'),
      where('email', '==', cleanEmail),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))
      .filter((inv) => inv.status === 'pending');
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'invites?email=self');
  }
}

export async function acceptStaffInviteAtomic(params: {
  invite: StaffInvite;
  uid: string;
  email: string;
  displayName: string;
  language: LanguageCode;
}): Promise<void> {
  const { invite } = params;
  const path = `invites/${invite.id}`;
  try {
    const batch = writeBatch(db);
    // 1. Create active member record matching exact invite role/permissions/branches
    batch.set(doc(db, 'shops', invite.shopId, 'members', params.uid), {
      uid: params.uid,
      email: params.email.trim().toLowerCase().slice(0, 200),
      displayName: (params.displayName || invite.displayName || 'Employee').slice(0, 120),
      role: invite.role,
      branchIds: invite.branchIds,
      permissions: invite.permissions,
      status: 'active',
      language: params.language,
      invitedBy: invite.invitedBy,
      inviteId: invite.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 2. Add to user's shop index
    batch.set(doc(db, 'userShops', params.uid, 'memberships', invite.shopId), {
      shopId: invite.shopId,
      shopName: invite.shopName,
      role: invite.role,
      isDemo: false,
      joinedAt: serverTimestamp(),
    });

    // 3. Mark invite accepted
    batch.update(doc(db, 'invites', invite.id), {
      status: 'accepted',
      acceptedByUid: params.uid,
      acceptedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    // 4. Audit log (now user is an active member)
    await setDoc(doc(db, 'shops', invite.shopId, 'auditLogs', safeId('log')), {
      action: 'EMPLOYEE_JOINED',
      module: 'employees',
      entityType: 'member',
      entityId: params.uid,
      summary: `${params.displayName || invite.displayName} (${params.email.toLowerCase()}) accepted invite and joined as ${invite.role}`.slice(0, 400),
      actorUid: params.uid,
      actorName: (params.displayName || invite.displayName || 'Employee').slice(0, 120),
      actorRole: invite.role,
      createdAt: serverTimestamp(),
    }).catch(() => undefined);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function declineStaffInvite(inviteId: string, uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'invites', inviteId), {
      status: 'declined',
      acceptedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invites/${inviteId}`);
  }
}

export async function revokeStaffInvite(inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'invites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invites/${inviteId}`);
  }
}

export async function toggleMemberStatus(
  shopId: string,
  member: ShopMember,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  if (member.role === 'owner') return;
  try {
    await updateDoc(doc(db, 'shops', shopId, 'members', member.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${shopId}/members/${member.id}`);
  }
}

