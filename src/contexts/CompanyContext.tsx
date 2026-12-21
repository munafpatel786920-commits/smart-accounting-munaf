import React, { createContext, useContext, useState, useEffect } from 'react';
import { dataService, authService, isElectronEnvironment } from '../services/dataService';
import { hasActiveSession } from '../lib/authSession';
import { Company } from '../types';

interface CompanyContextType {
  activeCompany: Company | null;
  companies: Company[];
  setActiveCompany: (company: Company | null) => void;
  refreshCompanies: () => void;
  loading: boolean;
  isOfflineMode: boolean;
  environment: 'web' | 'electron';
}

const CompanyContext = createContext<CompanyContextType | undefined>(undefined);

export function CompanyProvider({ children }: { children: React.ReactNode }) {
  const [activeCompany, setActiveCompanyState] = useState<Company | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const isOfflineMode = isElectronEnvironment();
  const environment = dataService.getEnvironment();

  useEffect(() => {
    let unsubscribeCompanies: (() => void) | null = null;

    const unsubscribeAuth = authService.onAuthStateChanged((user) => {
      console.log("CompanyContext: Auth state changed:", user?.uid, "Environment:", environment);
      if (unsubscribeCompanies) {
        unsubscribeCompanies();
        unsubscribeCompanies = null;
      }

      if (user && hasActiveSession()) {
        const isRootSuperAdmin = (user.email || '').toLowerCase() === 'patelmunaf90@gmail.com';
        const useUnfiltered = isRootSuperAdmin || user.isLocalUser || isOfflineMode;

        const applyCompaniesList = (companiesData: Company[]) => {
          console.log("CompanyContext: Companies fetched:", companiesData.length);
          setCompanies(companiesData);

          // Try to restore active company from localStorage
          let savedCompanyId: string | null = null;
          try {
            savedCompanyId = localStorage.getItem('activeCompanyId');
          } catch {
            savedCompanyId = null;
          }
          if (savedCompanyId) {
            const savedCompany = companiesData.find((c) => c.id === savedCompanyId);
            if (savedCompany && !savedCompany.useSecurity) {
              setActiveCompanyState(savedCompany);
              setLoading(false);
              return;
            }
          }

          if (companiesData.length > 0) {
            // Prefer company "abc" (where transactions are stored) or first non-security company
            const preferredCompany =
              companiesData.find((c) => (c.name || '').toLowerCase() === 'abc' && !c.useSecurity) ||
              companiesData.find((c) => (c.name || '').toLowerCase() === 'smart enterprise' && !c.useSecurity) ||
              companiesData.find((c) => !c.useSecurity) ||
              companiesData[0];

            if (preferredCompany) {
              setActiveCompanyState(preferredCompany);
              try {
                localStorage.setItem('activeCompanyId', preferredCompany.id!);
              } catch {
                // Ignore storage errors
              }
            } else {
              setActiveCompanyState(null);
              try {
                localStorage.removeItem('activeCompanyId');
              } catch {
                // Ignore storage errors
              }
            }
          } else {
            setActiveCompanyState(null);
            try {
              localStorage.removeItem('activeCompanyId');
            } catch {
              // Ignore storage errors
            }
          }
          setLoading(false);
        };

        if (useUnfiltered) {
          console.log("CompanyContext: Fetching all companies for:", user.uid);
          unsubscribeCompanies = dataService.onSnapshotCollection<Company>(
            'companies',
            undefined,
            applyCompaniesList,
            (error) => {
              console.error('Error fetching companies:', error);
              setLoading(false);
            }
          );
        } else {
          console.log("CompanyContext: Fetching authorized companies for:", user.uid);
          let ownedCompanies: Company[] = [];
          let memberCompanies: Company[] = [];
          let ownedLoaded = false;
          let memberLoaded = false;

          const mergeAndApply = () => {
            if (!ownedLoaded && !memberLoaded) return;
            const byId = new Map<string, Company>();
            for (const c of [...ownedCompanies, ...memberCompanies]) {
              if (c.id) byId.set(c.id, c);
            }
            applyCompaniesList(Array.from(byId.values()));
          };

          const unsubOwned = dataService.onSnapshotCollection<Company>(
            'companies',
            [{ field: 'createdBy', operator: '==', value: user.uid }],
            (docs) => {
              ownedCompanies = docs;
              ownedLoaded = true;
              mergeAndApply();
            },
            (error) => {
              console.error('Error fetching owned companies:', error);
              ownedLoaded = true;
              mergeAndApply();
            }
          );

          const unsubMember = dataService.onSnapshotCollection<Company>(
            'companies',
            [{ field: 'memberIds', operator: 'array-contains', value: user.uid }],
            (docs) => {
              memberCompanies = docs;
              memberLoaded = true;
              mergeAndApply();
            },
            (error) => {
              console.error('Error fetching member companies:', error);
              memberLoaded = true;
              mergeAndApply();
            }
          );

          unsubscribeCompanies = () => {
            unsubOwned();
            unsubMember();
          };
        }
      } else {
        console.log("CompanyContext: No user, clearing companies");
        setCompanies([]);
        setActiveCompanyState(null);
        setLoading(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeCompanies) unsubscribeCompanies();
    };
  }, [environment, isOfflineMode]);

  const setActiveCompany = (company: Company | null) => {
    setActiveCompanyState(company);
    try {
      if (company?.id) {
        localStorage.setItem('activeCompanyId', company.id);
      } else {
        localStorage.removeItem('activeCompanyId');
      }
    } catch {
      // Ignore storage errors
    }
  };

  const refreshCompanies = () => {
    const user = authService.getUser();
    if (!user) return;
    const isRootSuperAdmin = (user.email || '').toLowerCase() === 'patelmunaf90@gmail.com';
    if (isRootSuperAdmin || user.isLocalUser || isOfflineMode) {
      dataService.getDocuments<Company>('companies', undefined).then((list) => {
        setCompanies(list);
      });
    } else {
      Promise.all([
        dataService.getDocuments<Company>('companies', [{ field: 'createdBy', operator: '==', value: user.uid }]),
        dataService.getDocuments<Company>('companies', [{ field: 'memberIds', operator: 'array-contains', value: user.uid }])
      ]).then(([owned, member]) => {
        const byId = new Map<string, Company>();
        for (const c of [...owned, ...member]) {
          if (c.id) byId.set(c.id, c);
        }
        setCompanies(Array.from(byId.values()));
      });
    }
  };

  return (
    <CompanyContext.Provider
      value={{
        activeCompany,
        companies,
        setActiveCompany,
        refreshCompanies,
        loading,
        isOfflineMode,
        environment
      }}
    >
      {children}
    </CompanyContext.Provider>
  );
}

export function useCompany() {
  const context = useContext(CompanyContext);
  if (context === undefined) {
    throw new Error('useCompany must be used within a CompanyProvider');
  }
  return context;
}
