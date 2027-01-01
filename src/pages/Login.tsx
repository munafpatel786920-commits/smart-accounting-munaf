import React, { useState, useEffect, useCallback } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db, authPersistenceReady } from '../firebase';
import { markActiveSession, clearActiveSession } from '../lib/authSession';
import { doc, getDoc, getDocFromServer, setDoc, query, collection, where, getDocs } from 'firebase/firestore';
import { authService, isElectronEnvironment, offlineStorageService } from '../services/dataService';
import { useTranslation } from 'react-i18next';
import {
  LogIn,
  Mail,
  Lock,
  Shield,
  KeyRound,
  Eye,
  EyeOff,
  ChevronRight,
  ArrowLeft,
  Sun,
  Moon,
  CheckCircle2,
  PlayCircle,
  Compass,
  Maximize2,
  Minimize2,
  Play,
  Upload,
  Globe,
  Bot,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTheme } from '../lib/useTheme';
import { useFullscreen } from '../lib/useFullscreen';
import DemoVideoModal from '../components/DemoVideoModal';
import QuickTour from '../components/QuickTour';
import logoUrl from '../assets/images/global_software_logo_1781701883016.jpg';

const LICENSE_PORTAL_URL = 'https://global-software-solutions-website-280090537452.asia-south1.run.app';

type RightPanelView = 'menu' | 'login' | 'activate' | 'reactivate' | 'modules' | 'shortcuts';

interface GatewayOption {
  key: 'L' | 'A' | 'W' | 'F' | 'S';
  title: string;
  subtitle: string;
  target: RightPanelView | 'DEMO';
}

const GATEWAY_OPTIONS: GatewayOption[] = [
  {
    key: 'L',
    title: 'License Login',
    subtitle: 'Sign in with Email / Login ID & Password · Cloud Sync',
    target: 'login',
  },
  {
    key: 'A',
    title: 'Activate New License',
    subtitle: 'First-time setup with Activation Key, Email ID & password',
    target: 'activate',
  },
  {
    key: 'W',
    title: 'Start Free Workspace',
    subtitle: 'Demo / Educational Mode (1st & 2nd dates · Local preview)',
    target: 'DEMO',
  },
  {
    key: 'F',
    title: 'Suite Modules & Capabilities',
    subtitle: 'Vouchers, multi-godown inventory, GST/VAT & payroll overview',
    target: 'modules',
  },
  {
    key: 'S',
    title: 'Desktop Shortcut Keys',
    subtitle: 'Keyboard navigation reference for rapid voucher entry',
    target: 'shortcuts',
  },
];

const CAPABILITY_ROWS = [
  {
    no: '01',
    title: 'Multi-Country Tax & Currencies',
    description: '22+ country presets (India, UAE, Saudi, UK, US, EU, Singapore) with automatic Currency, GST/VAT/Sales Tax & FY rules.',
    scope: '22+ Presets',
  },
  {
    no: '02',
    title: 'Billing & Slab Price Lists',
    description: 'Select a Price Level on Sales invoices to auto-fill quantity-slab rates, discounts, tax breakups & round-off.',
    scope: 'Auto Slabs',
  },
  {
    no: '03',
    title: 'Multi-Godown & BOM Inventory',
    description: 'Bill directly from any warehouse, monitor live closing stock, and convert raw materials via Bill of Materials.',
    scope: 'Godown + BOM',
  },
  {
    no: '04',
    title: 'Statutory Reports & Cloud Books',
    description: 'Instant Trial Balance, P&L, Balance Sheet, GSTR/VAT summaries, TDS, BRS & payroll inside isolated license books.',
    scope: 'Live Books',
  },
];

const DESKTOP_SHORTCUTS = [
  { key: 'F2', action: 'Change Working Date', scope: 'Global' },
  { key: 'F4', action: 'Contra Voucher Entry', scope: 'Vouchers' },
  { key: 'F5', action: 'Payment Voucher Entry', scope: 'Vouchers' },
  { key: 'F6', action: 'Receipt Voucher Entry', scope: 'Vouchers' },
  { key: 'F7', action: 'Journal Voucher Entry', scope: 'Vouchers' },
  { key: 'F8', action: 'Sales Invoice / Sales Voucher', scope: 'Vouchers' },
  { key: 'F9', action: 'Purchase Invoice / Purchase Voucher', scope: 'Vouchers' },
  { key: 'F10', action: 'Other Vouchers (Credit/Debit Note, Returns, Stock Journal)', scope: 'Vouchers' },
  { key: 'Alt+C', action: 'Quick Create Ledger or Stock Item', scope: 'Inline' },
  { key: 'Ctrl+A', action: 'Save Current Voucher or Master', scope: 'Forms' },
  { key: 'Ctrl+F', action: 'Focus Search & Filter Box', scope: 'Lists' },
  { key: 'Alt+G', action: 'Go To Any Report, Voucher, or Master', scope: 'Global' },
  { key: 'Esc', action: 'Go Back / Close Current Panel', scope: 'Global' },
];

