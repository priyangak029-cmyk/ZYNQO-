import express from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const firebaseConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
) as { projectId: string };

// Initialize Firebase Admin for ID token verification only (requires zero IAM roles)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

// Initialize server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '1mb' }));

// Request schema for permission-scoped AI Shop Assistant
const assistantRequestSchema = z.object({
  question: z.string().trim().min(2).max(1000),
  language: z.enum(['en', 'ta', 'hi']).default('en'),
  shopContext: z.object({
    shopName: z.string().max(160),
    branchScope: z.string().max(160),
    userRole: z.enum(['owner', 'manager', 'cashier', 'inventory']),
    permissions: z.record(z.string(), z.boolean()),
    todayRevenue: z.number().optional(),
    todayBills: z.number().optional(),
    todayGrossProfit: z.number().optional(),
    todayExpenses: z.number().optional(),
    todayNetProfit: z.number().optional(),
    monthRevenue: z.number().optional(),
    monthNetProfit: z.number().optional(),
    totalProducts: z.number().optional(),
    lowStockItems: z.array(z.object({
      name: z.string().max(120),
      qty: z.number(),
      min: z.number(),
      unit: z.string().max(24),
    })).max(30).optional(),
    outOfStockCount: z.number().optional(),
    expiringItems: z.array(z.object({
      name: z.string().max(120),
      batchNumber: z.string().max(64),
      expiryDate: z.string().max(20),
      qty: z.number(),
    })).max(30).optional(),
    topProducts: z.array(z.object({
      name: z.string().max(120),
      qtySold: z.number(),
      revenue: z.number(),
    })).max(15).optional(),
    branchComparison: z.array(z.object({
      branchName: z.string().max(120),
      revenue: z.number(),
      bills: z.number(),
    })).max(20).optional(),
    returnsSummary: z.object({
      count: z.number(),
      totalRefund: z.number(),
      cancelledCount: z.number(),
    }).optional(),
    customerDueTotal: z.number().optional(),
    supplierDueTotal: z.number().optional(),
  }),
});

// Verify Firebase ID Token middleware
async function requireFirebaseAuth(
  req: express.Request & { uid?: string; email?: string },
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to use the assistant.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.uid = decoded.uid;
    req.email = decoded.email;
    next();
  } catch (err) {
    console.error('Token verification failed:', err);
    res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/assistant', requireFirebaseAuth, async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Assistant service is not configured yet. Please add your Gemini API key in Settings > Secrets.',
      });
      return;
    }

    const parsed = assistantRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request payload for assistant.' });
      return;
    }

    const { question, language, shopContext } = parsed.data;
    const canSeeFinancials =
      shopContext.userRole === 'owner' ||
      shopContext.permissions.canViewReports === true;

    const langLabel = language === 'ta' ? 'Tamil' : language === 'hi' ? 'Hindi' : 'English';

    // Strip financial metrics server-side if caller's role is not permitted
    const authorizedSnapshot: Record<string, unknown> = {
      shopName: shopContext.shopName,
      branchScope: shopContext.branchScope,
      userRole: shopContext.userRole,
      totalProducts: shopContext.totalProducts,
      lowStockItems: shopContext.lowStockItems ?? [],
      outOfStockCount: shopContext.outOfStockCount ?? 0,
      expiringItems: shopContext.expiringItems ?? [],
    };

    if (canSeeFinancials) {
      authorizedSnapshot.todayRevenueINR = shopContext.todayRevenue;
      authorizedSnapshot.todayBills = shopContext.todayBills;
      authorizedSnapshot.todayGrossProfitINR = shopContext.todayGrossProfit;
      authorizedSnapshot.todayExpensesINR = shopContext.todayExpenses;
      authorizedSnapshot.todayNetProfitINR = shopContext.todayNetProfit;
      authorizedSnapshot.monthRevenueINR = shopContext.monthRevenue;
      authorizedSnapshot.monthNetProfitINR = shopContext.monthNetProfit;
      authorizedSnapshot.topProducts = shopContext.topProducts ?? [];
      authorizedSnapshot.branchComparison = shopContext.branchComparison ?? [];
      authorizedSnapshot.returnsSummary = shopContext.returnsSummary;
      authorizedSnapshot.customerDueTotalINR = shopContext.customerDueTotal;
      authorizedSnapshot.supplierDueTotalINR = shopContext.supplierDueTotal;
    }

    const systemInstruction = [
      'You are the ZYNQO Shop Assistant for an Indian grocery store management platform.',
      `Respond concisely and clearly in ${langLabel}.`,
      'Use ONLY the authorized live shop data JSON provided below. NEVER invent, estimate, or hallucinate sales figures, products, or profit numbers.',
      'Format currency in Indian Rupees (₹) with standard Indian grouping.',
      'When explaining profit, sales, or stock counts, briefly show the exact calculation formula using the provided numbers (for example: Net Profit = Gross Profit - Expenses).',
      'If the user asks for financial data (revenue, profit, dues, branch comparisons) and it is NOT present in the authorized snapshot, politely state that their current role does not have permission to view that data.',
      'Keep answers crisp, practical, and easy for a shop owner or staff member to read on a phone screen. Use clean plain formatting without markdown code fences.',
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: `Authorized shop snapshot:\n${JSON.stringify(authorizedSnapshot)}\n\nQuestion: ${question}`,
      store: false,
      generation_config: {
        thinking_level: 'low',
      },
    });

    const answer = interaction.output_text?.trim();
    if (!answer) {
      res.status(502).json({ error: 'The assistant returned an empty response. Please try again.' });
      return;
    }

    res.json({
      answer,
      restrictedToRole: shopContext.userRole,
      financialAccess: canSeeFinancials,
    });
  } catch (err: unknown) {
    console.error('Assistant error:', err);
    const status = (err as { status?: number })?.status;
    if (status === 403 || status === 400) {
      res.status(502).json({ error: 'Assistant API key error. Please check Settings > Secrets.' });
      return;
    }
    if (status === 429) {
      res.status(429).json({ error: 'Assistant rate limit reached. Please try again in a moment.' });
      return;
    }
    res.status(500).json({ error: 'Unable to reach the assistant right now. Please try again.' });
  }
});

