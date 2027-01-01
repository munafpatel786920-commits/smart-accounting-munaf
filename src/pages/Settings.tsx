import React, { useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { dataService, authService, offlineStorageService, LocalLicenseInfo, LocalStoragePaths, isElectronEnvironment } from '../services/dataService';
import { Company } from '../types';
import { 
  Save, Landmark, Tag, Package, Box, Milestone, RefreshCw,
  Sliders, Settings2, SlidersHorizontal, Keyboard, CheckCircle, ShieldAlert,
  Database, HardDrive, Cloud, Download, Upload, ArrowDownToLine, FileSpreadsheet,
  CheckCircle2, AlertTriangle, ShieldCheck, Server, FolderOpen, KeyRound
} from 'lucide-react';
import { toast } from 'sonner';
import { useCompany } from '../contexts/CompanyContext';
import { getCountryTaxInfo } from '../constants';

export default function Settings() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'configure' ? 'configure' : 'features';
  const { activeCompany, setActiveCompany, refreshCompanies, isOfflineMode, environment } = useCompany();
  const [saving, setSaving] = useState(false);
  const [backupLoading, setBackupLoading] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [importFirebaseLoading, setImportFirebaseLoading] = useState(false);
  const [lastBackupInfo, setLastBackupInfo] = useState<string | null>(null);
  const [storagePaths, setStoragePaths] = useState<LocalStoragePaths | null>(null);
  const [licenseInfo, setLicenseInfo] = useState<LocalLicenseInfo | null>(null);
  const isDesktopElectron = isElectronEnvironment();

  useEffect(() => {
    if (activeTab !== 'configure') return;
    offlineStorageService.getStoragePaths().then(setStoragePaths).catch(() => {});
    offlineStorageService.getLocalLicenseStatus().then(setLicenseInfo).catch(() => {});
  }, [activeTab]);

  const handleOpenDataFolder = async () => {
    const res = await offlineStorageService.openDataFolder();
    if (!res.success) {
      toast.error(res.error || 'Could not open local data folder.');
    }
  };
  
  // State for toggles
  const [enableGst, setEnableGst] = useState(true);
  const [gstNumber, setGstNumber] = useState('');
  const [enableDiscount, setEnableDiscount] = useState(true);
  const [enableGodowns, setEnableGodowns] = useState(true);
  const [enableBatches, setEnableBatches] = useState(true);
  const [enableCostCenters, setEnableCostCenters] = useState(true);
  const [enablePayroll, setEnablePayroll] = useState(false);
  const [enablePosInvoice, setEnablePosInvoice] = useState(false);
  const [enableBOM, setEnableBOM] = useState(false);
  const [enableBudgetsAndScenarios, setEnableBudgetsAndScenarios] = useState(true);
  const [allowZeroValuedTransactions, setAllowZeroValuedTransactions] = useState(false);
  const [useSeparateQtyColumns, setUseSeparateQtyColumns] = useState(false);
  const [voucherSettings, setVoucherSettings] = useState<any>({});

  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const firebaseImportFileInputRef = useRef<HTMLInputElement>(null);

  // Sync state with activeCompany
  useEffect(() => {
    if (activeCompany) {
      setEnableGst(activeCompany.enableGst !== false);
      setGstNumber(activeCompany.gstNumber || '');
      setEnableDiscount(activeCompany.enableDiscount !== false);
      setEnableGodowns(activeCompany.enableGodowns !== false);
      setEnableBatches(activeCompany.enableBatches !== false);
      setEnableCostCenters(activeCompany.enableCostCenters !== false);
      setEnablePayroll(!!activeCompany.enablePayroll);
      setEnablePosInvoice(!!activeCompany.enablePosInvoice);
      setEnableBOM(!!activeCompany.enableBOM);
      setEnableBudgetsAndScenarios(activeCompany.enableBudgetsAndScenarios !== false);
      setAllowZeroValuedTransactions(!!activeCompany.allowZeroValuedTransactions);
      setUseSeparateQtyColumns(!!activeCompany.useSeparateQtyColumns);
      setVoucherSettings(activeCompany.voucherSettings || {});
    }
  }, [activeCompany]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany?.id) {
      toast.error('No active company selected. Please select or create one in the Company Hub.');
      return;
    }

    setSaving(true);
    try {
      const updates = {
        enableGst,
        gstNumber,
        enableDiscount,
        enableGodowns,
        enableBatches,
        enableCostCenters,
        enablePayroll,
        enablePosInvoice,
        enableBOM,
        enableBudgetsAndScenarios,
        allowZeroValuedTransactions,
        useSeparateQtyColumns,
        voucherSettings,
        updatedAt: new Date().toISOString()
      };

      await dataService.updateDocument('companies', activeCompany.id, updates);
      
      // Update global context state
      setActiveCompany({
        ...activeCompany,
        ...updates
      });

      toast.success('Company settings updated successfully! Features applied.');
      refreshCompanies();
    } catch (error: any) {
      console.error('Error saving settings:', error);
      toast.error('Failed to update company settings: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  // Backup SQLite / Cloud Database
  const handleCreateBackup = async () => {
    setBackupLoading(true);
    try {
      if (isDesktopElectron) {
        const res = await offlineStorageService.saveBackupDialog();
        if (res.canceled) return;
        if (res.success) {
          setLastBackupInfo(`Saved to PC: ${res.path || res.filename}`);
          toast.success(`Backup saved: ${res.filename}`);
        } else {
          throw new Error(res.error || 'Failed to save backup');
        }
        return;
      }

      const res = await dataService.backupDatabase();
      if (res.success && res.dataUrl) {
        const a = document.createElement('a');
        a.href = res.dataUrl;
        a.download = res.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setLastBackupInfo(`Created: ${res.filename}`);
        toast.success(`Backup created successfully: ${res.filename}`);
      } else {
        throw new Error(res.error || 'Failed to generate backup');
      }
    } catch (err: any) {
      console.error('Backup error:', err);
      toast.error('Backup failed: ' + err.message);
    } finally {
      setBackupLoading(false);
    }
  };

  // Restore SQLite / Cloud Database
  const handleFileRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!confirm(`Are you sure you want to restore data from '${file.name}'? Existing matching records will be updated.`)) {
      if (backupFileInputRef.current) backupFileInputRef.current.value = '';
      return;
    }

    setRestoreLoading(true);
    try {
      if (file.name.endsWith('.db') && !isDesktopElectron) {
        const arrayBuffer = await file.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        const res = await dataService.restoreDatabase(bytes);
        if (res.success) {
          toast.success('Database restored successfully from .db backup!');
          refreshCompanies();
        } else {
          throw new Error(res.error || 'Failed to restore .db file');
        }
      } else {
        const text = await file.text();
        const res = await dataService.restoreDatabase(text);
        if (res.success) {
          toast.success(`Database restored successfully! (${res.count || 0} collections restored)`);
          refreshCompanies();
        } else {
          throw new Error(res.error || 'Failed to restore JSON backup');
        }
      }
    } catch (err: any) {
      console.error('Restore error:', err);
      toast.error('Restore failed: ' + err.message);
    } finally {
      setRestoreLoading(false);
      if (backupFileInputRef.current) backupFileInputRef.current.value = '';
    }
  };

  // Import from Firebase into SQLite
  const handleFirebaseImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportFirebaseLoading(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await dataService.importFromFirebase(parsed);
      if (res.success) {
        toast.success(`Successfully imported ${res.importedCount} records from Firebase into local SQLite!`);
        refreshCompanies();
      } else {
        throw new Error(res.error || 'Import error');
      }
    } catch (err: any) {
      console.error('Firebase import error:', err);
      toast.error('Firebase import failed: ' + err.message);
    } finally {
      setImportFirebaseLoading(false);
      if (firebaseImportFileInputRef.current) firebaseImportFileInputRef.current.value = '';
    }
  };

  if (!activeCompany) {
    return (
      <div className="max-w-xl mx-auto my-12 rounded-xl border border-slate-200 overflow-hidden bg-white shadow-sm text-center font-sans text-slate-800">
        <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] px-5 py-3 text-amber-300 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2">
          <ShieldAlert size={15} />
          <span>No Company Selected</span>
        </div>
        <div className="p-8 space-y-2">
          <p className="text-xs text-slate-600">
            To manage features, first select or create an active company using the &quot;Company&quot; bar or Classic Menu.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-3 font-sans text-slate-800 pb-10">
      
      {/* Airy Cloud Header Bar */}
      <div className="bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white px-5 py-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <SlidersHorizontal size={16} className="text-teal-700 dark:text-teal-400" />
            <span>{activeTab === 'configure' ? 'F12: General Configuration' : 'F11: Company Features'}</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {activeCompany.name}
          </p>
        </div>

        {/* F11 vs F12 Tabs */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200 dark:border-slate-700 shrink-0">
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'features' }, { replace: true })}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'features' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            F11: Features
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'configure' }, { replace: true })}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'configure' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            F12: Configure
          </button>
        </div>
      </div>

      {activeTab === 'configure' ? (
        /* F12: General Configuration & Data Backup */
        <div className="space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0f1f33] overflow-hidden shadow-xs">
            <div className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 px-5 py-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <Database size={14} className="text-teal-700 dark:text-teal-400" />
                <span>Data Storage, Backup &amp; SQLite Migration</span>
              </h2>
              <span className="text-[11px] bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 px-2.5 py-0.5 rounded-md font-semibold border border-slate-200 dark:border-slate-700">
                {isDesktopElectron ? 'PC Desktop: Local File' : isOfflineMode ? 'Offline Preview: Local Browser' : 'Web: Cloud Firestore'}
              </span>
            </div>

            {(isDesktopElectron || storagePaths || licenseInfo) && (
              <div className="px-5 pt-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <HardDrive size={12} className="text-[#0c2038]" />
                      <span>Local PC Data Folder</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-800 truncate mt-1" title={storagePaths?.dbPath || 'Browser local storage'}>
                      {storagePaths?.dbPath || (isDesktopElectron ? 'Loading local path...' : 'Stored locally in this browser')}
                    </div>
                  </div>
                  {isDesktopElectron && (
                    <button
                      type="button"
                      onClick={handleOpenDataFolder}
                      className="shrink-0 px-2.5 py-1.5 bg-[#0c2038] hover:bg-[#163d66] text-amber-300 rounded text-[10px] font-bold uppercase inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FolderOpen size={12} />
                      <span>Open</span>
                    </button>
                  )}
                </div>

                <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-lg flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                      <KeyRound size={12} />
                      <span>Offline License Status</span>
                    </div>
                    {licenseInfo ? (
                      <div className="text-[11px] text-slate-800 mt-1 truncate">
                        <strong className="font-mono">{licenseInfo.activationKey}</strong> · {licenseInfo.email} ({licenseInfo.role})
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-600 mt-1">
                        {isDesktopElectron ? 'Demo / No activated license stored yet' : 'Cloud / Preview session active'}
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 px-2 py-0.5 bg-white border border-emerald-300 text-emerald-800 rounded text-[10px] font-bold uppercase">
                    {licenseInfo
                      ? licenseInfo.verificationType === 'airgapped-signed'
                        ? '.LIC Verified'
                        : 'Activated'
                      : 'Local'}
                  </span>
                </div>
              </div>
            )}

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {/* Card 1: Create Backup */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col justify-between space-y-3">
                  <div>
                    <div className="font-bold text-[#0f2942] uppercase flex items-center gap-1.5 text-[11px]">
                      <Download size={14} className="text-[#0f2942]" />
                      <span>Create Timestamped Backup</span>
                    </div>
                    <p className="text-[11px] text-slate-500 font-sans mt-1.5">
                      Generates a snapshot (<code className="bg-slate-200 px-1 rounded text-[10px]">SmartAccounting_Backup_*.db</code>) of all accounts, vouchers, products, and ledgers.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCreateBackup}
                    disabled={backupLoading}
                    className="w-full bg-[#0f2942] hover:bg-[#163d66] text-amber-300 py-2 px-3 rounded-lg font-extrabold uppercase text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {backupLoading ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />}
                    <span>Generate Backup File</span>
                  </button>
                </div>

                {/* Card 2: Restore Backup */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col justify-between space-y-3">
                  <div>
                    <div className="font-bold text-[#0f2942] uppercase flex items-center gap-1.5 text-[11px]">
                      <Upload size={14} className="text-emerald-700" />
                      <span>Restore Backup</span>
                    </div>
                    <p className="text-[11px] text-slate-500 font-sans mt-1.5">
                      Restore database from an existing <code className="bg-slate-200 px-1 rounded text-[10px]">.db</code> or <code className="bg-slate-200 px-1 rounded text-[10px]">.json</code> file safely.
                    </p>
                  </div>
                  <input
                    type="file"
                    ref={backupFileInputRef}
                    onChange={handleFileRestore}
                    accept=".db,.json"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => backupFileInputRef.current?.click()}
                    disabled={restoreLoading}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-2 px-3 rounded-lg font-bold uppercase text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {restoreLoading ? <RefreshCw size={12} className="animate-spin" /> : <Upload size={12} />}
                    <span>Restore from File</span>
                  </button>
                </div>

                {/* Card 3: Import from Firebase */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col justify-between space-y-3">
                  <div>
                    <div className="font-bold text-[#0f2942] uppercase flex items-center gap-1.5 text-[11px]">
                      <ArrowDownToLine size={14} className="text-amber-600" />
                      <span>Import from Firebase</span>
                    </div>
                    <p className="text-[11px] text-slate-500 font-sans mt-1.5">
                      Populate local SQLite database with existing Firebase data while preserving IDs and accounts.
                    </p>
                  </div>
                  <input
                    type="file"
                    ref={firebaseImportFileInputRef}
                    onChange={handleFirebaseImportFile}
                    accept=".json"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => firebaseImportFileInputRef.current?.click()}
                    disabled={importFirebaseLoading}
                    className="w-full bg-amber-400 hover:bg-amber-300 text-slate-950 py-2 px-3 rounded-lg font-extrabold uppercase text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {importFirebaseLoading ? <RefreshCw size={12} className="animate-spin" /> : <ArrowDownToLine size={12} />}
                    <span>Import Firebase JSON</span>
                  </button>
                </div>
              </div>

              {lastBackupInfo && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs flex items-center gap-1.5">
                  <CheckCircle2 size={14} />
                  <span>{lastBackupInfo}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* F11: Company Features Form */
        <form onSubmit={handleSave} className="space-y-6">

        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

          {/* Column 1: Accounting & Taxation */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm flex flex-col justify-between overflow-hidden">
            <div>
              <div className="bg-[#0f2942] px-5 py-3 flex items-center gap-2 text-amber-300">
                <Landmark size={15} />
                <h2 className="text-xs font-extrabold uppercase tracking-wider">Accounting &amp; Taxation</h2>
              </div>

              <div className="p-5 space-y-3">
                {/* GST TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableGst"
                    checked={enableGst}
                    onChange={(e) => setEnableGst(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableGst" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable GST / Taxation
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Calculate CGST, SGST, IGST in sales &amp; purchase invoices.
                    </p>
                  </div>
                </div>

                {/* GSTIN input */}
                {enableGst && (
                  <div className="pl-7 space-y-1">
                    <label className="text-[10px] font-bold uppercase text-slate-600 block">
                      {activeCompany?.taxLabel || (activeCompany?.country ? getCountryTaxInfo(activeCompany.country).taxLabel : 'GSTIN / Tax Identifier')}
                    </label>
                    <input
                      type="text"
                      placeholder={activeCompany?.country ? getCountryTaxInfo(activeCompany.country).taxPlaceholder : 'e.g. 24ABCDE1234F1Z5'}
                      value={gstNumber}
                      onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none font-bold placeholder-slate-300 uppercase font-mono"
                    />
                  </div>
                )}

                {/* COST CENTERS TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableCostCenters"
                    checked={enableCostCenters}
                    onChange={(e) => setEnableCostCenters(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableCostCenters" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable Cost Centres
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Allocate expenses and incomes across business departments/cost centres.
                    </p>
                  </div>
                </div>

                {/* PAYROLL TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enablePayroll"
                    checked={enablePayroll}
                    onChange={(e) => setEnablePayroll(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enablePayroll" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable Payroll (Salary Management)
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Track dynamic employee records, attendance logs, pay heads &amp; generate monthly payslips.
                    </p>
                  </div>
                </div>

                {/* POS INVOICING TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enablePosInvoice"
                    checked={enablePosInvoice}
                    onChange={(e) => setEnablePosInvoice(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enablePosInvoice" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable POS Invoicing
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Activate quick POS billing with multiple payment modes and compact thermal receipt layouts.
                    </p>
                  </div>
                </div>

                {/* BILL OF MATERIALS (BOM) TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableBOM"
                    checked={enableBOM}
                    onChange={(e) => setEnableBOM(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableBOM" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable Bill of Materials (BOM)
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Create manufacturing recipes (BOM) for finished items for auto-consumption during production entries.
                    </p>
                  </div>
                </div>

                {/* BUDGETS & SCENARIOS TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableBudgetsAndScenarios"
                    checked={enableBudgetsAndScenarios}
                    onChange={(e) => setEnableBudgetsAndScenarios(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableBudgetsAndScenarios" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable Budgets &amp; Scenarios
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Plan Group/Ledger budgets with variance tracking and run What-If Scenario projections.
                    </p>
                  </div>
                </div>

                {/* ALLOW ZERO VALUED TRANSACTIONS TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="allowZeroValuedTransactions"
                    checked={allowZeroValuedTransactions}
                    onChange={(e) => setAllowZeroValuedTransactions(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="allowZeroValuedTransactions" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Allow Zero-Valued Transactions
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Allow saving Purchase &amp; Sales vouchers with zero quantity or zero rate without restrictions.
                    </p>
                  </div>
                </div>

                <div className="text-[10px] text-slate-400 font-sans pt-1">
                  Updates to Taxation settings will apply immediately to newly added vouchers.
                </div>
              </div>
            </div>
          </div>

          {/* Column 2: Inventory & Invoicing */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm flex flex-col justify-between overflow-hidden">
            <div>
              <div className="bg-[#0f2942] px-5 py-3 flex items-center gap-2 text-amber-300">
                <Package size={15} />
                <h2 className="text-xs font-extrabold uppercase tracking-wider">Inventory &amp; Invoicing</h2>
              </div>

              <div className="p-5 space-y-3">
                {/* DISCOUNT TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableDiscount"
                    checked={enableDiscount}
                    onChange={(e) => setEnableDiscount(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableDiscount" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Use Discount Column in Invoices
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Display item-wise discount percentage input column in item list.
                    </p>
                  </div>
                </div>

                {/* GODOWNS TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableGodowns"
                    checked={enableGodowns}
                    onChange={(e) => setEnableGodowns(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableGodowns" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable Multiple Godowns / Locations
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Track item inventories across separate warehouses or godown branches.
                    </p>
                  </div>
                </div>

                {/* BATCHES TOGGLE */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="enableBatches"
                    checked={enableBatches}
                    onChange={(e) => setEnableBatches(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="enableBatches" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Enable Batch-wise details (Mfg/Expiry)
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Assign lot/batch numbers and manufacturing details to your inventory storage.
                    </p>
                  </div>
                </div>

                {/* SEPARATE BILL-ACTUAL COLUMNS */}
                <div className="flex items-start space-x-3 bg-slate-50 p-3 rounded-lg border border-slate-200/80">
                  <input
                    type="checkbox"
                    id="useSeparateQtyColumns"
                    checked={useSeparateQtyColumns}
                    onChange={(e) => setUseSeparateQtyColumns(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0f2942]"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="useSeparateQtyColumns" className="font-bold text-xs cursor-pointer select-none text-slate-800">
                      Use Separate Actual &amp; Billed Quantities
                    </label>
                    <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                      Allows shipping distinct actual item quantities while billing a formatted subset.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

        </div>

        {/* Voucher Settings Box */}
        <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden">
          <div className="bg-[#0f2942] px-5 py-3 flex items-center gap-2 text-amber-300">
            <Settings2 size={15} />
            <h2 className="text-xs font-extrabold uppercase tracking-wider">
              Voucher Automatic Numbering Prefix Settings
            </h2>
          </div>

          <div className="p-5 space-y-4">
            <p className="text-xs text-slate-500 font-sans">
              Define unique series formats for transaction numbers. Prefix padding of 3 yields 001, 002.
            </p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              {Object.keys(voucherSettings).map((type) => (
                <div key={type} className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                  <div className="font-bold text-[#0f2942] text-[11px] uppercase truncate border-b border-slate-200 pb-1">{type}</div>
                  <div className="grid grid-cols-3 gap-1">
                    <div className="col-span-2">
                      <label className="text-[9px] uppercase font-bold text-slate-400 block mb-0.5">Prefix</label>
                      <input
                        type="text"
                        value={voucherSettings[type].prefix || ''}
                        onChange={(e) => {
                          const next = { ...voucherSettings };
                          next[type] = { ...next[type], prefix: e.target.value };
                          setVoucherSettings(next);
                        }}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:border-[#0f2942] outline-none font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[9px] uppercase font-bold text-slate-400 block mb-0.5">Pad</label>
                      <input
                        type="number"
                        value={voucherSettings[type].padding || 0}
                        onChange={(e) => {
                          const next = { ...voucherSettings };
                          next[type] = { ...next[type], padding: Number(e.target.value) };
                          setVoucherSettings(next);
                        }}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:border-[#0f2942] outline-none font-mono font-bold"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Form Actions */}
        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={saving}
            className="bg-[#0f2942] hover:bg-[#163d66] text-amber-300 px-7 py-2.5 rounded-lg font-extrabold uppercase transition-colors shrink-0 shadow-sm text-xs tracking-wider flex items-center justify-center space-x-2 cursor-pointer"
          >
            {saving ? (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-amber-300"></div>
            ) : (
              <>
                <Save size={14} />
                <span>Save Configuration Changes</span>
              </>
            )}
          </button>
        </div>

      </form>
        )}
      </div>
    );
}
