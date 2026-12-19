import React, { useMemo, useRef, useState } from 'react';
import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { Plus, Search, Upload, Download, Edit2, Trash2, ArrowUpDown, Camera, ImagePlus, X, ExternalLink, ClipboardPaste, Loader2 } from 'lucide-react';
import { authFetch, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { daysUntil, exportToCSV, formatDateTime, formatINR, parseCSV, round2, safeId } from '../lib/format';
import { t } from '../lib/i18n';
import type { LanguageCode, Product, ProductUnit, Shop } from '../lib/types';
import { adjustBatchStockAtomic, type ActorContext, type ShopCollectionsSnapshot } from '../services/shopService';
import {
  BarcodeScannerModal,
  btnPrimaryCls,
  btnSecondaryCls,
  Field,
  ImageWithFallback,
  inputCls,
  Modal,
  StatusLabel,
} from './ui/Primitives';

interface ProductsInventoryViewProps {
  mode: 'products' | 'inventory';
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  actor: ActorContext;
  language: LanguageCode;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const PRODUCT_IMAGE_PRESETS = [
  { label: 'Grains & Staples', url: '/src/assets/images/grocery_grains_staples_1797685678464.jpg' },
  { label: 'Spices & Masala', url: '/src/assets/images/grocery_spices_masala_1797685684569.jpg' },
  { label: 'Dairy & Fresh', url: '/src/assets/images/grocery_dairy_fresh_1797685681151.jpg' },
  { label: 'Oils & Produce', url: '/src/assets/images/grocery_oils_produce_1797685682592.jpg' },
];

const SAFE_IMAGE_RE = /^(https?:\/\/|\/src\/assets\/images\/|data:image\/(jpeg|jpg|png|webp);base64,)/i;

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (JPG, PNG, or WebP).'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      reject(new Error('Image is too large. Please pick a photo under 10 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const attempts = [
          { maxDim: 280, quality: 0.72 },
          { maxDim: 220, quality: 0.6 },
          { maxDim: 180, quality: 0.5 },
        ];
        for (const { maxDim, quality } of attempts) {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Could not process image in this browser.'));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (dataUrl.length <= 100000) {
            resolve(dataUrl);
            return;
          }
        }
        reject(new Error('Compressed image is still too large. Please try a simpler photo.'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ProductsInventoryView({
  mode,
  shop,
  snapshot,
  selectedBranchId,
  actor,
  language,
  onRefresh,
  onToast,
}: ProductsInventoryViewProps) {
  const activeBranchId = selectedBranchId === 'all' ? snapshot.branches[0]?.id ?? '' : selectedBranchId;
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'in' | 'low' | 'out'>('all');
  const [invSubTab, setInvSubTab] = useState<'batches' | 'movements'>('batches');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Product Form Modal
  const [prodModal, setProdModal] = useState(false);
  const [editingProd, setEditingProd] = useState<Product | null>(null);
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pCategory, setPCategory] = useState('Grains & Staples');
  const [pBrand, setPBrand] = useState('');
  const [pUnit, setPUnit] = useState<ProductUnit>('piece');
  const [pPurchase, setPPurchase] = useState(0);
  const [pSelling, setPSelling] = useState(0);
  const [pMrp, setPMrp] = useState(0);
  const [pGst, setPGst] = useState(5);
  const [pMinStock, setPMinStock] = useState(10);
  const [pSupplier, setPSupplier] = useState('');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pInitQty, setPInitQty] = useState(0);
  const [pBatchNo, setPBatchNo] = useState('');
  const [pExpiry, setPExpiry] = useState('');

  // Adjust Stock Modal
  const [adjustBatchId, setAdjustBatchId] = useState<string | null>(null);
  const [adjChange, setAdjChange] = useState(0);
  const [adjReason, setAdjReason] = useState('');

  // New Batch Modal
  const [newBatchOpen, setNewBatchOpen] = useState(false);
  const [nbProdId, setNbProdId] = useState('');
  const [nbNumber, setNbNumber] = useState('');
  const [nbMfg, setNbMfg] = useState('');
  const [nbExpiry, setNbExpiry] = useState('');
  const [nbRate, setNbRate] = useState(0);
  const [nbQty, setNbQty] = useState(0);

  const [pImgBusy, setPImgBusy] = useState(false);
  const [imgSearching, setImgSearching] = useState(false);
  const [imgSearchDone, setImgSearchDone] = useState(false);
  const [imgExactBrand, setImgExactBrand] = useState(false);
  const [imgResults, setImgResults] = useState<Array<{
    title: string;
    brand: string;
    barcode: string;
    imageUrl: string;
    matchType: 'barcode' | 'brand' | 'category';
  }>>([]);
  const [imgWebUrl, setImgWebUrl] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgFileRef = useRef<HTMLInputElement | null>(null);
  const imgCameraRef = useRef<HTMLInputElement | null>(null);

  const resetImgLookup = () => {
    setImgSearching(false);
    setImgSearchDone(false);
    setImgExactBrand(false);
    setImgResults([]);
    setImgWebUrl('');
  };

  const handleProductImagePick = async (file: File) => {
    setPImgBusy(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setPImageUrl(dataUrl);
      onToast('success', 'Image ready — click Save Product to apply.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not load image.');
    } finally {
      setPImgBusy(false);
    }
  };

  const handleFindBrandPhotos = async () => {
    const query = [pBrand.trim(), pName.trim()].filter(Boolean).join(' ').trim();
    if (!query && !pBarcode.trim()) {
      onToast('info', 'Enter a product name, brand, or barcode first.');
      return;
    }
    setImgSearching(true);
    setImgSearchDone(false);
    try {
      const resp = await authFetch('/api/product-image-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: pName.trim(),
          brand: pBrand.trim(),
          barcode: pBarcode.trim(),
          category: pCategory.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        onToast('error', data?.error || 'Could not search product photos right now.');
        return;
      }
      setImgResults(Array.isArray(data.results) ? data.results : []);
      setImgExactBrand(Boolean(data.exactBrandFound));
      setImgWebUrl(typeof data.webSearchUrl === 'string' ? data.webSearchUrl : '');
      setImgSearchDone(true);
      if (!data.results?.length) {
        onToast('info', 'No catalog photos matched — use Search Web Images or Upload Photo.');
      }
    } catch {
      onToast('error', 'Unable to reach product photo lookup right now.');
    } finally {
      setImgSearching(false);
    }
  };

  const handlePasteFromClipboard = async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      onToast('info', 'Press Ctrl+V (or long-press Paste) inside this dialog to paste a copied image or URL.');
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((tp) => tp.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const file = new File([blob], 'pasted-product.png', { type: imgType });
          await handleProductImagePick(file);
          return;
        }
        if (item.types.includes('text/plain')) {
          const textBlob = await item.getType('text/plain');
          const txt = (await textBlob.text()).trim();
          if (SAFE_IMAGE_RE.test(txt)) {
            setPImageUrl(txt);
            onToast('success', 'Image URL pasted — click Save Product to apply.');
            return;
          }
        }
      }
      onToast('info', 'No image or image URL found in clipboard yet. Copy an image first.');
    } catch {
      onToast('info', 'Clipboard access blocked — press Ctrl+V directly in the form to paste.');
    }
  };

  const handleModalPaste = async (e: React.ClipboardEvent<HTMLFormElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        await handleProductImagePick(file);
      }
    }
  };

  const canManageProducts = actor.role === 'owner' || actor.permissions.canManageProducts;
  const canManageInventory = actor.role === 'owner' || actor.permissions.canManageInventory;

  const stockByProduct = useMemo(() => {
    const m = new Map<string, number>();
    snapshot.batches
      .filter((b) => selectedBranchId === 'all' || b.branchId === selectedBranchId)
      .forEach((b) => {
        m.set(b.productId, round2((m.get(b.productId) ?? 0) + Number(b.quantity || 0)));
      });
    return m;
  }, [snapshot.batches, selectedBranchId]);

  const categories = useMemo(
    () => Array.from(new Set(snapshot.products.map((p) => p.category).filter(Boolean))).sort(),
    [snapshot.products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.products.filter((p) => {
      if (catFilter !== 'all' && p.category !== catFilter) return false;
      const qty = stockByProduct.get(p.id) ?? 0;
      if (stockFilter === 'in' && qty <= p.minStockLevel) return false;
      if (stockFilter === 'low' && (qty <= 0 || qty > p.minStockLevel)) return false;
      if (stockFilter === 'out' && qty > 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? '').toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q)
      );
    });
  }, [snapshot.products, search, catFilter, stockFilter, stockByProduct]);

  const openAddProduct = () => {
    setEditingProd(null);
    setPName('');
    setPSku('');
    setPBarcode('');
    setPCategory('Grains & Staples');
    setPBrand('');
    setPUnit('piece');
    setPPurchase(0);
    setPSelling(0);
    setPMrp(0);
    setPGst(5);
    setPMinStock(shop.lowStockDefault || 10);
    setPSupplier('');
    setPImageUrl('');
    setPInitQty(0);
    setPBatchNo(`B-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`);
    setPExpiry('');
    resetImgLookup();
    setProdModal(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProd(p);
    setPName(p.name);
    setPSku(p.sku ?? '');
    setPBarcode(p.barcode ?? '');
    setPCategory(p.category);
    setPBrand(p.brand ?? '');
    setPUnit(p.unit);
    setPPurchase(p.purchasePrice);
    setPSelling(p.sellingPrice);
    setPMrp(p.mrp ?? 0);
    setPGst(p.gstRate);
    setPMinStock(p.minStockLevel);
    setPSupplier(p.supplierId ?? '');
    setPImageUrl(p.imageUrl ?? '');
    setPInitQty(0);
    resetImgLookup();
    setProdModal(true);
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    const cleanImg = pImageUrl.trim();
    if (cleanImg && !SAFE_IMAGE_RE.test(cleanImg)) {
      onToast('error', 'Image must be an https:// URL, uploaded photo, or store preset.');
      return;
    }
    if (cleanImg.length > 120000) {
      onToast('error', 'Image data is too large. Please upload a smaller photo.');
      return;
    }
    try {
      const payload = {
        name: pName.trim().slice(0, 160),
        sku: pSku.trim().slice(0, 64),
        barcode: pBarcode.trim().slice(0, 64),
        category: pCategory.trim().slice(0, 80) || 'General',
        brand: pBrand.trim().slice(0, 80),
        unit: pUnit,
        purchasePrice: Math.max(0, Number(pPurchase)),
        sellingPrice: Math.max(0, Number(pSelling)),
        mrp: Math.max(0, Number(pMrp)),
        gstRate: Math.min(100, Math.max(0, Number(pGst))),
        minStockLevel: Math.max(0, Number(pMinStock)),
        supplierId: pSupplier,
        imageUrl: cleanImg,
        isActive: true,
        updatedAt: serverTimestamp(),
      };
      if (editingProd) {
        await updateDoc(doc(db, 'shops', shop.id, 'products', editingProd.id), payload);
        onToast('success', `Updated ${payload.name}.`);
      } else {
        const pid = safeId('prd');
        await setDoc(doc(db, 'shops', shop.id, 'products', pid), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        if (pInitQty > 0 && activeBranchId) {
          await setDoc(doc(db, 'shops', shop.id, 'batches', safeId('bat')), {
            productId: pid,
            branchId: activeBranchId,
            batchNumber: pBatchNo.trim() || 'INIT-01',
            mfgDate: '',
            expiryDate: pExpiry,
            purchaseRate: payload.purchasePrice,
            sellingRate: payload.sellingPrice,
            quantity: Number(pInitQty),
            initialQuantity: Number(pInitQty),
            supplierId: pSupplier,
            status: 'active',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        onToast('success', `Added ${payload.name}.`);
      }
      setProdModal(false);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `shops/${shop.id}/products`);
    }
  };

  const removeProduct = async (p: Product) => {
    try {
      await deleteDoc(doc(db, 'shops', shop.id, 'products', p.id));
      onToast('info', `Deleted ${p.name}.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `shops/${shop.id}/products/${p.id}`);
    }
  };

  const handleImportCsv = async (file: File) => {
    try {
      const text = await file.text();
      const rows = parseCSV(text);
      if (!rows.length) {
        onToast('error', 'CSV file is empty or missing headers.');
        return;
      }
      let imported = 0;
      for (const r of rows.slice(0, 50)) {
        const name = r.name || r.product_name;
        if (!name) continue;
        const pid = safeId('prd');
        await setDoc(doc(db, 'shops', shop.id, 'products', pid), {
          name: name.slice(0, 160),
          sku: (r.sku ?? '').slice(0, 64),
          barcode: (r.barcode ?? '').slice(0, 64),
          category: (r.category || 'General').slice(0, 80),
          brand: (r.brand ?? '').slice(0, 80),
          unit: (['piece', 'kg', 'gram', 'litre', 'packet', 'box'].includes(r.unit) ? r.unit : 'piece') as ProductUnit,
          purchasePrice: Math.max(0, Number(r.purchase_price || r.purchaseprice || 0)),
          sellingPrice: Math.max(0, Number(r.selling_price || r.sellingprice || 0)),
          mrp: Math.max(0, Number(r.mrp || 0)),
          gstRate: Math.min(100, Math.max(0, Number(r.gst_rate || r.gst || 0))),
          minStockLevel: Math.max(0, Number(r.min_stock || 5)),
          supplierId: '',
          imageUrl: '',
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        imported++;
      }
      onToast('success', `Imported ${imported} product(s) from CSV.`);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'CSV import failed.');
    }
  };

  const handleExportProducts = () => {
    exportToCSV(
      `zynqo-inventory-${new Date().toISOString().slice(0, 10)}.csv`,
      filteredProducts.map((p) => ({
        Name: p.name,
        SKU: p.sku ?? '',
        Barcode: p.barcode ?? '',
        Category: p.category,
        Brand: p.brand ?? '',
        Unit: p.unit,
        PurchasePrice_INR: p.purchasePrice,
        SellingPrice_INR: p.sellingPrice,
        GST_Percent: p.gstRate,
        CurrentStock: stockByProduct.get(p.id) ?? 0,
        MinStock: p.minStockLevel,
      }))
    );
    onToast('success', 'Exported inventory CSV report.');
  };

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const bt = snapshot.batches.find((b) => b.id === adjustBatchId);
    if (!bt || adjChange === 0 || adjReason.trim().length < 3) return;
    const prod = snapshot.products.find((p) => p.id === bt.productId);
    try {
      await adjustBatchStockAtomic({
        shopId: shop.id,
        branchId: bt.branchId,
        batchId: bt.id,
        productId: bt.productId,
        productName: prod?.name ?? 'Product',
        qtyChange: Number(adjChange),
        reason: adjReason,
        actor,
      });
      onToast('success', 'Batch stock adjusted and movement recorded.');
      setAdjustBatchId(null);
      setAdjChange(0);
      setAdjReason('');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const submitNewBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nbProdId || !activeBranchId || nbQty <= 0) return;
    try {
      await setDoc(doc(db, 'shops', shop.id, 'batches', safeId('bat')), {
        productId: nbProdId,
        branchId: activeBranchId,
        batchNumber: nbNumber.trim() || `B-${Date.now().toString().slice(-5)}`,
        mfgDate: nbMfg,
        expiryDate: nbExpiry,
        purchaseRate: Math.max(0, Number(nbRate)),
        sellingRate: snapshot.products.find((p) => p.id === nbProdId)?.sellingPrice ?? 0,
        quantity: Number(nbQty),
        initialQuantity: Number(nbQty),
        supplierId: '',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onToast('success', 'Added new inventory batch.');
      setNewBatchOpen(false);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `shops/${shop.id}/batches`);
    }
  };

  const adjustTarget = snapshot.batches.find((b) => b.id === adjustBatchId);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {mode === 'products' ? t(language, 'nav.products') : t(language, 'nav.inventory')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {mode === 'products'
              ? `${snapshot.products.length} catalog SKUs · Multi-unit & GST configured`
              : `${snapshot.batches.length} batches · ${snapshot.stockMovements.length} immutable movements`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'products' ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportCsv(f);
                  e.target.value = '';
                }}
              />
              {canManageProducts && (
                <button onClick={() => fileInputRef.current?.click()} className={btnSecondaryCls + ' text-xs'}>
                  <Upload className="w-3.5 h-3.5" />
                  {t(language, 'inv.importCsv')}
                </button>
              )}
              <button onClick={handleExportProducts} className={btnSecondaryCls + ' text-xs'}>
                <Download className="w-3.5 h-3.5" />
                {t(language, 'action.exportCsv')}
              </button>
              {canManageProducts && (
                <button onClick={openAddProduct} className={btnPrimaryCls + ' text-xs'}>
                  <Plus className="w-4 h-4" />
                  {t(language, 'inv.addProduct')}
                </button>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  onClick={() => setInvSubTab('batches')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md ${invSubTab === 'batches' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
                >
                  Batches
                </button>
                <button
                  onClick={() => setInvSubTab('movements')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md ${invSubTab === 'movements' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
                >
                  Movement History
                </button>
              </div>
              {canManageInventory && (
                <button
                  onClick={() => {
                    setNbProdId(snapshot.products[0]?.id ?? '');
                    setNbNumber('');
                    setNbQty(10);
                    setNbRate(snapshot.products[0]?.purchasePrice ?? 0);
                    setNbMfg('');
                    setNbExpiry('');
                    setNewBatchOpen(true);
                  }}
                  className={btnPrimaryCls + ' text-xs'}
                >
                  <Plus className="w-4 h-4" />
                  {t(language, 'inv.addBatch')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by product name, SKU, brand, or barcode..."
            className={inputCls + ' pl-9'}
          />
        </div>
        <button onClick={() => setScannerOpen(true)} className={btnSecondaryCls + ' text-xs'}>
          <Camera className="w-4 h-4" />
          Scan
        </button>
        {mode === 'products' && (
          <>
            <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className={inputCls + ' sm:w-44 text-xs'}>
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select value={stockFilter} onChange={(e) => setStockFilter(e.target.value as 'all' | 'in' | 'low' | 'out')} className={inputCls + ' sm:w-36 text-xs'}>
              <option value="all">All Stock</option>
              <option value="in">In Stock</option>
              <option value="low">Low Stock</option>
              <option value="out">Out of Stock</option>
            </select>
          </>
        )}
      </div>

      {/* Products Table */}
      {mode === 'products' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">SKU / Barcode</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium text-right">Purchase</th>
                  <th className="px-4 py-3 font-medium text-right">Selling</th>
                  <th className="px-4 py-3 font-medium text-right">GST</th>
                  <th className="px-4 py-3 font-medium text-right">Stock</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredProducts.map((p) => {
                  const qty = stockByProduct.get(p.id) ?? 0;
                  const tone = qty <= 0 ? 'red' : qty <= p.minStockLevel ? 'amber' : 'emerald';
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          {canManageProducts && !p.imageUrl ? (
                            <button
                              type="button"
                              onClick={() => openEditProduct(p)}
                              title="Add product photo"
                              aria-label={`Add photo for ${p.name}`}
                              className="group relative w-10 h-10 rounded-lg overflow-hidden shrink-0 border border-dashed border-slate-300 dark:border-slate-600 hover:border-emerald-600 transition-colors"
                            >
                              <ImageWithFallback src={p.imageUrl} alt={p.name} />
                              <span className="absolute inset-0 flex items-center justify-center bg-slate-900/0 group-hover:bg-slate-900/50 transition-colors">
                                <Camera className="w-3.5 h-3.5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                              </span>
                            </button>
                          ) : (
                            <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700">
                              <ImageWithFallback src={p.imageUrl} alt={p.name} />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-500">{p.brand || 'Unbranded'} · {p.unit}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        <div>{p.sku || '—'}</div>
                        <div className="text-slate-400">{p.barcode || ''}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">{p.category}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums">{formatINR(p.purchasePrice, false)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold text-right tabular-nums">{formatINR(p.sellingPrice, false)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums">{p.gstRate}%</td>
                      <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                        <StatusLabel tone={tone} label={`${qty} ${p.unit}`} />
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex justify-end gap-1.5">
                          {canManageProducts && (
                            <>
                              <button onClick={() => openEditProduct(p)} className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Edit product">
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button onClick={() => removeProduct(p)} className="p-1.5 rounded border border-red-200 dark:border-red-800 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30" aria-label="Delete product">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredProducts.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-xs text-slate-400">
                      No products found. Click "Add Product" or import a CSV to get started.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Inventory Batches */}
      {mode === 'inventory' && invSubTab === 'batches' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Batch No</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Expiry</th>
                  <th className="px-4 py-3 font-medium text-right">Purchase Rate</th>
                  <th className="px-4 py-3 font-medium text-right">Qty</th>
                  <th className="px-4 py-3 font-medium text-right">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.batches
                  .filter((b) => selectedBranchId === 'all' || b.branchId === selectedBranchId)
                  .filter((b) => {
                    const q = search.trim().toLowerCase();
                    if (!q) return true;
                    const p = snapshot.products.find((pr) => pr.id === b.productId);
                    return (
                      b.batchNumber.toLowerCase().includes(q) ||
                      (p?.name ?? '').toLowerCase().includes(q)
                    );
                  })
                  .map((bt) => {
                    const prod = snapshot.products.find((p) => p.id === bt.productId);
                    const br = snapshot.branches.find((b) => b.id === bt.branchId);
                    const du = daysUntil(bt.expiryDate);
                    const expTone = du === null ? 'slate' : du < 0 ? 'red' : du <= shop.expiryWarningDays ? 'amber' : 'emerald';
                    return (
                      <tr key={bt.id}>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700">
                              <ImageWithFallback src={prod?.imageUrl} alt={prod?.name ?? 'Product'} />
                            </div>
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {prod?.name ?? 'Unknown Product'}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">{bt.batchNumber}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{br?.code ?? '—'}</td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap">
                          {bt.expiryDate ? (
                            <StatusLabel tone={expTone} label={`${bt.expiryDate}${du !== null && du < 0 ? ' (Expired)' : du !== null && du <= shop.expiryWarningDays ? ` (${du}d)` : ''}`} />
                          ) : (
                            <span className="text-slate-400">N/A</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">{formatINR(bt.purchaseRate, false)}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                          <StatusLabel tone={bt.quantity <= 0 ? 'red' : 'emerald'} label={`${bt.quantity} ${prod?.unit ?? ''}`} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canManageInventory && (
                            <button
                              onClick={() => {
                                setAdjustBatchId(bt.id);
                                setAdjChange(0);
                                setAdjReason('');
                              }}
                              className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                            >
                              <ArrowUpDown className="w-3 h-3" />
                              Adjust
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Immutable Stock Movement Ledger */}
      {mode === 'inventory' && invSubTab === 'movements' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium text-right">Change</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.stockMovements.map((mv) => {
                  const prod = snapshot.products.find((p) => p.id === mv.productId);
                  const tone =
                    mv.qtyChange > 0 ? 'emerald' : mv.type === 'damaged_return' ? 'amber' : 'red';
                  return (
                    <tr key={mv.id}>
                      <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                        {formatDateTime(mv.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-mono uppercase">
                        <StatusLabel tone={tone} label={mv.type.replace(/_/g, ' ')} />
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                        {prod?.name ?? 'Product'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums">
                        {mv.qtyChange > 0 ? `+${mv.qtyChange}` : mv.qtyChange}{' '}
                        <span className="text-slate-400">({mv.previousQty}→{mv.newQty})</span>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 max-w-xs truncate">
                        {mv.reason || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{mv.actorName || 'Staff'}</td>
                    </tr>
                  );
                })}
                {snapshot.stockMovements.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                      No stock movements recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Product Add/Edit Modal */}
      <Modal open={prodModal} title={editingProd ? 'Edit Product' : 'Add Product'} onClose={() => setProdModal(false)} size="lg">
        <form onSubmit={saveProduct} onPaste={handleModalPaste} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Product Name" required>
              <input className={inputCls} value={pName} onChange={(e) => setPName(e.target.value)} placeholder="e.g., Kasturi Groundnut Oil 1L" required />
            </Field>
            <Field label="Brand">
              <input className={inputCls} value={pBrand} onChange={(e) => setPBrand(e.target.value)} placeholder="e.g., Kasturi, Amul, Aashirvaad" />
            </Field>
            <Field label="Category" required>
              <input className={inputCls} value={pCategory} onChange={(e) => setPCategory(e.target.value)} required />
            </Field>
            <Field label="Barcode">
              <input className={inputCls + ' font-mono'} value={pBarcode} onChange={(e) => setPBarcode(e.target.value)} placeholder="Optional EAN-13 for exact photo lookup" />
            </Field>
          </div>

          {/* Product Image Finder / Upload / Camera / Paste / URL / Presets */}
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-start gap-3.5">
              <div className="relative w-20 h-20 rounded-xl overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <ImageWithFallback src={pImageUrl} alt={pName || 'Product preview'} />
                {pImageUrl && (
                  <button
                    type="button"
                    onClick={() => setPImageUrl('')}
                    className="absolute top-1 right-1 p-0.5 rounded-full bg-slate-900/75 text-white hover:bg-red-600 transition-colors"
                    aria-label="Remove product image"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Product Image (Optional)
                  </div>
                  {(pBrand.trim() || pName.trim()) && (
                    <a
                      href={
                        imgWebUrl ||
                        `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(
                          `${[pBrand.trim(), pName.trim()].filter(Boolean).join(' ')} india product`
                        )}`
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      Search Web Images
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <input
                    ref={imgFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleProductImagePick(f);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={imgCameraRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleProductImagePick(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={imgSearching || (!pName.trim() && !pBrand.trim() && !pBarcode.trim())}
                    onClick={handleFindBrandPhotos}
                    className={btnPrimaryCls + ' text-xs py-1.5 px-2.5 min-h-[34px]'}
                  >
                    {imgSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    {imgSearching ? 'Searching…' : 'Find Brand Photo'}
                  </button>
                  <button
                    type="button"
                    disabled={pImgBusy}
                    onClick={() => imgFileRef.current?.click()}
                    className={btnSecondaryCls + ' text-xs py-1.5 px-2.5 min-h-[34px]'}
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    {pImgBusy ? 'Processing…' : 'Upload'}
                  </button>
                  <button
                    type="button"
                    disabled={pImgBusy}
                    onClick={() => imgCameraRef.current?.click()}
                    className={btnSecondaryCls + ' text-xs py-1.5 px-2.5 min-h-[34px]'}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Camera
                  </button>
                  <button
                    type="button"
                    disabled={pImgBusy}
                    onClick={handlePasteFromClipboard}
                    className={btnSecondaryCls + ' text-xs py-1.5 px-2.5 min-h-[34px]'}
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    Paste
                  </button>
                </div>
                <input
                  type="text"
                  className={inputCls + ' text-xs'}
                  value={pImageUrl.startsWith('data:image/') ? '' : pImageUrl}
                  onChange={(e) => setPImageUrl(e.target.value)}
                  placeholder={
                    pImageUrl.startsWith('data:image/')
                      ? 'Uploaded/pasted photo attached (paste URL here to replace)'
                      : 'Or paste an image URL (https://...) or press Ctrl+V with a copied photo'
                  }
                />
              </div>
            </div>

            {/* Catalog Photo Search Results */}
            {imgSearchDone && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    {imgResults.length > 0
                      ? imgExactBrand
                        ? 'Matching product photos — click one to apply:'
                        : 'No exact regional brand match yet — showing similar grocery photos:'
                      : 'No catalog match found for this brand yet.'}
                  </div>
                  <button
                    type="button"
                    onClick={resetImgLookup}
                    className="text-[10px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    Hide
                  </button>
                </div>
                {imgResults.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto pr-1">
                    {imgResults.map((cand) => {
                      const selected = pImageUrl === cand.imageUrl;
                      return (
                        <button
                          key={cand.imageUrl}
                          type="button"
                          onClick={() => {
                            setPImageUrl(cand.imageUrl);
                            onToast('success', 'Selected product photo — click Save Product to apply.');
                          }}
                          className={`group flex flex-col items-center gap-1 p-1.5 rounded-lg border text-left transition-colors ${
                            selected
                              ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500'
                          }`}
                        >
                          <div className="w-full h-16 rounded-md overflow-hidden bg-white flex items-center justify-center border border-slate-100 dark:border-slate-800">
                            <img
                              src={cand.imageUrl}
                              alt={cand.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain p-0.5"
                            />
                          </div>
                          <div className="w-full min-w-0">
                            <div className="text-[10px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {cand.brand || (cand.matchType === 'barcode' ? 'Exact Match' : 'Similar')}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">{cand.title}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
                {!imgExactBrand && (
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Tip: For local brands not in Open Food Facts, tap <strong>Search Web Images</strong>, copy the bottle/pack image, then click <strong>Paste</strong> (or press Ctrl+V) above.
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500">Quick category presets</div>
              <div className="flex flex-wrap gap-2">
                {PRODUCT_IMAGE_PRESETS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => setPImageUrl(preset.url)}
                    className={`flex items-center gap-1.5 pr-2.5 pl-1 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                      pImageUrl === preset.url
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-400'
                    }`}
                  >
                    <img
                      src={preset.url}
                      alt={preset.label}
                      className="w-6 h-6 rounded object-cover"
                    />
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[10px] text-slate-400">
              Uploaded or pasted photos are automatically resized &amp; compressed (JPEG thumbnail) for fast mobile loading.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Unit" required>
              <select className={inputCls} value={pUnit} onChange={(e) => setPUnit(e.target.value as ProductUnit)}>
                {(['piece', 'kg', 'gram', 'litre', 'packet', 'box'] as ProductUnit[]).map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </Field>
            <Field label="SKU Code">
              <input className={inputCls + ' font-mono'} value={pSku} onChange={(e) => setPSku(e.target.value)} />
            </Field>
            <Field label="Purchase Price (₹)" required>
              <input type="number" step="0.01" min={0} className={inputCls + ' font-mono'} value={pPurchase} onChange={(e) => setPPurchase(Number(e.target.value))} required />
            </Field>
            <Field label="Selling Price (₹)" required>
              <input type="number" step="0.01" min={0} className={inputCls + ' font-mono'} value={pSelling} onChange={(e) => setPSelling(Number(e.target.value))} required />
            </Field>
            <Field label="MRP (₹)">
              <input type="number" step="0.01" min={0} className={inputCls + ' font-mono'} value={pMrp} onChange={(e) => setPMrp(Number(e.target.value))} />
            </Field>
            <Field label="GST Rate (%)">
              <select className={inputCls + ' font-mono'} value={pGst} onChange={(e) => setPGst(Number(e.target.value))}>
                {[0, 5, 12, 18, 28].map((g) => (
                  <option key={g} value={g}>{g}%</option>
                ))}
              </select>
            </Field>
            <Field label="Minimum Stock Alert">
              <input type="number" min={0} className={inputCls + ' font-mono'} value={pMinStock} onChange={(e) => setPMinStock(Number(e.target.value))} />
            </Field>
            <Field label="Default Supplier">
              <select className={inputCls} value={pSupplier} onChange={(e) => setPSupplier(e.target.value)}>
                <option value="">None</option>
                {snapshot.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
          </div>

          {!editingProd && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <Field label="Opening Batch Qty">
                <input type="number" min={0} step="any" className={inputCls + ' font-mono'} value={pInitQty} onChange={(e) => setPInitQty(Number(e.target.value))} />
              </Field>
              <Field label="Batch Number">
                <input className={inputCls + ' font-mono'} value={pBatchNo} onChange={(e) => setPBatchNo(e.target.value)} />
              </Field>
              <Field label="Expiry Date">
                <input type="date" className={inputCls} value={pExpiry} onChange={(e) => setPExpiry(e.target.value)} />
              </Field>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setProdModal(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Save Product</button>
          </div>
        </form>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal open={Boolean(adjustBatchId)} title="Adjust Batch Stock" subtitle={adjustTarget ? `Batch ${adjustTarget.batchNumber} · Current Qty: ${adjustTarget.quantity}` : ''} onClose={() => setAdjustBatchId(null)} size="sm">
        <form onSubmit={submitAdjustment} className="space-y-4">
          <Field label="Quantity Delta (+/-)" required hint="Use negative number for shrinkage/spoilage, positive for found stock.">
            <input type="number" step="any" className={inputCls + ' font-mono'} value={adjChange} onChange={(e) => setAdjChange(Number(e.target.value))} required />
          </Field>
          <Field label="Adjustment Reason" required>
            <textarea rows={2} className={inputCls} value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g., Physical cycle count reconciliation" required />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjustBatchId(null)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" disabled={adjChange === 0 || adjReason.trim().length < 3} className={btnPrimaryCls}>Save Adjustment</button>
          </div>
        </form>
      </Modal>

      {/* Add Batch Modal */}
      <Modal open={newBatchOpen} title="Add Inventory Batch" onClose={() => setNewBatchOpen(false)} size="md">
        <form onSubmit={submitNewBatch} className="space-y-4">
          <Field label="Product" required>
            <select className={inputCls} value={nbProdId} onChange={(e) => setNbProdId(e.target.value)} required>
              {snapshot.products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Batch Number" required>
              <input className={inputCls + ' font-mono'} value={nbNumber} onChange={(e) => setNbNumber(e.target.value)} required />
            </Field>
            <Field label="Quantity" required>
              <input type="number" min={0.1} step="any" className={inputCls + ' font-mono'} value={nbQty} onChange={(e) => setNbQty(Number(e.target.value))} required />
            </Field>
            <Field label="Purchase Rate (₹)" required>
              <input type="number" min={0} step="0.01" className={inputCls + ' font-mono'} value={nbRate} onChange={(e) => setNbRate(Number(e.target.value))} required />
            </Field>
            <Field label="Expiry Date">
              <input type="date" className={inputCls} value={nbExpiry} onChange={(e) => setNbExpiry(e.target.value)} />
            </Field>
            <Field label="Mfg Date">
              <input type="date" className={inputCls} value={nbMfg} onChange={(e) => setNbMfg(e.target.value)} />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setNewBatchOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Create Batch</button>
          </div>
        </form>
      </Modal>

      <BarcodeScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} onDetected={(code) => setSearch(code)} />
    </div>
  );
}
