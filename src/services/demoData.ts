import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { safeId } from '../lib/format';
import { createShopWorkspace } from './shopService';
import type { LanguageCode } from '../lib/types';

function addDays(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

/**
 * Seeds a strictly isolated Demo Workspace (`isDemo: true`) ONLY when the user
 * explicitly clicks "Launch Demo Workspace". Never runs on mount.
 */
export async function launchIsolatedDemoWorkspace(params: {
  uid: string;
  email: string;
  displayName: string;
  language: LanguageCode;
}): Promise<{ shopId: string; branchId: string }> {
  const { shopId, branchId } = await createShopWorkspace({
    ownerUid: params.uid,
    ownerEmail: params.email,
    ownerName: params.displayName,
    shopName: 'Kaveri Fresh Mart (Demo)',
    gstin: '33AABCK1234F1Z5',
    phone: '+91 98400 22110',
    address: '42 Lattice Bridge Road, Adyar, Chennai 600020',
    branchName: 'Adyar Main',
    branchCode: 'ADY',
    isDemo: true,
    language: params.language,
  });

  const batch = writeBatch(db);
  const br2Id = safeId('br');
  batch.set(doc(db, 'shops', shopId, 'branches', br2Id), {
    name: 'Velachery Express',
    code: 'VEL',
    address: '18 Bypass Road, Velachery, Chennai 600042',
    phone: '+91 98400 22119',
    isActive: true,
    createdAt: serverTimestamp(),
  });

  // Suppliers
  const sup1 = safeId('sup');
  const sup2 = safeId('sup');
  batch.set(doc(db, 'shops', shopId, 'suppliers', sup1), {
    name: 'Sri Murugan Wholesale Traders',
    contactName: 'Karthik Rajan',
    phone: '+91 98410 77881',
    email: 'orders@muruganwholesale.in',
    address: 'Koyambedu Market Block C, Chennai',
    gstin: '33AADCM5521H1Z8',
    productLines: 'Rice, Pulses, Oils, Spices',
    outstandingBalance: 14500,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'shops', shopId, 'suppliers', sup2), {
    name: 'Nilgiri Dairy & Agro Distributors',
    contactName: 'Meenakshi Sundaram',
    phone: '+91 94440 66210',
    email: 'billing@nilgiridairy.in',
    address: 'Guindy Industrial Estate, Chennai',
    gstin: '33ABECN8821K1Z2',
    productLines: 'Milk, Paneer, Curd, Ghee',
    outstandingBalance: 3200,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Customers
  const cust1 = safeId('cust');
  batch.set(doc(db, 'shops', shopId, 'customers', cust1), {
    name: 'Lakshmi Narayanan',
    phone: '+91 98401 33445',
    email: 'lakshmi.n@example.in',
    address: '14 Gandhi Nagar, Adyar',
    creditLimit: 10000,
    outstandingBalance: 1250,
    totalPurchases: 18450,
    totalVisits: 14,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Demo products using generated assets
  const imgGrains = '/src/assets/images/grocery_grains_staples_1797685678464.jpg';
  const imgSpices = '/src/assets/images/grocery_spices_masala_1797685684569.jpg';
  const imgDairy = '/src/assets/images/grocery_dairy_fresh_1797685681151.jpg';
  const imgOils = '/src/assets/images/grocery_oils_produce_1797685682592.jpg';

  const prodDefs = [
    {
      id: safeId('prd'),
      batchId: safeId('bat'),
      name: 'India Gate Basmati Rice',
      sku: 'GRN-BAS-5KG',
      barcode: '8901234500012',
      category: 'Grains & Staples',
      brand: 'India Gate',
      unit: 'packet',
      purchasePrice: 420,
      sellingPrice: 510,
      mrp: 560,
      gstRate: 5,
      minStockLevel: 8,
      qty: 28,
      batchNumber: 'IG-2412A',
      expiryDate: addDays(240),
      supplierId: sup1,
      imageUrl: imgGrains,
    },
    {
      id: safeId('prd'),
      batchId: safeId('bat'),
      name: 'Toor Dal Premium (Unpolished)',
      sku: 'GRN-TDL-1KG',
      barcode: '8901234500029',
      category: 'Grains & Staples',
      brand: 'Tata Sampann',
      unit: 'kg',
      purchasePrice: 142,
      sellingPrice: 178,
      mrp: 195,
      gstRate: 5,
      minStockLevel: 12,
      qty: 6,
      batchNumber: 'TD-2411B',
      expiryDate: addDays(110),
      supplierId: sup1,
      imageUrl: imgGrains,
    },
    {
      id: safeId('prd'),
      batchId: safeId('bat'),
      name: 'Salem Turmeric Powder',
      sku: 'SPC-TUR-200G',
      barcode: '8901234500036',
      category: 'Spices & Masala',
      brand: 'Aachi',
      unit: 'packet',
      purchasePrice: 48,
      sellingPrice: 68,
      mrp: 75,
      gstRate: 5,
      minStockLevel: 10,
      qty: 34,
      batchNumber: 'SLM-2410',
      expiryDate: addDays(18),
      supplierId: sup1,
      imageUrl: imgSpices,
    },
    {
      id: safeId('prd'),
      batchId: safeId('bat'),
      name: 'Fresh Farm Milk (1L)',
      sku: 'DRY-MLK-1L',
      barcode: '8901234500043',
      category: 'Dairy & Fresh',
      brand: 'Aavin',
      unit: 'litre',
      purchasePrice: 48,
      sellingPrice: 56,
      mrp: 58,
      gstRate: 0,
      minStockLevel: 15,
      qty: 42,
      batchNumber: 'MLK-1219',
      expiryDate: addDays(3),
      supplierId: sup2,
      imageUrl: imgDairy,
    },
    {
      id: safeId('prd'),
      batchId: safeId('bat'),
      name: 'Fresh Malai Paneer (200g)',
      sku: 'DRY-PNR-200G',
      barcode: '8901234500050',
      category: 'Dairy & Fresh',
      brand: 'Milky Mist',
      unit: 'packet',
      purchasePrice: 82,
      sellingPrice: 105,
      mrp: 112,
      gstRate: 5,
      minStockLevel: 6,
      qty: 0,
      batchNumber: 'PNR-1215',
      expiryDate: addDays(-1),
      supplierId: sup2,
      imageUrl: imgDairy,
    },
    {
      id: safeId('prd'),
      batchId: safeId('bat'),
      name: 'Cold-Pressed Groundnut Oil',
      sku: 'OIL-GND-1L',
      barcode: '8901234500067',
      category: 'Oils & Ghee',
      brand: 'Idhayam',
      unit: 'litre',
      purchasePrice: 235,
      sellingPrice: 285,
      mrp: 310,
      gstRate: 5,
      minStockLevel: 8,
      qty: 19,
      batchNumber: 'GNO-2412C',
      expiryDate: addDays(160),
      supplierId: sup1,
      imageUrl: imgOils,
    },
  ];

  prodDefs.forEach((p) => {
    batch.set(doc(db, 'shops', shopId, 'products', p.id), {
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      category: p.category,
      brand: p.brand,
      unit: p.unit,
      purchasePrice: p.purchasePrice,
      sellingPrice: p.sellingPrice,
      mrp: p.mrp,
      gstRate: p.gstRate,
      minStockLevel: p.minStockLevel,
      supplierId: p.supplierId,
      imageUrl: p.imageUrl,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'shops', shopId, 'batches', p.batchId), {
      productId: p.id,
      branchId,
      batchNumber: p.batchNumber,
      mfgDate: addDays(-25),
      expiryDate: p.expiryDate,
      purchaseRate: p.purchasePrice,
      sellingRate: p.sellingPrice,
      quantity: p.qty,
      initialQuantity: p.qty + 10,
      supplierId: p.supplierId,
      status: p.qty <= 0 ? 'depleted' : 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  // Sample completed bill so user can immediately test cancellation, return & reprint
  const demoBillId = safeId('bill');
  batch.set(doc(db, 'shops', shopId, 'counters', 'bill'), {
    seq: 1,
    prefix: `ZYN-${new Date().getFullYear()}-`,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'shops', shopId, 'bills', demoBillId), {
    billNumber: `ZYN-${new Date().getFullYear()}-0001`,
    branchId,
    customerId: cust1,
    customerName: 'Lakshmi Narayanan',
    customerPhone: '+91 98401 33445',
    cashierUid: params.uid,
    cashierName: params.displayName,
    items: [
      {
        productId: prodDefs[0].id,
        batchId: prodDefs[0].batchId,
        batchNumber: prodDefs[0].batchNumber,
        name: prodDefs[0].name,
        unit: prodDefs[0].unit,
        qty: 2,
        returnedQty: 0,
        purchasePrice: prodDefs[0].purchasePrice,
        unitPrice: prodDefs[0].sellingPrice,
        gstRate: 5,
        discountAmount: 0,
        lineTotal: 1071,
      },
      {
        productId: prodDefs[5].id,
        batchId: prodDefs[5].batchId,
        batchNumber: prodDefs[5].batchNumber,
        name: prodDefs[5].name,
        unit: prodDefs[5].unit,
        qty: 1,
        returnedQty: 0,
        purchasePrice: prodDefs[5].purchasePrice,
        unitPrice: prodDefs[5].sellingPrice,
        gstRate: 5,
        discountAmount: 0,
        lineTotal: 299.25,
      },
    ],
    subtotal: 1305,
    discountAmount: 0,
    taxAmount: 65.25,
    totalAmount: 1370.25,
    grossProfit: 230,
    payments: [{ method: 'upi', amount: 1370.25, ref: 'UPI-41299801' }],
    paymentStatus: 'paid',
    creditDue: 0,
    status: 'completed',
    reprintCount: 0,
    reprintLog: [],
    shiftId: '',
    idempotencyKey: 'demo-seed-bill-1',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Sample operational expense
  batch.set(doc(db, 'shops', shopId, 'expenses', safeId('exp')), {
    category: 'electricity',
    title: 'TANGEDCO Store Electricity Bill',
    amount: 4200,
    paymentMethod: 'upi',
    branchId,
    expenseDate: addDays(0),
    vendor: 'TANGEDCO',
    notes: 'Monthly chiller & lighting meter',
    recordedByUid: params.uid,
    recordedByName: params.displayName,
    createdAt: serverTimestamp(),
  });

  batch.set(doc(db, 'shops', shopId, 'auditLogs', safeId('log')), {
    action: 'DEMO_WORKSPACE_CREATED',
    module: 'system',
    entityType: 'shop',
    entityId: shopId,
    summary: 'Created isolated Kaveri Fresh Mart (Demo) workspace with 2 branches, 6 SKUs, and 1 sample bill ready for cancellation/return testing.',
    actorUid: params.uid,
    actorName: params.displayName,
    actorRole: 'owner',
    branchId,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  return { shopId, branchId };
}
