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
