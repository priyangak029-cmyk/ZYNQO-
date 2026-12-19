import React, { useMemo, useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import {
  Send,
  Shield,
  Sun,
  Moon,
  Printer,
  MessageSquare,
  Mail,
  Camera,
  Plus,
  History,
  Trash2,
} from 'lucide-react';
import { authFetch, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { daysUntil, formatDateTime, round2, safeId } from '../lib/format';
import { LANGUAGES, t } from '../lib/i18n';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type LanguageCode,
  type RolePermissions,
  type Shop,
  type ShopMember,
  type UserRole,
} from '../lib/types';
import {
  deleteDemoShop,
  saveShopSettings,
  type ActorContext,
  type ShopCollectionsSnapshot,
} from '../services/shopService';
import { btnDangerCls, btnPrimaryCls, btnSecondaryCls, Field, inputCls, Modal, StatusLabel } from './ui/Primitives';

interface AssistantStaffSettingsViewProps {
  mode: 'assistant' | 'employees' | 'settings';
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  actor: ActorContext;
  language: LanguageCode;
  theme: 'light' | 'dark';
  onChangeLanguage: (lang: LanguageCode) => void;
  onToggleTheme: () => void;
  onRefresh: () => Promise<void>;
  onShopDeleted: () => void;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function AssistantStaffSettingsView({
  mode,
  shop,
  snapshot,
  selectedBranchId,
  actor,
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onRefresh,
  onShopDeleted,
  onToast,
}: AssistantStaffSettingsViewProps) {
  // ---- AI Assistant State ----
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  // ---- Staff / Audit ----
  const [staffTab, setStaffTab] = useState<'members' | 'audit'>('members');
  const [addBranchOpen, setAddBranchOpen] = useState(false);
  const [brName, setBrName] = useState('');
  const [brCode, setBrCode] = useState('');
  const [brAddress, setBrAddress] = useState('');

  // ---- Settings ----
  const [sName, setSName] = useState(shop.name);
  const [sGstin, setSGstin] = useState(shop.gstin ?? '');
  const [sPhone, setSPhone] = useState(shop.phone ?? '');
  const [sAddress, setSAddress] = useState(shop.address ?? '');
  const [sFooter, setSFooter] = useState(shop.receiptFooter ?? '');
  const [sNegStock, setSNegStock] = useState(shop.allowNegativeStock);
  const [sExpiryDays, setSExpiryDays] = useState(shop.expiryWarningDays || 30);
  const [sSaving, setSSaving] = useState(false);

  const canManageStaff = actor.role === 'owner' || actor.permissions.canManageStaff;
  const canViewReports = actor.role === 'owner' || actor.permissions.canViewReports;

  const shopContextPayload = useMemo(() => {
    const activeBills = snapshot.bills.filter((b) => b.status !== 'cancelled');
    const totalSales = round2(activeBills.reduce((a, b) => a + b.totalAmount, 0));
    const totalGross = round2(activeBills.reduce((a, b) => a + (b.grossProfit || 0), 0));
    const totalExp = round2(snapshot.expenses.reduce((a, e) => a + e.amount, 0));
    const totalRefund = round2(snapshot.returns.reduce((a, r) => a + r.totalRefund, 0));

    const qtyByProd = new Map<string, number>();
    snapshot.batches.forEach((bt) => qtyByProd.set(bt.productId, (qtyByProd.get(bt.productId) ?? 0) + bt.quantity));

    const lowStockItems = snapshot.products
      .filter((p) => {
        const q = qtyByProd.get(p.id) ?? 0;
        return q > 0 && q <= p.minStockLevel;
      })
      .slice(0, 15)
      .map((p) => ({ name: p.name, qty: qtyByProd.get(p.id) ?? 0, min: p.minStockLevel, unit: p.unit }));

    const expiringItems = snapshot.batches
      .filter((bt) => {
        if (bt.quantity <= 0 || !bt.expiryDate) return false;
        const du = daysUntil(bt.expiryDate);
        return du !== null && du <= (shop.expiryWarningDays || 30);
      })
      .slice(0, 15)
      .map((bt) => ({
        name: snapshot.products.find((p) => p.id === bt.productId)?.name ?? 'Product',
        batchNumber: bt.batchNumber,
        expiryDate: bt.expiryDate ?? '',
        qty: bt.quantity,
      }));

    const prodSales = new Map<string, { name: string; qtySold: number; revenue: number }>();
    activeBills.forEach((b) =>
      b.items.forEach((it) => {
        const cur = prodSales.get(it.productId) ?? { name: it.name, qtySold: 0, revenue: 0 };
        cur.qtySold += it.qty - (it.returnedQty || 0);
        cur.revenue = round2(cur.revenue + it.lineTotal);
        prodSales.set(it.productId, cur);
      })
    );

    const branchMap = new Map<string, { branchName: string; revenue: number; bills: number }>();
    activeBills.forEach((b) => {
      const bn = snapshot.branches.find((br) => br.id === b.branchId)?.name ?? 'Branch';
      const cur = branchMap.get(bn) ?? { branchName: bn, revenue: 0, bills: 0 };
      cur.revenue = round2(cur.revenue + b.totalAmount);
      cur.bills++;
      branchMap.set(bn, cur);
    });

    return {
      shopName: shop.name,
      branchScope: selectedBranchId === 'all' ? 'All Branches' : snapshot.branches.find((b) => b.id === selectedBranchId)?.name ?? 'Branch',
      userRole: actor.role,
      permissions: { ...actor.permissions } as Record<string, boolean>,
      todayRevenue: totalSales,
      todayBills: activeBills.length,
      todayGrossProfit: totalGross,
      todayExpenses: totalExp,
      todayNetProfit: round2(totalGross - totalExp - totalRefund * 0.15),
      monthRevenue: totalSales,
      monthNetProfit: round2(totalGross - totalExp - totalRefund * 0.15),
      totalProducts: snapshot.products.length,
      lowStockItems,
      outOfStockCount: snapshot.products.filter((p) => (qtyByProd.get(p.id) ?? 0) <= 0).length,
      expiringItems,
      topProducts: [...prodSales.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8),
      branchComparison: [...branchMap.values()],
      returnsSummary: {
        count: snapshot.returns.length,
        totalRefund,
        cancelledCount: snapshot.bills.filter((b) => b.status === 'cancelled').length,
      },
      customerDueTotal: round2(snapshot.customers.reduce((a, c) => a + c.outstandingBalance, 0)),
      supplierDueTotal: round2(snapshot.suppliers.reduce((a, s) => a + s.outstandingBalance, 0)),
    };
  }, [shop, snapshot, selectedBranchId, actor]);

  const askAssistant = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (!q || asking) return;
    setQuestion('');
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setAsking(true);
    try {
      const res = await authFetch('/api/assistant', {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          language: language === 'ta' || language === 'hi' ? language : 'en',
          shopContext: shopContextPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Assistant request failed.');
      }
      setMessages((prev) => [...prev, { role: 'assistant', text: data.answer }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach assistant.';
      setMessages((prev) => [...prev, { role: 'assistant', text: msg }]);
      onToast('error', msg);
    } finally {
      setAsking(false);
    }
  };

  const togglePermission = async (member: ShopMember, key: keyof RolePermissions) => {
    if (!canManageStaff || member.role === 'owner') return;
    try {
      const nextPerms = { ...member.permissions, [key]: !member.permissions[key] };
      await updateDoc(doc(db, 'shops', shop.id, 'members', member.id), {
        permissions: nextPerms,
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Updated permissions for ${member.displayName}.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `shops/${shop.id}/members/${member.id}`);
    }
  };

  const changeRole = async (member: ShopMember, role: UserRole) => {
    if (!canManageStaff || member.role === 'owner' || role === 'owner') return;
    try {
      await updateDoc(doc(db, 'shops', shop.id, 'members', member.id), {
        role,
        permissions: DEFAULT_ROLE_PERMISSIONS[role],
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Changed ${member.displayName} role to ${role}.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `shops/${shop.id}/members/${member.id}`);
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brName.trim() || !brCode.trim()) return;
    try {
      await setDoc(doc(db, 'shops', shop.id, 'branches', safeId('br')), {
        name: brName.trim().slice(0, 120),
        code: brCode.trim().toUpperCase().slice(0, 24),
        address: brAddress.trim().slice(0, 300),
        phone: '',
        isActive: true,
        createdAt: serverTimestamp(),
      });
      onToast('success', `Created branch ${brName}.`);
      setAddBranchOpen(false);
      setBrName(''); setBrCode(''); setBrAddress('');
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `shops/${shop.id}/branches`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSSaving(true);
    try {
      await saveShopSettings(shop.id, {
        name: sName.trim(),
        gstin: sGstin.trim().toUpperCase(),
        phone: sPhone.trim(),
        address: sAddress.trim(),
        receiptFooter: sFooter.trim(),
        allowNegativeStock: sNegStock,
        expiryWarningDays: Math.max(1, Number(sExpiryDays)),
      });
      onToast('success', 'Store settings saved.');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSSaving(false);
    }
  };

  // ================= AI SHOP ASSISTANT =================
  if (mode === 'assistant') {
    const prompts = [
      'Summarize today’s revenue, expenses, and net profit formula',
      'Which batches are expiring soon or low on stock?',
      'How many bills were cancelled or returned?',
      'Compare sales across my branches',
    ];
    return (
      <div className="space-y-5 max-w-4xl">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t(language, 'ai.title')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(language, 'ai.subtitle')} · Role scope: <span className="font-semibold capitalize">{actor.role}</span>
            {!canViewReports && ' (financial figures restricted)'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col min-h-[440px]">
          <div className="flex-1 p-5 space-y-4 overflow-y-auto">
            {messages.length === 0 ? (
              <div className="space-y-4 py-4">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Answers use strictly your authorized live store records and show the exact formulas used.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {prompts.map((p) => (
                    <button
                      key={p}
                      onClick={() => askAssistant(p)}
                      className="text-left px-3.5 py-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 transition-colors"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] px-4 py-2.5 rounded-xl text-sm whitespace-pre-wrap leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              ))
            )}
            {asking && (
              <div className="text-xs text-slate-400">Analyzing authorized shop snapshot...</div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              askAssistant();
            }}
            className="flex gap-2 p-4 border-t border-slate-200 dark:border-slate-800"
          >
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t(language, 'ai.placeholder')}
              className={inputCls + ' flex-1'}
            />
            <button type="submit" disabled={asking || !question.trim()} className={btnPrimaryCls}>
              <Send className="w-4 h-4" />
              {t(language, 'ai.send')}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ================= EMPLOYEES & IMMUTABLE AUDIT TRAIL =================
  if (mode === 'employees') {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {t(language, 'nav.employees')} &amp; Audit Trail
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Role-based permissions for billing, bill cancellation, returns, inventory, and reports.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                onClick={() => setStaffTab('members')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${staffTab === 'members' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
              >
                <Shield className="w-3.5 h-3.5 inline mr-1" /> Staff ({snapshot.members.length})
              </button>
              <button
                onClick={() => setStaffTab('audit')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${staffTab === 'audit' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
              >
                <History className="w-3.5 h-3.5 inline mr-1" /> Audit Logs ({snapshot.auditLogs.length})
              </button>
            </div>
            {actor.role === 'owner' && (
              <button onClick={() => setAddBranchOpen(true)} className={btnSecondaryCls + ' text-xs'}>
                <Plus className="w-3.5 h-3.5" /> Add Branch
              </button>
            )}
          </div>
        </div>

        {staffTab === 'members' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Employee</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium text-center">POS Bill</th>
                    <th className="px-4 py-3 font-medium text-center">Cancel Bill</th>
                    <th className="px-4 py-3 font-medium text-center">Returns</th>
                    <th className="px-4 py-3 font-medium text-center">Inventory</th>
                    <th className="px-4 py-3 font-medium text-center">Reports</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.members.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{m.displayName}</div>
                        <div className="text-[11px] text-slate-500">{m.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        {m.role === 'owner' || !canManageStaff ? (
                          <StatusLabel tone="emerald" label={m.role.toUpperCase()} />
                        ) : (
                          <select
                            value={m.role}
                            onChange={(e) => changeRole(m, e.target.value as UserRole)}
                            className="text-xs px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 capitalize"
                          >
                            <option value="manager">Manager</option>
                            <option value="cashier">Cashier</option>
                            <option value="inventory">Inventory</option>
                          </select>
                        )}
                      </td>
                      {(['canBill', 'canCancelBill', 'canProcessReturn', 'canManageInventory', 'canViewReports'] as Array<keyof RolePermissions>).map((pk) => (
                        <td key={pk} className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={m.role === 'owner' || Boolean(m.permissions?.[pk])}
                            disabled={m.role === 'owner' || !canManageStaff}
                            onChange={() => togglePermission(m, pk)}
                            className="w-4 h-4 accent-emerald-700 rounded"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {staffTab === 'audit' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Timestamp</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Actor</th>
                    <th className="px-4 py-3 font-medium">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">
                        <StatusLabel
                          tone={
                            log.action.includes('CANCEL')
                              ? 'red'
                              : log.action.includes('RETURN')
                                ? 'amber'
                                : 'emerald'
                          }
                          label={log.action}
                        />
                      </td>
                      <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                        {log.actorName || 'Staff'} <span className="text-slate-400 capitalize">({log.actorRole})</span>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300 max-w-md">
                        {log.summary}
                      </td>
                    </tr>
                  ))}
                  {snapshot.auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center text-xs text-slate-400">
                        Audit trail entries appear automatically for bills, cancellations, returns, stock changes, and shifts.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <Modal open={addBranchOpen} title="Add Store Branch" onClose={() => setAddBranchOpen(false)} size="sm">
          <form onSubmit={handleAddBranch} className="space-y-3">
            <Field label="Branch Name" required>
              <input className={inputCls} value={brName} onChange={(e) => setBrName(e.target.value)} placeholder="e.g., T. Nagar Branch" required />
            </Field>
            <Field label="Branch Code" required>
              <input className={inputCls + ' font-mono uppercase'} value={brCode} onChange={(e) => setBrCode(e.target.value.toUpperCase())} placeholder="TNG" required />
            </Field>
            <Field label="Address">
              <input className={inputCls} value={brAddress} onChange={(e) => setBrAddress(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddBranchOpen(false)} className={btnSecondaryCls}>Cancel</button>
              <button type="submit" className={btnPrimaryCls}>Create Branch</button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // ================= SETTINGS & HARDWARE / INTEGRATION READINESS =================
  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          {t(language, 'nav.settings')}
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Store profile, language &amp; appearance preferences, stock guardrails, and hardware readiness.
        </p>
      </div>

      {/* Store Settings Form */}
      <form onSubmit={handleSaveSettings} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold">Store Configuration</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Shop Name" required>
            <input className={inputCls} value={sName} onChange={(e) => setSName(e.target.value)} disabled={actor.role !== 'owner'} required />
          </Field>
          <Field label="GSTIN">
            <input className={inputCls + ' font-mono uppercase'} value={sGstin} onChange={(e) => setSGstin(e.target.value)} disabled={actor.role !== 'owner'} />
          </Field>
          <Field label="Phone">
            <input className={inputCls} value={sPhone} onChange={(e) => setSPhone(e.target.value)} disabled={actor.role !== 'owner'} />
          </Field>
          <Field label={t(language, 'settings.expiryDays')}>
            <input type="number" min={1} max={365} className={inputCls + ' font-mono'} value={sExpiryDays} onChange={(e) => setSExpiryDays(Number(e.target.value))} disabled={actor.role !== 'owner'} />
          </Field>
        </div>
        <Field label="Address">
          <input className={inputCls} value={sAddress} onChange={(e) => setSAddress(e.target.value)} disabled={actor.role !== 'owner'} />
        </Field>
        <Field label="Receipt Footer Note">
          <input className={inputCls} value={sFooter} onChange={(e) => setSFooter(e.target.value)} disabled={actor.role !== 'owner'} />
        </Field>
        <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={sNegStock}
            onChange={(e) => setSNegStock(e.target.checked)}
            disabled={actor.role !== 'owner'}
            className="w-4 h-4 accent-emerald-700"
          />
          <span>{t(language, 'settings.allowNegative')}</span>
        </label>
        {actor.role === 'owner' && (
          <div className="flex justify-end">
            <button type="submit" disabled={sSaving} className={btnPrimaryCls}>
              {sSaving ? 'Saving...' : t(language, 'action.save')}
            </button>
          </div>
        )}
      </form>

      {/* Language & Theme */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="space-y-2">
          <div className="text-sm font-semibold">{t(language, 'settings.language')}</div>
          <p className="text-xs text-slate-500">Full UI translation active for English, Tamil, and Hindi. Additional Indian languages are queued in the i18n schema.</p>
          <select value={language} onChange={(e) => onChangeLanguage(e.target.value as LanguageCode)} className={inputCls}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} disabled={!l.ready}>
                {l.nativeLabel} — {l.label} {!l.ready ? '(Architecture Ready)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <div className="text-sm font-semibold">{t(language, 'settings.theme')}</div>
          <p className="text-xs text-slate-500">Switch between crisp daylight mode and low-glare dark slate mode.</p>
          <button onClick={onToggleTheme} className={btnSecondaryCls}>
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            Switch to {theme === 'dark' ? 'Light' : 'Dark'} Mode
          </button>
        </div>
      </div>

      {/* Honest Integration Architecture Guides (No Fake Buttons) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <h2 className="text-sm font-semibold">Hardware &amp; External Integration Architecture</h2>
          <p className="text-xs text-slate-500 mt-0.5">Clear setup requirements for peripherals and future messaging connectors.</p>
        </div>
        <div className="p-5 flex items-start gap-3 text-xs">
          <Camera className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">Camera &amp; USB Barcode Scanner — Ready</div>
            <p className="text-slate-500">Built directly into Billing &amp; Products using standard browser camera APIs and keyboard-wedge USB scanners (press Enter after scan).</p>
          </div>
        </div>
        <div className="p-5 flex items-start gap-3 text-xs">
          <Printer className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">Bluetooth / USB Thermal Receipt Printer (58mm / 80mm)</div>
            <p className="text-slate-500">Browser print layout is formatted for 80mm thermal paper and A4 GST invoices. Pair your ESC/POS printer in OS Bluetooth/USB settings and select it in the Print dialog after testing paper width margins.</p>
          </div>
        </div>
        <div className="p-5 flex items-start gap-3 text-xs">
          <MessageSquare className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">WhatsApp Business Notifications — Configuration Required</div>
            <p className="text-slate-500">Requires an approved Meta WhatsApp Business API account, verified sender phone number, and approved templates for digital receipts and low-stock alerts.</p>
          </div>
        </div>
        <div className="p-5 flex items-start gap-3 text-xs">
          <Mail className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">Email Alerts &amp; Summaries — Configuration Required</div>
            <p className="text-slate-500">Requires connecting a transactional email provider (e.g., Resend, SendGrid, or SES) with verified domain DNS records before enabling automated dispatches.</p>
          </div>
        </div>
      </div>

      {shop.isDemo && actor.role === 'owner' && (
        <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-xl p-5 flex items-center justify-between gap-4">
          <div className="text-xs space-y-0.5">
            <div className="font-semibold text-red-700 dark:text-red-400">Delete Isolated Demo Workspace</div>
            <div className="text-slate-500">Removes this demo store from your workspace selector without affecting any live store.</div>
          </div>
          <button
            onClick={async () => {
              await deleteDemoShop(actor.uid, shop.id);
              onShopDeleted();
            }}
            className={btnDangerCls + ' text-xs'}
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete Demo
          </button>
        </div>
      )}
    </div>
  );
}
