import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Boxes,
  Truck,
  Building2,
  Users,
  Wallet,
  BarChart3,
  ShieldCheck,
  Bell,
  Sparkles,
  Settings,
  Menu,
  X,
  Sun,
  Moon,
  RefreshCw,
  LogOut,
  ChevronRight,
} from 'lucide-react';
import {
  auth,
  db,
  logOut,
  mapAuthError,
  sendRecoveryEmail,
  sendVerification,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  testConnection,
} from './lib/firebase';
import { safeId } from './lib/format';
import { LANGUAGES, t } from './lib/i18n';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type Bill,
  type LanguageCode,
  type NavRoute,
  type Shop,
  type StaffInvite,
  type UserShopMembership,
} from './lib/types';
import {
  acceptStaffInviteAtomic,
  createShopWorkspace,
  declineStaffInvite,
  loadMyPendingInvites,
  loadShopSnapshot,
  type ActorContext,
  type ShopCollectionsSnapshot,
} from './services/shopService';
import { launchIsolatedDemoWorkspace } from './services/demoData';
import { AppErrorBoundary, ToastContainer, type ToastMessage } from './components/ui/Primitives';
import { AuthOnboarding } from './components/AuthOnboarding';
import { DashboardView } from './components/DashboardView';
import { BillingPosView } from './components/BillingPosView';
import { ProductsInventoryView } from './components/ProductsInventoryView';
import { PartnersView } from './components/PartnersView';
import { ExpensesCashView } from './components/ExpensesCashView';
import { ReportsAlertsView } from './components/ReportsAlertsView';
import { AssistantStaffSettingsView } from './components/AssistantStaffSettingsView';
import { ReceiptModal } from './components/ReceiptModal';

const EMPTY_SNAPSHOT: ShopCollectionsSnapshot = {
  branches: [],
  members: [],
  products: [],
  batches: [],
  stockMovements: [],
  bills: [],
  returns: [],
  suppliers: [],
  purchases: [],
  customers: [],
  expenses: [],
  shifts: [],
  alerts: [],
  auditLogs: [],
};

function ZynqoApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [memberships, setMemberships] = useState<UserShopMembership[]>([]);
  const [pendingInvites, setPendingInvites] = useState<StaffInvite[]>([]);
  const [activeShop, setActiveShop] = useState<Shop | null>(null);
  const [snapshot, setSnapshot] = useState<ShopCollectionsSnapshot>(EMPTY_SNAPSHOT);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loadingShop, setLoadingShop] = useState(false);
  const [busyAuth, setBusyAuth] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [receiptState, setReceiptState] = useState<{
    open: boolean;
    bill: Bill | null;
    isDuplicate: boolean;
  }>({ open: false, bill: null, isDuplicate: false });

  const [language, setLanguage] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem('zynqo_lang') as LanguageCode | null;
    return saved === 'ta' || saved === 'hi' ? saved : 'en';
  });

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('zynqo_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('zynqo_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('zynqo_lang', language);
  }, [language]);

  const addToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = safeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  // Boot connection check
  useEffect(() => {
    testConnection();
  }, []);

  const loadMemberships = useCallback(async (uid: string): Promise<UserShopMembership[]> => {
    const snap = await getDocs(
      query(collection(db, 'userShops', uid, 'memberships'), limit(25))
    );
    return snap.docs.map((d) => d.data() as UserShopMembership);
  }, []);

  const openShop = useCallback(
    async (shopId: string, uid?: string) => {
      setLoadingShop(true);
      try {
        const sSnap = await getDoc(doc(db, 'shops', shopId));
        if (!sSnap.exists()) {
          setActiveShop(null);
          return;
        }
        const shopData = { id: sSnap.id, ...(sSnap.data() as Omit<Shop, 'id'>) };
        const snap = await loadShopSnapshot(shopId);
        setActiveShop(shopData);
        setSnapshot(snap);
        setSelectedBranchId((prev) =>
          prev === 'all' || snap.branches.some((b) => b.id === prev) ? prev : 'all'
        );
        if (uid) {
          await setDoc(
            doc(db, 'users', uid),
            {
              uid,
              email: auth.currentUser?.email ?? '',
              displayName: auth.currentUser?.displayName ?? 'User',
              language,
              theme,
              activeShopId: shopId,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }
      } catch (err) {
        addToast('error', err instanceof Error ? err.message : 'Failed to load workspace.');
      } finally {
        setLoadingShop(false);
      }
    },
    [addToast, language, theme]
  );

  // Firebase Auth listener
  useEffect(() => {
    let cancelled = false;
    const isOfflineErr = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      return msg.includes('offline') || msg.includes('unavailable') || msg.includes('network');
    };

    const hydrateUser = async (fbUser: User, attempt = 0): Promise<void> => {
      try {
        const [list, myInvites] = await Promise.all([
          loadMemberships(fbUser.uid),
          fbUser.email ? loadMyPendingInvites(fbUser.email).catch(() => []) : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setMemberships(list);
        setPendingInvites(myInvites);
        const profSnap = await getDoc(doc(db, 'users', fbUser.uid));
        if (cancelled) return;
        if (profSnap.exists()) {
          const pd = profSnap.data();
          if (pd.language === 'en' || pd.language === 'ta' || pd.language === 'hi') {
            setLanguage(pd.language);
          }
          if (pd.theme === 'dark' || pd.theme === 'light') {
            setTheme(pd.theme);
          }
          if (pd.activeShopId && list.some((m) => m.shopId === pd.activeShopId)) {
            await openShop(pd.activeShopId);
          }
        }
      } catch (err) {
        if (cancelled) return;
        if (isOfflineErr(err) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          if (!cancelled) {
            return hydrateUser(fbUser, attempt + 1);
          }
          return;
        }
        console.error('Auth hydration error:', err);
        addToast(
          'error',
          isOfflineErr(err)
            ? 'Unable to reach Cloud Firestore. Please check your internet connection and refresh.'
            : err instanceof Error
              ? err.message
              : 'Could not load your account workspaces.'
        );
      }
    };

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (!fbUser) {
        setMemberships([]);
        setPendingInvites([]);
        setActiveShop(null);
        setSnapshot(EMPTY_SNAPSHOT);
        setAuthReady(true);
        return;
      }
      await hydrateUser(fbUser);
      if (!cancelled) {
        setAuthReady(true);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [loadMemberships, openShop, addToast]);

  const refreshSnapshot = useCallback(async () => {
    if (!activeShop) return;
    try {
      const sSnap = await getDoc(doc(db, 'shops', activeShop.id));
      if (sSnap.exists()) {
        setActiveShop({ id: sSnap.id, ...(sSnap.data() as Omit<Shop, 'id'>) });
      }
      const next = await loadShopSnapshot(activeShop.id);
      setSnapshot(next);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to refresh store data.');
    }
  }, [activeShop, addToast]);

  const actor: ActorContext = useMemo(() => {
    const uid = user?.uid ?? '';
    const member = snapshot.members.find((m) => m.uid === uid);
    const isOwner = activeShop?.ownerId === uid;
    const role = isOwner ? 'owner' : member?.role ?? 'cashier';
    return {
      uid,
      name: member?.displayName || user?.displayName || user?.email?.split('@')[0] || 'Owner',
      email: user?.email ?? '',
      role,
      permissions: isOwner
        ? DEFAULT_ROLE_PERMISSIONS.owner
        : member?.permissions ?? DEFAULT_ROLE_PERMISSIONS[role],
    };
  }, [user, snapshot.members, activeShop]);

  const handleSignIn = async () => {
    setBusyAuth(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      addToast('error', mapAuthError(err));
    } finally {
      setBusyAuth(false);
    }
  };

  const handleEmailSignIn = async (em: string, pw: string) => {
    setBusyAuth(true);
    try {
      await signInWithEmail(em, pw);
    } catch (err) {
      throw new Error(mapAuthError(err));
    } finally {
      setBusyAuth(false);
    }
  };

  const handleEmailSignUp = async (name: string, em: string, pw: string) => {
    setBusyAuth(true);
    try {
      await signUpWithEmail(name, em, pw);
      addToast('success', 'Account created! Verify your email link to continue.');
    } catch (err) {
      throw new Error(mapAuthError(err));
    } finally {
      setBusyAuth(false);
    }
  };

  const handleResetPassword = async (em: string) => {
    setBusyAuth(true);
    try {
      await sendRecoveryEmail(em);
    } catch (err) {
      throw new Error(mapAuthError(err));
    } finally {
      setBusyAuth(false);
    }
  };

  const handleResendVerification = async () => {
    try {
      await sendVerification();
      addToast('success', 'Verification link resent to your email.');
    } catch (err) {
      addToast('error', mapAuthError(err));
    }
  };

  const handleRefreshUser = async () => {
    if (!auth.currentUser) return;
    setBusyAuth(true);
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      setUser(auth.currentUser);
      if (auth.currentUser.email) {
        const myInvites = await loadMyPendingInvites(auth.currentUser.email).catch(() => []);
        setPendingInvites(myInvites);
      }
      const list = await loadMemberships(auth.currentUser.uid).catch(() => memberships);
      setMemberships(list);
      addToast(
        auth.currentUser.emailVerified ? 'success' : 'info',
        auth.currentUser.emailVerified ? 'Email verified! You are ready to continue.' : 'Email is still pending verification.'
      );
    } finally {
      setBusyAuth(false);
    }
  };

  const handleAcceptInvite = async (invite: StaffInvite) => {
    if (!user?.email) return;
    setBusyAuth(true);
    try {
      await acceptStaffInviteAtomic({
        invite,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName ?? invite.displayName,
        language,
      });
      setPendingInvites((prev) => prev.filter((i) => i.id !== invite.id));
      const updatedList = await loadMemberships(user.uid);
      setMemberships(updatedList);
      await openShop(invite.shopId, user.uid);
      setRoute('dashboard');
      addToast('success', `Welcome to ${invite.shopName}! Joined as ${invite.role}.`);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Could not accept invitation.');
    } finally {
      setBusyAuth(false);
    }
  };

  const handleDeclineInvite = async (invite: StaffInvite) => {
    if (!user) return;
    setBusyAuth(true);
    try {
      await declineStaffInvite(invite.id, user.uid);
      setPendingInvites((prev) => prev.filter((i) => i.id !== invite.id));
      addToast('info', `Declined invitation to ${invite.shopName}.`);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Could not decline invitation.');
    } finally {
      setBusyAuth(false);
    }
  };

  const handleCreateLiveShop = async (data: {
    shopName: string;
    gstin: string;
    phone: string;
    address: string;
    branchName: string;
    branchCode: string;
  }) => {
    if (!user) return;
    setBusyAuth(true);
    try {
      const { shopId } = await createShopWorkspace({
        ownerUid: user.uid,
        ownerEmail: user.email ?? '',
        ownerName: user.displayName ?? user.email?.split('@')[0] ?? 'Owner',
        ...data,
        isDemo: false,
        language,
      });
      const updatedList = await loadMemberships(user.uid);
      setMemberships(updatedList);
      await openShop(shopId);
      setRoute('dashboard');
      addToast('success', `Live store "${data.shopName}" created.`);
    } finally {
      setBusyAuth(false);
    }
  };

  const handleLaunchDemo = async () => {
    if (!user) return;
    setBusyAuth(true);
    try {
      const { shopId } = await launchIsolatedDemoWorkspace({
        uid: user.uid,
        email: user.email ?? '',
        displayName: user.displayName ?? user.email?.split('@')[0] ?? 'Owner',
        language,
      });
      const updatedList = await loadMemberships(user.uid);
      setMemberships(updatedList);
      await openShop(shopId);
      setRoute('dashboard');
      addToast('success', 'Isolated demo workspace ready! Try cancelling or returning the sample bill.');
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Could not create demo workspace.');
    } finally {
      setBusyAuth(false);
    }
  };

  const handleLanguageChange = async (next: LanguageCode) => {
    setLanguage(next);
    if (user) {
      await setDoc(doc(db, 'users', user.uid), { language: next, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
    }
  };

  const handleThemeToggle = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user) {
      await setDoc(doc(db, 'users', user.uid), { theme: next, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
    }
  };

  const navItems: Array<{ id: NavRoute; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: t(language, 'nav.dashboard'), icon: LayoutDashboard },
    { id: 'billing', label: t(language, 'nav.billing'), icon: ShoppingCart },
    { id: 'products', label: t(language, 'nav.products'), icon: Package },
    { id: 'inventory', label: t(language, 'nav.inventory'), icon: Boxes },
    { id: 'purchases', label: t(language, 'nav.purchases'), icon: Truck },
    { id: 'suppliers', label: t(language, 'nav.suppliers'), icon: Building2 },
    { id: 'customers', label: t(language, 'nav.customers'), icon: Users },
    { id: 'expenses', label: t(language, 'nav.expenses'), icon: Wallet },
    { id: 'reports', label: t(language, 'nav.reports'), icon: BarChart3 },
    { id: 'employees', label: t(language, 'nav.employees'), icon: ShieldCheck },
    { id: 'alerts', label: t(language, 'nav.alerts'), icon: Bell },
    { id: 'assistant', label: t(language, 'nav.assistant'), icon: Sparkles },
    { id: 'settings', label: t(language, 'nav.settings'), icon: Settings },
  ];

  const unreadAlertsCount = snapshot.alerts.filter((a) => !a.isRead).length;

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 text-sm">
        Loading ZYNQO...
      </div>
    );
  }

  if (!user || !activeShop) {
    return (
      <>
        <AuthOnboarding
          user={user}
          memberships={memberships}
          pendingInvites={pendingInvites}
          language={language}
          theme={theme}
          busy={busyAuth || loadingShop}
          onChangeLanguage={handleLanguageChange}
          onToggleTheme={handleThemeToggle}
          onSignInGoogle={handleSignIn}
          onEmailSignIn={handleEmailSignIn}
          onEmailSignUp={handleEmailSignUp}
          onResetPassword={handleResetPassword}
          onResendVerification={handleResendVerification}
          onRefreshUser={handleRefreshUser}
          onSignOut={() => logOut()}
          onSelectShop={(id) => openShop(id, user?.uid)}
          onAcceptInvite={handleAcceptInvite}
          onDeclineInvite={handleDeclineInvite}
          onCreateShop={handleCreateLiveShop}
          onLaunchDemo={handleLaunchDemo}
        />
        <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((x) => x.id !== id))} />
      </>
    );
  }

  const canViewReports = actor.role === 'owner' || actor.permissions.canViewReports;
  const activeBranch = snapshot.branches.find((b) => b.id === selectedBranchId);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden no-print"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-[248px] shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:translate-x-0 no-print ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            onClick={() => setRoute('dashboard')}
            className="font-display text-xl font-bold tracking-tight text-emerald-700 dark:text-emerald-400"
          >
            ZYNQO
          </button>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 rounded text-slate-500"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setRoute(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'alerts' && unreadAlertsCount > 0 && (
                  <span className="font-mono text-[10px] font-bold text-red-700 dark:text-red-400">
                    {unreadAlertsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
          <button
            onClick={() => setActiveShop(null)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeShop.name}
              </div>
              <div className="text-[10px] text-slate-500 capitalize">
                {actor.role} · {activeShop.isDemo ? 'Demo Workspace' : 'Live Store'}
              </div>
            </div>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
          <button
            onClick={() => logOut()}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t(language, 'action.signOut')}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact sticky top header (<= 56px, well under 15% mobile cap) */}
        <header className="sticky top-0 z-20 h-14 px-4 sm:px-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 -ml-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate hidden sm:inline">
                {activeShop.name}
              </span>
              <span className="hidden sm:inline">/</span>
              <span className="font-medium text-slate-700 dark:text-slate-300 capitalize">
                {navItems.find((n) => n.id === route)?.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              aria-label="Select store branch"
              className="text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1.5 text-slate-700 dark:text-slate-200 max-w-[140px]"
            >
              <option value="all">{t(language, 'dash.allBranches')}</option>
              {snapshot.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>

            <select
              value={language}
              onChange={(e) => handleLanguageChange(e.target.value as LanguageCode)}
              aria-label="Language"
              className="hidden sm:block text-xs font-medium bg-transparent border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1.5 text-slate-700 dark:text-slate-200"
            >
              {LANGUAGES.filter((l) => l.ready).map((l) => (
                <option key={l.code} value={l.code} className="bg-white dark:bg-slate-900">
                  {l.nativeLabel}
                </option>
              ))}
            </select>

            <button
              onClick={refreshSnapshot}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Refresh store data"
              title="Refresh data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingShop ? 'animate-spin' : ''}`} />
            </button>

            <button
              onClick={handleThemeToggle}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {route === 'dashboard' && (
            <DashboardView
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              language={language}
              canViewReports={canViewReports}
              onNavigate={setRoute}
              onViewBill={(bill) => setReceiptState({ open: true, bill, isDuplicate: bill.reprintCount > 0 })}
            />
          )}

          {route === 'billing' && (
            <BillingPosView
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              actor={actor}
              language={language}
              onRefresh={refreshSnapshot}
              onToast={addToast}
              onOpenReceipt={(bill, isDuplicate = false) =>
                setReceiptState({ open: true, bill, isDuplicate })
              }
            />
          )}

          {(route === 'products' || route === 'inventory') && (
            <ProductsInventoryView
              mode={route}
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              actor={actor}
              language={language}
              onRefresh={refreshSnapshot}
              onToast={addToast}
            />
          )}

          {(route === 'purchases' || route === 'suppliers' || route === 'customers') && (
            <PartnersView
              mode={route}
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              actor={actor}
              language={language}
              onRefresh={refreshSnapshot}
              onToast={addToast}
            />
          )}

          {route === 'expenses' && (
            <ExpensesCashView
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              actor={actor}
              language={language}
              onRefresh={refreshSnapshot}
              onToast={addToast}
            />
          )}

          {(route === 'reports' || route === 'alerts') && (
            <ReportsAlertsView
              mode={route}
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              language={language}
              canViewReports={canViewReports}
              onRefresh={refreshSnapshot}
              onToast={addToast}
            />
          )}

          {(route === 'assistant' || route === 'employees' || route === 'settings') && (
            <AssistantStaffSettingsView
              mode={route}
              shop={activeShop}
              snapshot={snapshot}
              selectedBranchId={selectedBranchId}
              actor={actor}
              language={language}
              theme={theme}
              onChangeLanguage={handleLanguageChange}
              onToggleTheme={handleThemeToggle}
              onRefresh={refreshSnapshot}
              onShopDeleted={async () => {
                setActiveShop(null);
                if (user) {
                  setMemberships(await loadMemberships(user.uid));
                }
                addToast('info', 'Demo workspace deleted.');
              }}
              onToast={addToast}
            />
          )}
        </main>
      </div>

      {/* Receipt Print Modal */}
      <ReceiptModal
        open={receiptState.open}
        bill={receiptState.bill}
        shop={activeShop}
        branch={
          receiptState.bill
            ? snapshot.branches.find((b) => b.id === receiptState.bill?.branchId) ?? activeBranch
            : activeBranch
        }
        isDuplicate={receiptState.isDuplicate}
        onClose={() => setReceiptState({ open: false, bill: null, isDuplicate: false })}
      />

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((x) => x.id !== id))} />
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <ZynqoApp />
    </AppErrorBoundary>
  );
}
