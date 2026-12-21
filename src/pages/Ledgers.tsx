import React, { useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { collection, addDoc, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Ledger, Voucher, PriceList } from '../types';
import { formatCurrency as formatCurrencyUtil, formatBalance as formatBalanceUtil } from '../lib/utils';
import { TALLY_GROUPS, getGroupCategory } from '../constants';
import { Plus, Search, Edit2, Trash2, X, Upload, AlertTriangle, FileText, MessageCircle, Printer, ArrowLeft, CreditCard, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { calculateLedgerBalances } from '../lib/voucherUtils';
import PartyCardScannerModal from '../components/PartyCardScannerModal';
import WhatsAppStatementModal from '../components/WhatsAppStatementModal';
import { drawPdfLetterhead, applyPdfPageFooters, formatPdfBalance } from '../lib/printUtils';

const cleanUndefined = (obj: any): any => {
  if (obj === null || obj === undefined) return undefined;
  if (Array.isArray(obj)) {
    return obj.map(item => cleanUndefined(item)).filter(item => item !== undefined);
  }
  if (typeof obj === 'object') {
    const cleaned: any = {};
    for (const key of Object.keys(obj)) {
      const val = cleanUndefined(obj[key]);
      if (val !== undefined) {
        cleaned[key] = val;
      }
    }
    return cleaned;
  }
  return obj;
};

export default function Ledgers() {
  const { t } = useTranslation();
  const { activeCompany } = useCompany();
  const currencySymbol = activeCompany?.currencySymbol || (activeCompany?.country === 'India' ? '₹' : (activeCompany?.country ? '' : '₹'));
  const formatCurrency = (amount: number) => formatCurrencyUtil(amount, currencySymbol);
  const formatBalance = (amount: number) => formatBalanceUtil(amount, currencySymbol);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  
  const getDefaultLedgerForm = (group = 'Current Assets'): Partial<Ledger> => {
    const cat = getGroupCategory(group);
    return {
      name: '',
      group,
      openingBalance: 0,
      currentBalance: 0,
      balanceType: cat === 'Liabilities' || cat === 'Income' ? 'Cr' : 'Dr',
      gstNumber: '',
      registrationType: 'Regular',
      panNumber: '',
      creditPeriod: 0,
      creditLimit: 0,
      bankName: '',
      bankAccountNumber: '',
      bankIfscCode: '',
      address: '',
      state: '',
      pincode: '',
      email: '',
      phone: '',
      costCentersEnabled: false,
      priceListId: '',
      priceLevel: ''
    };
  };

  const [formData, setFormData] = useState<Partial<Ledger>>(getDefaultLedgerForm());

  const firstInputRef = useRef<HTMLInputElement>(null);
  const mainContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mainContainerRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
      const isInsideModal = target.closest('.modal-content');
      
      if (!isInput && !isInsideModal && !isModalOpen) {
        mainContainerRef.current?.focus();
      }
    };

    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, [isModalOpen]);

  useEffect(() => {
    if (isModalOpen) {
      setTimeout(() => firstInputRef.current?.focus(), 100);
    }
  }, [isModalOpen]);

  useEffect(() => {
    const action = searchParams.get('action');
    if (action === 'create') {
      setEditingId(null);
      setFormData(getDefaultLedgerForm());
      setIsModalOpen(true);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('action');
      setSearchParams(newParams, { replace: true });
    } else if (action === 'scan') {
      setIsPartyScannerOpen(true);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('action');
      setSearchParams(newParams, { replace: true });
    }
  }, [searchParams]);

  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribe = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (fetchedLedgers) => {
        setLedgers(fetchedLedgers);
        setError(null);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Ledgers: Error fetching ledgers:', error);
        if (error.code === 'failed-precondition' && error.message.includes('index')) {
          const match = error.message.match(/https:\/\/console\.firebase\.google\.com[^\s]*/);
          if (match) {
            setError(`A database index is missing. [Click here to create it](${match[0]})`);
          } else {
            setError('A database index is missing. Please check the browser console for the setup link.');
          }
        } else {
          setError(error.message);
        }
      }
    );
    return () => unsubscribe();
  }, [activeCompany?.id]);

  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribe = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (fetchedVouchers) => {
        setVouchers(fetchedVouchers);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );
    const unsubPriceLists = dataService.onSnapshotCollection<PriceList>(
      'priceLists',
      conditions,
      (fetched) => setPriceLists(fetched || []),
      () => {}
    );
    return () => {
      unsubscribe();
      unsubPriceLists();
    };
  }, [activeCompany?.id]);

  const ledgerBalances = calculateLedgerBalances(ledgers, vouchers);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingLedger, setDeletingLedger] = useState<Ledger | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [importing, setImporting] = useState(false);
  const [isPartyScannerOpen, setIsPartyScannerOpen] = useState(false);
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [whatsAppTargetLedger, setWhatsAppTargetLedger] = useState<Ledger | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const filteredLedgers = ledgers.filter(l => 
    l.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    l.group.toLowerCase().includes(searchTerm.toLowerCase())
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;

      // If modal is open, handle modal shortcuts
      if (isModalOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsModalOpen(false);
          return;
        }

        // Form field navigation: Enter and Arrow Up/Down
        if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const activeElement = document.activeElement;
          if (activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'SELECT' || activeElement.tagName === 'TEXTAREA' || activeElement.tagName === 'BUTTON')) {
            const form = activeElement.closest('form');
            if (form) {
              const inputs = Array.from(form.querySelectorAll('input:not([type="hidden"]), select, textarea, button[type="submit"]')) as HTMLElement[];
              const currentIndex = inputs.indexOf(activeElement as HTMLElement);

              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                // Don't prevent default for Enter on submit button
                if (e.key === 'Enter' && activeElement.tagName === 'BUTTON' && (activeElement as HTMLButtonElement).type === 'submit') {
                  return;
                }
                
                e.preventDefault();
                const nextIndex = (currentIndex + 1) % inputs.length;
                inputs[nextIndex]?.focus();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prevIndex = (currentIndex - 1 + inputs.length) % inputs.length;
                inputs[prevIndex]?.focus();
              }
            }
          }
        }
        return;
      }

      // If delete modal is open
      if (deletingLedger) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setDeletingLedger(null);
        }
        return;
      }

      // Main list shortcuts
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Escape') {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => Math.min(prev + 1, filteredLedgers.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        if (filteredLedgers[selectedIndex]) {
          handleEdit(filteredLedgers[selectedIndex]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (window.history.length > 1) {
          navigate(-1);
        } else {
          navigate('/');
        }
      } else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.altKey) {
        setEditingId(null);
        setFormData(getDefaultLedgerForm());
        setIsModalOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isModalOpen, deletingLedger, selectedIndex, filteredLedgers, navigate]);

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompany?.id) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        setImporting(true);
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws) as any[];

        const uid = auth.currentUser?.uid || authService.getUser()?.uid;
        if (!uid) return;

        let successCount = 0;
        let errorCount = 0;

        const existingNames = new Set(ledgers.map(l => l.name.trim().toLowerCase()));

        for (const row of data) {
          try {
            const ledger: Omit<Ledger, 'id'> = {
              name: String(row['Ledger Name'] || row['name'] || '').trim(),
              group: row['Group'] || row['group'] || 'Current Assets',
              openingBalance: Number(row['Opening Balance'] || row['openingBalance'] || 0),
              currentBalance: Number(row['Opening Balance'] || row['openingBalance'] || 0),
              gstNumber: row['GST Number'] || row['gstNumber'] || '',
              address: row['Address'] || row['address'] || '',
              phone: String(row['Phone'] || row['phone'] || ''),
              companyId: activeCompany.id,
              createdBy: uid,
              createdAt: new Date().toISOString()
            };

            const trimmedName = ledger.name.toLowerCase();
            if (!ledger.name || !trimmedName) {
              errorCount++;
              continue;
            }

            if (existingNames.has(trimmedName)) {
              errorCount++;
              continue;
            }

            existingNames.add(trimmedName);

            if (isDemoMode() || isElectronEnvironment()) {
              await dataService.addDocument('ledgers', ledger);
            } else {
              await addDoc(collection(db, 'ledgers'), ledger);
            }
            successCount++;
          } catch (err) {
            console.error('Error importing row:', err);
            errorCount++;
          }
        }

        toast.success(`Imported ${successCount} ledgers successfully! ${errorCount > 0 ? `${errorCount} rows failed.` : ''}`);
      } catch (err: any) {
        console.error('Import error:', err);
        toast.error('Failed to import ledgers: ' + err.message);
      } finally {
        setImporting(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const downloadTemplate = () => {
    const template = [
      {
        'Ledger Name': 'Sample Customer',
        'Group': 'Sundry Debtors',
        'Opening Balance': 5000,
        'GST Number': '24ABCDE1234F1Z5',
        'Phone': '9876543210',
        'Address': '123, Sample Street, City'
      }
    ];
    const ws = XLSX.utils.json_to_sheet(template);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template');
    XLSX.writeFile(wb, 'ledger_import_template.xlsx');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid;
      if (!uid || !activeCompany?.id) return;

      const trimmedName = formData.name?.trim().toLowerCase();
      if (!trimmedName) {
        toast.error('Ledger name cannot be empty');
        return;
      }

      const duplicateExists = ledgers.some(
        l => l.name.trim().toLowerCase() === trimmedName && l.id !== editingId
      );

      if (duplicateExists) {
        toast.error(`A ledger with the name '${formData.name}' already exists!`);
        return;
      }

      const openingMagnitude = Math.abs(Number(formData.openingBalance) || 0);
      const groupCat = getGroupCategory(String(formData.group || 'Current Assets'));
      const resolvedBalanceType: 'Dr' | 'Cr' = formData.balanceType || (groupCat === 'Liabilities' || groupCat === 'Income' ? 'Cr' : 'Dr');
      const normalizedPayload: Partial<Ledger> = cleanUndefined({
        ...formData,
        openingBalance: openingMagnitude,
        balanceType: resolvedBalanceType,
        creditPeriod: Number(formData.creditPeriod) || 0,
        creditLimit: Number(formData.creditLimit) || 0,
        panNumber: (formData.panNumber || '').toUpperCase().trim(),
        bankIfscCode: (formData.bankIfscCode || '').toUpperCase().trim(),
        gstNumber: (formData.gstNumber || '').toUpperCase().trim(),
        state: (formData.state || '').trim(),
        email: (formData.email || '').trim().toLowerCase(),
        priceListId: formData.priceListId || '',
        priceLevel: formData.priceListId
          ? (priceLists.find(pl => pl.id === formData.priceListId)?.name || formData.priceLevel || '')
          : '',
      });

      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (editingId) {
        const oldLedger = ledgers.find(l => l.id === editingId);
        const openingBalanceDiff = openingMagnitude - (oldLedger?.openingBalance || 0);
        
        const updatedData = cleanUndefined({
          ...normalizedPayload,
          currentBalance: (oldLedger?.currentBalance || 0) + openingBalanceDiff
        });

        if (useLocalStore) {
          await dataService.updateDocument('ledgers', editingId, updatedData);
        } else {
          await updateDoc(doc(db, 'ledgers', editingId), updatedData);
        }
      } else {
        const newLedgerPayload = cleanUndefined({
          ...normalizedPayload,
          currentBalance: openingMagnitude,
          createdBy: uid,
          companyId: activeCompany.id,
          createdAt: new Date().toISOString()
        });
        if (useLocalStore) {
          await dataService.addDocument('ledgers', newLedgerPayload);
        } else {
          await addDoc(collection(db, 'ledgers'), newLedgerPayload);
        }
      }
      setIsModalOpen(false);
      setEditingId(null);
      setFormData(getDefaultLedgerForm());
      toast.success(editingId ? 'Ledger updated successfully' : 'Ledger created successfully');
    } catch (error) {
      console.error('Error saving ledger:', error);
      toast.error('Failed to save ledger');
    }
  };

  const handleDelete = async (ledger: Ledger) => {
    if (!ledger.id) return;
    
    if (ledger.id === `default_cash_${activeCompany?.id}` || ledger.id === `default_pl_${activeCompany?.id}`) {
      toast.error('Default ledgers cannot be deleted');
      setDeletingLedger(null);
      return;
    }

    setSaving(true);
    try {
      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.deleteDocument('ledgers', ledger.id);
      } else {
        await deleteDoc(doc(db, 'ledgers', ledger.id));
      }
      toast.success('Ledger deleted successfully');
      setDeletingLedger(null);
    } catch (error: any) {
      console.error('Error deleting ledger:', error);
      toast.error('Failed to delete ledger: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (ledger: Ledger) => {
    const cat = getGroupCategory(ledger.group);
    setFormData({
      ...getDefaultLedgerForm(ledger.group),
      ...ledger,
      balanceType: ledger.balanceType || (cat === 'Liabilities' || cat === 'Income' ? 'Cr' : 'Dr'),
    });
    setEditingId(ledger.id!);
    setIsModalOpen(true);
  };

  const handlePrint = () => {
    try {
      const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const pdfCurr = activeCompany?.currencySymbol || '₹';

      const startY = drawPdfLetterhead(doc, {
        company: activeCompany,
        reportTitle: 'Chart of Accounts - Ledgers',
        subtitle: `Total Ledgers: ${filteredLedgers.length}`,
        periodText: `As on ${new Date().toISOString().split('T')[0]}`,
      });

      const head = [['Sr.', 'Ledger Name', 'Account Group', 'Closing Balance', 'GSTIN / Tax ID', 'Phone']];
      const body = filteredLedgers.map((l, idx) => [
        String(idx + 1),
        l.name,
        l.group,
        formatPdfBalance(ledgerBalances[l.id!] || 0, pdfCurr),
        l.gstNumber || '-',
        l.phone || '-'
      ]);

      autoTable(doc, {
        head,
        body,
        startY,
        margin: { left: 12, right: 12, bottom: 16 },
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.2 },
        headStyles: { fillColor: [15, 41, 66], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { halign: 'center', cellWidth: 10 },
          3: { halign: 'right', fontStyle: 'bold', cellWidth: 36 },
          4: { cellWidth: 32 },
          5: { cellWidth: 26 },
        },
      });

      applyPdfPageFooters(doc, activeCompany?.name);
      doc.save(`Ledgers_List_${new Date().toISOString().split('T')[0]}.pdf`);
      toast.success('Ledgers PDF exported successfully');
    } catch (error) {
      console.error('Print failed:', error);
      toast.error('Export failed. Please try again.');
    }
  };

  return (
    <div 
      ref={mainContainerRef}
      tabIndex={0}
      className="h-full flex flex-col bg-[#e8eef5] overflow-hidden outline-none font-sans text-slate-900"
    >
      {error && (
        <div className="m-4 p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-start gap-3 no-print">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-bold mb-1">Database Error</p>
            {error.includes('https://console.firebase.google.com') ? (
              <p className="text-sm">
                This page requires a composite index to display data. 
                <a 
                  href={error.match(/https:\/\/console\.firebase\.google\.com[^\s]*/)?.[0]} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="block mt-2 font-bold underline hover:text-rose-800"
                >
                  Click here to create the required index in Firebase Console
                </a>
              </p>
            ) : (
              <p className="text-sm">{error}</p>
            )}
          </div>
        </div>
      )}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] border-b border-[#1d4873] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0 text-white rounded-xl shadow-sm">
          <div>
            <h2 className="text-base font-extrabold tracking-tight text-white">Chart of Accounts · Ledgers</h2>
            <p className="text-[11px] text-sky-200 font-medium tabular-nums">{filteredLedgers.length} active account ledgers</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sky-200" size={14} />
              <input
                type="text"
                placeholder="Search Ledgers..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-white/10 text-white placeholder-sky-200/70 border border-white/20 rounded-lg text-xs font-medium outline-none w-48 focus:border-amber-300 focus:bg-white/15"
              />
            </div>

            <button 
              onClick={() => navigate(-1)}
              className="bg-white/15 hover:bg-white/25 text-white px-2.5 py-1.5 border border-white/20 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
              title="Back (Esc)"
            >
              <ArrowLeft size={13} />
              <span>Esc</span>
            </button>
            
            <button 
              onClick={downloadTemplate}
              className="bg-white/15 hover:bg-white/25 text-white px-3 py-1.5 border border-white/20 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
              title="Download Excel Template"
            >
              <FileText size={13} />
              <span>Template</span>
            </button>
            
            <div className="relative">
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleImport}
                accept=".xlsx, .xls"
                className="hidden"
              />
              <button 
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="bg-white/15 hover:bg-white/25 text-white px-3 py-1.5 border border-white/20 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {importing ? (
                  <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-white"></div>
                ) : (
                  <Upload size={13} />
                )}
                <span>Import</span>
              </button>
            </div>
            
            <button 
              onClick={handlePrint}
              className="p-1.5 px-2.5 bg-white/15 text-white border border-white/20 rounded-lg hover:bg-white/25 cursor-pointer"
              title="Print List"
            >
              <Printer size={14} />
            </button>
            
            <button
              type="button"
              onClick={() => setIsPartyScannerOpen(true)}
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="Scan GST Certificate or Visiting Card Photo / PDF"
            >
              <CreditCard size={14} />
              <span>Scan GST / Card</span>
            </button>

            <button 
              onClick={() => {
                setEditingId(null);
                setFormData(getDefaultLedgerForm());
                setIsModalOpen(true);
              }}
              className="bg-amber-400 hover:bg-amber-300 text-slate-950 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus size={14} />
              {t('add_ledger')}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pt-4">
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-xs overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0f2942] text-amber-300 font-bold uppercase tracking-wider border-b border-slate-300">
                <tr>
                  <th className="py-3 px-4">Ledger Account</th>
                  <th className="py-3 px-4">Account Group</th>
                  <th className="py-3 px-4 text-right">Current Balance</th>
                  <th className="py-3 px-4">{activeCompany?.taxLabel || t('gst_number')}</th>
                  <th className="py-3 px-4 text-right w-40">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 bg-white">
                {filteredLedgers.map((ledger, index) => {
                  const bal = ledgerBalances[ledger.id!] || 0;
                  return (
                  <tr 
                    key={ledger.id} 
                    className={`transition-colors cursor-pointer ${
                      selectedIndex === index 
                        ? 'bg-blue-50 text-slate-900 font-semibold' 
                        : 'even:bg-slate-50/70 hover:bg-sky-50/70 text-slate-800'
                    }`}
                    onClick={() => {
                      setSelectedIndex(index);
                    }}
                    onDoubleClick={() => handleEdit(ledger)}
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex flex-col">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">{ledger.name}</span>
                          {ledger.costCentersEnabled && (
                            <span className="bg-indigo-50 text-indigo-700 text-[10px] px-1.5 py-0.5 rounded font-bold border border-indigo-200">
                              CC
                            </span>
                          )}
                          {(ledger.creditLimit || 0) > 0 && (
                            <span className="bg-amber-50 text-amber-800 text-[10px] px-1.5 py-0.5 rounded font-semibold border border-amber-200 tabular-nums font-mono">
                              Limit: {formatCurrency(ledger.creditLimit || 0)}
                            </span>
                          )}
                          {(ledger.priceLevel || (ledger.priceListId && priceLists.find(pl => pl.id === ledger.priceListId)?.name)) && (
                            <span className="bg-emerald-50 text-emerald-700 text-[10px] px-1.5 py-0.5 rounded font-bold border border-emerald-200">
                              {ledger.priceLevel || priceLists.find(pl => pl.id === ledger.priceListId)?.name}
                            </span>
                          )}
                        </div>
                        {(ledger.phone || ledger.creditPeriod) && (
                          <span className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                            {ledger.phone || ''}{ledger.phone && ledger.creditPeriod ? ' · ' : ''}{ledger.creditPeriod ? `${ledger.creditPeriod}d credit` : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <span className="text-xs font-medium text-slate-700">{ledger.group}</span>
                    </td>
                    <td className={`py-2.5 px-4 text-right font-extrabold font-mono tabular-nums ${
                      bal < 0 ? 'text-emerald-700' : bal > 0 ? 'text-blue-800' : 'text-slate-500'
                    }`}>
                      {formatBalance(bal)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 font-mono text-[11px]">{ledger.gstNumber || '-'}</td>
                    <td className="py-2.5 px-4 text-right space-x-1.5 text-xs whitespace-nowrap">
                      <button 
                        onClick={(e) => { e.stopPropagation(); setWhatsAppTargetLedger(ledger); setIsWhatsAppModalOpen(true); }} 
                        className="px-2 py-1 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-md font-bold cursor-pointer inline-flex items-center gap-1"
                        title="Send WhatsApp Statement & PDF"
                      >
                        <MessageCircle size={11} />
                        <span>WA</span>
                      </button>
                      <button 
                        onClick={(e) => { e.stopPropagation(); navigate(`/reports?type=LEDGER&ledgerId=${ledger.id}`); }} 
                        className="px-2 py-1 text-[#0f2942] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md font-bold cursor-pointer"
                        title="View Statement"
                      >
                        Stmt
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); handleEdit(ledger); }} className="px-2 py-1 text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md font-bold cursor-pointer" title="Edit">
                        Edit
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); setDeletingLedger(ledger); }} className="px-2 py-1 text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md font-bold cursor-pointer" title="Delete">
                        Del
                      </button>
                    </td>
                  </tr>
                );})}
                {filteredLedgers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500 font-medium">
                      <div className="flex flex-col items-center gap-2.5">
                        <span>No ledgers found{searchTerm ? ` matching "${searchTerm}"` : ''}.</span>
                        {!searchTerm && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setFormData(getDefaultLedgerForm('Sundry Debtors'));
                              setIsModalOpen(true);
                            }}
                            className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus size={14} />
                            <span>Add First Customer / Ledger</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 font-medium">
              <span className="tabular-nums">{filteredLedgers.length} ledgers displayed</span>
              <span>↑↓ Select · Enter Edit · C Create · Esc Back</span>
            </div>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {deletingLedger && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full overflow-hidden shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-300" />
                <span>Delete Ledger?</span>
              </h3>
              <button onClick={() => setDeletingLedger(null)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            
            <div className="p-5">
              <p className="text-slate-600 text-sm">
                Are you sure you want to delete <span className="font-bold text-slate-900">&quot;{deletingLedger.name}&quot;</span>? 
                This action cannot be undone.
              </p>

              <div className="flex justify-end gap-3 mt-6">
                <button
                  onClick={() => setDeletingLedger(null)}
                  disabled={saving}
                  className="px-4 py-2 border border-slate-300 bg-slate-100 rounded-lg font-bold text-slate-700 hover:bg-slate-200 text-xs cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleDelete(deletingLedger)}
                  disabled={saving}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {saving ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                  ) : (
                    <>
                      <Trash2 size={15} />
                      <span>{t('delete_ledger')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-2xl overflow-hidden shadow-2xl rounded-xl font-sans">
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">{editingId ? t('edit') : t('add_ledger')}</h2>
              <div className="flex items-center gap-2">
                {!editingId && (
                  <button
                    type="button"
                    onClick={() => setIsPartyScannerOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0f2942] text-xs font-extrabold cursor-pointer"
                    title="Auto-fill from GST Certificate or Visiting Card"
                  >
                    <Sparkles size={13} />
                    <span>Scan GST / Card</span>
                  </button>
                )}
                <button onClick={() => setIsModalOpen(false)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer">
                  <span>Esc</span>
                  <X size={14} />
                </button>
              </div>
            </div>
            <form onSubmit={handleSubmit} className="p-6 max-h-[82vh] overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 text-slate-800 modal-content">
              {!editingId && (
                <div className="md:col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-bold text-slate-600 mb-2">
                    Quick Pick Account Type (auto-selects Group &amp; Dr/Cr):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: 'Customer', group: 'Sundry Debtors', type: 'Dr' as const },
                      { label: 'Supplier / Vendor', group: 'Sundry Creditors', type: 'Cr' as const },
                      { label: 'Bank Account', group: 'Bank Accounts', type: 'Dr' as const },
                      { label: 'Expense', group: 'Indirect Expenses', type: 'Dr' as const },
                      { label: 'Income', group: 'Indirect Incomes', type: 'Cr' as const },
                      { label: 'Cash', group: 'Cash-in-Hand', type: 'Dr' as const },
                    ].map((preset) => {
                      const active = formData.group === preset.group;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              group: preset.group,
                              balanceType: preset.type
                            }))
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50 hover:border-blue-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('ledger_name')} / Party Name</label>
                <input
                  type="text"
                  required
                  ref={firstInputRef}
                  disabled={editingId === `default_cash_${activeCompany?.id}` || editingId === `default_pl_${activeCompany?.id}`}
                  value={formData.name || ''}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g. Ramesh Traders, HDFC Bank, Office Rent"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none disabled:bg-slate-100 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('group')}</label>
                <select
                  value={formData.group}
                  disabled={editingId === `default_cash_${activeCompany?.id}` || editingId === `default_pl_${activeCompany?.id}`}
                  onChange={(e) => {
                    const nextGroup = e.target.value;
                    const cat = getGroupCategory(nextGroup);
                    setFormData({
                      ...formData,
                      group: nextGroup,
                      balanceType: cat === 'Liabilities' || cat === 'Income' ? 'Cr' : 'Dr'
                    });
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none disabled:bg-slate-100 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                >
                  {TALLY_GROUPS.map(group => (
                    <option key={group} value={group}>{t(group.toLowerCase().replace(/\s+/g, '_'))}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('opening_balance')}</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formData.openingBalance ?? 0}
                    onChange={(e) => setFormData({ ...formData, openingBalance: Math.abs(Number(e.target.value)) })}
                    className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                  <select
                    value={formData.balanceType || 'Dr'}
                    onChange={(e) => setFormData({ ...formData, balanceType: e.target.value as 'Dr' | 'Cr' })}
                    className="w-20 px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold outline-none focus:border-blue-600"
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('phone')}</label>
                <input
                  type="text"
                  value={formData.phone || ''}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {/* Statutory Details */}
              <div className="md:col-span-2 pt-2 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">GST Registration</label>
                  <select
                    value={formData.registrationType || 'Regular'}
                    onChange={(e) => setFormData({ ...formData, registrationType: e.target.value as any })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="Regular">Regular</option>
                    <option value="Composition">Composition</option>
                    <option value="Unregistered">Unregistered</option>
                    <option value="Consumer">Consumer</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">{activeCompany?.taxLabel || t('gst_number')}</label>
                  <input
                    type="text"
                    value={formData.gstNumber || ''}
                    onChange={(e) => setFormData({ ...formData, gstNumber: e.target.value.toUpperCase() })}
                    placeholder="e.g. 24ABCDE1234F1Z5"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono uppercase outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">PAN / IT No.</label>
                  <input
                    type="text"
                    value={formData.panNumber || ''}
                    onChange={(e) => setFormData({ ...formData, panNumber: e.target.value.toUpperCase() })}
                    placeholder="ABCDE1234F"
                    maxLength={10}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono uppercase outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>

              {/* Credit Control & Default Price Level for Parties */}
              {['Sundry Debtors', 'Sundry Creditors'].includes(String(formData.group || '')) && (
                <div className="md:col-span-2 bg-amber-50/50 border border-amber-200 rounded-lg p-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Credit Period (Days)</label>
                    <input
                      type="number"
                      min="0"
                      value={formData.creditPeriod ?? 0}
                      onChange={(e) => setFormData({ ...formData, creditPeriod: Math.max(0, Number(e.target.value)) })}
                      placeholder="e.g. 30"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Credit Limit ({currencySymbol})</label>
                    <input
                      type="number"
                      min="0"
                      value={formData.creditLimit ?? 0}
                      onChange={(e) => setFormData({ ...formData, creditLimit: Math.max(0, Number(e.target.value)) })}
                      placeholder="0 = No Limit"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Default Price Level</label>
                    <select
                      value={formData.priceListId || ''}
                      onChange={(e) => {
                        const id = e.target.value;
                        const pl = priceLists.find(p => p.id === id);
                        setFormData({ ...formData, priceListId: id, priceLevel: pl?.name || '' });
                      }}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600"
                    >
                      <option value="">Standard Rate (None)</option>
                      {priceLists
                        .filter(pl => {
                          if (pl.isActive === false) return false;
                          const want = formData.group === 'Sundry Creditors' ? 'Purchase' : 'Sales';
                          return pl.type === want;
                        })
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map(pl => (
                          <option key={pl.id} value={pl.id}>
                            {pl.name}{pl.isDefault ? ' (Default)' : ''}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Bank Details for Bank Accounts */}
              {['Bank Accounts', 'Bank OD A/c', 'Bank OCC A/c'].includes(String(formData.group || '')) && (
                <div className="md:col-span-2 bg-sky-50/50 border border-sky-200 rounded-lg p-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Bank Name</label>
                    <input
                      type="text"
                      value={formData.bankName || ''}
                      onChange={(e) => setFormData({ ...formData, bankName: e.target.value })}
                      placeholder="e.g. HDFC Bank"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Account Number</label>
                    <input
                      type="text"
                      value={formData.bankAccountNumber || ''}
                      onChange={(e) => setFormData({ ...formData, bankAccountNumber: e.target.value })}
                      placeholder="e.g. 50200012345678"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">IFSC Code</label>
                    <input
                      type="text"
                      value={formData.bankIfscCode || ''}
                      onChange={(e) => setFormData({ ...formData, bankIfscCode: e.target.value.toUpperCase() })}
                      placeholder="e.g. HDFC0001234"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono uppercase outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1 md:col-span-2">
                <label className="flex items-center space-x-2 cursor-pointer mt-1">
                  <input
                    type="checkbox"
                    checked={formData.costCentersEnabled || false}
                    onChange={(e) => setFormData({ ...formData, costCentersEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#0f2942] border-slate-300 rounded"
                  />
                  <span className="text-xs font-bold text-slate-700">Cost Centres are applicable</span>
                </label>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">State</label>
                <input
                  type="text"
                  value={formData.state || ''}
                  onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                  placeholder="e.g. Gujarat, Maharashtra"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Email</label>
                <input
                  type="email"
                  value={formData.email || ''}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="party@example.com"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-bold text-slate-700">{t('address')}</label>
                <textarea
                  value={formData.address || ''}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium outline-none h-20 focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="md:col-span-2 flex justify-end space-x-3 mt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-5 py-2 border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold rounded-lg text-xs shadow-sm cursor-pointer"
                >
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {activeCompany?.id && (
        <PartyCardScannerModal
          isOpen={isPartyScannerOpen}
          onClose={() => setIsPartyScannerOpen(false)}
          companyId={activeCompany.id}
          currencySymbol={currencySymbol}
          ledgers={ledgers}
          onApplyToForm={(draft) => {
            setEditingId(null);
            setFormData({
              ...getDefaultLedgerForm(draft.group || 'Sundry Debtors'),
              ...draft
            });
            setIsModalOpen(true);
          }}
        />
      )}
      <WhatsAppStatementModal
        isOpen={isWhatsAppModalOpen}
        onClose={() => setIsWhatsAppModalOpen(false)}
        ledger={whatsAppTargetLedger}
        vouchers={vouchers}
        ledgers={ledgers}
        company={activeCompany}
        dateRange={{ from: '2000-01-01', to: '2099-12-31' }}
      />
    </div>
  );
}
