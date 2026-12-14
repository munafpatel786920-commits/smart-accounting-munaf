import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Ledger, Voucher } from '../types';
import { updateBalances } from '../lib/voucherUtils';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { parseBankStatement, ParsedBankTransaction } from '../services/geminiService';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { TALLY_GROUPS } from '../constants';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  X,
  Upload,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Landmark,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  Check
} from 'lucide-react';

interface BankStatementScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currencySymbol: string;
  ledgers: Ledger[];
  vouchers: Voucher[];
  defaultBankLedgerId?: string;
  onImported?: (info: { count: number; bankLedgerId: string }) => void;
}

interface ReviewRow {
  id: string;
  selected: boolean;
  date: string;
  description: string;
  referenceNo: string;
  amount: number;
  direction: 'DEPOSIT' | 'WITHDRAWAL';
  voucherType: 'Payment' | 'Receipt' | 'Contra';
  matchedLedgerId: string; // '' means auto-create new ledger with newLedgerName/newLedgerGroup
  newLedgerName: string;
  newLedgerGroup: string;
  isDuplicate: boolean;
}

const CREATE_LEDGER_GROUPS = [
  'Indirect Expenses',
  'Indirect Incomes',
  'Sundry Creditors',
  'Sundry Debtors',
  'Cash-in-Hand',
  'Bank Accounts',
  'Duties & Taxes',
  'Loans (Liability)',
  'Direct Expenses',
  'Direct Incomes',
  'Suspense A/c'
];

const normalizeDateStr = (raw: any): string => {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number' && raw > 20000 && raw < 90000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
  }
  const s = String(raw).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    let year = dmyMatch[3];
    if (year.length === 2) year = `20${year}`;
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  // DD MMM YYYY / DD-MMM-YYYY
  const dMonYMatch = s.match(/^(\d{1,2})[\s\-]([A-Za-z]{3,9})[\s\-,]*(\d{2,4})$/);
  if (dMonYMatch) {
    const months: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', sept: '09', oct: '10', nov: '11', dec: '12'
    };
    const mKey = dMonYMatch[2].toLowerCase().slice(0, 4);
    const mNum = months[mKey] || months[mKey.slice(0, 3)];
    if (mNum) {
      const day = dMonYMatch[1].padStart(2, '0');
      let year = dMonYMatch[3];
      if (year.length === 2) year = `20${year}`;
      return `${year}-${mNum}-${day}`;
    }
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }
  return '';
};

const parseAmountValue = (raw: any): number => {
  if (typeof raw === 'number') return isNaN(raw) ? 0 : Math.abs(raw);
  if (raw === null || raw === undefined) return 0;
  const cleaned = String(raw).replace(/[,₹$€£\s]/g, '').replace(/\(([^)]+)\)/, '$1').replace(/Cr|Dr/gi, '').trim();
  const n = parseFloat(cleaned);
  return isNaN(n) ? 0 : Math.abs(n);
};

