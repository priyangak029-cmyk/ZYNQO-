import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'owner' | 'manager' | 'cashier' | 'inventory';

export type LanguageCode =
  | 'en'
  | 'ta'
  | 'hi'
  | 'te'
  | 'kn'
  | 'ml'
  | 'bn'
  | 'mr'
  | 'gu'
  | 'pa'
  | 'ur';

export type ProductUnit = 'piece' | 'kg' | 'gram' | 'litre' | 'packet' | 'box';
export type PaymentMethod = 'cash' | 'upi' | 'card' | 'credit';
export type BillStatus = 'completed' | 'partially_returned' | 'returned' | 'cancelled';
export type PaymentStatus = 'paid' | 'partial' | 'credit';
export type ReturnCondition = 'restockable' | 'damaged';
export type ReturnReasonCode =
  | 'expired'
  | 'damaged_packaging'
  | 'wrong_item'
  | 'quality_issue'
  | 'customer_changed_mind'
  | 'billing_error'
  | 'other';

export interface RolePermissions {
  canBill: boolean;
  canCancelBill: boolean;
  canProcessReturn: boolean;
  canManageProducts: boolean;
  canManageInventory: boolean;
  canManagePurchases: boolean;
  canManageExpenses: boolean;
  canViewReports: boolean;
  canViewAlerts: boolean;
  canManageStaff: boolean;
  canUseAssistant: boolean;
}

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  owner: {
    canBill: true,
    canCancelBill: true,
    canProcessReturn: true,
    canManageProducts: true,
    canManageInventory: true,
    canManagePurchases: true,
    canManageExpenses: true,
    canViewReports: true,
    canViewAlerts: true,
    canManageStaff: true,
    canUseAssistant: true,
  },
  manager: {
    canBill: true,
    canCancelBill: true,
    canProcessReturn: true,
    canManageProducts: true,
    canManageInventory: true,
    canManagePurchases: true,
    canManageExpenses: true,
    canViewReports: true,
    canViewAlerts: true,
    canManageStaff: false,
    canUseAssistant: true,
  },
  cashier: {
    canBill: true,
    canCancelBill: false,
    canProcessReturn: false,
    canManageProducts: false,
    canManageInventory: false,
    canManagePurchases: false,
    canManageExpenses: false,
    canViewReports: false,
    canViewAlerts: true,
    canManageStaff: false,
    canUseAssistant: true,
  },
  inventory: {
    canBill: false,
    canCancelBill: false,
    canProcessReturn: false,
    canManageProducts: true,
    canManageInventory: true,
    canManagePurchases: true,
    canManageExpenses: false,
    canViewReports: false,
    canViewAlerts: true,
    canManageStaff: false,
    canUseAssistant: true,
  },
};

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  language: LanguageCode;
  theme: 'light' | 'dark';
  activeShopId?: string;
  activeBranchId?: string;
  updatedAt?: Timestamp;
}

export interface UserShopMembership {
  shopId: string;
  shopName: string;
  role: UserRole;
  isDemo: boolean;
  joinedAt?: Timestamp;
}

export interface NotificationPrefs {
  lowStock: boolean;
  outOfStock: boolean;
  nearExpiry: boolean;
  expired: boolean;
  customerDue: boolean;
  supplierDue: boolean;
  whatsappReady: boolean;
  emailReady: boolean;
}