// Request schema for real product photo lookup via Open Food Facts
const productImageLookupSchema = z.object({
  name: z.string().trim().max(160).optional().default(''),
  brand: z.string().trim().max(80).optional().default(''),
  barcode: z.string().trim().max(64).optional().default(''),
  category: z.string().trim().max(80).optional().default(''),
});

interface OffProduct {
  code?: string;
  product_name?: string;
  brands?: string;
  image_front_small_url?: string;
  image_front_url?: string;
}

export interface ProductImageCandidate {
  title: string;
  brand: string;
  barcode: string;
  imageUrl: string;
  matchType: 'barcode' | 'brand' | 'category';
}

const GROCERY_CATEGORY_TAGS: Array<{ keywords: string[]; tag: string }> = [
  { keywords: ['groundnut', 'peanut'], tag: 'groundnut-oils' },
  { keywords: ['mustard oil', 'kachi ghani'], tag: 'mustard-oils' },
  { keywords: ['sunflower'], tag: 'sunflower-oils' },
  { keywords: ['coconut oil'], tag: 'coconut-oils' },
  { keywords: ['gingelly', 'sesame oil', 'til oil'], tag: 'sesame-oils' },
  { keywords: ['olive oil'], tag: 'olive-oils' },
  { keywords: ['rice bran oil'], tag: 'rice-bran-oils' },
  { keywords: ['cooking oil', 'refined oil', 'oil'], tag: 'vegetable-oils' },
  { keywords: ['ghee'], tag: 'ghee' },
  { keywords: ['butter'], tag: 'butters' },
  { keywords: ['paneer'], tag: 'cheeses' },
  { keywords: ['curd', 'yogurt', 'dahi'], tag: 'yogurts' },
  { keywords: ['milk'], tag: 'milks' },
  { keywords: ['basmati', 'rice', 'ponni', 'sona masoori'], tag: 'rices' },
  { keywords: ['atta', 'maida', 'besan', 'flour', 'rava', 'sooji'], tag: 'flours' },
  { keywords: ['dal', 'lentil', 'moong', 'toor', 'urad', 'chana'], tag: 'lentils' },
  { keywords: ['salt'], tag: 'salts' },
  { keywords: ['sugar', 'jaggery'], tag: 'sugars' },
  { keywords: ['turmeric', 'masala', 'chilli', 'chili', 'coriander', 'pepper', 'spice', 'jeera', 'cumin'], tag: 'spices' },
  { keywords: ['noodle', 'maggi', 'vermicelli', 'pasta', 'semiya'], tag: 'noodles' },
  { keywords: ['biscuit', 'cookie', 'rusk', 'cracker'], tag: 'biscuits' },
  { keywords: ['tea', 'chai'], tag: 'teas' },
  { keywords: ['coffee'], tag: 'coffees' },
  { keywords: ['honey'], tag: 'honeys' },
  { keywords: ['jam'], tag: 'jams' },
  { keywords: ['ketchup', 'sauce'], tag: 'ketchups' },
  { keywords: ['juice'], tag: 'fruit-juices' },
  { keywords: ['chocolate'], tag: 'chocolates' },
  { keywords: ['chips', 'mixture', 'namkeen', 'snack', 'bhujia'], tag: 'snacks' },
];

