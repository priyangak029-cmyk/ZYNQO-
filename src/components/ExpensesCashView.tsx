import React, { useMemo, useState } from 'react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { Plus, Wallet, ArrowDownCircle, ArrowUpCircle } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatDateTime, formatINR, round2, safeId, todayISO } from '../lib/format';
import { t } from '../lib/i18n';
import type { Expense, LanguageCode, Shop } from '../lib/types';
import {
  closeShiftAtomic,
  openShiftAtomic,
  updateShiftCashEventAtomic,
  type ActorContext,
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

interface ExpensesCashViewProps {
  shop: Shop;
  snapshot: ShopCollectionsSnapshot;
  selectedBranchId: string;
  actor: ActorContext;
  language: LanguageCode;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function ExpensesCashView({
  shop,
  snapshot,
  selectedBranchId,
  actor,
  language,
  onRefresh,
  onToast,
}: ExpensesCashViewProps) {
  const activeBranchId = selectedBranchId === 'all' ? snapshot.branches[0]?.id ?? '' : selectedBranchId;
  const canManageExpenses = actor.role === 'owner' || actor.permissions.canManageExpenses;
  const canBill = actor.role === 'owner' || actor.permissions.canBill;

  const [tab, setTab] = useState<'expenses' | 'shifts'>('expenses');

  // Expense form
  const [expModal, setExpModal] = useState(false);
  const [eCat, setECat] = useState<Expense['category']>('rent');
  const [eTitle, setETitle] = useState('');
  const [eAmount, setEAmount] = useState(0);
  const [eMethod, setEMethod] = useState<Expense['paymentMethod']>('upi');
  const [eDate, setEDate] = useState(todayISO());
  const [eVendor, setEVendor] = useState('');
  const [eNotes, setENotes] = useState('');
  const [eReceiptName, setEReceiptName] = useState('');

  // Shift modals
  const [openModal, setOpenModal] = useState(false);
  const [openingBal, setOpeningBal] = useState(2000);
  const [closeModal, setCloseModal] = useState(false);
  const [actualClosing, setActualClosing] = useState(0);
  const [closeNotes, setCloseNotes] = useState('');
  const [cashEventModal, setCashEventModal] = useState<'deposit' | 'withdrawal' | null>(null);
  const [eventAmt, setEventAmt] = useState(0);
  const [eventNote, setEventNote] = useState('');

  const filteredExpenses = useMemo(
    () => snapshot.expenses.filter((e) => selectedBranchId === 'all' || e.branchId === selectedBranchId),
    [snapshot.expenses, selectedBranchId]
  );

  const totalExpenses = useMemo(
    () => round2(filteredExpenses.reduce((a, b) => a + Number(b.amount || 0), 0)),
    [filteredExpenses]
  );

  const activeShift = useMemo(
    () => snapshot.shifts.find((s) => s.branchId === activeBranchId && s.status === 'open'),
    [snapshot.shifts, activeBranchId]
  );

  const expectedClosing = useMemo(() => {
    if (!activeShift) return 0;
    return round2(
      Number(activeShift.openingBalance || 0) +
        Number(activeShift.cashSales || 0) +
        Number(activeShift.cashDeposits || 0) -
        Number(activeShift.cashRefunds || 0) -
        Number(activeShift.cashWithdrawals || 0)
    );
  }, [activeShift]);

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eTitle.trim() || eAmount <= 0 || !activeBranchId) return;
    try {
      await setDoc(doc(db, 'shops', shop.id, 'expenses', safeId('exp')), {
        category: eCat,
        title: eTitle.trim().slice(0, 160),
        amount: round2(Number(eAmount)),
        paymentMethod: eMethod,
        branchId: activeBranchId,
        expenseDate: eDate,
        vendor: eVendor.trim().slice(0, 140),
        notes: eNotes.trim().slice(0, 400),
        receiptName: eReceiptName.slice(0, 160),
        recordedByUid: actor.uid,
        recordedByName: actor.name.slice(0, 120),
        createdAt: serverTimestamp(),
      });
      onToast('success', `Recorded expense: ${eTitle} (${formatINR(eAmount)}).`);
      setExpModal(false);
      setETitle(''); setEAmount(0); setEVendor(''); setENotes(''); setEReceiptName('');
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `shops/${shop.id}/expenses`);
    }
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await openShiftAtomic({
        shopId: shop.id,
        branchId: activeBranchId,
        openingBalance: Math.max(0, Number(openingBal)),
        actor,
      });
      onToast('success', `Register shift opened with ${formatINR(openingBal)}.`);
      setOpenModal(false);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not open shift.');
    }
  };

  const handleCashEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || !cashEventModal || eventAmt <= 0) return;
    try {
      await updateShiftCashEventAtomic({
        shopId: shop.id,
        shiftId: activeShift.id,
        type: cashEventModal,
        amount: Number(eventAmt),
        note: eventNote.trim() || `Manual ${cashEventModal}`,
        actor,
      });
      onToast('success', `Recorded cash ${cashEventModal} of ${formatINR(eventAmt)}.`);
      setCashEventModal(null);
      setEventAmt(0);
      setEventNote('');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Cash update failed.');
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    try {
      const res = await closeShiftAtomic({
        shopId: shop.id,
        shiftId: activeShift.id,
        actualClosing: Math.max(0, Number(actualClosing)),
        notes: closeNotes,
        actor,
      });
      onToast(
        res.discrepancy === 0 ? 'success' : 'info',
        `Shift closed. Expected ${formatINR(res.expectedClosing)}, Discrepancy ${formatINR(res.discrepancy)}.`
      );
      setCloseModal(false);
      setCloseNotes('');
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not close shift.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t(language, 'nav.expenses')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Expenses stay separate from sales revenue and are deducted from gross profit for accurate net profit.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              onClick={() => setTab('expenses')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'expenses' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              Expenses ({formatINR(totalExpenses, false)})
            </button>
            <button
              onClick={() => setTab('shifts')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'shifts' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              Cash Register Shifts
            </button>
          </div>
          {tab === 'expenses' && canManageExpenses && (
            <button onClick={() => setExpModal(true)} className={btnPrimaryCls + ' text-xs'}>
              <Plus className="w-4 h-4" />
              {t(language, 'exp.addExpense')}
            </button>
          )}
        </div>
      </div>

      {/* EXPENSES TAB */}
      {tab === 'expenses' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Title / Vendor</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium">Receipt</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id}>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{exp.expenseDate}</td>
                    <td className="px-4 py-3 text-xs font-medium capitalize text-slate-700 dark:text-slate-300">{exp.category}</td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{exp.title}</div>
                      {exp.vendor && <div className="text-[11px] text-slate-400">{exp.vendor}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono uppercase text-slate-500">{exp.paymentMethod}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{exp.receiptName || '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-right tabular-nums text-red-700 dark:text-red-400">
                      {formatINR(exp.amount)}
                    </td>
                  </tr>
                ))}
                {filteredExpenses.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                      No operational expenses recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CASH REGISTER SHIFTS TAB */}
      {tab === 'shifts' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  {activeShift ? 'Active Register Shift' : 'Register Currently Closed'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeShift
                    ? `Opened by ${activeShift.cashierName} at ${formatDateTime(activeShift.openedAt)}`
                    : 'Open a shift before taking cash sales so closing drawer balance reconciles automatically.'}
                </p>
              </div>
              {canBill && (
                <div className="flex flex-wrap gap-2">
                  {!activeShift ? (
                    <button onClick={() => setOpenModal(true)} className={btnPrimaryCls + ' text-xs'}>
                      {t(language, 'exp.openShift')}
                    </button>
                  ) : (
                    <>
                      <button onClick={() => setCashEventModal('deposit')} className={btnSecondaryCls + ' text-xs'}>
                        <ArrowDownCircle className="w-3.5 h-3.5 text-emerald-600" />
                        {t(language, 'exp.cashIn')}
                      </button>
                      <button onClick={() => setCashEventModal('withdrawal')} className={btnSecondaryCls + ' text-xs'}>
                        <ArrowUpCircle className="w-3.5 h-3.5 text-red-600" />
                        {t(language, 'exp.cashOut')}
                      </button>
                      <button
                        onClick={() => {
                          setActualClosing(expectedClosing);
                          setCloseModal(true);
                        }}
                        className={btnPrimaryCls + ' text-xs'}
                      >
                        {t(language, 'exp.closeShift')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {activeShift && (
              <div className="grid grid-cols-2 sm:grid-cols-5 border border-slate-200 dark:border-slate-800 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
                {[
                  ['Opening', activeShift.openingBalance],
                  ['Cash Sales (+)', activeShift.cashSales],
                  ['Deposits (+)', activeShift.cashDeposits],
                  ['Refunds / Out (−)', round2(activeShift.cashRefunds + activeShift.cashWithdrawals)],
                  ['Expected Closing', expectedClosing],
                ].map(([label, val]) => (
                  <div key={String(label)} className="p-3.5">
                    <div className="text-[11px] text-slate-500">{label}</div>
                    <div className="font-mono text-base font-semibold tabular-nums mt-0.5">
                      {formatINR(Number(val))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
              Shift Reconciliation History
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Cashier</th>
                    <th className="px-4 py-2.5 font-medium">Opened / Closed</th>
                    <th className="px-4 py-2.5 font-medium text-right">Opening</th>
                    <th className="px-4 py-2.5 font-medium text-right">Expected</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actual</th>
                    <th className="px-4 py-2.5 font-medium text-right">Variance</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.shifts.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 text-xs font-medium">{s.cashierName || 'Staff'}</td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        {formatDateTime(s.openedAt)}
                        {s.closedAt && <div>→ {formatDateTime(s.closedAt)}</div>}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">{formatINR(s.openingBalance)}</td>
                      <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">{s.expectedClosing !== undefined ? formatINR(s.expectedClosing) : '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">{s.actualClosing !== undefined ? formatINR(s.actualClosing) : '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-right tabular-nums">
                        {s.discrepancy !== undefined ? (
                          <StatusLabel
                            tone={Math.abs(s.discrepancy) < 0.01 ? 'emerald' : 'red'}
                            label={formatINR(s.discrepancy)}
                          />
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel tone={s.status === 'open' ? 'emerald' : 'slate'} label={s.status === 'open' ? 'Open' : 'Closed'} />
                      </td>
                    </tr>
                  ))}
                  {snapshot.shifts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">No shifts recorded yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Expense Modal */}
      <Modal open={expModal} title="Record Operational Expense" onClose={() => setExpModal(false)}>
        <form onSubmit={submitExpense} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category" required>
              <select className={inputCls} value={eCat} onChange={(e) => setECat(e.target.value as Expense['category'])}>
                {(['rent', 'electricity', 'salary', 'transport', 'maintenance', 'packaging', 'other'] as Expense['category'][]).map((c) => (
                  <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                ))}
              </select>
            </Field>
            <Field label="Date" required>
              <input type="date" className={inputCls} value={eDate} onChange={(e) => setEDate(e.target.value)} required />
            </Field>
          </div>
          <Field label="Expense Title" required>
            <input className={inputCls} value={eTitle} onChange={(e) => setETitle(e.target.value)} placeholder="e.g., Shop Rent — December" required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (₹)" required>
              <input type="number" step="0.01" min={0.01} className={inputCls + ' font-mono'} value={eAmount} onChange={(e) => setEAmount(Number(e.target.value))} required />
            </Field>
            <Field label="Payment Mode">
              <select className={inputCls} value={eMethod} onChange={(e) => setEMethod(e.target.value as Expense['paymentMethod'])}>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank Transfer</option>
                <option value="card">Card</option>
              </select>
            </Field>
          </div>
          <Field label="Vendor / Payee">
            <input className={inputCls} value={eVendor} onChange={(e) => setEVendor(e.target.value)} />
          </Field>
          <Field label="Attach Receipt Filename (optional)">
            <input
              type="file"
              accept="image/*,.pdf"
              onChange={(e) => setEReceiptName(e.target.files?.[0]?.name ?? '')}
              className="text-xs text-slate-600 dark:text-slate-300"
            />
          </Field>
          <Field label="Notes">
            <input className={inputCls} value={eNotes} onChange={(e) => setENotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setExpModal(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Save Expense</button>
          </div>
        </form>
      </Modal>

      {/* Open Shift Modal */}
      <Modal open={openModal} title="Open Cash Register Shift" onClose={() => setOpenModal(false)} size="sm">
        <form onSubmit={handleOpenShift} className="space-y-4">
          <Field label="Opening Cash Float (₹)" required>
            <input type="number" min={0} step="0.01" className={inputCls + ' font-mono'} value={openingBal} onChange={(e) => setOpeningBal(Number(e.target.value))} required />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpenModal(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Open Shift</button>
          </div>
        </form>
      </Modal>

      {/* Cash Event Modal */}
      <Modal open={Boolean(cashEventModal)} title={cashEventModal === 'deposit' ? 'Record Cash Deposit' : 'Record Cash Withdrawal'} onClose={() => setCashEventModal(null)} size="sm">
        <form onSubmit={handleCashEvent} className="space-y-4">
          <Field label="Amount (₹)" required>
            <input type="number" min={0.01} step="0.01" className={inputCls + ' font-mono'} value={eventAmt} onChange={(e) => setEventAmt(Number(e.target.value))} required />
          </Field>
          <Field label="Note" required>
            <input className={inputCls} value={eventNote} onChange={(e) => setEventNote(e.target.value)} placeholder="e.g., Added small change notes" required />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCashEventModal(null)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Save Entry</button>
          </div>
        </form>
      </Modal>

      {/* Close Shift Modal */}
      <Modal open={closeModal} title="Close & Reconcile Shift" subtitle={`Expected Drawer Cash: ${formatINR(expectedClosing)}`} onClose={() => setCloseModal(false)} size="sm">
        <form onSubmit={handleCloseShift} className="space-y-4">
          <Field label="Actual Counted Cash (₹)" required>
            <input type="number" min={0} step="0.01" className={inputCls + ' font-mono'} value={actualClosing} onChange={(e) => setActualClosing(Number(e.target.value))} required />
          </Field>
          <div className="text-xs font-mono">
            Discrepancy: <span className={round2(actualClosing - expectedClosing) === 0 ? 'text-emerald-700' : 'text-red-700 font-semibold'}>{formatINR(round2(actualClosing - expectedClosing))}</span>
          </div>
          <Field label="Closing Notes">
            <textarea rows={2} className={inputCls} value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCloseModal(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Close Register</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
