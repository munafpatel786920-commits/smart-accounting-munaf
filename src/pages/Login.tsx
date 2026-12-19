import React, { useState } from 'react';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db, firebaseConfig } from '../firebase';
import { doc, getDoc, getDocFromServer, setDoc, updateDoc, query, collection, where, getDocs } from 'firebase/firestore';
import { authService, isElectronEnvironment } from '../services/dataService';
import { useTranslation } from 'react-i18next';
import { LogIn, Mail, Lock, Shield, KeyRound, Eye, EyeOff, ArrowRight, Sun, Moon, CheckCircle2, HardDrive, Cloud, PlayCircle, Compass, Bot, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { ActivationKeyRecord } from '../types';
import { useTheme } from '../lib/useTheme';
import DemoVideoModal from '../components/DemoVideoModal';
import QuickTour from '../components/QuickTour';
import logoUrl from '../assets/images/global_software_logo_1781701883016.jpg';

const LICENSE_PORTAL_URL = 'https://global-software-solutions-website-280090537452.asia-south1.run.app';

export default function Login() {
  const { t, i18n } = useTranslation();
  const { isDark, toggleTheme } = useTheme();

  // License Management Hub view mode:
  // 'menu' (Tally-style startup license choice), 'login', 'activate', 'reactivate'
  const [licenseView, setLicenseView] = useState<'menu' | 'login' | 'activate' | 'reactivate'>('menu');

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
      } catch (serverErr) {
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
        } catch (e) {
          console.warn('Error querying user doc by email:', e);
        }
      }

      if (cleanEmail !== 'patelmunaf90@gmail.com') {
        if (!userDocExists || !userDocData) {
          await auth.signOut();
          setError('Access Denied: Your account has been deleted or not authorized by Super Admin.');
          toast.error('Access Denied: Your account has been deleted or not authorized.');
          setLoading(false);
          return;
        }

        if (userDocData.suspended || userDocData.accessRevoked) {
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
            createdAt: new Date().toISOString()
          };
          try {
            await setDoc(doc(db, 'users', firebaseUser.uid), newUserProfile, { merge: true });
          } catch (e) {
            console.warn('Could not save super admin profile doc:', e);
          }
        }
      }

      toast.success(cleanEmail === 'patelmunaf90@gmail.com' ? 'Welcome Super Admin! Opening Smart Accounting...' : 'Logged in successfully');
    } catch (err: any) {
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

  // Handle License Activation / Reactivation
  const handleActivateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isOffline) {
      const msg = 'First-Time Activation requires Online Firebase mode.';
      setError(msg);
      toast.error(msg);
      return;
    }

    const normalizedKey = activationKey.trim().toUpperCase();
    const cleanEmail = email.toLowerCase().trim();

    if (!normalizedKey || !cleanEmail) {
      setError('Please enter both License / Activation Key and your Email ID.');
      return;
    }
    if (licenseView === 'activate' && password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (licenseView === 'activate' && password !== confirmPassword) {
      setError('Password and Retype Password do not match.');
      return;
    }

    setLoading(true);
    let tempApp: ReturnType<typeof initializeApp> | null = null;

    try {
      const keyRef = doc(db, 'activation_keys', normalizedKey);
      let keyDocId = normalizedKey;
      let keyData: ActivationKeyRecord | null = null;

      try {
        const snap = await getDocFromServer(keyRef);
        if (snap.exists()) {
          keyData = snap.data() as ActivationKeyRecord;
        }
      } catch {
        const snap = await getDoc(keyRef);
        if (snap.exists()) {
          keyData = snap.data() as ActivationKeyRecord;
        }
      }

      if (!keyData) {
        const q = query(collection(db, 'activation_keys'), where('activationKey', '==', normalizedKey));
        const qSnap = await getDocs(q);
        if (!qSnap.empty) {
          keyDocId = qSnap.docs[0].id;
          keyData = qSnap.docs[0].data() as ActivationKeyRecord;
        }
      }

      if (!keyData) {
        setError('Invalid License Key. Please check the key issued by your Super Administrator.');
        toast.error('Invalid License Key');
        setLoading(false);
        return;
      }

      if (licenseView === 'activate' && keyData.status === 'activated') {
        setError('This License Key has already been activated. Please use "Reactivate Existing License" or Sign In.');
        toast.error('License Key already activated');
        setLoading(false);
        return;
      }

      if (keyData.status === 'revoked') {
        setError('This License Key has been revoked. Contact your Super Administrator for a new key.');
        toast.error('License Key revoked');
        setLoading(false);
        return;
      }

      if ((keyData.email || '').toLowerCase().trim() !== cleanEmail) {
        setError('This License Key is not assigned to this Email ID.');
        toast.error('Email ID does not match License Key');
        setLoading(false);
        return;
      }

      let registeredUid = keyData.activatedUid || '';

      if (licenseView === 'activate' || !registeredUid) {
        const tempAppName = 'activate-' + Date.now();
        tempApp = initializeApp(firebaseConfig, tempAppName);
        const tempAuth = getAuth(tempApp);

        try {
          const cred = await createUserWithEmailAndPassword(tempAuth, cleanEmail, password);
          registeredUid = cred.user.uid;
        } catch (authErr: any) {
          if (authErr.code === 'auth/email-already-in-use') {
            try {
              const existingCred = await signInWithEmailAndPassword(tempAuth, cleanEmail, password);
              registeredUid = existingCred.user.uid;
            } catch {
              setError('An account with this Email ID already exists. Sign in with your existing password or contact Super Admin.');
              toast.error('Email already registered in authentication');
              setLoading(false);
              return;
            }
          } else {
            throw authErr;
          }
        } finally {
          try {
            await tempAuth.signOut();
          } catch {}
          if (tempApp) {
            await deleteApp(tempApp);
            tempApp = null;
          }
        }
      }

      const nowIso = new Date().toISOString();
      await setDoc(
        doc(db, 'users', registeredUid || 'user_' + Date.now()),
        {
          uid: registeredUid || 'user_' + Date.now(),
          email: cleanEmail,
          displayName: keyData.displayName || cleanEmail.split('@')[0],
          role: keyData.role || 'staff',
          suspended: false,
          activationKey: normalizedKey,
          activatedAt: nowIso,
          createdAt: nowIso
        },
        { merge: true }
      );

      await updateDoc(doc(db, 'activation_keys', keyDocId), {
        status: 'activated',
        activatedAt: nowIso,
        activatedUid: registeredUid
      });

      if (password) {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      } else {
        toast.success('License reactivated successfully. Please sign in.');
        setLicenseView('login');
        setLoading(false);
        return;
      }

      toast.success('License activated & verified! Welcome to Smart Accounting.');
    } catch (err: any) {
      setError(err.message || 'License verification failed. Please try again.');
      toast.error(err.message || 'License verification failed');
    } finally {
      if (tempApp) {
        try {
          await deleteApp(tempApp);
        } catch {}
      }
      setLoading(false);
    }
  };

  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-[#081529] via-[#0f2942] to-[#0b3b49] p-4 font-sans select-none relative">
      {/* Top Bar: Theme, Language & Environment */}
      <div className="absolute top-4 right-4 z-10 flex items-center gap-3">
        <div className="flex items-center gap-1.5 bg-[#0b1c36]/80 backdrop-blur-md text-white px-3 py-1.5 text-xs rounded-lg border border-white/15 shadow-sm">
          {isOffline ? (
            <>
              <HardDrive size={13} className="text-emerald-400" />
              <span className="font-semibold text-emerald-300">Offline SQLite Desktop</span>
            </>
          ) : (
            <>
              <Cloud size={13} className="text-amber-400" />
              <span className="font-semibold text-amber-300">Online Firebase Web</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className={`p-2 rounded-lg border transition-colors cursor-pointer backdrop-blur-md ${
            isDark
              ? 'bg-amber-400 text-[#0f2942] border-amber-300'
              : 'bg-[#0b1c36]/80 hover:bg-[#0f2942] text-amber-300 border-white/15'
          }`}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        >
          {isDark ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        <select
          value={i18n.language}
          onChange={(e) => i18n.changeLanguage(e.target.value)}
          className="text-xs bg-[#0b1c36]/80 backdrop-blur-md text-amber-300 border border-white/15 py-1.5 px-3 outline-none rounded-lg font-bold cursor-pointer"
        >
          <option value="en" className="bg-[#0f2942] text-white">English</option>
          <option value="hi" className="bg-[#0f2942] text-white">हिंदी</option>
          <option value="gu" className="bg-[#0f2942] text-white">ગુજરાતી</option>
        </select>
      </div>

      {/* Main Container */}
      <div className="max-w-4xl w-full flex flex-col md:flex-row bg-white border border-white/15 shadow-2xl overflow-hidden rounded-2xl">
        
        {/* Left Column: Product Branding & Info */}
        <div className="md:w-1/2 bg-gradient-to-br from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center space-x-3 mb-6 bg-white/10 p-3 rounded-xl border border-white/15">
              <img 
                src={logoUrl} 
                alt="Global Software Logo" 
                data-keep-light="true"
                className="h-10 w-10 object-contain rounded-full bg-white border border-white/35"
                referrerPolicy="no-referrer"
              />
              <div className="flex flex-col">
                <span className="text-[11px] font-extrabold tracking-widest text-amber-300 uppercase leading-none">Global Software</span>
                <span className="text-[10px] tracking-tight text-sky-200 leading-none mt-1">Empowering Your Digital World</span>
              </div>
            </div>
            
            <h1 className="text-2xl font-black uppercase text-white leading-tight tracking-tight mb-2">
              Smart <br/>
              <span className="text-amber-300">Accounting</span>
            </h1>
            <p className="text-xs text-sky-100/90 leading-relaxed mb-5">
              AI-Powered GST Accounting, Inventory, BRS &amp; Enterprise Billing Workspace.
            </p>

            <div className="space-y-3">
              <div className="flex items-start space-x-3 rounded-xl bg-amber-400/15 border border-amber-300/40 p-3.5 shadow-sm">
                <div className="w-8 h-8 rounded-lg bg-amber-400 text-slate-950 flex items-center justify-center shrink-0 mt-0.5">
                  <Bot size={17} />
                </div>
                <div>
                  <h4 className="text-xs font-extrabold text-amber-200 uppercase tracking-wider">Smart AI Assistant (Alt+A)</h4>
                  <p className="text-[11px] text-sky-50/90 mt-0.5 leading-snug">
                    Type, speak in EN/हिंदी/ગુજ, or attach a bill photo to auto-create companies, budgets, scenarios, batches &amp; full order-to-payment vouchers.
                  </p>
                </div>
              </div>

              <div className="flex items-start space-x-3 rounded-xl bg-emerald-400/15 border border-emerald-300/35 p-3.5 shadow-sm">
                <div className="w-8 h-8 rounded-lg bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles size={17} />
                </div>
                <div>
                  <h4 className="text-xs font-extrabold text-emerald-200 uppercase tracking-wider">Live AI Insights &amp; Analysis</h4>
                  <p className="text-[11px] text-sky-50/90 mt-0.5 leading-snug">
                    Instant plain-language summaries of Profit &amp; Loss, Balance Sheet, GST Payable, Cash Flow, BRS &amp; budget variance alerts.
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2.5 rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5">
                <Shield size={14} className="text-sky-300 shrink-0" />
                <p className="text-[11px] text-sky-100/90">
                  <strong className="text-white">Secure Licensing &amp; Demo Mode</strong> — Online Cloud or Offline Desktop ready.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-white/15 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowDemoVideo(true)}
                className="w-full py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-md transition-colors cursor-pointer"
              >
                <PlayCircle size={15} />
                <span>Demo Video</span>
              </button>
              <button
                type="button"
                onClick={() => setShowQuickTour(true)}
                className="w-full py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-amber-200 border border-amber-300/40 font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition-colors cursor-pointer"
              >
                <Compass size={15} />
                <span>Quick Tour</span>
              </button>
            </div>
            <div className="flex items-center space-x-2 text-[11px] text-sky-100 tracking-tight font-mono">
              <CheckCircle2 size={13} className="text-emerald-300" />
              <span>Monthly, Yearly &amp; Lifetime Editions Supported</span>
            </div>
          </div>
        </div>

        {/* Right Column: Tally-Style License Options Menu & Forms */}
        <div className="md:w-1/2 p-8 flex flex-col justify-center bg-white">
          <div className="text-center mb-5 flex flex-col items-center">
            <img 
              src={logoUrl} 
              alt="Global Software Logo" 
              className="h-14 w-14 object-contain rounded-full border-2 border-amber-400 bg-white shadow-md mb-2.5 animate-in zoom-in-75 duration-300"
              referrerPolicy="no-referrer"
            />
            <h2 className="text-base font-extrabold text-[#0f2942] uppercase tracking-wider">
              {licenseView === 'menu' && 'License & Activation Hub'}
              {licenseView === 'login' && 'Sign In to Account'}
              {licenseView === 'activate' && 'Activate New License'}
              {licenseView === 'reactivate' && 'Reactivate Existing License'}
            </h2>
            <div className="text-[11px] text-slate-500 mt-1">
              © Global Software | <a href="mailto:patelmunaf90@gmail.com" className="text-blue-600 font-semibold hover:underline">patelmunaf90@gmail.com</a>
            </div>
          </div>

          {/* 1. TALLY-STYLE STARTUP LICENSE MENU */}
          {licenseView === 'menu' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 text-center mb-2 font-medium">
                Please select your preferred license activation or workspace mode:
              </p>

              {/* Option A: Demo Mode */}
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  setLoading(true);
                  try {
                    await authService.enterDemoMode();
                    toast.success('Demo Mode active — Voucher dates allowed: 1st & 2nd of every month.');
                  } catch (err: any) {
                    toast.error('Could not start Demo Mode: ' + (err?.message || 'Unknown error'));
                  } finally {
                    setLoading(false);
                  }
                }}
                className="w-full text-left p-3.5 rounded-xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50/50 transition-all flex items-center justify-between group cursor-pointer shadow-2xs disabled:opacity-60"
              >
                <div>
                  <div className="text-xs font-bold text-[#0f2942] uppercase tracking-wide group-hover:text-blue-600">
                    A. Continue in Demo Mode
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Direct access. Voucher dates restricted to 1st and 2nd of each month.
                  </div>
                </div>
                <ArrowRight size={16} className="text-slate-400 group-hover:text-blue-600 transition-transform group-hover:translate-x-1" />
              </button>

              {/* Option B: Activate New License */}
              <div className="rounded-xl border border-amber-300 bg-amber-50/40 hover:border-amber-500 hover:bg-amber-50 transition-all shadow-2xs overflow-hidden">
                <button
                  type="button"
                  onClick={() => setLicenseView('activate')}
                  className="w-full text-left p-3.5 flex items-center justify-between group cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-bold text-amber-900 uppercase tracking-wide">
                      B. Activate New License
                    </div>
                    <div className="text-[11px] text-amber-800/80 mt-0.5">
                      Enter License Key &amp; register email with secure server verification.
                    </div>
                  </div>
                  <KeyRound size={16} className="text-amber-600 group-hover:scale-110 transition-transform shrink-0 ml-2" />
                </button>
                <div className="px-3.5 py-2 bg-amber-100/70 border-t border-amber-200/80 text-[11px] text-amber-950 font-medium">
                  For license key visit :{' '}
                  <a
                    href={LICENSE_PORTAL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold text-blue-700 hover:text-blue-900 underline break-all"
                  >
                    {LICENSE_PORTAL_URL}
                  </a>
                </div>
              </div>

              {/* Option C: Reactivate Existing License */}
              <button
                type="button"
                onClick={() => setLicenseView('reactivate')}
                className="w-full text-left p-3.5 rounded-xl border border-slate-200 hover:border-indigo-500 hover:bg-indigo-50/50 transition-all flex items-center justify-between group cursor-pointer shadow-2xs"
              >
                <div>
                  <div className="text-xs font-bold text-[#0f2942] uppercase tracking-wide group-hover:text-indigo-600">
                    C. Reactivate Existing License
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Reactivate subscription on authorized device &amp; check device limits.
                  </div>
                </div>
                <Shield size={16} className="text-slate-400 group-hover:text-indigo-600 transition-transform" />
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setLicenseView('login')}
                  className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                >
                  Already have an account? Sign In directly
                </button>
              </div>
            </div>
          )}

          {/* 2. STANDARD LOGIN FORM */}
          {licenseView === 'login' && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">{t('email')}</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600"
                    placeholder="administrator@company.com"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">Password</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600"
                    placeholder="••••••••"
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

              {error && (
                <div className="p-3 bg-rose-50 text-rose-700 text-xs rounded-lg border border-rose-200 font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider shadow-md cursor-pointer disabled:opacity-60"
              >
                {loading ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div> : <><LogIn size={15} /><span>{t('login')}</span></>}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setLicenseView('menu')}
                  className="text-xs font-bold text-slate-500 hover:text-[#0f2942] hover:underline cursor-pointer"
                >
                  ← Back to License Menu
                </button>
              </div>
            </form>
          )}

          {/* 3. ACTIVATE NEW LICENSE FORM (OPTION B) */}
          {licenseView === 'activate' && (
            <form onSubmit={handleActivateAccount} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">License Key</label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-500" size={15} />
                  <input
                    type="text"
                    required
                    value={activationKey}
                    onChange={(e) => setActivationKey(e.target.value.toUpperCase())}
                    className="w-full pl-9 pr-3 py-2 bg-amber-50/50 border border-amber-300 text-slate-900 rounded-lg text-xs font-mono font-bold tracking-wider uppercase outline-none focus:bg-white focus:border-amber-600"
                    placeholder="GS-XXXX-XXXX-XXXX"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">Registered Email ID</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white"
                    placeholder="assigned@company.com"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">Create Password</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white"
                    placeholder="Minimum 6 characters"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">Retype Password</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white"
                    placeholder="Re-enter password"
                  />
                </div>
              </div>

              {error && (
                <div className="p-3 bg-rose-50 text-rose-700 text-xs rounded-lg border border-rose-200 font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-amber-500 to-orange-600 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider shadow-md cursor-pointer disabled:opacity-60"
              >
                {loading ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div> : <><CheckCircle2 size={15} /><span>Activate &amp; Verify License</span></>}
              </button>

              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 font-medium text-center">
                For license key visit :{' '}
                <a
                  href={LICENSE_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-blue-700 hover:text-blue-900 underline break-all"
                >
                  {LICENSE_PORTAL_URL}
                </a>
              </div>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setLicenseView('menu')}
                  className="text-xs font-bold text-slate-500 hover:text-[#0f2942] hover:underline cursor-pointer"
                >
                  ← Back to License Menu
                </button>
              </div>
            </form>
          )}

          {/* 4. REACTIVATE LICENSE FORM (OPTION C) */}
          {licenseView === 'reactivate' && (
            <form onSubmit={handleActivateAccount} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">Existing License Key</label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 text-indigo-500" size={15} />
                  <input
                    type="text"
                    required
                    value={activationKey}
                    onChange={(e) => setActivationKey(e.target.value.toUpperCase())}
                    className="w-full pl-9 pr-3 py-2 bg-indigo-50/50 border border-indigo-300 text-slate-900 rounded-lg text-xs font-mono font-bold tracking-wider uppercase outline-none focus:bg-white"
                    placeholder="GS-XXXX-XXXX-XXXX"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">Registered Email ID</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white"
                    placeholder="assigned@company.com"
                  />
                </div>
              </div>

              {error && (
                <div className="p-3 bg-rose-50 text-rose-700 text-xs rounded-lg border border-rose-200 font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-indigo-600 to-blue-600 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider shadow-md cursor-pointer disabled:opacity-60"
              >
                {loading ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div> : <><Shield size={15} /><span>Reactivate Subscription</span></>}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setLicenseView('menu')}
                  className="text-xs font-bold text-slate-500 hover:text-[#0f2942] hover:underline cursor-pointer"
                >
                  ← Back to License Menu
                </button>
              </div>
            </form>
          )}

        </div>

      </div>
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
