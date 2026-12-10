import React, { useState } from 'react';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db, firebaseConfig } from '../firebase';
import { doc, getDoc, getDocFromServer, setDoc, updateDoc, query, collection, where, getDocs } from 'firebase/firestore';
import { authService, isElectronEnvironment } from '../services/dataService';
import { useTranslation } from 'react-i18next';
import { LogIn, Mail, Lock, Shield, BarChart3, FileSpreadsheet, CheckCircle2, HardDrive, Cloud, KeyRound, Eye, EyeOff, ArrowRight, Sun, Moon } from 'lucide-react';
import { toast } from 'sonner';
import { ActivationKeyRecord } from '../types';
import { useTheme } from '../lib/useTheme';
import logoUrl from '../assets/images/global_software_logo_1781701883016.jpg';

export default function Login() {
  const { t, i18n } = useTranslation();
  const { isDark, toggleTheme } = useTheme();
  const [mode, setMode] = useState<'login' | 'activate'>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('mode') === 'activate' ? 'activate' : 'login';
    } catch {
      return 'login';
    }
  });
  const [activationKey, setActivationKey] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const isOffline = isElectronEnvironment();

  const switchMode = (nextMode: 'login' | 'activate') => {
    setMode(nextMode);
    setError('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const cleanEmail = email.toLowerCase().trim();

    try {
      if (isOffline) {
        // Offline Desktop login
        await authService.signInLocal(cleanEmail, password);
        toast.success('Logged in to Offline Desktop Workspace');
        setLoading(false);
        return;
      }

      // Online Web login via Firebase
      const userCredential = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const firebaseUser = userCredential.user;

      // Force check on server to bypass client-side cache for deleted/suspended users
      let userDocData: any = null;
      let userDocExists = false;

      try {
        const docSnap = await getDocFromServer(doc(db, 'users', firebaseUser.uid));
        if (docSnap.exists()) {
          userDocExists = true;
          userDocData = docSnap.data();
        }
      } catch (serverErr) {
        console.warn('Fallback to local document get:', serverErr);
        const docSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
        if (docSnap.exists()) {
          userDocExists = true;
          userDocData = docSnap.data();
        }
      }

      // Fallback check by email if doc by UID wasn't found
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
        // Super Admin self profile check / creation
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
      setError('Please enter both Activation Key and your Email ID.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Retype Password do not match.');
      return;
    }

    setLoading(true);
    let tempApp: ReturnType<typeof initializeApp> | null = null;

    try {
      // 1. Fetch Activation Key from Firestore server first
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

      // Fallback query if document ID differs from activationKey field
      if (!keyData) {
        const q = query(collection(db, 'activation_keys'), where('activationKey', '==', normalizedKey));
        const qSnap = await getDocs(q);
        if (!qSnap.empty) {
          keyDocId = qSnap.docs[0].id;
          keyData = qSnap.docs[0].data() as ActivationKeyRecord;
        }
      }

      if (!keyData) {
        setError('Invalid Activation Key. Please check the key issued by your Super Admin.');
        toast.error('Invalid Activation Key');
        return;
      }

      if (keyData.status === 'activated') {
        setError('This Activation Key has already been used. Please sign in with your Email & Password.');
        toast.error('Activation Key already used');
        return;
      }

      if (keyData.status === 'revoked') {
        setError('This Activation Key has been revoked. Contact your Super Admin for a new key.');
        toast.error('Activation Key revoked');
        return;
      }

      if ((keyData.email || '').toLowerCase().trim() !== cleanEmail) {
        setError('This Activation Key is not assigned to this Email ID.');
        toast.error('Email ID does not match Activation Key');
        return;
      }

      // 2. Provision Auth account on secondary instance so primary auth listener never triggers prematurely before users/{uid} exists
      const tempAppName = 'activate-' + Date.now();
      tempApp = initializeApp(firebaseConfig, tempAppName);
      const tempAuth = getAuth(tempApp);

      let registeredUid = '';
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
            return;
          }
        } else {
          throw authErr;
        }
      } finally {
        try {
          await tempAuth.signOut();
        } catch {
          // ignore cleanup signOut errors
        }
        if (tempApp) {
          await deleteApp(tempApp);
          tempApp = null;
        }
      }

      // 3. Create authorized user document and mark Activation Key as activated
      const nowIso = new Date().toISOString();
      await setDoc(
        doc(db, 'users', registeredUid),
        {
          uid: registeredUid,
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

      // 4. Sign into primary auth instance cleanly
      await signInWithEmailAndPassword(auth, cleanEmail, password);
      toast.success('Account activated & logged in! Welcome to Smart Accounting.');
    } catch (err: any) {
      if (err.code === 'auth/operation-not-allowed') {
        setError('Email/Password login is not enabled in Firebase Console.');
        toast.error('Email/Password login is not enabled');
      } else {
        setError(err.message || 'Activation failed. Please try again.');
        toast.error(err.message || 'Activation failed');
      }
    } finally {
      if (tempApp) {
        try {
          await deleteApp(tempApp);
        } catch {
          // ignore cleanup failure
        }
      }
      setLoading(false);
    }
  };

  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-[#081529] via-[#0f2942] to-[#0b3b49] p-4 font-sans select-none relative">
      {/* Language Selector & Environment Badge */}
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
        
        {/* Left Column: Product Advertising / Features Section */}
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
            <p className="text-xs text-sky-100/90 leading-relaxed mb-6">
              The ultimate high-performance enterprise accounting system with seamless Online Cloud &amp; Offline Windows Desktop dual architecture.
            </p>

            <div className="space-y-3">
              <div className="flex items-start space-x-3 rounded-xl bg-white/10 border border-white/15 p-3.5">
                <Shield size={16} className="text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Dual Storage Architecture</h4>
                  <p className="text-[11px] text-sky-100/85 mt-0.5">Operate online with Google Firebase or 100% offline with zero-internet local SQLite.</p>
                </div>
              </div>

              <div className="flex items-start space-x-3 rounded-xl bg-white/10 border border-white/15 p-3.5">
                <BarChart3 size={16} className="text-sky-300 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Real-time Advanced Insights</h4>
                  <p className="text-[11px] text-sky-100/85 mt-0.5">Instantly track low stock alerts, top pending debtors, outstanding payments, and financial ratios.</p>
                </div>
              </div>

              <div className="flex items-start space-x-3 rounded-xl bg-white/10 border border-white/15 p-3.5">
                <FileSpreadsheet size={16} className="text-emerald-300 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Instant Export (PDF/Excel)</h4>
                  <p className="text-[11px] text-sky-100/85 mt-0.5">Generate daily daybooks, ledgers, trial balances, and tax vouchers. Export and print completely offline.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-white/15">
            <div className="flex items-center space-x-2 text-[11px] text-sky-100 tracking-tight font-mono">
              <CheckCircle2 size={13} className="text-emerald-300" />
              <span>Multi-currency &amp; GST Tax Calculation Ready</span>
            </div>
          </div>
        </div>

        {/* Right Column: Login & First-Time Activation Form Panel */}
        <div className="md:w-1/2 p-8 flex flex-col justify-center bg-white">
          <div className="text-center mb-5 flex flex-col items-center">
            <img 
              src={logoUrl} 
              alt="Global Software Logo" 
              className="h-14 w-14 object-contain rounded-full border-2 border-amber-400 bg-white shadow-md mb-2.5 animate-in zoom-in-75 duration-300"
              referrerPolicy="no-referrer"
            />
            <h2 className="text-base font-extrabold text-[#0f2942] uppercase tracking-wider">
              {mode === 'activate' ? 'Activate Your Account' : `${t('login')} to Account`}
            </h2>
            <div className="text-[11px] text-slate-500 mt-1">
              © Global Software | <a href="mailto:patelmunaf90@gmail.com" className="text-blue-600 font-semibold hover:underline">patelmunaf90@gmail.com</a>
            </div>
            <p className="text-blue-700 mt-2.5 bg-blue-50 px-3 py-1 rounded-lg border border-blue-200 uppercase font-bold text-[10px] tracking-wide">
              {mode === 'activate' ? 'First-Time User Activation' : t('welcome')}
            </p>
          </div>

          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 mb-5">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-[#0f2942] shadow-sm border border-slate-200'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <LogIn size={13} />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('activate')}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                mode === 'activate'
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <KeyRound size={13} />
              <span>First-Time Activation</span>
            </button>
          </div>

          {mode === 'login' ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">
                  {t('email')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                    placeholder="administrator@company.com"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">
                  Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    tabIndex={-1}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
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
                className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider shadow-md cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                ) : (
                  <>
                    <LogIn size={15} />
                    <span>{t('login')}</span>
                  </>
                )}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => switchMode('activate')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 hover:text-amber-800 hover:underline cursor-pointer"
                >
                  <KeyRound size={12} />
                  <span>Have an Activation Key? Activate account</span>
                  <ArrowRight size={12} />
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleActivateAccount} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">
                  Activation Key
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-500" size={15} />
                  <input
                    type="text"
                    required
                    value={activationKey}
                    onChange={(e) => setActivationKey(e.target.value.toUpperCase())}
                    className="w-full pl-9 pr-3 py-2 bg-amber-50/50 border border-amber-300 text-slate-900 rounded-lg text-xs font-mono font-bold tracking-wider uppercase outline-none focus:bg-white focus:border-amber-600 focus:ring-2 focus:ring-amber-500/20 transition-all"
                    placeholder="GS-XXXX-XXXX-XXXX"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">
                  Email ID (User ID)
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                    placeholder="assigned@company.com"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">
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
                    className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                    placeholder="Minimum 6 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    tabIndex={-1}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-[#0f2942] uppercase tracking-wider">
                    Retype Password
                  </label>
                  {passwordsMatch && (
                    <span className="text-[10px] font-bold text-emerald-600">Passwords match</span>
                  )}
                  {passwordsMismatch && (
                    <span className="text-[10px] font-bold text-rose-600">Passwords do not match</span>
                  )}
                </div>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className={`w-full pl-9 pr-9 py-2 bg-slate-50 border text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white transition-all ${
                      passwordsMismatch
                        ? 'border-rose-400 focus:border-rose-600 focus:ring-2 focus:ring-rose-500/20'
                        : passwordsMatch
                        ? 'border-emerald-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20'
                        : 'border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20'
                    }`}
                    placeholder="Re-enter password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    tabIndex={-1}
                    aria-label={showConfirmPassword ? 'Hide retyped password' : 'Show retyped password'}
                  >
                    {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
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
                className="w-full bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider shadow-md cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                ) : (
                  <>
                    <CheckCircle2 size={15} />
                    <span>Complete Activation &amp; Login</span>
                  </>
                )}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-[11px] font-bold text-slate-500 hover:text-[#0f2942] hover:underline cursor-pointer"
                >
                  Already activated? Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>

      </div>
    </div>
  );
}