const matchLedgerSuggestion = (
  suggestedName: string,
  description: string,
  voucherType: 'Payment' | 'Receipt' | 'Contra',
  allLedgers: Ledger[],
  bankLedgerId: string
): { ledgerId: string; fallbackName: string; fallbackGroup: string } => {
  const candidates = allLedgers.filter(l => l.id && l.id !== bankLedgerId);
  const sLower = (suggestedName || '').toLowerCase().trim();
  const dLower = (description || '').toLowerCase().trim();

  if (voucherType === 'Contra') {
    const cashLedger = candidates.find(l => l.group === 'Cash-in-Hand') || candidates.find(l => l.name.toLowerCase().includes('cash'));
    if (cashLedger?.id) {
      return { ledgerId: cashLedger.id, fallbackName: cashLedger.name, fallbackGroup: 'Cash-in-Hand' };
    }
    return { ledgerId: '', fallbackName: suggestedName || 'Cash', fallbackGroup: 'Cash-in-Hand' };
  }

  // Exact or close name match
  if (sLower.length >= 2) {
    const exact = candidates.find(l => l.name.toLowerCase().trim() === sLower || (l.alias && l.alias.toLowerCase().trim() === sLower));
    if (exact?.id) return { ledgerId: exact.id, fallbackName: exact.name, fallbackGroup: exact.group };

    const partial = candidates.find(l => {
      const ln = l.name.toLowerCase().trim();
      return (ln.length >= 3 && sLower.includes(ln)) || (sLower.length >= 3 && ln.includes(sLower));
    });
    if (partial?.id) return { ledgerId: partial.id, fallbackName: partial.name, fallbackGroup: partial.group };
  }

  // Search ledger names directly inside bank narration
  const inNarration = candidates
    .filter(l => l.name.trim().length >= 4 && dLower.includes(l.name.toLowerCase().trim()))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (inNarration?.id) {
    return { ledgerId: inNarration.id, fallbackName: inNarration.name, fallbackGroup: inNarration.group };
  }

  // Common accounting keyword fallbacks
  const keywordPairs: { test: RegExp; ledgerTest: RegExp; defaultName: string; defaultGroup: string }[] = [
    { test: /\b(bank\s*charge|sms\s*charge|amc|folio\s*charge|markup|processing\s*fee)\b/i, ledgerTest: /bank\s*charge/i, defaultName: 'Bank Charges', defaultGroup: 'Indirect Expenses' },
    { test: /\b(int\.?\s*cr|interest\s*cr|interest\s*received|saving\s*interest)\b/i, ledgerTest: /interest/i, defaultName: 'Interest Received', defaultGroup: 'Indirect Incomes' },
    { test: /\b(salary|payroll|stipend|wages)\b/i, ledgerTest: /salary|wages/i, defaultName: 'Salary', defaultGroup: 'Indirect Expenses' },
    { test: /\b(rent|lease)\b/i, ledgerTest: /rent/i, defaultName: 'Rent', defaultGroup: 'Indirect Expenses' },
    { test: /\b(electricity|power|bescom|mahavitaran|tata\s*power|utility)\b/i, ledgerTest: /electric|power/i, defaultName: 'Electricity Expenses', defaultGroup: 'Indirect Expenses' },
    { test: /\b(gst|cgst|sgst|igst|tds|income\s*tax|challan)\b/i, ledgerTest: /gst|tds|tax/i, defaultName: 'Tax Paid', defaultGroup: 'Duties & Taxes' },
    { test: /\b(emi|loan\s*repay|installment)\b/i, ledgerTest: /loan|emi/i, defaultName: 'Loan EMI', defaultGroup: 'Loans (Liability)' },
  ];

  for (const kp of keywordPairs) {
    if (kp.test.test(dLower) || kp.test.test(sLower)) {
      const matched = candidates.find(l => kp.ledgerTest.test(l.name));
      if (matched?.id) {
        return { ledgerId: matched.id, fallbackName: matched.name, fallbackGroup: matched.group };
      }
      return {
        ledgerId: '',
        fallbackName: suggestedName || kp.defaultName,
        fallbackGroup: kp.defaultGroup
      };
    }
  }

  return {
    ledgerId: '',
    fallbackName: suggestedName || (voucherType === 'Receipt' ? 'Customer Receipt' : 'Miscellaneous Expenses'),
    fallbackGroup: voucherType === 'Receipt' ? 'Sundry Debtors' : 'Indirect Expenses'
  };
};

