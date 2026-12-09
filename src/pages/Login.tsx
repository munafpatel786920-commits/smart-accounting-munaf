import React, { useState } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db } from '../firebase';
import { doc, getDoc, getDocFromServer, setDoc, query, collection, where, getDocs } from 'firebase/firestore';
import { authService, isElectronEnvironment } from '../services/dataService';
import { useTranslation } from 'react-i18next';
import { LogIn, Mail, Lock, Shield, BarChart3, FileSpreadsheet, Sparkles, CheckCircle2, HardDrive, Cloud } from 'lucide-react';
import { toast } from 'sonner';
import logoUrl from '../assets/images/global_software_logo_1781701883016.jpg';

export default function Login() {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const isOffline = isElectronEnvironment();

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

        {/* Right Column: Login Form Panel */}
        <div className="md:w-1/2 p-8 flex flex-col justify-center bg-white">
          <div className="text-center mb-6 flex flex-col items-center">
            <img 
              src={logoUrl} 
              alt="Global Software Logo" 
              className="h-16 w-16 object-contain rounded-full border-2 border-amber-400 bg-white shadow-md mb-3 animate-in zoom-in-75 duration-300"
              referrerPolicy="no-referrer"
            />
            <h2 className="text-base font-extrabold text-[#0f2942] uppercase tracking-wider">{t('login')} to Account</h2>
            <div className="text-[11px] text-slate-500 mt-1.5">
              © Global Software | <a href="mailto:patelmunaf90@gmail.com" className="text-blue-600 font-semibold hover:underline">patelmunaf90@gmail.com</a>
            </div>
            <p className="text-blue-700 mt-3 bg-blue-50 px-3 py-1 rounded-lg border border-blue-200 uppercase font-bold text-[10px] tracking-wide">{t('welcome')}</p>
          </div>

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
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 text-slate-900 rounded-lg text-xs font-semibold outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  placeholder="••••••••"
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
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-2.5 rounded-xl transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider shadow-md cursor-pointer"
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
          </form>


        </div>

      </div>
    </div>
  );
}
