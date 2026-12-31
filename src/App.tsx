import React, { useEffect, useState } from 'react';
import { BrowserRouter, HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { User, Ledger } from './types';
import { getGroupCategory } from './constants';
import Layout from './components/Layout';
import MasterSelection from './pages/MasterSelection';
import Dashboard from './pages/Dashboard';
import Ledgers from './pages/Ledgers';
import Groups from './pages/Groups';
import Units from './pages/Units';
import Godowns from './pages/Godowns';
import Vouchers from './pages/Vouchers';
import Inventory from './pages/Inventory';
import CostCenters from './pages/CostCenters';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import CompanyManagement from './pages/CompanyManagement';
import Payroll from './pages/Payroll';
import BudgetsScenarios from './pages/BudgetsScenarios';
import PriceLists from './pages/PriceLists';
import ChequePrinting from './pages/ChequePrinting';
import StockGroups from './pages/StockGroups';
import Gateway from './pages/Gateway';
import VoucherTypes from './pages/VoucherTypes';
import Login from './pages/Login';
import LoginSplash from './components/LoginSplash';
import SuperAdminPanel from './components/SuperAdminPanel';
import { CompanyProvider, useCompany } from './contexts/CompanyContext';
import { WorkingDateProvider } from './contexts/WorkingDateContext';
import { dataService, authService, isElectronEnvironment } from './services/dataService';
import { toast, Toaster } from 'sonner';
import { useTheme } from './lib/useTheme';
import { hasActiveSession, clearActiveSession } from './lib/authSession';
import './i18n';

function AppContent() {
  useTheme();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const { activeCompany } = useCompany();
  const isOffline = isElectronEnvironment();
  const [viewingSuperAdminAccounting, setViewingSuperAdminAccounting] = useState(false);
  const [showLoginSplash, setShowLoginSplash] = useState(false);
  const prevUserUidRef = React.useRef<string | null>(null);
  const authSettledOnceRef = React.useRef(false);

  useEffect(() => {
    if (loading) return;

    const currentUid = user?.uid || null;
    const prevUid = prevUserUidRef.current;

    if (!authSettledOnceRef.current) {
      authSettledOnceRef.current = true;
      prevUserUidRef.current = currentUid;
      if (currentUid) {
        try {
          if (sessionStorage.getItem('smartAccounting_splashShown') !== 'true') {
            sessionStorage.setItem('smartAccounting_splashShown', 'true');
            setShowLoginSplash(true);
          }
        } catch {
          setShowLoginSplash(true);
        }
      }
      return;
    }

    if (!prevUid && currentUid) {
      try {
        sessionStorage.setItem('smartAccounting_splashShown', 'true');
      } catch {
        // Ignore storage errors
      }
      setShowLoginSplash(true);
    } else if (prevUid && !currentUid) {
      try {
        sessionStorage.removeItem('smartAccounting_splashShown');
      } catch {
        // Ignore storage errors
      }
      setShowLoginSplash(false);
    }

    prevUserUidRef.current = currentUid;
  }, [loading, user?.uid]);

  // Prevent mouse-wheel scroll from accidentally changing any manual number/amount input
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        document.activeElement === target
      ) {
        target.blur();
      }
    };
    window.addEventListener('wheel', handleWheel, { passive: true });
    return () => window.removeEventListener('wheel', handleWheel);
  }, []);

  // Auth Listener with Real-Time User Profile Sync
  useEffect(() => {
    console.log("Setting up auth listener (offline/online dual support)");
    let unsubscribeUserDoc: (() => void) | null = null;

    const unsubscribeAuth = authService.onAuthStateChanged(async (authUser) => {
      console.log("Auth state changed:", authUser?.uid);
      
      // Clean up previous user doc subscription first
      if (unsubscribeUserDoc) {
        unsubscribeUserDoc();
        unsubscribeUserDoc = null;
      }

      try {
        if (authUser) {
          // If the app was closed and reopened without signing out, force a fresh login
          if (!hasActiveSession()) {
            console.log("Stale persisted session detected after app reopen. Signing out.");
            try {
              sessionStorage.removeItem('smartAccounting_splashShown');
            } catch {
              // Ignore storage errors
            }
            setUser(null);
            await authService.signOut();
            setLoading(false);
            return;
          }

          const uid = authUser.uid;

          // If running in offline desktop workstation
          if (isOffline || authUser.isLocalUser) {
            const localUser: User = {
              uid: uid,
              email: authUser.email || 'offline@smartaccounting.local',
              displayName: authUser.displayName || 'Offline Administrator',
              role: authUser.role === 'staff' ? 'staff' : 'admin',
              suspended: false,
              createdAt: new Date().toISOString()
            };
            setUser(localUser);
            setLoading(false);
            return;
          }
          
          // Online Firebase check
          const userDoc = await dataService.getDocument<User>('users', uid);

          if (userDoc && (userDoc.suspended || (userDoc as any).accessRevoked) && authUser.email !== 'patelmunaf90@gmail.com') {
            console.log("User doc is marked suspended! Signing out immediately.");
            toast.error('Your account is suspended or access has been revoked.');
            setUser(null);
            await authService.signOut();
            setLoading(false);
            return;
          }

          if (!userDoc) {
            if (authUser.email?.toLowerCase().trim() !== 'patelmunaf90@gmail.com') {
              console.log("User doc does not exist and not super admin. Signing out.");
              toast.error('Access Denied: Your account has not been authorized or approved by the Super Administrator.');
              setUser(null);
              await authService.signOut();
              setLoading(false);
              return;
            }

            console.log("User doc does not exist yet. Auto-creating user profile for:", uid);
            const newUser: User = {
              uid: uid,
              email: authUser.email || 'user@smartaccounting.com',
              displayName: authUser.displayName || 'Super Admin',
              role: 'admin',
              suspended: false,
              createdAt: new Date().toISOString()
            };
            try {
              await dataService.setDocument('users', uid, newUser);
            } catch (createErr) {
              console.warn("Could not write user profile to server:", createErr);
            }
            setUser(newUser);
          } else {
            setUser(userDoc);
          }

          console.log("Subscribing to user doc in real-time: ", uid);

          unsubscribeUserDoc = dataService.onSnapshotDoc<User>('users', uid, async (docData) => {
            try {
              if (authUser.email?.toLowerCase().trim() !== 'patelmunaf90@gmail.com') {
                if (!docData || docData.suspended || (docData as any).accessRevoked) {
                  console.log("User document deleted or suspended in real-time! Kicking out.");
                  toast.error('Access Denied: Your account has been suspended or deleted by the Super Administrator.');
                  await authService.signOut();
                  setUser(null);
                  setLoading(false);
                  return;
                }
              }
              if (docData) {
                setUser(docData);
              }
            } catch (err) {
              console.error("Error in user doc real-time snapshot listener:", err);
            } finally {
              setLoading(false);
            }
          }, (snapError) => {
            console.error("User doc snapshot subscription failed:", snapError);
            setLoading(false);
          });
        } else {
          console.log("No authenticated user, setting user to null");
          clearActiveSession();
          setUser(null);
          setLoading(false);
        }
      } catch (error) {
        console.error("Auth initialization error:", error);
        setLoading(false);
      }
    });

    return () => {
      console.log("Cleaning up auth listener");
      unsubscribeAuth();
      if (unsubscribeUserDoc) {
        unsubscribeUserDoc();
      }
    };
  }, [isOffline]);

  // Ledger & Defaults Logic
  useEffect(() => {
    if (!user || !activeCompany?.id) return;

    let unsubscribeLedgers: (() => void) | null = null;
    const uid = user.uid;
    const companyId = activeCompany.id;

    const initializeCompanyData = async () => {
      try {
        const cashId = `default_cash_${companyId}`;
        const plId = `default_pl_${companyId}`;
        const purchaseId = `default_purchase_${companyId}`;
        const salesId = `default_sales_${companyId}`;
        const cgstId = `default_cgst_${companyId}`;
        const sgstId = `default_sgst_${companyId}`;
        const igstId = `default_igst_${companyId}`;
        const utgstId = `default_utgst_${companyId}`;

        const [cashDoc, plDoc, purchaseDoc, salesDoc, cgstDoc, sgstDoc, igstDoc, utgstDoc] = await Promise.all([
          dataService.getDocument<Ledger>('ledgers', cashId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', plId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', purchaseId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', salesId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', cgstId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', sgstId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', igstId).catch(() => null),
          dataService.getDocument<Ledger>('ledgers', utgstId).catch(() => null)
        ]);

        if (!cashDoc) {
          try {
            await dataService.setDocument('ledgers', cashId, {
              name: 'Cash',
              group: 'Cash-in-Hand',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize cash ledger:', e);
          }
        }

        if (!plDoc) {
          try {
            await dataService.setDocument('ledgers', plId, {
              name: 'Profit & Loss A/c',
              group: 'Reserves & Surplus',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize pl ledger:', e);
          }
        }

        if (!purchaseDoc) {
          try {
            await dataService.setDocument('ledgers', purchaseId, {
              name: 'Purchase A/c',
              group: 'Purchase Accounts',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize purchase ledger:', e);
          }
        }

        if (!salesDoc) {
          try {
            await dataService.setDocument('ledgers', salesId, {
              name: 'Sales A/c',
              group: 'Sales Accounts',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize sales ledger:', e);
          }
        }

        if (!cgstDoc) {
          try {
            await dataService.setDocument('ledgers', cgstId, {
              name: 'CGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize cgst ledger:', e);
          }
        }

        if (!sgstDoc) {
          try {
            await dataService.setDocument('ledgers', sgstId, {
              name: 'SGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize sgst ledger:', e);
          }
        }

        if (!igstDoc) {
          try {
            await dataService.setDocument('ledgers', igstId, {
              name: 'IGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize igst ledger:', e);
          }
        }

        if (!utgstDoc) {
          try {
            await dataService.setDocument('ledgers', utgstId, {
              name: 'UTGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: companyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            });
          } catch (e) {
            console.warn('Could not initialize utgst ledger:', e);
          }
        }

        const conditions = [
          { field: 'companyId', operator: '==' as const, value: companyId }
        ];

        unsubscribeLedgers = dataService.onSnapshotCollection<Ledger>('ledgers', conditions, async (ledgers) => {
          const plId = `default_pl_${companyId}`;
          
          let totalIncome = 0;
          let totalExpenses = 0;

          ledgers.forEach(l => {
            if (l.id === plId) return;
            const category = getGroupCategory(l.group);
            if (category === 'Income') {
              totalIncome += -l.currentBalance;
            } else if (category === 'Expenses') {
              totalExpenses += l.currentBalance;
            }
          });

          const netProfit = totalIncome - totalExpenses;
          const currentPl = ledgers.find(d => d.id === plId);
          if (currentPl && currentPl.currentBalance !== -netProfit) {
            try {
              await dataService.updateDocument('ledgers', plId, { currentBalance: -netProfit });
            } catch (err) {
              // Ignore background balance update permissions error
            }
          }
        }, (err) => {
          console.warn("Company ledgers snapshot notice:", err?.message || err);
        });
      } catch (error: any) {
        const msg = error?.message || String(error);
        if (msg.includes('permission') || msg.includes('insufficient permissions')) {
          console.warn("Company data initialization notice:", msg);
        } else {
          console.error("Error initializing company data:", error);
        }
      }
    };

    initializeCompanyData();

    return () => {
      if (unsubscribeLedgers) unsubscribeLedgers();
    };
  }, [user?.uid, activeCompany?.id]);

  if (loading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#e8eef5] font-sans">
        <div className="bg-white border border-slate-200 rounded-xl shadow-md overflow-hidden w-72">
          <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] px-4 py-2.5 flex items-center justify-center gap-2">
            <img
              src="/assets/aistudio/global_software_square.png"
              alt="Global Software Logo"
              data-keep-light="true"
              className="w-6 h-6 rounded-md object-contain bg-white p-0.5 border border-white/30"
            />
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Smart Accounting
            </span>
          </div>
          <div className="p-6 flex flex-col items-center space-y-3">
            <div className="animate-spin rounded-full h-9 w-9 border-2 border-slate-200 border-t-[#0f2942]"></div>
            <span className="text-xs uppercase font-bold text-[#0f2942] tracking-wider">Loading Workspace...</span>
          </div>
        </div>
      </div>
    );
  }

  if (user && showLoginSplash) {
    return (
      <LoginSplash
        userName={user.displayName || user.email?.split('@')[0]}
        onComplete={() => setShowLoginSplash(false)}
      />
    );
  }

  const isElectronOrFile = isOffline || (typeof window !== 'undefined' && window.location.protocol === 'file:');
  const AppRouter = isElectronOrFile ? HashRouter : BrowserRouter;

  const isSuperAdmin = user?.email?.toLowerCase().trim() === 'patelmunaf90@gmail.com';

  if (user && isSuperAdmin && !viewingSuperAdminAccounting) {
    return (
      <SuperAdminPanel 
        user={user} 
        onSwitchToAccounting={() => setViewingSuperAdminAccounting(true)} 
      />
    );
  }

  return (
    <AppRouter>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
        <Route
          path="/"
          element={
            user ? (
              <Layout user={user} onReturnToSuperAdmin={isSuperAdmin ? () => setViewingSuperAdminAccounting(false) : undefined} />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        >
          <Route index element={<Gateway />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="gateway" element={<Gateway />} />
          <Route path="masters" element={<MasterSelection />} />
          <Route path="ledgers" element={<Ledgers />} />
          <Route path="groups" element={<Groups />} />
          <Route path="units" element={<Units />} />
          <Route path="godowns" element={<Godowns />} />
          <Route path="cost-centers" element={<CostCenters />} />
          <Route path="voucher-types" element={<VoucherTypes />} />
          <Route path="vouchers" element={<Vouchers />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<Settings />} />
          <Route path="company" element={<CompanyManagement />} />
          <Route path="stock-groups" element={<StockGroups />} />
          <Route path="payroll" element={<Payroll />} />
          <Route path="budgets" element={<BudgetsScenarios />} />
          <Route path="price-lists" element={<PriceLists />} />
          <Route path="cheque-printing" element={<ChequePrinting />} />
        </Route>
        <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
      </Routes>
    </AppRouter>
  );
}

export default function App() {
  return (
    <CompanyProvider>
      <WorkingDateProvider>
        <Toaster position="top-right" richColors />
        <AppContent />
      </WorkingDateProvider>
    </CompanyProvider>
  );
}
