import React, { useState } from 'react';
import { Store, ShieldCheck, ArrowRight, Sun, Moon, Globe, Sparkles, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import { LANGUAGES, t } from '../lib/i18n';
import type { LanguageCode, UserShopMembership } from '../lib/types';
import { btnPrimaryCls, btnSecondaryCls, Field, inputCls } from './ui/Primitives';

interface AuthOnboardingProps {
  user: User | null;
  memberships: UserShopMembership[];
  language: LanguageCode;
  theme: 'light' | 'dark';
  busy: boolean;
  onChangeLanguage: (lang: LanguageCode) => void;
  onToggleTheme: () => void;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onSelectShop: (shopId: string) => void;
  onCreateShop: (data: {
    shopName: string;
    gstin: string;
    phone: string;
    address: string;
    branchName: string;
    branchCode: string;
  }) => Promise<void>;
  onLaunchDemo: () => Promise<void>;
}

const HERO_IMG = '/src/assets/images/zynqo_store_hero_1797685682309.jpg';

export function AuthOnboarding({
  user,
  memberships,
  language,
  theme,
  busy,
  onChangeLanguage,
  onToggleTheme,
  onSignInGoogle,
  onSignOut,
  onSelectShop,
  onCreateShop,
  onLaunchDemo,
}: AuthOnboardingProps) {
  const [mode, setMode] = useState<'choose' | 'create'>('choose');
  const [shopName, setShopName] = useState('');
  const [gstin, setGstin] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [branchCode, setBranchCode] = useState('MAIN');
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (shopName.trim().length < 2) {
      setErr('Please enter a shop name (at least 2 characters).');
      return;
    }
    try {
      await onCreateShop({ shopName, gstin, phone, address, branchName, branchCode });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create shop.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top 3-zone bar */}
      <header className="flex items-center justify-between gap-6 px-5 sm:px-8 h-16 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="font-display text-xl font-bold tracking-tight text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
          ZYNQO
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-slate-400" />
            <select
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as LanguageCode)}
              aria-label="Select language"
              className="text-xs font-medium bg-transparent border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {LANGUAGES.filter((l) => l.ready).map((l) => (
                <option key={l.code} value={l.code} className="bg-white dark:bg-slate-900">
                  {l.nativeLabel}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={onToggleTheme}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Toggle light or dark mode"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          {user && (
            <button onClick={onSignOut} className={btnSecondaryCls + ' text-xs py-1.5 px-3 min-h-[36px]'}>
              <LogOut className="w-3.5 h-3.5" />
              {t(language, 'action.signOut')}
            </button>
          )}
        </div>
      </header>

      {/* Main 2-column editorial split */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left editorial hero image */}
        <div className="relative lg:col-span-7 min-h-[280px] lg:min-h-[calc(100vh-4rem)] overflow-hidden bg-slate-900">
          <img
            src={HERO_IMG}
            alt="Modern Indian neighborhood grocery store interior"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/15" />
          <div className="absolute bottom-0 left-0 right-0 p-6 sm:p-10 lg:p-12 text-white max-w-2xl space-y-3">
            <p className="text-xs font-medium tracking-wide text-emerald-300">
              India Retail · INR (₹) · GST Ready · Multi-Branch
            </p>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold leading-[1.1] tracking-tight text-balance">
              {t(language, 'auth.title')}
            </h1>
            <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-xl">
              {t(language, 'auth.subtitle')}
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
              <span>Atomic Bill Cancellation</span>
              <span aria-hidden="true">·</span>
              <span>Restockable vs Damaged Returns</span>
              <span aria-hidden="true">·</span>
              <span>English, தமிழ் &amp; हिन्दी</span>
            </div>
          </div>
        </div>

        {/* Right sign-in / workspace setup panel */}
        <div className="lg:col-span-5 flex flex-col justify-center p-6 sm:p-10 lg:p-12 bg-white dark:bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800">
          <div className="max-w-md w-full mx-auto space-y-6">
            {!user ? (
              <>
                <div className="space-y-2">
                  <h2 className="font-display text-2xl font-bold tracking-tight">
                    Sign in to ZYNQO
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Access your live grocery stores, employee workspaces, or launch an isolated demo store to explore every workflow.
                  </p>
                </div>

                <button
                  onClick={onSignInGoogle}
                  disabled={busy}
                  className={btnPrimaryCls + ' w-full py-3 text-sm font-semibold'}
                >
                  <ShieldCheck className="w-4 h-4" />
                  {busy ? 'Connecting...' : t(language, 'auth.signInGoogle')}
                </button>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs text-slate-500 dark:text-slate-400">
                  <p className="font-medium text-slate-700 dark:text-slate-300">Built for daily checkout &amp; owner control</p>
                  <div className="grid grid-cols-1 gap-2">
                    <div className="flex items-start gap-2">
                      <span className="text-emerald-700 dark:text-emerald-400 font-mono">01</span>
                      <span>Permission-guarded POS bill cancellation and sales returns with atomic batch stock restoration.</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-emerald-700 dark:text-emerald-400 font-mono">02</span>
                      <span>Strict shop &amp; branch data isolation with immutable audit trails for every financial change.</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-emerald-700 dark:text-emerald-400 font-mono">03</span>
                      <span>Cash register shift reconciliation, supplier payables, customer ledgers, and GST reports.</span>
                    </div>
                  </div>
                </div>
              </>
            ) : mode === 'choose' ? (
              <>
                <div className="space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Signed in as {user.email}
                  </p>
                  <h2 className="font-display text-2xl font-bold tracking-tight">
                    Select your workspace
                  </h2>
                </div>

                {memberships.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Your Shops
                    </p>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                      {memberships.map((m) => (
                        <button
                          key={m.shopId}
                          onClick={() => onSelectShop(m.shopId)}
                          className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {m.shopName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                              {m.role} · {m.isDemo ? 'Isolated Demo Workspace' : 'Live Store'}
                            </div>
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-3 pt-2">
                  <button
                    onClick={() => setMode('create')}
                    disabled={busy}
                    className={btnPrimaryCls + ' w-full py-2.5'}
                  >
                    <Store className="w-4 h-4" />
                    {t(language, 'auth.createShop')}
                  </button>
                  <button
                    onClick={onLaunchDemo}
                    disabled={busy}
                    className={btnSecondaryCls + ' w-full py-2.5'}
                  >
                    <Sparkles className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    {busy ? 'Setting up demo...' : t(language, 'auth.launchDemo')}
                  </button>
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
                    {t(language, 'auth.demoNotice')}
                  </p>
                </div>
              </>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1">
                  <h2 className="font-display text-2xl font-bold tracking-tight">
                    {t(language, 'auth.createShop')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Live store data is completely isolated from any demo workspace.
                  </p>
                </div>

                {err && (
                  <div className="px-3 py-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                    {err}
                  </div>
                )}

                <Field label="Shop Name" required>
                  <input
                    className={inputCls}
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="e.g., Annapoorna Super Market"
                    required
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Primary Branch" required>
                    <input
                      className={inputCls}
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label="Branch Code" required>
                    <input
                      className={inputCls + ' font-mono uppercase'}
                      value={branchCode}
                      onChange={(e) => setBranchCode(e.target.value.toUpperCase().slice(0, 12))}
                      required
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Phone">
                    <input
                      className={inputCls}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98400 00000"
                    />
                  </Field>
                  <Field label="GSTIN (Optional)">
                    <input
                      className={inputCls + ' font-mono uppercase'}
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value.toUpperCase())}
                      placeholder="33AABCU9603R1ZM"
                    />
                  </Field>
                </div>
                <Field label="Store Address">
                  <input
                    className={inputCls}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, Area, City, PIN"
                  />
                </Field>

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setMode('choose')}
                    className={btnSecondaryCls + ' flex-1'}
                  >
                    {t(language, 'action.cancel')}
                  </button>
                  <button type="submit" disabled={busy} className={btnPrimaryCls + ' flex-1'}>
                    {busy ? 'Creating...' : 'Create Store'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
