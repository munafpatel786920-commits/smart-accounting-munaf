import React, { useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { collection, addDoc, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Ledger, Voucher, PriceList } from '../types';
import { formatCurrency as formatCurrencyUtil, formatBalance as formatBalanceUtil } from '../lib/utils';
import { TALLY_GROUPS, getGroupCategory } from '../constants';
import { Plus, Search, Edit2, Trash2, X, Upload, AlertTriangle, FileText, MessageCircle, Printer, ArrowLeft, CreditCard, Sparkles, Eye } from 'lucide-react';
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
  const [displayLedger, setDisplayLedger] = useState<Ledger | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const activeFilter = (searchParams.get('filter') || 'all').toLowerCase();
  const isDisplayMode = searchParams.get('mode') === 'display';
  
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

  const getGroupForActiveFilter = () => {
    if (activeFilter === 'bank') return 'Bank Accounts';
    if (activeFilter === 'tax') return 'Duties & Taxes';
    if (activeFilter === 'parties') return 'Sundry Debtors';
    return 'Current Assets';
  };

  useEffect(() => {
    const action = searchParams.get('action');
    if (action === 'create') {
      setEditingId(null);
      setFormData(getDefaultLedgerForm(getGroupForActiveFilter()));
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

  const actionParam = searchParams.get('action');
  const ledgerMode = actionParam === 'multi_create' ? 'multi_create' : actionParam === 'multi_alter' ? 'multi_alter' : 'list';

  const [multiCreateRows, setMultiCreateRows] = useState<Array<{ name: string; group: string; openingBalance: number; balanceType: 'Dr' | 'Cr'; gstNumber: string }>>([
    { name: '', group: 'Sundry Debtors', openingBalance: 0, balanceType: 'Dr', gstNumber: '' },
    { name: '', group: 'Sundry Creditors', openingBalance: 0, balanceType: 'Cr', gstNumber: '' },
    { name: '', group: 'Current Assets', openingBalance: 0, balanceType: 'Dr', gstNumber: '' },
    { name: '', group: 'Indirect Expenses', openingBalance: 0, balanceType: 'Dr', gstNumber: '' },
    { name: '', group: 'Indirect Incomes', openingBalance: 0, balanceType: 'Cr', gstNumber: '' },
  ]);

  const [multiAlterRows, setMultiAlterRows] = useState<Array<Ledger>>([]);
  useEffect(() => {
    if (ledgers.length > 0) {
      setMultiAlterRows(ledgers.map(l => ({ ...l })));
    }
  }, [ledgers]);

  const handleSaveMultiCreate = async () => {
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid;
      if (!uid || !activeCompany?.id) return;

      const validRows = multiCreateRows.filter(r => r.name.trim() !== '');
      if (validRows.length === 0) {
        toast.error('Please enter at least one ledger name.');
        return;
      }

      setSaving(true);
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      let addedCount = 0;

      for (const row of validRows) {
        const openingMagnitude = Math.abs(Number(row.openingBalance) || 0);
        const groupCat = getGroupCategory(row.group);
        const resBalanceType = row.balanceType || (groupCat === 'Liabilities' || groupCat === 'Income' ? 'Cr' : 'Dr');
        const payload = cleanUndefined({
          name: row.name.trim(),
          group: row.group,
          openingBalance: openingMagnitude,
          currentBalance: openingMagnitude,
          balanceType: resBalanceType,
          gstNumber: (row.gstNumber || '').toUpperCase().trim(),
          companyId: activeCompany.id,
          createdBy: uid,
          createdAt: new Date().toISOString()
        });

        if (useLocalStore) {
          await dataService.addDocument('ledgers', payload);
        } else {
          await addDoc(collection(db, 'ledgers'), payload);
        }
        addedCount++;
      }

      toast.success(`Successfully created ${addedCount} ledgers in batch!`);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    } catch (err: any) {
      console.error('Multi-create error:', err);
      toast.error('Failed to create ledgers: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMultiAlter = async () => {
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid;
      if (!uid || !activeCompany?.id) return;

      setSaving(true);
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      let updatedCount = 0;

      for (const row of multiAlterRows) {
        if (!row.id || !row.name.trim()) continue;
        const oldLedger = ledgers.find(l => l.id === row.id);
        const openingMagnitude = Math.abs(Number(row.openingBalance) || 0);
        const openingBalanceDiff = openingMagnitude - (oldLedger?.openingBalance || 0);

        const updatedData = cleanUndefined({
          name: row.name.trim(),
          group: row.group,
          openingBalance: openingMagnitude,
          currentBalance: (oldLedger?.currentBalance || 0) + openingBalanceDiff,
          balanceType: row.balanceType,
          gstNumber: (row.gstNumber || '').toUpperCase().trim(),
        });

        if (useLocalStore) {
          await dataService.updateDocument('ledgers', row.id, updatedData);
        } else {
          await updateDoc(doc(db, 'ledgers', row.id), updatedData);
        }
        updatedCount++;
      }

      toast.success(`Successfully altered ${updatedCount} ledgers in batch!`);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    } catch (err: any) {
      console.error('Multi-alter error:', err);
      toast.error('Failed to update ledgers: ' + err.message);
    } finally {
      setSaving(false);
    }
  };
  
  const matchesFilterTab = (l: Ledger) => {
    const grp = String(l.group || '').toLowerCase();
    if (activeFilter === 'bank') {
      return grp === 'bank accounts' || grp === 'bank od a/c' || grp === 'bank occ a/c';
    }
    if (activeFilter === 'tax') {
      return grp === 'duties & taxes' || grp.includes('tax') || grp.includes('gst');
    }
    if (activeFilter === 'parties') {
      return grp === 'sundry debtors' || grp === 'sundry creditors';
    }
    return true;
  };

  const filteredLedgers = ledgers.filter(l =>
    matchesFilterTab(l) && (
      l.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      l.group.toLowerCase().includes(searchTerm.toLowerCase())
    )
  );

  useEffect(() => {
    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen || deletingLedger || displayLedger) return;
      ev.preventDefault();
      setEditingId(null);
      setFormData(getDefaultLedgerForm(getGroupForActiveFilter()));
      setIsModalOpen(true);
    };

    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen) {
        ev.preventDefault();
        void handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;

      if (displayLedger) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setDisplayLedger(null);
        }
        return;
      }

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
          if (isDisplayMode) {
            setDisplayLedger(filteredLedgers[selectedIndex]);
          } else {
            handleEdit(filteredLedgers[selectedIndex]);
          }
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
        setFormData(getDefaultLedgerForm(getGroupForActiveFilter()));
        setIsModalOpen(true);
      }
    };

    window.addEventListener('tally-alt-c', onAltC);
    window.addEventListener('tally-ctrl-a', onCtrlA);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('tally-alt-c', onAltC);
      window.removeEventListener('tally-ctrl-a', onCtrlA);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isModalOpen, deletingLedger, displayLedger, selectedIndex, filteredLedgers, navigate, activeFilter, isDisplayMode]);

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
      className="h-full flex flex-col bg-white overflow-hidden outline-none font-sans text-slate-900"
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
        <div className="bg-white dark:bg-[#0f1f33] border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 text-slate-900 dark:text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/30 text-teal-800 dark:text-teal-300 text-[10.5px] font-bold uppercase tracking-tight shrink-0">
              {activeFilter === 'bank' ? 'Banks' : activeFilter === 'tax' ? 'Tax' : activeFilter === 'parties' ? 'Parties' : 'Ledgers'}
            </span>
            <h2 className="text-[13.5px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
              Chart of Accounts · {activeFilter === 'bank' ? 'Bank Accounts' : activeFilter === 'tax' ? 'Tax Ledgers (GST & Duties)' : activeFilter === 'parties' ? 'Sundry Debtors & Creditors' : 'Ledgers'}
              {isDisplayMode && <span className="ml-2 text-[10px] bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded-md font-bold uppercase">Display Mode</span>}
            </h2>
            <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums">({filteredLedgers.length})</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                type="text"
                data-global-search="true"
                placeholder="Search Ledgers (Ctrl+F)..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder-slate-400 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium outline-none w-52 focus:border-teal-600 focus:bg-white dark:focus:bg-slate-900"
              />
            </div>

            <button 
              onClick={() => navigate(-1)}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 cursor-pointer"
              title="Back (Esc)"
            >
              <ArrowLeft size={13} />
              <span>Esc</span>
            </button>
            
            <button 
              onClick={downloadTemplate}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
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
                className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {importing ? (
                  <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-teal-700"></div>
                ) : (
                  <Upload size={13} />
                )}
                <span>Import</span>
              </button>
            </div>
            
            <button 
              onClick={handlePrint}
              className="p-1.5 px-2.5 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
              title="Print List"
            >
              <Printer size={14} />
            </button>
            
            <button
              type="button"
              onClick={() => setIsPartyScannerOpen(true)}
              className="bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-500/40 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
              title="Scan GST Certificate or Visiting Card Photo / PDF"
            >
              <CreditCard size={14} />
              <span>Scan GST / Card</span>
            </button>

            <button 
              type="button"
              onClick={() => setSearchParams({ action: 'multi_create' }, { replace: true })}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all cursor-pointer"
            >
              Multi-Create
            </button>
            <button 
              type="button"
              onClick={() => setSearchParams({ action: 'multi_alter' }, { replace: true })}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all cursor-pointer"
            >
              Multi-Alter
            </button>

            <button 
              onClick={() => {
                setEditingId(null);
                setFormData(getDefaultLedgerForm(getGroupForActiveFilter()));
                setIsModalOpen(true);
              }}
              className="bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus size={14} />
              {activeFilter === 'bank' ? 'Add Bank A/c' : activeFilter === 'tax' ? 'Add Tax Ledger' : t('add_ledger')}
            </button>
          </div>
        </div>

        {ledgerMode === 'multi_create' ? (
          <div className="flex-1 flex flex-col p-4 bg-slate-50 overflow-y-auto">
            <div className="max-w-4xl mx-auto w-full bg-white border border-slate-300 rounded-xl shadow-md overflow-hidden flex flex-col">
              <div className="bg-[#0f2942] text-white px-5 py-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">Multi-Create Ledgers (Tally Prime Style)</h2>
                  <p className="text-[11px] text-sky-200 mt-0.5">Type multiple ledger details continuously. Press Ctrl+A or click Save All to batch create.</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveMultiCreate}
                    disabled={saving}
                    className="px-4 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs rounded-lg shadow-xs cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Accept / Save (Ctrl+A)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(searchParams);
                      next.delete('action');
                      setSearchParams(next, { replace: true });
                    }}
                    className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    Esc
                  </button>
                </div>
              </div>
              <div className="p-4 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="p-2 w-10 text-center">#</th>
                      <th className="p-2">Ledger Name</th>
                      <th className="p-2">Under Group</th>
                      <th className="p-2 text-right">Opening Balance</th>
                      <th className="p-2 w-20">Dr / Cr</th>
                      <th className="p-2">GSTIN / Tax ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {multiCreateRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-blue-50/50">
                        <td className="p-2 text-center font-mono text-slate-500">{idx + 1}</td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              const updated = [...multiCreateRows];
                              updated[idx].name = val;
                              if (idx === updated.length - 1 && val.trim() !== '') {
                                updated.push({ name: '', group: 'Sundry Debtors', openingBalance: 0, balanceType: 'Dr', gstNumber: '' });
                              }
                              setMultiCreateRows(updated);
                            }}
                            placeholder="Ledger Name..."
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold focus:border-blue-600 outline-none"
                          />
                        </td>
                        <td className="p-2">
                          <select
                            value={row.group}
                            onChange={(e) => {
                              const val = e.target.value;
                              const cat = getGroupCategory(val);
                              const updated = [...multiCreateRows];
                              updated[idx].group = val;
                              updated[idx].balanceType = cat === 'Liabilities' || cat === 'Income' ? 'Cr' : 'Dr';
                              setMultiCreateRows(updated);
                            }}
                            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold focus:border-blue-600 outline-none"
                          >
                            {TALLY_GROUPS.map(g => (
                              <option key={g} value={g}>{g}</option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.openingBalance || 0}
                            onChange={(e) => {
                              const val = Math.abs(Number(e.target.value) || 0);
                              const updated = [...multiCreateRows];
                              updated[idx].openingBalance = val;
                              setMultiCreateRows(updated);
                            }}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-mono font-semibold text-right focus:border-blue-600 outline-none"
                          />
                        </td>
                        <td className="p-2">
                          <select
                            value={row.balanceType}
                            onChange={(e) => {
                              const val = e.target.value as 'Dr' | 'Cr';
                              const updated = [...multiCreateRows];
                              updated[idx].balanceType = val;
                              setMultiCreateRows(updated);
                            }}
                            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs font-bold focus:border-blue-600 outline-none"
                          >
                            <option value="Dr">Dr</option>
                            <option value="Cr">Cr</option>
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.gstNumber}
                            onChange={(e) => {
                              const val = e.target.value.toUpperCase();
                              const updated = [...multiCreateRows];
                              updated[idx].gstNumber = val;
                              setMultiCreateRows(updated);
                            }}
                            placeholder="GSTIN..."
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-mono uppercase focus:border-blue-600 outline-none"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-3 flex justify-between items-center px-2">
                  <button
                    type="button"
                    onClick={() => setMultiCreateRows([...multiCreateRows, { name: '', group: 'Sundry Debtors', openingBalance: 0, balanceType: 'Dr', gstNumber: '' }])}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                  >
                    + Add Row
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveMultiCreate}
                    disabled={saving}
                    className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold text-xs rounded-lg shadow-sm cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Accept All (Ctrl+A)'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : ledgerMode === 'multi_alter' ? (
          <div className="flex-1 flex flex-col p-4 bg-slate-50 overflow-y-auto">
            <div className="max-w-5xl mx-auto w-full bg-white border border-slate-300 rounded-xl shadow-md overflow-hidden flex flex-col">
              <div className="bg-[#0f2942] text-white px-5 py-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">Multi-Alter Ledgers (Tally Prime Style)</h2>
                  <p className="text-[11px] text-sky-200 mt-0.5">Edit multiple ledgers directly in the spreadsheet grid. Press Ctrl+A or click Save All to batch update.</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveMultiAlter}
                    disabled={saving}
                    className="px-4 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs rounded-lg shadow-xs cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Accept / Save (Ctrl+A)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(searchParams);
                      next.delete('action');
                      setSearchParams(next, { replace: true });
                    }}
                    className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    Esc
                  </button>
                </div>
              </div>
              <div className="p-4 overflow-x-auto max-h-[72vh] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] sticky top-0">
                    <tr>
                      <th className="p-2 w-10 text-center">#</th>
                      <th className="p-2">Ledger Name</th>
                      <th className="p-2">Under Group</th>
                      <th className="p-2 text-right">Opening Balance</th>
                      <th className="p-2 w-20">Dr / Cr</th>
                      <th className="p-2">GSTIN / Tax ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {multiAlterRows.map((row, idx) => (
                      <tr key={row.id || idx} className="hover:bg-blue-50/50">
                        <td className="p-2 text-center font-mono text-slate-500">{idx + 1}</td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              const updated = [...multiAlterRows];
                              updated[idx].name = val;
                              setMultiAlterRows(updated);
                            }}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold focus:border-blue-600 outline-none"
                          />
                        </td>
                        <td className="p-2">
                          <select
                            value={row.group}
                            onChange={(e) => {
                              const val = e.target.value;
                              const updated = [...multiAlterRows];
                              updated[idx].group = val;
                              setMultiAlterRows(updated);
                            }}
                            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold focus:border-blue-600 outline-none"
                          >
                            {TALLY_GROUPS.map(g => (
                              <option key={g} value={g}>{g}</option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.openingBalance || 0}
                            onChange={(e) => {
                              const val = Math.abs(Number(e.target.value) || 0);
                              const updated = [...multiAlterRows];
                              updated[idx].openingBalance = val;
                              setMultiAlterRows(updated);
                            }}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-mono font-semibold text-right focus:border-blue-600 outline-none"
                          />
                        </td>
                        <td className="p-2">
                          <select
                            value={row.balanceType || 'Dr'}
                            onChange={(e) => {
                              const val = e.target.value as 'Dr' | 'Cr';
                              const updated = [...multiAlterRows];
                              updated[idx].balanceType = val;
                              setMultiAlterRows(updated);
                            }}
                            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs font-bold focus:border-blue-600 outline-none"
                          >
                            <option value="Dr">Dr</option>
                            <option value="Cr">Cr</option>
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.gstNumber || ''}
                            onChange={(e) => {
                              const val = e.target.value.toUpperCase();
                              const updated = [...multiAlterRows];
                              updated[idx].gstNumber = val;
                              setMultiAlterRows(updated);
                            }}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-mono uppercase focus:border-blue-600 outline-none"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-3 flex justify-end px-2">
                  <button
                    type="button"
                    onClick={handleSaveMultiAlter}
                    disabled={saving}
                    className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold text-xs rounded-lg shadow-sm cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Accept All (Ctrl+A)'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Classic Master Filter Tabs */}
            <div className="pt-3 flex flex-wrap items-center gap-1.5 shrink-0">
              {[
                { id: 'all', label: 'All Ledgers' },
                { id: 'parties', label: 'Parties (Debtors & Creditors)' },
                { id: 'bank', label: 'Bank Accounts' },
                { id: 'tax', label: 'Tax Ledgers (GST / Duties)' },
              ].map((tab) => {
                const isActive = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(searchParams);
                      if (tab.id === 'all') next.delete('filter');
                      else next.set('filter', tab.id);
                      setSearchParams(next, { replace: true });
                      setSelectedIndex(0);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#0f2942] text-amber-300 shadow-xs'
                        : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto pt-3">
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
                        onDoubleClick={() => isDisplayMode ? setDisplayLedger(ledger) : handleEdit(ledger)}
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
                        <td className="py-2.5 px-4 text-right space-x-1 text-xs whitespace-nowrap">
                          <button
                            onClick={(e) => { e.stopPropagation(); setDisplayLedger(ledger); }}
                            className="px-2 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md font-bold cursor-pointer inline-flex items-center gap-1"
                            title="Display Ledger Details (Read-Only)"
                          >
                            <Eye size={11} />
                            <span>View</span>
                          </button>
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
                          <button onClick={(e) => { e.stopPropagation(); handleEdit(ledger); }} className="px-2 py-1 text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md font-bold cursor-pointer" title="Alter">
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
          </>
        )}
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
                      { label: 'Tax / GST Duty', group: 'Duties & Taxes', type: 'Cr' as const },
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
                  {formData.group === 'Duties & Taxes' && (
                    <div className="mt-2.5 pt-2 border-t border-slate-200 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase text-slate-500 mr-1">Tax Head Presets:</span>
                      {['CGST', 'SGST', 'UTGST', 'IGST', 'TDS Payable', 'Output VAT'].map(taxName => (
                        <button
                          key={taxName}
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, name: prev.name?.trim() ? prev.name : taxName }))}
                          className="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold cursor-pointer"
                        >
                          {taxName}
                        </button>
                      ))}
                    </div>
                  )}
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
      {/* Read-Only Display Ledger Modal */}
      {displayLedger && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-xl overflow-hidden shadow-2xl rounded-xl font-sans">
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">Display Ledger (Read-Only)</h2>
                <p className="text-[11px] text-sky-200 mt-0.5">{displayLedger.group}</p>
              </div>
              <button
                type="button"
                onClick={() => setDisplayLedger(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-800 max-h-[78vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-500">Ledger Name</div>
                  <div className="text-sm font-extrabold text-[#0f2942] mt-0.5">{displayLedger.name}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Closing Balance</div>
                  <div className="text-sm font-extrabold font-mono text-blue-800 mt-0.5">
                    {formatBalance(ledgerBalances[displayLedger.id!] || 0)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-500">Under Group</div>
                  <div className="font-bold text-slate-700 mt-0.5">{displayLedger.group}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Opening Balance</div>
                  <div className="font-bold font-mono text-slate-700 mt-0.5">
                    {formatCurrency(Math.abs(displayLedger.openingBalance || 0))} {displayLedger.balanceType || 'Dr'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">GSTIN / Tax ID</span>
                  <div className="font-mono font-semibold mt-0.5">{displayLedger.gstNumber || '—'}</div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">Registration Type</span>
                  <div className="font-semibold mt-0.5">{displayLedger.registrationType || 'Regular'}</div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">PAN / IT No.</span>
                  <div className="font-mono font-semibold mt-0.5">{displayLedger.panNumber || '—'}</div>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">Phone / Email</span>
                  <div className="font-semibold mt-0.5">{displayLedger.phone || displayLedger.email || '—'}</div>
                </div>
                {displayLedger.bankAccountNumber && (
                  <div className="col-span-2 bg-sky-50 border border-sky-200 rounded-lg p-2.5 grid grid-cols-3 gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-500">Bank Name</span>
                      <div className="font-bold mt-0.5">{displayLedger.bankName || '—'}</div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-500">Account No.</span>
                      <div className="font-mono font-bold mt-0.5">{displayLedger.bankAccountNumber}</div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-500">IFSC Code</span>
                      <div className="font-mono font-bold mt-0.5">{displayLedger.bankIfscCode || '—'}</div>
                    </div>
                  </div>
                )}
                {(displayLedger.address || displayLedger.state) && (
                  <div className="col-span-2">
                    <span className="text-[10px] font-bold uppercase text-slate-500">Address &amp; State</span>
                    <div className="font-medium text-slate-700 mt-0.5">
                      {[displayLedger.address, displayLedger.state, displayLedger.pincode].filter(Boolean).join(', ')}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    const targetId = displayLedger.id;
                    setDisplayLedger(null);
                    navigate(`/reports?type=LEDGER&ledgerId=${targetId}`);
                  }}
                  className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-[#0f2942] border border-blue-200 rounded-lg font-bold cursor-pointer"
                >
                  Open Ledger Statement
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = displayLedger;
                    setDisplayLedger(null);
                    handleEdit(target);
                  }}
                  className="px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg font-extrabold cursor-pointer"
                >
                  Alter Ledger
                </button>
              </div>
            </div>
          </div>
        </div>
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