export interface Shop {
  id: string;
  name: string;
  ownerId: string;
  gstin?: string;
  phone?: string;
  address?: string;
  currency: 'INR';
  allowNegativeStock: boolean;
  lowStockDefault: number;
  expiryWarningDays: number;
  taxInclusive: boolean;
  isDemo: boolean;
  receiptFooter?: string;
  notificationPrefs?: NotificationPrefs;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Branch {
  id: string;
  name: string;
  code: string;
  address?: string;
  phone?: string;
  isActive: boolean;
  createdAt?: Timestamp;
}

export interface ShopMember {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  branchIds: string[];
  permissions: RolePermissions;
  status: 'active' | 'inactive';
  language?: LanguageCode;
  invitedBy?: string;
  inviteId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StaffInvite {
  id: string;
  shopId: string;
  shopName: string;
  email: string;
  displayName: string;
  role: Exclude<UserRole, 'owner'>;
  branchIds: string[];
  permissions: RolePermissions;
  status: 'pending' | 'accepted' | 'declined' | 'revoked';
  invitedBy: string;
  invitedByName?: string;
  acceptedByUid?: string;
  createdAt?: Timestamp;
  acceptedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Product {
  id: string;
  name: string;
  sku?: string;
  barcode?: string;
  category: string;
  brand?: string;
  unit: ProductUnit;
  purchasePrice: number;
  sellingPrice: number;
  mrp?: number;
  gstRate: number;
  minStockLevel: number;
  supplierId?: string;
  imageUrl?: string;
  isActive: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Batch {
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
}

export interface StockMovement {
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
}

export interface BillItem {
  productId: string;
  batchId: string;
  batchNumber: string;
  name: string;
  unit: ProductUnit;
  qty: number;
  returnedQty: number;
  purchasePrice: number;
  unitPrice: number;
  gstRate: number;
  discountAmount: number;
  lineTotal: number;
}

export interface BillPaymentSplit {
  method: PaymentMethod;
  amount: number;
  ref?: string;
}

export interface ReprintEntry {
  reprintedAt: string;
  actorUid: string;
  actorName: string;
  reason: string;
}

export interface Bill {
  id: string;
  billNumber: string;
  branchId: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  cashierUid: string;
  cashierName?: string;
  items: BillItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  grossProfit: number;
  payments: BillPaymentSplit[];
  paymentStatus: PaymentStatus;
  creditDue: number;
  status: BillStatus;
  cancelReason?: string;
  cancelledByUid?: string;
  cancelledByName?: string;
  cancelledAt?: Timestamp;
  reprintCount: number;
  reprintLog?: ReprintEntry[];
  shiftId?: string;
  idempotencyKey?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ReturnLineItem {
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
}

export interface SalesReturn {
  id: string;
  returnNumber: string;
  billId: string;
  billNumber: string;
  branchId: string;
  items: ReturnLineItem[];
  totalRefund: number;
  refundMethod: 'cash' | 'upi' | 'card' | 'credit_adjust';
  notes?: string;
  status: 'completed';
  shiftId?: string;
  processedByUid: string;
  processedByName?: string;
  createdAt?: Timestamp;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  gstin?: string;
  productLines?: string;
  outstandingBalance: number;
  isActive: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PurchaseItem {
  productId: string;
  productName: string;
  batchNumber: string;
  mfgDate?: string;
  expiryDate?: string;
  qty: number;
  returnedQty?: number;
  purchaseRate: number;
  sellingRate: number;
  gstRate: number;
  discountAmount: number;
  lineTotal: number;
  batchId?: string;
}

export interface Purchase {
  id: string;
  purchaseNumber: string;
  invoiceNumber?: string;
  supplierId: string;
  supplierName?: string;
  branchId: string;
  items: PurchaseItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  status: 'ordered' | 'received' | 'partial_return' | 'returned';
  purchaseDate: string;
  notes?: string;
  createdByUid: string;
  createdByName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Customer {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  creditLimit: number;
  outstandingBalance: number;
  totalPurchases: number;
  totalVisits: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Expense {
  id: string;
  category: 'rent' | 'electricity' | 'salary' | 'transport' | 'maintenance' | 'packaging' | 'other';
  title: string;
  amount: number;
  paymentMethod: 'cash' | 'upi' | 'bank' | 'card';
  branchId: string;
  expenseDate: string;
  vendor?: string;
  notes?: string;
  receiptName?: string;
  recordedByUid: string;
  recordedByName?: string;
  createdAt?: Timestamp;
}

export interface Shift {
  id: string;
  branchId: string;
  cashierUid: string;
  cashierName?: string;
  status: 'open' | 'closed';
  openingBalance: number;
  cashSales: number;
  cashRefunds: number;
  cashDeposits: number;
  cashWithdrawals: number;
  expectedClosing?: number;
  actualClosing?: number;
  discrepancy?: number;
  notes?: string;
  openedAt?: Timestamp;
  closedAt?: Timestamp;
}

export interface LedgerPayment {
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

export interface AlertItem {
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
}

export interface AuditLog {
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
}

export type NavRoute =
  | 'dashboard'
  | 'billing'
  | 'products'
  | 'inventory'
  | 'purchases'
  | 'suppliers'
  | 'customers'
  | 'expenses'
  | 'reports'
  | 'employees'
  | 'alerts'
  | 'assistant'
  | 'settings';