export default function BankStatementScannerModal({
  isOpen,
  onClose,
  companyId,
  currencySymbol,
  ledgers,
  vouchers,
  defaultBankLedgerId,
  onImported
}: BankStatementScannerModalProps) {
  const bankLedgers = useMemo(
    () => ledgers.filter(l => ['Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group)),
    [ledgers]
  );

  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [creatingBank, setCreatingBank] = useState(false);
  const [newBankName, setNewBankName] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [detectedBankMeta, setDetectedBankMeta] = useState<{ bankName?: string; accountHint?: string }>({});
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      const preferred =
        (defaultBankLedgerId && bankLedgers.some(b => b.id === defaultBankLedgerId) ? defaultBankLedgerId : '') ||
        bankLedgers[0]?.id ||
        '';
      setSelectedBankId(preferred);
      setScanError(null);
    }
  }, [isOpen, defaultBankLedgerId, bankLedgers]);

  const existingBankEntriesSignatureSet = useMemo(() => {
    const set = new Set<string>();
    if (!selectedBankId) return set;

    vouchers.forEach(v => {
      if (v.status === 'Cancelled' || v.status === 'Optional' || v.status === 'Memorandum') return;
      const amt = Number(v.totalAmount) || Number(v.amount) || 0;
      if (amt <= 0 || !v.date) return;

      let impactDir: 'DEPOSIT' | 'WITHDRAWAL' | null = null;
      if (v.mode === 'Double Entry') {
        const item = v.items?.find(i => i.ledgerId === selectedBankId);
        if (item) impactDir = item.type === 'Dr' ? 'DEPOSIT' : 'WITHDRAWAL';
      } else if (v.mode === 'Normal') {
        if (v.ledgerId === selectedBankId) {
          impactDir = v.type === 'Receipt' || v.type === 'Contra' ? 'DEPOSIT' : 'WITHDRAWAL';
        } else if (v.items?.some(i => i.ledgerId === selectedBankId)) {
          impactDir = v.type === 'Receipt' ? 'DEPOSIT' : 'WITHDRAWAL';
        } else if (v.debitLedgerId === selectedBankId) {
          impactDir = 'DEPOSIT';
        } else if (v.creditLedgerId === selectedBankId) {
          impactDir = 'WITHDRAWAL';
        }
      }
      if (impactDir) {
        set.add(`${v.date}|${impactDir}|${amt.toFixed(2)}`);
      }
    });
    return set;
  }, [vouchers, selectedBankId]);

  const buildReviewRows = (parsedRows: ParsedBankTransaction[], targetBankId: string): ReviewRow[] => {
    return parsedRows.map((tx, idx) => {
      const isDeposit = tx.deposit > 0 && tx.withdrawal === 0;
      const direction: 'DEPOSIT' | 'WITHDRAWAL' = isDeposit ? 'DEPOSIT' : 'WITHDRAWAL';
      const amount = isDeposit ? tx.deposit : tx.withdrawal;
      const vType: 'Payment' | 'Receipt' | 'Contra' =
        tx.suggestedVoucherType === 'Contra'
          ? 'Contra'
          : isDeposit
            ? 'Receipt'
            : 'Payment';

      const match = matchLedgerSuggestion(
        tx.suggestedCounterparty,
        tx.description,
        vType,
        ledgers,
        targetBankId
      );

      const sig = `${tx.date}|${direction}|${amount.toFixed(2)}`;
      const isDuplicate = existingBankEntriesSignatureSet.has(sig);

      const validGroup = CREATE_LEDGER_GROUPS.includes(tx.suggestedGroup)
        ? tx.suggestedGroup
        : match.fallbackGroup;

      return {
        id: `tx_${Date.now()}_${idx}`,
        selected: !isDuplicate,
        date: tx.date,
        description: tx.description,
        referenceNo: tx.referenceNo,
        amount,
        direction,
        voucherType: vType,
        matchedLedgerId: match.ledgerId,
        newLedgerName: match.fallbackName,
        newLedgerGroup: TALLY_GROUPS.includes(validGroup as any) ? validGroup : match.fallbackGroup,
        isDuplicate
      };
    });
  };

  const tryDirectSpreadsheetParse = (sheetRows: any[][], targetBankId: string): ParsedBankTransaction[] | null => {
    if (!sheetRows || sheetRows.length < 2) return null;

    // Locate header row within first 15 rows
    let headerIdx = -1;
    let colMap = { date: -1, desc: -1, ref: -1, debit: -1, credit: -1, amount: -1, drcr: -1 };

    for (let r = 0; r < Math.min(15, sheetRows.length); r++) {
      const row = sheetRows[r] || [];
      const cells = row.map(c => String(c || '').toLowerCase().trim());
      const dateCol = cells.findIndex(c => /^(txn\s*date|tran\s*date|transaction\s*date|value\s*date|date)$/.test(c) || c.includes('date'));
      const descCol = cells.findIndex(c => /(narration|particular|description|remark|details)/.test(c));
      const debitCol = cells.findIndex(c => /(withdrawal|debit|dr\s*amt|paid\s*out)/.test(c) && !/balance/.test(c));
      const creditCol = cells.findIndex(c => /(deposit|credit|cr\s*amt|paid\s*in)/.test(c) && !/balance/.test(c));
      const amtCol = cells.findIndex(c => /^amount/.test(c));
      const drcrCol = cells.findIndex(c => /^(dr\/cr|cr\/dr|type)$/.test(c));
      const refCol = cells.findIndex(c => /(chq|cheque|ref|utr|instrument)/.test(c));

      if (dateCol !== -1 && (descCol !== -1 || debitCol !== -1 || creditCol !== -1) && ((debitCol !== -1 && creditCol !== -1) || (amtCol !== -1 && drcrCol !== -1))) {
        headerIdx = r;
        colMap = { date: dateCol, desc: descCol, ref: refCol, debit: debitCol, credit: creditCol, amount: amtCol, drcr: drcrCol };
        break;
      }
    }

    if (headerIdx === -1) return null;

    const extracted: ParsedBankTransaction[] = [];
    for (let r = headerIdx + 1; r < sheetRows.length; r++) {
      const row = sheetRows[r] || [];
      const dateStr = normalizeDateStr(row[colMap.date]);
      if (!dateStr) continue;

      const desc = colMap.desc !== -1 ? String(row[colMap.desc] || '').trim() : '';
      const ref = colMap.ref !== -1 ? String(row[colMap.ref] || '').trim() : '';
      if (/opening\s*balance|closing\s*balance|total/i.test(desc)) continue;

      let withdrawal = 0;
      let deposit = 0;
      if (colMap.debit !== -1 && colMap.credit !== -1) {
        withdrawal = parseAmountValue(row[colMap.debit]);
        deposit = parseAmountValue(row[colMap.credit]);
      } else if (colMap.amount !== -1 && colMap.drcr !== -1) {
        const amt = parseAmountValue(row[colMap.amount]);
        const flag = String(row[colMap.drcr] || '').toUpperCase();
        if (flag.includes('CR')) deposit = amt;
        else withdrawal = amt;
      }

      if (withdrawal <= 0 && deposit <= 0) continue;

      const isContra = /\b(atm|cash\s*withdrawal|cash\s*deposit|self)\b/i.test(desc);
      const suggestedVoucherType: 'Payment' | 'Receipt' | 'Contra' = isContra
        ? 'Contra'
        : deposit > 0
          ? 'Receipt'
          : 'Payment';

      const match = matchLedgerSuggestion('', desc, suggestedVoucherType, ledgers, targetBankId);

      extracted.push({
        date: dateStr,
        description: desc || (deposit > 0 ? 'Bank Deposit' : 'Bank Withdrawal'),
        referenceNo: ref,
        withdrawal: Number(withdrawal.toFixed(2)),
        deposit: Number(deposit.toFixed(2)),
        suggestedVoucherType,
        suggestedCounterparty: match.fallbackName,
        suggestedGroup: match.fallbackGroup
      });
    }

    return extracted.length > 0 ? extracted : null;
  };

  const handleFileProcess = async (file: File) => {
    if (!selectedBankId) {
      toast.error('Please select a target Bank Account ledger first.');
      return;
    }

    setScanError(null);
    setUploadedFileName(file.name);
    setRows([]);
    setDetectedBankMeta({});
    setIsScanning(true);

    try {
      const lowerName = file.name.toLowerCase();
      const isSpreadsheet =
        lowerName.endsWith('.xlsx') ||
        lowerName.endsWith('.xls') ||
        lowerName.endsWith('.csv') ||
        file.type.includes('spreadsheet') ||
        file.type === 'text/csv';

      const targetBankName = bankLedgers.find(b => b.id === selectedBankId)?.name || '';
      const compactLedgers = ledgers.map(l => ({ name: l.name, group: l.group }));

      if (isSpreadsheet) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const sheetRows = XLSX.utils.sheet_to_json<any[]>(firstSheet, { header: 1, defval: '' });

        const directParsed = tryDirectSpreadsheetParse(sheetRows, selectedBankId);
        if (directParsed && directParsed.length > 0) {
          setRows(buildReviewRows(directParsed, selectedBankId));
          toast.success(`Extracted ${directParsed.length} transactions from ${file.name}`);
          return;
        }

        // Fallback to Gemini text parsing if spreadsheet header structure is non-standard
        const csvText = XLSX.utils.sheet_to_csv(firstSheet);
        if (!csvText.trim()) {
          throw new Error('Uploaded spreadsheet appears to be empty.');
        }
        const aiResult = await parseBankStatement({
          textContent: csvText,
          fileName: file.name,
          bankName: targetBankName,
          ledgers: compactLedgers
        });
        if (!aiResult.transactions.length) {
          throw new Error('No bank transactions were found in this file.');
        }
        setDetectedBankMeta({ bankName: aiResult.bankName, accountHint: aiResult.accountNumberHint });
        setRows(buildReviewRows(aiResult.transactions, selectedBankId));
        toast.success(`Scanned ${aiResult.transactions.length} transactions from ${file.name}`);
        return;
      }

      // PDF or Image scan via Gemini Vision/Document
      const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
      const isImage = /\.(jpg|jpeg|png|webp|gif)$/i.test(lowerName) || file.type.startsWith('image/');
      if (!isPdf && !isImage) {
        throw new Error('Please upload a PDF, JPG/PNG photo, Excel (.xlsx/.xls), or CSV statement.');
      }

      if (file.size > 18 * 1024 * 1024) {
        throw new Error('File is too large (max 18 MB). Please upload a smaller PDF or photo.');
      }

      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file'));
        reader.readAsDataURL(file);
      });

      const resolvedMime = file.type || (isPdf ? 'application/pdf' : lowerName.endsWith('.png') ? 'image/png' : lowerName.endsWith('.webp') ? 'image/webp' : 'image/jpeg');

      const aiResult = await parseBankStatement({
        fileBase64: base64Data,
        mimeType: resolvedMime,
        fileName: file.name,
        bankName: targetBankName,
        ledgers: compactLedgers
      });

      if (!aiResult.transactions.length) {
        throw new Error('Could not find any Debit/Credit transaction rows in this statement.');
      }

      setDetectedBankMeta({ bankName: aiResult.bankName, accountHint: aiResult.accountNumberHint });
      setRows(buildReviewRows(aiResult.transactions, selectedBankId));
      toast.success(`Scanned ${aiResult.transactions.length} transactions automatically`);
    } catch (err: any) {
      console.error('Statement scan error:', err);
      const msg = err?.message || 'Failed to read bank statement.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setIsScanning(false);
    }
  };

  const handleQuickCreateBank = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBankName.trim();
    if (!trimmed) return;
    setSavingBank(true);
    try {
      const currentUser = isDemoMode() || isElectronEnvironment() ? authService.getUser() : auth.currentUser;
      const payload = {
        name: trimmed,
        group: 'Bank Accounts',
        openingBalance: 0,
        balanceType: 'Dr',
        currentBalance: 0,
        companyId,
        createdBy: currentUser?.uid || 'system',
        createdAt: new Date().toISOString()
      };
      const created = isDemoMode() || isElectronEnvironment()
        ? await dataService.addDocument('ledgers', payload)
        : await addDoc(collection(db, 'ledgers'), payload);
      if (created?.id) {
        setSelectedBankId(created.id);
      }
      setNewBankName('');
      setCreatingBank(false);
      toast.success(`Bank ledger "${trimmed}" created`);
    } catch (err: any) {
      toast.error('Failed to create bank ledger: ' + (err?.message || 'Unknown error'));
    } finally {
      setSavingBank(false);
    }
  };

  const updateRow = (id: string, patch: Partial<ReviewRow>) => {
    setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    setRows(prev => prev.filter(r => r.id !== id));
  };

  const selectedRows = useMemo(() => rows.filter(r => r.selected && r.amount > 0 && r.date), [rows]);

  const totals = useMemo(() => {
    let deposits = 0;
    let withdrawals = 0;
    selectedRows.forEach(r => {
      if (r.direction === 'DEPOSIT') deposits += r.amount;
      else withdrawals += r.amount;
    });
    return { deposits, withdrawals, count: selectedRows.length };
  }, [selectedRows]);

  const handlePostTransactions = async () => {
    if (!selectedBankId) {
      toast.error('Please select a target Bank Account.');
      return;
    }
    if (selectedRows.length === 0) {
      toast.error('Please select at least one transaction to post.');
      return;
    }

    setIsImporting(true);
    try {
      const currentUser = isDemoMode() || isElectronEnvironment() ? authService.getUser() : auth.currentUser;
      const uid = currentUser?.uid || 'system';
      const nowIso = new Date().toISOString();

      // Track sequential numbers per voucher type
      const getStartNumber = (vType: string) => {
        const nums = vouchers
          .filter(v => v.type === vType && /^\d+$/.test(String(v.voucherNumber || '')))
          .map(v => Number(v.voucherNumber));
        return nums.length > 0 ? Math.max(...nums) + 1 : 1;
      };
      const counters: Record<'Payment' | 'Receipt' | 'Contra', number> = {
        Payment: getStartNumber('Payment'),
        Receipt: getStartNumber('Receipt'),
        Contra: getStartNumber('Contra')
      };

      // Cache existing + newly auto-created ledgers so duplicate new ledger names share one ledger ID
      const createdLedgerCache = new Map<string, string>();
      ledgers.forEach(l => {
        if (l.id) createdLedgerCache.set(l.name.trim().toLowerCase(), l.id);
      });

      const resolveOppositeLedgerId = async (row: ReviewRow): Promise<string> => {
        if (row.matchedLedgerId) return row.matchedLedgerId;
        const cleanName = (row.newLedgerName || '').trim() || (row.direction === 'DEPOSIT' ? 'Customer Receipt' : 'Miscellaneous Expenses');
        const cacheKey = cleanName.toLowerCase();
        if (createdLedgerCache.has(cacheKey)) {
          return createdLedgerCache.get(cacheKey)!;
        }
        const targetGroup = row.newLedgerGroup || (row.voucherType === 'Contra' ? 'Cash-in-Hand' : row.direction === 'DEPOSIT' ? 'Sundry Debtors' : 'Indirect Expenses');
        const ledgerPayload = {
          name: cleanName,
          group: targetGroup,
          openingBalance: 0,
          balanceType: (targetGroup === 'Sundry Creditors' || targetGroup === 'Indirect Incomes' || targetGroup === 'Direct Incomes' || targetGroup === 'Loans (Liability)' ? 'Cr' : 'Dr') as 'Dr' | 'Cr',
          currentBalance: 0,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        };
        const created = isDemoMode() || isElectronEnvironment()
          ? await dataService.addDocument('ledgers', ledgerPayload)
          : await addDoc(collection(db, 'ledgers'), ledgerPayload);
        if (!created?.id) throw new Error(`Could not create ledger ${cleanName}`);
        createdLedgerCache.set(cacheKey, created.id);
        return created.id;
      };

      const brsKey = `smartacc_brs_${companyId}`;
      let brsMap: Record<string, string> = {};
      try {
        const stored = localStorage.getItem(brsKey);
        if (stored) brsMap = JSON.parse(stored);
      } catch {
        brsMap = {};
      }

      let postedCount = 0;
      for (const row of selectedRows) {
        const counterpartyId = await resolveOppositeLedgerId(row);
        const vNum = String(counters[row.voucherType]++);
        const amount = Number(row.amount.toFixed(2));
        const narrationParts = [row.description];
        if (row.referenceNo) narrationParts.push(`Ref: ${row.referenceNo}`);
        const narration = narrationParts.filter(Boolean).join(' | ') || `Bank statement auto-entry (${row.voucherType})`;

        let primaryLedgerId = selectedBankId;
        let itemLedgerId = counterpartyId;
        let itemSide: 'Dr' | 'Cr' = 'Dr';
        let debitLedgerId = counterpartyId;
        let creditLedgerId = selectedBankId;

        if (row.voucherType === 'Receipt') {
          primaryLedgerId = selectedBankId;
          itemLedgerId = counterpartyId;
          itemSide = 'Cr';
          debitLedgerId = selectedBankId;
          creditLedgerId = counterpartyId;
        } else if (row.voucherType === 'Payment') {
          primaryLedgerId = selectedBankId;
          itemLedgerId = counterpartyId;
          itemSide = 'Dr';
          debitLedgerId = counterpartyId;
          creditLedgerId = selectedBankId;
        } else {
          // Contra: CalculateLedgerBalances & updateBalances always credit item & debit ledgerId
          if (row.direction === 'DEPOSIT') {
            primaryLedgerId = selectedBankId;
            itemLedgerId = counterpartyId;
            itemSide = 'Cr';
            debitLedgerId = selectedBankId;
            creditLedgerId = counterpartyId;
          } else {
            primaryLedgerId = counterpartyId;
            itemLedgerId = selectedBankId;
            itemSide = 'Cr';
            debitLedgerId = counterpartyId;
            creditLedgerId = selectedBankId;
          }
        }

        const voucherPayload: Omit<Voucher, 'id'> = {
          type: row.voucherType,
          mode: 'Normal',
          date: row.date,
          voucherNumber: vNum,
          ledgerId: primaryLedgerId,
          debitLedgerId,
          creditLedgerId,
          amount,
          gstRate: 0,
          withTax: false,
          cgst: 0,
          sgst: 0,
          igst: 0,
          totalAmount: amount,
          narration,
          status: 'Regular',
          items: [
            {
              ledgerId: itemLedgerId,
              amount,
              type: itemSide
            }
          ],
          companyId,
          createdBy: uid,
          createdAt: nowIso
        };

        const savedRef = isDemoMode() || isElectronEnvironment()
          ? await dataService.addDocument('vouchers', voucherPayload)
          : await addDoc(collection(db, 'vouchers'), voucherPayload);

        if (!(isDemoMode() || isElectronEnvironment()) && savedRef?.id) {
          await updateBalances(db, { ...voucherPayload, id: savedRef.id }, 1);
        }

        if (savedRef?.id) {
          brsMap[savedRef.id] = row.date;
        }
        postedCount++;
      }

      localStorage.setItem(brsKey, JSON.stringify(brsMap));
      toast.success(`${postedCount} bank transactions posted & reconciled automatically!`);
      onImported?.({ count: postedCount, bankLedgerId: selectedBankId });
      setRows([]);
      onClose();
    } catch (err: any) {
      console.error('Error posting bank statement entries:', err);
      toast.error('Failed to save entries: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsImporting(false);
    }
  };

  if (!isOpen) return null;

  const formatMoney = (val: number) => formatCurrencyUtil(val, currencySymbol);

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white w-full max-w-6xl max-h-[92vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="bg-[#0f2942] px-5 py-4 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-400 text-[#0f2942]">
              <Sparkles size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                Scan Bank Statement & Auto-Entry
              </h2>
              <p className="text-xs text-sky-200">
                Upload PDF, Photo, Excel, or CSV bank statement — entries post straight into your Bank Ledger & BRS.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 hover:text-white transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50/70">
          {/* Step 1: Select Bank Ledger */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Landmark size={18} className="text-[#0f2942]" />
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#0f2942]">
                    Target Bank Account Ledger
                  </label>
                  <p className="text-[11px] text-slate-500">All scanned Deposits & Withdrawals will be recorded in this bank ledger.</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedBankId}
                  onChange={(e) => setSelectedBankId(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-bold text-[#0f2942] bg-white focus:border-[#0f2942] outline-none min-w-[240px]"
                >
                  <option value="">-- Choose Bank Account --</option>
                  {bankLedgers.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.group})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setCreatingBank(prev => !prev)}
                  className="px-3 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-[#0f2942] rounded-lg border border-slate-300 flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={14} /> New Bank
                </button>
              </div>
            </div>

            {creatingBank && (
              <form onSubmit={handleQuickCreateBank} className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newBankName}
                  onChange={(e) => setNewBankName(e.target.value)}
                  placeholder="Enter Bank Account Name (e.g., HDFC Bank Current A/c)"
                  className="flex-1 min-w-[220px] px-3 py-1.5 border border-slate-300 rounded-lg text-sm outline-none focus:border-[#0f2942]"
                  required
                />
                <button
                  type="submit"
                  disabled={savingBank}
                  className="px-4 py-1.5 bg-[#0f2942] text-amber-300 font-bold text-xs rounded-lg hover:bg-[#163d66] disabled:opacity-50 cursor-pointer"
                >
                  {savingBank ? 'Saving...' : 'Create Bank Ledger'}
                </button>
              </form>
            )}
          </div>

          {/* Step 2: Upload / Drag-Drop Statement */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleFileProcess(file);
            }}
            onClick={() => !isScanning && fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-6 text-center transition-all cursor-pointer ${
              isDragging
                ? 'border-[#0f2942] bg-blue-50'
                : 'border-slate-300 bg-white hover:border-[#0f2942] hover:bg-slate-50/80'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileProcess(file);
                e.target.value = '';
              }}
            />

            {isScanning ? (
              <div className="py-4 flex flex-col items-center gap-3">
                <Loader2 size={32} className="text-[#0f2942] animate-spin" />
                <div>
                  <p className="text-sm font-bold text-[#0f2942]">
                    Scanning & Extracting Bank Statement ({uploadedFileName})...
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Reading dates, particulars, deposits, withdrawals & matching ledgers. Please wait...
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5">
                <div className="p-3 rounded-full bg-blue-50 text-[#0f2942]">
                  <Upload size={24} />
                </div>
                <div>
                  <p className="text-sm font-bold text-[#0f2942]">
                    Click to upload or drag & drop Bank Statement
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Supports Scanned PDF, Bank Passbook Photo (JPG/PNG/WEBP), Excel (.xlsx/.xls), and CSV
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-3 text-[11px] font-semibold text-slate-600 mt-1">
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md"><FileText size={12} /> PDF</span>
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md"><ImageIcon size={12} /> Photo Scan</span>
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md"><FileSpreadsheet size={12} /> Excel / CSV</span>
                </div>
              </div>
            )}
          </div>

          {scanError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-medium flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0" />
              <span>{scanError}</span>
            </div>
          )}

          {/* Step 3: Review & Edit Extracted Transactions */}
          {rows.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="bg-slate-100 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0f2942] flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-600" />
                    <span>
                      Extracted {rows.length} Transactions {uploadedFileName ? `from ${uploadedFileName}` : ''}
                    </span>
                  </h3>
                  {(detectedBankMeta.bankName || detectedBankMeta.accountHint) && (
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Detected Statement: {[detectedBankMeta.bankName, detectedBankMeta.accountHint].filter(Boolean).join(' • ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 text-xs font-mono">
                  <button
                    type="button"
                    onClick={() => setRows(prev => prev.map(r => ({ ...r, selected: true })))}
                    className="text-blue-700 hover:underline font-bold cursor-pointer"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setRows(prev => prev.map(r => ({ ...r, selected: false })))}
                    className="text-slate-600 hover:underline font-bold cursor-pointer"
                  >
                    Unselect All
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[42vh]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2.5 w-8 text-center">Post</th>
                      <th className="px-3 py-2.5 w-32">Date</th>
                      <th className="px-3 py-2.5 w-28">Type</th>
                      <th className="px-3 py-2.5 min-w-[220px]">Statement Particulars / Ref</th>
                      <th className="px-3 py-2.5 min-w-[230px]">Opposite Ledger (Party / Head)</th>
                      <th className="px-3 py-2.5 text-right w-32">Amount ({currencySymbol})</th>
                      <th className="px-2 py-2.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {rows.map(row => (
                      <tr key={row.id} className={row.selected ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/70 opacity-65'}>
                        <td className="px-3 py-2 text-center align-top pt-3">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) => updateRow(row.id, { selected: e.target.checked })}
                            className="w-4 h-4 accent-[#0f2942] cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2 align-top">
                          <input
                            type="date"
                            value={row.date}
                            onChange={(e) => updateRow(row.id, { date: e.target.value })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono bg-white"
                          />
                          {row.isDuplicate && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded mt-1">
                              <AlertTriangle size={10} /> Already in books
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 align-top">
                          <select
                            value={row.voucherType}
                            onChange={(e) => updateRow(row.id, { voucherType: e.target.value as any })}
                            className={`w-full px-2 py-1 border border-slate-300 rounded text-xs font-bold bg-white ${
                              row.voucherType === 'Receipt'
                                ? 'text-emerald-700'
                                : row.voucherType === 'Contra'
                                  ? 'text-indigo-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            <option value="Payment">Payment (Dr/Out)</option>
                            <option value="Receipt">Receipt (Cr/In)</option>
                            <option value="Contra">Contra (Cash/Self)</option>
                          </select>
                          <span className="block text-[10px] font-semibold text-slate-500 mt-1">
                            {row.direction === 'DEPOSIT' ? '+ Bank Deposit' : '- Bank Withdrawal'}
                          </span>
                        </td>
                        <td className="px-3 py-2 align-top space-y-1">
                          <input
                            type="text"
                            value={row.description}
                            onChange={(e) => updateRow(row.id, { description: e.target.value })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs bg-white font-medium text-slate-800"
                            placeholder="Narration"
                          />
                          <input
                            type="text"
                            value={row.referenceNo}
                            onChange={(e) => updateRow(row.id, { referenceNo: e.target.value })}
                            className="w-full px-2 py-0.5 border border-slate-200 rounded text-[11px] font-mono bg-slate-50 text-slate-600"
                            placeholder="Ref / UTR / Chq No. (optional)"
                          />
                        </td>
                        <td className="px-3 py-2 align-top space-y-1">
                          <select
                            value={row.matchedLedgerId}
                            onChange={(e) => updateRow(row.id, { matchedLedgerId: e.target.value })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-semibold bg-white text-[#0f2942]"
                          >
                            <option value="">
                              + Auto-create: {row.newLedgerName || 'New Ledger'}
                            </option>
                            {ledgers
                              .filter(l => l.id && l.id !== selectedBankId)
                              .map(l => (
                                <option key={l.id} value={l.id}>
                                  {l.name} ({l.group})
                                </option>
                              ))}
                          </select>

                          {!row.matchedLedgerId && (
                            <div className="flex gap-1">
                              <input
                                type="text"
                                value={row.newLedgerName}
                                onChange={(e) => updateRow(row.id, { newLedgerName: e.target.value })}
                                placeholder="New ledger name"
                                className="flex-1 min-w-0 px-2 py-0.5 border border-amber-300 bg-amber-50/70 rounded text-[11px] font-medium"
                              />
                              <select
                                value={row.newLedgerGroup}
                                onChange={(e) => updateRow(row.id, { newLedgerGroup: e.target.value })}
                                className="w-28 px-1 py-0.5 border border-amber-300 bg-amber-50/70 rounded text-[10px]"
                              >
                                {CREATE_LEDGER_GROUPS.map(g => (
                                  <option key={g} value={g}>{g}</option>
                                ))}
                              </select>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 align-top text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.amount}
                            onChange={(e) => updateRow(row.id, { amount: Math.max(0, Number(e.target.value) || 0) })}
                            className={`w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono font-bold text-right ${
                              row.direction === 'DEPOSIT' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          />
                        </td>
                        <td className="px-2 py-2 align-top text-center pt-2.5">
                          <button
                            type="button"
                            onClick={() => removeRow(row.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Remove row"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
            <span className="font-bold text-[#0f2942]">
              Selected: {totals.count} {totals.count === 1 ? 'entry' : 'entries'}
            </span>
            <span className="font-bold text-emerald-700">
              Deposits: +{formatMoney(totals.deposits)}
            </span>
            <span className="font-bold text-rose-700">
              Withdrawals: -{formatMoney(totals.withdrawals)}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handlePostTransactions}
              disabled={isImporting || isScanning || selectedRows.length === 0 || !selectedBankId}
              className="px-5 py-2 text-xs font-bold bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isImporting ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              <span>
                {isImporting
                  ? 'Posting to Bank Account...'
                  : `Post ${totals.count} Entries to Bank Account`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
