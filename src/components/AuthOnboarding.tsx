import React, { useState } from 'react';
import {
  Store,
  ShieldCheck,
  ArrowRight,
  Sun,
  Moon,
  Globe,
  Sparkles,
  LogOut,
  Users,
  Mail,
  Check,
  X,
  RefreshCw,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { LANGUAGES, t } from '../lib/i18n';
import type { LanguageCode, StaffInvite, UserShopMembership } from '../lib/types';
import { btnPrimaryCls, btnSecondaryCls, Field, inputCls, StatusLabel } from './ui/Primitives';

interface AuthOnboardingProps {
  user: User | null;
  memberships: UserShopMembership[];
  pendingInvites: StaffInvite[];
  language: LanguageCode;
  theme: 'light' | 'dark';
  busy: boolean;
  onChangeLanguage: (lang: LanguageCode) => void;
  onToggleTheme: () => void;
  onSignInGoogle: () => void;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onEmailSignUp: (name: string, email: string, password: string) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onResendVerification: () => Promise<void>;
  onRefreshUser: () => Promise<void>;
  onSignOut: () => void;
  onSelectShop: (shopId: string) => void;
  onAcceptInvite: (invite: StaffInvite) => Promise<void>;
  onDeclineInvite: (invite: StaffInvite) => Promise<void>;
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
  pendingInvites,
  language,
  theme,
  busy,
  onChangeLanguage,
  onToggleTheme,
  onSignInGoogle,
  onEmailSignIn,
  onEmailSignUp,
  onResetPassword,
  onResendVerification,
  onRefreshUser,
  onSignOut,
  onSelectShop,
  onAcceptInvite,
  onDeclineInvite,
  onCreateShop,
  onLaunchDemo,
}: AuthOnboardingProps) {
  const [loginPersona, setLoginPersona] = useState<'owner' | 'employee'>('owner');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMsg, setAuthMsg] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const [mode, setMode] = useState<'choose' | 'create'>('choose');
  const [shopName, setShopName] = useState('');
  const [gstin, setGstin] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [branchCode, setBranchCode] = useState('MAIN');
  const [err, setErr] = useState<string | null>(null);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    try {
      if (emailMode === 'reset') {
        await onResetPassword(email);
        setAuthMsg({ type: 'info', text: 'Password reset link sent. Check your inbox.' });
        return;
      }
      if (emailMode === 'signup') {
        await onEmailSignUp(fullName, email, password);
        setAuthMsg({
          type: 'info',
          text: 'Account created! Please verify your email from the link sent to your inbox.',
        });
        return;
      }
      await onEmailSignIn(email, password);
    } catch (e) {
      setAuthMsg({
        type: 'error',
        text: e instanceof Error ? e.message : 'Authentication failed.',
      });
    }
  };

  const handleSubmitShop = async (e: React.FormEvent) => {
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
      {/* Top bar */}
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
        <div className="relative lg:col-span-7 min-h-[260px] lg:min-h-[calc(100vh-4rem)] overflow-hidden bg-slate-900">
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
              <span>Role-Based Owner &amp; Staff Login</span>
              <span aria-hidden="true">·</span>
              <span>Atomic Batch Stock &amp; Billing</span>
              <span aria-hidden="true">·</span>
              <span>English, தமிழ் &amp; हिन्दी</span>
            </div>
          </div>
        </div>

        {/* Right sign-in / workspace setup panel */}
        <div className="lg:col-span-5 flex flex-col justify-center p-6 sm:p-10 lg:p-12 bg-white dark:bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800">
          <div className="max-w-md w-full mx-auto space-y-5">
            {!user ? (
              <>
                {/* Owner vs Employee Sign-In Switcher */}
                <div className="grid grid-cols-2 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-950 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginPersona('owner');
                      setAuthMsg(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors ${
                      loginPersona === 'owner'
                        ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border border-slate-200 dark:border-slate-700'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    Store Owner
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginPersona('employee');
                      setAuthMsg(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors ${
                      loginPersona === 'employee'
                        ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border border-slate-200 dark:border-slate-700'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    Employee
                  </button>
                </div>

                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl font-bold tracking-tight">
                    {loginPersona === 'owner' ? 'Store Owner Sign In' : 'Employee Sign In'}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {loginPersona === 'owner'
                      ? 'Create and manage multiple branches, invite employees, assign permissions, and monitor live profit & GST reports.'
                      : 'Sign in with the exact Google or email address your store owner invited. You will automatically see your assigned store invitation.'}
                  </p>
                </div>

                {authMsg && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs ${
                      authMsg.type === 'error'
                        ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                        : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {authMsg.text}
                  </div>
                )}

                <button
                  onClick={onSignInGoogle}
                  disabled={busy}
                  className={btnPrimaryCls + ' w-full py-3 text-sm font-semibold'}
                >
                  <ShieldCheck className="w-4 h-4" />
                  {busy
                    ? 'Connecting...'
                    : loginPersona === 'owner'
                      ? 'Continue with Google as Owner'
                      : 'Continue with Google as Employee'}
                </button>

                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                  <span>or use email &amp; password</span>
                  <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                </div>

                {!showEmailForm ? (
                  <button
                    type="button"
                    onClick={() => setShowEmailForm(true)}
                    className={btnSecondaryCls + ' w-full py-2.5 text-xs'}
                  >
                    <Mail className="w-4 h-4" />
                    Sign in / Register with Email
                  </button>
                ) : (
                  <form onSubmit={handleEmailSubmit} className="space-y-3 pt-1">
                    <div className="flex gap-4 border-b border-slate-200 dark:border-slate-800 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('signin');
                          setAuthMsg(null);
                        }}
                        className={`pb-2 font-semibold border-b-2 ${
                          emailMode === 'signin'
                            ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                            : 'border-transparent text-slate-500'
                        }`}
                      >
                        Sign In
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('signup');
                          setAuthMsg(null);
                        }}
                        className={`pb-2 font-semibold border-b-2 ${
                          emailMode === 'signup'
                            ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                            : 'border-transparent text-slate-500'
                        }`}
                      >
                        Create Account
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('reset');
                          setAuthMsg(null);
                        }}
                        className={`pb-2 font-semibold border-b-2 ${
                          emailMode === 'reset'
                            ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                            : 'border-transparent text-slate-500'
                        }`}
                      >
                        Forgot Password
                      </button>
                    </div>

                    {emailMode === 'signup' && (
                      <Field label="Full Name" required>
                        <input
                          className={inputCls}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder={loginPersona === 'owner' ? 'Store Owner Name' : 'Employee Name'}
                          required
                        />
                      </Field>
                    )}

                    <Field label="Email Address" required>
                      <input
                        type="email"
                        className={inputCls}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={loginPersona === 'owner' ? 'owner@store.in' : 'staff@store.in'}
                        required
                      />
                    </Field>

                    {emailMode !== 'reset' && (
                      <Field label="Password" required>
                        <input
                          type="password"
                          minLength={6}
                          className={inputCls}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          required
                        />
                      </Field>
                    )}

                    <button type="submit" disabled={busy} className={btnPrimaryCls + ' w-full py-2.5 text-xs'}>
                      {busy
                        ? 'Please wait...'
                        : emailMode === 'signin'
                          ? `Sign In as ${loginPersona === 'owner' ? 'Owner' : 'Employee'}`
                          : emailMode === 'signup'
                            ? 'Create Account'
                            : 'Send Password Reset Link'}
                    </button>
                  </form>
                )}

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex items-start gap-2">
                    <span className="text-emerald-700 dark:text-emerald-400 font-mono">01</span>
                    <span>
                      {loginPersona === 'owner'
                        ? 'Invite cashiers, managers, and inventory staff directly from the Employees page.'
                        : 'Roles (Manager, Cashier, Inventory) and exact permissions are enforced strictly by the database.'}
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="text-emerald-700 dark:text-emerald-400 font-mono">02</span>
                    <span>Every bill, cancellation, return, and stock adjustment logs the signed-in employee automatically.</span>
                  </div>
                </div>
              </>
            ) : mode === 'choose' ? (
              <>
                <div className="space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Signed in as {user.email} · {loginPersona === 'employee' ? 'Employee mode' : 'Owner mode'}
                  </p>
                  <h2 className="font-display text-2xl font-bold tracking-tight">
                    Select your workspace
                  </h2>
                </div>

                {/* Email verification banner for email/password sign-ups */}
                {!user.emailVerified && (
                  <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 space-y-2 text-xs">
                    <div className="font-semibold text-amber-900 dark:text-amber-300">
                      Verify your email to unlock full access
                    </div>
                    <p className="text-amber-800 dark:text-amber-400">
                      Open the verification link sent to <span className="font-mono">{user.email}</span>, then click refresh below.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={onResendVerification}
                        className={btnSecondaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                      >
                        Resend Link
                      </button>
                      <button
                        type="button"
                        onClick={onRefreshUser}
                        className={btnPrimaryCls + ' text-xs py-1 px-2.5 min-h-[30px]'}
                      >
                        <RefreshCw className="w-3 h-3" />
                        I&apos;ve Verified — Refresh
                      </button>
                    </div>
                  </div>
                )}

                {/* Pending Store Invitations */}
                {pendingInvites.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      Pending Store Invitations ({pendingInvites.length})
                    </p>
                    <div className="divide-y divide-emerald-200 dark:divide-emerald-900 border border-emerald-200 dark:border-emerald-900 rounded-lg overflow-hidden bg-emerald-50/50 dark:bg-emerald-950/20">
                      {pendingInvites.map((inv) => (
                        <div key={inv.id} className="p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {inv.shopName}
                              </div>
                              <div className="text-xs text-slate-600 dark:text-slate-400">
                                Invited by {inv.invitedByName || 'Store Owner'} ·{' '}
                                <span className="font-semibold capitalize">{inv.role}</span>
                              </div>
                            </div>
                            <StatusLabel tone="emerald" label="INVITED" />
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy || !user.emailVerified}
                              onClick={() => onAcceptInvite(inv)}
                              className={btnPrimaryCls + ' text-xs py-1.5 px-3 min-h-[34px] flex-1'}
                            >
                              <Check className="w-3.5 h-3.5" />
                              Accept &amp; Join Store
                            </button>
                            <button
                              type="button"
                              disabled={busy || !user.emailVerified}
                              onClick={() => onDeclineInvite(inv)}
                              className={btnSecondaryCls + ' text-xs py-1.5 px-2.5 min-h-[34px]'}
                              title="Decline invitation"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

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

                {memberships.length === 0 && pendingInvites.length === 0 && loginPersona === 'employee' && (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    <div className="font-semibold">No store invitations found yet</div>
                    <p className="text-slate-500 dark:text-slate-400">
                      Ask your store owner to invite <span className="font-mono">{user.email}</span> from their <strong>Employees</strong> page, then refresh this screen.
                    </p>
                  </div>
                )}

                <div className="space-y-2.5 pt-2">
                  <button
                    onClick={() => setMode('create')}
                    disabled={busy || !user.emailVerified}
                    className={
                      (loginPersona === 'owner' ? btnPrimaryCls : btnSecondaryCls) + ' w-full py-2.5'
                    }
                  >
                    <Store className="w-4 h-4" />
                    {t(language, 'auth.createShop')}
                  </button>
                  <button
                    onClick={onLaunchDemo}
                    disabled={busy || !user.emailVerified}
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
              <form onSubmit={handleSubmitShop} className="space-y-4">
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