export default function Login() {
  const { t, i18n } = useTranslation();
  const { isDark, toggleTheme } = useTheme();
  const { isFullscreen, toggleFullscreen } = useFullscreen();

  const [licenseView, setLicenseView] = useState<RightPanelView>('menu');
  const [activeMenuIndex, setActiveMenuIndex] = useState<number>(0);

  const [activationKey, setActivationKey] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showDemoVideo, setShowDemoVideo] = useState(false);
  const [showQuickTour, setShowQuickTour] = useState(false);
  const isOffline = isElectronEnvironment();
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [onlineApiUrl, setOnlineApiUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('smartAccounting_onlineApiUrl');
      if (saved) return saved;
    } catch {
      // Ignore storage errors
    }
    const envUrl = (import.meta as any).env?.VITE_ONLINE_API_URL || '';
    if (envUrl) return String(envUrl).replace(/\/$/, '');
    if (typeof window !== 'undefined' && /^https?:/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    return '';
  });
  const licFileInputRef = React.useRef<HTMLInputElement>(null);

  const handleImportLicFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = (await file.text()).trim();
      let token = raw;
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw);
        token = String(parsed.signedToken || parsed.token || '').trim();
        if (parsed.payload?.email && !email) {
          setEmail(String(parsed.payload.email));
        }
      }
      if (!token.startsWith('SA1.')) {
        toast.error('Invalid .lic file format.');
        return;
      }
      setActivationKey(token);
      toast.success('Offline license file loaded! Enter your email and set a local password.');
    } catch {
      toast.error('Could not read the selected .lic file.');
    } finally {
      if (licFileInputRef.current) licFileInputRef.current.value = '';
    }
  };

  const switchView = useCallback((nextView: RightPanelView) => {
    setError('');
    setLicenseView(nextView);
  }, []);

  const handleEnterDemoMode = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      await authService.enterDemoMode();
      toast.success('Demo Mode active — Voucher dates allowed: 1st & 2nd of every month.');
    } catch (err: any) {
      toast.error('Could not start Demo Mode: ' + (err?.message || 'Unknown error'));
    } finally {
      setLoading(false);
    }
  }, []);

  const executeOption = useCallback(
    (option: GatewayOption) => {
      if (option.target === 'DEMO') {
        handleEnterDemoMode();
      } else {
        switchView(option.target);
      }
    },
    [handleEnterDemoMode, switchView]
  );

  // Keyboard-driven gateway navigation (↑, ↓, Enter, Esc, L/A/W/F/S)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showDemoVideo || showQuickTour) return;

      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName || '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable;

      if (e.key === 'Escape' && licenseView !== 'menu') {
        e.preventDefault();
        switchView('menu');
        return;
      }

      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (licenseView === 'menu') {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActiveMenuIndex((prev) => (prev + 1) % GATEWAY_OPTIONS.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActiveMenuIndex((prev) => (prev - 1 + GATEWAY_OPTIONS.length) % GATEWAY_OPTIONS.length);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const chosen = GATEWAY_OPTIONS[activeMenuIndex];
          if (chosen) executeOption(chosen);
          return;
        }
        const upper = e.key.toUpperCase();
        const matchedIdx = GATEWAY_OPTIONS.findIndex((o) => o.key === upper);
        if (matchedIdx !== -1) {
          e.preventDefault();
          setActiveMenuIndex(matchedIdx);
          executeOption(GATEWAY_OPTIONS[matchedIdx]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [licenseView, activeMenuIndex, executeOption, switchView, showDemoVideo, showQuickTour]);

  // Handle standard login submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const cleanEmail = email.toLowerCase().trim();

    try {
      if (isOffline) {
        await authService.signInLocal(cleanEmail, password);
        toast.success('Logged in to Offline Desktop Workspace');
        setLoading(false);
        return;
      }

      await authPersistenceReady;
      markActiveSession();
      const userCredential = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const firebaseUser = userCredential.user;

      let userDocData: any = null;
      let userDocExists = false;

      try {
        const docSnap = await getDocFromServer(doc(db, 'users', firebaseUser.uid));
        if (docSnap.exists()) {
          userDocExists = true;
          userDocData = docSnap.data();
        }
      } catch {
        const docSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
        if (docSnap.exists()) {
          userDocExists = true;
          userDocData = docSnap.data();
        }
      }

      if (!userDocExists && cleanEmail !== 'patelmunaf90@gmail.com') {
        try {
          const q = query(collection(db, 'users'), where('email', '==', cleanEmail));
          const qSnap = await getDocs(q);
          if (!qSnap.empty) {
            userDocExists = true;
            userDocData = qSnap.docs[0].data();
          }
        } catch (queryErr) {
          console.warn('Error querying user doc by email:', queryErr);
        }
      }

      if (cleanEmail !== 'patelmunaf90@gmail.com') {
        if (!userDocExists || !userDocData) {
          clearActiveSession();
          await auth.signOut();
          setError('Access Denied: Your account has been deleted or not authorized by Super Admin.');
          toast.error('Access Denied: Your account has been deleted or not authorized.');
          setLoading(false);
          return;
        }

        if (userDocData.suspended || userDocData.accessRevoked) {
          clearActiveSession();
          await auth.signOut();
          setError('Access Denied: Your account is suspended or access has been revoked.');
          toast.error('Access Denied: Your account is suspended or access has been revoked.');
          setLoading(false);
          return;
        }
      } else {
        if (!userDocExists) {
          const newUserProfile = {
            uid: firebaseUser.uid,
            email: cleanEmail,
            displayName: firebaseUser.displayName || 'Super Admin',
            role: 'admin',
            suspended: false,
            createdAt: new Date().toISOString(),
          };
          try {
            await setDoc(doc(db, 'users', firebaseUser.uid), newUserProfile, { merge: true });
          } catch (saveErr) {
            console.warn('Could not save super admin profile doc:', saveErr);
          }
        }
      }

      toast.success(
        cleanEmail === 'patelmunaf90@gmail.com'
          ? 'Welcome Super Admin! Opening Smart Accounting...'
          : 'Logged in successfully'
      );
    } catch (err: any) {
      clearActiveSession();
      if (err.code === 'auth/operation-not-allowed') {
        setError('Email/Password login is not enabled in Firebase Console.');
        toast.error('Email/Password login is not enabled');
      } else {
        setError(err.message);
        toast.error(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  // Handle License Activation / Reactivation (supports BOTH Online Web & Offline Desktop PC)
  const handleActivateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const rawKey = activationKey.trim();
    const isSignedOfflineToken = rawKey.startsWith('SA1.');
    const normalizedKey = isSignedOfflineToken ? rawKey : rawKey.toUpperCase();
    const cleanEmail = email.toLowerCase().trim();
    const needsPassword = licenseView === 'activate' || isOffline;

    if (!normalizedKey || !cleanEmail) {
      setError('Please enter both License / Activation Key and your Email ID.');
      return;
    }
    if (needsPassword && password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (needsPassword && password !== confirmPassword) {
      setError('Password and Retype Password do not match.');
      return;
    }

    setLoading(true);

    try {
      // Path 1: 100% Air-Gapped Signed Offline License Token / .LIC file (no internet needed)
      if (isSignedOfflineToken) {
        const publicKeyPem = (import.meta as any).env?.VITE_OFFLINE_LICENSE_PUBLIC_KEY || '';
        await offlineStorageService.activateLocalLicense({
          email: cleanEmail,
          password,
          activationKey: normalizedKey,
          verificationType: 'airgapped-signed',
          signedToken: normalizedKey,
          publicKeyPem: publicKeyPem || undefined,
        });
        toast.success('Offline license file verified and activated locally on this PC!');
        return;
      }

      // Path 2: Standard Super Admin key (GS-XXXX-XXXX-XXXX)
      if (isOffline) {
        const base = onlineApiUrl.trim().replace(/\/$/, '');
        if (!base) {
          setShowServerConfig(true);
          const msg = 'Enter the Online Server URL once to verify your Super Admin key (or import an offline .LIC file).';
          setError(msg);
          toast.error(msg);
          setLoading(false);
          return;
        }
        try {
          localStorage.setItem('smartAccounting_onlineApiUrl', base);
        } catch {
          // Ignore storage errors
        }

        const response = await fetch(`${base}/api/auth/activate-key`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            activationKey: normalizedKey,
            email: cleanEmail,
            password,
            mode: licenseView === 'reactivate' ? 'reactivate' : 'activate',
            clientType: 'offline_desktop',
          }),
        });

        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result?.success) {
          const msg = result?.error || 'Online verification failed. Check key, email, or internet connection.';
          setError(msg);
          toast.error(msg);
          setLoading(false);
          return;
        }

        await offlineStorageService.activateLocalLicense({
          uid: result.uid,
          email: result.email || cleanEmail,
          displayName: result.displayName,
          role: result.role === 'staff' ? 'staff' : 'admin',
          password,
          activationKey: result.activationKey || normalizedKey,
          verificationType: 'online-once',
          signedToken: result.signedOfflineToken || undefined,
        });

        toast.success('License verified & saved on this PC! You can now work 100% offline.');
        return;
      }

      // Path 3: Online Web Firebase activation
      const response = await fetch('/api/auth/activate-key', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          activationKey: normalizedKey,
          email: cleanEmail,
          password: licenseView === 'activate' ? password : '',
          mode: licenseView === 'reactivate' ? 'reactivate' : 'activate',
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.success) {
        const msg = result?.error || 'License verification failed. Please try again.';
        setError(msg);
        toast.error(msg);
        setLoading(false);
        return;
      }

      if (password) {
        await authPersistenceReady;
        markActiveSession();
        await signInWithEmailAndPassword(auth, cleanEmail, password);
        toast.success('License activated & verified! Welcome to Smart Accounting.');
      } else {
        toast.success('License reactivated successfully. Please sign in.');
        switchView('login');
      }
    } catch (err: any) {
      clearActiveSession();
      const msg = err?.message || 'License verification failed. Please try again.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#f6f8fa] dark:bg-[#091526] text-slate-900 dark:text-slate-100 font-sans select-none">
      {/* Top Navigation Bar (Crisp Airy Cloud 3-Zone Contract) */}
      <header className="bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white h-14 px-4 sm:px-6 flex items-center justify-between gap-8 border-b border-slate-200 dark:border-slate-800 shrink-0 shadow-2xs">
        {/* Zone 1: Single-line Brand Title */}
        <button
          type="button"
          onClick={() => switchView('menu')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded-lg"
        >
          <span className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1 flex items-center justify-center shrink-0">
            <img
              src={logoUrl}
              alt="Smart Accounting"
              data-keep-light="true"
              className="w-full h-full object-contain rounded-xs"
              referrerPolicy="no-referrer"
            />
          </span>
          <span className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            SMART <span className="text-teal-700 dark:text-teal-400">ACCOUNTING</span>
            <span className="ml-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">AI Edition</span>
          </span>
        </button>

        {/* Zone 2: 5 Single-Line Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-[12.5px] font-semibold h-full">
          <button
            type="button"
            onClick={() => switchView('menu')}
            className={`h-full border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              licenseView === 'menu'
                ? 'border-teal-600 text-teal-800 dark:text-teal-300 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Gateway
          </button>
          <button
            type="button"
            onClick={() => switchView('login')}
            className={`h-full border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              licenseView === 'login'
                ? 'border-teal-600 text-teal-800 dark:text-teal-300 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            License Login
          </button>
          <button
            type="button"
            onClick={() => switchView('activate')}
            className={`h-full border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              licenseView === 'activate' || licenseView === 'reactivate'
                ? 'border-teal-600 text-teal-800 dark:text-teal-300 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Activate License
          </button>
          <button
            type="button"
            onClick={() => switchView('modules')}
            className={`h-full border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              licenseView === 'modules'
                ? 'border-teal-600 text-teal-800 dark:text-teal-300 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Modules
          </button>
          <button
            type="button"
            onClick={() => switchView('shortcuts')}
            className={`h-full border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              licenseView === 'shortcuts'
                ? 'border-teal-600 text-teal-800 dark:text-teal-300 font-bold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Shortcuts
          </button>
        </nav>

        {/* Zone 3: Full Screen & Primary Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={toggleFullscreen}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title={isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            <span>{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          <button
            type="button"
            onClick={() => switchView('login')}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <LogIn size={13} />
            <span>License Login</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* LEFT COLUMN: Editorial Product Overview & Capabilities Table */}
        <section className="lg:col-span-6 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192b]">
          {/* Subheader Bar */}
          <div className="px-6 sm:px-8 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
            <span className="font-bold tracking-[0.12em] text-teal-700 dark:text-teal-400 uppercase">
              Global Software
            </span>
            <span className="text-slate-500 dark:text-slate-400 font-medium">
              Cloud &amp; Offline Accounting Platform
            </span>
          </div>

          {/* Core Editorial Body */}
          <div className="px-6 sm:px-8 py-4 flex-1 flex flex-col justify-between gap-3 overflow-y-auto custom-scrollbar">
            {/* Hero Intro Block */}
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-teal-700 dark:text-teal-400 mb-1">
                Double-Entry <span aria-hidden="true">·</span> Inventory <span aria-hidden="true">·</span> Statutory <span aria-hidden="true">·</span> AI Edition
              </p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight leading-tight mb-1.5 text-balance">
                Smart Accounting
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                A modern cloud-and-offline accounting ledger built for multi-country GST, VAT, and Sales Tax accounting,
                slab-based invoicing, godown inventory, and audit-ready financial statements.
              </p>
            </div>

            {/* Numbered Module / Capability Matrix */}
            <div className="space-y-3">
              <div>
                <div className="grid grid-cols-12 pb-1 border-b border-slate-300 dark:border-slate-700 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  <div className="col-span-1">No.</div>
                  <div className="col-span-8">Module / Capability</div>
                  <div className="col-span-3 text-right">Scope</div>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:divide-slate-800">
                  {CAPABILITY_ROWS.map((row) => (
                    <div key={row.no} className="grid grid-cols-12 py-2 items-start gap-2">
                      <div className="col-span-1 text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500 pt-0.5">
                        {row.no}
                      </div>
                      <div className="col-span-8 pr-3">
                        <div className="text-xs font-bold text-[#0c2038] dark:text-white leading-snug">
                          {row.title}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {row.description}
                        </p>
                      </div>
                      <div className="col-span-3 text-right text-[11px] font-mono tabular-nums font-medium text-slate-600 dark:text-slate-300 pt-0.5 whitespace-nowrap">
                        {row.scope}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* AI Assistant & AI Insight Highlight Showcase */}
              <div className="grid grid-cols-1 sm:grid-cols-2 border border-slate-300 dark:border-slate-700 divide-y sm:divide-y-0 sm:divide-x divide-slate-300 dark:divide-slate-700 bg-slate-50/80 dark:bg-slate-900/50">
                <div className="p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-sky-300 mb-1.5">
                    <Bot size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>AI Assistant</span>
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    <li>• Create Vouchers, Ledgers &amp; Items via voice or chat</li>
                    <li>• Scan Bill Photos, PDFs &amp; Excel to draft entries</li>
                    <li>• Check Cash/Bank balance &amp; open any report instantly</li>
                  </ul>
                </div>
                <div className="p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-amber-300 mb-1.5">
                    <Sparkles size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>AI Insight</span>
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    <li>• Live analysis of Sales, Purchase, Stock &amp; Net Profit</li>
                    <li>• Cash-flow warnings &amp; high-expense trend highlights</li>
                    <li>• One-click executive summary on P&amp;L &amp; Smart Desk</li>
                  </ul>
                </div>
              </div>

              {/* Clean Text Metadata Summary Strip (Zero Pills) */}
              <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 py-2 text-center text-[11px] text-slate-600 dark:text-slate-300 font-medium divide-x divide-slate-200 dark:divide-slate-800 tabular-nums">
                <div>14 Voucher Types</div>
                <div>GST · VAT · Sales Tax</div>
                <div>Admin · Accountant · Staff</div>
              </div>
            </div>
          </div>

          {/* Bottom Bar of Left Pane */}
          <div className="px-6 sm:px-8 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#091526] flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
            <div className="flex flex-wrap items-center gap-3 text-slate-500 dark:text-slate-400">
              <span>{isOffline ? 'Offline SQLite Desktop' : 'Offline preview available'} · Voucher dates: 1st & 2nd of every month</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
              <button
                type="button"
                onClick={() => setShowDemoVideo(true)}
                className="inline-flex items-center gap-1 text-[#0c2038] dark:text-sky-300 font-semibold hover:underline cursor-pointer whitespace-nowrap"
              >
                <PlayCircle size={13} />
                <span>Demo Video</span>
              </button>
              <button
                type="button"
                onClick={() => setShowQuickTour(true)}
                className="inline-flex items-center gap-1 text-[#0c2038] dark:text-sky-300 font-semibold hover:underline cursor-pointer whitespace-nowrap"
              >
                <Compass size={13} />
                <span>Quick Tour</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#0c2038] dark:hover:text-white cursor-pointer"
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                {isDark ? <Sun size={13} /> : <Moon size={13} />}
              </button>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleEnterDemoMode}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0c2038] dark:text-white font-bold rounded text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Play size={12} />
              <span>Start Free Workspace</span>
            </button>
          </div>
        </section>

        {/* RIGHT COLUMN: Classic Framed Gateway of Smart Accounting */}
        <section className="lg:col-span-6 flex flex-col justify-between bg-[#fafbfd] dark:bg-[#0a1628]">
          {/* Navy Gateway Header Strip */}
          <div className="bg-[#0c2038] text-white px-5 py-2.5 flex items-center justify-between text-xs border-b border-white/10">
            <div className="flex items-center gap-2 font-extrabold uppercase tracking-[0.08em]">
              <Shield size={14} className="text-sky-300" />
              <span>Gateway of Smart Accounting</span>
            </div>
            <span className="font-mono text-[11px] font-semibold tracking-wider text-sky-200">
              L · A · W · F · S
            </span>
          </div>

          {/* Framed Interactive Box */}
          <div className="p-4 sm:p-5 flex-1 flex flex-col">
            <div className="border-[1.5px] border-blue-600 dark:border-blue-500 bg-white dark:bg-[#0f1e35] flex-1 flex flex-col p-5 sm:p-6 min-h-[430px]">
              {/* VIEW 1: TALLY-STYLE ACCESS MODE GATEWAY MENU */}
              {licenseView === 'menu' && (
                <div className="flex-1 flex flex-col justify-start">
                  <div className="flex items-center justify-between mb-3 pb-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-600 dark:text-slate-300">
                      Select Access Mode
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      ↑ ↓ + Enter
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {GATEWAY_OPTIONS.map((option, idx) => {
                      const isActive = activeMenuIndex === idx;
                      return (
                        <button
                          key={option.key}
                          type="button"
                          disabled={loading}
                          onMouseEnter={() => setActiveMenuIndex(idx)}
                          onClick={() => executeOption(option)}
                          className={`w-full text-left px-4 py-3 border transition-colors duration-150 flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60 ${
                            isActive
                              ? 'bg-[#0c2038] border-[#0c2038] text-white'
                              : 'bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-slate-400'
                          }`}
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <span
                              className={`w-8 h-8 flex items-center justify-center font-mono text-xs font-bold border shrink-0 ${
                                isActive
                                  ? 'bg-white/10 border-white/25 text-white'
                                  : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-[#0c2038] dark:text-sky-200'
                              }`}
                            >
                              {option.key}
                            </span>
                            <div className="min-w-0">
                              <div
                                className={`text-sm font-bold leading-tight ${
                                  isActive ? 'text-white' : 'text-[#0c2038] dark:text-white'
                                }`}
                              >
                                {option.title}
                              </div>
                              <div
                                className={`text-xs mt-0.5 truncate ${
                                  isActive ? 'text-sky-100/90' : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {option.subtitle}
                              </div>
                            </div>
                          </div>
                          <ChevronRight
                            size={16}
                            className={`shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* VIEW 2: LICENSE LOGIN FORM */}
              {licenseView === 'login' && (
                <div className="flex-1 flex flex-col justify-between max-w-md w-full mx-auto py-2">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-5 border-b border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => switchView('menu')}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-[#0c2038] dark:hover:text-white cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Gateway (Esc)</span>
                      </button>
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-sky-200">
                        License Login
                      </span>
                    </div>

                    <div className="mb-5">
                      <h2 className="text-lg font-extrabold text-[#0c2038] dark:text-white">
                        Sign In to Your Books
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {isOffline
                          ? 'Enter your local desktop credentials to open SQLite company books.'
                          : 'Enter your registered email and password to sync with cloud ledgers.'}
                      </p>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-[#0c2038] dark:text-slate-200 uppercase tracking-wider">
                          {t('email')} / Login ID
                        </label>
                        <div className="relative">
                          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                          <input
                            type="email"
                            required
                            autoFocus
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600"
                            placeholder="administrator@company.com"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-[#0c2038] dark:text-slate-200 uppercase tracking-wider">
                          Password
                        </label>
                        <div className="relative">
                          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full pl-9 pr-9 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600"
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                      </div>

                      {error && (
                        <div className="p-3 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs border border-rose-200 dark:border-rose-800 font-medium">
                          {error}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full bg-[#0c2038] hover:bg-[#133156] text-white font-bold py-2.5 px-4 transition-colors flex items-center justify-center gap-2 text-xs uppercase tracking-wider cursor-pointer disabled:opacity-60"
                      >
                        {loading ? (
                          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        ) : (
                          <>
                            <LogIn size={15} />
                            <span>{t('login')} &amp; Open Workspace</span>
                          </>
                        )}
                      </button>
                    </form>
                  </div>

                  <div className="pt-4 mt-5 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => switchView('activate')}
                      className="text-blue-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                    >
                      Activate New License Key
                    </button>
                    <button
                      type="button"
                      onClick={() => switchView('reactivate')}
                      className="text-slate-600 dark:text-slate-300 font-semibold hover:underline cursor-pointer"
                    >
                      Reactivate Existing License
                    </button>
                  </div>
                </div>
              )}

              {/* VIEW 3 & 4: ACTIVATE NEW LICENSE / REACTIVATE LICENSE */}
              {(licenseView === 'activate' || licenseView === 'reactivate') && (
                <div className="flex-1 flex flex-col justify-between max-w-md w-full mx-auto py-1">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => switchView('menu')}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-[#0c2038] dark:hover:text-white cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Gateway (Esc)</span>
                      </button>

                      {/* Mode Toggle: New Activation vs Reactivate */}
                      <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => switchView('activate')}
                          className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                            licenseView === 'activate'
                              ? 'bg-[#0c2038] text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          New License
                        </button>
                        <button
                          type="button"
                          onClick={() => switchView('reactivate')}
                          className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                            licenseView === 'reactivate'
                              ? 'bg-[#0c2038] text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Reactivate
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleActivateAccount} className="space-y-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="block text-xs font-bold text-[#0c2038] dark:text-slate-200 uppercase tracking-wider">
                            {licenseView === 'activate' ? 'License / Activation Key' : 'Existing License Key'}
                          </label>
                          {isOffline && (
                            <>
                              <input
                                ref={licFileInputRef}
                                type="file"
                                accept=".lic,.txt,.json"
                                onChange={handleImportLicFile}
                                className="hidden"
                              />
                              <button
                                type="button"
                                onClick={() => licFileInputRef.current?.click()}
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 dark:text-sky-400 hover:underline uppercase cursor-pointer"
                              >
                                <Upload size={11} />
                                <span>Import .LIC</span>
                              </button>
                            </>
                          )}
                        </div>
                        <div className="relative">
                          <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-600" size={15} />
                          <input
                            type="text"
                            required
                            autoFocus
                            value={activationKey}
                            onChange={(e) => {
                              const v = e.target.value;
                              setActivationKey(v.startsWith('SA1.') || v.startsWith('sa1.') ? v.trim() : v.toUpperCase());
                            }}
                            className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-mono font-bold tracking-wider outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600"
                            placeholder={isOffline ? 'GS-XXXX-XXXX-XXXX or SA1...' : 'GS-XXXX-XXXX-XXXX'}
                          />
                        </div>
                      </div>

                      {isOffline && !activationKey.trim().startsWith('SA1.') && (
                        <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 px-2.5 py-2 space-y-1.5">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                              <Globe size={11} className="text-blue-600" />
                              One-time online check, then 100% offline PC
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowServerConfig((s) => !s)}
                              className="text-blue-600 dark:text-sky-400 font-bold hover:underline cursor-pointer"
                            >
                              {showServerConfig ? 'Hide URL' : 'Server URL'}
                            </button>
                          </div>
                          {showServerConfig && (
                            <input
                              type="url"
                              value={onlineApiUrl}
                              onChange={(e) => setOnlineApiUrl(e.target.value)}
                              className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-600 text-[11px] font-mono text-slate-800 dark:text-slate-100 outline-none focus:border-blue-600"
                              placeholder="https://your-online-server-url"
                            />
                          )}
                        </div>
                      )}

                      <div className="space-y-1">
                        <label className="block text-xs font-bold text-[#0c2038] dark:text-slate-200 uppercase tracking-wider">
                          Registered Email ID
                        </label>
                        <div className="relative">
                          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                          <input
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600"
                            placeholder="assigned@company.com"
                          />
                        </div>
                      </div>

                      {(licenseView === 'activate' || isOffline) && (
                        <>
                          <div className="space-y-1">
                            <label className="block text-xs font-bold text-[#0c2038] dark:text-slate-200 uppercase tracking-wider">
                              Create Password
                            </label>
                            <div className="relative">
                              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                              <input
                                type={showPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className="w-full pl-9 pr-9 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600"
                                placeholder="Minimum 6 characters"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPassword((prev) => !prev)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                              >
                                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-xs font-bold text-[#0c2038] dark:text-slate-200 uppercase tracking-wider">
                              Retype Password
                            </label>
                            <div className="relative">
                              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                              <input
                                type={showConfirmPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                className={`w-full pl-9 pr-9 py-2 bg-slate-50 dark:bg-slate-900 border text-slate-900 dark:text-white text-xs font-semibold outline-none focus:bg-white dark:focus:bg-slate-950 ${
                                  passwordsMismatch
                                    ? 'border-rose-500'
                                    : passwordsMatch
                                    ? 'border-emerald-500'
                                    : 'border-slate-300 dark:border-slate-700'
                                }`}
                                placeholder="Re-enter password"
                              />
                              <button
                                type="button"
                                onClick={() => setShowConfirmPassword((prev) => !prev)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                              >
                                {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                              </button>
                            </div>
                            {passwordsMismatch && (
                              <p className="text-[11px] text-rose-600 font-medium">Passwords do not match.</p>
                            )}
                          </div>
                        </>
                      )}

                      {error && (
                        <div className="p-3 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs border border-rose-200 dark:border-rose-800 font-medium">
                          {error}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full bg-[#0c2038] hover:bg-[#133156] text-white font-bold py-2.5 px-4 transition-colors flex items-center justify-center gap-2 text-xs uppercase tracking-wider cursor-pointer disabled:opacity-60"
                      >
                        {loading ? (
                          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        ) : (
                          <>
                            <CheckCircle2 size={15} />
                            <span>
                              {licenseView === 'activate' ? 'Activate & Verify License' : 'Reactivate Subscription'}
                            </span>
                          </>
                        )}
                      </button>
                    </form>
                  </div>

                  <div className="pt-3 mt-4 border-t border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                    Already activated?{' '}
                    <button
                      type="button"
                      onClick={() => switchView('login')}
                      className="text-blue-600 dark:text-sky-400 font-bold hover:underline cursor-pointer"
                    >
                      Sign In directly
                    </button>
                  </div>
                </div>
              )}

              {/* VIEW 5: SUITE MODULES & CAPABILITIES */}
              {licenseView === 'modules' && (
                <div className="flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => switchView('menu')}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-[#0c2038] dark:hover:text-white cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Gateway (Esc)</span>
                      </button>
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-sky-200">
                        Suite Modules &amp; Capabilities
                      </span>
                    </div>

                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 text-xs">
                      <div className="py-2.5 flex justify-between gap-4">
                        <div>
                          <div className="font-bold text-[#0c2038] dark:text-white">Double-Entry &amp; 14 Voucher Types</div>
                          <div className="text-slate-500 dark:text-slate-400">Sales, Purchase, Payment, Receipt, Contra, Journal, Sales/Purchase Returns, Credit/Debit Notes, Orders &amp; Stock Journal.</div>
                        </div>
                        <span className="font-mono text-slate-500 shrink-0">F4–F10</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-4">
                        <div>
                          <div className="font-bold text-[#0c2038] dark:text-white">GST, UTGST, VAT &amp; Multi-Country Tax</div>
                          <div className="text-slate-500 dark:text-slate-400">Automatic CGST/SGST/IGST/UTGST calculation, Tax-Inclusive pricing, HSN/SAC &amp; GSTR-1/2B/3B JSON export.</div>
                        </div>
                        <span className="font-mono text-slate-500 shrink-0">Statutory</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-4">
                        <div>
                          <div className="font-bold text-[#0c2038] dark:text-white">Godowns, Batches, Barcode &amp; Price Lists</div>
                          <div className="text-slate-500 dark:text-slate-400">Multi-warehouse stock transfers, expiry tracking, quantity-slab price levels &amp; item-wise profitability.</div>
                        </div>
                        <span className="font-mono text-slate-500 shrink-0">Inventory</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-4">
                        <div>
                          <div className="font-bold text-[#0c2038] dark:text-white">Complete Financial Statements &amp; Banking</div>
                          <div className="text-slate-500 dark:text-slate-400">Day Book, Cash &amp; Bank Books, Trial Balance, P&amp;L, Balance Sheet, Cash/Fund Flow, Cheque Printing &amp; BRS.</div>
                        </div>
                        <span className="font-mono text-slate-500 shrink-0">Reports</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 flex items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={handleEnterDemoMode}
                      className="px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-bold text-[#0c2038] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Start Free Workspace
                    </button>
                    <button
                      type="button"
                      onClick={() => switchView('login')}
                      className="px-4 py-2 bg-[#0c2038] text-white text-xs font-bold hover:bg-[#133156] cursor-pointer"
                    >
                      License Login
                    </button>
                  </div>
                </div>
              )}

              {/* VIEW 6: DESKTOP SHORTCUT KEYS */}
              {licenseView === 'shortcuts' && (
                <div className="flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => switchView('menu')}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-[#0c2038] dark:hover:text-white cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        <span>Gateway (Esc)</span>
                      </button>
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-sky-200">
                        Desktop Shortcut Keys
                      </span>
                    </div>

                    <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[340px] overflow-y-auto text-xs">
                      {DESKTOP_SHORTCUTS.map((sc) => (
                        <div key={sc.key} className="py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <kbd className="min-w-[58px] px-2 py-0.5 text-center font-mono text-[11px] font-bold bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-[#0c2038] dark:text-sky-200">
                              {sc.key}
                            </kbd>
                            <span className="font-medium text-slate-800 dark:text-slate-200">{sc.action}</span>
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono">{sc.scope}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-[11px] text-slate-500">
                    <span>Press Esc to return to Gateway menu</span>
                    <button
                      type="button"
                      onClick={() => switchView('login')}
                      className="text-[#0c2038] dark:text-sky-300 font-bold hover:underline cursor-pointer"
                    >
                      Proceed to Login →
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 3-Step Onboarding Strip Below Framed Gateway */}
          <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-4 bg-[#fafbfd] dark:bg-[#0a1628] text-xs">
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                01 · License Key
              </div>
              <div className="font-bold text-[#0c2038] dark:text-slate-200 mt-0.5">
                Obtain activation key
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                02 · Activate Once
              </div>
              <div className="font-bold text-[#0c2038] dark:text-slate-200 mt-0.5">
                Set your ID &amp; password
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                03 · Open Ledgers
              </div>
              <div className="font-bold text-[#0c2038] dark:text-slate-200 mt-0.5">
                Manage billing &amp; tax
              </div>
            </div>
          </div>

          {/* License Portal Strip */}
          <div className="px-5 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192b] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div>
              <span className="text-slate-500 dark:text-slate-400">For license key visit: </span>
              <a
                href={LICENSE_PORTAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-blue-700 dark:text-sky-300 hover:underline break-all"
              >
                {LICENSE_PORTAL_URL.replace(/^https?:\/\//, '')}
              </a>
            </div>
            <span className="text-slate-500 dark:text-slate-400 font-medium">
              {isOffline ? 'Offline SQLite Books' : 'Isolated Cloud Books'}
            </span>
          </div>
        </section>
      </main>

      {/* Bottom Shortcut Legend & Support Bar */}
      <footer className="bg-slate-50 dark:bg-[#081220] border-t border-slate-200 dark:border-slate-800 px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
        <div className="flex items-center gap-2 font-mono">
          <strong className="text-[#0c2038] dark:text-slate-200">↑ ↓ / Enter:</strong>
          <span className="font-sans">Select gateway option</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
          <span className="font-sans">Smart Accounting (AI Edition)</span>
        </div>
        <div className="flex items-center gap-2">
          <span>Copyright © 2026 Global Software</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
          <span>
            Support:{' '}
            <a
              href="mailto:patelmunaf90@gmail.com"
              className="text-[#0c2038] dark:text-sky-300 font-semibold hover:underline"
            >
              patelmunaf90@gmail.com
            </a>
          </span>
        </div>
      </footer>

      <DemoVideoModal
        isOpen={showDemoVideo}
        onClose={() => setShowDemoVideo(false)}
        onStartQuickTour={() => setShowQuickTour(true)}
      />
      <QuickTour
        isOpen={showQuickTour}
        onClose={() => setShowQuickTour(false)}
        mode="preview"
      />
    </div>
  );
}
