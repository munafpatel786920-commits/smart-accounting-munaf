import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { addDoc, collection, deleteDoc, doc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Budget, BudgetAllocation, Company, CostCategory, CostCenter, CostCenterAllocation, Ledger, Product, Scenario, Voucher } from '../types';
import {
  buildRateLedgerName,
  calculateFinancialSummary,
  calculateGodownStock,
  cleanupOrphanedStockItemsAndGroups,
  findRateMatchedLedger,
  getAffectedProductIdsFromVoucher,
  syncLocalProductStocks,
  updateBalances
} from '../lib/voucherUtils';
import { formatBalance as formatBalanceUtil, formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { COUNTRIES, TALLY_GROUPS, getCountryCurrency, getCountryDefaultState, getCountryStates, getCountryTaxInfo } from '../constants';
import { useCompany } from '../contexts/CompanyContext';
import { authService, dataService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { askAccountingAssistant, AssistantActionPlan, AssistantFileAttachment, prepareFileForAiUpload } from '../services/geminiService';
import * as XLSX from 'xlsx';
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import {
  Sparkles,
  X,
  Send,
  Mic,
  Square,
  Loader2,
  Check,
  Trash2,
  ArrowRight,
  ExternalLink,
  AlertTriangle,
  Receipt,
  BookOpen,
  Package,
  Bot,
  Plus,
  Paperclip,
  FileText,
  Image as ImageIcon,
  Building2,
  Target,
  GitBranch
} from 'lucide-react';

interface PendingAttachment extends AssistantFileAttachment {
  sizeLabel: string;
  kind: 'image' | 'pdf' | 'sheet';
}

interface BatchItemResult {
  label: string;
  actionType: string;
  status: 'DONE' | 'SKIPPED' | 'ERROR';
  note: string;
}

interface AssistantDestination {
  route: string;
  label: string;
  state?: Record<string, any>;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachmentName?: string;
  attachmentKind?: 'image' | 'pdf' | 'sheet';
  plan?: AssistantActionPlan;
  actionStatus?: 'PENDING' | 'EXECUTING' | 'DONE' | 'CANCELLED' | 'ERROR';
  actionNote?: string;
  batchResults?: BatchItemResult[];
  resultDestination?: AssistantDestination;
}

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

const getLocalToday = () => {
  const tzoffset = new Date().getTimezoneOffset() * 60000;
  return new Date(Date.now() - tzoffset).toISOString().split('T')[0];
};

const QUICK_PROMPTS = [
  'What is my Cash & Bank balance?',
  'Create a Sales voucher of Rs 10,000 for Ramesh Traders',
  'Record a Cash Payment of Rs 1,200 for Electricity bill',
  'Open Profit & Loss report'
];

export default function AiAssistantWidget() {
  const navigate = useNavigate();
  const location = useLocation();
  const { activeCompany, companies, setActiveCompany, refreshCompanies } = useCompany();
  const [isOpen, setIsOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [isPreparingFile, setIsPreparingFile] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [autoExecuteFileActions, setAutoExecuteFileActions] = useState(true);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);
  const [stockGroups, setStockGroups] = useState<any[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [costCategories, setCostCategories] = useState<CostCategory[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const currencySymbol = activeCompany?.currencySymbol || getCountryCurrency(activeCompany?.country).symbol;
  const defaultTaxRate =
    activeCompany?.defaultTaxRate !== undefined
      ? activeCompany.defaultTaxRate
      : getCountryTaxInfo(activeCompany?.country).defaultTaxRate;

  // Toggle shortcut Alt+A and close on Escape when open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setIsOpen(prev => !prev);
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        setIsOpen(false);
      }
    };
    const onOpenAssistant = () => setIsOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('open-ai-assistant', onOpenAssistant);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('open-ai-assistant', onOpenAssistant);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 120);
    } else if (isRecording) {
      stopRecording(false);
    }
  }, [isOpen]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // Subscribe to company data only while assistant drawer is open
  useEffect(() => {
    if (!isOpen) return;
    if (!activeCompany?.id) {
      setLedgers([]);
      setProducts([]);
      setVouchers([]);
      setGodowns([]);
      setStockGroups([]);
      setCostCenters([]);
      setCostCategories([]);
      setBudgets([]);
      setScenarios([]);
      return;
    }

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubL = dataService.onSnapshotCollection<Ledger>('ledgers', conditions, setLedgers);
    const unsubP = dataService.onSnapshotCollection<Product>('products', conditions, setProducts);
    const unsubV = dataService.onSnapshotCollection<Voucher>('vouchers', conditions, (rows) => {
      setVouchers(rows.sort((a, b) => (b.date || '').localeCompare(a.date || '')));
    });
    const unsubG = dataService.onSnapshotCollection<any>('godowns', conditions, setGodowns);
    const unsubSG = dataService.onSnapshotCollection<any>('stockGroups', conditions, setStockGroups);
    const unsubCC = dataService.onSnapshotCollection<CostCenter>('costCenters', conditions, setCostCenters);
    const unsubCCat = dataService.onSnapshotCollection<CostCategory>('costCategories', conditions, setCostCategories);
    const unsubB = dataService.onSnapshotCollection<Budget>('budgets', conditions, setBudgets);
    const unsubS = dataService.onSnapshotCollection<Scenario>('scenarios', conditions, setScenarios);

    return () => {
      unsubL();
      unsubP();
      unsubV();
      unsubG();
      unsubSG();
      unsubCC();
      unsubCCat();
      unsubB();
      unsubS();
    };
  }, [isOpen, activeCompany?.id]);

  const financialSummary = useMemo(
    () => calculateFinancialSummary(ledgers, vouchers, products, godowns),
    [ledgers, vouchers, products, godowns]
  );

  const buildContextPayload = () => {
    const ledgerNameById = new Map<string, string>();
    ledgers.forEach(l => {
      if (l.id) ledgerNameById.set(l.id, l.name);
    });

    const cashBalance = ledgers
      .filter(l => l.group === 'Cash-in-Hand')
      .reduce((s, l) => s + (financialSummary.ledgerBalances[l.id!] || 0), 0);
    const bankBalance = ledgers
      .filter(l => ['Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group))
      .reduce((s, l) => s + (financialSummary.ledgerBalances[l.id!] || 0), 0);

    return {
      todayDate: getLocalToday(),
      companyName: activeCompany?.name || 'No Company Selected',
      companyState: activeCompany?.state || '',
      financialYear: activeCompany?.financialYear || '',
      existingCompanies: companies.map(c => c.name),
      existingBudgets: budgets.map(b => b.name),
      existingScenarios: scenarios.map(s => s.name),
      currencySymbol,
      defaultTaxRate,
      totals: {
        salesTotal: Number(financialSummary.salesTotal.toFixed(2)),
        purchaseTotal: Number(financialSummary.purchaseTotal.toFixed(2)),
        grossProfit: Number(financialSummary.grossProfit.toFixed(2)),
        netProfit: Number(financialSummary.netProfit.toFixed(2)),
        closingStockValue: Number(financialSummary.closingStockValue.toFixed(2)),
        cashBalance: Number(cashBalance.toFixed(2)),
        bankBalance: Number(bankBalance.toFixed(2))
      },
      ledgers: ledgers.map(l => {
        const bal = l.id ? (financialSummary.ledgerBalances[l.id] ?? 0) : 0;
        return {
          name: l.name,
          group: l.group,
          balance: Number(bal.toFixed(2)),
          balanceLabel: formatBalanceUtil(bal, currencySymbol)
        };
      }),
      products: products.map(p => {
        const batchMap = new Map<string, { batchNumber: string; manufacturingDate?: string; expiryDate?: string; qty: number }>();
        (p.openingBatches || []).forEach(b => {
          const bn = (b.batchNumber || '').trim();
          if (!bn) return;
          batchMap.set(bn.toLowerCase(), {
            batchNumber: bn,
            manufacturingDate: b.manufacturingDate || '',
            expiryDate: b.expiryDate || '',
            qty: Number(b.quantity) || 0
          });
        });
        vouchers.forEach(v => {
          if (v.status === 'Optional' || v.status === 'Cancelled' || v.status === 'Memorandum') return;
          const vt = (v.type || '').trim();
          if (v.skipStockUpdate === true && ['Sales', 'Purchase'].includes(vt)) return;
          (v.items || []).forEach(it => {
            if (it.productId !== p.id || !it.batchNumber) return;
            const bn = it.batchNumber.trim();
            const key = bn.toLowerCase();
            const cur = batchMap.get(key) || {
              batchNumber: bn,
              manufacturingDate: it.manufacturingDate || '',
              expiryDate: it.expiryDate || '',
              qty: 0
            };
            const q = Number(it.actualQuantity ?? it.quantity) || 0;
            if (['Purchase', 'Credit Note', 'Receipt Note', 'Rejection In'].includes(vt)) cur.qty += q;
            else if (['Sales', 'Debit Note', 'Delivery Note', 'Rejection Out'].includes(vt)) cur.qty -= q;
            if (!cur.manufacturingDate && it.manufacturingDate) cur.manufacturingDate = it.manufacturingDate;
            if (!cur.expiryDate && it.expiryDate) cur.expiryDate = it.expiryDate;
            batchMap.set(key, cur);
          });
        });
        return {
          name: p.name,
          stockQty: Number(((p.id ? financialSummary.productStocks[p.id] : p.stockQuantity) ?? 0).toFixed(2)),
          unit: p.unit || 'Pcs',
          purchasePrice: Number(p.purchasePrice) || 0,
          salesPrice: Number(p.salesPrice) || 0,
          gstRate: Number(p.gstRate) || 0,
          ...(batchMap.size > 0 ? { batches: Array.from(batchMap.values()) } : {})
        };
      }),
      godowns: godowns.map(g => ({
        name: g.name,
        alias: g.alias || '',
        parentGodown: g.parentGodown || 'Primary',
        address: g.address || ''
      })),
      costCenters: costCenters.map(cc => ({
        name: cc.name,
        categoryName: costCategories.find(c => c.id === cc.categoryId)?.name || ''
      })),
      recentVouchers: vouchers.slice(0, 50).map(v => ({
        id: v.id || '',
        voucherNumber: String(v.voucherNumber || ''),
        type: v.type,
        date: v.date,
        partyName: ledgerNameById.get(v.ledgerId) || v.ledgerName || 'Cash/Misc',
        totalAmount: Number(v.totalAmount) || Number(v.amount) || 0
      }))
    };
  };

  const autoRevealTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (autoRevealTimerRef.current !== null) {
        window.clearTimeout(autoRevealTimerRef.current);
      }
    };
  }, []);

  const openDestinationInApp = (dest: AssistantDestination, delayMs: number = 0) => {
    const go = () => {
      navigate(dest.route, dest.state ? { state: dest.state } : undefined);
      setIsOpen(false);
    };
    if (autoRevealTimerRef.current !== null) {
      window.clearTimeout(autoRevealTimerRef.current);
      autoRevealTimerRef.current = null;
    }
    if (delayMs > 0) {
      autoRevealTimerRef.current = window.setTimeout(() => {
        autoRevealTimerRef.current = null;
        go();
      }, delayMs);
    } else {
      go();
    }
  };

  const resolveSingleDestination = (
    actionType: string,
    draftHolder: Partial<AssistantActionPlan> & { deletedVoucherType?: string }
  ): AssistantDestination | undefined => {
    if (actionType === 'CREATE_COMPANY') {
      return { route: '/dashboard', label: 'Company Dashboard' };
    }
    if (actionType === 'CREATE_VOUCHER') {
      const vType = draftHolder.voucherDraft?.voucherType;
      return {
        route: '/vouchers',
        label: vType ? `${vType} Register` : 'Vouchers',
        state: {
          ...(vType ? { defaultType: vType } : {}),
          viewMode: 'list'
        }
      };
    }
    if (actionType === 'DELETE_VOUCHER') {
      const vType = draftHolder.deletedVoucherType;
      return {
        route: '/vouchers',
        label: vType ? `${vType} Register` : 'Vouchers',
        state: {
          ...(vType ? { defaultType: vType } : {}),
          viewMode: 'list'
        }
      };
    }
    if (actionType === 'CREATE_LEDGER') {
      return { route: '/ledgers', label: 'Ledgers' };
    }
    if (actionType === 'CREATE_PRODUCT') {
      return { route: '/inventory', label: 'Inventory' };
    }
    if (actionType === 'CREATE_GODOWN') {
      return { route: '/godowns', label: 'Godowns' };
    }
    if (actionType === 'CREATE_COST_CENTER') {
      return { route: '/cost-centers', label: 'Cost Centers' };
    }
    if (actionType === 'CREATE_BUDGET') {
      return { route: '/budgets', label: 'Budgets' };
    }
    if (actionType === 'CREATE_SCENARIO') {
      return { route: '/budgets?tab=scenarios', label: 'Scenarios' };
    }
    return undefined;
  };

  const resolveBatchDestination = (items: any[]): AssistantDestination | undefined => {
    const priorityOrder = [
      'CREATE_VOUCHER',
      'CREATE_PRODUCT',
      'CREATE_LEDGER',
      'CREATE_GODOWN',
      'CREATE_COST_CENTER',
      'CREATE_SCENARIO',
      'CREATE_BUDGET',
      'CREATE_COMPANY'
    ];
    for (const type of priorityOrder) {
      const matches = items.filter((item) => item?.actionType === type);
      if (matches.length > 0) {
        return resolveSingleDestination(type, matches[matches.length - 1]);
      }
    }
    return undefined;
  };

  const navigateWithTarget = (target: NonNullable<AssistantActionPlan['navigationTarget']>) => {
    if (target.route === '/vouchers' && (target.voucherType || target.viewMode)) {
      openDestinationInApp({
        route: '/vouchers',
        label: target.label || 'Vouchers',
        state: {
          ...(target.voucherType ? { defaultType: target.voucherType } : {}),
          ...(target.viewMode ? { viewMode: target.viewMode } : {})
        }
      });
    } else {
      openDestinationInApp({
        route: target.route || '/dashboard',
        label: target.label || 'Page'
      });
    }
  };

  const openScannerType = (scannerType: NonNullable<AssistantActionPlan['scannerType']>) => {
    if (scannerType === 'BILL_SCANNER') {
      openDestinationInApp({
        route: '/vouchers',
        label: 'Bill Scanner',
        state: { defaultType: 'Purchase', viewMode: 'entry', openBillScanner: true }
      });
    } else if (scannerType === 'BANK_SCANNER') {
      openDestinationInApp({ route: '/reports?type=BRS', label: 'BRS Scanner' });
    } else if (scannerType === 'INVENTORY_SCANNER') {
      openDestinationInApp({ route: '/inventory', label: 'Inventory' });
    } else if (scannerType === 'PARTY_SCANNER') {
      openDestinationInApp({ route: '/ledgers?action=scan', label: 'Party Scanner' });
    }
  };

  const formatBytesLabel = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const handleFileSelected = async (file: File | null | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(lower);
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    const isExcel = /\.(xlsx|xls)$/i.test(lower);
    const isTextSheet = file.type === 'text/csv' || file.type === 'text/plain' || /\.(csv|txt)$/i.test(lower);

    if (!isImage && !isPdf && !isExcel && !isTextSheet) {
      toast.error('Please attach an Image (JPG/PNG/WEBP), PDF, Excel (.xlsx/.xls), CSV, or TXT file.');
      return;
    }

    setIsPreparingFile(true);
    try {
      const sizeLabel = formatBytesLabel(file.size);
      if (isExcel) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sheetBlocks = workbook.SheetNames.map((sheetName) => {
          const sheet = workbook.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
          return `--- Sheet: ${sheetName} ---\n${csv}`;
        });
        const combined = sheetBlocks.join('\n\n').trim();
        if (!combined) {
          toast.error('Attached Excel sheet appears empty.');
          return;
        }
        setPendingAttachment({
          fileName: file.name,
          mimeType: 'text/csv',
          textContent: combined.slice(0, 120000),
          sizeLabel,
          kind: 'sheet',
        });
        toast.success(`Attached "${file.name}"`);
      } else if (isTextSheet) {
        const txt = (await file.text()).trim();
        if (!txt) {
          toast.error('Attached file appears empty.');
          return;
        }
        setPendingAttachment({
          fileName: file.name,
          mimeType: file.type || 'text/plain',
          textContent: txt.slice(0, 120000),
          sizeLabel,
          kind: 'sheet',
        });
        toast.success(`Attached "${file.name}"`);
      } else if (isPdf) {
        if (file.size > 3.5 * 1024 * 1024) {
          toast.error('PDF size is above 3.5 MB. Please upload a smaller PDF.');
          return;
        }
        const prepared = await prepareFileForAiUpload(file, 'application/pdf');
        setPendingAttachment({
          fileName: file.name,
          mimeType: prepared.mimeType || 'application/pdf',
          fileBase64: prepared.base64,
          sizeLabel,
          kind: 'pdf',
        });
        toast.success(`Attached "${file.name}"`);
      } else if (isImage) {
        const prepared = await prepareFileForAiUpload(file, 'image/jpeg');
        if (prepared.base64.length > 4.2 * 1024 * 1024) {
          toast.error('Image is too large even after compression. Please choose a smaller photo.');
          return;
        }
        setPendingAttachment({
          fileName: file.name,
          mimeType: prepared.mimeType,
          fileBase64: prepared.base64,
          sizeLabel,
          kind: 'image',
        });
        toast.success(`Attached "${file.name}"`);
      }
      setTimeout(() => inputRef.current?.focus(), 60);
    } catch (err: any) {
      console.error('File attach error:', err);
      toast.error(err?.message || 'Could not read attached file.');
    } finally {
      setIsPreparingFile(false);
    }
  };

  const sendInstruction = async (opts: {
    text?: string;
    audioBase64?: string;
    audioMimeType?: string;
    attachment?: PendingAttachment | null;
  }) => {

    const activeAtt = opts.attachment ?? null;
    const userMsgId = `u_${Date.now()}`;
    const displayUserText =
      opts.text?.trim() ||
      (activeAtt ? `Analyze attached file: ${activeAtt.fileName}` : 'Voice instruction...');

    setMessages(prev => [
      ...prev,
      {
        id: userMsgId,
        role: 'user',
        text: displayUserText,
        attachmentName: activeAtt?.fileName,
        attachmentKind: activeAtt?.kind,
      }
    ]);
    setInputText('');
    if (activeAtt) {
      setPendingAttachment(null);
    }
    setIsLoading(true);

    try {
      const history = messages.slice(-6).map(m => ({ role: m.role, text: m.text }));
      const plan = await askAccountingAssistant({
        message: opts.text,
        audioBase64: opts.audioBase64,
        audioMimeType: opts.audioMimeType,
        attachment: activeAtt
          ? {
              fileName: activeAtt.fileName,
              mimeType: activeAtt.mimeType,
              ...(activeAtt.fileBase64 ? { fileBase64: activeAtt.fileBase64 } : {}),
              ...(activeAtt.textContent ? { textContent: activeAtt.textContent } : {}),
            }
          : undefined,
        history,
        context: buildContextPayload()
      });

      if (plan.transcript) {
        setMessages(prev =>
          prev.map(m => (m.id === userMsgId ? { ...m, text: plan.transcript! } : m))
        );
      }

      if (plan.actionType === 'CREATE_GODOWN' && !plan.godownDraft) {
        plan.godownDraft = {
          godownName: '',
          alias: '',
          parentGodown: 'Primary',
          address: ''
        };
      }
      if (plan.actionType === 'CREATE_COMPANY' && !plan.companyDraft) {
        plan.companyDraft = {
          companyName: '',
          country: 'India',
          state: 'Gujarat',
          financialYear: '2025-26',
          defaultTaxRate: 18,
          enableGst: true,
          enableGodowns: true,
          enableBatches: true,
          enableCostCenters: true,
          switchToCompany: true
        };
      }

      if (plan.actionType === 'CREATE_BUDGET' && !plan.budgetDraft) {
        const fyYr = parseInt(String(activeCompany?.financialYear || '').split('-')[0], 10) || new Date().getFullYear();
        plan.budgetDraft = {
          budgetName: '',
          periodFrom: `${fyYr}-04-01`,
          periodTo: `${fyYr + 1}-03-31`,
          notes: '',
          groupAllocations: [{ targetName: 'Indirect Expenses', type: 'On Nett Transactions', amount: 0 }],
          ledgerAllocations: [],
          costCenterAllocations: []
        };
      }

      if (plan.actionType === 'CREATE_SCENARIO' && !plan.scenarioDraft) {
        plan.scenarioDraft = {
          scenarioName: '',
          includeActuals: true,
          includeVoucherTypes: ['Optional', 'Memorandum', 'Reversing Journal'],
          excludeVoucherTypes: [],
          notes: ''
        };
      }

      const isSafeWriteAction =
        plan.actionType === 'CREATE_COMPANY' ||
        plan.actionType === 'CREATE_BUDGET' ||
        plan.actionType === 'CREATE_SCENARIO' ||
        plan.actionType === 'CREATE_VOUCHER' ||
        plan.actionType === 'CREATE_LEDGER' ||
        plan.actionType === 'CREATE_PRODUCT' ||
        plan.actionType === 'CREATE_GODOWN' ||
        plan.actionType === 'CREATE_COST_CENTER' ||
        plan.actionType === 'BATCH_ACTIONS';

      const missingCompanyNameForAuto =
        plan.actionType === 'CREATE_COMPANY' && !(plan.companyDraft?.companyName || '').trim();

      const budgetDraftAllocs = [
        ...(plan.budgetDraft?.groupAllocations || []),
        ...(plan.budgetDraft?.ledgerAllocations || []),
        ...(plan.budgetDraft?.costCenterAllocations || [])
      ];
      const missingBudgetDetailsForAuto =
        plan.actionType === 'CREATE_BUDGET' &&
        (!(plan.budgetDraft?.budgetName || '').trim() || !budgetDraftAllocs.some(a => Number(a?.amount) > 0));

      const missingScenarioNameForAuto =
        plan.actionType === 'CREATE_SCENARIO' && !(plan.scenarioDraft?.scenarioName || '').trim();

      const rawPdAny = plan.productDraft as any;
      const resolvedProductName = String(
        rawPdAny?.productName ||
          rawPdAny?.name ||
          rawPdAny?.itemName ||
          rawPdAny?.stockItemName ||
          rawPdAny?.item ||
          rawPdAny?.title ||
          ''
      ).trim();
      if (plan.actionType === 'CREATE_PRODUCT') {
        plan.productDraft = {
          ...(plan.productDraft || {
            productName: '',
            stockGroup: 'Primary',
            unit: 'Pcs',
            openingStock: 0,
            purchasePrice: 0,
            salesPrice: 0,
            gstRate: defaultTaxRate
          }),
          productName: resolvedProductName
        };
      }
      const missingProductNameForAuto =
        plan.actionType === 'CREATE_PRODUCT' && !resolvedProductName;

      const shouldAutoExecute =
        isSafeWriteAction &&
        !missingCompanyNameForAuto &&
        !missingBudgetDetailsForAuto &&
        !missingScenarioNameForAuto &&
        !missingProductNameForAuto &&
        (activeCompany?.id || plan.actionType === 'CREATE_COMPANY' || (plan.actionType === 'BATCH_ACTIONS' && Array.isArray(plan.batchActions) && plan.batchActions.some(b => b.actionType === 'CREATE_COMPANY'))) &&
        (activeAtt ? autoExecuteFileActions && plan.autoExecute !== false : Boolean(plan.autoExecute));

      const needsConfirm = isSafeWriteAction || plan.actionType === 'DELETE_VOUCHER';

      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: plan.reply,
        plan,
        actionStatus: shouldAutoExecute ? 'EXECUTING' : needsConfirm ? 'PENDING' : 'DONE'
      };
      setMessages(prev => [...prev, assistantMsg]);

      // Immediate non-destructive actions (Navigation / Scanners)
      if (plan.actionType === 'NAVIGATE' && plan.navigationTarget) {
        navigateWithTarget(plan.navigationTarget);
      } else if (plan.actionType === 'OPEN_SCANNER' && plan.scannerType) {
        openScannerType(plan.scannerType);
      } else if (shouldAutoExecute) {
        setIsLoading(false);
        await executePlan(assistantMsg.id, plan, true);
      }
    } catch (err: any) {
      console.warn('Assistant error:', err?.message || err);
      const errMsg = err?.message || 'Could not process instruction.';
      setMessages(prev => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: `Error: ${errMsg}`
        }
      ]);
      toast.error(errMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if ((!text && !pendingAttachment) || isLoading || isRecording || isPreparingFile) return;
    sendInstruction({ text: text || undefined, attachment: pendingAttachment });
  };

  const startRecording = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        toast.error('Voice microphone is not supported in this browser.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeCandidate ? new MediaRecorder(stream, { mimeType: mimeCandidate }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch (err: any) {
      console.error('Microphone error:', err);
      toast.error('Microphone access denied or unavailable.');
    }
  };

  const stopRecording = (shouldSend: boolean = true) => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) {
      setIsRecording(false);
      return;
    }

    recorder.onstop = async () => {
      mediaStreamRef.current?.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;

      if (!shouldSend || audioChunksRef.current.length === 0) return;

      const mimeType = recorder.mimeType || 'audio/webm';
      const blob = new Blob(audioChunksRef.current, { type: mimeType });
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to encode audio'));
        reader.readAsDataURL(blob);
      });

      await sendInstruction({
        audioBase64: base64Data,
        audioMimeType: mimeType.split(';')[0]
      });
    };

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    setIsRecording(false);
  };

  const updateMessageStatus = (msgId: string, patch: Partial<ChatMessage>) => {
    setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, ...patch } : m)));
  };

  const executePlan = async (msgId: string, plan: AssistantActionPlan, isAuto: boolean = false) => {
    const includesCompanyCreation =
      plan.actionType === 'CREATE_COMPANY' ||
      (plan.actionType === 'BATCH_ACTIONS' &&
        Array.isArray(plan.batchActions) &&
        plan.batchActions.some(b => b.actionType === 'CREATE_COMPANY'));
    if (!activeCompany?.id && !includesCompanyCreation) {
      toast.error('Please select or create a company first.');
      return;
    }
    updateMessageStatus(msgId, { actionStatus: 'EXECUTING' });

    let companyId = activeCompany?.id || '';
    const useLocalStore = isDemoMode() || isElectronEnvironment();
    const currentUser = useLocalStore ? authService.getUser() : auth.currentUser;
    const uid = currentUser?.uid || 'local-user';
    const nowIso = new Date().toISOString();

    const workCompanies: Company[] = [...companies];
    let workLedgers: Ledger[] = [...ledgers];
    let workProducts: Product[] = [...products];
    let workVouchers: Voucher[] = [...vouchers];
    let workGodowns: any[] = [...godowns];
    let workStockGroups: any[] = [...stockGroups];
    let workCostCenters: CostCenter[] = [...costCenters];
    let workCostCategories: CostCategory[] = [...costCategories];
    let workBudgets: Budget[] = [...budgets];
    let workScenarios: Scenario[] = [...scenarios];

    const getNextVoucherNumber = (vType: string) => {
      const nums = workVouchers
        .filter(v => v.type === vType && /^\d+$/.test(String(v.voucherNumber || '')))
        .map(v => Number(v.voucherNumber));
      return String(nums.length > 0 ? Math.max(...nums) + 1 : 1);
    };

    const resolveOrCreateLedger = async (
      name: string,
      fallbackGroup: string,
      extra?: Partial<Ledger>
    ): Promise<string> => {
      const cleanName = (name || '').trim() || 'Cash';
      const lower = cleanName.toLowerCase();

      const matched =
        workLedgers.find(l => l.id && l.name.trim().toLowerCase() === lower) ||
        workLedgers.find(l => l.id && cleanName.length >= 4 && l.name.trim().toLowerCase().includes(lower)) ||
        (lower === 'cash' ? workLedgers.find(l => l.id && l.group === 'Cash-in-Hand') : undefined);

      if (matched?.id) return matched.id;

      const isCrDefault =
        fallbackGroup === 'Sundry Creditors' ||
        fallbackGroup.includes('Income') ||
        fallbackGroup === 'Sales Accounts' ||
        fallbackGroup.includes('Liability');

      const payload: any = cleanUndefined({
        name: cleanName,
        group: fallbackGroup,
        openingBalance: 0,
        balanceType: isCrDefault ? 'Cr' : 'Dr',
        currentBalance: 0,
        companyId,
        createdBy: uid,
        createdAt: nowIso,
        ...(extra || {})
      });
      const created = useLocalStore
        ? await dataService.addDocument('ledgers', payload)
        : await addDoc(collection(db, 'ledgers'), payload);
      workLedgers.push({ ...payload, id: created.id } as Ledger);
      return created.id;
    };

    const ccCatCache = new Map<string, string>();
    const ccCache = new Map<string, { id: string; categoryId: string; name: string }>();

    const resolveOrCreateCostCategory = async (categoryName?: string): Promise<string> => {
      const cleanCat = (categoryName || '').trim();
      if (!cleanCat || cleanCat.toLowerCase() === 'primary') return '';
      const key = cleanCat.toLowerCase();
      if (ccCatCache.has(key)) return ccCatCache.get(key)!;
      const existing = workCostCategories.find(c => c.id && (c.name || '').trim().toLowerCase() === key);
      if (existing?.id) {
        ccCatCache.set(key, existing.id);
        return existing.id;
      }
      const catPayload = {
        name: cleanCat,
        companyId,
        createdBy: uid,
        createdAt: nowIso
      };
      const createdCat = useLocalStore
        ? await dataService.addDocument('costCategories', catPayload)
        : await addDoc(collection(db, 'costCategories'), catPayload);
      workCostCategories.push({ ...catPayload, id: createdCat.id } as CostCategory);
      ccCatCache.set(key, createdCat.id);
      return createdCat.id;
    };

    const resolveOrCreateCostCenter = async (
      name: string,
      categoryName?: string
    ): Promise<{ id: string; categoryId: string; name: string }> => {
      const cleanName = (name || '').trim();
      const key = cleanName.toLowerCase();
      if (ccCache.has(key)) return ccCache.get(key)!;

      const exact = workCostCenters.find(cc => cc.id && (cc.name || '').trim().toLowerCase() === key);
      if (exact?.id) {
        const info = { id: exact.id, categoryId: exact.categoryId || '', name: exact.name };
        ccCache.set(key, info);
        return info;
      }
      if (cleanName.length >= 3) {
        const partial = workCostCenters.find(cc => {
          const cn = (cc.name || '').trim().toLowerCase();
          return cc.id && ((cn && key.includes(cn)) || cn.includes(key));
        });
        if (partial?.id) {
          const info = { id: partial.id, categoryId: partial.categoryId || '', name: partial.name };
          ccCache.set(key, info);
          return info;
        }
      }

      const categoryId = await resolveOrCreateCostCategory(categoryName);
      const ccPayload = {
        name: cleanName,
        categoryId,
        companyId,
        createdBy: uid,
        createdAt: nowIso
      };
      const createdCc = useLocalStore
        ? await dataService.addDocument('costCenters', ccPayload)
        : await addDoc(collection(db, 'costCenters'), ccPayload);
      workCostCenters.push({ ...ccPayload, id: createdCc.id } as CostCenter);
      const info = { id: createdCc.id, categoryId, name: cleanName };
      ccCache.set(key, info);
      return info;
    };

    const resolveAllocationsList = async (
      rawAllocs?: { costCenterName: string; categoryName?: string; amount: number }[],
      fallbackTotal?: number
    ): Promise<CostCenterAllocation[]> => {
      if (!Array.isArray(rawAllocs) || rawAllocs.length === 0) return [];
      const validRows = rawAllocs.filter(a => (a?.costCenterName || '').trim().length > 0);
      if (validRows.length === 0) return [];
      const out: CostCenterAllocation[] = [];
      for (let i = 0; i < validRows.length; i++) {
        const row = validRows[i];
        const amt =
          Number(row.amount) > 0
            ? Number(row.amount)
            : validRows.length === 1 && fallbackTotal && fallbackTotal > 0
              ? fallbackTotal
              : 0;
        if (amt <= 0) continue;
        const ccInfo = await resolveOrCreateCostCenter(row.costCenterName, row.categoryName);
        out.push({
          costCenterId: ccInfo.id,
          ...(ccInfo.categoryId ? { categoryId: ccInfo.categoryId } : {}),
          amount: Number(amt.toFixed(2))
        });
      }
      return out;
    };

    const executeSingleWrite = async (
      sub: Pick<AssistantActionPlan, 'actionType' | 'companyDraft' | 'budgetDraft' | 'scenarioDraft' | 'voucherDraft' | 'ledgerDraft' | 'productDraft' | 'godownDraft' | 'costCenterDraft'>,
      opts: { skipIfDuplicate?: boolean; deferLocalStockSync?: boolean } = {}
    ): Promise<{ note: string; skipped?: boolean }> => {
      const { skipIfDuplicate = false, deferLocalStockSync = false } = opts;

      if (sub.actionType === 'CREATE_COMPANY') {
        const d = sub.companyDraft || { companyName: '' };
        const cleanName = (d.companyName || '').trim();
        if (!cleanName) {
          throw new Error('Please enter a Company name in the card above before confirming.');
        }
        const existing = workCompanies.find(c => (c.name || '').trim().toLowerCase() === cleanName.toLowerCase());
        if (existing?.id) {
          if (skipIfDuplicate) {
            companyId = existing.id;
            if (d.switchToCompany !== false) setActiveCompany(existing);
            return { note: `Company "${existing.name}" already exists (using existing).`, skipped: true };
          }
          throw new Error(`A company named "${existing.name}" already exists.`);
        }

        const country = (d.country || '').trim() || 'India';
        const curr = getCountryCurrency(country);
        const taxInfo = getCountryTaxInfo(country);
        const gstNumber = (d.gstNumber || '').trim().toUpperCase();
        const state = (d.state || '').trim() || getCountryDefaultState(country);
        const fyYear = (d.financialYear || '').trim() || '2025-26';
        const taxRate = d.defaultTaxRate !== undefined ? Number(d.defaultTaxRate) : taxInfo.defaultTaxRate;

        const companyPayload: Omit<Company, 'id'> = cleanUndefined({
          name: cleanName,
          address: (d.address || '').trim(),
          phone: (d.phone || '').trim(),
          email: (d.email || '').trim(),
          gstNumber,
          taxType: taxInfo.taxType,
          taxName: taxInfo.taxName,
          taxLabel: taxInfo.taxLabel,
          defaultTaxRate: taxRate,
          country,
          state,
          currencySymbol: curr.symbol,
          currencyCode: curr.code,
          financialYear: fyYear,
          logoUrl: '',
          useSeparateQtyColumns: false,
          enableGst: d.enableGst !== false,
          enableDiscount: true,
          enableGodowns: d.enableGodowns !== false,
          enableBatches: d.enableBatches !== false,
          enableCostCenters: d.enableCostCenters !== false,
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
          },
          createdBy: uid,
          createdAt: nowIso
        });

        const res = await dataService.addDocument('companies', companyPayload);
        const newCompanyId = res.id;

        const baseLedgers: { id: string; name: string; group: string }[] = [
          { id: `default_cash_${newCompanyId}`, name: 'Cash', group: 'Cash-in-Hand' },
          { id: `default_pl_${newCompanyId}`, name: 'Profit & Loss A/c', group: 'Reserves & Surplus' },
          { id: `default_purchase_${newCompanyId}`, name: 'Purchase A/c', group: 'Purchase Accounts' },
          { id: `default_sales_${newCompanyId}`, name: 'Sales A/c', group: 'Sales Accounts' },
          { id: `default_cgst_${newCompanyId}`, name: 'CGST', group: 'Duties & Taxes' },
          { id: `default_sgst_${newCompanyId}`, name: 'SGST', group: 'Duties & Taxes' },
          { id: `default_igst_${newCompanyId}`, name: 'IGST', group: 'Duties & Taxes' }
        ];
        if (taxInfo.taxType === 'VAT') {
          baseLedgers.push(
            { id: `default_vat_${newCompanyId}`, name: 'VAT / Tax Payable', group: 'Duties & Taxes' },
            { id: `default_vat_input_${newCompanyId}`, name: 'VAT Input A/c', group: 'Duties & Taxes' }
          );
        } else if (taxInfo.taxType === 'Sales Tax') {
          baseLedgers.push({ id: `default_salestax_${newCompanyId}`, name: 'Sales Tax Payable', group: 'Duties & Taxes' });
        }

        await dataService.batchWrite(
          baseLedgers.map(l => ({
            type: 'set',
            collection: 'ledgers',
            id: l.id,
            data: {
              name: l.name,
              group: l.group,
              openingBalance: 0,
              currentBalance: 0,
              companyId: newCompanyId,
              createdBy: uid,
              createdAt: nowIso
            }
          }))
        );

        const newComp: Company = { id: newCompanyId, ...companyPayload };
        workCompanies.push(newComp);
        companyId = newCompanyId;
        workLedgers = baseLedgers.map(l => ({
          id: l.id,
          name: l.name,
          group: l.group,
          openingBalance: 0,
          currentBalance: 0,
          companyId: newCompanyId,
          createdBy: uid,
          createdAt: nowIso
        })) as Ledger[];
        workProducts = [];
        workVouchers = [];
        workGodowns = [];
        workStockGroups = [];
        workCostCenters = [];
        workCostCategories = [];
        workBudgets = [];
        workScenarios = [];
        ccCatCache.clear();
        ccCache.clear();

        if (d.switchToCompany !== false) {
          setActiveCompany(newComp);
        }
        refreshCompanies();
        return { note: `Company "${cleanName}" created${d.switchToCompany !== false ? ' & activated' : ''}.` };
      }

      if (sub.actionType === 'CREATE_BUDGET') {
        const d = sub.budgetDraft || {
          budgetName: '',
          periodFrom: '',
          periodTo: '',
          notes: '',
          groupAllocations: [],
          ledgerAllocations: [],
          costCenterAllocations: []
        };
        const cleanName = (d.budgetName || '').trim();
        if (!cleanName) {
          throw new Error('Please enter a Budget name in the card above before confirming.');
        }

        const existingBudget = workBudgets.find(b => (b.name || '').trim().toLowerCase() === cleanName.toLowerCase());
        if (existingBudget) {
          if (skipIfDuplicate) {
            return { note: `Budget "${existingBudget.name}" already exists (skipped).`, skipped: true };
          }
          throw new Error(`Budget "${existingBudget.name}" already exists.`);
        }

        const activeCompObj = workCompanies.find(c => c.id === companyId) || activeCompany;
        const todayStr = getLocalToday();
        const yrNum = Number(todayStr.slice(0, 4)) || new Date().getFullYear();
        const moNum = Number(todayStr.slice(5, 7)) || (new Date().getMonth() + 1);
        const defaultStartYr = parseInt(String(activeCompObj?.financialYear || '').split('-')[0], 10) || (moNum >= 4 ? yrNum : yrNum - 1);

        const periodFrom = d.periodFrom && /^\d{4}-\d{2}-\d{2}$/.test(d.periodFrom)
          ? d.periodFrom
          : `${defaultStartYr}-04-01`;
        const periodTo = d.periodTo && /^\d{4}-\d{2}-\d{2}$/.test(d.periodTo)
          ? d.periodTo
          : `${defaultStartYr + 1}-03-31`;

        const cleanGroupAllocs: BudgetAllocation[] = (d.groupAllocations || [])
          .filter(a => String(a?.targetName || '').trim().length > 0)
          .map(a => {
            const raw = String(a.targetName).trim();
            const matchedGroup = TALLY_GROUPS.find(g => g.toLowerCase() === raw.toLowerCase());
            return {
              targetName: matchedGroup || raw,
              type: a.type === 'Closing Balance' ? 'Closing Balance' : 'On Nett Transactions',
              amount: Math.max(0, Number(a.amount) || 0)
            };
          });

        const cleanLedgerAllocs: BudgetAllocation[] = (d.ledgerAllocations || [])
          .filter(a => String(a?.targetName || '').trim().length > 0)
          .map(a => {
            const raw = String(a.targetName).trim();
            const matched = workLedgers.find(l => (l.name || '').trim().toLowerCase() === raw.toLowerCase());
            return cleanUndefined({
              targetId: matched?.id,
              targetName: matched?.name || raw,
              type: a.type === 'Closing Balance' ? 'Closing Balance' : 'On Nett Transactions',
              amount: Math.max(0, Number(a.amount) || 0)
            }) as BudgetAllocation;
          });

        const cleanCcAllocs: BudgetAllocation[] = (d.costCenterAllocations || [])
          .filter(a => String(a?.targetName || '').trim().length > 0)
          .map(a => {
            const raw = String(a.targetName).trim();
            const matched = workCostCenters.find(cc => (cc.name || '').trim().toLowerCase() === raw.toLowerCase());
            return cleanUndefined({
              targetId: matched?.id,
              targetName: matched?.name || raw,
              type: a.type === 'Closing Balance' ? 'Closing Balance' : 'On Nett Transactions',
              amount: Math.max(0, Number(a.amount) || 0)
            }) as BudgetAllocation;
          });

        const totalAllocCount = cleanGroupAllocs.length + cleanLedgerAllocs.length + cleanCcAllocs.length;
        if (totalAllocCount === 0) {
          throw new Error('Please add at least one Group, Ledger, or Cost Centre allocation.');
        }

        const totalBudgeted = [...cleanGroupAllocs, ...cleanLedgerAllocs, ...cleanCcAllocs].reduce(
          (sum, a) => sum + (Number(a.amount) || 0),
          0
        );

        const budgetPayload: Omit<Budget, 'id'> = cleanUndefined({
          name: cleanName,
          periodFrom,
          periodTo,
          groupAllocations: cleanGroupAllocs,
          ledgerAllocations: cleanLedgerAllocs,
          costCenterAllocations: cleanCcAllocs,
          notes: (d.notes || '').trim(),
          companyId,
          createdBy: uid,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        const createdB = await dataService.addDocument('budgets', budgetPayload);
        workBudgets.push({ ...budgetPayload, id: createdB.id } as Budget);
        return {
          note: `Budget "${cleanName}" (${totalAllocCount} ${totalAllocCount === 1 ? 'allocation' : 'allocations'}, ${formatCurrencyUtil(totalBudgeted, currencySymbol)}) created.`
        };
      }

      if (sub.actionType === 'CREATE_SCENARIO') {
        const d = sub.scenarioDraft || {
          scenarioName: '',
          includeActuals: true,
          includeVoucherTypes: ['Optional', 'Memorandum', 'Reversing Journal'],
          excludeVoucherTypes: [],
          notes: ''
        };
        const cleanName = (d.scenarioName || '').trim();
        if (!cleanName) {
          throw new Error('Please enter a Scenario name in the card above before confirming.');
        }

        const existingScenario = workScenarios.find(s => (s.name || '').trim().toLowerCase() === cleanName.toLowerCase());
        if (existingScenario) {
          if (skipIfDuplicate) {
            return { note: `Scenario "${existingScenario.name}" already exists (skipped).`, skipped: true };
          }
          throw new Error(`Scenario "${existingScenario.name}" already exists.`);
        }

        const includeVoucherTypes = Array.isArray(d.includeVoucherTypes)
          ? d.includeVoucherTypes.filter(Boolean)
          : ['Optional', 'Memorandum', 'Reversing Journal'];
        const excludeVoucherTypes = Array.isArray(d.excludeVoucherTypes)
          ? d.excludeVoucherTypes.filter(Boolean)
          : [];

        const scenarioPayload: Omit<Scenario, 'id'> = cleanUndefined({
          name: cleanName,
          includeActuals: d.includeActuals !== false,
          includeVoucherTypes,
          excludeVoucherTypes,
          notes: (d.notes || '').trim(),
          companyId,
          createdBy: uid,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        const createdS = await dataService.addDocument('scenarios', scenarioPayload);
        workScenarios.push({ ...scenarioPayload, id: createdS.id } as Scenario);
        return {
          note: `Scenario "${cleanName}" (${d.includeActuals !== false ? 'Actuals + ' : ''}${includeVoucherTypes.length} provisional types) created.`
        };
      }

      if (sub.actionType === 'CREATE_LEDGER' && sub.ledgerDraft) {
        const d = sub.ledgerDraft;
        const cleanName = (d.ledgerName || '').trim();
        if (!cleanName) throw new Error('Ledger name is missing.');
        const existing = workLedgers.find(l => l.name.trim().toLowerCase() === cleanName.toLowerCase());
        if (existing) {
          if (skipIfDuplicate) {
            return { note: `Ledger "${existing.name}" already exists (skipped).`, skipped: true };
          }
          throw new Error(`Ledger "${existing.name}" already exists.`);
        }

        const bal = Number(d.openingBalance) || 0;
        const bType = d.balanceType === 'Cr' ? 'Cr' : 'Dr';
        const signedBal = bType === 'Cr' ? -Math.abs(bal) : Math.abs(bal);

        const payload = cleanUndefined({
          name: cleanName,
          group: d.ledgerGroup || 'Sundry Debtors',
          openingBalance: Math.abs(bal),
          balanceType: bType,
          currentBalance: signedBal,
          ...(d.gstNumber?.trim() ? { gstNumber: d.gstNumber.trim().toUpperCase() } : {}),
          ...(d.phone?.trim() ? { phone: d.phone.trim() } : {}),
          ...(d.state?.trim() ? { state: d.state.trim() } : {}),
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });
        const created = useLocalStore
          ? await dataService.addDocument('ledgers', payload)
          : await addDoc(collection(db, 'ledgers'), payload);
        workLedgers.push({ ...payload, id: created.id } as Ledger);
        return { note: `Ledger "${cleanName}" (${d.ledgerGroup || 'Sundry Debtors'}) created.` };
      }

      if (sub.actionType === 'CREATE_PRODUCT') {
        const d: any = sub.productDraft || {};
        const cleanName = String(
          d.productName || d.name || d.itemName || d.stockItemName || d.item || d.title || ''
        ).trim();
        if (!cleanName) throw new Error('Please enter a Stock Item name in the card above before confirming.');
        const existing = workProducts.find(p => p.name.trim().toLowerCase() === cleanName.toLowerCase());
        if (existing) {
          if (skipIfDuplicate) {
            return { note: `Stock item "${existing.name}" already exists (skipped).`, skipped: true };
          }
          throw new Error(`Stock item "${existing.name}" already exists.`);
        }

        const groupName = (d.stockGroup || '').trim() || 'Primary';
        if (
          groupName.toLowerCase() !== 'primary' &&
          !workStockGroups.some((g: any) => (g.name || '').trim().toLowerCase() === groupName.toLowerCase())
        ) {
          const sgPayload = cleanUndefined({
            name: groupName,
            parentGroup: 'Primary',
            companyId,
            createdBy: uid,
            createdAt: nowIso
          });
          const createdSg = useLocalStore
            ? await dataService.addDocument('stockGroups', sgPayload)
            : await addDoc(collection(db, 'stockGroups'), sgPayload);
          workStockGroups.push({ ...sgPayload, id: createdSg.id });
        }

        const normalizedOpeningBatches = Array.isArray(d.openingBatches)
          ? d.openingBatches
              .filter(b => b && (String(b.batchNumber || '').trim() || b.manufacturingDate || b.expiryDate))
              .map(b => ({
                batchNumber: String(b.batchNumber || '').trim() || 'Batch-1',
                ...(b.manufacturingDate ? { manufacturingDate: String(b.manufacturingDate).trim() } : {}),
                ...(b.expiryDate ? { expiryDate: String(b.expiryDate).trim() } : {}),
                quantity: Math.max(0, Number(b.quantity) || 0),
                ...(Number(b.rate) > 0 ? { rate: Number(b.rate) } : {})
              }))
          : [];
        const batchesQtySum = normalizedOpeningBatches.reduce((s, b) => s + b.quantity, 0);
        const openingQty = Math.max(0, Number(d.openingStock) || batchesQtySum || 0);
        const gst = d.gstRate !== undefined && d.gstRate !== null ? Number(d.gstRate) : defaultTaxRate;
        const payload = cleanUndefined({
          name: cleanName,
          stockGroup: groupName,
          unit: (d.unit || '').trim() || 'Pcs',
          hsnCode: (d.hsnCode || '').trim(),
          openingStock: openingQty,
          ...(normalizedOpeningBatches.length > 0 ? { openingBatches: normalizedOpeningBatches } : {}),
          stockQuantity: openingQty,
          purchasePrice: Math.max(0, Number(d.purchasePrice) || 0),
          salesPrice: Math.max(0, Number(d.salesPrice) || 0),
          gstRate: gst,
          taxability: gst > 0 ? 'Taxable' : 'Exempt',
          decimalPlaces: 0,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });
        const createdProd = useLocalStore
          ? await dataService.addDocument('products', payload)
          : await addDoc(collection(db, 'products'), payload);
        workProducts.push({ ...payload, id: createdProd.id } as Product);
        return { note: `Stock Item "${cleanName}" added.` };
      }

      if (sub.actionType === 'CREATE_GODOWN') {
        const d = sub.godownDraft || { godownName: '', alias: '', parentGodown: 'Primary', address: '' };
        const cleanName = (d.godownName || '').trim();
        if (!cleanName) {
          throw new Error('Please enter a Godown name in the card above before confirming.');
        }
        const existing = workGodowns.find(g => (g.name || '').trim().toLowerCase() === cleanName.toLowerCase());
        if (existing) {
          if (skipIfDuplicate) {
            return { note: `Godown "${existing.name}" already exists (skipped).`, skipped: true };
          }
          throw new Error(`Godown "${existing.name}" already exists.`);
        }

        const rawParent = (d.parentGodown || '').trim() || 'Primary';
        const matchedParent =
          rawParent.toLowerCase() === 'primary'
            ? null
            : workGodowns.find(g => (g.name || '').trim().toLowerCase() === rawParent.toLowerCase());

        const payload = cleanUndefined({
          name: cleanName,
          alias: (d.alias || '').trim(),
          parentGodown: matchedParent?.name || rawParent,
          address: (d.address || '').trim(),
          allowStorage: true,
          ourStockWithThirdParty: false,
          thirdPartyStockWithUs: false,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });
        const createdG = useLocalStore
          ? await dataService.addDocument('godowns', payload)
          : await addDoc(collection(db, 'godowns'), payload);
        workGodowns.push({ ...payload, id: createdG.id });
        return { note: `Godown "${cleanName}" created.` };
      }

      if (sub.actionType === 'CREATE_COST_CENTER') {
        const d = sub.costCenterDraft || { costCenterName: '', categoryName: '' };
        const cleanName = (d.costCenterName || '').trim();
        if (!cleanName) {
          throw new Error('Please enter a Cost Center name in the card above before confirming.');
        }
        const existing = workCostCenters.find(cc => (cc.name || '').trim().toLowerCase() === cleanName.toLowerCase());
        if (existing) {
          if (skipIfDuplicate) {
            return { note: `Cost Center "${existing.name}" already exists (skipped).`, skipped: true };
          }
          throw new Error(`Cost Center "${existing.name}" already exists.`);
        }

        const catName = (d.categoryName || '').trim();
        const categoryId = await resolveOrCreateCostCategory(catName);
        const payload = cleanUndefined({
          name: cleanName,
          categoryId,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });
        const createdCc = useLocalStore
          ? await dataService.addDocument('costCenters', payload)
          : await addDoc(collection(db, 'costCenters'), payload);
        workCostCenters.push({ ...payload, id: createdCc.id } as CostCenter);
        return { note: `Cost Center "${cleanName}"${catName ? ` (${catName})` : ''} created.` };
      }

      if (sub.actionType === 'CREATE_VOUCHER' && sub.voucherDraft) {
        const d = sub.voucherDraft;
        const rawVType = String(d.voucherType || '').trim().toLowerCase();
        const vTypeMap: Record<string, Voucher['type']> = {
          sales: 'Sales',
          sale: 'Sales',
          'sales order': 'Sales Order',
          'sale order': 'Sales Order',
          so: 'Sales Order',
          purchase: 'Purchase',
          purchases: 'Purchase',
          'purchase order': 'Purchase Order',
          po: 'Purchase Order',
          'receipt note': 'Receipt Note',
          rn: 'Receipt Note',
          grn: 'Receipt Note',
          'delivery note': 'Delivery Note',
          dn: 'Delivery Note',
          'rejection in': 'Rejection In',
          'rejection out': 'Rejection Out',
          payment: 'Payment',
          payments: 'Payment',
          receipt: 'Receipt',
          receipts: 'Receipt',
          contra: 'Contra',
          journal: 'Journal',
          'credit note': 'Credit Note',
          'debit note': 'Debit Note',
          'stock journal': 'Stock Journal',
          'stock transfer': 'Stock Journal',
          'godown transfer': 'Stock Journal'
        };
        const vType: Voucher['type'] = vTypeMap[rawVType] || (d.voucherType as Voucher['type']) || 'Payment';
        const vDate = d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : getLocalToday();
        const vNum = getNextVoucherNumber(vType);

        if (vType === 'Stock Journal') {
          const godownCache = new Map<string, { id: string; name: string }>();
          const resolveOrCreateGodown = async (rawName?: string): Promise<{ id: string; name: string }> => {
            const clean = (rawName || '').trim();
            if (!clean || /^(main|main\s*location|default)$/i.test(clean)) {
              return { id: 'Main Location', name: 'Main Location' };
            }
            const cacheKey = clean.toLowerCase();
            if (godownCache.has(cacheKey)) return godownCache.get(cacheKey)!;

            const exact = workGodowns.find(
              g =>
                (g.name || '').trim().toLowerCase() === cacheKey ||
                (g.alias || '').trim().toLowerCase() === cacheKey
            );
            if (exact?.id) {
              const info = { id: exact.id, name: exact.name };
              godownCache.set(cacheKey, info);
              return info;
            }
            const partial = workGodowns.find(g => {
              const gn = (g.name || '').trim().toLowerCase();
              return (gn && cacheKey.includes(gn)) || (cacheKey.length >= 3 && gn.includes(cacheKey));
            });
            if (partial?.id) {
              const info = { id: partial.id, name: partial.name };
              godownCache.set(cacheKey, info);
              return info;
            }

            const newGodownPayload = cleanUndefined({
              name: clean,
              alias: '',
              parentGodown: 'Primary',
              address: '',
              allowStorage: true,
              ourStockWithThirdParty: false,
              thirdPartyStockWithUs: false,
              companyId,
              createdBy: uid,
              createdAt: nowIso
            });
            const createdG = useLocalStore
              ? await dataService.addDocument('godowns', newGodownPayload)
              : await addDoc(collection(db, 'godowns'), newGodownPayload);
            workGodowns.push({ ...newGodownPayload, id: createdG.id });
            const info = { id: createdG.id, name: clean };
            godownCache.set(cacheKey, info);
            return info;
          };

          const rawTransferItems =
            Array.isArray(d.items) && d.items.length > 0
              ? d.items
              : [{ productName: '', quantity: 1, rate: Number(d.amount) || 0, unit: 'Pcs' }];

          const findMatchingProductForTransfer = (rawName: string): Product | undefined => {
            const clean = (rawName || '').trim().toLowerCase();
            if (!clean) return undefined;
            const exact = workProducts.find(
              p => p.name.trim().toLowerCase() === clean || p.alias?.trim().toLowerCase() === clean
            );
            if (exact) return exact;
            if (clean.length >= 3) {
              const contained = workProducts
                .filter(p => {
                  const pn = p.name.trim().toLowerCase();
                  return pn.includes(clean) || (pn.length >= 3 && clean.includes(pn));
                })
                .sort((a, b) => b.name.length - a.name.length)[0];
              if (contained) return contained;
            }
            return undefined;
          };

          const resolvedHeaderSrc = await resolveOrCreateGodown(d.sourceGodown || rawTransferItems[0]?.sourceGodown);
          const resolvedHeaderDst = await resolveOrCreateGodown(d.destinationGodown || rawTransferItems[0]?.destinationGodown);

          if (resolvedHeaderSrc.id === resolvedHeaderDst.id && !rawTransferItems.some(it => it.sourceGodown || it.destinationGodown)) {
            throw new Error('Source and Destination godown cannot be the same.');
          }

          const resolvedTransferItems = [];
          for (const it of rawTransferItems) {
            const itemName = (it.productName || '').trim();
            if (!itemName) {
              throw new Error('Please specify a Stock Item name to transfer.');
            }
            const prod = findMatchingProductForTransfer(itemName);
            let prodId = prod?.id || '';
            const qty = Math.max(0.001, Number(it.quantity) || 1);
            const rate = Math.max(0, Number(it.rate) || prod?.purchasePrice || prod?.salesPrice || 0);

            if (!prodId) {
              const prodPayload: Omit<Product, 'id'> = cleanUndefined({
                name: itemName,
                stockGroup: 'Primary',
                unit: it.unit || 'Pcs',
                hsnCode: '',
                openingStock: 0,
                stockQuantity: 0,
                purchasePrice: rate,
                salesPrice: rate,
                gstRate: defaultTaxRate,
                taxability: defaultTaxRate > 0 ? 'Taxable' : 'Exempt',
                decimalPlaces: 0,
                companyId,
                createdBy: uid,
                createdAt: nowIso
              });
              const createdP = useLocalStore
                ? await dataService.addDocument('products', prodPayload)
                : await addDoc(collection(db, 'products'), prodPayload);
              prodId = createdP.id;
              workProducts.push({ ...prodPayload, id: prodId } as Product);
            }

            const itemSrc = it.sourceGodown ? await resolveOrCreateGodown(it.sourceGodown) : resolvedHeaderSrc;
            const itemDst = it.destinationGodown ? await resolveOrCreateGodown(it.destinationGodown) : resolvedHeaderDst;

            if (itemSrc.id === itemDst.id) {
              throw new Error(`Source and Destination godown cannot be the same for "${prod?.name || itemName}".`);
            }

            resolvedTransferItems.push({
              productId: prodId,
              productName: prod?.name || itemName,
              quantity: qty,
              actualQuantity: qty,
              billedQuantity: qty,
              rate,
              amount: Number((qty * rate).toFixed(2)),
              godownId: itemSrc.id,
              destinationGodownId: itemDst.id,
              ...(it.batchNumber?.trim() ? { batchNumber: it.batchNumber.trim() } : {}),
              ...(it.manufacturingDate?.trim() ? { manufacturingDate: it.manufacturingDate.trim() } : {}),
              ...(it.expiryDate?.trim() ? { expiryDate: it.expiryDate.trim() } : {})
            });
          }

          const totalTransferValue = Number(resolvedTransferItems.reduce((s, it) => s + it.amount, 0).toFixed(2));
          const voucherPayload: Omit<Voucher, 'id'> = cleanUndefined({
            type: 'Stock Journal',
            mode: 'Invoice',
            date: vDate,
            voucherNumber: vNum,
            ledgerId: '',
            salesPurchaseLedgerId: '',
            amount: totalTransferValue,
            gstRate: 0,
            withTax: false,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalAmount: totalTransferValue,
            narration: d.narration || `Stock transfer from ${resolvedHeaderSrc.name} to ${resolvedHeaderDst.name} via Assistant`,
            status: 'Regular',
            items: resolvedTransferItems,
            companyId,
            createdBy: uid,
            createdAt: nowIso
          });

          const saved = useLocalStore
            ? await dataService.addDocument('vouchers', voucherPayload)
            : await addDoc(collection(db, 'vouchers'), voucherPayload);
          workVouchers.push({ ...voucherPayload, id: saved.id } as Voucher);

          if (useLocalStore && !deferLocalStockSync) {
            await syncLocalProductStocks(
              workProducts,
              workVouchers,
              workGodowns,
              (pid, qty) => dataService.updateDocument('products', pid, { stockQuantity: qty })
            );
          }

          return { note: `Stock Journal #${vNum} (${resolvedHeaderSrc.name} → ${resolvedHeaderDst.name}) saved.` };
        }

        if (['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Order', 'Purchase Order', 'Receipt Note', 'Delivery Note', 'Rejection In', 'Rejection Out'].includes(vType)) {
          const isOrderVoucher = vType === 'Sales Order' || vType === 'Purchase Order';
          const isTrackingNote = vType === 'Receipt Note' || vType === 'Delivery Note';
          const isSalesSide = ['Sales', 'Credit Note', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(vType);
          const targetSpGroup = isSalesSide ? 'Sales Accounts' : 'Purchase Accounts';
          const defaultPartyGroup = isSalesSide ? 'Sundry Debtors' : 'Sundry Creditors';
          const partyLedgerId = await resolveOrCreateLedger(
            d.partyName || (isSalesSide ? 'Cash Customer' : 'Cash Supplier'),
            d.partyGroup || defaultPartyGroup
          );

          const findMatchingProduct = (rawName: string): Product | undefined => {
            const clean = (rawName || '').trim().toLowerCase();
            if (!clean) return undefined;
            const exact = workProducts.find(
              p => p.name.trim().toLowerCase() === clean || p.alias?.trim().toLowerCase() === clean
            );
            if (exact) return exact;
            if (clean.length >= 3) {
              const contained = workProducts
                .filter(p => {
                  const pn = p.name.trim().toLowerCase();
                  return pn.includes(clean) || (pn.length >= 3 && clean.includes(pn));
                })
                .sort((a, b) => b.name.length - a.name.length)[0];
              if (contained) return contained;
            }
            const tokens = clean.split(/\s+/).filter(t => t.length >= 2);
            if (tokens.length > 0) {
              const tokenMatch = workProducts.find(p => {
                const pn = p.name.trim().toLowerCase();
                return tokens.every(tok => pn.includes(tok));
              });
              if (tokenMatch) return tokenMatch;
            }
            return undefined;
          };

          const rawItems =
            Array.isArray(d.items) && d.items.length > 0
              ? d.items.map((it, _idx, arr) => ({
                  ...it,
                  rate:
                    Number(it.rate) > 0
                      ? Number(it.rate)
                      : arr.length === 1 && Number(d.amount) > 0 && !d.withTax
                        ? Number(d.amount) / Math.max(1, Number(it.quantity) || 1)
                        : Number(it.rate) || 0
                }))
              : [
                  {
                    productName:
                      (d.narration && !/^(sales|purchase|credit note|debit note)\s*(entry|bill|voucher)?$/i.test(d.narration.trim())
                        ? d.narration.trim()
                        : '') || `${vType} Item`,
                    quantity: 1,
                    rate: Number(d.amount) || 0,
                    unit: 'Pcs',
                    gstRate: Number(d.gstRate) ?? defaultTaxRate
                  }
                ];

          const applyTax = Boolean(d.withTax);
          const inter = Boolean(d.isInterState);
          const headerFallbackRate = applyTax ? Number(d.gstRate) || defaultTaxRate : 0;

          const precomputedRates = rawItems.map(it => {
            const prod = findMatchingProduct((it.productName || 'Item').trim());
            return applyTax
              ? (it.gstRate !== undefined && it.gstRate !== null ? Number(it.gstRate) : (prod?.gstRate !== undefined ? Number(prod.gstRate) : headerFallbackRate))
              : 0;
          });
          const useRateWise = applyTax && (new Set(precomputedRates).size > 1 || Boolean(d.useRateWiseLedgers));
          const rateSpCache = new Map<number, { id: string; name: string }>();

          const resolveRateWiseSpLedger = async (rate: number): Promise<{ id: string; name: string }> => {
            if (rateSpCache.has(rate)) return rateSpCache.get(rate)!;
            const existing = findRateMatchedLedger(workLedgers, isSalesSide, rate, companyId);
            if (existing?.id) {
              const info = { id: existing.id, name: existing.name };
              rateSpCache.set(rate, info);
              return info;
            }
            const ledgerTitle = buildRateLedgerName(isSalesSide, rate);
            const createdId = await resolveOrCreateLedger(ledgerTitle, targetSpGroup);
            const info = { id: createdId, name: ledgerTitle };
            rateSpCache.set(rate, info);
            return info;
          };

          const resolvedItems = [];

          for (const it of rawItems) {
            const itemName = (it.productName || 'Item').trim();
            const prod = findMatchingProduct(itemName);
            let prodId = prod?.id || '';
            const itemGstRate = applyTax
              ? (it.gstRate !== undefined && it.gstRate !== null ? Number(it.gstRate) : (prod?.gstRate !== undefined ? Number(prod.gstRate) : headerFallbackRate))
              : 0;

            if (!prodId) {
              const pGst = it.gstRate !== undefined ? Number(it.gstRate) : (Number(d.gstRate) ?? defaultTaxRate);
              const pRate = Number(it.rate) || 0;
              const prodPayload: Omit<Product, 'id'> = cleanUndefined({
                name: itemName,
                stockGroup: 'Primary',
                unit: it.unit || 'Pcs',
                hsnCode: '',
                openingStock: 0,
                stockQuantity: 0,
                purchasePrice: isSalesSide ? 0 : pRate,
                salesPrice: isSalesSide ? pRate : pRate,
                gstRate: pGst,
                taxability: pGst > 0 ? 'Taxable' : 'Exempt',
                decimalPlaces: 0,
                companyId,
                createdBy: uid,
                createdAt: nowIso
              });
              const createdP = useLocalStore
                ? await dataService.addDocument('products', prodPayload)
                : await addDoc(collection(db, 'products'), prodPayload);
              prodId = createdP.id;
              workProducts.push({ ...prodPayload, id: prodId } as Product);
            }

            let itemSpLedgerId: string | undefined;
            if (useRateWise) {
              const spInfo = await resolveRateWiseSpLedger(itemGstRate);
              itemSpLedgerId = spInfo.id;
            }

            const qty = Math.max(0.001, Number(it.quantity) || 1);
            const rate = Math.max(0, Number(it.rate) || (isSalesSide ? (prod?.salesPrice || prod?.purchasePrice) : (prod?.purchasePrice || prod?.salesPrice)) || 0);
            const disc = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
            const lineAmt = Number((qty * rate * (1 - disc / 100)).toFixed(2));
            const lineTax = applyTax ? Number(((lineAmt * itemGstRate) / 100).toFixed(2)) : 0;
            const lineCgst = applyTax && !inter ? Number((lineTax / 2).toFixed(2)) : 0;
            const lineSgst = applyTax && !inter ? Number((lineTax / 2).toFixed(2)) : 0;
            const lineIgst = applyTax && inter ? lineTax : 0;

            resolvedItems.push({
              productId: prodId,
              productName: prod?.name || itemName,
              ...(itemSpLedgerId ? { ledgerId: itemSpLedgerId } : {}),
              ...(it.batchNumber?.trim() ? { batchNumber: it.batchNumber.trim() } : {}),
              ...(it.manufacturingDate?.trim() ? { manufacturingDate: it.manufacturingDate.trim() } : {}),
              ...(it.expiryDate?.trim() ? { expiryDate: it.expiryDate.trim() } : {}),
              quantity: qty,
              actualQuantity: qty,
              billedQuantity: qty,
              rate,
              discount: disc,
              gstRate: itemGstRate,
              cgst: lineCgst,
              sgst: lineSgst,
              igst: lineIgst,
              amount: lineAmt
            });
          }

          const spLedgerId = useRateWise && resolvedItems[0]?.ledgerId
            ? resolvedItems[0].ledgerId
            : await resolveOrCreateLedger(
                isSalesSide ? 'Sales A/c' : 'Purchase A/c',
                targetSpGroup
              );

          const taxableAmount = Number(resolvedItems.reduce((s, it) => s + it.amount, 0).toFixed(2));
          const headerCcAllocs = await resolveAllocationsList(d.costCenterAllocations, taxableAmount);
          if (headerCcAllocs.length > 0 && resolvedItems.length > 0) {
            resolvedItems[0] = {
              ...resolvedItems[0],
              costCenterAllocations: headerCcAllocs
            };
          }

          const cgst = Number(resolvedItems.reduce((s, it) => s + (it.cgst || 0), 0).toFixed(2));
          const sgst = Number(resolvedItems.reduce((s, it) => s + (it.sgst || 0), 0).toFixed(2));
          const igst = Number(resolvedItems.reduce((s, it) => s + (it.igst || 0), 0).toFixed(2));
          const distinctRates = new Set(resolvedItems.map(it => it.gstRate));
          const gstRateVal = applyTax ? (distinctRates.size === 1 ? resolvedItems[0].gstRate : headerFallbackRate) : 0;
          const grandTotal = Number((taxableAmount + cgst + sgst + igst).toFixed(2));

          const resolvedOrderNumber = isOrderVoucher
            ? ((d.orderNumber || '').trim() || `${vType === 'Sales Order' ? 'SO' : 'PO'}-${vNum}`)
            : isTrackingNote
              ? ((d.orderNumber || '').trim() || `${vType === 'Delivery Note' ? 'DN' : 'RN'}-${vNum}`)
              : undefined;

          const requestedRefNo = (d.referenceOrderNo || '').trim();
          const eligibleSourceTypes: string[] =
            vType === 'Purchase'
              ? ['Receipt Note', 'Purchase Order']
              : vType === 'Receipt Note'
                ? ['Purchase Order']
                : vType === 'Sales'
                  ? ['Delivery Note', 'Sales Order']
                  : vType === 'Delivery Note'
                    ? ['Sales Order']
                    : vType === 'Rejection Out'
                      ? ['Receipt Note']
                      : vType === 'Rejection In'
                        ? ['Delivery Note']
                        : [];

          let matchedSourceVoucher: Voucher | undefined;
          if (eligibleSourceTypes.length > 0) {
            if (requestedRefNo) {
              for (const sType of eligibleSourceTypes) {
                matchedSourceVoucher = [...workVouchers]
                  .reverse()
                  .find(
                    pv =>
                      pv.type === sType &&
                      pv.ledgerId === partyLedgerId &&
                      (pv.orderNumber === requestedRefNo ||
                        pv.voucherNumber === requestedRefNo ||
                        pv.referenceOrderNo === requestedRefNo)
                  );
                if (matchedSourceVoucher) break;
              }
            }
            if (!matchedSourceVoucher) {
              const primaryItemId = resolvedItems[0]?.productId;
              for (const sType of eligibleSourceTypes) {
                matchedSourceVoucher = [...workVouchers]
                  .reverse()
                  .find(
                    pv =>
                      pv.type === sType &&
                      pv.ledgerId === partyLedgerId &&
                      (!primaryItemId || (pv.items || []).some(it => it.productId === primaryItemId))
                  );
                if (matchedSourceVoucher) break;
              }
            }
          }

          const resolvedRefOrderNo =
            requestedRefNo ||
            matchedSourceVoucher?.orderNumber ||
            matchedSourceVoucher?.voucherNumber ||
            undefined;
          const resolvedRefVoucherId = matchedSourceVoucher?.id || undefined;
          const isFulfillingTrackingNote =
            (vType === 'Purchase' || vType === 'Sales') &&
            (matchedSourceVoucher?.type === 'Receipt Note' || matchedSourceVoucher?.type === 'Delivery Note');
          const resolvedSkipStock = Boolean(d.skipStockUpdate) || isFulfillingTrackingNote;

          const voucherPayload: Omit<Voucher, 'id'> = cleanUndefined({
            type: vType,
            mode: 'Invoice',
            date: vDate,
            voucherNumber: vNum,
            ...(resolvedOrderNumber ? { orderNumber: resolvedOrderNumber } : {}),
            ...(resolvedRefOrderNo ? { referenceOrderNo: resolvedRefOrderNo } : {}),
            ...(resolvedRefVoucherId ? { referenceVoucherId: resolvedRefVoucherId } : {}),
            ...(resolvedSkipStock ? { skipStockUpdate: true } : {}),
            ledgerId: partyLedgerId,
            salesPurchaseLedgerId: spLedgerId,
            amount: taxableAmount,
            gstRate: gstRateVal,
            withTax: applyTax,
            cgst,
            sgst,
            igst,
            isInterState: inter,
            isMultiGst: applyTax && distinctRates.size > 1,
            totalAmount: grandTotal,
            narration: d.narration || `${vType} entry via Assistant`,
            status: 'Regular',
            items: resolvedItems,
            companyId,
            createdBy: uid,
            createdAt: nowIso
          });

          const saved = useLocalStore
            ? await dataService.addDocument('vouchers', voucherPayload)
            : await addDoc(collection(db, 'vouchers'), voucherPayload);
          workVouchers.push({ ...voucherPayload, id: saved.id } as Voucher);

          if (!isOrderVoucher) {
            if (useLocalStore) {
              if (!deferLocalStockSync) {
                await syncLocalProductStocks(
                  workProducts,
                  workVouchers,
                  workGodowns,
                  (pid, qty) => dataService.updateDocument('products', pid, { stockQuantity: qty })
                );
              }
            } else {
              await updateBalances(db, { ...voucherPayload, id: saved.id }, 1);
            }
          }

          const usedRateLedgerNames = useRateWise
            ? ` (${Array.from(rateSpCache.values()).map(v => v.name).join(', ')})`
            : '';

          return {
            note: `${vType} #${resolvedOrderNumber || vNum} (${formatCurrencyUtil(grandTotal, currencySymbol)})${usedRateLedgerNames} saved.`
          };
        }

        if (vType === 'Journal' && Array.isArray(d.journalLines) && d.journalLines.length > 0) {
          const resolvedLines: { ledgerId: string; amount: number; type: 'Dr' | 'Cr'; costCenterAllocations?: CostCenterAllocation[] }[] = [];
          const hasLineAllocs = d.journalLines.some(jl => Array.isArray(jl.costCenterAllocations) && jl.costCenterAllocations.length > 0);
          let appliedHeaderCc = false;

          for (const line of d.journalLines) {
            const lid = await resolveOrCreateLedger(line.ledgerName, line.group || 'Indirect Expenses');
            const lineAmt = Math.max(0, Number(line.amount) || 0);
            let lineCcAllocs: CostCenterAllocation[] = [];
            if (Array.isArray(line.costCenterAllocations) && line.costCenterAllocations.length > 0) {
              lineCcAllocs = await resolveAllocationsList(line.costCenterAllocations, lineAmt);
            } else if (!hasLineAllocs && !appliedHeaderCc && line.side !== 'Cr' && Array.isArray(d.costCenterAllocations) && d.costCenterAllocations.length > 0) {
              lineCcAllocs = await resolveAllocationsList(d.costCenterAllocations, lineAmt);
              appliedHeaderCc = true;
            }
            resolvedLines.push({
              ledgerId: lid,
              amount: lineAmt,
              type: line.side === 'Cr' ? 'Cr' : 'Dr',
              ...(lineCcAllocs.length > 0 ? { costCenterAllocations: lineCcAllocs } : {})
            });
          }
          const totalDr = resolvedLines.filter(l => l.type === 'Dr').reduce((s, l) => s + l.amount, 0);

          const voucherPayload: Omit<Voucher, 'id'> = cleanUndefined({
            type: 'Journal',
            mode: 'Double Entry',
            date: vDate,
            voucherNumber: vNum,
            ledgerId: resolvedLines[0]?.ledgerId || '',
            amount: totalDr,
            gstRate: 0,
            withTax: false,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalAmount: totalDr,
            narration: d.narration || 'Journal entry via Assistant',
            status: 'Regular',
            items: resolvedLines,
            companyId,
            createdBy: uid,
            createdAt: nowIso
          });

          const saved = useLocalStore
            ? await dataService.addDocument('vouchers', voucherPayload)
            : await addDoc(collection(db, 'vouchers'), voucherPayload);
          workVouchers.push({ ...voucherPayload, id: saved.id } as Voucher);
          if (!useLocalStore && saved?.id) {
            await updateBalances(db, { ...voucherPayload, id: saved.id }, 1);
          }
          return { note: `Journal #${vNum} (${formatCurrencyUtil(totalDr, currencySymbol)}) saved.` };
        }

        // Normal Mode: Payment, Receipt, Contra
        const fallbackItemsAmt = Array.isArray(d.items)
          ? d.items.reduce((sum, it) => sum + Math.max(0, Number(it.quantity) || 1) * Math.max(0, Number(it.rate) || 0), 0)
          : 0;
        const amount = Math.max(0, Number(d.amount) || fallbackItemsAmt || 0);
        if (amount <= 0) {
          throw new Error('Please enter an amount greater than 0 in the card above before confirming.');
        }

        const firstCashLedger = workLedgers.find(l => l.group === 'Cash-in-Hand');
        const firstBankLedger = workLedgers.find(l => ['Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group));
        const requestedAccount = (d.accountName || '').trim();
        const wantsBank = /\b(bank|upi|gpay|phonepe|paytm|neft|rtgs|imps|cheque|chq|card|online)\b/i.test(requestedAccount);
        const resolvedAccountInput =
          requestedAccount && requestedAccount.toLowerCase() !== 'bank'
            ? requestedAccount
            : wantsBank
              ? (firstBankLedger?.name || 'Bank Account')
              : (firstCashLedger?.name || firstBankLedger?.name || 'Cash');

        const accountLedgerId = await resolveOrCreateLedger(
          resolvedAccountInput,
          wantsBank || resolvedAccountInput.toLowerCase().includes('bank') ? 'Bank Accounts' : 'Cash-in-Hand'
        );
        const counterpartyDefaultGroup =
          d.counterpartyGroup ||
          (vType === 'Receipt' ? 'Sundry Debtors' : vType === 'Contra' ? 'Bank Accounts' : 'Indirect Expenses');
        const resolvedCounterpartyName =
          (d.counterpartyName || '').trim() ||
          (d.partyName || '').trim() ||
          (d.items?.[0]?.productName || '').trim() ||
          (vType === 'Receipt' ? 'Customer Receipt' : 'Miscellaneous Expenses');
        const counterpartyLedgerId = await resolveOrCreateLedger(
          resolvedCounterpartyName,
          counterpartyDefaultGroup
        );

        const resolvedCcAllocs = await resolveAllocationsList(d.costCenterAllocations, amount);
        const itemSide: 'Dr' | 'Cr' = vType === 'Payment' ? 'Dr' : 'Cr';
        const debitLedgerId = vType === 'Payment' ? counterpartyLedgerId : accountLedgerId;
        const creditLedgerId = vType === 'Payment' ? accountLedgerId : counterpartyLedgerId;

        const voucherPayload: Omit<Voucher, 'id'> = cleanUndefined({
          type: vType,
          mode: 'Normal',
          date: vDate,
          voucherNumber: vNum,
          ledgerId: accountLedgerId,
          debitLedgerId,
          creditLedgerId,
          amount,
          gstRate: 0,
          withTax: false,
          cgst: 0,
          sgst: 0,
          igst: 0,
          totalAmount: amount,
          narration: d.narration || `${vType} entry via Assistant`,
          status: 'Regular',
          items: [
            {
              ledgerId: counterpartyLedgerId,
              amount,
              type: itemSide,
              ...(resolvedCcAllocs.length > 0 ? { costCenterAllocations: resolvedCcAllocs } : {})
            }
          ],
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });

        const saved = useLocalStore
          ? await dataService.addDocument('vouchers', voucherPayload)
          : await addDoc(collection(db, 'vouchers'), voucherPayload);
        workVouchers.push({ ...voucherPayload, id: saved.id } as Voucher);
        if (!useLocalStore && saved?.id) {
          await updateBalances(db, { ...voucherPayload, id: saved.id }, 1);
        }

        const ccNote =
          resolvedCcAllocs.length > 0
            ? ` · Cost Centers: ${d.costCenterAllocations?.map(a => a.costCenterName).filter(Boolean).join(', ')}`
            : '';

        return {
          note: `${vType} #${vNum} (${formatCurrencyUtil(amount, currencySymbol)})${ccNote} saved.`
        };
      }

      throw new Error('Unsupported action payload.');
    };

    try {
      if (plan.actionType === 'DELETE_VOUCHER' && plan.deleteTarget?.voucherId) {
        const target = vouchers.find(v => v.id === plan.deleteTarget?.voucherId);
        if (!target || !target.id) throw new Error('Voucher no longer exists.');

        const remainingVouchers = vouchers.filter(v => v.id !== target.id);
        const affectedProductIds = getAffectedProductIdsFromVoucher(target);

        if (useLocalStore) {
          await dataService.deleteDocument('vouchers', target.id);
          const { deletedProductIds } = await cleanupOrphanedStockItemsAndGroups({
            affectedProductIds,
            products,
            remainingVouchers,
            stockGroups,
            deleteProductFn: (pid) => dataService.deleteDocument('products', pid),
            deleteStockGroupFn: (gid) => dataService.deleteDocument('stockGroups', gid)
          });
          const deletedSet = new Set(deletedProductIds);
          const remainingProducts = products.filter(p => !p.id || !deletedSet.has(p.id));
          await syncLocalProductStocks(remainingProducts, remainingVouchers, godowns, (pid, qty) =>
            dataService.updateDocument('products', pid, { stockQuantity: qty })
          );
        } else {
          await updateBalances(db, target, -1);
          await deleteDoc(doc(db, 'vouchers', target.id));
          await cleanupOrphanedStockItemsAndGroups({
            affectedProductIds,
            products,
            remainingVouchers,
            stockGroups,
            deleteProductFn: (pid) => deleteDoc(doc(db, 'products', pid)),
            deleteStockGroupFn: (gid) => deleteDoc(doc(db, 'stockGroups', gid))
          });
        }

        const deleteDest = resolveSingleDestination('DELETE_VOUCHER', { deletedVoucherType: target.type });
        updateMessageStatus(msgId, {
          actionStatus: 'DONE',
          actionNote: `Voucher #${target.voucherNumber} (${target.type}) deleted.`,
          resultDestination: deleteDest
        });
        window.dispatchEvent(new CustomEvent('smart-accounting-ai-action-completed', {
          detail: { actionType: 'DELETE_VOUCHER', companyId }
        }));
        toast.success(`Voucher #${target.voucherNumber} deleted!`, {
          action: { label: 'Assistant', onClick: () => setIsOpen(true) }
        });
        if (deleteDest) openDestinationInApp(deleteDest, 350);
        return;
      }

      if (plan.actionType === 'BATCH_ACTIONS') {
        const items = Array.isArray(plan.batchActions) ? plan.batchActions : [];
        if (items.length === 0) {
          throw new Error('No batch actions found in the plan.');
        }

        const results: BatchItemResult[] = [];
        let createdCount = 0;
        let skippedCount = 0;
        let errorCount = 0;
        let touchedVouchers = false;

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const fallbackLabel =
            item.summary ||
            item.companyDraft?.companyName ||
            item.budgetDraft?.budgetName ||
            item.scenarioDraft?.scenarioName ||
            item.ledgerDraft?.ledgerName ||
            item.productDraft?.productName ||
            item.godownDraft?.godownName ||
            item.costCenterDraft?.costCenterName ||
            (item.voucherDraft
              ? `${item.voucherDraft.voucherType} (${item.voucherDraft.partyName || item.voucherDraft.counterpartyName || item.voucherDraft.amount || ''})`
              : item.actionType);

          try {
            const res = await executeSingleWrite(item, { skipIfDuplicate: true, deferLocalStockSync: true });
            if (item.actionType === 'CREATE_VOUCHER') touchedVouchers = true;
            if (res.skipped) {
              skippedCount++;
              results.push({ label: fallbackLabel, actionType: item.actionType, status: 'SKIPPED', note: res.note });
            } else {
              createdCount++;
              results.push({ label: fallbackLabel, actionType: item.actionType, status: 'DONE', note: res.note });
            }
          } catch (subErr: any) {
            errorCount++;
            results.push({
              label: fallbackLabel,
              actionType: item.actionType,
              status: 'ERROR',
              note: subErr?.message || 'Failed'
            });
          }

          updateMessageStatus(msgId, {
            actionStatus: 'EXECUTING',
            batchResults: [...results],
            actionNote: `Processing ${i + 1} / ${items.length}...`
          });
        }

        if (useLocalStore && touchedVouchers) {
          await syncLocalProductStocks(workProducts, workVouchers, workGodowns, (pid, qty) =>
            dataService.updateDocument('products', pid, { stockQuantity: qty })
          );
        }

        const parts = [`${createdCount} saved`];
        if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
        if (errorCount > 0) parts.push(`${errorCount} failed`);
        const summaryNote = `${isAuto ? 'Auto-executed' : 'Completed'}: ${parts.join(', ')}.`;

        const succeededItems = items.filter((_, idx) => results[idx]?.status === 'DONE');
        const batchDest = createdCount > 0 ? resolveBatchDestination(succeededItems) : undefined;

        updateMessageStatus(msgId, {
          actionStatus: createdCount === 0 && skippedCount === 0 && errorCount > 0 ? 'ERROR' : 'DONE',
          batchResults: results,
          actionNote: summaryNote,
          ...(batchDest ? { resultDestination: batchDest } : {})
        });
        if (createdCount > 0) {
          window.dispatchEvent(new CustomEvent('smart-accounting-ai-action-completed', {
            detail: { actionType: 'BATCH_ACTIONS', companyId, createdCount }
          }));
          toast.success(summaryNote, {
            action: { label: 'Assistant', onClick: () => setIsOpen(true) }
          });
          if (batchDest) openDestinationInApp(batchDest, 450);
        } else if (errorCount > 0) {
          toast.error(summaryNote);
        } else {
          toast.info(summaryNote);
        }
        return;
      }

      // Single write action (CREATE_VOUCHER, CREATE_LEDGER, CREATE_PRODUCT, CREATE_GODOWN, CREATE_COST_CENTER)
      const res = await executeSingleWrite(plan, { skipIfDuplicate: false, deferLocalStockSync: false });
      const finalNote = isAuto ? `Auto-saved: ${res.note}` : res.note;
      const singleDest = resolveSingleDestination(plan.actionType, plan);
      updateMessageStatus(msgId, {
        actionStatus: 'DONE',
        actionNote: finalNote,
        ...(singleDest ? { resultDestination: singleDest } : {})
      });
      window.dispatchEvent(new CustomEvent('smart-accounting-ai-action-completed', {
        detail: { actionType: plan.actionType, companyId }
      }));
      toast.success(finalNote, {
        action: { label: 'Assistant', onClick: () => setIsOpen(true) }
      });
      if (singleDest) openDestinationInApp(singleDest, 400);
    } catch (err: any) {
      console.error('Action execution error:', err);
      updateMessageStatus(msgId, {
        actionStatus: 'ERROR',
        actionNote: err?.message || 'Action failed.'
      });
      toast.error(err?.message || 'Could not execute action');
    }
  };

  const renderActionCard = (msg: ChatMessage) => {
    const plan = msg.plan;
    if (!plan) return null;

    if (plan.actionType === 'NAVIGATE' && plan.navigationTarget) {
      return (
        <button
          type="button"
          onClick={() => navigateWithTarget(plan.navigationTarget!)}
          className="mt-2 w-full px-3 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold flex items-center justify-between cursor-pointer transition-colors"
        >
          <span>Open {plan.navigationTarget.label || plan.navigationTarget.route}</span>
          <ExternalLink size={13} />
        </button>
      );
    }

    if (plan.actionType === 'OPEN_SCANNER' && plan.scannerType) {
      return (
        <button
          type="button"
          onClick={() => openScannerType(plan.scannerType!)}
          className="mt-2 w-full px-3 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold flex items-center justify-between cursor-pointer transition-colors"
        >
          <span>Open Scanner Tool</span>
          <ArrowRight size={13} />
        </button>
      );
    }

    if (
      plan.actionType !== 'CREATE_COMPANY' &&
      plan.actionType !== 'CREATE_BUDGET' &&
      plan.actionType !== 'CREATE_SCENARIO' &&
      plan.actionType !== 'CREATE_VOUCHER' &&
      plan.actionType !== 'CREATE_LEDGER' &&
      plan.actionType !== 'CREATE_PRODUCT' &&
      plan.actionType !== 'CREATE_GODOWN' &&
      plan.actionType !== 'CREATE_COST_CENTER' &&
      plan.actionType !== 'BATCH_ACTIONS' &&
      plan.actionType !== 'DELETE_VOUCHER'
    ) {
      return null;
    }

    const isDone = msg.actionStatus === 'DONE';
    const isCancelled = msg.actionStatus === 'CANCELLED';
    const isExecuting = msg.actionStatus === 'EXECUTING';
    const isDelete = plan.actionType === 'DELETE_VOUCHER';

    return (
      <div
        className={`mt-2.5 rounded-xl border p-3 text-xs space-y-2 ${
          isDelete
            ? 'bg-rose-50 border-rose-200 text-rose-900'
            : 'bg-slate-50 border-slate-200 text-slate-800'
        }`}
      >
        {plan.actionType === 'CREATE_VOUCHER' && plan.voucherDraft && (
          <>
            <div className="flex items-center justify-between font-bold text-[#0f2942]">
              <span className="flex items-center gap-1.5">
                <Receipt size={13} />
                {plan.voucherDraft.voucherType} Voucher
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                {plan.voucherDraft.date || getLocalToday()}
              </span>
            </div>
            {['stock journal', 'stock transfer', 'godown transfer'].includes(String(plan.voucherDraft.voucherType || '').toLowerCase()) ? (() => {
              const draft = plan.voucherDraft!;
              const transferItems =
                Array.isArray(draft.items) && draft.items.length > 0
                  ? draft.items
                  : [{ productName: '', quantity: 1, rate: 0, unit: 'Pcs' }];
              const srcName = draft.sourceGodown || transferItems[0]?.sourceGodown || 'Main Location';
              const dstName = draft.destinationGodown || transferItems[0]?.destinationGodown || 'Main Location';
              const transferTotal = transferItems.reduce(
                (s, it) => s + (Number(it.quantity) || 0) * (Number(it.rate) || 0),
                0
              );

              const patchTransferDraft = (patch: Partial<typeof draft>) => {
                updateMessageStatus(msg.id, {
                  actionStatus: 'PENDING',
                  actionNote: undefined,
                  plan: { ...plan, voucherDraft: { ...draft, ...patch } }
                });
              };

              const resolveGodownKeyForPreview = (gName: string) => {
                const clean = (gName || '').trim();
                if (!clean || /^(main|main\s*location|default)$/i.test(clean)) return 'Main Location';
                const matched = godowns.find(g => (g.name || '').trim().toLowerCase() === clean.toLowerCase());
                return matched?.id || 'Main Location';
              };
              const srcKey = resolveGodownKeyForPreview(srcName);

              return (
                <div className="space-y-2 text-[11px]">
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">From Godown (Source)</span>
                      {!isDone && !isCancelled ? (
                        <input
                          type="text"
                          list="ai-assistant-godowns-list"
                          value={srcName}
                          placeholder="Main Location"
                          onChange={(e) => {
                            const val = e.target.value;
                            patchTransferDraft({
                              sourceGodown: val,
                              items: transferItems.map(r => ({ ...r, sourceGodown: val }))
                            });
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                        />
                      ) : (
                        <span className="font-semibold text-[#0f2942]">{srcName}</span>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">To Godown (Destination)</span>
                      {!isDone && !isCancelled ? (
                        <input
                          type="text"
                          list="ai-assistant-godowns-list"
                          value={dstName}
                          placeholder="Destination Godown"
                          onChange={(e) => {
                            const val = e.target.value;
                            patchTransferDraft({
                              destinationGodown: val,
                              items: transferItems.map(r => ({ ...r, destinationGodown: val }))
                            });
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                        />
                      ) : (
                        <span className="font-semibold text-[#0f2942]">{dstName}</span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5 border-t border-slate-200/80 pt-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase text-slate-500">Transfer Items</span>
                      {!isDone && !isCancelled && (
                        <button
                          type="button"
                          onClick={() =>
                            patchTransferDraft({
                              items: [
                                ...transferItems,
                                { productName: '', quantity: 1, rate: 0, unit: 'Pcs', sourceGodown: srcName, destinationGodown: dstName }
                              ]
                            })
                          }
                          className="text-[10px] font-bold text-[#0f2942] hover:underline flex items-center gap-0.5 cursor-pointer"
                        >
                          <Plus size={11} /> Add Item
                        </button>
                      )}
                    </div>

                    {transferItems.map((it, idx) => {
                      const matchedProd = products.find(
                        p => p.name.trim().toLowerCase() === (it.productName || '').trim().toLowerCase()
                      );
                      const availSrcQty = matchedProd?.id
                        ? calculateGodownStock(matchedProd.id, srcKey, vouchers, matchedProd.openingStock || 0, godowns)
                        : null;

                      return !isDone && !isCancelled ? (
                        <div key={idx} className="bg-white border border-slate-200 rounded-lg p-1.5 space-y-1">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              list="ai-assistant-products-list"
                              value={it.productName}
                              placeholder="Select / type Stock Item..."
                              onChange={(e) => {
                                const typed = e.target.value;
                                const mp = products.find(p => p.name.trim().toLowerCase() === typed.trim().toLowerCase());
                                patchTransferDraft({
                                  items: transferItems.map((row, rIdx) =>
                                    rIdx === idx
                                      ? {
                                          ...row,
                                          productName: typed,
                                          ...(mp
                                            ? {
                                                rate: Number(row.rate) > 0 ? row.rate : (mp.purchasePrice || mp.salesPrice || 0),
                                                unit: mp.unit || row.unit || 'Pcs'
                                              }
                                            : {})
                                        }
                                      : row
                                  )
                                });
                              }}
                              className="flex-1 min-w-0 px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] text-[11px]"
                            />
                            {transferItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => patchTransferDraft({ items: transferItems.filter((_, rIdx) => rIdx !== idx) })}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Remove item"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 font-mono text-[11px] flex-wrap">
                            <label className="text-[10px] text-slate-500">Qty</label>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={it.quantity}
                              onChange={(e) => {
                                const q = Math.max(0, Number(e.target.value) || 0);
                                patchTransferDraft({
                                  items: transferItems.map((row, rIdx) => (rIdx === idx ? { ...row, quantity: q } : row))
                                });
                              }}
                              className="w-14 px-1.5 py-0.5 border border-slate-300 rounded text-right bg-slate-50"
                            />
                            <label className="text-[10px] text-slate-500">Rate</label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={it.rate}
                              onChange={(e) => {
                                const r = Math.max(0, Number(e.target.value) || 0);
                                patchTransferDraft({
                                  items: transferItems.map((row, rIdx) => (rIdx === idx ? { ...row, rate: r } : row))
                                });
                              }}
                              className="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-right bg-slate-50"
                            />
                            {availSrcQty !== null && (
                              <span className="text-[10px] text-emerald-700 font-sans font-semibold">
                                Avail: {availSrcQty}
                              </span>
                            )}
                            <span className="ml-auto font-bold text-[#0f2942]">
                              {formatCurrencyUtil((Number(it.quantity) || 0) * (Number(it.rate) || 0), currencySymbol)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div key={idx} className="flex justify-between font-mono text-slate-700">
                          <span>
                            {it.productName} ({it.quantity} × {formatCurrencyUtil(it.rate, currencySymbol)})
                          </span>
                          <span className="font-bold">
                            {formatCurrencyUtil((Number(it.quantity) || 0) * (Number(it.rate) || 0), currencySymbol)}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-200/80">
                    <span className="text-[10px] text-slate-500 font-semibold">{srcName} → {dstName}</span>
                    <span className="font-mono font-extrabold text-[#0f2942]">
                      Value: {formatCurrencyUtil(transferTotal, currencySymbol)}
                    </span>
                  </div>
                </div>
              );
            })() : ['sales', 'sale', 'purchase', 'purchases', 'credit note', 'debit note', 'sales order', 'sale order', 'purchase order', 'receipt note', 'delivery note', 'rejection in', 'rejection out'].includes(String(plan.voucherDraft.voucherType || '').toLowerCase()) ? (() => {
              const draft = plan.voucherDraft!;
              const vtLow = String(draft.voucherType || '').toLowerCase();
              const isOrderCard = ['sales order', 'sale order', 'purchase order'].includes(vtLow);
              const isSalesCard = ['sales', 'sale', 'credit note', 'sales order', 'sale order', 'delivery note', 'rejection in'].includes(vtLow);
              const displayItems =
                Array.isArray(draft.items) && draft.items.length > 0
                  ? draft.items
                  : [{ productName: '', quantity: 1, rate: Number(draft.amount) || 0, unit: 'Pcs', gstRate: Number(draft.gstRate) || defaultTaxRate }];
              const itemsSubTotal = displayItems.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.rate) || 0) * (1 - (Number(it.discountPercent) || 0) / 100), 0);
              const gstPct = draft.withTax ? (Number(draft.gstRate) || defaultTaxRate) : 0;
              const estTax = draft.withTax
                ? displayItems.reduce((s, it) => {
                    const lineSub = (Number(it.quantity) || 0) * (Number(it.rate) || 0) * (1 - (Number(it.discountPercent) || 0) / 100);
                    const r = it.gstRate !== undefined ? Number(it.gstRate) : gstPct;
                    return s + (lineSub * r) / 100;
                  }, 0)
                : 0;
              const distinctItemRates = Array.from(
                new Set(
                  displayItems.map(it => (it.gstRate !== undefined ? Number(it.gstRate) : gstPct))
                )
              ).sort((a, b) => a - b);
              const estTotal = itemsSubTotal + estTax;

              const patchInvoiceItems = (nextItems: typeof displayItems) => {
                updateMessageStatus(msg.id, {
                  actionStatus: 'PENDING',
                  actionNote: undefined,
                  plan: {
                    ...plan,
                    voucherDraft: {
                      ...draft,
                      items: nextItems
                    }
                  }
                });
              };

              return (
                <div className="space-y-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Party:</span>
                    {!isDone && !isCancelled ? (
                      <input
                        type="text"
                        list="ai-assistant-ledgers-list"
                        value={draft.partyName ?? ''}
                        placeholder={isSalesCard ? 'Customer / Party Name' : 'Supplier / Party Name'}
                        onChange={(e) => {
                          updateMessageStatus(msg.id, {
                            actionStatus: 'PENDING',
                            actionNote: undefined,
                            plan: {
                              ...plan,
                              voucherDraft: { ...draft, partyName: e.target.value }
                            }
                          });
                        }}
                        className="flex-1 max-w-[205px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                      />
                    ) : (
                      <span className="font-semibold text-[#0f2942]">{draft.partyName || 'Cash'}</span>
                    )}
                  </div>

                  {isOrderCard && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold shrink-0">Order No:</span>
                      {!isDone && !isCancelled ? (
                        <input
                          type="text"
                          value={draft.orderNumber ?? ''}
                          placeholder={`Auto (${isSalesCard ? 'SO' : 'PO'})`}
                          onChange={(e) => {
                            updateMessageStatus(msg.id, {
                              actionStatus: 'PENDING',
                              actionNote: undefined,
                              plan: {
                                ...plan,
                                voucherDraft: { ...draft, orderNumber: e.target.value }
                              }
                            });
                          }}
                          className="flex-1 max-w-[205px] px-2 py-0.5 border border-slate-300 rounded font-mono font-semibold text-[#0f2942] bg-white text-xs"
                        />
                      ) : (
                        <span className="font-mono font-semibold text-[#0f2942]">{draft.orderNumber || 'Auto'}</span>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
                      <span>Stock Items ({displayItems.length})</span>
                      {!isDone && !isCancelled && (
                        <button
                          type="button"
                          onClick={() => patchInvoiceItems([...displayItems, { productName: '', quantity: 1, rate: 0, unit: 'Pcs', gstRate: gstPct || defaultTaxRate }])}
                          className="text-[#0f2942] hover:underline flex items-center gap-0.5 cursor-pointer"
                        >
                          <Plus size={11} /> Add Item
                        </button>
                      )}
                    </div>

                    {displayItems.map((it, idx) =>
                      !isDone && !isCancelled ? (
                        <div key={idx} className="bg-white border border-slate-200 rounded-lg p-1.5 space-y-1">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              list="ai-assistant-products-list"
                              value={it.productName}
                              placeholder="Select / type Stock Item..."
                              onChange={(e) => {
                                const typed = e.target.value;
                                const matchedProd = products.find(p => p.name.trim().toLowerCase() === typed.trim().toLowerCase());
                                const next = displayItems.map((row, rIdx) =>
                                  rIdx === idx
                                    ? {
                                        ...row,
                                        productName: typed,
                                        ...(matchedProd
                                          ? {
                                              rate: Number(row.rate) > 0 ? row.rate : (isSalesCard ? matchedProd.salesPrice : matchedProd.purchasePrice) || 0,
                                              unit: matchedProd.unit || row.unit || 'Pcs',
                                              gstRate: matchedProd.gstRate ?? row.gstRate
                                            }
                                          : {})
                                      }
                                    : row
                                );
                                patchInvoiceItems(next);
                              }}
                              className="flex-1 min-w-0 px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] text-[11px]"
                            />
                            {displayItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => patchInvoiceItems(displayItems.filter((_, rIdx) => rIdx !== idx))}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Remove item"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 font-mono text-[11px] flex-wrap">
                            <label className="text-[10px] text-slate-500">Qty</label>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={it.quantity}
                              onChange={(e) => {
                                const q = Math.max(0, Number(e.target.value) || 0);
                                patchInvoiceItems(displayItems.map((row, rIdx) => (rIdx === idx ? { ...row, quantity: q } : row)));
                              }}
                              className="w-14 px-1.5 py-0.5 border border-slate-300 rounded text-right bg-slate-50"
                            />
                            <label className="text-[10px] text-slate-500">Rate</label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={it.rate}
                              onChange={(e) => {
                                const r = Math.max(0, Number(e.target.value) || 0);
                                patchInvoiceItems(displayItems.map((row, rIdx) => (rIdx === idx ? { ...row, rate: r } : row)));
                              }}
                              className="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-right bg-slate-50"
                            />
                            {draft.withTax && (
                              <>
                                <label className="text-[10px] text-slate-500">GST%</label>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="any"
                                  value={it.gstRate !== undefined ? it.gstRate : gstPct}
                                  onChange={(e) => {
                                    const g = Math.max(0, Number(e.target.value) || 0);
                                    patchInvoiceItems(displayItems.map((row, rIdx) => (rIdx === idx ? { ...row, gstRate: g } : row)));
                                  }}
                                  className="w-12 px-1 py-0.5 border border-slate-300 rounded text-right bg-slate-50"
                                />
                              </>
                            )}
                            <span className="ml-auto font-bold text-[#0f2942]">
                              {formatCurrencyUtil((Number(it.quantity) || 0) * (Number(it.rate) || 0), currencySymbol)}
                            </span>
                          </div>
                          {(it.batchNumber || it.manufacturingDate || it.expiryDate) && (
                            <div className="flex items-center gap-1 flex-wrap text-[10px] font-mono text-slate-600 pt-0.5">
                              <input
                                type="text"
                                placeholder="Batch"
                                value={it.batchNumber || ''}
                                onChange={(e) => patchInvoiceItems(displayItems.map((row, rIdx) => (rIdx === idx ? { ...row, batchNumber: e.target.value } : row)))}
                                className="w-16 px-1 py-0.5 border border-slate-200 rounded bg-slate-50 text-[#0f2942]"
                              />
                              <input
                                type="date"
                                title="Mfg Date"
                                value={it.manufacturingDate || ''}
                                onChange={(e) => patchInvoiceItems(displayItems.map((row, rIdx) => (rIdx === idx ? { ...row, manufacturingDate: e.target.value } : row)))}
                                className="w-24 px-1 py-0.5 border border-slate-200 rounded bg-slate-50"
                              />
                              <input
                                type="date"
                                title="Exp Date"
                                value={it.expiryDate || ''}
                                onChange={(e) => patchInvoiceItems(displayItems.map((row, rIdx) => (rIdx === idx ? { ...row, expiryDate: e.target.value } : row)))}
                                className="w-24 px-1 py-0.5 border border-slate-200 rounded bg-slate-50"
                              />
                            </div>
                          )}
                        </div>
                      ) : (
                        <div key={idx} className="space-y-0.5 font-mono text-slate-700">
                          <div className="flex justify-between">
                            <span>
                              {it.productName} ({it.quantity} × {formatCurrencyUtil(it.rate, currencySymbol)}{draft.withTax ? ` · ${it.gstRate ?? gstPct}% GST` : ''})
                            </span>
                            <span className="font-bold">
                              {formatCurrencyUtil(it.quantity * it.rate, currencySymbol)}
                            </span>
                          </div>
                          {(it.batchNumber || it.manufacturingDate || it.expiryDate) && (
                            <div className="text-[10px] text-slate-500 pl-2">
                              {it.batchNumber ? `Batch: ${it.batchNumber}` : 'Batch'}
                              {it.manufacturingDate && ` · Mfg: ${it.manufacturingDate}`}
                              {it.expiryDate && ` · Exp: ${it.expiryDate}`}
                            </div>
                          )}
                        </div>
                      )
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
                    {!isDone && !isCancelled ? (
                      <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.withTax)}
                          onChange={(e) => {
                            updateMessageStatus(msg.id, {
                              actionStatus: 'PENDING',
                              actionNote: undefined,
                              plan: {
                                ...plan,
                                voucherDraft: {
                                  ...draft,
                                  withTax: e.target.checked,
                                  gstRate: draft.gstRate || defaultTaxRate
                                }
                              }
                            });
                          }}
                          className="accent-[#0f2942] cursor-pointer"
                        />
                        <span>GST</span>
                        {draft.withTax && distinctItemRates.length <= 1 && (
                          <input
                            type="number"
                            min="0"
                            max="100"
                            value={distinctItemRates[0] ?? draft.gstRate ?? defaultTaxRate}
                            onChange={(e) => {
                              const nextG = Math.max(0, Number(e.target.value) || 0);
                              updateMessageStatus(msg.id, {
                                actionStatus: 'PENDING',
                                actionNote: undefined,
                                plan: {
                                  ...plan,
                                  voucherDraft: {
                                    ...draft,
                                    gstRate: nextG,
                                    items: displayItems.map(row => ({ ...row, gstRate: nextG }))
                                  }
                                }
                              });
                            }}
                            className="w-12 px-1 py-0.5 border border-slate-300 rounded font-mono text-right bg-white text-[11px]"
                          />
                        )}
                        {draft.withTax && distinctItemRates.length <= 1 && <span>%</span>}
                        {draft.withTax && distinctItemRates.length > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-[#0f2942] font-mono text-[10px] font-bold">
                            Multi ({distinctItemRates.map(r => `${r}%`).join('+')})
                          </span>
                        )}
                      </label>
                    ) : (
                      <span className="text-[10px] text-emerald-700 font-semibold">
                        {draft.withTax
                          ? distinctItemRates.length > 1
                            ? `Multi-GST (${distinctItemRates.map(r => `${r}%`).join(' + ')})`
                            : `+ GST ${distinctItemRates[0] ?? draft.gstRate ?? defaultTaxRate}%`
                          : 'No GST'}
                      </span>
                    )}
                    <span className="font-mono font-extrabold text-[#0f2942]">
                      Total: {formatCurrencyUtil(estTotal, currencySymbol)}
                    </span>
                  </div>
                  {draft.withTax && (distinctItemRates.length > 1 || draft.useRateWiseLedgers) && (
                    <div className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                      Ledgers:{' '}
                      {distinctItemRates
                        .map(r => findRateMatchedLedger(ledgers, isSalesCard, r, activeCompany?.id)?.name || buildRateLedgerName(isSalesCard, r))
                        .join(', ')}
                    </div>
                  )}
                  {Array.isArray(draft.costCenterAllocations) && draft.costCenterAllocations.length > 0 && (
                    <div className="pt-1 border-t border-slate-200/80 space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
                        <span>Cost Center Allocations</span>
                        {!isDone && !isCancelled && (
                          <button
                            type="button"
                            onClick={() => {
                              const currentTotal = (draft.costCenterAllocations || []).reduce((s, a) => s + (Number(a.amount) || 0), 0);
                              const rem = Math.max(0, Number((itemsSubTotal - currentTotal).toFixed(2)));
                              updateMessageStatus(msg.id, {
                                actionStatus: 'PENDING',
                                actionNote: undefined,
                                plan: {
                                  ...plan,
                                  voucherDraft: {
                                    ...draft,
                                    costCenterAllocations: [...(draft.costCenterAllocations || []), { costCenterName: '', amount: rem }]
                                  }
                                }
                              });
                            }}
                            className="text-[#0f2942] hover:underline flex items-center gap-0.5 cursor-pointer"
                          >
                            <Plus size={11} /> Add
                          </button>
                        )}
                      </div>
                      {draft.costCenterAllocations.map((alloc, aIdx) =>
                        !isDone && !isCancelled ? (
                          <div key={aIdx} className="flex items-center gap-1">
                            <input
                              type="text"
                              list="ai-assistant-costcenters-list"
                              value={alloc.costCenterName}
                              placeholder="Cost Center..."
                              onChange={(e) => {
                                const next = (draft.costCenterAllocations || []).map((r, i) =>
                                  i === aIdx ? { ...r, costCenterName: e.target.value } : r
                                );
                                updateMessageStatus(msg.id, {
                                  actionStatus: 'PENDING',
                                  actionNote: undefined,
                                  plan: { ...plan, voucherDraft: { ...draft, costCenterAllocations: next } }
                                });
                              }}
                              className="flex-1 min-w-0 px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={alloc.amount}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                const next = (draft.costCenterAllocations || []).map((r, i) =>
                                  i === aIdx ? { ...r, amount: val } : r
                                );
                                updateMessageStatus(msg.id, {
                                  actionStatus: 'PENDING',
                                  actionNote: undefined,
                                  plan: { ...plan, voucherDraft: { ...draft, costCenterAllocations: next } }
                                });
                              }}
                              className="w-20 px-1.5 py-0.5 border border-slate-300 rounded font-mono text-right bg-white text-[11px]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = (draft.costCenterAllocations || []).filter((_, i) => i !== aIdx);
                                updateMessageStatus(msg.id, {
                                  actionStatus: 'PENDING',
                                  actionNote: undefined,
                                  plan: { ...plan, voucherDraft: { ...draft, costCenterAllocations: next } }
                                });
                              }}
                              className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        ) : (
                          <div key={aIdx} className="flex justify-between font-mono text-[10px] text-slate-700">
                            <span>{alloc.costCenterName}</span>
                            <span>{formatCurrencyUtil(Number(alloc.amount) || 0, currencySymbol)}</span>
                          </div>
                        )
                      )}
                    </div>
                  )}
                </div>
              );
            })() : plan.voucherDraft.journalLines && plan.voucherDraft.journalLines.length > 0 ? (
              <div className="space-y-1.5 text-[11px] font-mono">
                {plan.voucherDraft.journalLines.map((jl, idx) => (
                  <div key={idx} className="space-y-0.5">
                    <div className="flex justify-between">
                      <span>{jl.side} {jl.ledgerName}</span>
                      <span>{formatCurrencyUtil(jl.amount, currencySymbol)}</span>
                    </div>
                    {Array.isArray(jl.costCenterAllocations) && jl.costCenterAllocations.length > 0 && (
                      <div className="pl-3 text-[10px] text-slate-500 font-sans">
                        Cost Centers: {jl.costCenterAllocations.map(a => `${a.costCenterName} (${formatCurrencyUtil(a.amount, currencySymbol)})`).join(', ')}
                      </div>
                    )}
                  </div>
                ))}
                {Array.isArray(plan.voucherDraft.costCenterAllocations) && plan.voucherDraft.costCenterAllocations.length > 0 && (
                  <div className="pt-1 border-t border-slate-200/80 text-[10px] font-sans text-slate-600">
                    Cost Centers: {plan.voucherDraft.costCenterAllocations.map(a => `${a.costCenterName} (${formatCurrencyUtil(a.amount, currencySymbol)})`).join(', ')}
                  </div>
                )}
              </div>
            ) : (() => {
              const draft = plan.voucherDraft!;
              const normalAmt =
                Number(draft.amount) ||
                (Array.isArray(draft.items)
                  ? draft.items.reduce((s, it) => s + (Number(it.quantity) || 1) * (Number(it.rate) || 0), 0)
                  : 0);
              const ccAllocs = Array.isArray(draft.costCenterAllocations) ? draft.costCenterAllocations : [];
              const patchNormalCc = (nextAllocs: typeof ccAllocs) => {
                updateMessageStatus(msg.id, {
                  actionStatus: 'PENDING',
                  actionNote: undefined,
                  plan: {
                    ...plan,
                    voucherDraft: { ...draft, costCenterAllocations: nextAllocs }
                  }
                });
              };

              return (
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Account:</span>
                    {!isDone && !isCancelled ? (
                      <input
                        type="text"
                        list="ai-assistant-ledgers-list"
                        value={draft.accountName ?? 'Cash'}
                        onChange={(e) => {
                          updateMessageStatus(msg.id, {
                            actionStatus: 'PENDING',
                            actionNote: undefined,
                            plan: {
                              ...plan,
                              voucherDraft: { ...draft, accountName: e.target.value }
                            }
                          });
                        }}
                        className="flex-1 max-w-[190px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                      />
                    ) : (
                      <span className="font-semibold text-[#0f2942]">
                        {draft.accountName || 'Cash'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Particulars:</span>
                    {!isDone && !isCancelled ? (
                      <input
                        type="text"
                        list="ai-assistant-ledgers-list"
                        value={draft.counterpartyName ?? draft.partyName ?? draft.items?.[0]?.productName ?? ''}
                        placeholder="Ledger / Party Name"
                        onChange={(e) => {
                          updateMessageStatus(msg.id, {
                            actionStatus: 'PENDING',
                            actionNote: undefined,
                            plan: {
                              ...plan,
                              voucherDraft: { ...draft, counterpartyName: e.target.value }
                            }
                          });
                        }}
                        className="flex-1 max-w-[190px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                      />
                    ) : (
                      <span className="font-semibold text-[#0f2942]">
                        {draft.counterpartyName || draft.partyName || draft.items?.[0]?.productName || 'General'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="font-semibold shrink-0">Amount ({currencySymbol}):</span>
                    {!isDone && !isCancelled ? (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={normalAmt}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          updateMessageStatus(msg.id, {
                            actionStatus: 'PENDING',
                            actionNote: undefined,
                            plan: {
                              ...plan,
                              voucherDraft: { ...draft, amount: val }
                            }
                          });
                        }}
                        className="w-28 px-2 py-0.5 border border-slate-300 rounded font-mono font-bold text-[#0f2942] bg-white text-xs text-right"
                      />
                    ) : (
                      <span className="font-mono font-bold text-[#0f2942]">
                        {formatCurrencyUtil(normalAmt, currencySymbol)}
                      </span>
                    )}
                  </div>

                  {(ccAllocs.length > 0 || (!isDone && !isCancelled)) && (
                    <div className="pt-1 border-t border-slate-200/80 space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
                        <span>Cost Centers {ccAllocs.length > 0 ? `(${ccAllocs.length})` : '(Optional)'}</span>
                        {!isDone && !isCancelled && (
                          <button
                            type="button"
                            onClick={() => {
                              const allocated = ccAllocs.reduce((s, a) => s + (Number(a.amount) || 0), 0);
                              const rem = Math.max(0, Number((normalAmt - allocated).toFixed(2)));
                              patchNormalCc([...ccAllocs, { costCenterName: '', amount: rem }]);
                            }}
                            className="text-[#0f2942] hover:underline flex items-center gap-0.5 cursor-pointer"
                          >
                            <Plus size={11} /> Allocate
                          </button>
                        )}
                      </div>
                      {ccAllocs.map((alloc, aIdx) =>
                        !isDone && !isCancelled ? (
                          <div key={aIdx} className="flex items-center gap-1">
                            <input
                              type="text"
                              list="ai-assistant-costcenters-list"
                              value={alloc.costCenterName}
                              placeholder="Cost Center (e.g. Marketing)"
                              onChange={(e) => {
                                patchNormalCc(ccAllocs.map((r, i) => (i === aIdx ? { ...r, costCenterName: e.target.value } : r)));
                              }}
                              className="flex-1 min-w-0 px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={alloc.amount}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                patchNormalCc(ccAllocs.map((r, i) => (i === aIdx ? { ...r, amount: val } : r)));
                              }}
                              className="w-20 px-1.5 py-0.5 border border-slate-300 rounded font-mono text-right bg-white text-[11px]"
                            />
                            <button
                              type="button"
                              onClick={() => patchNormalCc(ccAllocs.filter((_, i) => i !== aIdx))}
                              className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Remove allocation"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        ) : (
                          <div key={aIdx} className="flex justify-between font-mono text-[10px] text-slate-700">
                            <span>{alloc.costCenterName}</span>
                            <span>{formatCurrencyUtil(Number(alloc.amount) || 0, currencySymbol)}</span>
                          </div>
                        )
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {plan.actionType === 'CREATE_COMPANY' && (() => {
          const cDraft = plan.companyDraft || {
            companyName: '',
            country: 'India',
            state: 'Gujarat',
            financialYear: '2025-26',
            gstNumber: '',
            phone: '',
            address: '',
            switchToCompany: true
          };
          const selectedCountry = cDraft.country || 'India';
          const countryStates = getCountryStates(selectedCountry);
          const patchCompany = (patch: Partial<typeof cDraft>) => {
            updateMessageStatus(msg.id, {
              actionStatus: 'PENDING',
              actionNote: undefined,
              plan: {
                ...plan,
                companyDraft: { ...cDraft, ...patch }
              }
            });
          };

          return (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 font-bold text-[#0f2942]">
                <Building2 size={13} /> New Company
              </div>
              {!isDone && !isCancelled ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Name:</span>
                    <input
                      type="text"
                      value={cDraft.companyName ?? ''}
                      placeholder="e.g. Shree Enterprises"
                      onChange={(e) => patchCompany({ companyName: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">Country</span>
                      <select
                        value={selectedCountry}
                        onChange={(e) => {
                          const nextCountry = e.target.value;
                          const taxInf = getCountryTaxInfo(nextCountry);
                          patchCompany({
                            country: nextCountry,
                            state: getCountryDefaultState(nextCountry),
                            defaultTaxRate: taxInf.defaultTaxRate
                          });
                        }}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                      >
                        {COUNTRIES.map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">State</span>
                      {countryStates.length > 0 ? (
                        <select
                          value={cDraft.state || getCountryDefaultState(selectedCountry)}
                          onChange={(e) => patchCompany({ state: e.target.value })}
                          className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                        >
                          {countryStates.map(s => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={cDraft.state ?? ''}
                          onChange={(e) => patchCompany({ state: e.target.value })}
                          className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-[11px]"
                        />
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">Financial Year</span>
                      <input
                        type="text"
                        value={cDraft.financialYear ?? '2025-26'}
                        placeholder="2025-26"
                        onChange={(e) => patchCompany({ financialYear: e.target.value })}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono text-[#0f2942] bg-white text-[11px]"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">GSTIN (Optional)</span>
                      <input
                        type="text"
                        value={cDraft.gstNumber ?? ''}
                        placeholder="24AAAAA0000A1Z5"
                        onChange={(e) => patchCompany({ gstNumber: e.target.value.toUpperCase() })}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono uppercase text-[#0f2942] bg-white text-[11px]"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-slate-700 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={cDraft.switchToCompany !== false}
                      onChange={(e) => patchCompany({ switchToCompany: e.target.checked })}
                      className="accent-[#0f2942] cursor-pointer"
                    />
                    <span>Switch to this company immediately</span>
                  </label>
                </div>
              ) : (
                <div className="text-[11px] text-slate-600">
                  <div className="font-bold text-[#0f2942]">{cDraft.companyName}</div>
                  <div>
                    {cDraft.state ? `${cDraft.state}, ` : ''}{cDraft.country || 'India'} · FY {cDraft.financialYear || '2025-26'}
                    {cDraft.gstNumber && <> · GSTIN: {cDraft.gstNumber}</>}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {plan.actionType === 'CREATE_BUDGET' && (() => {
          const fyYr = parseInt(String(activeCompany?.financialYear || '').split('-')[0], 10) || new Date().getFullYear();
          const bDraft = plan.budgetDraft || {
            budgetName: '',
            periodFrom: `${fyYr}-04-01`,
            periodTo: `${fyYr + 1}-03-31`,
            notes: '',
            groupAllocations: [{ targetName: 'Indirect Expenses', type: 'On Nett Transactions' as const, amount: 0 }],
            ledgerAllocations: [],
            costCenterAllocations: []
          };

          type AllocScope = 'group' | 'ledger' | 'costCenter';
          type UnifiedAllocRow = {
            scope: AllocScope;
            targetName: string;
            type: 'On Nett Transactions' | 'Closing Balance';
            amount: number;
          };

          const unifiedRows: UnifiedAllocRow[] = [
            ...(bDraft.groupAllocations || []).map(a => ({
              scope: 'group' as const,
              targetName: a.targetName || '',
              type: a.type === 'Closing Balance' ? 'Closing Balance' as const : 'On Nett Transactions' as const,
              amount: Number(a.amount) || 0
            })),
            ...(bDraft.ledgerAllocations || []).map(a => ({
              scope: 'ledger' as const,
              targetName: a.targetName || '',
              type: a.type === 'Closing Balance' ? 'Closing Balance' as const : 'On Nett Transactions' as const,
              amount: Number(a.amount) || 0
            })),
            ...(bDraft.costCenterAllocations || []).map(a => ({
              scope: 'costCenter' as const,
              targetName: a.targetName || '',
              type: a.type === 'Closing Balance' ? 'Closing Balance' as const : 'On Nett Transactions' as const,
              amount: Number(a.amount) || 0
            }))
          ];

          const patchBudget = (patch: Partial<typeof bDraft>) => {
            updateMessageStatus(msg.id, {
              actionStatus: 'PENDING',
              actionNote: undefined,
              plan: {
                ...plan,
                budgetDraft: { ...bDraft, ...patch }
              }
            });
          };

          const commitUnifiedRows = (rows: UnifiedAllocRow[]) => {
            patchBudget({
              groupAllocations: rows
                .filter(r => r.scope === 'group')
                .map(({ targetName, type, amount }) => ({ targetName, type, amount })),
              ledgerAllocations: rows
                .filter(r => r.scope === 'ledger')
                .map(({ targetName, type, amount }) => ({ targetName, type, amount })),
              costCenterAllocations: rows
                .filter(r => r.scope === 'costCenter')
                .map(({ targetName, type, amount }) => ({ targetName, type, amount }))
            });
          };

          const totalBudgeted = unifiedRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);

          return (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between font-bold text-[#0f2942]">
                <span className="flex items-center gap-1.5">
                  <Target size={13} /> New Budget
                </span>
                <span className="font-mono text-[11px]">
                  {formatCurrencyUtil(totalBudgeted, currencySymbol)}
                </span>
              </div>

              {!isDone && !isCancelled ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Name:</span>
                    <input
                      type="text"
                      value={bDraft.budgetName ?? ''}
                      placeholder="e.g. Annual Operating Budget"
                      onChange={(e) => patchBudget({ budgetName: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">From</span>
                      <input
                        type="date"
                        value={bDraft.periodFrom || `${fyYr}-04-01`}
                        onChange={(e) => patchBudget({ periodFrom: e.target.value })}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono text-[#0f2942] bg-white text-[11px]"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-600 block mb-0.5">To</span>
                      <input
                        type="date"
                        value={bDraft.periodTo || `${fyYr + 1}-03-31`}
                        onChange={(e) => patchBudget({ periodTo: e.target.value })}
                        className="w-full px-1.5 py-0.5 border border-slate-300 rounded font-mono text-[#0f2942] bg-white text-[11px]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1 pt-1 border-t border-slate-200/80">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
                      <span>Allocations ({unifiedRows.length})</span>
                      <button
                        type="button"
                        onClick={() =>
                          commitUnifiedRows([
                            ...unifiedRows,
                            { scope: 'ledger', targetName: '', type: 'On Nett Transactions', amount: 0 }
                          ])
                        }
                        className="text-[#0f2942] hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus size={11} /> Add Row
                      </button>
                    </div>
                    {unifiedRows.map((row, rIdx) => {
                      const listId =
                        row.scope === 'group'
                          ? 'ai-assistant-groups-list'
                          : row.scope === 'costCenter'
                            ? 'ai-assistant-costcenters-list'
                            : 'ai-assistant-ledgers-list';
                      return (
                        <div key={rIdx} className="bg-white border border-slate-200 rounded-lg p-1.5 space-y-1">
                          <div className="flex items-center gap-1">
                            <select
                              value={row.scope}
                              onChange={(e) => {
                                const nextScope = e.target.value as AllocScope;
                                commitUnifiedRows(
                                  unifiedRows.map((r, i) => (i === rIdx ? { ...r, scope: nextScope } : r))
                                );
                              }}
                              className="px-1 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-slate-50 text-[10px]"
                            >
                              <option value="group">Group</option>
                              <option value="ledger">Ledger</option>
                              <option value="costCenter">Cost Ctr</option>
                            </select>
                            <input
                              type="text"
                              list={listId}
                              value={row.targetName}
                              placeholder={
                                row.scope === 'group'
                                  ? 'Account Group'
                                  : row.scope === 'costCenter'
                                    ? 'Cost Centre'
                                    : 'Ledger Name'
                              }
                              onChange={(e) =>
                                commitUnifiedRows(
                                  unifiedRows.map((r, i) => (i === rIdx ? { ...r, targetName: e.target.value } : r))
                                )
                              }
                              className="flex-1 min-w-0 px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] text-[11px]"
                            />
                            {unifiedRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => commitUnifiedRows(unifiedRows.filter((_, i) => i !== rIdx))}
                                className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Remove allocation"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <select
                              value={row.type}
                              onChange={(e) => {
                                const nextType = e.target.value as 'On Nett Transactions' | 'Closing Balance';
                                commitUnifiedRows(
                                  unifiedRows.map((r, i) => (i === rIdx ? { ...r, type: nextType } : r))
                                );
                              }}
                              className="flex-1 px-1.5 py-0.5 border border-slate-300 rounded text-slate-700 bg-white text-[10px]"
                            >
                              <option value="On Nett Transactions">On Nett Transactions</option>
                              <option value="Closing Balance">Closing Balance</option>
                            </select>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={row.amount}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                commitUnifiedRows(
                                  unifiedRows.map((r, i) => (i === rIdx ? { ...r, amount: val } : r))
                                );
                              }}
                              className="w-24 px-1.5 py-0.5 border border-slate-300 rounded font-mono font-bold text-right bg-white text-[11px]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <div className="font-bold text-[#0f2942]">{bDraft.budgetName}</div>
                  <div className="font-mono text-[10px]">
                    {bDraft.periodFrom} to {bDraft.periodTo}
                  </div>
                  {unifiedRows.map((r, idx) => (
                    <div key={idx} className="flex justify-between font-mono text-[10px] text-slate-700">
                      <span>
                        [{r.scope === 'group' ? 'Group' : r.scope === 'costCenter' ? 'CC' : 'Ledger'}] {r.targetName}
                      </span>
                      <span>{formatCurrencyUtil(Number(r.amount) || 0, currencySymbol)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {plan.actionType === 'CREATE_SCENARIO' && (() => {
          const sDraft = plan.scenarioDraft || {
            scenarioName: '',
            includeActuals: true,
            includeVoucherTypes: ['Optional', 'Memorandum', 'Reversing Journal'],
            excludeVoucherTypes: [],
            notes: ''
          };

          const provisionalOptions = [
            'Optional',
            'Post-Dated',
            'Memorandum',
            'Reversing Journal',
            'Sales Order',
            'Purchase Order'
          ];
          const excludeOptions = [
            'Sales',
            'Purchase',
            'Payment',
            'Receipt',
            'Journal',
            'Contra',
            'Credit Note',
            'Debit Note'
          ];

          const selectedIncludes = Array.isArray(sDraft.includeVoucherTypes) ? sDraft.includeVoucherTypes : [];
          const selectedExcludes = Array.isArray(sDraft.excludeVoucherTypes) ? sDraft.excludeVoucherTypes : [];

          const patchScenario = (patch: Partial<typeof sDraft>) => {
            updateMessageStatus(msg.id, {
              actionStatus: 'PENDING',
              actionNote: undefined,
              plan: {
                ...plan,
                scenarioDraft: { ...sDraft, ...patch }
              }
            });
          };

          const toggleInclude = (key: string) => {
            const next = selectedIncludes.includes(key)
              ? selectedIncludes.filter(k => k !== key)
              : [...selectedIncludes, key];
            patchScenario({ includeVoucherTypes: next });
          };

          const toggleExclude = (key: string) => {
            const next = selectedExcludes.includes(key)
              ? selectedExcludes.filter(k => k !== key)
              : [...selectedExcludes, key];
            patchScenario({ excludeVoucherTypes: next });
          };

          return (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between font-bold text-[#0f2942]">
                <span className="flex items-center gap-1.5">
                  <GitBranch size={13} /> New Scenario Projection
                </span>
                {isDone && (
                  <button
                    type="button"
                    onClick={() => {
                      navigate('/budgets?tab=scenarios');
                      setIsOpen(false);
                    }}
                    className="text-[10px] font-bold text-[#0f2942] hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    Open <ExternalLink size={10} />
                  </button>
                )}
              </div>

              {!isDone && !isCancelled ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Name:</span>
                    <input
                      type="text"
                      value={sDraft.scenarioName ?? ''}
                      placeholder="e.g. Provisional Q4 Forecast"
                      onChange={(e) => patchScenario({ scenarioName: e.target.value })}
                      className="flex-1 max-w-[190px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={sDraft.includeActuals !== false}
                      onChange={(e) => patchScenario({ includeActuals: e.target.checked })}
                      className="accent-[#0f2942] cursor-pointer"
                    />
                    <span>Include Actual posted vouchers</span>
                  </label>

                  <div className="pt-1 border-t border-slate-200/80 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Include Provisional</span>
                    <div className="grid grid-cols-2 gap-1">
                      {provisionalOptions.map(opt => (
                        <label
                          key={opt}
                          className="flex items-center gap-1 text-[10px] font-medium text-slate-700 cursor-pointer bg-white border border-slate-200 rounded px-1.5 py-0.5"
                        >
                          <input
                            type="checkbox"
                            checked={selectedIncludes.includes(opt)}
                            onChange={() => toggleInclude(opt)}
                            className="accent-[#0f2942] cursor-pointer"
                          />
                          <span className="truncate">{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="pt-1 border-t border-slate-200/80 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Exclude Vouchers (Optional)</span>
                    <div className="grid grid-cols-2 gap-1">
                      {excludeOptions.map(opt => (
                        <label
                          key={opt}
                          className="flex items-center gap-1 text-[10px] font-medium text-slate-700 cursor-pointer bg-white border border-slate-200 rounded px-1.5 py-0.5"
                        >
                          <input
                            type="checkbox"
                            checked={selectedExcludes.includes(opt)}
                            onChange={() => toggleExclude(opt)}
                            className="accent-rose-600 cursor-pointer"
                          />
                          <span className="truncate">{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="font-semibold shrink-0">Notes:</span>
                    <input
                      type="text"
                      value={sDraft.notes ?? ''}
                      placeholder="Optional note"
                      onChange={(e) => patchScenario({ notes: e.target.value })}
                      className="flex-1 max-w-[190px] px-2 py-0.5 border border-slate-300 rounded text-slate-700 bg-white text-[11px]"
                    />
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <div className="font-bold text-[#0f2942]">{sDraft.scenarioName}</div>
                  <div>
                    Actuals: <span className="font-semibold text-slate-800">{sDraft.includeActuals !== false ? 'Included' : 'Excluded'}</span>
                  </div>
                  {selectedIncludes.length > 0 && (
                    <div>Include: <span className="font-semibold text-slate-800">{selectedIncludes.join(', ')}</span></div>
                  )}
                  {selectedExcludes.length > 0 && (
                    <div>Exclude: <span className="font-semibold text-rose-700">{selectedExcludes.join(', ')}</span></div>
                  )}
                  {sDraft.notes && <div>Notes: {sDraft.notes}</div>}
                </div>
              )}
            </div>
          );
        })()}

        {plan.actionType === 'CREATE_LEDGER' && plan.ledgerDraft && (
          <>
            <div className="flex items-center gap-1.5 font-bold text-[#0f2942]">
              <BookOpen size={13} /> New Ledger: {plan.ledgerDraft.ledgerName}
            </div>
            <div className="text-[11px] text-slate-600">
              Group: <span className="font-semibold text-slate-800">{plan.ledgerDraft.ledgerGroup}</span>
              {Number(plan.ledgerDraft.openingBalance) > 0 && (
                <> · Opening: {formatCurrencyUtil(Number(plan.ledgerDraft.openingBalance), currencySymbol)} ({plan.ledgerDraft.balanceType || 'Dr'})</>
              )}
            </div>
          </>
        )}

        {plan.actionType === 'CREATE_PRODUCT' && (() => {
          const pDraft = plan.productDraft || {
            productName: '',
            stockGroup: 'Primary',
            unit: 'Pcs',
            openingStock: 0,
            purchasePrice: 0,
            salesPrice: 0,
            gstRate: defaultTaxRate
          };
          const patchProduct = (patch: Partial<typeof pDraft>) => {
            updateMessageStatus(msg.id, {
              actionStatus: 'PENDING',
              actionNote: undefined,
              plan: {
                ...plan,
                productDraft: { ...pDraft, ...patch }
              }
            });
          };
          return (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 font-bold text-[#0f2942]">
                <Package size={13} /> New Stock Item{pDraft.productName ? `: ${pDraft.productName}` : ''}
              </div>
              {!isDone && !isCancelled && (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold shrink-0 text-slate-700">Item Name:</span>
                  <input
                    type="text"
                    value={pDraft.productName ?? ''}
                    placeholder="Enter stock item name"
                    onChange={(e) => patchProduct({ productName: e.target.value })}
                    className="flex-1 max-w-[190px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                  />
                </div>
              )}
              <div className="text-[11px] text-slate-600 space-y-0.5">
                <div>Group: {pDraft.stockGroup || 'Primary'} · Unit: {pDraft.unit || 'Pcs'} · GST: {pDraft.gstRate ?? defaultTaxRate}%</div>
                <div className="font-mono">
                  Buy: {formatCurrencyUtil(Number(pDraft.purchasePrice) || 0, currencySymbol)} · Sell: {formatCurrencyUtil(Number(pDraft.salesPrice) || 0, currencySymbol)}
                </div>
                {Array.isArray(pDraft.openingBatches) && pDraft.openingBatches.length > 0 && (
                  <div className="text-[10px] font-mono text-slate-600 pt-0.5 space-y-0.5">
                    {pDraft.openingBatches.map((b, bIdx) => (
                      <div key={bIdx}>
                        Batch: {b.batchNumber} ({b.quantity}){b.manufacturingDate ? ` · Mfg: ${b.manufacturingDate}` : ''}{b.expiryDate ? ` · Exp: ${b.expiryDate}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {plan.actionType === 'CREATE_GODOWN' && (() => {
          const gDraft = plan.godownDraft || { godownName: '', alias: '', parentGodown: 'Primary', address: '' };
          const patchGodown = (patch: Partial<typeof gDraft>) => {
            updateMessageStatus(msg.id, {
              actionStatus: 'PENDING',
              actionNote: undefined,
              plan: {
                ...plan,
                godownDraft: { ...gDraft, ...patch }
              }
            });
          };

          return (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 font-bold text-[#0f2942]">
                <Package size={13} /> New Godown
              </div>
              {!isDone && !isCancelled ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Name:</span>
                    <input
                      type="text"
                      value={gDraft.godownName ?? ''}
                      placeholder="e.g. Surat Warehouse"
                      onChange={(e) => patchGodown({ godownName: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Under:</span>
                    <select
                      value={gDraft.parentGodown || 'Primary'}
                      onChange={(e) => patchGodown({ parentGodown: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                    >
                      <option value="Primary">Primary</option>
                      {godowns.map(g => (
                        <option key={g.id || g.name} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Alias:</span>
                    <input
                      type="text"
                      value={gDraft.alias ?? ''}
                      placeholder="Optional short code"
                      onChange={(e) => patchGodown({ alias: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-medium text-slate-700 bg-white text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Address:</span>
                    <input
                      type="text"
                      value={gDraft.address ?? ''}
                      placeholder="Optional address"
                      onChange={(e) => patchGodown({ address: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-medium text-slate-700 bg-white text-xs"
                    />
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-600">
                  <div className="font-bold text-[#0f2942]">{gDraft.godownName}</div>
                  <div>
                    Parent: <span className="font-semibold text-slate-800">{gDraft.parentGodown || 'Primary'}</span>
                    {gDraft.alias && <> · Alias: {gDraft.alias}</>}
                    {gDraft.address && <> · Address: {gDraft.address}</>}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {plan.actionType === 'CREATE_COST_CENTER' && (() => {
          const ccDraft = plan.costCenterDraft || { costCenterName: '', categoryName: '' };
          const patchCc = (patch: Partial<typeof ccDraft>) => {
            updateMessageStatus(msg.id, {
              actionStatus: 'PENDING',
              actionNote: undefined,
              plan: {
                ...plan,
                costCenterDraft: { ...ccDraft, ...patch }
              }
            });
          };

          return (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 font-bold text-[#0f2942]">
                <Package size={13} /> New Cost Center
              </div>
              {!isDone && !isCancelled ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Name:</span>
                    <input
                      type="text"
                      value={ccDraft.costCenterName ?? ''}
                      placeholder="e.g. Marketing Dept / Site A"
                      onChange={(e) => patchCc({ costCenterName: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-semibold text-[#0f2942] bg-white text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">Category:</span>
                    <input
                      type="text"
                      value={ccDraft.categoryName ?? ''}
                      placeholder="Optional (e.g. Departments)"
                      onChange={(e) => patchCc({ categoryName: e.target.value })}
                      className="flex-1 max-w-[195px] px-2 py-0.5 border border-slate-300 rounded font-medium text-slate-700 bg-white text-xs"
                    />
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-600">
                  <div className="font-bold text-[#0f2942]">{ccDraft.costCenterName}</div>
                  {ccDraft.categoryName && (
                    <div>Category: <span className="font-semibold text-slate-800">{ccDraft.categoryName}</span></div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {plan.actionType === 'DELETE_VOUCHER' && plan.deleteTarget && (
          <>
            <div className="flex items-center gap-1.5 font-bold text-rose-700">
              <AlertTriangle size={14} /> Delete #{plan.deleteTarget.voucherNumber} ({plan.deleteTarget.voucherType})
            </div>
            <div className="text-[11px] font-mono">
              {plan.deleteTarget.date} · {plan.deleteTarget.partyName} ·{' '}
              {formatCurrencyUtil(Number(plan.deleteTarget.totalAmount) || 0, currencySymbol)}
            </div>
          </>
        )}

        {plan.actionType === 'BATCH_ACTIONS' && Array.isArray(plan.batchActions) && (
          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between font-bold text-[#0f2942]">
              <span className="flex items-center gap-1.5">
                <Sparkles size={13} className="text-amber-600" />
                Batch Actions ({plan.batchActions.length})
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                {isExecuting ? 'Auto-running...' : isDone ? 'Completed' : 'Ready'}
              </span>
            </div>
            <div className="max-h-44 overflow-y-auto space-y-1 pr-0.5">
              {plan.batchActions.map((bItem, bIdx) => {
                const res = msg.batchResults?.[bIdx];
                const label =
                  res?.label ||
                  bItem.summary ||
                  bItem.companyDraft?.companyName ||
                  bItem.budgetDraft?.budgetName ||
                  bItem.scenarioDraft?.scenarioName ||
                  bItem.ledgerDraft?.ledgerName ||
                  bItem.productDraft?.productName ||
                  bItem.godownDraft?.godownName ||
                  bItem.costCenterDraft?.costCenterName ||
                  (bItem.voucherDraft
                    ? `${bItem.voucherDraft.voucherType} · ${bItem.voucherDraft.partyName || bItem.voucherDraft.counterpartyName || ''} ${bItem.voucherDraft.amount ? formatCurrencyUtil(Number(bItem.voucherDraft.amount), currencySymbol) : ''}`
                    : bItem.actionType);
                const shortType = bItem.actionType.replace('CREATE_', '');
                return (
                  <div
                    key={bIdx}
                    className="bg-white border border-slate-200 rounded-lg px-2 py-1 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                        {shortType}
                      </span>
                      <span className="truncate font-medium text-[#0f2942]">{label}</span>
                    </div>
                    <span className="shrink-0">
                      {res?.status === 'DONE' ? (
                        <Check size={12} className="text-emerald-600" />
                      ) : res?.status === 'SKIPPED' ? (
                        <span className="text-[9px] font-bold text-amber-600">SKIP</span>
                      ) : res?.status === 'ERROR' ? (
                        <AlertTriangle size={12} className="text-rose-600" />
                      ) : isExecuting && !res ? (
                        <Loader2 size={11} className="animate-spin text-slate-400" />
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {msg.actionNote && (
          <div className={`text-[11px] font-bold ${msg.actionStatus === 'ERROR' ? 'text-rose-700' : 'text-emerald-700'}`}>
            {msg.actionNote}
          </div>
        )}

        {isDone && msg.resultDestination && (
          <button
            type="button"
            onClick={() => openDestinationInApp(msg.resultDestination!)}
            className="w-full py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <span>Open {msg.resultDestination.label}</span>
            <ExternalLink size={12} />
          </button>
        )}

        {!isDone && !isCancelled && (
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => executePlan(msg.id, plan)}
              className={`flex-1 py-1.5 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                isDelete
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-[#0f2942] hover:bg-[#163d66] text-amber-300'
              }`}
            >
              {isExecuting ? (
                <Loader2 size={13} className="animate-spin" />
              ) : isDelete ? (
                <Trash2 size={13} />
              ) : (
                <Check size={13} />
              )}
              <span>{isExecuting ? 'Working...' : isDelete ? 'Confirm Delete' : 'Confirm & Save'}</span>
            </button>
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => updateMessageStatus(msg.id, { actionStatus: 'CANCELLED', actionNote: 'Cancelled.' })}
              className="py-1.5 px-3 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    );
  };

  if (!authService.getUser() && !isDemoMode() && !isElectronEnvironment()) return null;

  return (
    <>
      {/* Floating Assistant Trigger Button (hidden on Dashboard & Reports where it sits in header) */}
      {!isOpen && location.pathname !== '/' && location.pathname !== '/dashboard' && location.pathname !== '/reports' && (
        <button
          type="button"
          data-tour="ai-assistant"
          data-keep-color="true"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-5 right-5 z-[90] bg-[#0c2038] hover:bg-[#163357] text-teal-300 px-4 py-2.5 rounded-xl shadow-lg border border-teal-400/35 flex items-center gap-2 font-semibold text-xs transition-all cursor-pointer print:hidden"
          title="Open Smart Assistant (Alt+A)"
        >
          <Sparkles size={15} />
          <span>AI Assistant</span>
        </button>
      )}

      {/* Drawer Panel */}
      {isOpen && (
        <div
          data-global-modal="true"
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDraggingFile) setIsDraggingFile(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setIsDraggingFile(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFile(false);
            const droppedFile = e.dataTransfer?.files?.[0];
            if (droppedFile) handleFileSelected(droppedFile);
          }}
          className="fixed bottom-5 right-4 z-[95] w-[420px] max-w-[calc(100vw-24px)] h-[590px] max-h-[82vh] bg-white dark:bg-[#0f1f33] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col overflow-hidden print:hidden"
        >
          {isDraggingFile && (
            <div className="absolute inset-0 z-30 bg-[#0c2038]/85 backdrop-blur-xs flex flex-col items-center justify-center text-white p-6 text-center pointer-events-none">
              <Paperclip size={34} className="text-teal-300 mb-2" />
              <p className="text-sm font-bold text-teal-300">Drop File to Attach</p>
              <p className="text-xs text-slate-200 mt-1">Bill Photo, PDF, GST Card, Excel or CSV</p>
            </div>
          )}

          {/* Header */}
          <div className="bg-gradient-to-r from-[#0c2038] via-[#112d4e] to-[#0f4c5c] px-4 py-3 flex items-center justify-between text-white shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-1.5 rounded-lg bg-teal-500/20 border border-teal-400/30 text-teal-300 shrink-0">
                <Bot size={18} />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">Smart Accounting Assistant</h3>
                <p className="text-[11px] text-slate-300 truncate">
                  {activeCompany?.name || 'No Company Selected'} · Voice, Text &amp; File Upload
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 hover:text-white cursor-pointer"
              title="Close"
            >
              <X size={18} />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50/70">
            {messages.length === 0 && (
              <div className="space-y-3 py-2">
                <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-700 leading-relaxed">
                  Type, speak, or **attach a Bill Photo / PDF / Excel / CSV file** — I can create **Vouchers**, **Ledgers**, **Stock Items**, **Reports**, and account summaries for you.
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                    Try Examples:
                  </p>
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendInstruction({ text: q })}
                      className="w-full text-left px-3 py-2 bg-white hover:bg-blue-50 border border-slate-200 rounded-lg text-xs font-medium text-[#0f2942] transition-colors cursor-pointer flex items-center justify-between"
                    >
                      <span className="truncate">{q}</span>
                      <ArrowRight size={12} className="shrink-0 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map(msg => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed shadow-2xs ${
                    msg.role === 'user'
                      ? 'bg-[#0f2942] text-white'
                      : 'bg-white border border-slate-200 text-slate-800'
                  }`}
                >
                  {msg.role === 'user' && msg.attachmentName && (
                    <div className="mb-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/15 text-amber-200 text-[10px] font-semibold max-w-full">
                      {msg.attachmentKind === 'image' ? <ImageIcon size={11} /> : <FileText size={11} />}
                      <span className="truncate max-w-[200px]">{msg.attachmentName}</span>
                    </div>
                  )}
                  {msg.role === 'assistant' ? (
                    <div className="prose prose-xs max-w-none prose-p:my-1 prose-ul:my-1 prose-li:my-0.5">
                      <Markdown>{msg.text}</Markdown>
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                  )}
                  {msg.role === 'assistant' && renderActionCard(msg)}
                </div>
              </div>
            ))}

            {isLoading && (
              <div className="flex items-start">
                <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-600 flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin text-[#0f2942]" />
                  <span>Soch raha hoon...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Pending File Attachment Preview */}
          {pendingAttachment && (
            <div className="bg-amber-50/90 border-t border-amber-200 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-[#0f2942] text-amber-300 flex items-center justify-center shrink-0">
                  {pendingAttachment.kind === 'image' ? <ImageIcon size={14} /> : <FileText size={14} />}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-[#0f2942] truncate">{pendingAttachment.fileName}</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] text-slate-500 uppercase font-semibold">
                      {pendingAttachment.kind} · {pendingAttachment.sizeLabel}
                    </span>
                    <label className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoExecuteFileActions}
                        onChange={(e) => setAutoExecuteFileActions(e.target.checked)}
                        className="accent-emerald-700 cursor-pointer"
                      />
                      <span>Auto-save entries</span>
                    </label>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingAttachment(null)}
                className="p-1 rounded-md hover:bg-amber-200/70 text-slate-600 cursor-pointer shrink-0"
                title="Remove file"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Input Bar */}
          <form
            onSubmit={handleSubmitText}
            className="bg-white border-t border-slate-200 p-2.5 flex items-center gap-1.5 shrink-0"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,.xlsx,.xls,.csv,.txt"
              className="hidden"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                e.target.value = '';
                handleFileSelected(chosen);
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading || isRecording || isPreparingFile}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0f2942] transition-all cursor-pointer shrink-0 disabled:opacity-40"
              title="Attach File (Bill Photo, PDF, Excel, CSV)"
            >
              {isPreparingFile ? <Loader2 size={16} className="animate-spin" /> : <Paperclip size={16} />}
            </button>

            <button
              type="button"
              onClick={() => (isRecording ? stopRecording(true) : startRecording())}
              disabled={isLoading || isPreparingFile}
              className={`p-2 rounded-xl transition-all cursor-pointer shrink-0 ${
                isRecording
                  ? 'bg-rose-600 text-white animate-pulse'
                  : 'bg-slate-100 hover:bg-slate-200 text-[#0f2942]'
              }`}
              title={isRecording ? 'Stop Voice Recording' : 'Speak Instruction (Any Language)'}
            >
              {isRecording ? <Square size={16} /> : <Mic size={16} />}
            </button>

            <input
              ref={inputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isLoading || isRecording}
              placeholder={
                isRecording
                  ? 'Listening... tap stop when done'
                  : pendingAttachment
                    ? 'Optional instruction (e.g. Create a Purchase entry)...'
                    : 'Type, attach file, or tap Mic...'
              }
              className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-xl text-xs outline-none focus:border-[#0f2942] bg-slate-50 focus:bg-white"
            />

            <button
              type="submit"
              disabled={(!inputText.trim() && !pendingAttachment) || isLoading || isRecording || isPreparingFile}
              className="p-2 rounded-xl bg-[#0f2942] hover:bg-[#163d66] text-amber-300 disabled:opacity-40 cursor-pointer shrink-0"
              title="Send"
            >
              <Send size={16} />
            </button>
          </form>
          <datalist id="ai-assistant-products-list">
            {products.map(p => (
              <option key={p.id || p.name} value={p.name} />
            ))}
          </datalist>
          <datalist id="ai-assistant-ledgers-list">
            {ledgers.map(l => (
              <option key={l.id || l.name} value={l.name} />
            ))}
          </datalist>
          <datalist id="ai-assistant-godowns-list">
            <option value="Main Location" />
            {godowns.map(g => (
              <option key={g.id || g.name} value={g.name} />
            ))}
          </datalist>
          <datalist id="ai-assistant-costcenters-list">
            {costCenters.map(cc => (
              <option key={cc.id || cc.name} value={cc.name} />
            ))}
          </datalist>
          <datalist id="ai-assistant-groups-list">
            {TALLY_GROUPS.map(g => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>
      )}
    </>
  );
}
