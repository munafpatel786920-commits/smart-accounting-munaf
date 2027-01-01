import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { doc, setDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Company } from '../types';
import { 
  Plus, Edit2, Trash2, Download, Upload, AlertCircle, 
  Building2, Phone, Mail, MapPin, Globe, Calendar, Image as ImageIcon, 
  CheckCircle2, FolderSync, ArrowLeftRight, Check, HeartCrack, Lock, Receipt,
  Menu, LayoutGrid
} from 'lucide-react';
import { toast } from 'sonner';
import { COUNTRIES, INDIAN_STATES, getCountryCurrency, getCountryStates, getCountryDefaultState, getCountryTaxInfo } from '../constants';
import { useCompany } from '../contexts/CompanyContext';

export default function CompanyManagement() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { companies, activeCompany, setActiveCompany, refreshCompanies } = useCompany();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [deletingCompany, setDeletingCompany] = useState<Company | null>(null);
  const [securityCheckCompany, setSecurityCheckCompany] = useState<Company | null>(null);
  const [securityInput, setSecurityInput] = useState({ username: '', password: '' });
  const [restoringToCompanyId, setRestoringToCompanyId] = useState<string | null>(null);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState<{ file: File, targetId?: string | null } | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const initialCompanyState: Omit<Company, 'id' | 'createdBy' | 'createdAt'> = {
    name: '',
    address: '',
    phone: '',
    email: '',
    gstNumber: '',
    taxType: 'GST',
    taxName: 'Goods and Services Tax (GST)',
    taxLabel: 'GSTIN / UIN',
    defaultTaxRate: 18,
    country: 'India',
    state: 'Gujarat',
    currencySymbol: '₹',
    currencyCode: 'INR',
    financialYear: '2025-26',
    logoUrl: '',
    useSeparateQtyColumns: false,
    enableGst: true,
    enableDiscount: true,
    enableGodowns: true,
    enableBatches: true,
    enableCostCenters: true,
    enablePayroll: false,
    enablePosInvoice: false,
    enableBOM: false,
    enableBudgetsAndScenarios: true,
    useSecurity: false,
    securityUsername: '',
    securityPassword: '',
    voucherSettings: {
      Sales: { prefix: 'SAL/', suffix: '', padding: 3, startingNumber: 1 },
      Purchase: { prefix: 'PUR/', suffix: '', padding: 3, startingNumber: 1 },
      Payment: { prefix: 'PAY/', suffix: '', padding: 3, startingNumber: 1 },
      Receipt: { prefix: 'REC/', suffix: '', padding: 3, startingNumber: 1 },
      Journal: { prefix: 'JRN/', suffix: '', padding: 3, startingNumber: 1 },
      Contra: { prefix: 'CON/', suffix: '', padding: 3, startingNumber: 1 },
      'Credit Note': { prefix: 'SR/', suffix: '', padding: 3, startingNumber: 1 },
      'Debit Note': { prefix: 'PR/', suffix: '', padding: 3, startingNumber: 1 }
    }
  };

  const [formData, setFormData] = useState<any>(initialCompanyState);

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 500000) {
        toast.error('Logo file size should be less than 500KB');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData({ ...formData, logoUrl: reader.result as string });
      };
      reader.readAsDataURL(file);
    }
  };

  const handleEdit = (company: Company) => {
    setEditingCompany(company);
    const curr = getCountryCurrency(company.country);
    const taxInfo = getCountryTaxInfo(company.country);
    setFormData({
      ...company,
      currencySymbol: company.currencySymbol || curr.symbol,
      currencyCode: company.currencyCode || curr.code,
      taxType: company.taxType || taxInfo.taxType,
      taxName: company.taxName || taxInfo.taxName,
      taxLabel: company.taxLabel || taxInfo.taxLabel,
      defaultTaxRate: company.defaultTaxRate !== undefined ? company.defaultTaxRate : taxInfo.defaultTaxRate
    });
    setShowForm(true);
  };

  const handleAddNew = () => {
    setEditingCompany(null);
    const taxInfo = getCountryTaxInfo('India');
    setFormData({
      ...initialCompanyState,
      taxType: taxInfo.taxType,
      taxName: taxInfo.taxName,
      taxLabel: taxInfo.taxLabel,
      defaultTaxRate: taxInfo.defaultTaxRate
    });
    setShowForm(true);
  };

  const handleDelete = async (company: Company) => {
    if (!company.id) return;
    const uid = authService.getUser()?.uid;
    if (!uid) return;

    setSaving(true);
    try {
      // Delete associated data (ledgers, products, vouchers, godowns, costCenters, costCategories, budgets, scenarios)
      const collections = ['ledgers', 'products', 'vouchers', 'godowns', 'costCenters', 'costCategories', 'budgets', 'scenarios'];
      const batchOps: any[] = [
        { type: 'delete', collection: 'companies', id: company.id }
      ];

      for (const colName of collections) {
        const docs = await dataService.getDocuments(colName, [
          { field: 'companyId', operator: '==', value: company.id }
        ]);
        docs.forEach((d) => {
          if (d.id) {
            batchOps.push({ type: 'delete', collection: colName, id: d.id });
          }
        });
      }

      await dataService.batchWrite(batchOps);
      setDeletingCompany(null);
      toast.success('Company deleted successfully');
      
      // If the deleted company was the active one, select another or clear
      if (activeCompany?.id === company.id) {
        const remaining = companies.filter(c => c.id !== company.id);
        if (remaining.length > 0) {
          setActiveCompany(remaining[0]);
        } else {
          setActiveCompany(null);
        }
      }
      
      refreshCompanies();
    } catch (error: any) {
      console.error('Error deleting company:', error);
      toast.error('Failed to delete company: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = authService.getUser()?.uid;
    if (!uid) return;

    const trimmedName = formData.name?.trim().toLowerCase();
    if (!trimmedName) {
      toast.error('Company name cannot be empty');
      return;
    }

    const duplicateExists = companies.some(
      c => c.name.trim().toLowerCase() === trimmedName && c.id !== editingCompany?.id
    );

    if (duplicateExists) {
      toast.error(`A company with the name '${formData.name}' already exists!`);
      return;
    }

    const baseData = { ...formData };
    if (!baseData.useSecurity) {
      baseData.securityUsername = '';
      baseData.securityPassword = '';
    }

    setSaving(true);
    try {
      if (editingCompany?.id) {
        await dataService.updateDocument('companies', editingCompany.id, {
          ...baseData,
          updatedAt: new Date().toISOString()
        });
        
        // Update active state if current edited company is active
        if (activeCompany?.id === editingCompany.id) {
          setActiveCompany({
            ...editingCompany,
            ...baseData,
          });
        }
      } else {
        const nowIso = new Date().toISOString();
        const res = await dataService.addDocument('companies', {
          ...baseData,
          memberIds: [uid],
          createdBy: uid,
          createdAt: nowIso
        });
        const newCompanyId = res.id;

        if (!isElectronEnvironment() && !isDemoMode() && auth.currentUser?.uid) {
          try {
            await setDoc(doc(db, 'companies', newCompanyId, 'members', uid), {
              uid,
              email: auth.currentUser.email || '',
              role: 'company_admin',
              active: true,
              addedBy: uid,
              createdAt: nowIso,
              updatedAt: nowIso
            });
          } catch (memberErr) {
            console.warn('Could not write creator membership record:', memberErr);
          }
        }

        // Initialize default cash, pl, purchase, sales, cgst, sgst, igst ledgers
        const cashId = `default_cash_${newCompanyId}`;
        const plId = `default_pl_${newCompanyId}`;
        const purchaseId = `default_purchase_${newCompanyId}`;
        const salesId = `default_sales_${newCompanyId}`;
        const cgstId = `default_cgst_${newCompanyId}`;
        const sgstId = `default_sgst_${newCompanyId}`;
        const igstId = `default_igst_${newCompanyId}`;

        const effectiveTaxType = formData.taxType || getCountryTaxInfo(formData.country).taxType;
        const initialLedgers: any[] = [
          {
            type: 'set',
            collection: 'ledgers',
            id: cashId,
            data: {
              name: 'Cash',
              group: 'Cash-in-Hand',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          },
          {
            type: 'set',
            collection: 'ledgers',
            id: plId,
            data: {
              name: 'Profit & Loss A/c',
              group: 'Reserves & Surplus',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          },
          {
            type: 'set',
            collection: 'ledgers',
            id: purchaseId,
            data: {
              name: 'Purchase A/c',
              group: 'Purchase Accounts',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          },
          {
            type: 'set',
            collection: 'ledgers',
            id: salesId,
            data: {
              name: 'Sales A/c',
              group: 'Sales Accounts',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          },
          {
            type: 'set',
            collection: 'ledgers',
            id: cgstId,
            data: {
              name: 'CGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          },
          {
            type: 'set',
            collection: 'ledgers',
            id: sgstId,
            data: {
              name: 'SGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          },
          {
            type: 'set',
            collection: 'ledgers',
            id: igstId,
            data: {
              name: 'IGST',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          }
        ];

        if (effectiveTaxType === 'VAT') {
          initialLedgers.push(
            {
              type: 'set',
              collection: 'ledgers',
              id: `default_vat_${newCompanyId}`,
              data: {
                name: 'VAT / Tax Payable',
                group: 'Duties & Taxes',
                openingBalance: 0,
                currentBalance: 0,
                companyId: newCompanyId,
                createdBy: uid,
                createdAt: new Date().toISOString()
              }
            },
            {
              type: 'set',
              collection: 'ledgers',
              id: `default_vat_input_${newCompanyId}`,
              data: {
                name: 'VAT Input A/c',
                group: 'Duties & Taxes',
                openingBalance: 0,
                currentBalance: 0,
                companyId: newCompanyId,
                createdBy: uid,
                createdAt: new Date().toISOString()
              }
            }
          );
        } else if (effectiveTaxType === 'Sales Tax') {
          initialLedgers.push({
            type: 'set',
            collection: 'ledgers',
            id: `default_salestax_${newCompanyId}`,
            data: {
              name: 'Sales Tax Payable',
              group: 'Duties & Taxes',
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: new Date().toISOString()
            }
          });
        }

        await dataService.batchWrite(initialLedgers);
        
        // Auto-select newly created company
        const newComp: Company = {
          id: newCompanyId,
          ...formData,
          createdBy: uid,
          createdAt: new Date().toISOString()
        };
        setActiveCompany(newComp);
      }
      
      toast.success(editingCompany ? 'Company updated successfully!' : 'Company created successfully!');
      setShowForm(false);
      refreshCompanies();
    } catch (error: any) {
      console.error('Error saving company:', error);
      toast.error('Failed to save company details: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleBackup = async (companyId: string, companyName: string) => {
    const uid = authService.getUser()?.uid;
    if (!uid) return;

    try {
      // Collections to backup
      const collections = ['ledgers', 'products', 'vouchers', 'godowns', 'costCenters', 'costCategories'];
      const targetCompany = companies.find(c => c.id === companyId);
      const backupData: any = { company: targetCompany };

      for (const colName of collections) {
        const docs = await dataService.getDocuments(colName, [
          { field: 'companyId', operator: '==', value: companyId }
        ]);
        backupData[colName] = docs;
      }

      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${companyName.replace(/\s+/g, '_')}_backup_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Backup downloaded for ' + companyName);
    } catch (error: any) {
      console.error('Backup error:', error);
      toast.error('Failed to create backup: ' + error.message);
    }
  };

  const handleRestore = async (file: File, targetCompanyId?: string | null) => {
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const backupData = JSON.parse(event.target?.result as string);
        const uid = authService.getUser()?.uid;
        if (!uid) return;

        setSaving(true);

        let companyId = targetCompanyId || backupData.company?.id;
        
        if (!targetCompanyId && backupData.company) {
          const { id, ...cData } = backupData.company;
          if (id) {
            await dataService.setDocument('companies', id, { ...cData, createdBy: uid, updatedAt: new Date().toISOString() });
            companyId = id;
          } else {
            const newDoc = await dataService.addDocument('companies', { ...cData, createdBy: uid, createdAt: new Date().toISOString() });
            companyId = newDoc.id;
          }
        }

        if (!companyId) throw new Error('No company context found in backup file');

        // Restore list of collections
        const collections = ['ledgers', 'products', 'vouchers', 'godowns', 'costCenters', 'costCategories'];
        const batchOps: any[] = [];
        for (const colName of collections) {
          if (backupData[colName] && Array.isArray(backupData[colName])) {
            for (const item of backupData[colName]) {
              const { id, ...data } = item;
              if (id) {
                batchOps.push({
                  type: 'set',
                  collection: colName,
                  id,
                  data: { ...data, createdBy: uid, companyId }
                });
              }
            }
          }
        }

        if (batchOps.length > 0) {
          await dataService.batchWrite(batchOps);
        }

        toast.success('Data restored successfully!');
        refreshCompanies();
        
        // Auto-select the restored company
        const restoredCompany = await dataService.getDocument<Company>('companies', companyId);
        if (restoredCompany) {
          setActiveCompany(restoredCompany);
        }

        setTimeout(() => window.location.reload(), 1200);
      } catch (error: any) {
        console.error('Restore error:', error);
        toast.error('Failed to restore backup: ' + error.message);
      } finally {
        setSaving(false);
        setShowRestoreConfirm(null);
      }
    };
    reader.readAsText(file);
  };

  const triggerRestore = (companyId?: string) => {
    setRestoringToCompanyId(companyId || null);
    fileInputRef.current?.click();
  };

  const handleCompanySelect = (company: Company) => {
    if (company.useSecurity) {
      setSecurityCheckCompany(company);
      setSecurityInput({ username: '', password: '' });
    } else {
      setActiveCompany(company);
    }
  };

  const verifySecurity = () => {
    if (!securityCheckCompany) return;
    
    if (securityInput.username === securityCheckCompany.securityUsername && 
        securityInput.password === securityCheckCompany.securityPassword) {
      setActiveCompany(securityCheckCompany);
      setSecurityCheckCompany(null);
      toast.success(`Access granted to ${securityCheckCompany.name}`);
    } else {
      toast.error('Invalid username or password');
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 font-sans text-slate-800 pb-10">
      {/* Security Check Modal */}
      {securityCheckCompany && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden font-sans">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] px-5 py-3 flex items-center justify-between text-white">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                <Lock size={15} />
                <h3>Company Vault Access</h3>
              </div>
              <button
                type="button"
                onClick={() => setSecurityCheckCompany(null)}
                className="text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white px-2 py-0.5 rounded border border-white/20 cursor-pointer"
              >
                Esc
              </button>
            </div>
            
            <div className="p-5">
              <p className="text-xs text-[#0f2942] bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 mb-4 font-bold">
                Company: {securityCheckCompany.name}
              </p>

              <div className="space-y-3.5 mb-5">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-600 block">User Name</label>
                  <input
                    type="text"
                    autoFocus
                    value={securityInput.username}
                    onChange={(e) => setSecurityInput({ ...securityInput, username: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20 outline-none text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-600 block">Password</label>
                  <input
                    type="password"
                    value={securityInput.password}
                    onChange={(e) => setSecurityInput({ ...securityInput, password: e.target.value })}
                    onKeyDown={(e) => e.key === 'Enter' && verifySecurity()}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20 outline-none text-xs"
                  />
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setSecurityCheckCompany(null)}
                  className="flex-1 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-lg uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={verifySecurity}
                  className="flex-1 px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold text-xs rounded-lg uppercase transition-colors cursor-pointer"
                >
                  Access Company
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <input
        type="file"
        ref={fileInputRef}
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            setShowRestoreConfirm({ file, targetId: restoringToCompanyId });
          }
          e.target.value = '';
        }}
      />

      {/* Restore Confirmation */}
      {showRestoreConfirm && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden font-sans">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] px-5 py-3 flex items-center gap-2 text-amber-300 uppercase">
              <AlertCircle size={16} />
              <h3 className="text-xs font-bold tracking-wider">Restore Backup Data?</h3>
            </div>
            
            <div className="p-5">
              <p className="text-xs text-slate-600 mb-5 leading-relaxed">
                {showRestoreConfirm.targetId 
                  ? 'Warning: This will overwrite ledgers, inventory, and voucher details of the selected company from the backup file.' 
                  : 'Warning: This will create a new company or update the existing company containing all stored records included in the backup.'}
              </p>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowRestoreConfirm(null)}
                  disabled={saving}
                  className="flex-1 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-lg uppercase transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleRestore(showRestoreConfirm.file, showRestoreConfirm.targetId)}
                  disabled={saving}
                  className="flex-1 px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs rounded-lg uppercase transition-colors cursor-pointer"
                >
                  {saving ? 'Restoring...' : 'Yes, Restore'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Modal */}
      {deletingCompany && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-2xl overflow-hidden font-sans">
            <div className="bg-rose-700 px-5 py-3 flex items-center gap-2 text-white uppercase">
              <HeartCrack size={18} />
              <h3 className="text-xs font-bold tracking-wider">Delete Company Permanently?</h3>
            </div>
            
            <div className="p-5">
              <div className="space-y-3 text-xs leading-relaxed text-slate-700">
                <p>
                  Are you absolutely sure you want to delete <span className="font-bold text-rose-700">&quot;{deletingCompany.name}&quot;</span>?
                  This action is irreversible and will delete:
                </p>
                <ul className="list-disc list-inside space-y-1 text-rose-700 font-semibold bg-rose-50 p-3 rounded-lg border border-rose-200">
                  <li>Company Profile &amp; Preferences</li>
                  <li>All Ledgers, Cost Centres &amp; Categories</li>
                  <li>All Products &amp; Godowns data</li>
                  <li>All Vouchers &amp; Transaction lines</li>
                </ul>
              </div>

              <div className="flex gap-3 mt-5">
                <button
                  type="button"
                  onClick={() => setDeletingCompany(null)}
                  disabled={saving}
                  className="flex-1 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(deletingCompany)}
                  disabled={saving}
                  className="flex-1 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg uppercase flex items-center justify-center gap-2 cursor-pointer"
                >
                  {saving ? 'Deleting...' : 'Delete Company'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-[#0f1f33] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg p-0.5 bg-slate-50 dark:bg-slate-800/80 shrink-0 gap-0.5">
          <button
            type="button"
            onClick={() => navigate('/gateway')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <Menu size={12} className="text-slate-500 dark:text-slate-400" />
            <span>Smart Desk</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <LayoutGrid size={12} className="text-slate-500 dark:text-slate-400" />
            <span>Dashboard</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/company')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
          >
            <Building2 size={12} />
            <span>Company Hub</span>
          </button>
        </div>
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
          {companies.length} {companies.length === 1 ? 'company' : 'companies'}
        </div>
      </div>

      <div className="bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white rounded-xl border border-slate-200 dark:border-slate-800 px-5 py-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/30 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Building2 size={20} />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              Company Hub
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select, create, alter, backup &amp; restore companies. Use Settings &amp; Features for active modules.
            </p>
          </div>
        </div>
        {!showForm && (
          <button
            type="button"
            onClick={handleAddNew}
            className="bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
          >
            <Plus size={14} />
            <span>Create New Company</span>
          </button>
        )}
      </div>

      {!showForm ? (
        <div className="space-y-3">
          {/* Cloud SaaS Company Directory Card */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0f1f33] overflow-hidden shadow-xs">
            <div className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 px-5 py-3 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Registered Companies
              </span>
              <span className="text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                {companies.length} Loaded
              </span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {companies.map((c, idx) => {
                const isActive = activeCompany?.id === c.id;
                return (
                  <div
                    key={c.id || idx}
                    className={`flex flex-col md:flex-row items-start md:items-center justify-between px-5 py-4 transition-colors ${
                      isActive ? 'bg-teal-50/70 dark:bg-teal-500/10' : 'hover:bg-slate-50/80 dark:hover:bg-white/4'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0 mb-2 md:mb-0">
                      <span className="w-6 h-6 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center font-semibold text-slate-600 dark:text-slate-300 text-[11px] tabular-nums shrink-0">
                        {idx + 1}
                      </span>
                      <div className="w-10 h-10 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
                        {c.logoUrl ? (
                          <img src={c.logoUrl} alt={c.name} className="w-full h-full object-contain" referrerPolicy="no-referrer" />
                        ) : (
                          <Building2 size={18} className="text-teal-700 dark:text-teal-300" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-slate-900 dark:text-white text-sm truncate">{c.name}</h3>
                          {isActive && (
                            <span className="px-2 py-0.5 bg-teal-700 text-white text-[10px] font-semibold rounded-md uppercase shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-3 mt-0.5 flex-wrap">
                          <span>{c.state}, {c.country}</span>
                          <span className="tabular-nums">FY: {c.financialYear}</span>
                          <span className="font-mono text-[11px]">{c.taxLabel || 'GSTIN'}: {c.gstNumber || 'Not Set'}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => handleCompanySelect(c)}
                          className="px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white font-semibold text-xs rounded-lg cursor-pointer transition-colors"
                        >
                          Select
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleEdit(c)}
                        className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors flex items-center gap-1.5"
                      >
                        <Edit2 size={12} /> Alter
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBackup(c.id!, c.name)}
                        className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors flex items-center gap-1.5"
                      >
                        <Download size={12} /> Backup
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerRestore(c.id!)}
                        className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors flex items-center gap-1.5"
                      >
                        <Upload size={12} /> Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingCompany(c)}
                        className="p-1.5 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 rounded-lg border border-rose-200 dark:border-rose-800/60 cursor-pointer transition-colors"
                        title="Delete Company"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}

              {companies.length === 0 && (
                <div className="p-12 text-center text-slate-500 dark:text-slate-400 text-xs">
                  No registered companies found. Click &quot;Create New Company&quot; above to add one.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#0f1f33] border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden max-w-4xl mx-auto">
          <div className="px-5 py-4 bg-white dark:bg-[#0f1f33] border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                {editingCompany ? 'Alter Company Details' : 'Create Company'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Enter base company details. Feature switches can be adjusted anytime from Settings &amp; Features.</p>
            </div>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
            >
              Esc · Back
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-6 text-xs">
            {/* Logo uploads */}
            <div className="space-y-2">
              <label className="font-bold text-slate-700 uppercase block">Company Logo</label>
              <div className="flex items-center space-x-6 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div className="relative shrink-0">
                  <div className="w-24 h-24 bg-white border border-slate-200 rounded-lg flex items-center justify-center overflow-hidden">
                    {formData.logoUrl ? (
                      <img src={formData.logoUrl} alt="Logo" className="w-full h-full object-contain" referrerPolicy="no-referrer" />
                    ) : (
                      <ImageIcon size={24} className="text-slate-300" />
                    )}
                  </div>
                  {formData.logoUrl && (
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, logoUrl: '' })}
                      className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white p-1 rounded-full shadow-md hover:bg-rose-700 transition-colors cursor-pointer"
                    >
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  <div className="relative">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoChange}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                    <button
                      type="button"
                      className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 shadow-2xs"
                    >
                      <Upload size={12} />
                      <span>Upload Logo</span>
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 font-sans">Max file size: 500KB. Saved securely with company profile.</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <Building2 size={13} className="text-slate-400" />
                  <span>Company Name *</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Munaf Traders Pvt Ltd"
                  value={formData.name || ''}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20 outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <Globe size={13} className="text-slate-400" />
                  <span>Country *</span>
                </label>
                <select
                  value={formData.country || 'India'}
                  onChange={(e) => {
                    const selectedCountry = e.target.value;
                    const defaultState = getCountryDefaultState(selectedCountry);
                    const curr = getCountryCurrency(selectedCountry);
                    const taxInfo = getCountryTaxInfo(selectedCountry);
                    setFormData({
                      ...formData,
                      country: selectedCountry,
                      state: defaultState,
                      currencySymbol: curr.symbol,
                      currencyCode: curr.code,
                      taxType: taxInfo.taxType,
                      taxName: taxInfo.taxName,
                      taxLabel: taxInfo.taxLabel,
                      defaultTaxRate: taxInfo.defaultTaxRate
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-medium bg-white"
                >
                  {COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <MapPin size={13} className="text-slate-400" />
                  <span>State / Province *</span>
                  <span className="text-[10px] text-blue-700 font-normal lowercase">({getCountryStates(formData.country).length} states available)</span>
                </label>
                {getCountryStates(formData.country).length > 0 ? (
                  <select
                    value={formData.state || getCountryDefaultState(formData.country)}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-medium bg-white"
                  >
                    {getCountryStates(formData.country).map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    placeholder="Enter state or province..."
                    value={formData.state || ''}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-medium"
                  />
                )}
              </div>

              {/* Currency Symbol & Code - Automatically selected based on country */}
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <span className="text-[#0f2942] font-bold text-xs">¤</span>
                  <span>Currency Symbol *</span>
                  <span className="text-[10px] text-emerald-700 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Auto-Detected</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    placeholder="e.g. ₹, $, AED, £"
                    value={formData.currencySymbol || '₹'}
                    onChange={(e) => setFormData({ ...formData, currencySymbol: e.target.value })}
                    className="w-24 px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none text-center font-bold text-sm bg-slate-50"
                  />
                  <div className="flex-1 flex items-center px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 font-mono">
                    <span className="font-semibold text-slate-800 mr-1.5">{formData.currencyCode || getCountryCurrency(formData.country).code}</span>
                    <span className="text-slate-400 text-[11px]">({getCountryCurrency(formData.country).name})</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <Calendar size={13} className="text-slate-400" />
                  <span>Financial Year (e.g. 2025-26) *</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 2025-26"
                  value={formData.financialYear || ''}
                  onChange={(e) => setFormData({ ...formData, financialYear: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-mono"
                />
              </div>

              {/* Automatic Tax System & Registration Details Card */}
              <div className="md:col-span-2 bg-blue-50/70 p-4 rounded-xl border border-blue-200/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/80 pb-2">
                  <div className="flex items-center gap-2">
                    <Receipt size={15} className="text-[#0f2942]" />
                    <span className="font-bold text-xs uppercase text-[#0f2942] tracking-wide">
                      Tax System &amp; Registration Details
                    </span>
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded border border-emerald-300">
                      Auto-Detected for {formData.country || 'India'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono font-bold text-[#0f2942]">
                    {formData.taxName || getCountryTaxInfo(formData.country).taxName}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Tax System / Type */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700 uppercase flex items-center justify-between">
                      <span>Tax System</span>
                      <span className="text-[10px] text-blue-700 font-semibold lowercase">type</span>
                    </label>
                    <select
                      value={formData.taxType || getCountryTaxInfo(formData.country).taxType}
                      onChange={(e) => {
                        const newTaxType = e.target.value as any;
                        setFormData({ ...formData, taxType: newTaxType });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-bold text-slate-800"
                    >
                      <option value="GST">GST (Goods &amp; Services Tax)</option>
                      <option value="VAT">VAT (Value Added Tax)</option>
                      <option value="Sales Tax">Sales Tax (State / Local)</option>
                      <option value="Tax">Standard Business Tax</option>
                    </select>
                  </div>

                  {/* Tax Registration Number */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700 uppercase flex items-center justify-between">
                      <span className="truncate">{formData.taxLabel || getCountryTaxInfo(formData.country).taxLabel}</span>
                      <span className="text-[10px] text-blue-700 font-semibold lowercase">registration</span>
                    </label>
                    <input
                      type="text"
                      placeholder={getCountryTaxInfo(formData.country).taxPlaceholder}
                      value={formData.gstNumber || ''}
                      onChange={(e) => setFormData({ ...formData, gstNumber: e.target.value.toUpperCase() })}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-mono uppercase font-bold text-slate-800 placeholder:normal-case placeholder:font-normal placeholder:text-slate-400"
                    />
                  </div>

                  {/* Default Tax Rate (%) & Quick Badges */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700 uppercase flex items-center justify-between">
                      <span>Default Tax Rate (%)</span>
                      <span className="text-[10px] text-blue-700 font-semibold lowercase">standard</span>
                    </label>
                    <div className="flex gap-1.5 items-center">
                      <div className="relative w-20">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          placeholder="Rate %"
                          value={formData.defaultTaxRate !== undefined ? formData.defaultTaxRate : getCountryTaxInfo(formData.country).defaultTaxRate}
                          onChange={(e) => setFormData({ ...formData, defaultTaxRate: Number(e.target.value) || 0 })}
                          className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-bold text-center font-mono"
                        />
                      </div>
                      <div className="flex-1 flex items-center gap-1 overflow-x-auto py-0.5">
                        {getCountryTaxInfo(formData.country).taxRates.map(r => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setFormData({ ...formData, defaultTaxRate: r })}
                            className={`px-2 py-1 text-[10px] font-bold font-mono rounded-md transition-colors border whitespace-nowrap cursor-pointer ${
                              (formData.defaultTaxRate ?? getCountryTaxInfo(formData.country).defaultTaxRate) === r
                                ? 'bg-[#0f2942] text-amber-300 border-[#0f2942] shadow-2xs'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {r}%
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <Phone size={13} className="text-slate-400" />
                  <span>Phone Number</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. +91 98765 43210"
                  value={formData.phone || ''}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <Mail size={13} className="text-slate-400" />
                  <span>Email Address</span>
                </label>
                <input
                  type="email"
                  placeholder="e.g. support@company.com"
                  value={formData.email || ''}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                />
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label className="font-bold text-slate-700 uppercase flex items-center gap-1.5">
                  <MapPin size={13} className="text-slate-400" />
                  <span>Company Address</span>
                </label>
                <textarea
                  placeholder="Enter full billing address..."
                  value={formData.address || ''}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none h-16 resize-none"
                />
              </div>
            </div>

            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 mt-4">
              <h4 className="font-extrabold text-xs uppercase tracking-wider mb-1 text-[#0f2942] flex items-center gap-1.5">
                <Lock size={14} />
                <span>Security / Vault</span>
              </h4>
              <p className="text-[11px] text-slate-500 font-sans mb-3">Enable security with username and password to prevent unauthorized access.</p>
              
              <div className="space-y-4">
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none w-fit">
                  <input
                    type="checkbox"
                    checked={!!formData.useSecurity}
                    onChange={(e) => setFormData({ ...formData, useSecurity: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942] rounded"
                  />
                  <span className="font-bold text-slate-800">Use Security Control</span>
                </label>

                {formData.useSecurity && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 uppercase block">Name of Administrator</label>
                      <input
                        type="text"
                        required={formData.useSecurity}
                        value={formData.securityUsername || ''}
                        onChange={(e) => setFormData({ ...formData, securityUsername: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none bg-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 uppercase block">Password</label>
                      <input
                        type="password"
                        required={formData.useSecurity}
                        value={formData.securityPassword || ''}
                        onChange={(e) => setFormData({ ...formData, securityPassword: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 mt-4">
              <h4 className="font-extrabold text-xs uppercase tracking-wider mb-1 text-[#0f2942]">
                Default Enablement Features
              </h4>
              <p className="text-[11px] text-slate-500 font-sans mb-3">These options initialize standard configuration toggles, which can be adjusted any time from Settings &amp; Features later.</p>
              
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.enableGst !== false}
                    onChange={(e) => setFormData({ ...formData, enableGst: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Enable {formData.taxType || getCountryTaxInfo(formData.country).taxType || 'GST'} / Tax</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.enableDiscount !== false}
                    onChange={(e) => setFormData({ ...formData, enableDiscount: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Discount Column</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.enableGodowns !== false}
                    onChange={(e) => setFormData({ ...formData, enableGodowns: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Multi Godowns</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.enableBatches !== false}
                    onChange={(e) => setFormData({ ...formData, enableBatches: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Batch Details</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.enableCostCenters !== false}
                    onChange={(e) => setFormData({ ...formData, enableCostCenters: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Cost Centres</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!!formData.useSeparateQtyColumns}
                    onChange={(e) => setFormData({ ...formData, useSeparateQtyColumns: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Actual/Billed Qty</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none" id="company-pos-invoice-toggle">
                  <input
                    type="checkbox"
                    checked={!!formData.enablePosInvoice}
                    onChange={(e) => setFormData({ ...formData, enablePosInvoice: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Enable POS Invoicing</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!!formData.enablePayroll}
                    onChange={(e) => setFormData({ ...formData, enablePayroll: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Enable Payroll</span>
                </label>
                <label className="flex items-center space-x-2 bg-white px-3 py-2 rounded-lg border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!!formData.enableBOM}
                    onChange={(e) => setFormData({ ...formData, enableBOM: e.target.checked })}
                    className="h-4 w-4 accent-[#0f2942]"
                  />
                  <span>Enable Bill of Materials (BOM)</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end space-x-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50 text-slate-700 text-xs font-bold uppercase transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="bg-[#0f2942] hover:bg-[#163d66] text-amber-300 px-6 py-2 rounded-lg text-xs font-extrabold uppercase flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-amber-300"></div>
                ) : (
                  <span>{editingCompany ? 'Alter Company' : 'Create Company'}</span>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