function slugifyTag(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function isAllowedOffImageUrl(url: string): boolean {
  return (
    typeof url === 'string' &&
    url.startsWith('https://images.openfoodfacts.org/') &&
    url.length <= 500
  );
}

async function fetchJsonSafe(url: string): Promise<Record<string, unknown> | null> {
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'ZYNQO-Grocery-App/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

app.post('/api/product-image-lookup', requireFirebaseAuth, async (req, res) => {
  const parsed = productImageLookupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product lookup parameters.' });
    return;
  }

  const { name, brand, barcode, category } = parsed.data;
  const queryText = [brand, name].filter(Boolean).join(' ').trim() || category.trim();
  if (!queryText && !barcode) {
    res.status(400).json({ error: 'Enter a product name, brand, or barcode first.' });
    return;
  }

  const webSearchUrl = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(
    `${queryText || barcode} india product`.trim()
  )}`;

  const seenUrls = new Set<string>();
  const results: ProductImageCandidate[] = [];
  let exactBrandFound = false;

  const pushCandidate = (p: OffProduct, matchType: ProductImageCandidate['matchType']) => {
    const imgUrl = (p.image_front_small_url || p.image_front_url || '').trim();
    if (!isAllowedOffImageUrl(imgUrl) || seenUrls.has(imgUrl)) return;
    seenUrls.add(imgUrl);
    results.push({
      title: (p.product_name || 'Product').trim().slice(0, 120),
      brand: (p.brands || '').trim().slice(0, 80),
      barcode: (p.code || '').trim().slice(0, 64),
      imageUrl: imgUrl,
      matchType,
    });
  };

  // 1. Exact barcode match via Open Food Facts v2
  const cleanBarcode = barcode.replace(/\s+/g, '');
  if (/^\d{8,14}$/.test(cleanBarcode)) {
    const data = await fetchJsonSafe(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(cleanBarcode)}.json?fields=code,product_name,brands,image_front_small_url,image_front_url`
    );
    if (data && data.status === 1 && data.product && typeof data.product === 'object') {
      pushCandidate(data.product as OffProduct, 'barcode');
      exactBrandFound = results.length > 0;
    }
  }

  // Build search tokens for relevance ranking
  const nameTokens = `${brand} ${name}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  // 2. Brand tag search on Open Food Facts India
  const brandCandidate = brand.trim() || name.trim().split(/\s+/)[0] || '';
  const brandSlug = slugifyTag(brandCandidate);
  if (brandSlug.length >= 2 && results.length < 12) {
    const data = await fetchJsonSafe(
      `https://in.openfoodfacts.org/api/v2/search?brands_tags=${encodeURIComponent(brandSlug)}&page_size=24&fields=code,product_name,brands,image_front_small_url`
    );
    const list = Array.isArray(data?.products) ? (data.products as OffProduct[]) : [];
    const scored = list
      .filter((p) => isAllowedOffImageUrl(p.image_front_small_url || ''))
      .map((p) => {
        const hay = `${p.product_name || ''} ${p.brands || ''}`.toLowerCase();
        const score = nameTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        return { p, score };
      })
      .sort((a, b) => b.score - a.score);

    const strongMatches = nameTokens.length >= 2
      ? scored.filter((s) => s.score >= 2)
      : scored;
    if (strongMatches.length > 0) exactBrandFound = true;
    const toAdd = strongMatches.length > 0 ? strongMatches : scored.slice(0, 6);
    for (const item of toAdd) {
      if (results.length >= 12) break;
      pushCandidate(item.p, 'brand');
    }
  }

  // 3. Category tag fallback for regional brands not yet indexed by brand name
  const combinedLower = `${name} ${brand} ${category}`.toLowerCase();
  const matchedCat = GROCERY_CATEGORY_TAGS.find((entry) =>
    entry.keywords.some((kw) => combinedLower.includes(kw))
  );
  if (matchedCat && results.length < 10) {
    const data = await fetchJsonSafe(
      `https://in.openfoodfacts.org/api/v2/search?categories_tags_en=${encodeURIComponent(matchedCat.tag)}&page_size=12&fields=code,product_name,brands,image_front_small_url`
    );
    const list = Array.isArray(data?.products) ? (data.products as OffProduct[]) : [];
    for (const p of list) {
      if (results.length >= 12) break;
      pushCandidate(p, 'category');
    }
  }

  res.json({
    results,
    exactBrandFound,
    source: 'Open Food Facts',
    webSearchUrl,
  });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ZYNQO server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
