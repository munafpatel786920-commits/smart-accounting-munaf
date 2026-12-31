import { IDataService, AuthUser } from './types';
import { FirebaseDataService } from './firebaseService';
import { LocalSqliteService } from './localSqliteService';
import { markActiveSession, clearActiveSession } from '../../lib/authSession';

const DEMO_MODE_KEY = 'smartAccounting_demoMode';
const AUTH_MODE_EVENT = 'smartAccounting-auth-mode-change';
let demoModeMemoryFlag = false;

function safeSetStorage(key: string, value: string) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage errors
  }
}

function safeRemoveStorage(key: string) {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage?.removeItem(key);
      // Clean up any legacy persistent flag from earlier versions
      window.localStorage?.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

// Clear legacy localStorage demo flag so reopening the app requires fresh sign-in
if (typeof window !== 'undefined') {
  try {
    window.localStorage?.removeItem(DEMO_MODE_KEY);
  } catch {
    // Ignore storage errors
  }
}

// Determine environment
function detectIsElectron(): boolean {
  if (typeof window !== 'undefined') {
    if (window.electronAPI?.isElectron) return true;
    const userAgent = navigator.userAgent.toLowerCase();
    if (userAgent.indexOf(' electron/') > -1) return true;
  }
  return false;
}

export function isDemoMode(): boolean {
  if (demoModeMemoryFlag) return true;
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage?.getItem(DEMO_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

// Singleton instances
const firebaseInstance = new FirebaseDataService();
const sqliteInstance = new LocalSqliteService();

export function isElectronEnvironment(): boolean {
  return detectIsElectron();
}

export function getDataService(): IDataService {
  if (isElectronEnvironment() || isDemoMode()) {
    return sqliteInstance;
  }
  return firebaseInstance;
}

// Primary exported DataService
export const dataService: IDataService = new Proxy({} as IDataService, {
  get(_target, prop) {
    const activeService = getDataService() as any;
    const value = activeService[prop];
    if (typeof value === 'function') {
      return value.bind(activeService);
    }
    return value;
  }
});

async function seedDemoWorkspaceIfEmpty(demoUid: string) {
  try {
    const existingCompanies = await sqliteInstance.getDocuments('companies');
    if (existingCompanies && existingCompanies.length > 0) return;

    const now = new Date().toISOString();
    const companyId = 'demo_company_01';

    await sqliteInstance.setDocument('companies', companyId, {
      id: companyId,
      name: 'Demo Enterprise (Educational)',
      address: '101 Business Park, Demo City',
      phone: '9999999999',
      email: 'demo@smartaccounting.local',
      gstNumber: '24DEMOG1234F1Z5',
      country: 'India',
      state: 'Gujarat',
      currencySymbol: '₹',
      currencyCode: 'INR',
      taxType: 'GST',
      taxLabel: 'GSTIN',
      defaultTaxRate: 18,
      financialYear: '2025-2026',
      enableGst: true,
      enableDiscount: true,
      enableGodowns: true,
      enableBatches: false,
      enableCostCenters: true,
      enableBudgetsAndScenarios: true,
      createdBy: demoUid,
      createdAt: now
    });

    await sqliteInstance.setDocument('ledgers', `default_cash_${companyId}`, {
      name: 'Cash',
      group: 'Cash-in-Hand',
      openingBalance: 50000,
      balanceType: 'Dr',
      currentBalance: 50000,
      companyId,
      createdBy: demoUid,
      createdAt: now
    });

    await sqliteInstance.setDocument('ledgers', `default_sales_${companyId}`, {
      name: 'Sales A/c',
      group: 'Sales Accounts',
      openingBalance: 0,
      currentBalance: 0,
      companyId,
      createdBy: demoUid,
      createdAt: now
    });

    await sqliteInstance.setDocument('ledgers', `default_purchase_${companyId}`, {
      name: 'Purchase A/c',
      group: 'Purchase Accounts',
      openingBalance: 0,
      currentBalance: 0,
      companyId,
      createdBy: demoUid,
      createdAt: now
    });

    await sqliteInstance.setDocument('ledgers', `demo_customer_${companyId}`, {
      name: 'Walk-in Demo Customer',
      group: 'Sundry Debtors',
      openingBalance: 0,
      balanceType: 'Dr',
      currentBalance: 0,
      state: 'Gujarat',
      companyId,
      createdBy: demoUid,
      createdAt: now
    });

    await sqliteInstance.setDocument('ledgers', `demo_supplier_${companyId}`, {
      name: 'Demo Wholesale Supplier',
      group: 'Sundry Creditors',
      openingBalance: 0,
      balanceType: 'Cr',
      currentBalance: 0,
      state: 'Gujarat',
      companyId,
      createdBy: demoUid,
      createdAt: now
    });

    await sqliteInstance.setDocument('products', `demo_prod_${companyId}`, {
      name: 'Demo Sample Product',
      hsnCode: '8471',
      unit: 'Pcs',
      openingStock: 100,
      stockQuantity: 100,
      purchasePrice: 500,
      salesPrice: 750,
      gstRate: 18,
      decimalPlaces: 0,
      companyId,
      createdBy: demoUid,
      createdAt: now
    });

    safeSetStorage('activeCompanyId', companyId);
  } catch (err) {
    console.warn('Demo workspace seed notice:', err);
  }
}

// Primary exported AuthService
export const authService = {
  getUser(): AuthUser | null {
    return getDataService().getAuthUser();
  },
  onAuthStateChanged(callback: (user: AuthUser | null) => void): () => void {
    let activeUnsub = getDataService().onAuthStateChanged(callback);

    const handleModeChange = () => {
      try {
        activeUnsub();
      } catch {
        // Ignore cleanup errors
      }
      activeUnsub = getDataService().onAuthStateChanged(callback);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(AUTH_MODE_EVENT, handleModeChange);
    }

    return () => {
      try {
        activeUnsub();
      } catch {
        // Ignore cleanup errors
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener(AUTH_MODE_EVENT, handleModeChange);
      }
    };
  },
  signInWithGoogle(): Promise<AuthUser> {
    return getDataService().signInWithGoogle();
  },
  async signInLocal(email?: string, password?: string): Promise<AuthUser> {
    markActiveSession();
    try {
      return await getDataService().signInLocal(email, password);
    } catch (err) {
      clearActiveSession();
      throw err;
    }
  },
  async enterDemoMode(): Promise<AuthUser> {
    markActiveSession();
    demoModeMemoryFlag = true;
    safeSetStorage(DEMO_MODE_KEY, 'true');
    let demoUser: AuthUser;
    try {
      demoUser = await sqliteInstance.signInLocal('demo@smartaccounting.local', 'demo');
    } catch (err) {
      demoModeMemoryFlag = false;
      safeRemoveStorage(DEMO_MODE_KEY);
      clearActiveSession();
      throw err;
    }
    await Promise.race([
      seedDemoWorkspaceIfEmpty(demoUser.uid),
      new Promise<void>((resolve) => {
        if (typeof window !== 'undefined') {
          window.setTimeout(resolve, 1500);
        } else {
          setTimeout(resolve, 1500);
        }
      })
    ]);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(AUTH_MODE_EVENT));
    }
    return demoUser;
  },
  async signOut(): Promise<void> {
    const wasDemo = isDemoMode();
    clearActiveSession();
    demoModeMemoryFlag = false;
    safeRemoveStorage(DEMO_MODE_KEY);
    if (wasDemo) {
      await sqliteInstance.signOut().catch(() => {});
      await firebaseInstance.signOut().catch(() => {});
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(AUTH_MODE_EVENT));
      }
      return;
    }
    await getDataService().signOut();
  }
};

export const offlineStorageService = {
  getStoragePaths: () => sqliteInstance.getStoragePaths(),
  openDataFolder: () => sqliteInstance.openDataFolder(),
  saveBackupDialog: () => sqliteInstance.saveBackupDialog(),
  openRestoreDialog: () => sqliteInstance.openRestoreDialog(),
  getLocalLicenseStatus: () => sqliteInstance.getLocalLicenseStatus(),
  activateLocalLicense: (payload: Parameters<typeof sqliteInstance.activateLocalLicense>[0]) =>
    sqliteInstance.activateLocalLicense(payload)
};

export * from './types';
export { FirebaseDataService } from './firebaseService';
export { LocalSqliteService } from './localSqliteService';
