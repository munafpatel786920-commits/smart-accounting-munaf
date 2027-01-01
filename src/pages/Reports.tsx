import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, orderBy, where, doc, updateDoc, increment, deleteDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Voucher, Ledger, Product, Company, Budget, Scenario, GroupMaster } from '../types';
import { formatCurrency as formatCurrencyUtil, formatBalance as formatBalanceUtil } from '../lib/utils';
import {
  updateBalances,
  calculateGodownStock,
  calculateProductStocks,
  normalizeGodownKey,
  isNonPostingVoucher,
  calculateBudgetVarianceRows,
  calculateLedgerBalances,
  calculateFinancialSummary,
  calculateScenarioLedgerBalances,
  getScenarioEffectiveVouchers,
  syncLocalProductStocks,
  getAffectedProductIdsFromVoucher,
  cleanupOrphanedStockItemsAndGroups
} from '../lib/voucherUtils';
import { FileText, Download, Printer, Package, TrendingUp, TrendingDown, Landmark, Building2, Calendar, MapPin, X, Trash2, Pencil, MessageCircle, Sparkles, Loader2, Bot, Target, GitBranch, ArrowRight, Activity, ArrowLeft, Layers, ChevronRight, Upload, QrCode, Bell, Search } from 'lucide-react';
import { getProductBarcode, matchesProductSearch } from '../lib/barcodeUtils';
import { toast } from 'sonner';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import Markdown from 'react-markdown';
import { getGroupCategory } from '../constants';
import { useCompany } from '../contexts/CompanyContext';
import { getFinancialInsights } from '../services/geminiService';
import { dataService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import ProductSummaryModal from '../components/ProductSummaryModal';
import VoucherPrint from '../components/VoucherPrint';
import BankStatementScannerModal from '../components/BankStatementScannerModal';
import WhatsAppStatementModal from '../components/WhatsAppStatementModal';
import EInvoiceEwayModal from '../components/EInvoiceEwayModal';
import PaymentRemindersModal from '../components/PaymentRemindersModal';
import AuditTrailPanel from '../components/AuditTrailPanel';
import { recordVoucherAudit } from '../lib/auditLog';
import { computePartyAgeingAlerts, loadReminderRules } from '../lib/paymentReminders';
import Gstr2bReconciliationPanel from '../components/Gstr2bReconciliationPanel';
import {
  buildGstr1Json,
  buildGstr3bJson,
  downloadGstrJson,
  getFilingPeriod,
} from '../lib/gstrReturns';
import {
  drawPdfLetterhead,
  applyPdfPageFooters,
  formatPdfCurrency,
  formatPdfBalance,
  triggerScopedPrint,
  getCompanySafeCurrencySymbol,
} from '../lib/printUtils';

const getLocalDateString = () => {
  const tzoffset = (new Date()).getTimezoneOffset() * 60000;
  return (new Date(Date.now() - tzoffset)).toISOString().split('T')[0];
};

export default function Reports() {
  const { t } = useTranslation();
  const { activeCompany } = useCompany();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);
  const [costCenters, setCostCenters] = useState<any[]>([]);
  const [costCategories, setCostCategories] = useState<any[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [customGroups, setCustomGroups] = useState<GroupMaster[]>([]);
  const [stockGroups, setStockGroups] = useState<any[]>([]);

  const handleDeleteVoucher = (voucher: Voucher) => {
    setVoucherToDelete(voucher);
    setIsDeleteModalOpen(true);
  };

  const handleEditVoucher = (voucher: Voucher) => {
    if (!voucher?.id) return;
    setSelectedSummaryVoucher(null);
    const params = new URLSearchParams(searchParams);
    params.set('type', reportType);
    params.set('from', dateRange.from);
    params.set('to', dateRange.to);
    if (reportType === 'LEDGER' && selectedLedgerId) {
      params.set('ledgerId', selectedLedgerId);
    }
    navigate('/vouchers', {
      state: {
        editVoucherId: voucher.id,
        editVoucherData: voucher,
        returnTo: `/reports?${params.toString()}`
      }
    });
  };

  const confirmDelete = async () => {
    if (!voucherToDelete) return;
    try {
      const remainingVouchers = vouchers.filter(v => v.id !== voucherToDelete.id);
      const affectedProductIds = getAffectedProductIdsFromVoucher(voucherToDelete);

      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.deleteDocument('vouchers', voucherToDelete.id);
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
        await updateBalances(db, voucherToDelete, -1);
        await deleteDoc(doc(db, 'vouchers', voucherToDelete.id));
        await cleanupOrphanedStockItemsAndGroups({
          affectedProductIds,
          products,
          remainingVouchers,
          stockGroups,
          deleteProductFn: (pid) => deleteDoc(doc(db, 'products', pid)),
          deleteStockGroupFn: (gid) => deleteDoc(doc(db, 'stockGroups', gid))
        });
      }
      await recordVoucherAudit({
        companyId: activeCompany?.id,
        action: 'DELETE',
        voucherId: voucherToDelete.id!,
        oldVoucher: voucherToDelete,
        newVoucher: null,
        ledgers,
      });
      toast.success('Voucher deleted successfully');
      setIsDeleteModalOpen(false);
      setVoucherToDelete(null);
    } catch (error: any) {
      console.error('Error deleting voucher:', error);
      toast.error('Failed to delete voucher: ' + error.message);
    }
  };
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [voucherToDelete, setVoucherToDelete] = useState<Voucher | null>(null);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiInsights, setAiInsights] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [reportType, setReportType] = useState<'PL' | 'BS' | 'GST' | 'STOCK' | 'STOCK_MOVEMENT' | 'GODOWN_SUMMARY' | 'DAYBOOK' | 'LEDGER' | 'CASH_BOOK' | 'BANK_BOOK' | 'SALES_REGISTER' | 'PURCHASE_REGISTER' | 'OUTSTANDING' | 'TRIAL_BALANCE' | 'CASH_FLOW' | 'FUND_FLOW' | 'BRS' | 'COST_CENTER' | 'POS_REGISTER' | 'BUDGET_VARIANCE' | 'SCENARIO_REPORT' | 'RATIO_ANALYSIS' | 'AUDIT_TRAIL'>((searchParams.get('type') as any) || 'DAYBOOK');
  const [selectedLedgerId, setSelectedLedgerId] = useState<string>(searchParams.get('ledgerId') || '');
  const [selectedCashLedgerId, setSelectedCashLedgerId] = useState<string>('ALL');
  const [registerViewMode, setRegisterViewMode] = useState<'VOUCHERS' | 'MONTHLY'>('VOUCHERS');
  const [registerPartyFilter, setRegisterPartyFilter] = useState<string>('ALL');
  const [stockMovementTab, setStockMovementTab] = useState<'MOVEMENT' | 'PROFITABILITY'>('MOVEMENT');
  const [selectedCostCenterId, setSelectedCostCenterId] = useState<string>('all');
  const [selectedCostCategoryId, setSelectedCostCategoryId] = useState<string>('all');
  const [selectedGodownId, setSelectedGodownId] = useState<string>('all');
  const [selectedStockGroup, setSelectedStockGroup] = useState<string>('ALL');
  const [stockSearchTerm, setStockSearchTerm] = useState<string>('');
  const [stockSummaryViewMode, setStockSummaryViewMode] = useState<'GROUP' | 'ITEM' | 'BILL'>('GROUP');
  const [stockSummaryDetailed, setStockSummaryDetailed] = useState<boolean>(false);
  const [stockShowOpening, setStockShowOpening] = useState<boolean>(false);
  const [stockShowInOut, setStockShowInOut] = useState<boolean>(false);
  const [stockShowRates, setStockShowRates] = useState<boolean>(true);
  const [stockShowZero, setStockShowZero] = useState<boolean>(true);
  const [stockShowConfig, setStockShowConfig] = useState<boolean>(false);
  const [stockShowHsnSku, setStockShowHsnSku] = useState<boolean>(false);
  const [stockBillTypeFilter, setStockBillTypeFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [stockBillUseDateFilter, setStockBillUseDateFilter] = useState<boolean>(false);
  const stockSummaryVisibleRef = React.useRef<any[]>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>(searchParams.get('budgetId') || '');
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(searchParams.get('scenarioId') || '');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [outstandingType, setOutstandingType] = useState<'RECEIVABLES' | 'PAYABLES'>(searchParams.get('sub') === 'PAYABLES' ? 'PAYABLES' : 'RECEIVABLES');
  const [showOutstandingAging, setShowOutstandingAging] = useState(false);
  const [gstSubTab, setGstSubTab] = useState<'OVERVIEW' | 'GSTR1' | 'GSTR3B' | 'GSTR2B' | 'HSN_SUMMARY' | 'OTHER_TAXES'>('OVERVIEW');
  const [hsnSupplyScope, setHsnSupplyScope] = useState<'OUTWARD' | 'INWARD'>('OUTWARD');
  const [selectedBankLedgerId, setSelectedBankLedgerId] = useState<string>('');
  const [brsClearedDates, setBrsClearedDates] = useState<Record<string, string>>({});
  const [brsFilter, setBrsFilter] = useState<'ALL' | 'CLEARED' | 'UNCLEARED'>('ALL');
  const [isBankScannerOpen, setIsBankScannerOpen] = useState(false);
  const [showInterestCalc, setShowInterestCalc] = useState(false);
  const [interestRate, setInterestRate] = useState(12);
  const [interestGraceDays, setInterestGraceDays] = useState(0);
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState(false);
  const [whatsAppTargetLedger, setWhatsAppTargetLedger] = useState<Ledger | null>(null);
  const [dateRange, setDateRange] = useState({
    from: searchParams.get('from') || getLocalDateString(),
    to: searchParams.get('to') || getLocalDateString()
  });

  const applyDatePreset = (preset: 'TODAY' | 'THIS_MONTH' | 'LAST_MONTH' | 'FULL_FY' | 'ALL') => {
    const today = getLocalDateString();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');

    if (preset === 'TODAY') {
      setDateRange({ from: today, to: today });
    } else if (preset === 'THIS_MONTH') {
      setDateRange({ from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, to: today });
    } else if (preset === 'LAST_MONTH') {
      const firstLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastLastMonth = new Date(now.getFullYear(), now.getMonth(), 0);
      setDateRange({
        from: `${firstLastMonth.getFullYear()}-${pad(firstLastMonth.getMonth() + 1)}-01`,
        to: `${lastLastMonth.getFullYear()}-${pad(lastLastMonth.getMonth() + 1)}-${pad(lastLastMonth.getDate())}`
      });
    } else if (preset === 'FULL_FY') {
      const fyStr = activeCompany?.financialYear || '';
      const match = fyStr.match(/(\d{4})\D+(\d{2,4})/);
      if (match) {
        const startYear = Number(match[1]);
        const endYearRaw = match[2];
        const endYear = endYearRaw.length === 2 ? Number(String(startYear).slice(0, 2) + endYearRaw) : Number(endYearRaw);
        setDateRange({ from: `${startYear}-04-01`, to: `${endYear}-03-31` });
      } else {
        const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
        setDateRange({ from: `${fyStartYear}-04-01`, to: `${fyStartYear + 1}-03-31` });
      }
    } else if (preset === 'ALL') {
      setDateRange({ from: '2000-01-01', to: '2099-12-31' });
    }
  };
  const [selectedSummaryProduct, setSelectedSummaryProduct] = useState<Product | null>(null);
  const [selectedSummaryVoucher, setSelectedSummaryVoucher] = useState<Voucher | null>(null);
  const [einvoiceVoucher, setEinvoiceVoucher] = useState<Voucher | null>(null);

  // Reset reportType if corresponding features are toggled off
  useEffect(() => {
    if (activeCompany) {
      if (activeCompany.enableGodowns === false && reportType === 'GODOWN_SUMMARY') {
        setReportType('DAYBOOK');
      }
      if (activeCompany.enableCostCenters === false && reportType === 'COST_CENTER') {
        setReportType('DAYBOOK');
      }
      if (activeCompany.enableBudgetsAndScenarios === false && (reportType === 'BUDGET_VARIANCE' || reportType === 'SCENARIO_REPORT')) {
        setReportType('DAYBOOK');
      }
    }
  }, [activeCompany?.enableGodowns, activeCompany?.enableCostCenters, activeCompany?.enableBudgetsAndScenarios, reportType]);

  // Load BRS cleared dates on activeCompany change
  useEffect(() => {
    if (activeCompany?.id) {
      const stored = localStorage.getItem(`smartacc_brs_${activeCompany.id}`);
      if (stored) {
        try {
          setBrsClearedDates(JSON.parse(stored));
        } catch (e) {
          setBrsClearedDates({});
        }
      } else {
        setBrsClearedDates({});
      }
    }
  }, [activeCompany?.id]);

  const handleUpdateBrsClearedDate = (voucherId: string, clearingDate: string) => {
    const updated = { ...brsClearedDates, [voucherId]: clearingDate };
    setBrsClearedDates(updated);
    if (activeCompany?.id) {
      localStorage.setItem(`smartacc_brs_${activeCompany.id}`, JSON.stringify(updated));
    }
    toast.success('Bank clearance date updated');
  };

  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribeV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (fetchedVouchers) => {
        fetchedVouchers.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setVouchers(fetchedVouchers);
        setError(null);
      },
      (error: any) => {
        const errStr = String(error?.message || error || '');
        if (
          error?.code === 'permission-denied' ||
          errStr.includes('insufficient permissions') ||
          errStr.includes('INTERNAL ASSERTION FAILED') ||
          errStr.includes('ca9') ||
          errStr.includes('b815')
        ) {
          return;
        }
        console.error('Reports: Error fetching vouchers:', error);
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

    const unsubscribeL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (ledgerData) => setLedgers(ledgerData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching ledgers:', error);
      }
    );

    const unsubscribeP = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (productData) => setProducts(productData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching products:', error);
      }
    );

    const unsubscribeG = dataService.onSnapshotCollection<any>(
      'godowns',
      conditions,
      (godownData) => setGodowns(godownData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching godowns:', error);
      }
    );

    const unsubscribeCC = dataService.onSnapshotCollection<any>(
      'costCenters',
      conditions,
      (ccData) => setCostCenters(ccData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching costCenters:', error);
      }
    );

    const unsubscribeCat = dataService.onSnapshotCollection<any>(
      'costCategories',
      conditions,
      (catData) => setCostCategories(catData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching costCategories:', error);
      }
    );

    const unsubscribeBudgets = dataService.onSnapshotCollection<Budget>(
      'budgets',
      conditions,
      (budgetData) => setBudgets(budgetData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching budgets:', error);
      }
    );

    const unsubscribeScenarios = dataService.onSnapshotCollection<Scenario>(
      'scenarios',
      conditions,
      (scenarioData) => setScenarios(scenarioData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching scenarios:', error);
      }
    );

    const unsubscribeGroups = dataService.onSnapshotCollection<GroupMaster>(
      'groups',
      conditions,
      (groupData) => setCustomGroups(groupData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching groups:', error);
      }
    );

    const unsubscribeStockGroups = dataService.onSnapshotCollection<any>(
      'stockGroups',
      conditions,
      (groupData) => setStockGroups(groupData),
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Reports: Error fetching stockGroups:', error);
      }
    );

    return () => {
      unsubscribeV();
      unsubscribeL();
      unsubscribeP();
      unsubscribeG();
      unsubscribeCC();
      unsubscribeCat();
      unsubscribeBudgets();
      unsubscribeScenarios();
      unsubscribeGroups();
      unsubscribeStockGroups();
    };
  }, [activeCompany?.id]);

  useEffect(() => {
    const type = searchParams.get('type') as any;
    const sub = searchParams.get('sub');
    const ledgerId = searchParams.get('ledgerId');
    const budgetId = searchParams.get('budgetId');
    const scenarioId = searchParams.get('scenarioId');
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    if (type) setReportType(type);
    if (sub === 'PAYABLES' || sub === 'RECEIVABLES') setOutstandingType(sub);
    if (ledgerId) setSelectedLedgerId(ledgerId);
    if (budgetId) setSelectedBudgetId(budgetId);
    if (scenarioId) setSelectedScenarioId(scenarioId);
    if (fromParam || toParam) {
      setDateRange(prev => ({
        from: fromParam || prev.from,
        to: toParam || prev.to,
      }));
    }
  }, [searchParams]);

  const reportTypes: ('DAYBOOK' | 'CASH_BOOK' | 'BANK_BOOK' | 'LEDGER' | 'TRIAL_BALANCE' | 'PL' | 'BS' | 'OUTSTANDING' | 'SALES_REGISTER' | 'PURCHASE_REGISTER' | 'GST' | 'STOCK' | 'STOCK_MOVEMENT' | 'GODOWN_SUMMARY' | 'CASH_FLOW' | 'FUND_FLOW' | 'BRS' | 'COST_CENTER' | 'POS_REGISTER' | 'BUDGET_VARIANCE' | 'SCENARIO_REPORT' | 'RATIO_ANALYSIS' | 'AUDIT_TRAIL')[] = ['DAYBOOK', 'CASH_BOOK', 'BANK_BOOK', 'LEDGER', 'TRIAL_BALANCE', 'PL', 'BS', 'OUTSTANDING', 'SALES_REGISTER', 'PURCHASE_REGISTER', 'GST', 'STOCK', 'STOCK_MOVEMENT', 'GODOWN_SUMMARY', 'CASH_FLOW', 'FUND_FLOW', 'BRS', 'COST_CENTER', 'POS_REGISTER', 'BUDGET_VARIANCE', 'SCENARIO_REPORT', 'RATIO_ANALYSIS', 'AUDIT_TRAIL'];

  const calculatedProductStocks = React.useMemo(
    () => calculateProductStocks(products, vouchers, godowns),
    [products, vouchers, godowns]
  );

  const resolveProductStockGroup = React.useCallback((product: Product): string => {
    const raw = (product.stockGroup || '').trim();
    if (!raw) return 'Primary';
    const matched = stockGroups.find(
      (sg: any) => sg.id === raw || (sg.name || '').trim().toLowerCase() === raw.toLowerCase()
    );
    return matched?.name?.trim() || raw;
  }, [stockGroups]);

  const availableStockGroupNames = React.useMemo(() => {
    const groupSet = new Set<string>(['Primary']);
    stockGroups.forEach((sg: any) => {
      if (sg?.name?.trim()) groupSet.add(sg.name.trim());
    });
    products.forEach((p) => {
      groupSet.add(resolveProductStockGroup(p));
    });
    const list = Array.from(groupSet);
    return list.sort((a, b) => {
      if (a === 'Primary') return -1;
      if (b === 'Primary') return 1;
      return a.localeCompare(b);
    });
  }, [stockGroups, products, resolveProductStockGroup]);

  const displayStockGroupNames = React.useMemo(() => {
    return availableStockGroupNames.filter(groupName =>
      products.some(p => resolveProductStockGroup(p) === groupName)
    );
  }, [availableStockGroupNames, products, resolveProductStockGroup]);

  const filteredStockProducts = React.useMemo(() => {
    return products.filter(p => {
      const matchesGroup = selectedStockGroup === 'ALL' || resolveProductStockGroup(p) === selectedStockGroup;
      if (!matchesGroup) return false;
      if (!stockSearchTerm.trim()) return true;
      return matchesProductSearch(p, stockSearchTerm, [resolveProductStockGroup(p)]);
    });
  }, [products, selectedStockGroup, stockSearchTerm, resolveProductStockGroup]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-global-modal="true"]')) return;
        if (selectedSummaryVoucher) {
          e.preventDefault();
          setSelectedSummaryVoucher(null);
          return;
        }
        if (isDeleteModalOpen) {
          e.preventDefault();
          setIsDeleteModalOpen(false);
          return;
        }
        if (isAiModalOpen) {
          e.preventDefault();
          setIsAiModalOpen(false);
          return;
        }
        if (selectedSummaryProduct) {
          e.preventDefault();
          setSelectedSummaryProduct(null);
          return;
        }
        if (reportType === 'STOCK' && stockShowConfig) {
          e.preventDefault();
          setStockShowConfig(false);
          return;
        }
        if (reportType === 'STOCK' && selectedStockGroup !== 'ALL') {
          e.preventDefault();
          setSelectedStockGroup('ALL');
          setSelectedIndex(0);
          return;
        }
        e.preventDefault();
        if (window.history.length > 1) {
          window.history.back();
        } else {
          window.location.href = '/';
        }
        return;
      }

      if (reportType === 'STOCK' && !selectedSummaryProduct && !document.querySelector('[data-global-modal="true"]')) {
        if (e.altKey && e.key === 'F1') {
          e.preventDefault();
          setStockSummaryDetailed(prev => !prev);
          setSelectedIndex(0);
          return;
        }
        if (e.key === 'F5' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setStockSummaryViewMode(prev => (prev === 'GROUP' ? 'ITEM' : 'GROUP'));
          setSelectedIndex(0);
          return;
        }
        if (e.key === 'F6' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setStockSummaryViewMode(prev => (prev === 'BILL' ? 'GROUP' : 'BILL'));
          setSelectedIndex(0);
          return;
        }
        if (e.key === 'F7' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setStockShowInOut(prev => !prev);
          return;
        }
        if (e.key === 'F8' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setStockShowOpening(prev => !prev);
          return;
        }
        if (e.key === 'F12' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setStockShowConfig(prev => !prev);
          return;
        }
      }

      const currentReportVouchers = reportType === 'DAYBOOK' 
        ? vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to)
        : reportType === 'LEDGER'
        ? vouchers.filter(v => (v.ledgerId === selectedLedgerId || v.salesPurchaseLedgerId === selectedLedgerId || v.debitLedgerId === selectedLedgerId || v.creditLedgerId === selectedLedgerId || v.items?.some(i => i.ledgerId === selectedLedgerId)) && v.date >= dateRange.from && v.date <= dateRange.to)
        : [];
      
      const itemsCount = reportType === 'STOCK'
        ? stockSummaryVisibleRef.current.length
        : currentReportVouchers.length;

      if (e.key === 'ArrowDown' && !['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) {
        if (reportType === 'STOCK') e.preventDefault();
        setSelectedIndex(prev => {
          const next = Math.min(prev + 1, Math.max(0, itemsCount - 1));
          if (reportType === 'STOCK') {
            requestAnimationFrame(() => {
              document.querySelector(`[data-stock-row-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
            });
          }
          return next;
        });
      } else if (e.key === 'ArrowUp' && !['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) {
        if (reportType === 'STOCK') e.preventDefault();
        setSelectedIndex(prev => {
          const next = Math.max(prev - 1, 0);
          if (reportType === 'STOCK') {
            requestAnimationFrame(() => {
              document.querySelector(`[data-stock-row-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
            });
          }
          return next;
        });
      } else if (e.key === 'Enter' && reportType === 'STOCK' && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes((e.target as HTMLElement).tagName)) {
        const activeRow = stockSummaryVisibleRef.current[selectedIndex];
        if (activeRow) {
          e.preventDefault();
          if (activeRow.kind === 'group') {
            setSelectedStockGroup(activeRow.groupName);
            setSelectedIndex(0);
          } else if (activeRow.kind === 'bill' && activeRow.voucher) {
            setSelectedSummaryVoucher(activeRow.voucher);
          } else if (activeRow.kind === 'item' && activeRow.product) {
            setSelectedSummaryProduct(activeRow.product);
          } else if (activeRow.kind === 'bill-item-header' && activeRow.product) {
            setSelectedSummaryProduct(activeRow.product);
          }
        }
      } else if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrint();
      } else if (e.key === 'ArrowRight' && !['INPUT', 'SELECT'].includes((e.target as HTMLElement).tagName)) {
        const currentIndex = reportTypes.indexOf(reportType);
        const nextIndex = (currentIndex + 1) % reportTypes.length;
        setReportType(reportTypes[nextIndex]);
        setSelectedIndex(0);
      } else if (e.key === 'ArrowLeft' && !['INPUT', 'SELECT'].includes((e.target as HTMLElement).tagName)) {
        const currentIndex = reportTypes.indexOf(reportType);
        const prevIndex = (currentIndex - 1 + reportTypes.length) % reportTypes.length;
        setReportType(reportTypes[prevIndex]);
        setSelectedIndex(0);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [reportType, vouchers, products, dateRange, selectedLedgerId, selectedSummaryVoucher, selectedSummaryProduct, selectedStockGroup, displayStockGroupNames, filteredStockProducts, selectedIndex, isDeleteModalOpen, isAiModalOpen, stockShowConfig, stockSummaryDetailed, stockSummaryViewMode, stockShowInOut, stockShowOpening]);

  const canonicalGodownList = React.useMemo(() => {
    const entries: Array<{ id: string; name: string }> = [{ id: 'Main Location', name: 'Main Location' }];
    const seen = new Set<string>(['Main Location']);
    godowns.forEach(g => {
      const key = normalizeGodownKey(g.id, godowns);
      if (!seen.has(key)) {
        seen.add(key);
        entries.push({ id: key, name: g.name || key });
      }
    });
    return entries;
  }, [godowns]);

  const getStockStats = (productId: string) => {
    let inwards = 0;
    let outwards = 0;
    const product = products.find(p => p.id === productId);
    const runningGodown: Record<string, number> = {
      'Main Location': Number(product?.openingStock) || 0
    };

    const sorted = [...vouchers].sort(
      (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || '')
    );

    sorted.forEach(v => {
      if (isNonPostingVoucher(v)) return;
      const type = (v.type || '').trim();
      const canSkip = ['Sales', 'Purchase'].includes(type);
      const isSkippedByNote = v.skipStockUpdate === true && canSkip;

      if (type === 'Manufacturing Journal') {
        if (v.manufacturedProductId === productId) {
          const mQty = Number(v.manufacturedQuantity) || 0;
          const destKey = normalizeGodownKey(v.manufacturedGodownId, godowns);
          runningGodown[destKey] = (runningGodown[destKey] || 0) + mQty;
          inwards += mQty;
        }
        if (v.items) {
          v.items.forEach(item => {
            if (item.productId === productId) {
              const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
              const srcKey = normalizeGodownKey(item.godownId, godowns);
              runningGodown[srcKey] = (runningGodown[srcKey] || 0) - qty;
              outwards += qty;
            }
          });
        }
        return;
      }

      const isItemVoucher =
        v.mode === 'Invoice' ||
        (v.mode !== 'Double Entry' &&
          v.mode !== 'Normal' &&
          Array.isArray(v.items) &&
          v.items.length > 0 &&
          ['Sales', 'Purchase', 'Sales Return', 'Purchase Return', 'Credit Note', 'Debit Note', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Physical Stock'].includes(type));

      if (isItemVoucher && v.items) {
        v.items.forEach(item => {
          if (item.productId === productId && !isSkippedByNote) {
            const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
            const srcKey = normalizeGodownKey(item.godownId, godowns);
            if (type === 'Purchase' || type === 'Sales Return' || type === 'Credit Note' || type === 'Receipt Note' || type === 'Rejection In') {
              runningGodown[srcKey] = (runningGodown[srcKey] || 0) + qty;
              inwards += qty;
            } else if (type === 'Sales' || type === 'Purchase Return' || type === 'Debit Note' || type === 'Delivery Note' || type === 'Rejection Out') {
              runningGodown[srcKey] = (runningGodown[srcKey] || 0) - qty;
              outwards += qty;
            } else if (type === 'Stock Journal') {
              const dstKey = normalizeGodownKey(item.destinationGodownId, godowns);
              runningGodown[srcKey] = (runningGodown[srcKey] || 0) - qty;
              runningGodown[dstKey] = (runningGodown[dstKey] || 0) + qty;
            } else if (type === 'Physical Stock') {
              const bookBefore = runningGodown[srcKey] || 0;
              const diff = qty - bookBefore;
              runningGodown[srcKey] = qty;
              if (diff > 0) inwards += diff;
              else if (diff < 0) outwards += Math.abs(diff);
            }
          }
        });
      }
    });

    return { inwards, outwards };
  };

  // Build unified Tally Prime Stock Summary rows & grand totals
  const stockSummaryModel = React.useMemo(() => {
    const buildItemRow = (p: Product, groupName: string, isNested: boolean) => {
      const { inwards, outwards } = getStockStats(p.id!);
      const openingQty = Number(p.openingStock) || 0;
      const rate = Number(p.purchasePrice) || 0;
      const closingQty = (p.id && calculatedProductStocks[p.id] !== undefined)
        ? calculatedProductStocks[p.id]
        : (Number(p.stockQuantity) || 0);
      return {
        kind: 'item' as const,
        key: `item:${groupName}:${p.id}`,
        product: p,
        groupName,
        isNested,
        unit: p.unit || '',
        openingQty,
        openingValue: openingQty * rate,
        inwardsQty: inwards,
        outwardsQty: outwards,
        closingQty,
        rate,
        closingValue: closingQty * rate,
      };
    };

    const isGroupView = stockSummaryViewMode === 'GROUP' && selectedStockGroup === 'ALL' && !stockSearchTerm.trim();
    const rows: Array<
      | {
          kind: 'group';
          key: string;
          groupName: string;
          itemCount: number;
          unitLabel: string;
          openingQty: number;
          openingValue: number;
          inwardsQty: number;
          outwardsQty: number;
          closingQty: number;
          closingValue: number;
          avgRate: number;
        }
      | ReturnType<typeof buildItemRow>
    > = [];

    let totalOpeningValue = 0;
    let totalClosingValue = 0;
    let totalClosingQty = 0;
    let totalInwardsQty = 0;
    let totalOutwardsQty = 0;
    let totalOpeningQty = 0;
    let totalItemsCount = 0;
    const allUnits = new Set<string>();

    if (isGroupView) {
      displayStockGroupNames.forEach((groupName) => {
        const rawItems = products
          .filter((p) => resolveProductStockGroup(p) === groupName)
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        const itemRows = rawItems
          .map((p) => buildItemRow(p, groupName, true))
          .filter((it) => stockShowZero || it.openingQty !== 0 || it.inwardsQty !== 0 || it.outwardsQty !== 0 || it.closingQty !== 0);

        if (itemRows.length === 0) return;

        const gUnits = new Set<string>();
        let gOpeningQty = 0;
        let gOpeningVal = 0;
        let gInQty = 0;
        let gOutQty = 0;
        let gCloseQty = 0;
        let gCloseVal = 0;

        itemRows.forEach((it) => {
          gOpeningQty += it.openingQty;
          gOpeningVal += it.openingValue;
          gInQty += it.inwardsQty;
          gOutQty += it.outwardsQty;
          gCloseQty += it.closingQty;
          gCloseVal += it.closingValue;
          if (it.unit) {
            gUnits.add(it.unit);
            allUnits.add(it.unit);
          }
        });

        totalOpeningQty += gOpeningQty;
        totalOpeningValue += gOpeningVal;
        totalInwardsQty += gInQty;
        totalOutwardsQty += gOutQty;
        totalClosingQty += gCloseQty;
        totalClosingValue += gCloseVal;
        totalItemsCount += itemRows.length;

        rows.push({
          kind: 'group',
          key: `group:${groupName}`,
          groupName,
          itemCount: itemRows.length,
          unitLabel: gUnits.size === 1 ? Array.from(gUnits)[0] : '',
          openingQty: gOpeningQty,
          openingValue: gOpeningVal,
          inwardsQty: gInQty,
          outwardsQty: gOutQty,
          closingQty: gCloseQty,
          closingValue: gCloseVal,
          avgRate: gCloseQty !== 0 ? gCloseVal / gCloseQty : 0,
        });

        if (stockSummaryDetailed) {
          itemRows.forEach((it) => rows.push(it));
        }
      });
    } else {
      const flatItems = [...filteredStockProducts]
        .sort((a, b) => resolveProductStockGroup(a).localeCompare(resolveProductStockGroup(b)) || (a.name || '').localeCompare(b.name || ''))
        .map((p) => buildItemRow(p, resolveProductStockGroup(p), false))
        .filter((it) => stockShowZero || it.openingQty !== 0 || it.inwardsQty !== 0 || it.outwardsQty !== 0 || it.closingQty !== 0);

      flatItems.forEach((it) => {
        totalOpeningQty += it.openingQty;
        totalOpeningValue += it.openingValue;
        totalInwardsQty += it.inwardsQty;
        totalOutwardsQty += it.outwardsQty;
        totalClosingQty += it.closingQty;
        totalClosingValue += it.closingValue;
        if (it.unit) allUnits.add(it.unit);
        rows.push(it);
      });
      totalItemsCount = flatItems.length;
    }

    // Build Bill-wise Stock Summary model (exact per-item running closing balance)
    const billProductMap = new Map<string, Product>();
    products.forEach((p) => {
      if (p.id) billProductMap.set(p.id, p);
    });
    const ledgerNameMap = new Map<string, string>();
    ledgers.forEach((l: any) => {
      if (l.id) ledgerNameMap.set(l.id, l.name || '');
    });

    const runningItemQty: Record<string, number> = {};
    const runningItemGodownQty: Record<string, Record<string, number>> = {};
    products.forEach((p) => {
      if (!p.id) return;
      const openQ = Number(p.openingStock) || 0;
      runningItemQty[p.id] = openQ;
      runningItemGodownQty[p.id] = { 'Main Location': openQ };
    });

    const sortedStockVouchers = [...vouchers].sort(
      (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || '')
    );

    const searchQ = stockSearchTerm.trim().toLowerCase();
    const allBillEntries: Array<{
      kind: 'bill';
      key: string;
      voucher: Voucher;
      product: Product;
      groupName: string;
      date: string;
      voucherType: string;
      voucherNumber: string;
      partyName: string;
      godownName: string;
      flowType: 'IN' | 'OUT' | 'TRANSFER';
      inQty: number;
      inRate: number;
      inValue: number;
      outQty: number;
      outRate: number;
      outValue: number;
      closingQty: number;
      closingValue: number;
      unit: string;
    }> = [];

    const pushBillEntry = (
      v: Voucher,
      product: Product,
      flowType: 'IN' | 'OUT' | 'TRANSFER',
      qty: number,
      rate: number,
      amount: number,
      partyName: string,
      godownName: string,
      lineIdx: number
    ) => {
      if (!product.id) return;
      const groupName = resolveProductStockGroup(product);
      if (selectedStockGroup !== 'ALL' && groupName !== selectedStockGroup) return;

      const closingQty = runningItemQty[product.id] ?? (Number(product.openingStock) || 0);
      const valRate = Number(product.purchasePrice) || rate || 0;
      const closingValue = closingQty * valRate;

      if (stockBillUseDateFilter && (v.date < dateRange.from || v.date > dateRange.to)) return;
      if (stockBillTypeFilter === 'IN' && flowType !== 'IN') return;
      if (stockBillTypeFilter === 'OUT' && flowType !== 'OUT') return;

      if (searchQ) {
        const matchesProd = matchesProductSearch(product, stockSearchTerm, [groupName]);
        const matchesBill =
          (v.voucherNumber || '').toLowerCase().includes(searchQ) ||
          (v.type || '').toLowerCase().includes(searchQ) ||
          (partyName || '').toLowerCase().includes(searchQ) ||
          (v.referenceOrderNo || '').toLowerCase().includes(searchQ);
        if (!matchesProd && !matchesBill) return;
      }

      allBillEntries.push({
        kind: 'bill',
        key: `bill:${v.id || v.voucherNumber}:${product.id}:${lineIdx}`,
        voucher: v,
        product,
        groupName,
        date: v.date || '',
        voucherType: (v.type || '').trim(),
        voucherNumber: v.voucherNumber || v.referenceOrderNo || '-',
        partyName,
        godownName,
        flowType,
        inQty: flowType === 'IN' ? qty : 0,
        inRate: flowType === 'IN' ? rate : 0,
        inValue: flowType === 'IN' ? amount : 0,
        outQty: flowType === 'OUT' ? qty : 0,
        outRate: flowType === 'OUT' ? rate : 0,
        outValue: flowType === 'OUT' ? amount : 0,
        closingQty,
        closingValue,
        unit: product.unit || '',
      });
    };

    sortedStockVouchers.forEach((v) => {
      if (isNonPostingVoucher(v)) return;
      const type = (v.type || '').trim();
      const canSkip = ['Sales', 'Purchase'].includes(type);
      const isSkippedByNote = v.skipStockUpdate === true && canSkip;
      const partyId = v.ledgerId || v.debitLedgerId || v.creditLedgerId || '';
      const basePartyName = (partyId && ledgerNameMap.get(partyId)) || 'Cash / Direct';

      if (type === 'Manufacturing Journal') {
        if (v.manufacturedProductId && billProductMap.has(v.manufacturedProductId)) {
          const mp = billProductMap.get(v.manufacturedProductId)!;
          const mQty = Number(v.manufacturedQuantity) || 0;
          const destKey = normalizeGodownKey(v.manufacturedGodownId, godowns);
          const gName = destKey === 'Main Location' ? 'Main Location' : godowns.find((g) => g.id === destKey)?.name || destKey;
          runningItemQty[mp.id!] = (runningItemQty[mp.id!] || 0) + mQty;
          runningItemGodownQty[mp.id!][destKey] = (runningItemGodownQty[mp.id!][destKey] || 0) + mQty;
          const mRate = Number(mp.purchasePrice) || 0;
          pushBillEntry(v, mp, 'IN', mQty, mRate, mQty * mRate, 'Manufactured Output', gName, 0);
        }
        (v.items || []).forEach((item, idx) => {
          const cp = item.productId ? billProductMap.get(item.productId) : undefined;
          if (!cp) return;
          const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
          const srcKey = normalizeGodownKey(item.godownId, godowns);
          const gName = srcKey === 'Main Location' ? 'Main Location' : godowns.find((g) => g.id === srcKey)?.name || srcKey;
          runningItemQty[cp.id!] = (runningItemQty[cp.id!] || 0) - qty;
          runningItemGodownQty[cp.id!][srcKey] = (runningItemGodownQty[cp.id!][srcKey] || 0) - qty;
          const r = Number(item.rate) || Number(cp.purchasePrice) || 0;
          pushBillEntry(v, cp, 'OUT', qty, r, Number(item.amount) || qty * r, 'Manufacturing Consumed', gName, idx + 1);
        });
        return;
      }

      const isItemVoucher =
        v.mode === 'Invoice' ||
        (v.mode !== 'Double Entry' &&
          v.mode !== 'Normal' &&
          Array.isArray(v.items) &&
          v.items.length > 0 &&
          ['Sales', 'Purchase', 'Sales Return', 'Purchase Return', 'Credit Note', 'Debit Note', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Physical Stock'].includes(type));

      if (!isItemVoucher || !v.items) return;

      v.items.forEach((item, idx) => {
        if (!item.productId || isSkippedByNote) return;
        const p = billProductMap.get(item.productId);
        if (!p) return;
        const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
        const rate = Number(item.rate) || Number(p.purchasePrice) || 0;
        const amount = Number(item.amount) || qty * rate;
        const srcKey = normalizeGodownKey(item.godownId, godowns);
        const gName = srcKey === 'Main Location' ? 'Main Location' : godowns.find((g) => g.id === srcKey)?.name || srcKey;
        const gMap = runningItemGodownQty[p.id!] || (runningItemGodownQty[p.id!] = { 'Main Location': Number(p.openingStock) || 0 });

        if (type === 'Purchase' || type === 'Sales Return' || type === 'Credit Note' || type === 'Receipt Note' || type === 'Rejection In') {
          runningItemQty[p.id!] = (runningItemQty[p.id!] || 0) + qty;
          gMap[srcKey] = (gMap[srcKey] || 0) + qty;
          pushBillEntry(v, p, 'IN', qty, rate, amount, basePartyName, gName, idx);
        } else if (type === 'Sales' || type === 'Purchase Return' || type === 'Debit Note' || type === 'Delivery Note' || type === 'Rejection Out') {
          runningItemQty[p.id!] = (runningItemQty[p.id!] || 0) - qty;
          gMap[srcKey] = (gMap[srcKey] || 0) - qty;
          pushBillEntry(v, p, 'OUT', qty, rate, amount, basePartyName, gName, idx);
        } else if (type === 'Stock Journal') {
          const dstKey = normalizeGodownKey(item.destinationGodownId, godowns);
          const dstName = dstKey === 'Main Location' ? 'Main Location' : godowns.find((g) => g.id === dstKey)?.name || dstKey;
          gMap[srcKey] = (gMap[srcKey] || 0) - qty;
          gMap[dstKey] = (gMap[dstKey] || 0) + qty;
          pushBillEntry(v, p, 'TRANSFER', qty, rate, amount, `Transfer (${gName} → ${dstName})`, gName, idx);
        } else if (type === 'Physical Stock') {
          const bookBefore = gMap[srcKey] || 0;
          const diff = qty - bookBefore;
          gMap[srcKey] = qty;
          runningItemQty[p.id!] = (runningItemQty[p.id!] || 0) + diff;
          const flow: 'IN' | 'OUT' | 'TRANSFER' = diff > 0 ? 'IN' : diff < 0 ? 'OUT' : 'TRANSFER';
          const absDiff = Math.abs(diff);
          pushBillEntry(v, p, flow, absDiff, rate, absDiff * rate, `Physical Stock (Count: ${qty}, Book: ${bookBefore})`, gName, idx);
        }
      });
    });

    // Latest bills first in flat mode, or grouped by Stock Item in Detailed mode
    const billRows: Array<
      | {
          kind: 'bill-item-header';
          key: string;
          product: Product;
          groupName: string;
          openingQty: number;
          openingValue: number;
          closingQty: number;
          closingValue: number;
          billCount: number;
        }
      | (typeof allBillEntries)[number]
    > = [];

    let billTotalInQty = 0;
    let billTotalInVal = 0;
    let billTotalOutQty = 0;
    let billTotalOutVal = 0;
    const billUnits = new Set<string>();
    allBillEntries.forEach((b) => {
      billTotalInQty += b.inQty;
      billTotalInVal += b.inValue;
      billTotalOutQty += b.outQty;
      billTotalOutVal += b.outValue;
      if (b.unit) billUnits.add(b.unit);
    });

    if (stockSummaryViewMode === 'BILL') {
      if (stockSummaryDetailed) {
        const groupedByProd = new Map<string, typeof allBillEntries>();
        allBillEntries.forEach((b) => {
          const pid = b.product.id!;
          const arr = groupedByProd.get(pid) || [];
          arr.push(b);
          groupedByProd.set(pid, arr);
        });
        Array.from(groupedByProd.entries())
          .sort((a, b) => (billProductMap.get(a[0])?.name || '').localeCompare(billProductMap.get(b[0])?.name || ''))
          .forEach(([pid, entries]) => {
            const prod = billProductMap.get(pid)!;
            const openQ = Number(prod.openingStock) || 0;
            const openV = openQ * (Number(prod.purchasePrice) || 0);
            const closeQ = (pid && calculatedProductStocks[pid] !== undefined)
              ? calculatedProductStocks[pid]
              : (Number(prod.stockQuantity) || 0);
            billRows.push({
              kind: 'bill-item-header',
              key: `bill-hdr:${pid}`,
              product: prod,
              groupName: resolveProductStockGroup(prod),
              openingQty: openQ,
              openingValue: openV,
              closingQty: closeQ,
              closingValue: closeQ * (Number(prod.purchasePrice) || 0),
              billCount: entries.length,
            });
            entries.forEach((en) => billRows.push(en));
          });
      } else {
        // Chronological flat bill register (latest first like Day Book)
        [...allBillEntries].reverse().forEach((en) => billRows.push(en));
      }
      stockSummaryVisibleRef.current = billRows;
    } else {
      stockSummaryVisibleRef.current = rows;
    }

    return {
      isGroupView,
      rows,
      billRows,
      billEntries: allBillEntries,
      billTotals: {
        billCount: allBillEntries.length,
        totalInQty: billTotalInQty,
        totalInVal: billTotalInVal,
        totalOutQty: billTotalOutQty,
        totalOutVal: billTotalOutVal,
        singleUnitLabel: billUnits.size === 1 ? Array.from(billUnits)[0] : '',
      },
      totals: {
        totalItemsCount,
        totalOpeningQty,
        totalOpeningValue,
        totalInwardsQty,
        totalOutwardsQty,
        totalClosingQty,
        totalClosingValue,
        singleUnitLabel: allUnits.size === 1 ? Array.from(allUnits)[0] : '',
      },
    };
  }, [
    products,
    vouchers,
    ledgers,
    godowns,
    calculatedProductStocks,
    displayStockGroupNames,
    filteredStockProducts,
    selectedStockGroup,
    stockSearchTerm,
    stockSummaryViewMode,
    stockSummaryDetailed,
    stockShowZero,
    stockBillTypeFilter,
    stockBillUseDateFilter,
    dateRange.from,
    dateRange.to,
    resolveProductStockGroup,
  ]);

  const currencySymbol = activeCompany?.currencySymbol || (activeCompany?.country === 'India' ? '₹' : (activeCompany?.country ? '' : '₹'));

  const formatCurrency = (amount: number) => {
    return formatCurrencyUtil(amount, currencySymbol);
  };

  const formatBalance = (amount: number) => {
    return formatBalanceUtil(amount, currencySymbol);
  };

  const reportLedgers = React.useMemo(() => {
    const list = [...ledgers];
    const hasCgst = ledgers.some(l => (l.name || '').toLowerCase().includes('cgst') || (l.name || '').toLowerCase().includes('central'));
    const hasSgst = ledgers.some(l => (l.name || '').toLowerCase().includes('sgst') || (l.name || '').toLowerCase().includes('state'));
    const hasUtgst = ledgers.some(l => (l.name || '').toLowerCase().includes('utgst') || (l.name || '').toLowerCase().includes('union territory'));
    const hasIgst = ledgers.some(l => (l.name || '').toLowerCase().includes('igst') || (l.name || '').toLowerCase().includes('integrated'));
    const hasDuties = ledgers.some(l => (l.group || '').toLowerCase().includes('duties') || (l.group || '').toLowerCase().includes('tax'));

    // Compute unposted invoice tax across all vouchers
    let unpostedCgst = 0;
    let unpostedSgst = 0;
    let unpostedUtgst = 0;
    let unpostedIgst = 0;

    vouchers.forEach(v => {
      if (isNonPostingVoucher(v)) return;
      if (v.mode !== 'Invoice') return;
      const isSalesSide = v.type === 'Sales' || v.type === 'Debit Note' || v.type === 'Purchase Return';
      const isPurchaseSide = v.type === 'Purchase' || v.type === 'Credit Note' || v.type === 'Sales Return';
      if (!isSalesSide && !isPurchaseSide) return;

      const cgst = Number(v.cgst) || 0;
      const sgst = Number(v.sgst) || 0;
      const utgst = Number(v.utgst) || 0;
      const igst = Number(v.igst) || 0;

      if (isSalesSide) {
        if (!hasCgst && !hasDuties) unpostedCgst -= cgst;
        if (!hasSgst && !hasDuties) unpostedSgst -= sgst;
        if (!hasUtgst && !hasDuties) unpostedUtgst -= utgst;
        if (!hasIgst && !hasDuties) unpostedIgst -= igst;
      } else {
        if (!hasCgst && !hasDuties) unpostedCgst += cgst;
        if (!hasSgst && !hasDuties) unpostedSgst += sgst;
        if (!hasUtgst && !hasDuties) unpostedUtgst += utgst;
        if (!hasIgst && !hasDuties) unpostedIgst += igst;
      }
    });

    if (!hasCgst && !hasDuties && Math.abs(unpostedCgst) > 0.001) {
      list.push({
        id: 'virtual_cgst',
        name: 'CGST',
        group: 'Duties & Taxes',
        openingBalance: 0,
        currentBalance: unpostedCgst,
        companyId: activeCompany?.id || '',
        balanceType: unpostedCgst >= 0 ? 'Dr' : 'Cr',
        createdBy: '',
        createdAt: new Date().toISOString()
      });
    }
    if (!hasSgst && !hasDuties && Math.abs(unpostedSgst) > 0.001) {
      list.push({
        id: 'virtual_sgst',
        name: 'SGST',
        group: 'Duties & Taxes',
        openingBalance: 0,
        currentBalance: unpostedSgst,
        companyId: activeCompany?.id || '',
        balanceType: unpostedSgst >= 0 ? 'Dr' : 'Cr',
        createdBy: '',
        createdAt: new Date().toISOString()
      });
    }
    if (!hasUtgst && !hasDuties && Math.abs(unpostedUtgst) > 0.001) {
      list.push({
        id: 'virtual_utgst',
        name: 'UTGST',
        group: 'Duties & Taxes',
        openingBalance: 0,
        currentBalance: unpostedUtgst,
        companyId: activeCompany?.id || '',
        balanceType: unpostedUtgst >= 0 ? 'Dr' : 'Cr',
        createdBy: '',
        createdAt: new Date().toISOString()
      });
    }
    if (!hasIgst && !hasDuties && Math.abs(unpostedIgst) > 0.001) {
      list.push({
        id: 'virtual_igst',
        name: 'IGST',
        group: 'Duties & Taxes',
        openingBalance: 0,
        currentBalance: unpostedIgst,
        companyId: activeCompany?.id || '',
        balanceType: unpostedIgst >= 0 ? 'Dr' : 'Cr',
        createdBy: '',
        createdAt: new Date().toISOString()
      });
    }

    return list;
  }, [ledgers, vouchers, activeCompany?.id]);

  const getGstTaxForLedger = (ledger: Ledger, v: Voucher): number => {
    if (v.mode !== 'Invoice') return 0;
    const name = (ledger.name || '').trim().toLowerCase();
    const group = (ledger.group || '').trim().toLowerCase();
    const isDuties = group.includes('duties') || group.includes('tax') || name.includes('gst');
    if (!isDuties) return 0;

    const isSalesSide = v.type === 'Sales' || v.type === 'Debit Note' || v.type === 'Purchase Return';
    const isPurchaseSide = v.type === 'Purchase' || v.type === 'Credit Note' || v.type === 'Sales Return';
    if (!isSalesSide && !isPurchaseSide) return 0;

    if (name.includes('input') && isSalesSide) return 0;
    if (name.includes('output') && isPurchaseSide) return 0;

    let taxAmount = 0;
    const isCgst = name.includes('cgst') || name.includes('central');
    const isUtgst = name.includes('utgst') || name.includes('union territory');
    const isSgst = !isUtgst && (name.includes('sgst') || name.includes('state'));
    const isIgst = name.includes('igst') || name.includes('integrated');

    if (isCgst) {
      taxAmount = Number(v.cgst) || 0;
    } else if (isUtgst) {
      taxAmount = Number(v.utgst) || 0;
    } else if (isSgst) {
      taxAmount = Number(v.sgst) || 0;
    } else if (isIgst) {
      taxAmount = Number(v.igst) || 0;
    } else if (name === 'gst' || name === 'duties & taxes' || group === 'duties & taxes') {
      const otherLedgers = reportLedgers.filter(l => l.id !== ledger.id);
      const hasOtherCgst = otherLedgers.some(l => (l.name || '').toLowerCase().includes('cgst') || (l.name || '').toLowerCase().includes('central'));
      const hasOtherSgst = otherLedgers.some(l => (l.name || '').toLowerCase().includes('sgst') || (l.name || '').toLowerCase().includes('state'));
      const hasOtherUtgst = otherLedgers.some(l => (l.name || '').toLowerCase().includes('utgst') || (l.name || '').toLowerCase().includes('union territory'));
      const hasOtherIgst = otherLedgers.some(l => (l.name || '').toLowerCase().includes('igst') || (l.name || '').toLowerCase().includes('integrated'));

      taxAmount = (!hasOtherCgst ? (Number(v.cgst) || 0) : 0) +
                  (!hasOtherSgst ? (Number(v.sgst) || 0) : 0) +
                  (!hasOtherUtgst ? (Number(v.utgst) || 0) : 0) +
                  (!hasOtherIgst ? (Number(v.igst) || 0) : 0);
    }

    if (taxAmount === 0) return 0;
    return isSalesSide ? -taxAmount : taxAmount;
  };

  const getLedgerBalanceAsOf = (ledgerId: string, toDate: string, useTaxableForPNL: boolean = false) => {
    const ledger = reportLedgers.find(l => l.id === ledgerId) || ledgers.find(l => l.id === ledgerId);
    if (!ledger) return 0;

    const groupCat = getGroupCategory(ledger.group);
    const isPNLGroup = ['Income', 'Expenses'].includes(groupCat);
    const isPNLAccountType = isPNLGroup || ['Purchase Accounts', 'Sales Accounts', 'Direct Expenses', 'Indirect Expenses', 'Direct Incomes', 'Indirect Incomes'].some(g => ledger.group === g);

    let opening = Number(ledger.openingBalance) || 0;
    if (ledger.balanceType === 'Cr' || (ledger.balanceType !== 'Dr' && (groupCat === 'Liabilities' || groupCat === 'Income'))) {
      opening = -Math.abs(opening);
    } else {
      opening = Math.abs(opening);
    }

    const vouchersTotal = vouchers
      .filter(v => v.date <= toDate && !isNonPostingVoucher(v))
      .reduce((sum, v) => {
        if (['Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Stock Journal', 'Physical Stock', 'Rejection In', 'Rejection Out'].includes(v.type)) return sum;
        let ledgerChange = 0;
        const amountToUse = (useTaxableForPNL || isPNLAccountType) && v.mode === 'Invoice' ? (v.amount ?? v.totalAmount) : v.totalAmount;

        if (v.mode === 'Double Entry') {
          v.items?.forEach(item => {
            if (item.ledgerId === ledgerId) {
              ledgerChange += (item.type === 'Dr' ? item.amount : -item.amount);
            }
          });
        } else if (v.mode === 'Normal') {
          if (v.ledgerId === ledgerId) {
            if (v.type === 'Payment') ledgerChange -= v.totalAmount;
            else if (v.type === 'Receipt' || v.type === 'Contra') ledgerChange += v.totalAmount;
            else if (v.type === 'Journal') ledgerChange -= v.totalAmount;
          }
          v.items?.forEach(item => {
            if (item.ledgerId === ledgerId) {
              if (v.type === 'Payment') ledgerChange += item.amount;
              else if (v.type === 'Receipt' || v.type === 'Contra') ledgerChange -= item.amount;
              else if (v.type === 'Journal') ledgerChange += item.amount;
            }
          });
          if (!v.items || v.items.length === 0) {
            if (v.debitLedgerId === ledgerId) ledgerChange += v.totalAmount;
            if (v.creditLedgerId === ledgerId) ledgerChange -= v.totalAmount;
          }
        } else if (v.mode === 'Invoice') {
          const isSalesSide = ['Sales', 'Debit Note', 'Purchase Return'].includes(v.type);
          const isPurchaseSide = ['Purchase', 'Credit Note', 'Sales Return'].includes(v.type);

          if (v.ledgerId === ledgerId) {
            if (isSalesSide) ledgerChange += v.totalAmount;
            else if (isPurchaseSide) ledgerChange -= v.totalAmount;
            else if (v.type === 'Payment') ledgerChange -= v.totalAmount;
            else if (v.type === 'Receipt') ledgerChange += v.totalAmount;
          }

          const isSpVoucherType = isSalesSide || isPurchaseSide;
          const hasItemSpecificLedgers =
            isSpVoucherType && Array.isArray(v.items) && v.items.some(item => !!item.ledgerId);

          const isMatchedSalesPurchaseLedger = v.salesPurchaseLedgerId
            ? v.salesPurchaseLedgerId === ledgerId
            : isSalesSide
              ? ledger.group === 'Sales Accounts' || ledger.name.toLowerCase() === 'sales a/c'
              : ledger.group === 'Purchase Accounts' || ledger.name.toLowerCase() === 'purchase a/c';

          if (hasItemSpecificLedgers && v.items) {
            let itemSumForLedger = 0;
            let totalItemsAmt = 0;
            v.items.forEach(item => {
              const rawItemAmt = Number(item.amount) || 0;
              const itemRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(v.gstRate) || 0);
              const itemAmt =
                v.taxInclusive && v.withTax !== false && itemRate > 0
                  ? Number((rawItemAmt / (1 + itemRate / 100)).toFixed(2))
                  : rawItemAmt;
              totalItemsAmt += itemAmt;
              const matches = item.ledgerId ? item.ledgerId === ledgerId : isMatchedSalesPurchaseLedger;
              if (matches) itemSumForLedger += itemAmt;
            });
            if (isMatchedSalesPurchaseLedger) {
              const diff = Number((amountToUse - totalItemsAmt).toFixed(2));
              if (Math.abs(diff) > 0.001) itemSumForLedger += diff;
            }
            if (itemSumForLedger !== 0) {
              if (isSalesSide) ledgerChange -= itemSumForLedger;
              else if (isPurchaseSide) ledgerChange += itemSumForLedger;
            }
          } else {
            if (isMatchedSalesPurchaseLedger) {
              if (isSalesSide) ledgerChange -= amountToUse;
              else if (isPurchaseSide) ledgerChange += amountToUse;
            }

            if (!isMatchedSalesPurchaseLedger && v.items && Array.isArray(v.items)) {
              v.items.forEach(item => {
                if (item.ledgerId === ledgerId) {
                  const rawItemAmt = Number(item.amount) || 0;
                  const itemRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(v.gstRate) || 0);
                  const itemAmt =
                    v.taxInclusive && v.withTax !== false && itemRate > 0
                      ? Number((rawItemAmt / (1 + itemRate / 100)).toFixed(2))
                      : rawItemAmt;
                  if (isSalesSide) ledgerChange -= itemAmt;
                  else ledgerChange += itemAmt;
                }
              });
            }
          }

          if (v.additionalCharges && Array.isArray(v.additionalCharges)) {
            v.additionalCharges.forEach(charge => {
              if (charge.ledgerId === ledgerId) {
                const chargeAmt = Number(charge.amount) || 0;
                if (isSalesSide) ledgerChange -= chargeAmt;
                else ledgerChange += chargeAmt;
              }
            });
          }

          ledgerChange += getGstTaxForLedger(ledger, v);
        }

        if (v.type === 'Manufacturing Journal' && v.additionalCharges && Array.isArray(v.additionalCharges)) {
          v.additionalCharges.forEach(charge => {
            if (charge.ledgerId === ledgerId) {
              ledgerChange -= (Number(charge.amount) || 0);
            }
          });
        }

        return sum + ledgerChange;
      }, 0);
    
    return opening + vouchersTotal;
  };

  const getLedgerBalance = (ledgerId: string, isPeriod: boolean = true) => {
    if (isPeriod) {
      const filtered = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v));
      return filtered.reduce((sum, v) => {
        return sum + getVoucherLedgerChange(v, ledgerId, true);
      }, 0);
    }
    return getLedgerBalanceAsOf(ledgerId, dateRange.to);
  };

  const getLedgerOutstandingAging = (ledgerId: string, balance: number, type: 'RECEIVABLES' | 'PAYABLES') => {
    let remaining = Math.abs(balance);
    const buckets = { current: 0, intermediate: 0, old: 0, oldest: 0 };
    if (remaining <= 0) return buckets;

    const ledgerVouchers = vouchers
      .filter(v => v.date <= dateRange.to && v.ledgerId === ledgerId)
      .filter(v => {
        if (type === 'RECEIVABLES') {
          return ['Sales', 'Credit Note', 'Sales Return'].includes(v.type) || (v.mode === 'Double Entry' && v.items?.some(i => i.ledgerId === ledgerId && i.type === 'Dr'));
        } else {
          return ['Purchase', 'Debit Note', 'Purchase Return'].includes(v.type) || (v.mode === 'Double Entry' && v.items?.some(i => i.ledgerId === ledgerId && i.type === 'Cr'));
        }
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const parseDaysPassed = (dateStr: string) => {
      const d1 = new Date(dateStr);
      const d2 = new Date(dateRange.to);
      const diffTime = d2.getTime() - d1.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      return isNaN(diffDays) ? 0 : diffDays;
    };

    for (const v of ledgerVouchers) {
      if (remaining <= 0) break;
      const vAmount = v.totalAmount;
      const days = parseDaysPassed(v.date);
      const alloc = Math.min(remaining, vAmount);
      
      if (days >= 0 && days <= 15) {
        buckets.current += alloc;
      } else if (days > 15 && days <= 30) {
        buckets.intermediate += alloc;
      } else if (days > 30 && days <= 60) {
        buckets.old += alloc;
      } else {
        buckets.oldest += alloc;
      }
      remaining -= alloc;
    }
    
    if (remaining > 0) {
      buckets.oldest += remaining;
    }
    
    return buckets;
  };

  const getVoucherLedgerChange = (v: Voucher, ledgerId: string, useTaxableForPNL: boolean = false) => {
    const ledger = reportLedgers.find(l => l.id === ledgerId) || ledgers.find(l => l.id === ledgerId);
    if (!ledger) return 0;
    const groupCat = getGroupCategory(ledger.group);
    const isPNLGroup = ['Income', 'Expenses'].includes(groupCat);
    const isPNLAccountType = isPNLGroup || ['Purchase Accounts', 'Sales Accounts', 'Direct Expenses', 'Indirect Expenses', 'Direct Incomes', 'Indirect Incomes'].some(g => ledger.group === g);
    
    let ledgerChange = 0;
    if (isNonPostingVoucher(v)) return 0;
    if (['Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Stock Journal', 'Physical Stock', 'Rejection In', 'Rejection Out'].includes(v.type)) return 0;
    
    const amountToUse = (useTaxableForPNL || isPNLAccountType) && v.mode === 'Invoice' ? (v.amount ?? v.totalAmount) : v.totalAmount;

    if (v.mode === 'Double Entry') {
      v.items?.forEach(item => {
        if (item.ledgerId === ledgerId) {
          ledgerChange += (item.type === 'Dr' ? item.amount : -item.amount);
        }
      });
    } else if (v.mode === 'Normal') {
      if (v.ledgerId === ledgerId) {
        if (v.type === 'Payment') ledgerChange -= v.totalAmount;
        else if (v.type === 'Receipt' || v.type === 'Contra') ledgerChange += v.totalAmount;
        else if (v.type === 'Journal') ledgerChange -= v.totalAmount;
      }
      v.items?.forEach(item => {
        if (item.ledgerId === ledgerId) {
          if (v.type === 'Payment') ledgerChange += item.amount;
          else if (v.type === 'Receipt' || v.type === 'Contra') ledgerChange -= item.amount;
          else if (v.type === 'Journal') ledgerChange += item.amount;
        }
      });
      if (!v.items || v.items.length === 0) {
        if (v.debitLedgerId === ledgerId) ledgerChange += v.totalAmount;
        if (v.creditLedgerId === ledgerId) ledgerChange -= v.totalAmount;
      }
    } else if (v.mode === 'Invoice') {
      const isSalesSide = ['Sales', 'Debit Note', 'Purchase Return'].includes(v.type);
      const isPurchaseSide = ['Purchase', 'Credit Note', 'Sales Return'].includes(v.type);

      if (v.ledgerId === ledgerId) {
        if (isSalesSide) ledgerChange += v.totalAmount;
        else if (isPurchaseSide) ledgerChange -= v.totalAmount;
        else if (v.type === 'Payment') ledgerChange -= v.totalAmount;
        else if (v.type === 'Receipt') ledgerChange += v.totalAmount;
      }

      const isSpVoucherType = isSalesSide || isPurchaseSide;
      const hasItemSpecificLedgers =
        isSpVoucherType && Array.isArray(v.items) && v.items.some(item => !!item.ledgerId);

      const isMatchedSalesPurchaseLedger = v.salesPurchaseLedgerId
        ? v.salesPurchaseLedgerId === ledgerId
        : isSalesSide
          ? ledger.group === 'Sales Accounts' || ledger.name.toLowerCase() === 'sales a/c'
          : ledger.group === 'Purchase Accounts' || ledger.name.toLowerCase() === 'purchase a/c';

      if (hasItemSpecificLedgers && v.items) {
        let itemSumForLedger = 0;
        let totalItemsAmt = 0;
        v.items.forEach(item => {
          const rawItemAmt = Number(item.amount) || 0;
          const itemRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(v.gstRate) || 0);
          const itemAmt =
            v.taxInclusive && v.withTax !== false && itemRate > 0
              ? Number((rawItemAmt / (1 + itemRate / 100)).toFixed(2))
              : rawItemAmt;
          totalItemsAmt += itemAmt;
          const matches = item.ledgerId ? item.ledgerId === ledgerId : isMatchedSalesPurchaseLedger;
          if (matches) itemSumForLedger += itemAmt;
        });
        if (isMatchedSalesPurchaseLedger) {
          const diff = Number((amountToUse - totalItemsAmt).toFixed(2));
          if (Math.abs(diff) > 0.001) itemSumForLedger += diff;
        }
        if (itemSumForLedger !== 0) {
          if (isSalesSide) ledgerChange -= itemSumForLedger;
          else if (isPurchaseSide) ledgerChange += itemSumForLedger;
        }
      } else {
        if (isMatchedSalesPurchaseLedger) {
          if (isSalesSide) ledgerChange -= amountToUse;
          else if (isPurchaseSide) ledgerChange += amountToUse;
        }

        if (!isMatchedSalesPurchaseLedger && v.items && Array.isArray(v.items)) {
          v.items.forEach(item => {
            if (item.ledgerId === ledgerId) {
              const rawItemAmt = Number(item.amount) || 0;
              const itemRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(v.gstRate) || 0);
              const itemAmt =
                v.taxInclusive && v.withTax !== false && itemRate > 0
                  ? Number((rawItemAmt / (1 + itemRate / 100)).toFixed(2))
                  : rawItemAmt;
              if (isSalesSide) ledgerChange -= itemAmt;
              else ledgerChange += itemAmt;
            }
          });
        }
      }

      if (v.additionalCharges && Array.isArray(v.additionalCharges)) {
        v.additionalCharges.forEach(charge => {
          if (charge.ledgerId === ledgerId) {
            const chargeAmt = Number(charge.amount) || 0;
            if (isSalesSide) ledgerChange -= chargeAmt;
            else ledgerChange += chargeAmt;
          }
        });
      }

      ledgerChange += getGstTaxForLedger(ledger, v);
    }

    if (v.type === 'Manufacturing Journal' && v.additionalCharges && Array.isArray(v.additionalCharges)) {
      v.additionalCharges.forEach(charge => {
        if (charge.ledgerId === ledgerId) {
          ledgerChange -= (Number(charge.amount) || 0);
        }
      });
    }

    return ledgerChange;
  };

  const financialData = React.useMemo(() => {
    return calculateFinancialSummary(reportLedgers, vouchers, products, godowns, dateRange.to);
  }, [vouchers, ledgers, products, godowns, dateRange.to, reportLedgers]);

  const activeBudget = React.useMemo(() => {
    if (budgets.length === 0) return null;
    return budgets.find(b => b.id === selectedBudgetId) || budgets[0];
  }, [budgets, selectedBudgetId]);

  const budgetVarianceRows = React.useMemo(() => {
    if (!activeBudget) return [];
    return calculateBudgetVarianceRows(activeBudget, reportLedgers, vouchers, costCenters, customGroups);
  }, [activeBudget, reportLedgers, vouchers, costCenters, customGroups]);

  const activeScenario = React.useMemo(() => {
    if (scenarios.length === 0) return null;
    return scenarios.find(s => s.id === selectedScenarioId) || scenarios[0];
  }, [scenarios, selectedScenarioId]);

  const scenarioProjection = React.useMemo(() => {
    if (!activeScenario) return null;
    const datedVouchers = vouchers.filter(v => !dateRange.to || (v.date || '') <= dateRange.to);
    const actualBalances = calculateLedgerBalances(reportLedgers, datedVouchers);
    const scenarioBalances = calculateScenarioLedgerBalances(reportLedgers, datedVouchers, activeScenario);
    const effectiveVouchers = getScenarioEffectiveVouchers(datedVouchers, activeScenario);
    const provisionalIncludedCount = datedVouchers.filter(v => isNonPostingVoucher(v) || ['Sales Order', 'Purchase Order'].includes(v.type)).filter(v =>
      effectiveVouchers.some(ev => ev.id === v.id)
    ).length;

    let actualIncome = 0;
    let actualExpenses = 0;
    let projectedIncome = 0;
    let projectedExpenses = 0;
    let actualAssets = 0;
    let actualLiabilities = 0;
    let projectedAssets = 0;
    let projectedLiabilities = 0;

    const rows = reportLedgers
      .map(l => {
        const cat = getGroupCategory(l.group);
        const rawActual = actualBalances[l.id!] || 0;
        const rawProjected = scenarioBalances[l.id!] || 0;
        const naturalActual = cat === 'Income' || cat === 'Liabilities' ? -rawActual : rawActual;
        const naturalProjected = cat === 'Income' || cat === 'Liabilities' ? -rawProjected : rawProjected;
        const delta = naturalProjected - naturalActual;

        if (cat === 'Income') {
          actualIncome += naturalActual;
          projectedIncome += naturalProjected;
        } else if (cat === 'Expenses') {
          actualExpenses += naturalActual;
          projectedExpenses += naturalProjected;
        } else if (cat === 'Assets') {
          actualAssets += naturalActual;
          projectedAssets += naturalProjected;
        } else if (cat === 'Liabilities') {
          actualLiabilities += naturalActual;
          projectedLiabilities += naturalProjected;
        }

        return {
          ledgerId: l.id!,
          ledgerName: l.name,
          group: l.group,
          category: cat,
          actual: naturalActual,
          projected: naturalProjected,
          delta
        };
      })
      .filter(r => Math.abs(r.actual) > 0.005 || Math.abs(r.projected) > 0.005 || Math.abs(r.delta) > 0.005)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.ledgerName.localeCompare(b.ledgerName));

    const actualNetProfit = actualIncome - actualExpenses;
    const projectedNetProfit = projectedIncome - projectedExpenses;

    return {
      rows,
      actualIncome,
      actualExpenses,
      actualNetProfit,
      projectedIncome,
      projectedExpenses,
      projectedNetProfit,
      profitImpact: projectedNetProfit - actualNetProfit,
      actualAssets,
      projectedAssets,
      actualLiabilities,
      projectedLiabilities,
      provisionalIncludedCount,
      effectiveVoucherCount: effectiveVouchers.length
    };
  }, [activeScenario, vouchers, reportLedgers, dateRange.to]);

  const hsnSummaryRows = React.useMemo(() => {
    const map = new Map<string, {
      hsnCode: string;
      description: string;
      uqc: string;
      gstRate: number;
      totalQty: number;
      taxableValue: number;
      cgst: number;
      sgst: number;
      igst: number;
      totalTax: number;
      invoiceValue: number;
    }>();

    const targetTypes = hsnSupplyScope === 'OUTWARD' ? ['Sales', 'Debit Note'] : ['Purchase', 'Credit Note'];

    vouchers
      .filter(v =>
        !isNonPostingVoucher(v) &&
        v.date >= dateRange.from &&
        v.date <= dateRange.to &&
        targetTypes.includes(v.type) &&
        (!v.taxType || v.taxType === 'GST')
      )
      .forEach(v => {
        const headerTaxable = Number(v.amount) || 0;
        const headerCgst = v.withTax === false ? 0 : (Number(v.cgst) || 0);
        const headerSgst = v.withTax === false ? 0 : ((Number(v.sgst) || 0) + (Number(v.utgst) || 0));
        const headerIgst = v.withTax === false ? 0 : (Number(v.igst) || 0);
        const headerRate = Number(v.gstRate) || 0;

        if (v.mode === 'Invoice' && v.items && v.items.length > 0) {
          const itemSum = v.items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
          const weightedTaxSum = v.items.reduce((s, it) => {
            const p = products.find(pr => pr.id === it.productId);
            const r = it.gstRate !== undefined ? Number(it.gstRate) : (p?.gstRate !== undefined ? Number(p.gstRate) : headerRate);
            return s + (Number(it.amount) || 0) * r;
          }, 0);
          v.items.forEach(it => {
            const prod = products.find(p => p.id === it.productId);
            const hsnCode = (prod?.hsnCode || '').trim() || 'UNSPECIFIED';
            const uqc = prod?.unit || 'Nos';
            const gstRate = it.gstRate !== undefined ? Number(it.gstRate) : (prod?.gstRate !== undefined ? Number(prod.gstRate) : headerRate);
            const itemTaxable = Number(it.amount) || 0;
            const hasExplicitItemTax = it.cgst !== undefined || it.sgst !== undefined || it.utgst !== undefined || it.igst !== undefined;
            const weight = weightedTaxSum > 0
              ? (itemTaxable * gstRate) / weightedTaxSum
              : (itemSum > 0 ? itemTaxable / itemSum : 1 / v.items!.length);
            const cgst = v.withTax === false ? 0 : (hasExplicitItemTax ? (Number(it.cgst) || 0) : headerCgst * weight);
            const sgst = v.withTax === false ? 0 : (hasExplicitItemTax ? ((Number(it.sgst) || 0) + (Number(it.utgst) || 0)) : headerSgst * weight);
            const igst = v.withTax === false ? 0 : (hasExplicitItemTax ? (Number(it.igst) || 0) : headerIgst * weight);
            const totalTax = cgst + sgst + igst;
            const key = `${hsnCode}__${uqc}__${gstRate}`;

            const existing = map.get(key) || {
              hsnCode,
              description: prod?.name || it.productName || 'Goods / Services',
              uqc,
              gstRate,
              totalQty: 0,
              taxableValue: 0,
              cgst: 0,
              sgst: 0,
              igst: 0,
              totalTax: 0,
              invoiceValue: 0
            };
            existing.totalQty += Number(it.billedQuantity ?? it.quantity) || 0;
            existing.taxableValue += itemTaxable;
            existing.cgst += cgst;
            existing.sgst += sgst;
            existing.igst += igst;
            existing.totalTax += totalTax;
            existing.invoiceValue += itemTaxable + totalTax;
            map.set(key, existing);
          });
        } else if (headerTaxable > 0 || headerCgst + headerSgst + headerIgst > 0) {
          const key = `SERVICES__OTH__${headerRate}`;
          const totalTax = headerCgst + headerSgst + headerIgst;
          const existing = map.get(key) || {
            hsnCode: 'SERVICES',
            description: 'Accounting / Service Supply',
            uqc: 'OTH',
            gstRate: headerRate,
            totalQty: 1,
            taxableValue: 0,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalTax: 0,
            invoiceValue: 0
          };
          existing.taxableValue += headerTaxable;
          existing.cgst += headerCgst;
          existing.sgst += headerSgst;
          existing.igst += headerIgst;
          existing.totalTax += totalTax;
          existing.invoiceValue += headerTaxable + totalTax;
          map.set(key, existing);
        }
      });

    return Array.from(map.values()).sort((a, b) => b.invoiceValue - a.invoiceValue);
  }, [vouchers, products, dateRange.from, dateRange.to, hsnSupplyScope]);

  const ratioAnalysisData = React.useMemo(() => {
    const sumGroups = (groups: string[], negate = false) => {
      const raw = reportLedgers
        .filter(l => groups.includes(l.group))
        .reduce((s, l) => s + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
      return negate ? -raw : raw;
    };

    const cashAndBank = Math.max(0, sumGroups(['Cash-in-Hand', 'Bank Accounts']));
    const debtors = Math.max(0, sumGroups(['Sundry Debtors']));
    const creditors = Math.max(0, sumGroups(['Sundry Creditors'], true));
    const otherCurrentAssets = Math.max(0, sumGroups(['Current Assets', 'Deposits (Asset)', 'Loans & Advances (Asset)']));
    const closingStock = Math.max(0, financialData.closingStockValue);
    const currentAssets = cashAndBank + debtors + otherCurrentAssets + closingStock;
    const quickAssets = currentAssets - closingStock;

    const dutiesNet = sumGroups(['Duties & Taxes'], true);
    const currentLiabilities = creditors +
      Math.max(0, sumGroups(['Current Liabilities', 'Provisions'], true)) +
      (dutiesNet > 0 ? dutiesNet : 0);

    const capitalBase = Math.max(0, sumGroups(['Capital Account', 'Reserves & Surplus'], true) + financialData.netProfit);
    const totalDebt = Math.max(0, sumGroups(['Loans (Liability)', 'Secured Loans', 'Unsecured Loans', 'Bank OCC A/c', 'Bank OD A/c'], true));

    const sales = Math.max(0, financialData.salesTotal);
    const purchases = Math.max(0, financialData.purchaseTotal);
    const grossProfit = financialData.grossProfit;
    const netProfit = financialData.netProfit;
    const indirectExpenses = Math.max(0, financialData.indirectExpTotal);
    const cogs = Math.max(0, financialData.openingStockValue + purchases + financialData.directExpTotal - closingStock);

    const workingCapital = currentAssets - currentLiabilities;
    const currentRatio = currentLiabilities > 0 ? currentAssets / currentLiabilities : (currentAssets > 0 ? 99 : 0);
    const quickRatio = currentLiabilities > 0 ? quickAssets / currentLiabilities : (quickAssets > 0 ? 99 : 0);
    const debtToEquity = capitalBase > 0 ? totalDebt / capitalBase : 0;
    const proprietaryRatio = (currentAssets + Math.max(0, sumGroups(['Fixed Assets', 'Investments']))) > 0
      ? (capitalBase / (currentAssets + Math.max(0, sumGroups(['Fixed Assets', 'Investments'])))) * 100
      : 0;
    const grossProfitMargin = sales > 0 ? (grossProfit / sales) * 100 : 0;
    const netProfitMargin = sales > 0 ? (netProfit / sales) * 100 : 0;
    const operatingExpRatio = sales > 0 ? (indirectExpenses / sales) * 100 : 0;
    const inventoryTurnover = closingStock > 0 ? cogs / closingStock : 0;
    const receivableDays = sales > 0 ? (debtors / sales) * 365 : 0;
    const payableDays = purchases > 0 ? (creditors / purchases) * 365 : 0;

    const rows = [
      {
        category: 'Liquidity',
        name: 'Working Capital',
        formula: 'Current Assets − Current Liabilities',
        valueDisplay: formatCurrency(workingCapital),
        rawValue: workingCapital,
        benchmark: '> 0 (Positive)',
        status: workingCapital >= 0 ? 'Healthy' : 'Deficit',
        tone: workingCapital >= 0 ? 'emerald' : 'rose'
      },
      {
        category: 'Liquidity',
        name: 'Current Ratio',
        formula: 'Current Assets ÷ Current Liabilities',
        valueDisplay: currentLiabilities === 0 && currentAssets === 0 ? '0.00 : 1' : `${currentRatio.toFixed(2)} : 1`,
        rawValue: currentRatio,
        benchmark: '1.50 – 2.50 : 1',
        status: currentRatio >= 1.33 ? 'Healthy' : currentRatio >= 1 ? 'Monitor' : 'Low Liquidity',
        tone: currentRatio >= 1.33 ? 'emerald' : currentRatio >= 1 ? 'amber' : 'rose'
      },
      {
        category: 'Liquidity',
        name: 'Quick Ratio (Acid-Test)',
        formula: '(Current Assets − Stock) ÷ Current Liabilities',
        valueDisplay: `${quickRatio.toFixed(2)} : 1`,
        rawValue: quickRatio,
        benchmark: '>= 1.00 : 1',
        status: quickRatio >= 1 ? 'Healthy' : 'Tight Cash',
        tone: quickRatio >= 1 ? 'emerald' : 'amber'
      },
      {
        category: 'Solvency',
        name: 'Debt-to-Equity Ratio',
        formula: 'Total Loans ÷ Shareholders Equity',
        valueDisplay: `${debtToEquity.toFixed(2)} : 1`,
        rawValue: debtToEquity,
        benchmark: '<= 1.00 : 1',
        status: debtToEquity <= 1 ? 'Low Leverage' : debtToEquity <= 2 ? 'Moderate' : 'High Debt',
        tone: debtToEquity <= 1 ? 'emerald' : debtToEquity <= 2 ? 'amber' : 'rose'
      },
      {
        category: 'Solvency',
        name: 'Proprietary Ratio',
        formula: 'Equity ÷ Total Assets (%)',
        valueDisplay: `${proprietaryRatio.toFixed(1)}%`,
        rawValue: proprietaryRatio,
        benchmark: '>= 50%',
        status: proprietaryRatio >= 50 ? 'Strong Base' : 'Leveraged',
        tone: proprietaryRatio >= 50 ? 'emerald' : 'amber'
      },
      {
        category: 'Profitability',
        name: 'Gross Profit Margin',
        formula: '(Gross Profit ÷ Net Sales) × 100',
        valueDisplay: `${grossProfitMargin.toFixed(1)}%`,
        rawValue: grossProfitMargin,
        benchmark: '>= 20%',
        status: grossProfitMargin >= 20 ? 'Healthy' : grossProfitMargin > 0 ? 'Low Margin' : 'Loss',
        tone: grossProfitMargin >= 20 ? 'emerald' : grossProfitMargin > 0 ? 'amber' : 'rose'
      },
      {
        category: 'Profitability',
        name: 'Net Profit Margin',
        formula: '(Net Profit ÷ Net Sales) × 100',
        valueDisplay: `${netProfitMargin.toFixed(1)}%`,
        rawValue: netProfitMargin,
        benchmark: '>= 10%',
        status: netProfitMargin >= 10 ? 'Healthy' : netProfitMargin > 0 ? 'Thin Margin' : 'Loss',
        tone: netProfitMargin >= 10 ? 'emerald' : netProfitMargin > 0 ? 'amber' : 'rose'
      },
      {
        category: 'Profitability',
        name: 'Operating Expense Ratio',
        formula: '(Indirect Expenses ÷ Net Sales) × 100',
        valueDisplay: `${operatingExpRatio.toFixed(1)}%`,
        rawValue: operatingExpRatio,
        benchmark: '<= 25%',
        status: operatingExpRatio <= 25 ? 'Controlled' : 'Elevated',
        tone: operatingExpRatio <= 25 ? 'emerald' : 'amber'
      },
      {
        category: 'Efficiency',
        name: 'Inventory Turnover',
        formula: 'Cost of Goods Sold ÷ Closing Stock',
        valueDisplay: `${inventoryTurnover.toFixed(2)}x`,
        rawValue: inventoryTurnover,
        benchmark: '>= 4.00x / yr',
        status: inventoryTurnover >= 4 ? 'Fast Moving' : inventoryTurnover > 0 ? 'Moderate' : 'No Movement',
        tone: inventoryTurnover >= 4 ? 'emerald' : 'amber'
      },
      {
        category: 'Efficiency',
        name: 'Receivable Collection Days (DSO)',
        formula: '(Sundry Debtors ÷ Net Sales) × 365',
        valueDisplay: `${Math.round(receivableDays)} days`,
        rawValue: receivableDays,
        benchmark: '<= 45 days',
        status: receivableDays <= 45 ? 'Prompt' : receivableDays <= 90 ? 'Watch' : 'Overdue Risk',
        tone: receivableDays <= 45 ? 'emerald' : receivableDays <= 90 ? 'amber' : 'rose'
      },
      {
        category: 'Efficiency',
        name: 'Payable Payment Days (DPO)',
        formula: '(Sundry Creditors ÷ Purchases) × 365',
        valueDisplay: `${Math.round(payableDays)} days`,
        rawValue: payableDays,
        benchmark: '30 – 60 days',
        status: payableDays <= 60 ? 'Timely' : 'Extended',
        tone: payableDays <= 60 ? 'emerald' : 'amber'
      }
    ];

    return {
      cashAndBank,
      currentAssets,
      currentLiabilities,
      workingCapital,
      currentRatio,
      quickRatio,
      debtors,
      creditors,
      grossProfitMargin,
      netProfitMargin,
      rows
    };
  }, [reportLedgers, vouchers, products, financialData, dateRange.to]);

  const getPreviousDayStr = React.useCallback((dateStr: string) => {
    const parts = (dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return dateStr;
    const d = new Date(parts[0], parts[1] - 1, parts[2] - 1);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }, []);

  const cashLedgers = React.useMemo(
    () =>
      reportLedgers.filter(
        l =>
          (l.group || '').trim().toLowerCase() === 'cash-in-hand' ||
          ['cash', 'cash a/c', 'petty cash'].includes((l.name || '').trim().toLowerCase())
      ),
    [reportLedgers]
  );

  const bankLedgers = React.useMemo(
    () =>
      reportLedgers.filter(l =>
        ['bank accounts', 'bank account', 'bank occ a/c', 'bank od a/c'].includes(
          (l.group || '').trim().toLowerCase()
        )
      ),
    [reportLedgers]
  );

  const computeBookStatement = React.useCallback(
    (targetLedgers: Ledger[]) => {
      const targetIds = targetLedgers.map(l => l.id!).filter(Boolean);
      const dayBeforeFrom = getPreviousDayStr(dateRange.from);
      const openingBalance = targetLedgers.reduce((sum, l) => {
        if (!l.id) return sum;
        const groupCat = getGroupCategory(l.group);
        let init = Number(l.openingBalance) || 0;
        if (l.balanceType === 'Cr' || (l.balanceType !== 'Dr' && (groupCat === 'Liabilities' || groupCat === 'Income'))) {
          init = -Math.abs(init);
        } else {
          init = Math.abs(init);
        }
        const priorChange = vouchers
          .filter(v => v.date < dateRange.from && !isNonPostingVoucher(v))
          .reduce((s, v) => s + getVoucherLedgerChange(v, l.id!), 0);
        return sum + init + priorChange;
      }, 0);

      let running = openingBalance;
      let totalReceipts = 0;
      let totalPayments = 0;

      const sortedVouchers = vouchers
        .filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v))
        .sort((a, b) => a.date.localeCompare(b.date) || (a.voucherNumber || '').localeCompare(b.voucherNumber || ''));

      const entries: {
        voucher: Voucher;
        particulars: string;
        accountName: string;
        debit: number;
        credit: number;
        balance: number;
      }[] = [];

      sortedVouchers.forEach(v => {
        if (targetIds.length === 0) return;
        let netChange = 0;
        const matchedAccountNames: string[] = [];
        targetLedgers.forEach(l => {
          if (!l.id) return;
          const chg = getVoucherLedgerChange(v, l.id);
          if (Math.abs(chg) >= 0.001) {
            netChange += chg;
            matchedAccountNames.push(l.name);
          }
        });
        if (Math.abs(netChange) < 0.001) return;

        const dr = netChange > 0 ? netChange : 0;
        const cr = netChange < 0 ? -netChange : 0;
        running += netChange;
        totalReceipts += dr;
        totalPayments += cr;

        let counterLedgerId = v.ledgerId;
        if (targetIds.includes(v.ledgerId || '')) {
          counterLedgerId =
            v.items?.find(it => it.ledgerId && !targetIds.includes(it.ledgerId))?.ledgerId ||
            (v.debitLedgerId && !targetIds.includes(v.debitLedgerId) ? v.debitLedgerId : undefined) ||
            (v.creditLedgerId && !targetIds.includes(v.creditLedgerId) ? v.creditLedgerId : undefined) ||
            v.salesPurchaseLedgerId ||
            v.ledgerId;
        }
        const particulars =
          ledgers.find(l => l.id === counterLedgerId)?.name ||
          (v.items && v.items.length > 0
            ? v.items.map(it => ledgers.find(l => l.id === it.ledgerId)?.name || it.productName).filter(Boolean).slice(0, 2).join(', ')
            : v.narration) ||
          v.type;

        entries.push({
          voucher: v,
          particulars,
          accountName: matchedAccountNames.join(', '),
          debit: dr,
          credit: cr,
          balance: running,
        });
      });

      return {
        openingBalance,
        closingBalance: running,
        totalReceipts,
        totalPayments,
        dayBeforeFrom,
        entries,
      };
    },
    [vouchers, ledgers, dateRange.from, dateRange.to, getPreviousDayStr]
  );

  const cashBookData = React.useMemo(() => {
    const active = selectedCashLedgerId === 'ALL'
      ? cashLedgers
      : cashLedgers.filter(l => l.id === selectedCashLedgerId);
    return computeBookStatement(active);
  }, [cashLedgers, selectedCashLedgerId, computeBookStatement]);

  const bankBookData = React.useMemo(() => {
    const active = !selectedBankLedgerId || selectedBankLedgerId === 'ALL'
      ? bankLedgers
      : bankLedgers.filter(l => l.id === selectedBankLedgerId);
    return computeBookStatement(active);
  }, [bankLedgers, selectedBankLedgerId, computeBookStatement]);

  const buildRegisterData = React.useCallback(
    (kind: 'SALES' | 'PURCHASE') => {
      const targetTypes =
        kind === 'SALES'
          ? ['Sales', 'Sales Return', 'Credit Note']
          : ['Purchase', 'Purchase Return', 'Debit Note'];
      const filtered = vouchers
        .filter(
          v =>
            v.date >= dateRange.from &&
            v.date <= dateRange.to &&
            !isNonPostingVoucher(v) &&
            targetTypes.includes(v.type) &&
            (registerPartyFilter === 'ALL' || v.ledgerId === registerPartyFilter)
        )
        .sort((a, b) => a.date.localeCompare(b.date) || (a.voucherNumber || '').localeCompare(b.voucherNumber || ''));

      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthMap = new Map<
        string,
        {
          monthKey: string;
          monthLabel: string;
          count: number;
          grossTaxable: number;
          returnTaxable: number;
          netTaxable: number;
          cgst: number;
          sgstUtgst: number;
          igst: number;
          netTotal: number;
        }
      >();

      let netTaxable = 0;
      let netCgst = 0;
      let netSgstUtgst = 0;
      let netIgst = 0;
      let netTotal = 0;
      let grossInvoiceTotal = 0;
      let returnsTotal = 0;

      const rows = filtered.map(v => {
        const isReturn =
          v.type === 'Sales Return' ||
          v.type === 'Credit Note' ||
          v.type === 'Purchase Return' ||
          v.type === 'Debit Note';
        const sign = isReturn ? -1 : 1;
        const taxable = (Number(v.amount) || 0) * sign;
        const cgst = (Number(v.cgst) || 0) * sign;
        const sgstUtgst = ((Number(v.sgst) || 0) + (Number(v.utgst) || 0)) * sign;
        const igst = (Number(v.igst) || 0) * sign;
        const total = (Number(v.totalAmount) || 0) * sign;

        netTaxable += taxable;
        netCgst += cgst;
        netSgstUtgst += sgstUtgst;
        netIgst += igst;
        netTotal += total;
        if (isReturn) returnsTotal += Number(v.totalAmount) || 0;
        else grossInvoiceTotal += Number(v.totalAmount) || 0;

        const mKey = (v.date || '').slice(0, 7) || 'Unknown';
        const [yr, mo] = mKey.split('-').map(Number);
        const mLabel = yr && mo ? `${monthNames[(mo - 1) % 12]} ${yr}` : mKey;
        const existing = monthMap.get(mKey) || {
          monthKey: mKey,
          monthLabel: mLabel,
          count: 0,
          grossTaxable: 0,
          returnTaxable: 0,
          netTaxable: 0,
          cgst: 0,
          sgstUtgst: 0,
          igst: 0,
          netTotal: 0,
        };
        existing.count += 1;
        if (isReturn) existing.returnTaxable += Number(v.amount) || 0;
        else existing.grossTaxable += Number(v.amount) || 0;
        existing.netTaxable += taxable;
        existing.cgst += cgst;
        existing.sgstUtgst += sgstUtgst;
        existing.igst += igst;
        existing.netTotal += total;
        monthMap.set(mKey, existing);

        return {
          voucher: v,
          partyName: ledgers.find(l => l.id === v.ledgerId)?.name || 'Cash / Walk-in',
          gstin: ledgers.find(l => l.id === v.ledgerId)?.gstNumber || '-',
          isReturn,
          taxable,
          cgst,
          sgstUtgst,
          igst,
          total,
        };
      });

      const monthlyRows = Array.from(monthMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
      return {
        rows,
        monthlyRows,
        netTaxable,
        netCgst,
        netSgstUtgst,
        netIgst,
        netTotal,
        grossInvoiceTotal,
        returnsTotal,
      };
    },
    [vouchers, ledgers, dateRange.from, dateRange.to, registerPartyFilter]
  );

  const salesRegisterData = React.useMemo(() => buildRegisterData('SALES'), [buildRegisterData]);
  const purchaseRegisterData = React.useMemo(() => buildRegisterData('PURCHASE'), [buildRegisterData]);

  const stockMovementData = React.useMemo(() => {
    const filteredProducts = products
      .filter(p => {
        if (selectedStockGroup !== 'ALL' && resolveProductStockGroup(p) !== selectedStockGroup) return false;
        if (stockSearchTerm.trim() && !matchesProductSearch(p, stockSearchTerm, [resolveProductStockGroup(p)])) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const sortedVouchers = [...vouchers]
      .filter(v => !isNonPostingVoucher(v))
      .sort((a, b) => a.date.localeCompare(b.date));

    const rows = filteredProducts.map(p => {
      const pid = p.id!;
      let openingQty = Number(p.openingStock) || 0;
      let runningQty = openingQty;
      let inwardsQty = 0;
      let inwardsValue = 0;
      let outwardsQty = 0;
      let outwardsValue = 0;
      let soldQty = 0;
      let salesRevenue = 0;

      sortedVouchers.forEach(v => {
        if (v.date > dateRange.to) return;
        const type = (v.type || '').trim();
        const isBeforePeriod = v.date < dateRange.from;

        const canSkip = ['Sales', 'Purchase'].includes(type);
        if (v.skipStockUpdate === true && canSkip) return;

        if (type === 'Manufacturing Journal') {
          if (v.manufacturedProductId === pid) {
            const mQty = Number(v.manufacturedQuantity) || 0;
            const mRate = mQty > 0 && Number(v.amount) > 0 ? Number(v.amount) / mQty : (Number(p.purchasePrice) || 0);
            if (isBeforePeriod) openingQty += mQty;
            else {
              inwardsQty += mQty;
              inwardsValue += mQty * mRate;
            }
            runningQty += mQty;
          }
          v.items?.forEach(it => {
            if (it.productId === pid) {
              const q = Number(it.actualQuantity ?? it.quantity) || 0;
              const val = Number(it.amount) || q * (Number(p.purchasePrice) || 0);
              if (isBeforePeriod) openingQty -= q;
              else {
                outwardsQty += q;
                outwardsValue += val;
              }
              runningQty -= q;
            }
          });
          return;
        }

        const isItemVoucher =
          v.mode === 'Invoice' ||
          (v.mode !== 'Double Entry' &&
            v.mode !== 'Normal' &&
            Array.isArray(v.items) &&
            v.items.length > 0);
        if (!isItemVoucher || !v.items) return;

        v.items.forEach(it => {
          if (it.productId !== pid) return;
          const q = Number(it.actualQuantity ?? it.quantity) || 0;
          const billedQ = Number(it.billedQuantity ?? it.quantity) || q;
          const rawAmt = Number(it.amount) || billedQ * (Number(it.rate) || 0);
          const itemRate = it.gstRate !== undefined ? Number(it.gstRate) : (Number(v.gstRate) || 0);
          const netAmt =
            v.taxInclusive && v.withTax !== false && itemRate > 0
              ? Number((rawAmt / (1 + itemRate / 100)).toFixed(2))
              : rawAmt;

          if (['Purchase', 'Sales Return', 'Credit Note', 'Receipt Note', 'Rejection In'].includes(type)) {
            if (isBeforePeriod) {
              openingQty += q;
            } else {
              inwardsQty += q;
              inwardsValue += netAmt || q * (Number(p.purchasePrice) || 0);
              if (type === 'Sales Return' || type === 'Credit Note') {
                soldQty -= billedQ;
                salesRevenue -= netAmt;
              }
            }
            runningQty += q;
          } else if (['Sales', 'Purchase Return', 'Debit Note', 'Delivery Note', 'Rejection Out'].includes(type)) {
            if (isBeforePeriod) {
              openingQty -= q;
            } else {
              outwardsQty += q;
              outwardsValue += netAmt || q * (Number(p.salesPrice) || 0);
              if (type === 'Sales') {
                soldQty += billedQ;
                salesRevenue += netAmt;
              }
            }
            runningQty -= q;
          } else if (type === 'Physical Stock') {
            const diff = q - runningQty;
            if (isBeforePeriod) {
              openingQty = q;
            } else if (diff > 0) {
              inwardsQty += diff;
              inwardsValue += diff * (Number(p.purchasePrice) || 0);
            } else if (diff < 0) {
              outwardsQty += Math.abs(diff);
              outwardsValue += Math.abs(diff) * (Number(p.purchasePrice) || 0);
            }
            runningQty = q;
          }
        });
      });

      const unitCost =
        (Number(p.purchasePrice) || 0) > 0
          ? Number(p.purchasePrice) || 0
          : inwardsQty > 0
          ? inwardsValue / inwardsQty
          : 0;
      const openingValue = openingQty * unitCost;
      const closingValue = runningQty * unitCost;
      const cogs = soldQty * unitCost;
      const grossProfit = salesRevenue - cogs;
      const marginPercent = Math.abs(salesRevenue) > 0.001 ? (grossProfit / Math.abs(salesRevenue)) * 100 : 0;

      return {
        product: p,
        stockGroup: resolveProductStockGroup(p),
        openingQty,
        openingValue,
        inwardsQty,
        inwardsValue,
        outwardsQty,
        outwardsValue,
        closingQty: runningQty,
        closingValue,
        unitCost,
        soldQty,
        salesRevenue,
        cogs,
        grossProfit,
        marginPercent,
      };
    });

    return {
      rows,
      totalOpeningValue: rows.reduce((s, r) => s + r.openingValue, 0),
      totalInwardsValue: rows.reduce((s, r) => s + r.inwardsValue, 0),
      totalOutwardsValue: rows.reduce((s, r) => s + r.outwardsValue, 0),
      totalClosingValue: rows.reduce((s, r) => s + r.closingValue, 0),
      totalSalesRevenue: rows.reduce((s, r) => s + r.salesRevenue, 0),
      totalCogs: rows.reduce((s, r) => s + r.cogs, 0),
      totalGrossProfit: rows.reduce((s, r) => s + r.grossProfit, 0),
    };
  }, [products, vouchers, dateRange.from, dateRange.to, selectedStockGroup, stockSearchTerm, resolveProductStockGroup]);

  const fundFlowData = React.useMemo(() => {
    const dayBeforeFrom = getPreviousDayStr(dateRange.from);
    const hasPriorPeriod = dateRange.from > '2000-01-01';

    const getGroupSignedAsOf = (groups: string[], asOf: string, negate: boolean = false) => {
      const sum = reportLedgers
        .filter(l => groups.includes(l.group))
        .reduce((s, l) => s + getLedgerBalanceAsOf(l.id!, asOf), 0);
      return negate ? -sum : sum;
    };

    const getOpeningStockVal = () =>
      products.reduce((s, p) => s + (Number(p.openingStock) || 0) * (Number(p.purchasePrice) || 0), 0);

    const openFin = hasPriorPeriod
      ? calculateFinancialSummary(reportLedgers, vouchers, products, godowns, dayBeforeFrom)
      : null;

    const closeStockVal = financialData.closingStockValue;
    const openStockVal = openFin ? openFin.closingStockValue : getOpeningStockVal();

    const getOpeningCashBankDebtors = (groups: string[], negate: boolean = false) => {
      if (hasPriorPeriod) return getGroupSignedAsOf(groups, dayBeforeFrom, negate);
      return reportLedgers
        .filter(l => groups.includes(l.group))
        .reduce((s, l) => {
          const cat = getGroupCategory(l.group);
          let op = Number(l.openingBalance) || 0;
          if (l.balanceType === 'Cr' || (l.balanceType !== 'Dr' && (cat === 'Liabilities' || cat === 'Income'))) {
            op = -Math.abs(op);
          } else {
            op = Math.abs(op);
          }
          return s + (negate ? -op : op);
        }, 0);
    };

    const wcItems = [
      {
        label: 'Cash-in-Hand & Bank Balances',
        kind: 'Asset' as const,
        opening: getOpeningCashBankDebtors(['Cash-in-Hand', 'Bank Accounts']),
        closing: getGroupSignedAsOf(['Cash-in-Hand', 'Bank Accounts'], dateRange.to),
      },
      {
        label: 'Sundry Debtors (Receivables)',
        kind: 'Asset' as const,
        opening: getOpeningCashBankDebtors(['Sundry Debtors']),
        closing: getGroupSignedAsOf(['Sundry Debtors'], dateRange.to),
      },
      {
        label: 'Closing Stock / Inventory',
        kind: 'Asset' as const,
        opening: openStockVal,
        closing: closeStockVal,
      },
      {
        label: 'Other Current Assets & Advances',
        kind: 'Asset' as const,
        opening: getOpeningCashBankDebtors(['Current Assets', 'Deposits (Asset)', 'Loans & Advances (Asset)', 'Misc. Expenses (Asset)']),
        closing: getGroupSignedAsOf(['Current Assets', 'Deposits (Asset)', 'Loans & Advances (Asset)', 'Misc. Expenses (Asset)'], dateRange.to),
      },
      {
        label: 'Sundry Creditors (Payables)',
        kind: 'Liability' as const,
        opening: getOpeningCashBankDebtors(['Sundry Creditors'], true),
        closing: getGroupSignedAsOf(['Sundry Creditors'], dateRange.to, true),
      },
      {
        label: 'Duties & Taxes',
        kind: 'Liability' as const,
        opening: getOpeningCashBankDebtors(['Duties & Taxes'], true),
        closing: getGroupSignedAsOf(['Duties & Taxes'], dateRange.to, true),
      },
      {
        label: 'Other Current Liabilities & Provisions',
        kind: 'Liability' as const,
        opening: getOpeningCashBankDebtors(['Current Liabilities', 'Provisions', 'Suspense Account'], true),
        closing: getGroupSignedAsOf(['Current Liabilities', 'Provisions', 'Suspense Account'], dateRange.to, true),
      },
    ].map(item => {
      const delta = item.closing - item.opening;
      // For Asset: increase => +WC; For Liability: increase => -WC
      const wcImpact = item.kind === 'Asset' ? delta : -delta;
      return {
        ...item,
        delta,
        wcImpact,
      };
    });

    const openingWorkingCapital = wcItems.reduce(
      (s, it) => s + (it.kind === 'Asset' ? it.opening : -it.opening),
      0
    );
    const closingWorkingCapital = wcItems.reduce(
      (s, it) => s + (it.kind === 'Asset' ? it.closing : -it.closing),
      0
    );
    const netChangeInWorkingCapital = closingWorkingCapital - openingWorkingCapital;

    // Non-current movements -> Sources & Applications
    const periodProfit = openFin
      ? financialData.currentNetProfit - openFin.currentNetProfit
      : financialData.currentNetProfit;

    const capitalChange =
      getGroupSignedAsOf(['Capital Account', 'Reserves & Surplus'], dateRange.to, true) -
      getOpeningCashBankDebtors(['Capital Account', 'Reserves & Surplus'], true);

    const loanChange =
      getGroupSignedAsOf(['Loans (Liability)', 'Secured Loans', 'Unsecured Loans', 'Bank OCC A/c', 'Bank OD A/c'], dateRange.to, true) -
      getOpeningCashBankDebtors(['Loans (Liability)', 'Secured Loans', 'Unsecured Loans', 'Bank OCC A/c', 'Bank OD A/c'], true);

    const fixedAssetChange =
      getGroupSignedAsOf(['Fixed Assets'], dateRange.to) -
      getOpeningCashBankDebtors(['Fixed Assets']);

    const investmentChange =
      getGroupSignedAsOf(['Investments'], dateRange.to) -
      getOpeningCashBankDebtors(['Investments']);

    const sources: { label: string; amount: number }[] = [];
    const applications: { label: string; amount: number }[] = [];

    if (periodProfit > 0.005) sources.push({ label: 'Funds from Operations (Net Profit)', amount: periodProfit });
    else if (periodProfit < -0.005) applications.push({ label: 'Net Operating Loss (Outflow)', amount: Math.abs(periodProfit) });

    if (capitalChange > 0.005) sources.push({ label: 'Capital Introduced / Reserves Added', amount: capitalChange });
    else if (capitalChange < -0.005) applications.push({ label: 'Capital Drawings / Withdrawals', amount: Math.abs(capitalChange) });

    if (loanChange > 0.005) sources.push({ label: 'Long-Term Borrowings & Loans Raised', amount: loanChange });
    else if (loanChange < -0.005) applications.push({ label: 'Repayment of Loans & Borrowings', amount: Math.abs(loanChange) });

    if (fixedAssetChange < -0.005) sources.push({ label: 'Sale / Disposal of Fixed Assets', amount: Math.abs(fixedAssetChange) });
    else if (fixedAssetChange > 0.005) applications.push({ label: 'Purchase of Fixed Assets', amount: fixedAssetChange });

    if (investmentChange < -0.005) sources.push({ label: 'Realisation / Sale of Investments', amount: Math.abs(investmentChange) });
    else if (investmentChange > 0.005) applications.push({ label: 'Purchase of Investments', amount: investmentChange });

    if (netChangeInWorkingCapital < -0.005) {
      sources.push({ label: 'Net Decrease in Working Capital', amount: Math.abs(netChangeInWorkingCapital) });
    } else if (netChangeInWorkingCapital > 0.005) {
      applications.push({ label: 'Net Increase in Working Capital', amount: netChangeInWorkingCapital });
    }

    const totalSources = sources.reduce((s, x) => s + x.amount, 0);
    const totalApplications = applications.reduce((s, x) => s + x.amount, 0);

    return {
      wcItems,
      openingWorkingCapital,
      closingWorkingCapital,
      netChangeInWorkingCapital,
      sources,
      applications,
      totalSources,
      totalApplications,
    };
  }, [reportLedgers, vouchers, products, godowns, financialData, dateRange.from, dateRange.to, getPreviousDayStr]);

  const exportToExcel = () => {
    let data: any[] = [];
    let filename = "Accounting_Report.xlsx";

    if (reportType === 'STOCK') {
      if (stockSummaryViewMode === 'BILL') {
        data = stockSummaryModel.billEntries.map((b) => ({
          'Date': b.date,
          'Voucher Type': b.voucherType,
          'Bill / Vch No.': b.voucherNumber,
          'Party Name': b.partyName,
          'Stock Item': b.product.name,
          'Stock Group': b.groupName,
          'Unit': b.unit,
          'Inwards Qty': b.inQty,
          'Inwards Rate': b.inRate,
          'Inwards Value': b.inValue,
          'Outwards Qty': b.outQty,
          'Outwards Rate': b.outRate,
          'Outwards Value': b.outValue,
          'Closing Qty': b.closingQty,
          'Closing Value': b.closingValue,
        }));
        filename = 'Stock_Summary_Billwise.xlsx';
      } else {
        data = [...filteredStockProducts]
          .sort((a, b) => resolveProductStockGroup(a).localeCompare(resolveProductStockGroup(b)) || a.name.localeCompare(b.name))
          .map(p => {
            const { inwards, outwards } = getStockStats(p.id!);
            const closingQty = (p.id && calculatedProductStocks[p.id] !== undefined) ? calculatedProductStocks[p.id] : (p.stockQuantity || 0);
            return {
              [t('product_name')]: p.name,
              'Stock Group': resolveProductStockGroup(p),
              [t('hsn_code')]: p.hsnCode || '',
              [t('opening_qty')]: p.openingStock || 0,
              [t('inwards_purchase')]: inwards,
              [t('outwards_sales')]: outwards,
              [t('closing_qty')]: closingQty,
              [t('unit')]: p.unit,
              [t('rate')]: p.purchasePrice,
              [t('value')]: closingQty * p.purchasePrice
            };
          });
        filename = "Stock_Summary.xlsx";
      }
    } else if (reportType === 'POS_REGISTER') {
      data = vouchers
        .filter(v => v.type === 'Sales' && v.isPos && v.date >= dateRange.from && v.date <= dateRange.to)
        .map(v => {
          const cashAmt = v.posPaymentMode === 'Cash' ? (v.totalAmount || 0) : (v.posPaymentMode === 'Multi-Mode' ? (v.posCashAmount || 0) : 0);
          const cardAmt = v.posPaymentMode === 'Card' ? (v.totalAmount || 0) : (v.posPaymentMode === 'Multi-Mode' ? (v.posCardAmount || 0) : 0);
          return {
            'Date': v.date,
            'Invoice No': v.voucherNumber,
            'Customer Name': ledgers.find(l => l.id === v.ledgerId)?.name || 'Walk-in Customer',
            'Payment Mode': v.posPaymentMode || 'Cash',
            'Sub Total': v.amount || 0,
            'Tax (GST)': (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0),
            'Total Amount': v.totalAmount || 0,
            'Cash Amount': cashAmt,
            'Card Amount': cardAmt,
          };
        });
      filename = `POS_Register_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'CASH_BOOK' || reportType === 'BANK_BOOK') {
      const book = reportType === 'CASH_BOOK' ? cashBookData : bankBookData;
      data = [
        {
          [t('date')]: dateRange.from,
          'Voucher': 'Opening Balance',
          'Particulars': reportType === 'CASH_BOOK' ? 'Cash-in-Hand' : 'Bank Account',
          [t('debit')]: book.openingBalance > 0 ? book.openingBalance : 0,
          [t('credit')]: book.openingBalance < 0 ? Math.abs(book.openingBalance) : 0,
          [t('balance')]: formatBalance(book.openingBalance)
        },
        ...book.entries.map(e => ({
          [t('date')]: e.voucher.date,
          'Voucher': `${e.voucher.type} #${e.voucher.voucherNumber}`,
          'Particulars': e.particulars,
          [t('debit')]: e.debit,
          [t('credit')]: e.credit,
          [t('balance')]: formatBalance(e.balance)
        }))
      ];
      filename = `${reportType === 'CASH_BOOK' ? 'Cash_Book' : 'Bank_Book'}_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'SALES_REGISTER' || reportType === 'PURCHASE_REGISTER') {
      const reg = reportType === 'SALES_REGISTER' ? salesRegisterData : purchaseRegisterData;
      if (registerViewMode === 'MONTHLY') {
        data = reg.monthlyRows.map(m => ({
          'Month': m.monthLabel,
          'Vouchers': m.count,
          'Gross Taxable': m.grossTaxable,
          'Returns / Notes': m.returnTaxable,
          'Net Taxable': m.netTaxable,
          'CGST': m.cgst,
          'SGST / UTGST': m.sgstUtgst,
          'IGST': m.igst,
          'Net Total': m.netTotal,
        }));
      } else {
        data = reg.rows.map(r => ({
          'Date': r.voucher.date,
          'Voucher Type': r.voucher.type,
          'Voucher No': r.voucher.voucherNumber,
          'Party Name': r.partyName,
          'GSTIN': r.gstin,
          'Taxable': r.taxable,
          'CGST': r.cgst,
          'SGST / UTGST': r.sgstUtgst,
          'IGST': r.igst,
          'Total Amount': r.total,
        }));
      }
      filename = `${reportType === 'SALES_REGISTER' ? 'Sales_Register' : 'Purchase_Register'}_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'STOCK_MOVEMENT') {
      if (stockMovementTab === 'PROFITABILITY') {
        data = stockMovementData.rows.map(r => ({
          'Item Name': r.product.name,
          'Stock Group': r.stockGroup,
          'Unit': r.product.unit,
          'Net Sold Qty': r.soldQty,
          'Sales Revenue': r.salesRevenue,
          'Cost of Goods Sold': r.cogs,
          'Gross Profit': r.grossProfit,
          'Margin %': Number(r.marginPercent.toFixed(1)),
        }));
        filename = `Item_Profitability_${dateRange.from}_to_${dateRange.to}.xlsx`;
      } else {
        data = stockMovementData.rows.map(r => ({
          'Item Name': r.product.name,
          'Stock Group': r.stockGroup,
          'Unit': r.product.unit,
          'Opening Qty': r.openingQty,
          'Opening Value': r.openingValue,
          'Inwards Qty': r.inwardsQty,
          'Inwards Value': r.inwardsValue,
          'Outwards Qty': r.outwardsQty,
          'Outwards Value': r.outwardsValue,
          'Closing Qty': r.closingQty,
          'Closing Value': r.closingValue,
        }));
        filename = `Stock_Movement_${dateRange.from}_to_${dateRange.to}.xlsx`;
      }
    } else if (reportType === 'FUND_FLOW') {
      data = [
        ...fundFlowData.sources.map(s => ({ 'Section': 'Source of Funds', 'Particulars': s.label, 'Amount': s.amount })),
        ...fundFlowData.applications.map(a => ({ 'Section': 'Application of Funds', 'Particulars': a.label, 'Amount': a.amount })),
        ...fundFlowData.wcItems.map(w => ({ 'Section': 'Working Capital Schedule', 'Particulars': `${w.label} (${w.kind})`, 'Amount': w.wcImpact, 'Opening': w.opening, 'Closing': w.closing })),
      ];
      filename = `Fund_Flow_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'DAYBOOK') {
      data = vouchers
        .filter(v => v.date >= dateRange.from && v.date <= dateRange.to)
        .map(v => ({
          [t('date')]: v.date,
          [t('type')]: v.type,
          [t('number')]: v.voucherNumber,
          [t('particulars')]: ledgers.find(l => l.id === v.ledgerId)?.name || t('unknown'),
          [t('amount')]: v.totalAmount,
          [t('narration')]: v.narration
        }));
      filename = `Daybook_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'LEDGER') {
      const ledger = ledgers.find(l => l.id === selectedLedgerId);
      let balance = ledger?.openingBalance || 0;
      data = vouchers
        .filter(v => (v.ledgerId === selectedLedgerId || v.salesPurchaseLedgerId === selectedLedgerId || v.debitLedgerId === selectedLedgerId || v.creditLedgerId === selectedLedgerId || v.items?.some(i => i.ledgerId === selectedLedgerId)) && v.date >= dateRange.from && v.date <= dateRange.to)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(v => {
          const ledgerChange = getVoucherLedgerChange(v, selectedLedgerId);
          if (Math.abs(ledgerChange) < 0.001) return null;
          const debit = ledgerChange > 0 ? ledgerChange : 0;
          const credit = ledgerChange < 0 ? -ledgerChange : 0;
          balance += (debit - credit);
          return {
            [t('date')]: v.date,
            [t('voucher')]: `${v.type} #${v.voucherNumber}`,
            [t('debit')]: debit,
            [t('credit')]: credit,
            [t('balance')]: formatBalance(balance)
          };
        })
        .filter(Boolean) as any[];
      filename = `Ledger_${ledger?.name || 'Report'}.xlsx`;
    } else if (reportType === 'TRIAL_BALANCE') {
      data = reportLedgers.map(l => {
        const balance = getLedgerBalanceAsOf(l.id!, dateRange.to);
        return {
          [t('ledger_name')]: l.name,
          [t('group')]: l.group,
          [t('debit')]: balance > 0 ? balance : 0,
          [t('credit')]: balance < 0 ? Math.abs(balance) : 0
        };
      });
      filename = `Trial_Balance_${dateRange.to}.xlsx`;
    } else if (reportType === 'CASH_FLOW') {
      const inflows = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && (v.type === 'Receipt' || v.type === 'Sales'));
      const outflows = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && (v.type === 'Payment' || v.type === 'Purchase'));
      
      data = [
        ...inflows.map(v => ({ [t('type')]: t('inflow'), [t('date')]: v.date, [t('voucher')]: `${v.type} #${v.voucherNumber}`, [t('particulars')]: ledgers.find(l => l.id === v.ledgerId)?.name, [t('amount')]: v.totalAmount })),
        ...outflows.map(v => ({ [t('type')]: t('outflow'), [t('date')]: v.date, [t('voucher')]: `${v.type} #${v.voucherNumber}`, [t('particulars')]: ledgers.find(l => l.id === v.ledgerId)?.name, [t('amount')]: -v.totalAmount }))
      ];
      filename = `Cash_Flow_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'PL') {
      const totalTradingDr = financialData.openingStockValue + financialData.purchaseTotal + financialData.directExpTotal + financialData.grossProfit;
      const totalTradingCr = financialData.salesTotal + financialData.directIncTotal + financialData.closingStockValue;
      
      const totalPlDr = financialData.indirectExpTotal + (financialData.netProfit > 0 ? financialData.netProfit : 0);
      const totalPlCr = financialData.indirectIncTotal + financialData.grossProfit + (financialData.netProfit < 0 ? Math.abs(financialData.netProfit) : 0);

      data = [
        { [t('particulars')]: t('opening_stock'), [t('amount')]: financialData.openingStockValue },
        { [t('particulars')]: t('purchase_accounts'), [t('amount')]: financialData.purchaseTotal },
        { [t('particulars')]: t('direct_expenses'), [t('amount')]: financialData.directExpTotal },
        { [t('particulars')]: t('gross_profit'), [t('amount')]: financialData.grossProfit },
        { [t('particulars')]: t('total_trading_dr'), [t('amount')]: totalTradingDr },
        { [t('particulars')]: '---', [t('amount')]: '---' },
        { [t('particulars')]: t('sales_accounts'), [t('amount')]: financialData.salesTotal },
        { [t('particulars')]: t('direct_incomes'), [t('amount')]: financialData.directIncTotal },
        { [t('particulars')]: t('closing_stock'), [t('amount')]: financialData.closingStockValue },
        { [t('particulars')]: t('total_trading_cr'), [t('amount')]: totalTradingCr },
        { [t('particulars')]: '---', [t('amount')]: '---' },
        { [t('particulars')]: t('indirect_expenses'), [t('amount')]: financialData.indirectExpTotal },
        { [t('particulars')]: t('net_profit'), [t('amount')]: financialData.netProfit > 0 ? financialData.netProfit : 0 },
        { [t('particulars')]: t('total_pl_dr'), [t('amount')]: totalPlDr },
        { [t('particulars')]: '---', [t('amount')]: '---' },
        { [t('particulars')]: t('indirect_incomes'), [t('amount')]: financialData.indirectIncTotal },
        { [t('particulars')]: t('gross_profit_bf'), [t('amount')]: financialData.grossProfit },
        { [t('particulars')]: t('net_loss'), [t('amount')]: financialData.netProfit < 0 ? Math.abs(financialData.netProfit) : 0 },
        { [t('particulars')]: t('total_pl_cr'), [t('amount')]: totalPlCr }
      ];
      filename = `Profit_Loss_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'BS') {
      const capitalGroups = ['Capital Account', 'Reserves & Surplus'];
      const loanLiabGroups = ['Loans (Liability)', 'Secured Loans', 'Unsecured Loans', 'Bank OCC A/c', 'Bank OD A/c'];
      const currentLiabGroups = ['Current Liabilities', 'Provisions', 'Sundry Creditors', 'Suspense Account', 'Branch / Divisions'];

      const fixedAssetGroups = ['Fixed Assets'];
      const investmentGroups = ['Investments'];
      const currentAssetGroups = ['Current Assets', 'Bank Accounts', 'Cash-in-Hand', 'Sundry Debtors', 'Deposits (Asset)', 'Loans & Advances (Asset)', 'Misc. Expenses (Asset)'];

      const isPL = (name: string) => {
        const n = name.toLowerCase();
        return n === 'profit & loss a/c' || n === 'profit & loss' || n === 'p & l a/c' || n === 'p&l a/c' || n.includes('profit & loss') || n.includes('p & l') || n.includes('p&l');
      };

      const getGroupBalance = (groups: string[]) => {
        return ledgers
          .filter(l => groups.includes(l.group) && !isPL(l.name))
          .reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
      };

      const capitalBal = -getGroupBalance(capitalGroups);
      const loansBal = -getGroupBalance(loanLiabGroups);
      const currentLiabBal = -getGroupBalance(currentLiabGroups);

      const fixedAssetsBal = getGroupBalance(fixedAssetGroups);
      const investmentsBal = getGroupBalance(investmentGroups);
      const currentAssetsBal = getGroupBalance(currentAssetGroups);

      const totalDrOpening = ledgers
        .filter(l => !isPL(l.name))
        .reduce((sum, l) => {
          const cat = getGroupCategory(l.group);
          let opening = l.openingBalance || 0;
          if (cat === 'Liabilities' || cat === 'Income') opening = -opening;
          return sum + (opening > 0 ? opening : 0);
        }, 0);
      const totalCrOpening = ledgers
        .filter(l => !isPL(l.name))
        .reduce((sum, l) => {
          const cat = getGroupCategory(l.group);
          let opening = l.openingBalance || 0;
          if (cat === 'Liabilities' || cat === 'Income') opening = -opening;
          return sum + (opening < 0 ? Math.abs(opening) : 0);
        }, 0);
      const diffOpening = totalDrOpening - totalCrOpening;

      const gstOnSales = vouchers
        .filter(v => v.date <= dateRange.to && ['Sales', 'Debit Note', 'Purchase Return'].includes(v.type))
        .reduce((sum, v) => sum + (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0), 0);
      
      const gstOnPurchases = vouchers
        .filter(v => v.date <= dateRange.to && ['Purchase', 'Credit Note', 'Sales Return'].includes(v.type))
        .reduce((sum, v) => sum + (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0), 0);

      const gstTotal = gstOnSales - gstOnPurchases;
      const stockValue = financialData.closingStockValue;
      const netProfit = financialData.netProfit;

      const totalLiabilitiesRaw = capitalBal + loansBal + currentLiabBal + 
        (gstTotal > 0 ? gstTotal : 0) + 
        (diffOpening > 0 ? diffOpening : 0) + 
        (netProfit > 0 ? netProfit : 0);

      const totalAssetsRaw = fixedAssetsBal + investmentsBal + currentAssetsBal + stockValue + 
        (gstTotal < 0 ? Math.abs(gstTotal) : 0) + 
        (diffOpening < 0 ? Math.abs(diffOpening) : 0) + 
        (netProfit < 0 ? Math.abs(netProfit) : 0);
        
      const diffInBooks = totalLiabilitiesRaw - totalAssetsRaw;
      const grandTotal = Math.max(totalLiabilitiesRaw, totalAssetsRaw);

      data = [
        { [t('liabilities')]: t('capital_account'), [t('liabilities_amount')]: Math.abs(capitalBal), [t('assets')]: t('fixed_assets'), [t('assets_amount')]: fixedAssetsBal },
        { [t('liabilities')]: t('loans_liability'), [t('liabilities_amount')]: Math.abs(loansBal), [t('assets')]: t('investments'), [t('assets_amount')]: investmentsBal },
        { [t('liabilities')]: t('current_liabilities'), [t('liabilities_amount')]: Math.abs(currentLiabBal + gstTotal + diffOpening), [t('assets')]: t('current_assets'), [t('assets_amount')]: currentAssetsBal },
        { [t('liabilities')]: t('profit_loss_account'), [t('liabilities_amount')]: netProfit > 0 ? netProfit : 0, [t('assets')]: t('closing_stock'), [t('assets_amount')]: stockValue },
        { [t('liabilities')]: diffInBooks < -0.01 ? 'Capital A/c' : '', [t('liabilities_amount')]: diffInBooks < -0.01 ? Math.abs(diffInBooks) : 0, [t('assets')]: netProfit < 0 ? t('profit_loss_account_loss') : (diffInBooks > 0.01 ? 'Capital A/c' : ''), [t('assets_amount')]: netProfit < 0 ? Math.abs(netProfit) : (diffInBooks > 0.01 ? Math.abs(diffInBooks) : 0) },
        { [t('liabilities')]: t('total'), [t('liabilities_amount')]: grandTotal, [t('assets')]: t('total'), [t('assets_amount')]: grandTotal }
      ];
      filename = `Balance_Sheet_${dateRange.to}.xlsx`;
    } else if (reportType === 'COST_CENTER') {
      const filteredCostCenters = costCenters.filter(cc => {
        if (selectedCostCenterId !== 'all') return cc.id === selectedCostCenterId;
        if (selectedCostCategoryId !== 'all') {
          if (selectedCostCategoryId === 'primary') return !cc.categoryId;
          return cc.categoryId === selectedCostCategoryId;
        }
        return true;
      });
      const costCenterBalances: Record<string, { dr: number, cr: number }> = {};
      filteredCostCenters.forEach(cc => {
        costCenterBalances[cc.id] = { dr: 0, cr: 0 };
      });
      vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v)).forEach(v => {
        v.items?.forEach(item => {
          item.costCenterAllocations?.forEach(alloc => {
            if (costCenterBalances[alloc.costCenterId]) {
              let isDr = item.type === 'Dr';
              if (v.mode === 'Invoice') {
                if (['Sales', 'Credit Note', 'Receipt'].includes(v.type)) {
                  isDr = false;
                } else {
                  isDr = true;
                }
              }
              if (isDr) {
                costCenterBalances[alloc.costCenterId].dr += alloc.amount;
              } else {
                costCenterBalances[alloc.costCenterId].cr += alloc.amount;
              }
            }
          });
        });
      });

      costCategories.forEach(cat => {
        const catCenters = filteredCostCenters.filter(cc => cc.categoryId === cat.id);
        if (catCenters.length > 0) {
          const catDr = catCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.dr || 0), 0);
          const catCr = catCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.cr || 0), 0);
          const catBal = catDr - catCr;
          data.push({
            'Category / Cost Centre': cat.name,
            'Total Debit': catDr,
            'Total Credit': catCr,
            'Net Balance': catBal
          });
          catCenters.forEach(cc => {
            const bal = (costCenterBalances[cc.id]?.dr || 0) - (costCenterBalances[cc.id]?.cr || 0);
            data.push({
              'Category / Cost Centre': `  ${cc.name}`,
              'Total Debit': costCenterBalances[cc.id]?.dr || 0,
              'Total Credit': costCenterBalances[cc.id]?.cr || 0,
              'Net Balance': bal
            });
          });
        }
      });
      if (filteredCostCenters.filter(cc => !cc.categoryId).length > 0) {
        const noCatCenters = filteredCostCenters.filter(cc => !cc.categoryId);
        const catDr = noCatCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.dr || 0), 0);
        const catCr = noCatCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.cr || 0), 0);
        const catBal = catDr - catCr;
        data.push({
          'Category / Cost Centre': 'Primary Cost Category',
          'Total Debit': catDr,
          'Total Credit': catCr,
          'Net Balance': catBal
        });
        filteredCostCenters.filter(cc => !cc.categoryId).forEach(cc => {
          const bal = (costCenterBalances[cc.id]?.dr || 0) - (costCenterBalances[cc.id]?.cr || 0);
          data.push({
            'Category / Cost Centre': `  ${cc.name}`,
            'Total Debit': costCenterBalances[cc.id]?.dr || 0,
            'Total Credit': costCenterBalances[cc.id]?.cr || 0,
            'Net Balance': bal
          });
        });
      }
      filename = `Cost_Centre_Report_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else if (reportType === 'BUDGET_VARIANCE') {
      data = budgetVarianceRows.map(r => ({
        'Scope': r.scope,
        'Particulars': r.targetName,
        'Allocation Type': r.allocationType,
        'Budget Amount': r.budgetAmount,
        'Actual Amount': r.actualAmount,
        'Variance': r.varianceAmount,
        'Utilization %': Number(r.utilizationPercent.toFixed(1)),
        'Status': r.statusLabel
      }));
      filename = `Budget_Variance_${(activeBudget?.name || 'Budget').replace(/\s+/g, '_')}.xlsx`;
    } else if (reportType === 'SCENARIO_REPORT') {
      data = (scenarioProjection?.rows || []).map(r => ({
        'Ledger Name': r.ledgerName,
        'Group': r.group,
        'Category': r.category,
        'Actual Balance': r.actual,
        'Scenario Projected': r.projected,
        'Impact Delta': r.delta
      }));
      filename = `Scenario_Projection_${(activeScenario?.name || 'Scenario').replace(/\s+/g, '_')}.xlsx`;
    } else if (reportType === 'RATIO_ANALYSIS') {
      data = ratioAnalysisData.rows.map(r => ({
        'Category': r.category,
        'Financial Ratio': r.name,
        'Formula': r.formula,
        'Computed Value': r.valueDisplay,
        'Benchmark': r.benchmark,
        'Status': r.status
      }));
      filename = `Ratio_Analysis_${dateRange.to}.xlsx`;
    } else if (reportType === 'GST' && gstSubTab === 'HSN_SUMMARY') {
      data = hsnSummaryRows.map(r => ({
        'HSN / SAC': r.hsnCode,
        'Description': r.description,
        'UQC': r.uqc,
        'GST Rate %': r.gstRate,
        'Total Qty': r.totalQty,
        'Taxable Value': r.taxableValue,
        'CGST': r.cgst,
        'SGST': r.sgst,
        'IGST': r.igst,
        'Total Tax': r.totalTax,
        'Invoice Value': r.invoiceValue
      }));
      filename = `HSN_Summary_${hsnSupplyScope}_${dateRange.from}_to_${dateRange.to}.xlsx`;
    } else {
      data = vouchers.map(v => ({
        [t('date')]: v.date,
        [t('type')]: v.type,
        [t('voucher_number')]: v.voucherNumber,
        [t('ledger')]: ledgers.find(l => l.id === v.ledgerId)?.name || t('unknown'),
        [t('amount')]: v.amount,
        [t('gst')]: (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0),
        [t('total')]: v.totalAmount,
        [t('narration')]: v.narration
      }));
    }

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      ws,
      reportType === 'STOCK'
        ? "Stock"
        : reportType === 'STOCK_MOVEMENT'
        ? (stockMovementTab === 'PROFITABILITY' ? "Item Profitability" : "Stock Movement")
        : reportType === 'CASH_BOOK'
        ? "Cash Book"
        : reportType === 'BANK_BOOK'
        ? "Bank Book"
        : reportType === 'SALES_REGISTER'
        ? "Sales Register"
        : reportType === 'PURCHASE_REGISTER'
        ? "Purchase Register"
        : reportType === 'FUND_FLOW'
        ? "Fund Flow"
        : reportType === 'BUDGET_VARIANCE'
        ? "Budget Variance"
        : reportType === 'SCENARIO_REPORT'
        ? "Scenario Projection"
        : reportType === 'RATIO_ANALYSIS'
        ? "Ratio Analysis"
        : reportType === 'GST' && gstSubTab === 'HSN_SUMMARY'
        ? "HSN Summary"
        : "Vouchers"
    );
    XLSX.writeFile(wb, filename);
  };

  const getActiveReportPrintMeta = () => {
    const selectedLedgerObj = ledgers.find(l => l.id === selectedLedgerId);
    let title = 'Accounting Report';
    let subtitle = activeCompany?.financialYear ? `FY: ${activeCompany.financialYear}` : '';

    switch (reportType) {
      case 'DAYBOOK':
        title = 'Day Book Register';
        break;
      case 'CASH_BOOK':
        title = 'Cash Book Register';
        subtitle = selectedCashLedgerId === 'ALL' ? 'All Cash-in-Hand Accounts' : (cashLedgers.find(l => l.id === selectedCashLedgerId)?.name || subtitle);
        break;
      case 'BANK_BOOK':
        title = 'Bank Book Register';
        subtitle = !selectedBankLedgerId || selectedBankLedgerId === 'ALL' ? 'All Bank Accounts' : (bankLedgers.find(l => l.id === selectedBankLedgerId)?.name || subtitle);
        break;
      case 'SALES_REGISTER':
        title = registerViewMode === 'MONTHLY' ? 'Sales Register — Monthly Summary' : 'Sales Register (Sales & Returns)';
        break;
      case 'PURCHASE_REGISTER':
        title = registerViewMode === 'MONTHLY' ? 'Purchase Register — Monthly Summary' : 'Purchase Register (Purchases & Returns)';
        break;
      case 'LEDGER':
        title = selectedLedgerObj ? `Ledger Statement: ${selectedLedgerObj.name}` : 'Ledger Account Statement';
        if (selectedLedgerObj?.group) subtitle = `Group: ${selectedLedgerObj.group}`;
        break;
      case 'PL':
        title = 'Trading & Profit and Loss Account';
        break;
      case 'BS':
        title = 'Balance Sheet';
        break;
      case 'TRIAL_BALANCE':
        title = 'Trial Balance';
        break;
      case 'STOCK':
        title = 'Stock Summary Statement';
        if (selectedStockGroup !== 'ALL') subtitle = `Stock Group: ${selectedStockGroup}`;
        break;
      case 'STOCK_MOVEMENT':
        title = stockMovementTab === 'PROFITABILITY' ? 'Item-wise Profitability Statement' : 'Stock Movement Register';
        if (selectedStockGroup !== 'ALL') subtitle = `Stock Group: ${selectedStockGroup}`;
        break;
      case 'GODOWN_SUMMARY':
        title = 'Godown-wise Stock Summary';
        break;
      case 'GST':
        title = gstSubTab === 'HSN_SUMMARY' ? `HSN / SAC Summary (${hsnSupplyScope})` : 'GST Summary & Tax Register';
        break;
      case 'OUTSTANDING':
        title = outstandingType === 'RECEIVABLES' ? 'Bills Receivable (Sundry Debtors)' : 'Bills Payable (Sundry Creditors)';
        break;
      case 'CASH_FLOW':
        title = 'Cash Flow Statement';
        break;
      case 'FUND_FLOW':
        title = 'Fund Flow & Working Capital Statement';
        break;
      case 'BRS':
        title = 'Bank Reconciliation Statement (BRS)';
        break;
      case 'POS_REGISTER':
        title = 'POS Sales Register';
        break;
      case 'COST_CENTER':
        title = 'Cost Centre Breakup Statement';
        break;
      case 'BUDGET_VARIANCE':
        title = `Budget Variance Statement${activeBudget?.name ? `: ${activeBudget.name}` : ''}`;
        break;
      case 'SCENARIO_REPORT':
        title = `Scenario Projection${activeScenario?.name ? `: ${activeScenario.name}` : ''}`;
        break;
      case 'RATIO_ANALYSIS':
        title = 'Financial Ratio Analysis';
        break;
      case 'AUDIT_TRAIL':
        title = 'Audit Trail / Edit Log (MCA)';
        break;
    }

    return {
      title,
      subtitle,
      periodText: `Period: ${dateRange.from} to ${dateRange.to}`,
    };
  };

  const generatePDF = (action: 'download' | 'print' = 'download') => {
    const tEn = (key: string) => i18n.t(key, { lng: 'en' });
    const pdfCurr = getCompanySafeCurrencySymbol(activeCompany);
    const fmtC = (amt: number) => formatPdfCurrency(amt, pdfCurr);
    const fmtB = (amt: number) => formatPdfBalance(amt, pdfCurr);

    const isWideReport =
      reportType === 'STOCK' ||
      reportType === 'STOCK_MOVEMENT' ||
      reportType === 'SALES_REGISTER' ||
      reportType === 'PURCHASE_REGISTER' ||
      reportType === 'POS_REGISTER' ||
      reportType === 'BUDGET_VARIANCE' ||
      reportType === 'RATIO_ANALYSIS' ||
      reportType === 'GST';

    const doc = new jsPDF({
      orientation: isWideReport ? 'l' : 'p',
      unit: 'mm',
      format: 'a4',
    });

    const meta = getActiveReportPrintMeta();
    const startY = drawPdfLetterhead(doc, {
      company: activeCompany,
      reportTitle: meta.title,
      subtitle: meta.subtitle,
      periodText: meta.periodText,
      orientation: isWideReport ? 'l' : 'p',
    });

    let head: string[][] = [];
    let body: any[][] = [];
    let rightAlignCols: number[] = [];
    let centerAlignCols: number[] = [];

    if (reportType === 'CASH_BOOK' || reportType === 'BANK_BOOK') {
      const book = reportType === 'CASH_BOOK' ? cashBookData : bankBookData;
      head = [[tEn('date'), 'Voucher', 'Particulars', reportType === 'CASH_BOOK' ? 'Receipt (Dr)' : 'Deposit (Dr)', reportType === 'CASH_BOOK' ? 'Payment (Cr)' : 'Withdrawal (Cr)', tEn('balance')]];
      rightAlignCols = [3, 4, 5];
      body = [
        [
          dateRange.from,
          '-',
          { content: 'Opening Balance', styles: { fontStyle: 'bold', textColor: [15, 41, 66] } },
          book.openingBalance > 0 ? fmtC(book.openingBalance) : '-',
          book.openingBalance < 0 ? fmtC(Math.abs(book.openingBalance)) : '-',
          { content: fmtB(book.openingBalance), styles: { fontStyle: 'bold' } },
        ],
        ...book.entries.map(e => [
          e.voucher.date,
          `${e.voucher.type} #${e.voucher.voucherNumber}`,
          e.particulars,
          e.debit > 0 ? fmtC(e.debit) : '-',
          e.credit > 0 ? fmtC(e.credit) : '-',
          fmtB(e.balance),
        ]),
        [
          { content: 'Closing Totals', colSpan: 3, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(book.totalReceipts), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: fmtC(book.totalPayments), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: fmtB(book.closingBalance), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right', textColor: [15, 41, 66] } },
        ],
      ];
    } else if (reportType === 'SALES_REGISTER' || reportType === 'PURCHASE_REGISTER') {
      const reg = reportType === 'SALES_REGISTER' ? salesRegisterData : purchaseRegisterData;
      if (registerViewMode === 'MONTHLY') {
        head = [['Month', 'Vouchers', 'Gross Taxable', 'Returns', 'Net Taxable', 'CGST', 'SGST/UTGST', 'IGST', 'Net Total']];
        rightAlignCols = [1, 2, 3, 4, 5, 6, 7, 8];
        body = [
          ...reg.monthlyRows.map(m => [
            m.monthLabel,
            m.count.toString(),
            fmtC(m.grossTaxable),
            fmtC(m.returnTaxable),
            fmtC(m.netTaxable),
            fmtC(m.cgst),
            fmtC(m.sgstUtgst),
            fmtC(m.igst),
            fmtC(m.netTotal),
          ]),
          [
            { content: 'Total', colSpan: 4, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
            { content: fmtC(reg.netTaxable), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netCgst), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netSgstUtgst), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netIgst), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          ],
        ];
      } else {
        head = [['Date', 'Voucher', 'Party Name', 'GSTIN', 'Taxable', 'CGST', 'SGST/UTGST', 'IGST', 'Total']];
        rightAlignCols = [4, 5, 6, 7, 8];
        body = [
          ...reg.rows.map(r => [
            r.voucher.date,
            `${r.voucher.type} #${r.voucher.voucherNumber}`,
            r.partyName,
            r.gstin,
            fmtC(r.taxable),
            fmtC(r.cgst),
            fmtC(r.sgstUtgst),
            fmtC(r.igst),
            fmtC(r.total),
          ]),
          [
            { content: `Net Total (${reg.rows.length} Vouchers)`, colSpan: 4, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
            { content: fmtC(reg.netTaxable), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netCgst), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netSgstUtgst), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netIgst), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(reg.netTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          ],
        ];
      }
    } else if (reportType === 'STOCK_MOVEMENT') {
      if (stockMovementTab === 'PROFITABILITY') {
        head = [['Item Name', 'Stock Group', 'Sold Qty', 'Net Sales', 'COGS', 'Gross Profit', 'Margin %']];
        rightAlignCols = [2, 3, 4, 5, 6];
        body = [
          ...stockMovementData.rows.map(r => [
            r.product.name,
            r.stockGroup,
            `${r.soldQty} ${r.product.unit}`,
            fmtC(r.salesRevenue),
            fmtC(r.cogs),
            fmtC(r.grossProfit),
            `${r.marginPercent.toFixed(1)}%`,
          ]),
          [
            { content: 'Total Profitability', colSpan: 3, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
            { content: fmtC(stockMovementData.totalSalesRevenue), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(stockMovementData.totalCogs), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(stockMovementData.totalGrossProfit), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: stockMovementData.totalSalesRevenue > 0 ? `${((stockMovementData.totalGrossProfit / stockMovementData.totalSalesRevenue) * 100).toFixed(1)}%` : '0.0%', styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          ],
        ];
      } else {
        head = [['Item Name', 'Stock Group', 'Opening', 'Inwards', 'Outwards', 'Closing', 'Closing Value']];
        rightAlignCols = [2, 3, 4, 5, 6];
        body = [
          ...stockMovementData.rows.map(r => [
            r.product.name,
            r.stockGroup,
            `${r.openingQty} ${r.product.unit}`,
            `+${r.inwardsQty} ${r.product.unit}`,
            `-${r.outwardsQty} ${r.product.unit}`,
            `${r.closingQty} ${r.product.unit}`,
            fmtC(r.closingValue),
          ]),
          [
            { content: 'Total Closing Valuation', colSpan: 6, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
            { content: fmtC(stockMovementData.totalClosingValue), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          ],
        ];
      }
    } else if (reportType === 'FUND_FLOW') {
      head = [['Statement Section', 'Particulars', 'Opening', 'Closing', 'Fund Impact / Amount']];
      rightAlignCols = [2, 3, 4];
      body = [
        [{ content: 'SOURCES & APPLICATIONS OF FUNDS', colSpan: 5, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } }],
        ...fundFlowData.sources.map(s => ['Source', s.label, '-', '-', fmtC(s.amount)]),
        ...fundFlowData.applications.map(a => ['Application', a.label, '-', '-', fmtC(a.amount)]),
        [{ content: 'WORKING CAPITAL CHANGES', colSpan: 5, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } }],
        ...fundFlowData.wcItems.map(w => [`WC (${w.kind})`, w.label, fmtC(w.opening), fmtC(w.closing), fmtC(w.wcImpact)]),
        [
          { content: 'Net Change in Working Capital', colSpan: 2, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(fundFlowData.openingWorkingCapital), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: fmtC(fundFlowData.closingWorkingCapital), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: fmtC(fundFlowData.netChangeInWorkingCapital), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        ],
      ];
    } else if (reportType === 'STOCK') {
      head = [[tEn('product'), 'Stock Group', tEn('hsn_code'), tEn('opening'), tEn('inwards'), tEn('outwards'), tEn('closing'), tEn('value')]];
      rightAlignCols = [3, 4, 5, 6, 7];
      centerAlignCols = [2];
      body = [...filteredStockProducts]
        .sort((a, b) => resolveProductStockGroup(a).localeCompare(resolveProductStockGroup(b)) || a.name.localeCompare(b.name))
        .map(p => {
          const { inwards, outwards } = getStockStats(p.id!);
          const closingQty = (p.id && calculatedProductStocks[p.id] !== undefined) ? calculatedProductStocks[p.id] : (p.stockQuantity || 0);
          return [
            p.name,
            resolveProductStockGroup(p),
            p.hsnCode || '-',
            (p.openingStock || 0).toString(),
            inwards.toString(),
            outwards.toString(),
            `${closingQty} ${p.unit}`,
            fmtC(closingQty * p.purchasePrice)
          ];
        });
    } else if (reportType === 'GODOWN_SUMMARY') {
      head = [['Godown', 'Item Name', 'Available Stock', 'Stock Value']];
      rightAlignCols = [2, 3];
      body = [];
      canonicalGodownList.filter(g => selectedGodownId === 'all' || normalizeGodownKey(selectedGodownId, godowns) === g.id).forEach(g => {
        const godownProducts = products.filter(p => {
          const stock = calculateGodownStock(p.id!, g.id, vouchers, p.openingStock || 0, godowns);
          return stock !== 0;
        });
        if (godownProducts.length > 0) {
          body.push([{ content: g.name, colSpan: 4, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } }]);
          godownProducts.forEach(p => {
            const stock = calculateGodownStock(p.id!, g.id, vouchers, p.openingStock || 0, godowns);
            body.push([
              '',
              p.name,
              `${stock} ${p.unit}`,
              fmtC(stock * p.purchasePrice)
            ]);
          });
        }
      });
    } else if (reportType === 'DAYBOOK') {
      head = [[tEn('date'), tEn('type'), tEn('voucher_number'), tEn('particulars'), 'Taxable', 'Tax', tEn('amount')]];
      rightAlignCols = [4, 5, 6];
      const dayRows = vouchers
        .filter(v => v.date >= dateRange.from && v.date <= dateRange.to)
        .sort((a, b) => a.date.localeCompare(b.date));
      body = dayRows.map(v => [
        v.date,
        v.type,
        v.voucherNumber,
        ledgers.find(l => l.id === v.ledgerId)?.name || tEn('unknown'),
        fmtC(v.amount || 0),
        fmtC((v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0)),
        fmtC(v.totalAmount || 0)
      ]);
      const dayGrandTotal = dayRows.filter(v => v.status !== 'Cancelled').reduce((s, v) => s + (Number(v.totalAmount) || 0), 0);
      body.push([
        { content: `Total (${dayRows.length} Vouchers)`, colSpan: 6, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
        { content: fmtC(dayGrandTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } }
      ]);
    } else if (reportType === 'LEDGER') {
      const ledger = ledgers.find(l => l.id === selectedLedgerId);
      const priorVouchers = vouchers.filter(v =>
        (v.ledgerId === selectedLedgerId || v.salesPurchaseLedgerId === selectedLedgerId || v.debitLedgerId === selectedLedgerId || v.creditLedgerId === selectedLedgerId || v.items?.some(i => i.ledgerId === selectedLedgerId)) &&
        v.date < dateRange.from &&
        !isNonPostingVoucher(v)
      );
      let openingBal = ledger?.openingBalance || 0;
      const cat = ledger ? getGroupCategory(ledger.group) : 'Assets';
      if (cat === 'Liabilities' || cat === 'Income') openingBal = -openingBal;
      priorVouchers.forEach(v => {
        openingBal += getVoucherLedgerChange(v, selectedLedgerId);
      });

      let balance = openingBal;
      let totalDr = 0;
      let totalCr = 0;
      head = [[tEn('date'), 'Particulars / Voucher', tEn('debit'), tEn('credit'), tEn('balance')]];
      rightAlignCols = [2, 3, 4];

      const txRows = vouchers
        .filter(v => (v.ledgerId === selectedLedgerId || v.salesPurchaseLedgerId === selectedLedgerId || v.debitLedgerId === selectedLedgerId || v.creditLedgerId === selectedLedgerId || v.items?.some(i => i.ledgerId === selectedLedgerId)) && v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v))
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(v => {
          const ledgerChange = getVoucherLedgerChange(v, selectedLedgerId);
          if (Math.abs(ledgerChange) < 0.001) return null;
          const debit = ledgerChange > 0 ? ledgerChange : 0;
          const credit = ledgerChange < 0 ? -ledgerChange : 0;
          totalDr += debit;
          totalCr += credit;
          balance += (debit - credit);
          return [
            v.date,
            `${v.type} #${v.voucherNumber}`,
            debit > 0 ? fmtC(debit) : '-',
            credit > 0 ? fmtC(credit) : '-',
            fmtB(balance)
          ];
        })
        .filter(Boolean) as any[];

      body = [
        [
          dateRange.from,
          { content: 'Opening Balance', styles: { fontStyle: 'bold', textColor: [15, 41, 66] } },
          openingBal > 0 ? fmtC(openingBal) : '-',
          openingBal < 0 ? fmtC(Math.abs(openingBal)) : '-',
          { content: fmtB(openingBal), styles: { fontStyle: 'bold' } }
        ],
        ...txRows,
        [
          { content: 'Current Period Totals', colSpan: 2, styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtC(totalDr), styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 250, 252] } },
          { content: fmtC(totalCr), styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 250, 252] } },
          { content: fmtB(balance), styles: { fontStyle: 'bold', halign: 'right', fillColor: [238, 243, 248], textColor: [15, 41, 66] } }
        ]
      ];
    } else if (reportType === 'TRIAL_BALANCE') {
      head = [[tEn('ledger_name') || 'Ledger Name', tEn('group') || 'Account Group', tEn('debit'), tEn('credit')]];
      rightAlignCols = [2, 3];
      let tbDr = 0;
      let tbCr = 0;
      body = reportLedgers.map(l => {
        const balance = getLedgerBalanceAsOf(l.id!, dateRange.to);
        if (Math.abs(balance) < 0.005) return null;
        if (balance > 0) tbDr += balance;
        else tbCr += Math.abs(balance);
        return [
          l.name,
          l.group,
          balance > 0 ? fmtC(balance) : '-',
          balance < 0 ? fmtC(Math.abs(balance)) : '-'
        ];
      }).filter(Boolean) as any;
      body.push([
        { content: 'Grand Total', colSpan: 2, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
        { content: fmtC(tbDr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } },
        { content: fmtC(tbCr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } }
      ]);
    } else if (reportType === 'CASH_FLOW') {
      head = [['Date', 'Voucher', 'Particulars', 'Inflow (Dr)', 'Outflow (Cr)']];
      rightAlignCols = [3, 4];
      const inflows = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && (v.type === 'Receipt' || v.type === 'Sales'));
      const outflows = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && (v.type === 'Payment' || v.type === 'Purchase'));
      const sumIn = inflows.reduce((s, v) => s + (v.totalAmount || 0), 0);
      const sumOut = outflows.reduce((s, v) => s + (v.totalAmount || 0), 0);
      body = [
        ...inflows.map(v => [v.date, `${v.type} #${v.voucherNumber}`, ledgers.find(l => l.id === v.ledgerId)?.name || '', fmtC(v.totalAmount), '-']),
        ...outflows.map(v => [v.date, `${v.type} #${v.voucherNumber}`, ledgers.find(l => l.id === v.ledgerId)?.name || '', '-', fmtC(v.totalAmount)]),
        [
          { content: 'Total Cash Movement', colSpan: 3, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(sumIn), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: fmtC(sumOut), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } }
        ]
      ];
    } else if (reportType === 'PL') {
      head = [['Debit (Expenses & Purchases)', 'Amount', 'Credit (Income & Sales)', 'Amount']];
      rightAlignCols = [1, 3];

      const totalTradingDr = financialData.openingStockValue + financialData.purchaseTotal + financialData.directExpTotal + (financialData.grossProfit > 0 ? financialData.grossProfit : 0);
      const totalTradingCr = financialData.salesTotal + financialData.directIncTotal + financialData.closingStockValue + (financialData.grossProfit < 0 ? Math.abs(financialData.grossProfit) : 0);

      const totalPlDr = financialData.indirectExpTotal + (financialData.grossProfit < 0 ? Math.abs(financialData.grossProfit) : 0) + (financialData.netProfit > 0 ? financialData.netProfit : 0);
      const totalPlCr = financialData.indirectIncTotal + (financialData.grossProfit > 0 ? financialData.grossProfit : 0) + (financialData.netProfit < 0 ? Math.abs(financialData.netProfit) : 0);

      body = [
        [{ content: 'TRADING ACCOUNT', colSpan: 4, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } }],
        ['Opening Stock', fmtC(financialData.openingStockValue), 'Sales Accounts', fmtC(financialData.salesTotal)],
        ['Purchase Accounts', fmtC(financialData.purchaseTotal), 'Direct Incomes', fmtC(financialData.directIncTotal)],
        ['Direct Expenses', fmtC(financialData.directExpTotal), 'Closing Stock', fmtC(financialData.closingStockValue)],
        [
          financialData.grossProfit >= 0 ? 'Gross Profit c/o' : '',
          financialData.grossProfit >= 0 ? fmtC(financialData.grossProfit) : '',
          financialData.grossProfit < 0 ? 'Gross Loss c/o' : '',
          financialData.grossProfit < 0 ? fmtC(Math.abs(financialData.grossProfit)) : ''
        ],
        [
          { content: 'Total Trading Dr', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtC(totalTradingDr), styles: { fontStyle: 'bold', fillColor: [248, 250, 252], halign: 'right' } },
          { content: 'Total Trading Cr', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtC(totalTradingCr), styles: { fontStyle: 'bold', fillColor: [248, 250, 252], halign: 'right' } }
        ],
        [{ content: 'PROFIT & LOSS ACCOUNT', colSpan: 4, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } }],
        [
          financialData.grossProfit < 0 ? 'Gross Loss b/f' : 'Indirect Expenses',
          financialData.grossProfit < 0 ? fmtC(Math.abs(financialData.grossProfit)) : fmtC(financialData.indirectExpTotal),
          financialData.grossProfit >= 0 ? 'Gross Profit b/f' : 'Indirect Incomes',
          financialData.grossProfit >= 0 ? fmtC(financialData.grossProfit) : fmtC(financialData.indirectIncTotal)
        ],
        [
          financialData.grossProfit < 0 ? 'Indirect Expenses' : '',
          financialData.grossProfit < 0 ? fmtC(financialData.indirectExpTotal) : '',
          financialData.grossProfit >= 0 ? 'Indirect Incomes' : '',
          financialData.grossProfit >= 0 ? fmtC(financialData.indirectIncTotal) : ''
        ],
        [
          financialData.netProfit >= 0 ? 'Net Profit' : '',
          financialData.netProfit >= 0 ? fmtC(financialData.netProfit) : '',
          financialData.netProfit < 0 ? 'Net Loss' : '',
          financialData.netProfit < 0 ? fmtC(Math.abs(financialData.netProfit)) : ''
        ],
        [
          { content: 'Total P&L Dr', styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(totalPlDr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } },
          { content: 'Total P&L Cr', styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(totalPlCr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } }
        ]
      ];
    } else if (reportType === 'BS') {
      head = [[t('liabilities'), t('liabilities_amount'), t('assets'), t('assets_amount')]];
      rightAlignCols = [1, 3];

      const capitalGroups = ['Capital Account', 'Reserves & Surplus'];
      const loanLiabGroups = ['Loans (Liability)', 'Secured Loans', 'Unsecured Loans', 'Bank OCC A/c', 'Bank OD A/c'];
      const currentLiabGroups = ['Current Liabilities', 'Provisions', 'Sundry Creditors', 'Suspense Account', 'Branch / Divisions'];

      const fixedAssetGroups = ['Fixed Assets'];
      const investmentGroups = ['Investments'];
      const currentAssetGroups = ['Current Assets', 'Bank Accounts', 'Cash-in-Hand', 'Sundry Debtors', 'Deposits (Asset)', 'Loans & Advances (Asset)', 'Misc. Expenses (Asset)'];

      const isPL = (name: string) => {
        const n = name.toLowerCase();
        return n === 'profit & loss a/c' || n === 'profit & loss' || n === 'p & l a/c' || n === 'p&l a/c' || n.includes('profit & loss') || n.includes('p & l') || n.includes('p&l');
      };

      const getGroupBalance = (groups: string[]) => {
        return ledgers
          .filter(l => groups.includes(l.group) && !isPL(l.name))
          .reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
      };

      const capitalBal = -getGroupBalance(capitalGroups);
      const loansBal = -getGroupBalance(loanLiabGroups);
      const currentLiabBal = -getGroupBalance(currentLiabGroups);

      const fixedAssetsBal = getGroupBalance(fixedAssetGroups);
      const investmentsBal = getGroupBalance(investmentGroups);
      const currentAssetsBal = getGroupBalance(currentAssetGroups);

      const totalDrOpening = ledgers
        .filter(l => !isPL(l.name))
        .reduce((sum, l) => {
          const cat = getGroupCategory(l.group);
          let opening = l.openingBalance || 0;
          if (cat === 'Liabilities' || cat === 'Income') opening = -opening;
          return sum + (opening > 0 ? opening : 0);
        }, 0);
      const totalCrOpening = ledgers
        .filter(l => !isPL(l.name))
        .reduce((sum, l) => {
          const cat = getGroupCategory(l.group);
          let opening = l.openingBalance || 0;
          if (cat === 'Liabilities' || cat === 'Income') opening = -opening;
          return sum + (opening < 0 ? Math.abs(opening) : 0);
        }, 0);
      const diffOpening = totalDrOpening - totalCrOpening;

      const gstOnSales = vouchers
        .filter(v => v.date <= dateRange.to && ['Sales', 'Debit Note', 'Purchase Return'].includes(v.type))
        .reduce((sum, v) => sum + (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0), 0);

      const gstOnPurchases = vouchers
        .filter(v => v.date <= dateRange.to && ['Purchase', 'Credit Note', 'Sales Return'].includes(v.type))
        .reduce((sum, v) => sum + (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0), 0);

      const gstTotal = gstOnSales - gstOnPurchases;
      const stockValue = financialData.closingStockValue;
      const netProfit = financialData.netProfit;

      const totalLiabilitiesRaw = capitalBal + loansBal + currentLiabBal +
        (gstTotal > 0 ? gstTotal : 0) +
        (diffOpening > 0 ? diffOpening : 0) +
        (netProfit > 0 ? netProfit : 0);

      const totalAssetsRaw = fixedAssetsBal + investmentsBal + currentAssetsBal + stockValue +
        (gstTotal < 0 ? Math.abs(gstTotal) : 0) +
        (diffOpening < 0 ? Math.abs(diffOpening) : 0) +
        (netProfit < 0 ? Math.abs(netProfit) : 0);

      const diffInBooks = totalLiabilitiesRaw - totalAssetsRaw;
      const grandTotal = Math.max(totalLiabilitiesRaw, totalAssetsRaw);

      body = [
        [t('capital_account'), fmtC(Math.abs(capitalBal)), t('fixed_assets'), fmtC(fixedAssetsBal)],
        [t('loans_liability'), fmtC(Math.abs(loansBal)), t('investments'), fmtC(investmentsBal)],
        [t('current_liabilities'), fmtC(Math.abs(currentLiabBal + gstTotal + diffOpening)), t('current_assets'), fmtC(currentAssetsBal)],
        [t('profit_loss_account'), netProfit > 0 ? fmtC(netProfit) : '-', t('closing_stock'), fmtC(stockValue)],
        [diffInBooks < -0.01 ? 'Diff. in Opening Balances' : '', diffInBooks < -0.01 ? fmtC(Math.abs(diffInBooks)) : '', netProfit < 0 ? t('profit_loss_account_loss') : (diffInBooks > 0.01 ? 'Diff. in Opening Balances' : ''), netProfit < 0 ? fmtC(Math.abs(netProfit)) : (diffInBooks > 0.01 ? fmtC(Math.abs(diffInBooks)) : '')],
        [
          { content: t('total'), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(grandTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } },
          { content: t('total'), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(grandTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } }
        ]
      ];
    } else if (reportType === 'GST') {
      if (gstSubTab === 'HSN_SUMMARY') {
        head = [['HSN/SAC', 'Description', 'UQC', 'Rate %', 'Qty', 'Taxable', 'CGST', 'SGST', 'IGST', 'Invoice Val']];
        rightAlignCols = [3, 4, 5, 6, 7, 8, 9];
        body = hsnSummaryRows.map(r => [
          r.hsnCode,
          r.description,
          r.uqc,
          `${r.gstRate}%`,
          r.totalQty,
          fmtC(r.taxableValue),
          fmtC(r.cgst),
          fmtC(r.sgst),
          fmtC(r.igst),
          fmtC(r.invoiceValue)
        ]);
      } else {
        head = [['Date', 'Voucher', 'Party', 'Type', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total']];
        rightAlignCols = [4, 5, 6, 7, 8];
        const gstRows = vouchers
          .filter(v => !isNonPostingVoucher(v) && v.date >= dateRange.from && v.date <= dateRange.to && v.withTax);
        body = gstRows.map(v => [
          v.date,
          `${v.type} #${v.voucherNumber}`,
          ledgers.find(l => l.id === v.ledgerId)?.name || '-',
          v.type,
          fmtC(v.amount),
          fmtC(v.cgst),
          fmtC((v.sgst || 0) + (v.utgst || 0)),
          fmtC(v.igst),
          fmtC(v.totalAmount)
        ]);
      }
    } else if (reportType === 'OUTSTANDING') {
      head = [[tEn('ledger'), tEn('group'), tEn('pending_amount')]];
      rightAlignCols = [2];
      const targetGroup = outstandingType === 'RECEIVABLES' ? 'Sundry Debtors' : 'Sundry Creditors';
      body = ledgers
        .filter(l => l.group === targetGroup)
        .map(l => {
          const balance = getLedgerBalanceAsOf(l.id!, dateRange.to);
          if (balance === 0) return null;
          return [
            l.name,
            l.group,
            fmtB(balance)
          ];
        })
        .filter(Boolean) as any;
    } else if (reportType === 'COST_CENTER') {
      head = [['Cost Centre', 'Total Debit', 'Total Credit', 'Net Balance']];
      rightAlignCols = [1, 2, 3];
      body = [];
      const filteredCostCenters = costCenters.filter(cc => {
        if (selectedCostCenterId !== 'all') return cc.id === selectedCostCenterId;
        if (selectedCostCategoryId !== 'all') {
          if (selectedCostCategoryId === 'primary') return !cc.categoryId;
          return cc.categoryId === selectedCostCategoryId;
        }
        return true;
      });
      const costCenterBalances: Record<string, { dr: number, cr: number }> = {};
      filteredCostCenters.forEach(cc => {
        costCenterBalances[cc.id] = { dr: 0, cr: 0 };
      });
      vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v)).forEach(v => {
        v.items?.forEach(item => {
          item.costCenterAllocations?.forEach(alloc => {
            if (costCenterBalances[alloc.costCenterId]) {
              let isDr = item.type === 'Dr';
              if (v.mode === 'Invoice') {
                if (['Sales', 'Credit Note', 'Receipt'].includes(v.type)) {
                  isDr = false;
                } else {
                  isDr = true;
                }
              }
              if (isDr) {
                costCenterBalances[alloc.costCenterId].dr += alloc.amount;
              } else {
                costCenterBalances[alloc.costCenterId].cr += alloc.amount;
              }
            }
          });
        });
      });

      costCategories.forEach(cat => {
        const catCenters = filteredCostCenters.filter(cc => cc.categoryId === cat.id);
        if (catCenters.length > 0) {
          const catDr = catCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.dr || 0), 0);
          const catCr = catCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.cr || 0), 0);
          const catBal = catDr - catCr;

          body.push([
            { content: cat.name, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
            { content: fmtC(catDr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: fmtC(catCr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
            { content: catBal === 0 ? '-' : fmtB(catBal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } }
          ]);
          catCenters.forEach(cc => {
            const bal = (costCenterBalances[cc.id]?.dr || 0) - (costCenterBalances[cc.id]?.cr || 0);
            body.push([
              `  ${cc.name}`,
              fmtC(costCenterBalances[cc.id]?.dr || 0),
              fmtC(costCenterBalances[cc.id]?.cr || 0),
              bal === 0 ? '-' : fmtB(bal)
            ]);
          });
        }
      });
      if (filteredCostCenters.filter(cc => !cc.categoryId).length > 0) {
        const noCatCenters = filteredCostCenters.filter(cc => !cc.categoryId);
        const catDr = noCatCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.dr || 0), 0);
        const catCr = noCatCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.cr || 0), 0);
        const catBal = catDr - catCr;

        body.push([
          { content: 'Primary Cost Category', styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
          { content: fmtC(catDr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: fmtC(catCr), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
          { content: catBal === 0 ? '-' : fmtB(catBal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } }
        ]);
        filteredCostCenters.filter(cc => !cc.categoryId).forEach(cc => {
          const bal = (costCenterBalances[cc.id]?.dr || 0) - (costCenterBalances[cc.id]?.cr || 0);
          body.push([
            `  ${cc.name}`,
            fmtC(costCenterBalances[cc.id]?.dr || 0),
            fmtC(costCenterBalances[cc.id]?.cr || 0),
            bal === 0 ? '-' : fmtB(bal)
          ]);
        });
      }
    } else if (reportType === 'POS_REGISTER') {
      head = [['Date', 'Invoice No', 'Customer Name', 'Payment Mode', 'Sub Total', 'Tax (GST)', 'Total Amount', 'Cash Amt', 'Card Amt']];
      rightAlignCols = [4, 5, 6, 7, 8];
      const posVouchers = vouchers
        .filter(v => v.type === 'Sales' && v.isPos && v.date >= dateRange.from && v.date <= dateRange.to)
        .sort((a, b) => a.date.localeCompare(b.date));
      body = posVouchers.map(v => {
        const cashAmt = v.posPaymentMode === 'Cash' ? (v.totalAmount || 0) : (v.posPaymentMode === 'Multi-Mode' ? (v.posCashAmount || 0) : 0);
        const cardAmt = v.posPaymentMode === 'Card' ? (v.totalAmount || 0) : (v.posPaymentMode === 'Multi-Mode' ? (v.posCardAmount || 0) : 0);
        const taxAmount = (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0);
        return [
          v.date,
          v.voucherNumber,
          ledgers.find(l => l.id === v.ledgerId)?.name || 'Walk-in Customer',
          v.posPaymentMode || 'Cash',
          fmtC(v.amount || 0),
          fmtC(taxAmount),
          fmtC(v.totalAmount || 0),
          fmtC(cashAmt),
          fmtC(cardAmt),
        ];
      });

      const grandSubTotal = posVouchers.reduce((sum, v) => sum + (v.amount || 0), 0);
      const grandTaxTotal = posVouchers.reduce((sum, v) => sum + ((v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0)), 0);
      const grandTotalAmount = posVouchers.reduce((sum, v) => sum + (v.totalAmount || 0), 0);
      const grandCashAmount = posVouchers.reduce((sum, v) => {
        const amt = v.posPaymentMode === 'Cash' ? (v.totalAmount || 0) : (v.posPaymentMode === 'Multi-Mode' ? (v.posCashAmount || 0) : 0);
        return sum + amt;
      }, 0);
      const grandCardAmount = posVouchers.reduce((sum, v) => {
        const amt = v.posPaymentMode === 'Card' ? (v.totalAmount || 0) : (v.posPaymentMode === 'Multi-Mode' ? (v.posCardAmount || 0) : 0);
        return sum + amt;
      }, 0);

      body.push([
        { content: 'Grand Total', styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
        `(${posVouchers.length} Invoices)`,
        '',
        '',
        { content: fmtC(grandSubTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        { content: fmtC(grandTaxTotal), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        { content: fmtC(grandTotalAmount), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        { content: fmtC(grandCashAmount), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        { content: fmtC(grandCardAmount), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } }
      ]);
    } else if (reportType === 'BUDGET_VARIANCE') {
      head = [['Scope', 'Particulars', 'Method', 'Budget', 'Actual', 'Variance', 'Util %', 'Status']];
      rightAlignCols = [3, 4, 5, 6];
      body = budgetVarianceRows.map(r => [
        r.scope,
        r.targetName,
        r.allocationType,
        fmtC(r.budgetAmount),
        fmtC(r.actualAmount),
        fmtC(r.varianceAmount),
        `${r.utilizationPercent.toFixed(1)}%`,
        r.statusLabel
      ]);
    } else if (reportType === 'SCENARIO_REPORT') {
      head = [['Ledger Name', 'Group', 'Category', 'Actual', 'Projected', 'Impact Delta']];
      rightAlignCols = [3, 4, 5];
      body = (scenarioProjection?.rows || []).map(r => [
        r.ledgerName,
        r.group,
        r.category,
        fmtC(r.actual),
        fmtC(r.projected),
        fmtC(r.delta)
      ]);
    } else if (reportType === 'RATIO_ANALYSIS') {
      head = [['Category', 'Ratio Name', 'Formula', 'Value', 'Benchmark', 'Status']];
      rightAlignCols = [3];
      body = ratioAnalysisData.rows.map(r => [
        r.category,
        r.name,
        r.formula,
        r.valueDisplay,
        r.benchmark,
        r.status
      ]);
    } else {
      head = [[tEn('date'), tEn('type'), tEn('voucher_number'), tEn('ledger'), tEn('total')]];
      rightAlignCols = [4];
      body = vouchers.map(v => [
        v.date,
        v.type,
        v.voucherNumber,
        ledgers.find(l => l.id === v.ledgerId)?.name || tEn('unknown'),
        fmtC(v.totalAmount)
      ]);
    }

    const columnStyles: Record<number, any> = {};
    rightAlignCols.forEach(idx => {
      columnStyles[idx] = { halign: 'right' };
    });
    centerAlignCols.forEach(idx => {
      columnStyles[idx] = { halign: 'center' };
    });

    autoTable(doc, {
      head,
      body,
      startY,
      margin: { left: 12, right: 12, bottom: 16 },
      theme: 'grid',
      styles: {
        fontSize: 8,
        cellPadding: 2.2,
        textColor: [15, 23, 42],
        lineColor: [203, 213, 225],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [15, 41, 66],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles,
    });

    applyPdfPageFooters(doc, activeCompany?.name);

    if (action === 'download') {
      doc.save(`${reportType}_Report_${dateRange.from}_to_${dateRange.to}.pdf`);
      toast.success('PDF downloaded successfully');
    } else {
      triggerScopedPrint('report');
    }
  };

  const exportToPDF = () => generatePDF('download');
  
  const handleAiInsights = async () => {
    if (!activeCompany) return;
    setIsAiLoading(true);
    setAiError(null);
    setAiInsights(null);
    setIsAiModalOpen(true);
    try {
      const cashBalance = reportLedgers
        .filter(l => (l.group || '').trim().toLowerCase() === 'cash-in-hand' || ['cash', 'cash a/c'].includes((l.name || '').trim().toLowerCase()))
        .reduce((s, l) => s + (Number(financialData.ledgerBalances[l.id!]) || 0), 0);
      const bankBalance = reportLedgers
        .filter(l => ['bank accounts', 'bank account', 'bank occ a/c', 'bank od a/c'].includes((l.group || '').trim().toLowerCase()))
        .reduce((s, l) => s + (Number(financialData.ledgerBalances[l.id!]) || 0), 0);

      const insights = await getFinancialInsights(
        {
          ...financialData,
          cashBalance,
          bankBalance,
        },
        activeCompany.name,
        reportType
      );
      setAiInsights(insights);
    } catch (error: any) {
      const msg = error?.message || 'Unknown error';
      setAiError(msg);
      toast.error("Failed to generate AI insights: " + msg);
    } finally {
      setIsAiLoading(false);
    }
  };

  const handlePrint = () => {
    triggerScopedPrint('report');
  };

  return (
    <div className="tally-classic-report space-y-2.5 min-h-full print:bg-white print:p-0" id="report-print-area">
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-start gap-3 no-print">
          <X className="w-5 h-5 flex-shrink-0 mt-0.5" />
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

      <div className="bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white px-4 py-3 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 no-print border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
            title="Back to Dashboard (Esc)"
          >
            <ArrowLeft size={13} />
            <span>Esc</span>
          </button>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">{t('reports')}</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden md:block">Statutory Statements, Registers &amp; Financial Insights</p>
          </div>
        </div>
        <div className="flex items-center flex-wrap gap-1.5">
          <button
            onClick={handleAiInsights}
            disabled={isAiLoading}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/40 dark:hover:bg-teal-900/50 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-500/40 rounded-lg text-[11.5px] font-semibold transition-colors disabled:opacity-70 disabled:cursor-wait whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isAiLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            <span>{t('AI Insights')}</span>
          </button>
          <button
            type="button"
            data-tour="ai-assistant"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-assistant'))}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-500/40 rounded-lg text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Open AI Assistant (Alt+A)"
          >
            <Bot size={13} />
            <span>AI Assistant</span>
          </button>
          <button
            onClick={handlePrint}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer size={13} />
            <span>{t('print')}</span>
          </button>
          <button
            onClick={exportToPDF}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download size={13} />
            <span>{t('export_pdf')}</span>
          </button>
          <button
            onClick={exportToExcel}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <FileText size={13} />
            <span>{t('export_excel')}</span>
          </button>
        </div>
      </div>

      <div className="flex border border-slate-200 dark:border-slate-800 no-print overflow-x-auto bg-white dark:bg-[#0f1f33] p-1.5 rounded-xl gap-1 shadow-xs custom-scrollbar">
        <button
          onClick={() => { setReportType('DAYBOOK'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'DAYBOOK' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('daybook')}
        </button>
        <button
          onClick={() => { setReportType('CASH_BOOK'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'CASH_BOOK' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Cash Book
        </button>
        <button
          onClick={() => { setReportType('BANK_BOOK'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'BANK_BOOK' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Bank Book
        </button>
        <button
          onClick={() => { setReportType('LEDGER'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'LEDGER' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('account_book')}
        </button>
        <button
          onClick={() => { setReportType('TRIAL_BALANCE'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'TRIAL_BALANCE' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('trial_balance')}
        </button>
        <button
          onClick={() => { setReportType('PL'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'PL' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('profit_and_loss')}
        </button>
        <button
          onClick={() => { setReportType('BS'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'BS' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('balance_sheet')}
        </button>
        <button
          onClick={() => { setReportType('OUTSTANDING'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'OUTSTANDING' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Outstanding
        </button>
        <button
          onClick={() => { setReportType('SALES_REGISTER'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'SALES_REGISTER' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Sales Register
        </button>
        <button
          onClick={() => { setReportType('PURCHASE_REGISTER'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'PURCHASE_REGISTER' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Purchase Register
        </button>
        <button
          onClick={() => { setReportType('GST'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'GST' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('gst_report')}
        </button>
        <button
          onClick={() => { setReportType('STOCK'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'STOCK' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('stock_summary')}
        </button>
        <button
          onClick={() => { setReportType('STOCK_MOVEMENT'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'STOCK_MOVEMENT' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Stock Movement
        </button>
        {activeCompany?.enableGodowns !== false && (
          <button
            onClick={() => { setReportType('GODOWN_SUMMARY'); setSelectedIndex(0); }}
            className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
              reportType === 'GODOWN_SUMMARY' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Godown Summary
          </button>
        )}
        <button
          onClick={() => { setReportType('CASH_FLOW'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'CASH_FLOW' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Cash Flow
        </button>
        <button
          onClick={() => { setReportType('FUND_FLOW'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'FUND_FLOW' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Fund Flow
        </button>
        <button
          onClick={() => { setReportType('BRS'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'BRS' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {t('BRS') || 'Bank reconciliation'}
        </button>
        <button
          onClick={() => { setReportType('POS_REGISTER'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'POS_REGISTER' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          POS Register
        </button>
        {activeCompany?.enableCostCenters !== false && (
          <button
            onClick={() => { setReportType('COST_CENTER'); setSelectedIndex(0); }}
            className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
              reportType === 'COST_CENTER' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Cost Centre
          </button>
        )}
        {activeCompany?.enableBudgetsAndScenarios !== false && (
          <>
            <button
              onClick={() => { setReportType('BUDGET_VARIANCE'); setSelectedIndex(0); }}
              className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                reportType === 'BUDGET_VARIANCE' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Budget Variance
            </button>
            <button
              onClick={() => { setReportType('SCENARIO_REPORT'); setSelectedIndex(0); }}
              className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                reportType === 'SCENARIO_REPORT' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Scenario Projection
            </button>
          </>
        )}
        <button
          onClick={() => { setReportType('RATIO_ANALYSIS'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'RATIO_ANALYSIS' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Ratio Analysis
        </button>
        <button
          onClick={() => { setReportType('AUDIT_TRAIL'); setSelectedIndex(0); }}
          className={`px-3 py-1.5 text-[11.5px] font-semibold transition-colors rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
            reportType === 'AUDIT_TRAIL' ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Audit Trail
        </button>
      </div>

      <div className="bg-white dark:bg-[#0f1f33] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden print:overflow-visible print:border-0 print:rounded-none print:p-0 p-4 font-sans text-slate-800 dark:text-slate-100">
        {/* Formal Accounting Statement Letterhead (Print-Only) */}
        {(() => {
          const meta = getActiveReportPrintMeta();
          return (
            <div className="hidden print:block mb-4 border-b-2 border-[#0f2942] pb-2.5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h1 className="text-lg font-extrabold uppercase tracking-tight text-[#0f2942]">
                    {activeCompany?.name || 'Smart Accounting'}
                  </h1>
                  {(activeCompany?.address || activeCompany?.state || activeCompany?.country) && (
                    <p className="text-[10px] text-slate-700 mt-0.5">
                      {[activeCompany?.address, activeCompany?.state, activeCompany?.country].filter(Boolean).join(', ')}
                    </p>
                  )}
                  <p className="text-[10px] text-slate-600 font-mono mt-0.5">
                    {activeCompany?.gstNumber ? `${activeCompany.taxLabel || 'GSTIN'}: ${activeCompany.gstNumber}` : ''}
                    {activeCompany?.gstNumber && activeCompany?.phone ? '  |  ' : ''}
                    {activeCompany?.phone ? `Ph: ${activeCompany.phone}` : ''}
                    {activeCompany?.financialYear ? `  |  FY: ${activeCompany.financialYear}` : ''}
                  </p>
                </div>
                <div className="text-right">
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#0f2942]">
                    {meta.title}
                  </h2>
                  <p className="text-[10px] font-semibold text-slate-700 mt-0.5">{meta.periodText}</p>
                  {meta.subtitle && <p className="text-[10px] text-slate-600">{meta.subtitle}</p>}
                </div>
              </div>
            </div>
          );
        })()}
        <div className="flex flex-wrap items-end gap-2.5 mb-3 px-3 py-2 bg-[#f8fafc] border border-slate-300 rounded-[3px] no-print text-xs">
          <div className="space-y-0.5">
            <label className="text-[10px] font-bold text-[#0c2038] uppercase">{t('from')}</label>
            <input
              type="date"
              value={dateRange.from}
              onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
              className="block w-full px-2.5 py-1 bg-white border border-slate-300 text-slate-800 rounded-[3px] text-xs font-bold outline-none focus:border-[#0c2038]"
            />
          </div>
          <div className="space-y-0.5">
            <label className="text-[10px] font-bold text-[#0c2038] uppercase">{t('to')}</label>
            <input
              type="date"
              value={dateRange.to}
              onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
              className="block w-full px-2.5 py-1 bg-white border border-slate-300 text-slate-800 rounded-[3px] text-xs font-bold outline-none focus:border-[#0c2038]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1 self-end pb-0.5">
            {(
              [
                { id: 'TODAY', label: 'Today' },
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: 'LAST_MONTH', label: 'Last Month' },
                { id: 'FULL_FY', label: 'Full FY' },
                { id: 'ALL', label: 'All Time' }
              ] as const
            ).map(preset => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyDatePreset(preset.id)}
                className="px-2.5 py-1.5 bg-white hover:bg-blue-50 text-slate-700 hover:text-[#0f2942] border border-slate-300 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                {preset.label}
              </button>
            ))}
          </div>
          {(reportType === 'STOCK' || reportType === 'STOCK_MOVEMENT') && (
            <>
              <div className="space-y-0.5 flex-1 min-w-[200px] max-w-[260px]">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Stock Group</label>
                <select
                  value={selectedStockGroup}
                  onChange={(e) => { setSelectedStockGroup(e.target.value); setSelectedIndex(0); }}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  <option value="ALL">All Stock Groups ({products.length})</option>
                  {displayStockGroupNames.map(groupName => (
                    <option key={groupName} value={groupName}>
                      {groupName} ({products.filter(p => resolveProductStockGroup(p) === groupName).length})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-0.5 flex-1 min-w-[220px] max-w-[280px]">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Search Item / SKU / Barcode</label>
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    data-global-search="true"
                    value={stockSearchTerm}
                    onChange={(e) => { setStockSearchTerm(e.target.value); setSelectedIndex(0); }}
                    placeholder="Item name, SKU, barcode, HSN..."
                    className="block w-full pl-8 pr-7 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-semibold font-mono outline-none focus:border-[#0f2942]"
                  />
                  {stockSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setStockSearchTerm('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
              {reportType === 'STOCK_MOVEMENT' && (
                <div className="flex items-center gap-1 bg-white border border-slate-300 p-1 rounded-lg self-end">
                  <button
                    type="button"
                    onClick={() => setStockMovementTab('MOVEMENT')}
                    className={`px-3 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
                      stockMovementTab === 'MOVEMENT' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    In / Out Movement
                  </button>
                  <button
                    type="button"
                    onClick={() => setStockMovementTab('PROFITABILITY')}
                    className={`px-3 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
                      stockMovementTab === 'PROFITABILITY' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Item-wise Profitability
                  </button>
                </div>
              )}
            </>
          )}
          {reportType === 'CASH_BOOK' && (
            <div className="space-y-0.5 flex-1 min-w-[220px] max-w-[320px]">
              <label className="text-[10px] font-bold text-[#0f2942] uppercase">Cash Account</label>
              <select
                value={selectedCashLedgerId}
                onChange={(e) => { setSelectedCashLedgerId(e.target.value); setSelectedIndex(0); }}
                className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
              >
                <option value="ALL">All Cash Accounts ({cashLedgers.length})</option>
                {cashLedgers.map(l => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
          )}
          {reportType === 'BANK_BOOK' && (
            <div className="space-y-0.5 flex-1 min-w-[240px] flex items-end gap-2">
              <div className="flex-1 max-w-[300px]">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Bank Account</label>
                <select
                  value={selectedBankLedgerId || 'ALL'}
                  onChange={(e) => { setSelectedBankLedgerId(e.target.value); setSelectedIndex(0); }}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  <option value="ALL">All Bank Accounts ({bankLedgers.length})</option>
                  {bankLedgers.map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!selectedBankLedgerId || selectedBankLedgerId === 'ALL') {
                    setSelectedBankLedgerId(bankLedgers[0]?.id || '');
                  }
                  setReportType('BRS');
                }}
                className="px-3 h-[30px] bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-[11px] font-bold uppercase tracking-wider cursor-pointer whitespace-nowrap"
              >
                Bank Reconciliation
              </button>
            </div>
          )}
          {(reportType === 'SALES_REGISTER' || reportType === 'PURCHASE_REGISTER') && (
            <>
              <div className="space-y-0.5 flex-1 min-w-[200px] max-w-[280px]">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Filter Party</label>
                <select
                  value={registerPartyFilter}
                  onChange={(e) => { setRegisterPartyFilter(e.target.value); setSelectedIndex(0); }}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  <option value="ALL">All Parties</option>
                  {ledgers
                    .filter(l => {
                      const g = (l.group || '').toLowerCase();
                      return reportType === 'SALES_REGISTER'
                        ? g.includes('debtor') || g.includes('cash') || g.includes('bank')
                        : g.includes('creditor') || g.includes('cash') || g.includes('bank');
                    })
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map(l => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                </select>
              </div>
              <div className="flex items-center gap-1 bg-white border border-slate-300 p-1 rounded-lg self-end">
                <button
                  type="button"
                  onClick={() => setRegisterViewMode('VOUCHERS')}
                  className={`px-3 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
                    registerViewMode === 'VOUCHERS' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Voucher Register
                </button>
                <button
                  type="button"
                  onClick={() => setRegisterViewMode('MONTHLY')}
                  className={`px-3 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
                    registerViewMode === 'MONTHLY' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Monthly Summary
                </button>
              </div>
            </>
          )}
          {reportType === 'GODOWN_SUMMARY' && (
            <>
              <div className="space-y-0.5 flex-1 min-w-[200px] flex items-end gap-2">
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-[#0f2942] uppercase">Select Godown</label>
                  <select
                    value={selectedGodownId}
                    onChange={(e) => setSelectedGodownId(e.target.value)}
                    className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                  >
                    <option value="all">All Godowns</option>
                    <option value="Main Location">Main Location</option>
                    {godowns.map(g => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-0.5 flex-1 min-w-[220px] max-w-[300px]">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Search Item / SKU / Barcode</label>
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    data-global-search="true"
                    value={stockSearchTerm}
                    onChange={(e) => { setStockSearchTerm(e.target.value); setSelectedIndex(0); }}
                    placeholder="Item name, SKU, barcode, HSN..."
                    className="block w-full pl-8 pr-7 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-semibold font-mono outline-none focus:border-[#0f2942]"
                  />
                  {stockSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setStockSearchTerm('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
          {reportType === 'LEDGER' && (
            <div className="space-y-0.5 flex-1 min-w-[200px] flex items-end gap-2">
              <div className="flex-1">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">{t('select_ledger')}</label>
                <select
                  value={selectedLedgerId}
                  onChange={(e) => setSelectedLedgerId(e.target.value)}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  <option value="">{t('choose_ledger')}</option>
                  {ledgers.sort((a, b) => a.name.localeCompare(b.name)).map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
              {selectedLedgerId && ledgers.find(l => l.id === selectedLedgerId) && (
                <button
                  onClick={() => {
                    const ledger = ledgers.find(l => l.id === selectedLedgerId);
                    if (ledger) {
                      setWhatsAppTargetLedger(ledger);
                      setIsWhatsAppModalOpen(true);
                    }
                  }}
                  className="px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg border border-emerald-700 text-[11px] font-bold tracking-wider transition-all flex items-center gap-1.5 h-[30px] cursor-pointer"
                  title="Send WhatsApp Statement & PDF"
                >
                  <MessageCircle size={12} />
                  <span>WhatsApp Statement & PDF</span>
                </button>
              )}
              {selectedLedgerId && (
                <div className="flex items-center gap-1.5 shrink-0 select-none">
                  <button
                    onClick={() => setShowInterestCalc(!showInterestCalc)}
                    className={`px-3 text-[11px] font-extrabold tracking-wider transition-all flex items-center gap-1 h-[30px] border rounded-lg cursor-pointer ${
                      showInterestCalc 
                        ? 'bg-amber-400 text-slate-950 border-amber-400' 
                        : 'bg-[#0f2942] hover:bg-[#163d66] text-amber-300 border-[#0f2942]'
                    }`}
                    title="Toggle automatic Interest Calculation statement"
                  >
                    <span>Interest: {showInterestCalc ? 'ON' : 'OFF'}</span>
                  </button>
                  {showInterestCalc && (
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1 bg-white border border-slate-300 px-2 h-[30px] rounded-lg">
                        <span className="text-[10px] font-extrabold text-[#0f2942] uppercase">Rate:</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={interestRate}
                          onChange={(e) => setInterestRate(Number(e.target.value) || 0)}
                          className="w-10 text-xs font-bold font-mono text-slate-800 bg-transparent border-none focus:ring-0 p-0 text-center outline-none"
                          title="Annual Interest Rate Percentage"
                        />
                        <span className="text-[10px] font-extrabold text-[#0f2942]">% p.a.</span>
                      </div>
                      <div className="flex items-center gap-1 bg-white border border-slate-300 px-2 h-[30px] rounded-lg">
                        <span className="text-[10px] font-extrabold text-amber-700 uppercase">Grace Days:</span>
                        <input
                          type="number"
                          min="0"
                          max="365"
                          value={interestGraceDays}
                          onChange={(e) => setInterestGraceDays(Math.max(0, Number(e.target.value) || 0))}
                          className="w-10 text-xs font-bold font-mono text-amber-800 bg-transparent border-none focus:ring-0 p-0 text-center outline-none"
                          title="Interest Grace/Concession Days (to subtract)"
                        />
                        <span className="text-[10px] font-extrabold text-amber-700 font-bold">Days</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {reportType === 'OUTSTANDING' && (
            <div className="space-y-0.5 flex-1 min-w-[200px]">
              <label className="text-[10px] font-bold text-[#0f2942] uppercase">{t('type')}</label>
              <select
                value={outstandingType}
                onChange={(e) => setOutstandingType(e.target.value as any)}
                className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
              >
                <option value="RECEIVABLES">{t('bills_receivable')}</option>
                <option value="PAYABLES">{t('bills_payable')}</option>
              </select>
            </div>
          )}
          {reportType === 'COST_CENTER' && (
            <div className="space-y-0.5 flex-1 min-w-[200px] flex items-end gap-2">
              <div className="flex-1">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Select Cost Category</label>
                <select
                  value={selectedCostCategoryId}
                  onChange={(e) => {
                    setSelectedCostCategoryId(e.target.value);
                    if (e.target.value !== 'all') {
                      setSelectedCostCenterId('all');
                    }
                  }}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  <option value="all">All Categories</option>
                  <option value="primary">Primary Cost Category</option>
                  {costCategories.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="flex-1">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Select Cost Centre</label>
                <select
                  value={selectedCostCenterId}
                  onChange={(e) => setSelectedCostCenterId(e.target.value)}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  <option value="all">All Cost Centres</option>
                  {costCategories.length > 0 ? (
                    <>
                      {costCategories.map(cat => {
                        const catCenters = costCenters.filter(cc => cc.categoryId === cat.id);
                        if (catCenters.length === 0) return null;
                        if (selectedCostCategoryId !== 'all' && selectedCostCategoryId !== cat.id) return null;
                        return (
                          <optgroup key={cat.id} label={cat.name}>
                            {catCenters.map(cc => (
                              <option key={cc.id} value={cc.id}>{cc.name}</option>
                            ))}
                          </optgroup>
                        );
                      })}
                      {costCenters.filter(cc => !cc.categoryId).length > 0 && (
                        (selectedCostCategoryId === 'all' || selectedCostCategoryId === 'primary') && (
                        <optgroup label="Primary Cost Category">
                          {costCenters.filter(cc => !cc.categoryId).map(cc => (
                            <option key={cc.id} value={cc.id}>{cc.name}</option>
                          ))}
                        </optgroup>
                        )
                      )}
                    </>
                  ) : (
                    costCenters.filter(cc => {
                      if (selectedCostCategoryId === 'primary') return !cc.categoryId;
                      if (selectedCostCategoryId !== 'all') return cc.categoryId === selectedCostCategoryId;
                      return true;
                    }).map(cc => (
                      <option key={cc.id} value={cc.id}>{cc.name}</option>
                    ))
                  )}
                </select>
              </div>
            </div>
          )}
          {reportType === 'BUDGET_VARIANCE' && (
            <div className="space-y-0.5 flex-1 min-w-[220px] flex items-end gap-2">
              <div className="flex-1">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Select Budget</label>
                <select
                  value={activeBudget?.id || ''}
                  onChange={(e) => setSelectedBudgetId(e.target.value)}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  {budgets.length === 0 ? (
                    <option value="">No Budgets Defined</option>
                  ) : (
                    budgets.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.periodFrom} to {b.periodTo})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <Link
                to="/budgets?tab=budgets"
                className="px-3 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap h-[30px]"
              >
                <Target size={12} />
                <span>Manage Budgets</span>
              </Link>
            </div>
          )}
          {reportType === 'SCENARIO_REPORT' && (
            <div className="space-y-0.5 flex-1 min-w-[220px] flex items-end gap-2">
              <div className="flex-1">
                <label className="text-[10px] font-bold text-[#0f2942] uppercase">Select Scenario</label>
                <select
                  value={activeScenario?.id || ''}
                  onChange={(e) => setSelectedScenarioId(e.target.value)}
                  className="block w-full px-3 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                >
                  {scenarios.length === 0 ? (
                    <option value="">No Scenarios Defined</option>
                  ) : (
                    scenarios.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.includeActuals !== false ? 'Actuals + Provisional' : 'Provisional Only'})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <Link
                to="/budgets?tab=scenarios"
                className="px-3 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap h-[30px]"
              >
                <GitBranch size={12} />
                <span>Manage Scenarios</span>
              </Link>
            </div>
          )}
        </div>

        <div className="overflow-x-auto print:overflow-visible">
          {reportType === 'PL' ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs pb-8 text-slate-800">
              {/* Header */}
              <div className="grid grid-cols-2 border-b border-slate-700 bg-[#0f2942] font-bold text-amber-300 uppercase text-[11px] tracking-wider rounded-t-xl">
                <div className="flex justify-between p-3.5 border-r border-slate-700">
                  <span>Particulars</span>
                  <span>Amount</span>
                </div>
                <div className="flex justify-between p-3.5">
                  <span>Particulars</span>
                  <span>Amount</span>
                </div>
              </div>

              {(() => {
                const totalTradingDr = financialData.openingStockValue + financialData.purchaseTotal + financialData.directExpTotal + (financialData.grossProfit > 0 ? financialData.grossProfit : 0);
                const totalTradingCr = financialData.salesTotal + financialData.directIncTotal + financialData.closingStockValue + (financialData.grossProfit < 0 ? Math.abs(financialData.grossProfit) : 0);
                
                const totalPlDr = financialData.indirectExpTotal + (financialData.grossProfit < 0 ? Math.abs(financialData.grossProfit) : 0) + (financialData.netProfit > 0 ? financialData.netProfit : 0);
                const totalPlCr = financialData.indirectIncTotal + (financialData.grossProfit > 0 ? financialData.grossProfit : 0) + (financialData.netProfit < 0 ? Math.abs(financialData.netProfit) : 0);

                return (
                  <div>
                    {/* TRADING ACCOUNT */}
                    <div className="grid grid-cols-2 min-h-[200px]">
                      {/* Debit Side - Expenses */}
                      <div className="border-r border-gray-300 p-3 space-y-1">
                        <div className="flex justify-between text-gray-800">
                          <span>Opening Stock</span>
                          <span className="font-medium">{formatBalance(financialData.openingStockValue)}</span>
                        </div>
                        
                        {financialData.purchaseTotal !== 0 && (
                          <div className="pt-2">
                            <span className="font-bold text-gray-800">Purchase Accounts</span>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1 border-b border-gray-100">
                              {financialData.purchaseLedgers.filter(l => (financialData.ledgerBalances[l.id!] || 0) !== 0).map(l => (
                                <div key={l.id} className="flex justify-between">
                                  <span>{l.name}</span>
                                  <span>{formatBalance(financialData.ledgerBalances[l.id!] || 0)}</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex justify-end font-medium text-gray-800 mt-1">
                              {formatBalance(financialData.purchaseTotal)}
                            </div>
                          </div>
                        )}

                        {financialData.directExpTotal !== 0 && (
                          <div className="pt-2">
                            <span className="font-bold text-gray-800">Direct Expenses</span>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1 border-b border-gray-100">
                              {financialData.directExpLedgers.filter(l => (financialData.ledgerBalances[l.id!] || 0) !== 0).map(l => (
                                <div key={l.id} className="flex justify-between">
                                  <span>{l.name}</span>
                                  <span>{formatBalance(financialData.ledgerBalances[l.id!] || 0)}</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex justify-end font-medium text-gray-800 mt-1">
                              {formatBalance(financialData.directExpTotal)}
                            </div>
                          </div>
                        )}

                        {financialData.grossProfit >= 0 && (
                          <div className="flex justify-between font-bold text-gray-900 pt-3 mt-4 border-t border-dashed border-gray-300">
                            <span>Gross Profit c/o</span>
                            <span>{formatBalance(financialData.grossProfit)}</span>
                          </div>
                        )}
                      </div>

                      {/* Credit Side - Incomes */}
                      <div className="p-3 space-y-1">
                        {financialData.salesTotal !== 0 && (
                          <div>
                            <span className="font-bold text-gray-800">Sales Accounts</span>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1 border-b border-gray-100">
                              {financialData.salesLedgers.filter(l => (financialData.ledgerBalances[l.id!] || 0) !== 0).map(l => (
                                <div key={l.id} className="flex justify-between">
                                  <span>{l.name}</span>
                                  <span>{formatBalance(-(financialData.ledgerBalances[l.id!] || 0))}</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex justify-end font-medium text-gray-800 mt-1">
                              {formatBalance(financialData.salesTotal)}
                            </div>
                          </div>
                        )}

                        {financialData.directIncTotal !== 0 && (
                          <div className="pt-2">
                            <span className="font-bold text-gray-800">Direct Incomes</span>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1 border-b border-gray-100">
                              {financialData.directIncLedgers.filter(l => (financialData.ledgerBalances[l.id!] || 0) !== 0).map(l => (
                                <div key={l.id} className="flex justify-between">
                                  <span>{l.name}</span>
                                  <span>{formatBalance(-(financialData.ledgerBalances[l.id!] || 0))}</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex justify-end font-medium text-gray-800 mt-1">
                              {formatBalance(financialData.directIncTotal)}
                            </div>
                          </div>
                        )}

                        <div className="flex justify-between text-gray-800 pt-2">
                          <span>Closing Stock</span>
                          <span className="font-medium">{formatBalance(financialData.closingStockValue)}</span>
                        </div>

                        {financialData.grossProfit < 0 && (
                          <div className="flex justify-between font-bold text-gray-900 pt-3 mt-4 border-t border-dashed border-gray-300">
                            <span>Gross Loss c/o</span>
                            <span>{formatBalance(Math.abs(financialData.grossProfit))}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* TRADING TOTALS */}
                    <div className="grid grid-cols-2 border-t-2 border-slate-300 border-b border-slate-200 font-bold text-[#0f2942] bg-slate-100 font-mono">
                      <div className="flex justify-between p-2.5 border-r border-slate-200">
                        <span>Total</span>
                        <span>{formatBalance(totalTradingDr)}</span>
                      </div>
                      <div className="flex justify-between p-2.5">
                        <span>Total</span>
                        <span>{formatBalance(totalTradingCr)}</span>
                      </div>
                    </div>

                    {/* PROFIT & LOSS ACCOUNT */}
                    <div className="grid grid-cols-2 min-h-[200px] mt-4">
                      {/* Debit Side - Indirect Expenses */}
                      <div className="border-r border-gray-300 p-3 space-y-1">
                        {financialData.grossProfit < 0 && (
                          <div className="flex justify-between font-medium text-gray-800 mb-2">
                            <span>Gross Loss b/f</span>
                            <span>{formatBalance(Math.abs(financialData.grossProfit))}</span>
                          </div>
                        )}

                        {financialData.indirectExpTotal !== 0 && (
                          <div className="pt-2">
                            <span className="font-bold text-gray-800">Indirect Expenses</span>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1 border-b border-gray-100">
                              {financialData.indirectExpLedgers.filter(l => (financialData.ledgerBalances[l.id!] || 0) !== 0).map(l => (
                                <div key={l.id} className="flex justify-between">
                                  <span>{l.name}</span>
                                  <span>{formatBalance(financialData.ledgerBalances[l.id!] || 0)}</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex justify-end font-medium text-gray-800 mt-1">
                              {formatBalance(financialData.indirectExpTotal)}
                            </div>
                          </div>
                        )}

                        {financialData.netProfit >= 0 && (
                          <div className="flex justify-between font-bold text-blue-800 pt-3 mt-4 border-t border-dashed border-gray-300">
                            <span>Net Profit</span>
                            <span>{formatBalance(financialData.netProfit)}</span>
                          </div>
                        )}
                      </div>

                      {/* Credit Side - Indirect Incomes */}
                      <div className="p-3 space-y-1">
                        {financialData.grossProfit >= 0 && (
                          <div className="flex justify-between font-medium text-gray-800 mb-2">
                            <span>Gross Profit b/f</span>
                            <span>{formatBalance(financialData.grossProfit)}</span>
                          </div>
                        )}

                        {financialData.indirectIncTotal !== 0 && (
                          <div className="pt-2">
                            <span className="font-bold text-gray-800">Indirect Incomes</span>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1 border-b border-gray-100">
                              {financialData.indirectIncLedgers.filter(l => (financialData.ledgerBalances[l.id!] || 0) !== 0).map(l => (
                                <div key={l.id} className="flex justify-between">
                                  <span>{l.name}</span>
                                  <span>{formatBalance(-(financialData.ledgerBalances[l.id!] || 0))}</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex justify-end font-medium text-gray-800 mt-1">
                              {formatBalance(financialData.indirectIncTotal)}
                            </div>
                          </div>
                        )}

                        {financialData.netProfit < 0 && (
                          <div className="flex justify-between font-bold text-rose-700 pt-3 mt-4 border-t border-dashed border-gray-300">
                            <span>Net Loss</span>
                            <span>{formatBalance(Math.abs(financialData.netProfit))}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* PL TOTALS */}
                    <div className="grid grid-cols-2 border-t-2 border-slate-300 border-b border-slate-200 font-bold text-[#0f2942] bg-slate-100 font-mono">
                      <div className="flex justify-between p-2.5 border-r border-slate-200">
                        <span>Total</span>
                        <span>{formatBalance(totalPlDr)}</span>
                      </div>
                      <div className="flex justify-between p-2.5">
                        <span>Total</span>
                        <span>{formatBalance(totalPlCr)}</span>
                      </div>
                    </div>

                    {Math.abs(financialData.grossProfit) < 0.01 && financialData.salesTotal > 0 && (
                      <div className="mx-3 mt-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-sans text-[11px]">
                        Note: Gross Profit is {formatBalance(0)} because total Sales + Closing Stock equals Opening Stock + Purchases (Sales rate matches Purchase cost). Update Sales item rates if a selling margin applies.
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          ) : reportType === 'BS' ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs pb-8 text-slate-800">
              {/* Header */}
              <div className="grid grid-cols-2 border-b border-slate-700 bg-[#0f2942] font-bold text-amber-300 uppercase text-[11px] tracking-wider rounded-t-xl">
                <div className="flex justify-between p-3.5 border-r border-slate-700">
                  <span>{t('liabilities')}</span>
                  <span>{t('amount')}</span>
                </div>
                <div className="flex justify-between p-3.5">
                  <span>{t('assets')}</span>
                  <span>{t('amount')}</span>
                </div>
              </div>

              {(() => {
                const formatSubItem = (amount: number, isLiabilitySide: boolean) => {
                  if (amount === 0) return formatCurrency(0);
                  if (amount < 0) {
                    return isLiabilitySide 
                      ? `${formatCurrency(Math.abs(amount))} Dr` 
                      : `${formatCurrency(Math.abs(amount))} Cr`;
                  }
                  return formatCurrency(amount);
                };

                const isPL = (name: string) => {
                  const n = (name || '').toLowerCase();
                  return n === 'profit & loss a/c' || n === 'profit & loss' || n === 'p & l a/c' || n === 'p&l a/c' || n.includes('profit & loss') || n.includes('p & l') || n.includes('p&l');
                };

                const plLedger = reportLedgers.find(l => isPL(l.name));
                const plOpenSigned = plLedger?.openingBalance 
                  ? ((plLedger.balanceType === 'Dr' || plLedger.openingBalance < 0) ? -Math.abs(plLedger.openingBalance) : Math.abs(plLedger.openingBalance))
                  : 0;

                // 1. Grouping logic for Balance Sheet Ledgers
                const isCapital = (l: Ledger) => {
                  if (isPL(l.name)) return false;
                  const g = (l.group || '').toLowerCase();
                  return g === 'capital account' || g === 'reserves & surplus' || g.includes('capital') || g.includes('reserve');
                };

                const isLoan = (l: Ledger) => {
                  if (isPL(l.name) || isCapital(l)) return false;
                  const g = (l.group || '').toLowerCase();
                  return g.includes('loan') || g.includes('bank occ') || g.includes('bank od') || g.includes('borrowing');
                };

                const isFixedAsset = (l: Ledger) => {
                  const g = (l.group || '').toLowerCase();
                  return g === 'fixed assets' || g.includes('fixed asset');
                };

                const isInvestment = (l: Ledger) => {
                  const g = (l.group || '').toLowerCase();
                  return g === 'investments' || g.includes('investment');
                };

                const isStockLedger = (l: Ledger) => {
                  const g = (l.group || '').toLowerCase();
                  const n = (l.name || '').toLowerCase();
                  return g === 'stock-in-hand' || g.includes('stock') || n === 'stock-in-hand' || n === 'closing stock';
                };

                const isDutiesTaxes = (l: Ledger) => {
                  const g = (l.group || '').toLowerCase();
                  const n = (l.name || '').toLowerCase();
                  return g.includes('duties') || g.includes('tax') || n.includes('cgst') || n.includes('sgst') || n.includes('utgst') || n.includes('igst') || n === 'gst';
                };

                // Stock & P&L reuse shared financialData (single source of truth)
                const stockLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Assets' && isStockLedger(l));
                const stockLedgersOpening = stockLedgers.reduce((s, l) => s + (Number(l.openingBalance) || 0), 0);
                const productsOpeningStock = products.reduce((sum, p) => sum + ((p.openingStock || 0) * (p.purchasePrice || 0)), 0);
                const effectiveClosingStock = financialData.closingStockValue;

                // Liabilities side ledgers
                const capitalLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Liabilities' && isCapital(l));
                const loanLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Liabilities' && isLoan(l));
                const allCurrentLiabLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Liabilities' && !isPL(l.name) && !isCapital(l) && !isLoan(l));
                const dutiesLedgers = allCurrentLiabLedgers.filter(isDutiesTaxes);
                const otherCurrentLiabLedgers = allCurrentLiabLedgers.filter(l => !isDutiesTaxes(l));

                // Assets side ledgers (exclude stock ledgers to prevent double counting with effectiveClosingStock)
                const fixedAssetLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Assets' && isFixedAsset(l));
                const investmentLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Assets' && isInvestment(l));
                const currentAssetLedgers = reportLedgers.filter(l => getGroupCategory(l.group) === 'Assets' && !isFixedAsset(l) && !isInvestment(l) && !isStockLedger(l));

                const currentNetProfit = financialData.currentNetProfit;
                const netProfit = financialData.netProfit;

                // 3. Difference in Opening Balances
                let totalDrOpening = 0;
                let totalCrOpening = 0;

                reportLedgers.forEach(l => {
                  if (isPL(l.name)) return;
                  const rawOpening = Number(l.openingBalance) || 0;
                  if (!rawOpening) return;
                  const cat = getGroupCategory(l.group);
                  const isCr = l.balanceType === 'Cr' || (l.balanceType !== 'Dr' && (cat === 'Liabilities' || cat === 'Income'));
                  if (isCr) {
                    totalCrOpening += Math.abs(rawOpening);
                  } else {
                    totalDrOpening += Math.abs(rawOpening);
                  }
                });

                if (plLedger?.openingBalance) {
                  if (plOpenSigned >= 0) {
                    totalCrOpening += Math.abs(plOpenSigned);
                  } else {
                    totalDrOpening += Math.abs(plOpenSigned);
                  }
                }

                if (stockLedgersOpening === 0 && productsOpeningStock > 0) {
                  totalDrOpening += productsOpeningStock;
                }

                const diffOpening = Math.round((totalDrOpening - totalCrOpening) * 100) / 100;

                // 4. GST balancing from Duties & Taxes
                const otherCurrentLiabBal = -otherCurrentLiabLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
                const dutiesLedgersBal = -dutiesLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);

                const effectiveGstPayable = dutiesLedgersBal > 0 ? dutiesLedgersBal : 0;
                const effectiveGstReceivable = dutiesLedgersBal < 0 ? Math.abs(dutiesLedgersBal) : 0;

                // 5. Group Balances
                const capitalBal = -capitalLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
                const loansBal = -loanLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
                const currentAssetsBal = currentAssetLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
                const fixedAssetsBal = fixedAssetLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);
                const investmentsBal = investmentLedgers.reduce((sum, l) => sum + getLedgerBalanceAsOf(l.id!, dateRange.to), 0);

                const currentLiabTotal = otherCurrentLiabBal + effectiveGstPayable;
                const currentAssetsTotal = currentAssetsBal + effectiveClosingStock + effectiveGstReceivable;

                // 6. Balance Sheet Totals
                const totalLiabilitiesRaw = capitalBal + loansBal + currentLiabTotal + 
                  (diffOpening > 0 ? diffOpening : 0) + 
                  (netProfit >= 0 ? netProfit : 0);

                const totalAssetsRaw = fixedAssetsBal + investmentsBal + currentAssetsTotal + 
                  (diffOpening < 0 ? Math.abs(diffOpening) : 0) + 
                  (netProfit < 0 ? Math.abs(netProfit) : 0);

                const diffInBooks = Math.round((totalLiabilitiesRaw - totalAssetsRaw) * 100) / 100;
                const grandTotal = Math.max(totalLiabilitiesRaw, totalAssetsRaw);

                return (
                  <div>
                    <div className="grid grid-cols-2 min-h-[300px]">
                      {/* Liabilities Side */}
                      <div className="border-r border-gray-300 p-3 space-y-3">
                        {/* Capital Account */}
                        {capitalBal !== 0 && (
                          <div>
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>{t('capital_account')}</span>
                              <span>{formatCurrency(capitalBal)}</span>
                            </div>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1">
                              {capitalLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) !== 0).map(l => {
                                const bal = -getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, true)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Loans (Liability) */}
                        {loansBal !== 0 && (
                          <div>
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>Loans (Liability)</span>
                              <span>{formatCurrency(loansBal)}</span>
                            </div>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1">
                              {loanLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) !== 0).map(l => {
                                const bal = -getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, true)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Current Liabilities */}
                        {currentLiabTotal !== 0 && (
                          <div>
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>{t('current_liabilities')}</span>
                              <span>{formatCurrency(currentLiabTotal)}</span>
                            </div>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1">
                              {otherCurrentLiabLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) !== 0).map(l => {
                                const bal = -getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, true)}</span>
                                  </div>
                                );
                              })}
                              {dutiesLedgers.filter(l => -getLedgerBalanceAsOf(l.id!, dateRange.to) > 0).map(l => {
                                const bal = -getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, true)}</span>
                                  </div>
                                );
                              })}
                              {dutiesLedgers.length === 0 && effectiveGstPayable > 0 && (
                                <div className="flex justify-between">
                                  <span>{t('gst_payable')}</span>
                                  <span>{formatCurrency(effectiveGstPayable)}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Profit & Loss Account (Net Profit) */}
                        {netProfit > 0 && (
                          <div className="pt-2 mt-2 border-t border-dashed border-gray-300">
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>{t('profit_loss_account')}</span>
                              <span>{formatCurrency(netProfit)}</span>
                            </div>
                            {plOpenSigned !== 0 && (
                              <div className="pl-4 space-y-0.5 text-[11px] text-gray-500 mt-0.5">
                                <div className="flex justify-between">
                                  <span>Opening Balance</span>
                                  <span>{formatCurrency(Math.abs(plOpenSigned))}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>Current Period Net Profit</span>
                                  <span>{formatCurrency(currentNetProfit)}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Diff. in Opening Balances */}
                        {diffOpening > 0 && (
                          <div className="flex justify-between font-bold text-gray-800 pt-2 border-t border-dashed border-gray-300">
                            <span>{t('diff_opening_balances')}</span>
                            <span>{formatCurrency(diffOpening)}</span>
                          </div>
                        )}

                        {/* Balancing difference (Suspense) */}
                        {diffInBooks < -0.01 && (
                          <div className="flex justify-between font-bold text-amber-700 pt-2 mt-2 border-t border-dashed border-amber-300">
                            <span>Diff. in Balancing (Suspense A/c)</span>
                            <span>{formatCurrency(Math.abs(diffInBooks))}</span>
                          </div>
                        )}
                      </div>

                      {/* Assets Side */}
                      <div className="p-3 space-y-3">
                        {/* Fixed Assets */}
                        {fixedAssetsBal !== 0 && (
                          <div>
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>{t('fixed_assets')}</span>
                              <span>{formatCurrency(fixedAssetsBal)}</span>
                            </div>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1">
                              {fixedAssetLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) !== 0).map(l => {
                                const bal = getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, false)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Investments */}
                        {investmentsBal !== 0 && (
                          <div>
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>Investments</span>
                              <span>{formatCurrency(investmentsBal)}</span>
                            </div>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1">
                              {investmentLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) !== 0).map(l => {
                                const bal = getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, false)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Current Assets */}
                        {currentAssetsTotal !== 0 && (
                          <div>
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>{t('current_assets')}</span>
                              <span>{formatCurrency(currentAssetsTotal)}</span>
                            </div>
                            <div className="pl-4 space-y-1 italic text-gray-600 mt-1 pb-1">
                              {currentAssetLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) !== 0).map(l => {
                                const bal = getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, false)}</span>
                                  </div>
                                );
                              })}
                              {effectiveClosingStock > 0 && (
                                <div className="flex justify-between">
                                  <span>{t('closing_stock')}</span>
                                  <span>{formatCurrency(effectiveClosingStock)}</span>
                                </div>
                              )}
                              {dutiesLedgers.filter(l => getLedgerBalanceAsOf(l.id!, dateRange.to) > 0).map(l => {
                                const bal = getLedgerBalanceAsOf(l.id!, dateRange.to);
                                return (
                                  <div key={l.id} className="flex justify-between">
                                    <span>{l.name}</span>
                                    <span>{formatSubItem(bal, false)}</span>
                                  </div>
                                );
                              })}
                              {dutiesLedgers.length === 0 && effectiveGstReceivable > 0 && (
                                <div className="flex justify-between">
                                  <span>{t('gst_receivable')}</span>
                                  <span>{formatCurrency(effectiveGstReceivable)}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Profit & Loss Account (Net Loss) */}
                        {netProfit < 0 && (
                          <div className="pt-2 mt-2 border-t border-dashed border-gray-300">
                            <div className="flex justify-between font-bold text-gray-800">
                              <span>{t('profit_loss_account_loss')}</span>
                              <span>{formatCurrency(Math.abs(netProfit))}</span>
                            </div>
                            {plOpenSigned !== 0 && (
                              <div className="pl-4 space-y-0.5 text-[11px] text-gray-500 mt-0.5">
                                <div className="flex justify-between">
                                  <span>Opening Balance</span>
                                  <span>{formatCurrency(Math.abs(plOpenSigned))}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>Current Period Net Loss</span>
                                  <span>{formatCurrency(Math.abs(currentNetProfit))}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Diff. in Opening Balances */}
                        {diffOpening < 0 && (
                          <div className="flex justify-between font-bold text-gray-800 pt-2 border-t border-dashed border-gray-300">
                            <span>{t('diff_opening_balances')}</span>
                            <span>{formatCurrency(Math.abs(diffOpening))}</span>
                          </div>
                        )}

                        {/* Balancing difference (Suspense) */}
                        {diffInBooks > 0.01 && (
                          <div className="flex justify-between font-bold text-amber-700 pt-2 mt-2 border-t border-dashed border-amber-300">
                            <span>Diff. in Balancing (Suspense A/c)</span>
                            <span>{formatCurrency(diffInBooks)}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* BS TOTALS */}
                    <div className="grid grid-cols-2 border-t-2 border-slate-300 border-b border-slate-200 font-bold text-[#0f2942] bg-slate-100 font-mono">
                      <div className="flex justify-between p-2.5 border-r border-slate-200">
                        <span>Total</span>
                        <span>{formatCurrency(grandTotal)}</span>
                      </div>
                      <div className="flex justify-between p-2.5">
                        <span>Total</span>
                        <span>{formatCurrency(grandTotal)}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : reportType === 'GST' ? (
            <div className="space-y-6">
              {/* GST Returns Sub-Tabs */}
              <div className="flex flex-wrap gap-1 bg-[#0f2942] p-1 rounded-xl w-fit no-print">
                <button
                  onClick={() => setGstSubTab('OVERVIEW')}
                  className={`px-4 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    gstSubTab === 'OVERVIEW'
                      ? 'bg-amber-400 text-slate-950 font-extrabold shadow-xs'
                      : 'text-sky-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  Overview Summary
                </button>
                <button
                  onClick={() => setGstSubTab('GSTR1')}
                  className={`px-4 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    gstSubTab === 'GSTR1'
                      ? 'bg-amber-400 text-slate-950 font-extrabold shadow-xs'
                      : 'text-sky-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  GSTR-1 (Outward Supplies)
                </button>
                <button
                  onClick={() => setGstSubTab('GSTR3B')}
                  className={`px-4 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    gstSubTab === 'GSTR3B'
                      ? 'bg-amber-400 text-slate-950 font-extrabold shadow-xs'
                      : 'text-sky-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  GSTR-3B (Returns)
                </button>
                <button
                  onClick={() => setGstSubTab('GSTR2B')}
                  className={`px-4 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    gstSubTab === 'GSTR2B'
                      ? 'bg-amber-400 text-slate-950 font-extrabold shadow-xs'
                      : 'text-sky-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  GSTR-2B (Reconciliation)
                </button>
                <button
                  onClick={() => setGstSubTab('HSN_SUMMARY')}
                  className={`px-4 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    gstSubTab === 'HSN_SUMMARY'
                      ? 'bg-amber-400 text-slate-950 font-extrabold shadow-xs'
                      : 'text-sky-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  HSN / SAC Summary
                </button>
                <button
                  onClick={() => setGstSubTab('OTHER_TAXES')}
                  className={`px-4 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    gstSubTab === 'OTHER_TAXES'
                      ? 'bg-amber-400 text-slate-950 font-extrabold shadow-xs'
                      : 'text-sky-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  Other Taxes (VAT, TDS, etc)
                </button>
              </div>

              {gstSubTab === 'OVERVIEW' && (
                <div className="space-y-8 animate-fade-in">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {(() => {
                      const gstVouchers = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v) && (!v.taxType || v.taxType === 'GST'));
                      const salesGst = gstVouchers.filter(v => ['Sales', 'Debit Note', 'Sales Return'].includes(v.type));
                      const purchaseGst = gstVouchers.filter(v => ['Purchase', 'Credit Note', 'Purchase Return'].includes(v.type));

                      const totalSalesTaxable = salesGst.reduce((sum, v) => sum + (v.type === 'Sales Return' ? -(v.amount || 0) : (v.amount || 0)), 0);
                      const totalSalesGst = salesGst.reduce((sum, v) => {
                        const tax = (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0);
                        return sum + (v.type === 'Sales Return' ? -tax : tax);
                      }, 0);

                      const totalPurchaseTaxable = purchaseGst.reduce((sum, v) => sum + (v.type === 'Purchase Return' ? -(v.amount || 0) : (v.amount || 0)), 0);
                      const totalPurchaseGst = purchaseGst.reduce((sum, v) => {
                        const tax = (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0);
                        return sum + (v.type === 'Purchase Return' ? -tax : tax);
                      }, 0);

                      return (
                        <>
                          <div className="bg-emerald-50 p-6 rounded-xl border border-emerald-100 relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-emerald-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-emerald-800 uppercase">GST</div>
                            <p className="text-xs font-bold text-emerald-600 uppercase tracking-wider mb-1">{t('outward_supplies')} (Collected)</p>
                            <h4 className="text-2xl font-bold text-emerald-950">{formatCurrency(totalSalesGst)}</h4>
                            <p className="text-xs text-emerald-700 mt-1">{t('taxable')}: {formatCurrency(totalSalesTaxable)}</p>
                          </div>
                          <div className="bg-rose-50 p-6 rounded-xl border border-rose-100 relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-rose-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-rose-800 uppercase">GST</div>
                            <p className="text-xs font-bold text-rose-600 uppercase tracking-wider mb-1">{t('inward_supplies')} (Paid / ITC)</p>
                            <h4 className="text-2xl font-bold text-rose-950">{formatCurrency(totalPurchaseGst)}</h4>
                            <p className="text-xs text-rose-700 mt-1">{t('taxable')}: {formatCurrency(totalPurchaseTaxable)}</p>
                          </div>
                          <div className="bg-blue-50 p-6 rounded-xl border border-blue-200 shadow-sm relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-blue-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-blue-800 uppercase">GST Liability</div>
                            <p className="text-[11px] font-bold text-blue-700 uppercase tracking-wider mb-0.5">{totalSalesGst >= totalPurchaseGst ? 'Net Payable To Govt' : 'Net Refundable / ITC'}</p>
                            <h4 className="text-2xl font-bold text-blue-950">{formatCurrency(Math.abs(totalSalesGst - totalPurchaseGst))}</h4>
                            <p className="text-xs text-blue-700 mt-1">{t('period')}: {dateRange.from} to {dateRange.to}</p>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:overflow-visible">
                    <table className="w-full text-left">
                      <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                        <tr>
                          <th className="px-5 py-3 font-bold">{t('voucher')}</th>
                          <th className="px-5 py-3 font-bold">{t('party_name')}</th>
                          <th className="px-5 py-3 font-bold">{t('gstin')}</th>
                          <th className="px-5 py-3 font-bold text-right">{t('taxable_value')}</th>
                          <th className="px-5 py-3 font-bold text-right">{t('cgst')}</th>
                          <th className="px-5 py-3 font-bold text-right">SGST / UTGST</th>
                          <th className="px-5 py-3 font-bold text-right">{t('igst')}</th>
                          <th className="px-5 py-3 font-bold text-right">{t('total_tax')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {vouchers
                          .filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v) && ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return'].includes(v.type) && (!v.taxType || v.taxType === 'GST'))
                          .map(v => {
                            const party = ledgers.find(l => l.id === v.ledgerId);
                            const sgstUtgst = (v.sgst || 0) + (v.utgst || 0);
                            const totalTax = (v.cgst || 0) + sgstUtgst + (v.igst || 0);
                            return (
                              <tr key={v.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors cursor-pointer" onClick={() => setSelectedSummaryVoucher(v)}>
                                <td className="px-5 py-3 text-sm font-bold text-[#0f2942]">{v.type} #{v.voucherNumber}</td>
                                <td className="px-5 py-3 text-sm text-slate-700">{party?.name || 'Unknown'}</td>
                                <td className="px-5 py-3 text-xs font-mono text-slate-500">{party?.gstNumber || '-'}</td>
                                <td className="px-5 py-3 text-sm text-slate-900 text-right font-medium">{formatCurrency(v.amount || 0)}</td>
                                <td className="px-5 py-3 text-sm text-slate-600 text-right">{formatCurrency(v.cgst || 0)}</td>
                                <td className="px-5 py-3 text-sm text-slate-600 text-right">{formatCurrency(sgstUtgst)}</td>
                                <td className="px-5 py-3 text-sm text-slate-600 text-right">{formatCurrency(v.igst || 0)}</td>
                                <td className="px-5 py-3 text-sm font-bold text-[#0f2942] text-right">{formatCurrency(totalTax)}</td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {gstSubTab === 'GSTR1' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="bg-blue-50 border border-blue-100 p-4 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-blue-900">GSTR-1 Outward Supplies Summary</h4>
                      <p className="text-xs text-blue-700 mt-1">
                        Contains details of outward supplies of goods or services made to registered (B2B) and unregistered (B2C) parties.
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        const payload = buildGstr1Json({
                          company: activeCompany || undefined,
                          vouchers,
                          ledgers,
                          products,
                          dateRange,
                        });
                        const fp = getFilingPeriod(dateRange.to || dateRange.from);
                        downloadGstrJson(`GSTR1_${fp}.json`, payload);
                        toast.success(`GSTR-1 JSON exported (GSTR1_${fp}.json)`);
                      }}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0f2942] hover:bg-[#1a3d5e] text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer shrink-0"
                    >
                      <Download size={14} />
                      Download GSTR-1 JSON
                    </button>
                  </div>

                  {/* B2B Invoices Section */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="bg-slate-50 px-5 py-3.5 border-b border-slate-200 flex justify-between items-center">
                      <h4 className="text-sm font-bold text-[#0f2942]">4A, 4B, 4C, 6B, 6C - B2B Taxable Invoices</h4>
                      <span className="text-xs font-bold bg-blue-50 text-[#0f2942] border border-blue-200 px-2.5 py-1 rounded-lg">Registered Party Sales</span>
                    </div>
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                        <tr>
                          <th className="px-5 py-3 font-bold">Party Name</th>
                          <th className="px-5 py-3 font-bold">GSTIN</th>
                          <th className="px-5 py-3 font-bold">Invoice No</th>
                          <th className="px-5 py-3 font-bold">Date</th>
                          <th className="px-5 py-3 font-bold text-right">Taxable Value</th>
                          <th className="px-5 py-3 font-bold text-right">CGST</th>
                          <th className="px-5 py-3 font-bold text-right">SGST</th>
                          <th className="px-5 py-3 font-bold text-right">IGST</th>
                          <th className="px-5 py-3 font-bold text-right">Total Invoice</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {(() => {
                          const b2bVouchers = vouchers.filter(v => 
                            v.date >= dateRange.from && 
                            v.date <= dateRange.to && 
                            ['Sales', 'Debit Note'].includes(v.type) &&
                            (!v.taxType || v.taxType === 'GST') &&
                            ledgers.find(l => l.id === v.ledgerId)?.gstNumber
                          );

                          if (b2bVouchers.length === 0) {
                            return <tr><td colSpan={9} className="px-5 py-4 text-center text-slate-400">No B2B Invoices Found</td></tr>;
                          }

                          return b2bVouchers.map(v => {
                            const party = ledgers.find(l => l.id === v.ledgerId);
                            return (
                              <tr key={v.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                                <td className="px-5 py-3 font-bold text-[#0f2942]">{party?.name}</td>
                                <td className="px-5 py-3 font-mono text-xs text-slate-600">{party?.gstNumber}</td>
                                <td className="px-5 py-3 font-medium">#{v.voucherNumber}</td>
                                <td className="px-5 py-3">{v.date}</td>
                                <td className="px-5 py-3 text-right font-medium text-slate-900">{formatCurrency(v.amount || 0)}</td>
                                <td className="px-5 py-3 text-right text-slate-600">{formatCurrency(v.cgst || 0)}</td>
                                <td className="px-5 py-3 text-right text-slate-600">{formatCurrency(v.sgst || 0)}</td>
                                <td className="px-5 py-3 text-right text-slate-600">{formatCurrency(v.igst || 0)}</td>
                                <td className="px-5 py-3 text-right font-bold text-[#0f2942]">{formatCurrency(v.totalAmount)}</td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>

                  {/* B2C Invoices Section */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="bg-slate-50 px-5 py-3.5 border-b border-slate-200 flex justify-between items-center">
                      <h4 className="text-sm font-bold text-[#0f2942]">7 - B2C (Others) Outward Supplies</h4>
                      <span className="text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-lg">Unregistered Sales</span>
                    </div>
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                        <tr>
                          <th className="px-5 py-3 font-bold">Party Name / Category</th>
                          <th className="px-5 py-3 font-bold">Invoice No</th>
                          <th className="px-5 py-3 font-bold">Date</th>
                          <th className="px-5 py-3 font-bold text-right">Taxable Value</th>
                          <th className="px-5 py-3 font-bold text-right">CGST</th>
                          <th className="px-5 py-3 font-bold text-right">SGST</th>
                          <th className="px-5 py-3 font-bold text-right">IGST</th>
                          <th className="px-5 py-3 font-bold text-right">Total Invoice</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {(() => {
                          const b2cVouchers = vouchers.filter(v => 
                            v.date >= dateRange.from && 
                            v.date <= dateRange.to && 
                            ['Sales', 'Debit Note'].includes(v.type) &&
                            (!v.taxType || v.taxType === 'GST') &&
                            !ledgers.find(l => l.id === v.ledgerId)?.gstNumber
                          );

                          if (b2cVouchers.length === 0) {
                            return <tr><td colSpan={8} className="px-5 py-4 text-center text-slate-400">No B2C Invoices Found</td></tr>;
                          }

                          return b2cVouchers.map(v => {
                            const party = ledgers.find(l => l.id === v.ledgerId);
                            return (
                              <tr key={v.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                                <td className="px-5 py-3 font-bold text-[#0f2942]">{party?.name || 'Cash Customer'}</td>
                                <td className="px-5 py-3 font-medium">#{v.voucherNumber}</td>
                                <td className="px-5 py-3">{v.date}</td>
                                <td className="px-5 py-3 text-right font-medium text-slate-900">{formatCurrency(v.amount || 0)}</td>
                                <td className="px-5 py-3 text-right text-slate-600">{formatCurrency(v.cgst || 0)}</td>
                                <td className="px-5 py-3 text-right text-slate-600">{formatCurrency(v.sgst || 0)}</td>
                                <td className="px-5 py-3 text-right text-slate-600">{formatCurrency(v.igst || 0)}</td>
                                <td className="px-5 py-3 text-right font-bold text-[#0f2942]">{formatCurrency(v.totalAmount)}</td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {gstSubTab === 'GSTR3B' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="bg-purple-50 border border-purple-100 p-4 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-purple-900">GSTR-3B Self-Declaration return</h4>
                      <p className="text-xs text-purple-700 mt-1">
                        Contains details of outward taxable supplies and eligible input tax credit (ITC) calculated automatically based on your ledger activity.
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        const payload = buildGstr3bJson({
                          company: activeCompany || undefined,
                          vouchers,
                          dateRange,
                        });
                        const fp = getFilingPeriod(dateRange.to || dateRange.from);
                        downloadGstrJson(`GSTR3B_${fp}.json`, payload);
                        toast.success(`GSTR-3B JSON exported (GSTR3B_${fp}.json)`);
                      }}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer shrink-0"
                    >
                      <Download size={14} />
                      Download GSTR-3B JSON
                    </button>
                  </div>

                  {(() => {
                    const gstVouchers = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v) && (!v.taxType || v.taxType === 'GST'));

                    const salesGst = gstVouchers.filter(v => ['Sales', 'Debit Note', 'Sales Return'].includes(v.type));
                    const purchaseGst = gstVouchers.filter(v => ['Purchase', 'Credit Note', 'Purchase Return'].includes(v.type));

                    const totalSalesTaxable = salesGst.reduce((sum, v) => sum + (v.type === 'Sales Return' ? -(v.amount || 0) : (v.amount || 0)), 0);
                    const totalSalesCGST = salesGst.reduce((sum, v) => sum + (v.type === 'Sales Return' ? -(v.cgst || 0) : (v.cgst || 0)), 0);
                    const totalSalesSGST = salesGst.reduce((sum, v) => {
                      const val = (v.sgst || 0) + (v.utgst || 0);
                      return sum + (v.type === 'Sales Return' ? -val : val);
                    }, 0);
                    const totalSalesIGST = salesGst.reduce((sum, v) => sum + (v.type === 'Sales Return' ? -(v.igst || 0) : (v.igst || 0)), 0);

                    const totalPurchaseTaxable = purchaseGst.reduce((sum, v) => sum + (v.type === 'Purchase Return' ? -(v.amount || 0) : (v.amount || 0)), 0);
                    const totalPurchaseCGST = purchaseGst.reduce((sum, v) => sum + (v.type === 'Purchase Return' ? -(v.cgst || 0) : (v.cgst || 0)), 0);
                    const totalPurchaseSGST = purchaseGst.reduce((sum, v) => {
                      const val = (v.sgst || 0) + (v.utgst || 0);
                      return sum + (v.type === 'Purchase Return' ? -val : val);
                    }, 0);
                    const totalPurchaseIGST = purchaseGst.reduce((sum, v) => sum + (v.type === 'Purchase Return' ? -(v.igst || 0) : (v.igst || 0)), 0);

                    return (
                      <div className="space-y-6">
                        {/* Table 3.1: Details of Outward and Inward Reverse Charge Supplies */}
                        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                          <div className="bg-slate-50 px-5 py-3.5 border-b border-slate-200">
                            <h4 className="text-sm font-bold text-[#0f2942]">3.1 Details of Outward Supplies and Inward Supplies Liable to Reverse Charge</h4>
                          </div>
                          <table className="w-full text-left text-sm">
                            <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                              <tr>
                                <th className="px-5 py-3 font-bold">Nature of Supplies</th>
                                <th className="px-5 py-3 font-bold text-right">Total Taxable Value</th>
                                <th className="px-5 py-3 font-bold text-right">Integrated Tax (IGST)</th>
                                <th className="px-5 py-3 font-bold text-right">Central Tax (CGST)</th>
                                <th className="px-5 py-3 font-bold text-right">State/UT Tax (SGST)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/80">
                              <tr>
                                <td className="px-5 py-3.5 font-bold text-[#0f2942]">(a) Outward Taxable Supplies (other than zero rated, nil rated, deemed export)</td>
                                <td className="px-5 py-3.5 text-right font-medium">{formatCurrency(totalSalesTaxable)}</td>
                                <td className="px-5 py-3.5 text-right text-slate-700">{formatCurrency(totalSalesIGST)}</td>
                                <td className="px-5 py-3.5 text-right text-slate-700">{formatCurrency(totalSalesCGST)}</td>
                                <td className="px-5 py-3.5 text-right text-slate-700">{formatCurrency(totalSalesSGST)}</td>
                              </tr>
                              <tr className="bg-slate-50/60 text-slate-400">
                                <td className="px-5 py-3.5">(b) Outward Taxable Supplies (zero rated)</td>
                                <td className="px-5 py-3.5 text-right">{formatCurrency(0)}</td>
                                <td className="px-5 py-3.5 text-right">{formatCurrency(0)}</td>
                                <td className="px-5 py-3.5 text-right">-</td>
                                <td className="px-5 py-3.5 text-right">-</td>
                              </tr>
                              <tr className="bg-slate-50/60 text-slate-400">
                                <td className="px-5 py-3.5">(c) Other Outward Supplies (nil rated, exempted)</td>
                                <td className="px-5 py-3.5 text-right">{formatCurrency(0)}</td>
                                <td className="px-5 py-3.5 text-right">-</td>
                                <td className="px-5 py-3.5 text-right">-</td>
                                <td className="px-5 py-3.5 text-right">-</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        {/* Table 4: Eligible ITC */}
                        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                          <div className="bg-slate-50 px-5 py-3.5 border-b border-slate-200">
                            <h4 className="text-sm font-bold text-[#0f2942]">4. Details of Eligible Input Tax Credit (ITC)</h4>
                          </div>
                          <table className="w-full text-left text-sm">
                            <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                              <tr>
                                <th className="px-5 py-3 font-bold">Details</th>
                                <th className="px-5 py-3 font-bold text-right">Taxable Value</th>
                                <th className="px-5 py-3 font-bold text-right">Integrated Tax (IGST)</th>
                                <th className="px-5 py-3 font-bold text-right">Central Tax (CGST)</th>
                                <th className="px-5 py-3 font-bold text-right">State/UT Tax (SGST)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              <tr>
                                <td className="px-6 py-3.5 font-bold text-gray-800">(A) ITC Available (whether in full or part)</td>
                                <td className="px-6 py-3.5 text-right font-medium">{formatCurrency(totalPurchaseTaxable)}</td>
                                <td className="px-6 py-3.5 text-right text-emerald-600 font-medium">{formatCurrency(totalPurchaseIGST)}</td>
                                <td className="px-6 py-3.5 text-right text-emerald-600 font-medium">{formatCurrency(totalPurchaseCGST)}</td>
                                <td className="px-6 py-3.5 text-right text-emerald-600 font-medium">{formatCurrency(totalPurchaseSGST)}</td>
                              </tr>
                              <tr className="bg-gray-50 font-bold">
                                <td className="px-6 py-3.5 text-gray-800">(B) Net ITC Eligible (A)</td>
                                <td className="px-6 py-3.5 text-right">{formatCurrency(totalPurchaseTaxable)}</td>
                                <td className="px-6 py-3.5 text-right text-emerald-700">{formatCurrency(totalPurchaseIGST)}</td>
                                <td className="px-6 py-3.5 text-right text-emerald-700">{formatCurrency(totalPurchaseCGST)}</td>
                                <td className="px-6 py-3.5 text-right text-emerald-700">{formatCurrency(totalPurchaseSGST)}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        {/* Net Liability & Tax Settlement */}
                        <div className="bg-white border border-gray-100 rounded-xl overflow-hidden shadow-sm p-6 space-y-4">
                          <h4 className="text-sm font-bold text-gray-800 border-b pb-2">6.1 Payment of Tax (Net Settlement Summary)</h4>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <div className="border border-blue-100 bg-blue-50/40 p-4 rounded-lg">
                              <p className="text-xs font-bold text-gray-500 uppercase">Gross Tax Liability</p>
                              <h5 className="text-xl font-bold text-gray-950 mt-1">{formatCurrency(totalSalesIGST + totalSalesCGST + totalSalesSGST)}</h5>
                              <div className="text-[10px] text-gray-500 mt-2 space-y-1">
                                <div>CGST: {formatCurrency(totalSalesCGST)}</div>
                                <div>SGST: {formatCurrency(totalSalesSGST)}</div>
                                <div>IGST: {formatCurrency(totalSalesIGST)}</div>
                              </div>
                            </div>
                            <div className="border border-emerald-100 bg-emerald-50/40 p-4 rounded-lg">
                              <p className="text-xs font-bold text-gray-500 uppercase">Input Tax Credit (ITC) Available</p>
                              <h5 className="text-xl font-bold text-emerald-950 mt-1">{formatCurrency(totalPurchaseCGST + totalPurchaseSGST + totalPurchaseIGST)}</h5>
                              <div className="text-[10px] text-emerald-700 mt-2 space-y-1">
                                <div>CGST credit: {formatCurrency(totalPurchaseCGST)}</div>
                                <div>SGST credit: {formatCurrency(totalPurchaseSGST)}</div>
                                <div>IGST credit: {formatCurrency(totalPurchaseIGST)}</div>
                              </div>
                            </div>
                            <div className="border border-purple-100 bg-purple-50/40 p-4 rounded-lg">
                              <p className="text-xs font-bold text-purple-700 uppercase">Net Tax Payable (Cash)</p>
                              {(() => {
                                const netCgst = Math.max(0, totalSalesCGST - totalPurchaseCGST);
                                const netSgst = Math.max(0, totalSalesSGST - totalPurchaseSGST);
                                const netIgst = Math.max(0, totalSalesIGST - totalPurchaseIGST);
                                const sumNet = netCgst + netSgst + netIgst;

                                return (
                                  <>
                                    <h5 className="text-xl font-bold text-purple-950 mt-1">{formatCurrency(sumNet)}</h5>
                                    <div className="text-[10px] text-purple-700 mt-2 space-y-1">
                                      <div>Net CGST: {formatCurrency(netCgst)}</div>
                                      <div>Net SGST: {formatCurrency(netSgst)}</div>
                                      <div>Net IGST: {formatCurrency(netIgst)}</div>
                                    </div>
                                  </>
                                );
                              })()}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {gstSubTab === 'GSTR2B' && (
                <Gstr2bReconciliationPanel
                  vouchers={vouchers}
                  ledgers={ledgers}
                  dateRange={dateRange}
                  formatCurrency={formatCurrency}
                />
              )}

              {gstSubTab === 'OTHER_TAXES' && (
                <div className="space-y-6 animate-fade-in font-sans">
                  <div className="bg-amber-50 border border-amber-100 p-4 rounded-lg">
                    <h4 className="text-sm font-bold text-amber-900">VAT, TDS, Excise, & Service Tax Summary</h4>
                    <p className="text-xs text-amber-700 mt-1">
                      Statutory overview for VAT (Value Added Tax), TDS deductions, Excise duty, and Service tax calculated across your transactions.
                    </p>
                  </div>

                  {(() => {
                    const filteredVouchers = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to);
                    
                    const vatSales = filteredVouchers.filter(v => v.taxType === 'VAT' && ['Sales', 'Receipt', 'Journal', 'Debit Note'].includes(v.type));
                    const vatPurchases = filteredVouchers.filter(v => v.taxType === 'VAT' && ['Purchase', 'Payment', 'Contra', 'Credit Note'].includes(v.type));
                    const totalVatSales = vatSales.reduce((sum, v) => sum + ((v as any).vatAmount || 0), 0);
                    const totalVatPurchase = vatPurchases.reduce((sum, v) => sum + ((v as any).vatAmount || 0), 0);

                    const tdsSales = filteredVouchers.filter(v => v.taxType === 'TDS' && ['Sales', 'Receipt'].includes(v.type));
                    const tdsPurchases = filteredVouchers.filter(v => v.taxType === 'TDS' && ['Purchase', 'Payment', 'Journal', 'Debit Note', 'Contra', 'Credit Note'].includes(v.type));
                    const tdsReceivable = tdsSales.reduce((sum, v) => sum + ((v as any).tdsAmount || 0), 0);
                    const tdsPayable = tdsPurchases.reduce((sum, v) => sum + ((v as any).tdsAmount || 0), 0);
                    
                    const exciseSales = filteredVouchers.filter(v => v.taxType === 'Excise' && ['Sales', 'Receipt', 'Journal', 'Debit Note'].includes(v.type));
                    const excisePurchases = filteredVouchers.filter(v => v.taxType === 'Excise' && ['Purchase', 'Payment', 'Contra', 'Credit Note'].includes(v.type));
                    const totalExciseSales = exciseSales.reduce((sum, v) => sum + ((v as any).exciseAmount || 0), 0);
                    const totalExcisePurchase = excisePurchases.reduce((sum, v) => sum + ((v as any).exciseAmount || 0), 0);
                    const netExcisePayable = totalExciseSales - totalExcisePurchase;

                    const serviceTaxSales = filteredVouchers.filter(v => v.taxType === 'Service Tax' && ['Sales', 'Receipt', 'Journal', 'Debit Note'].includes(v.type));
                    const serviceTaxPurchases = filteredVouchers.filter(v => v.taxType === 'Service Tax' && ['Purchase', 'Payment', 'Contra', 'Credit Note'].includes(v.type));
                    const totalServiceTaxSales = serviceTaxSales.reduce((sum, v) => sum + ((v as any).serviceTaxAmount || 0), 0);
                    const totalServiceTaxPurchase = serviceTaxPurchases.reduce((sum, v) => sum + ((v as any).serviceTaxAmount || 0), 0);
                    const netServiceTaxPayable = totalServiceTaxSales - totalServiceTaxPurchase;

                    return (
                      <>
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                          <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-xl shadow-sm relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-emerald-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-emerald-800 uppercase">State Tax</div>
                            <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider block">VAT Liability</span>
                            <h4 className="text-xl font-bold text-emerald-950 mt-1">
                              {formatCurrency(Math.abs(totalVatSales - totalVatPurchase))}
                            </h4>
                            <div className="text-[11px] font-bold mt-1 mb-2">
                              {totalVatSales >= totalVatPurchase ? (
                                <span className="text-rose-700 bg-rose-100/50 px-1.5 py-0.5 rounded">Net Payable To Govt</span>
                              ) : (
                                <span className="text-teal-700 bg-teal-100/50 px-1.5 py-0.5 rounded">Net Refundable / ITC</span>
                              )}
                            </div>
                            <div className="text-[10px] text-emerald-800 space-y-0.5 border-t border-emerald-200 pt-2">
                              <div className="flex justify-between"><span>Collected (Sales):</span> <strong>{formatCurrency(totalVatSales)}</strong></div>
                              <div className="flex justify-between"><span>Paid (Purchase):</span> <strong>{formatCurrency(totalVatPurchase)}</strong></div>
                            </div>
                          </div>
                          
                          <div className="bg-red-50 border border-red-100 p-4 rounded-xl shadow-sm relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-red-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-red-800 uppercase">Direct Tax</div>
                            <span className="text-[10px] font-bold text-red-600 uppercase tracking-wider block">TDS Liability</span>
                            <h4 className="text-xl font-bold text-red-950 mt-1">
                              {formatCurrency(Math.abs(tdsPayable))}
                            </h4>
                            <div className="text-[11px] font-bold mt-1 mb-2">
                              {tdsPayable > 0 ? (
                                <span className="text-rose-700 bg-rose-100/50 px-1.5 py-0.5 rounded">Net Payable To Govt</span>
                              ) : (
                                <span className="text-gray-500 bg-gray-100/50 px-1.5 py-0.5 rounded">No Payable Dues</span>
                              )}
                            </div>
                            <div className="text-[10px] text-red-800 space-y-0.5 border-t border-red-200 pt-2">
                              <div className="flex justify-between" title="TDS Deducted by you"><span>Deducted (Payable):</span> <strong>{formatCurrency(tdsPayable)}</strong></div>
                              <div className="flex justify-between" title="TDS Deducted by others"><span>Receivable (Asset):</span> <strong>{formatCurrency(tdsReceivable)}</strong></div>
                            </div>
                          </div>

                          <div className="bg-teal-50 border border-teal-100 p-4 rounded-xl shadow-sm relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-teal-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-teal-800 uppercase">Central Tax</div>
                            <span className="text-[10px] font-bold text-teal-600 uppercase tracking-wider block">Excise Liability</span>
                            <h4 className="text-xl font-bold text-teal-900 mt-1">
                              {formatCurrency(Math.abs(netExcisePayable))}
                            </h4>
                            <div className="text-[11px] font-bold mt-1 mb-2">
                              {netExcisePayable >= 0 ? (
                                <span className="text-rose-700 bg-rose-100/50 px-1.5 py-0.5 rounded">Net Payable To Govt</span>
                              ) : (
                                <span className="text-teal-700 bg-teal-100/50 px-1.5 py-0.5 rounded">Net Refundable / CENVAT</span>
                              )}
                            </div>
                            <div className="text-[10px] text-teal-800 space-y-0.5 border-t border-teal-200 pt-2">
                              <div className="flex justify-between"><span>Outward Duty:</span> <strong>{formatCurrency(totalExciseSales)}</strong></div>
                              <div className="flex justify-between"><span>Inward Duty:</span> <strong>{formatCurrency(totalExcisePurchase)}</strong></div>
                            </div>
                          </div>

                          <div className="bg-indigo-50 border border-indigo-100 p-4 rounded-xl shadow-sm relative overflow-hidden">
                            <div className="absolute top-0 right-0 bg-indigo-200/50 px-2 py-1 rounded-bl-lg text-[9px] font-bold text-indigo-800 uppercase">Indirect Tax</div>
                            <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider block">Service Tax Liability</span>
                            <h4 className="text-xl font-bold text-indigo-950 mt-1">
                              {formatCurrency(Math.abs(netServiceTaxPayable))}
                            </h4>
                            <div className="text-[11px] font-bold mt-1 mb-2">
                              {netServiceTaxPayable >= 0 ? (
                                <span className="text-rose-700 bg-rose-100/50 px-1.5 py-0.5 rounded">Net Payable To Govt</span>
                              ) : (
                                <span className="text-teal-700 bg-teal-100/50 px-1.5 py-0.5 rounded">Net Refundable</span>
                              )}
                            </div>
                            <div className="text-[10px] text-indigo-800 space-y-0.5 border-t border-indigo-200 pt-2">
                              <div className="flex justify-between"><span>Billed on Sales:</span> <strong>{formatCurrency(totalServiceTaxSales)}</strong></div>
                              <div className="flex justify-between"><span>Paid on Purchase:</span> <strong>{formatCurrency(totalServiceTaxPurchase)}</strong></div>
                            </div>
                          </div>
                        </div>

                        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
                            <h4 className="text-sm font-bold text-[#0f2942]">Tax Wise Transaction Listing (Non-GST)</h4>
                          </div>
                          <table className="w-full text-left text-xs text-slate-700">
                            <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                              <tr>
                                <th className="px-5 py-3 font-bold">Voucher</th>
                                <th className="px-5 py-3 font-bold">Date</th>
                                <th className="px-5 py-3 font-bold">Party Name</th>
                                <th className="px-5 py-3 font-bold">Tax Type</th>
                                <th className="px-5 py-3 font-bold text-right">Tax Rate</th>
                                <th className="px-5 py-3 font-bold text-right">Taxable Amt</th>
                                <th className="px-5 py-3 font-bold text-right">Tax Amt</th>
                                <th className="px-5 py-3 font-bold text-right">Total Invoice</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/80 font-mono">
                              {(() => {
                                const list = filteredVouchers.filter(v => v.withTax && v.taxType && v.taxType !== 'GST');
                                if (list.length === 0) {
                                  return (
                                    <tr>
                                      <td colSpan={8} className="px-5 py-8 text-center text-slate-400 font-medium font-sans">
                                        No non-GST statutory transactions recorded in this date range.
                                      </td>
                                    </tr>
                                  );
                                }
                                return list.map(v => {
                                  const party = ledgers.find(l => l.id === v.ledgerId);
                                  let taxAmt = 0;
                                  if (v.taxType === 'VAT' || v.taxType === 'Sales Tax' || v.taxType === 'Tax') taxAmt = (v as any).vatAmount || 0;
                                  else if (v.taxType === 'TDS') taxAmt = (v as any).tdsAmount || 0;
                                  else if (v.taxType === 'Excise') taxAmt = (v as any).exciseAmount || 0;
                                  else if (v.taxType === 'Service Tax') taxAmt = (v as any).serviceTaxAmount || 0;

                                  const prefix = v.taxType === 'TDS' ? '-' : '';

                                  return (
                                    <tr key={v.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                                      <td className="px-5 py-3 font-semibold text-[#0f2942] font-sans">{v.type} #{v.voucherNumber}</td>
                                      <td className="px-5 py-3">{v.date}</td>
                                      <td className="px-5 py-3 font-medium text-slate-800 font-sans">{party?.name || 'Unknown'}</td>
                                      <td className="px-5 py-3">
                                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase font-sans ${
                                          v.taxType === 'VAT' || v.taxType === 'Sales Tax' || v.taxType === 'Tax' ? 'bg-emerald-100 text-emerald-800' :
                                          v.taxType === 'TDS' ? 'bg-red-100 text-red-800' :
                                          v.taxType === 'Excise' ? 'bg-teal-100 text-teal-800' :
                                          'bg-purple-100 text-purple-800'
                                        }`}>
                                          {v.taxType}
                                        </span>
                                      </td>
                                      <td className="px-5 py-3 text-right font-semibold text-slate-600">{v.gstRate || 0}%</td>
                                      <td className="px-5 py-3 text-right text-slate-900 font-medium">{formatCurrency(v.amount || 0)}</td>
                                      <td className={`px-5 py-3 text-right font-bold ${v.taxType === 'TDS' ? 'text-red-700 font-sans' : 'text-slate-900'}`}>{prefix}{formatCurrency(taxAmt)}</td>
                                      <td className="px-5 py-3 text-right font-extrabold text-[#0f2942]">{formatCurrency(v.totalAmount || 0)}</td>
                                    </tr>
                                  );
                                });
                              })()}
                            </tbody>
                          </table>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {gstSubTab === 'HSN_SUMMARY' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                    <div>
                      <h4 className="text-sm font-bold text-[#0f2942]">GSTR-1 Table 12 · HSN / SAC Wise Summary</h4>
                      <p className="text-xs text-slate-500">Consolidated quantity, taxable turnover, and tax liability grouped by HSN/SAC code and GST slab.</p>
                    </div>
                    <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setHsnSupplyScope('OUTWARD')}
                        className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-colors ${
                          hsnSupplyScope === 'OUTWARD' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Outward (Sales)
                      </button>
                      <button
                        type="button"
                        onClick={() => setHsnSupplyScope('INWARD')}
                        className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-colors ${
                          hsnSupplyScope === 'INWARD' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Inward (Purchase)
                      </button>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto font-mono text-xs">
                    <table className="w-full text-left">
                      <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                        <tr>
                          <th className="px-4 py-2.5 border-r border-slate-700">HSN / SAC</th>
                          <th className="px-4 py-2.5 border-r border-slate-700">Description</th>
                          <th className="px-4 py-2.5 border-r border-slate-700">UQC</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Rate</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Total Qty</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Taxable Value</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">CGST</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">SGST</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">IGST</th>
                          <th className="px-4 py-2.5 text-right">Total Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {hsnSummaryRows.length === 0 ? (
                          <tr>
                            <td colSpan={10} className="px-4 py-10 text-center text-slate-400 font-sans">
                              No {hsnSupplyScope.toLowerCase()} GST transactions recorded between {dateRange.from} and {dateRange.to}.
                            </td>
                          </tr>
                        ) : (
                          <>
                            {hsnSummaryRows.map((row, idx) => (
                              <tr key={`${row.hsnCode}_${row.uqc}_${row.gstRate}_${idx}`} className="hover:bg-blue-50/60 even:bg-slate-50/70">
                                <td className="px-4 py-2.5 font-bold text-[#0f2942]">{row.hsnCode}</td>
                                <td className="px-4 py-2.5 font-sans text-slate-700">{row.description}</td>
                                <td className="px-4 py-2.5 text-slate-600">{row.uqc}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{row.gstRate}%</td>
                                <td className="px-4 py-2.5 text-right tabular-nums font-bold">{row.totalQty}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(row.taxableValue)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(row.cgst)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(row.sgst)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(row.igst)}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums font-bold text-slate-900">{formatCurrency(row.invoiceValue)}</td>
                              </tr>
                            ))}
                            <tr className="bg-slate-100 font-bold text-[#0f2942] border-t-2 border-slate-300">
                              <td colSpan={4} className="px-4 py-2.5 font-sans uppercase text-[11px]">Grand Total ({hsnSummaryRows.length} HSN Slabs)</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{hsnSummaryRows.reduce((s, r) => s + r.totalQty, 0)}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(hsnSummaryRows.reduce((s, r) => s + r.taxableValue, 0))}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(hsnSummaryRows.reduce((s, r) => s + r.cgst, 0))}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(hsnSummaryRows.reduce((s, r) => s + r.sgst, 0))}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(hsnSummaryRows.reduce((s, r) => s + r.igst, 0))}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-[#0f2942]">{formatCurrency(hsnSummaryRows.reduce((s, r) => s + r.invoiceValue, 0))}</td>
                            </tr>
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : reportType === 'TRIAL_BALANCE' ? (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs">
                <table className="w-full text-left">
                  <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                    <tr>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('ledger_name')}</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('group')}</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">{t('debit')}</th>
                      <th className="px-4 py-2.5 text-right">{t('credit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {(() => {
                      let totalDebit = 0;
                      let totalCredit = 0;
                      const sortedLedgers = [...reportLedgers].sort((a, b) => 
                        (a.group || '').localeCompare(b.group || '') || (a.name || '').localeCompare(b.name || '')
                      );

                      const rows = sortedLedgers.map((l, index) => {
                        const balance = getLedgerBalanceAsOf(l.id!, dateRange.to);
                        if (Math.abs(balance) < 0.005) return null;
                        if (balance > 0) totalDebit += balance;
                        else totalCredit += Math.abs(balance);
                        return (
                          <tr key={l.id} className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'}`} onClick={() => { setSelectedIndex(index); setSelectedLedgerId(l.id!); setReportType('LEDGER'); }}>
                            <td className="px-4 py-2 font-bold text-[#0f2942]">{l.name}</td>
                            <td className="px-4 py-2 text-xs text-slate-500">{l.group}</td>
                            <td className="px-4 py-2 text-rose-700 text-right font-medium">
                              {balance > 0 ? formatCurrency(balance) : '-'}
                            </td>
                            <td className="px-4 py-2 text-emerald-700 text-right font-medium">
                              {balance < 0 ? formatCurrency(Math.abs(balance)) : '-'}
                            </td>
                          </tr>
                        );
                      });

                      const diff = Math.round((totalDebit - totalCredit) * 100) / 100;
                      const grandTotalBal = Math.max(totalDebit, totalCredit);

                      return (
                        <>
                          {rows}
                          {Math.abs(diff) > 0.01 && (
                            <tr className="bg-amber-50 text-amber-900 font-bold border-t border-b border-amber-200">
                              <td className="px-4 py-2 font-bold">{t('diff_opening_balances')}</td>
                              <td className="px-4 py-2 text-xs text-amber-700 italic">Opening Balance Difference</td>
                              <td className="px-4 py-2 text-rose-700 text-right">
                                {diff < 0 ? formatCurrency(Math.abs(diff)) : '-'}
                              </td>
                              <td className="px-4 py-2 text-emerald-700 text-right">
                                {diff > 0 ? formatCurrency(Math.abs(diff)) : '-'}
                              </td>
                            </tr>
                          )}
                          <tr className="bg-slate-100 font-bold text-[#0f2942] border-t-2 border-slate-300 border-b border-slate-200">
                            <td colSpan={2} className="px-4 py-2.5 text-[#0f2942]">{t('grand_total')}</td>
                            <td className="px-4 py-2.5 text-rose-700 text-right">{formatCurrency(grandTotalBal)}</td>
                            <td className="px-4 py-2.5 text-emerald-700 text-right">{formatCurrency(grandTotalBal)}</td>
                          </tr>
                        </>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
          ) : reportType === 'BUDGET_VARIANCE' ? (
            <div className="space-y-6">
              {!activeBudget ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-10 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-lg bg-[#0f2942]/10 text-[#0f2942] flex items-center justify-center">
                    <Target size={22} />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">No Budget Configured</h3>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Create a Group, Ledger, or Cost Centre budget to monitor variance and utilization across your financial period.
                  </p>
                  <Link
                    to="/budgets?tab=budgets&action=create"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#0f2942] text-white rounded-lg text-xs font-bold hover:bg-[#1a3a5c] transition-colors"
                  >
                    <span>Create First Budget</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              ) : (
                <>
                  {(() => {
                    const totalBudget = budgetVarianceRows.reduce((s, r) => s + r.budgetAmount, 0);
                    const totalActual = budgetVarianceRows.reduce((s, r) => s + r.actualAmount, 0);
                    const totalVariance = totalBudget - totalActual;
                    const alertCount = budgetVarianceRows.filter(r => r.statusLabel === 'Over Budget' || r.statusLabel === 'Shortfall').length;
                    return (
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 font-mono">
                        <div className="bg-white border border-slate-200 rounded-xl p-4">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Allocated Budget</span>
                          <div className="text-xl font-bold text-[#0f2942] mt-1 tabular-nums">{formatCurrency(totalBudget)}</div>
                          <span className="text-[10px] text-slate-500">{activeBudget.periodFrom} to {activeBudget.periodTo}</span>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-xl p-4">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Actual Recorded</span>
                          <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{formatCurrency(totalActual)}</div>
                          <span className="text-[10px] text-slate-500">{budgetVarianceRows.length} tracked targets</span>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-xl p-4">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Net Variance</span>
                          <div className={`text-xl font-bold mt-1 tabular-nums ${totalVariance >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {formatCurrency(totalVariance)}
                          </div>
                          <span className="text-[10px] text-slate-500">{totalVariance >= 0 ? 'Remaining Headroom' : 'Over Planned Limit'}</span>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-xl p-4">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Variance Alerts</span>
                          <div className={`text-xl font-bold mt-1 tabular-nums ${alertCount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {alertCount}
                          </div>
                          <span className="text-[10px] text-slate-500">{alertCount > 0 ? 'Over Budget / Shortfall' : 'All items within target'}</span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs">
                    <table className="w-full text-left">
                      <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                        <tr>
                          <th className="px-4 py-2.5 border-r border-slate-700">Scope</th>
                          <th className="px-4 py-2.5 border-r border-slate-700">Particulars</th>
                          <th className="px-4 py-2.5 border-r border-slate-700">Method</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Budget</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Actual</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Variance</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Util %</th>
                          <th className="px-4 py-2.5 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {budgetVarianceRows.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                              No group, ledger, or cost centre targets configured in this budget.
                            </td>
                          </tr>
                        ) : (
                          budgetVarianceRows.map((row, idx) => (
                            <tr key={`${row.scope}-${row.targetName}-${idx}`} className="hover:bg-blue-50/50 even:bg-slate-50/50">
                              <td className="px-4 py-2.5 text-[10px] font-bold uppercase text-slate-600">{row.scope}</td>
                              <td className="px-4 py-2.5 font-bold text-[#0f2942]">{row.targetName}</td>
                              <td className="px-4 py-2.5 text-slate-600">{row.allocationType}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{formatCurrency(row.budgetAmount)}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{formatCurrency(row.actualAmount)}</td>
                              <td className={`px-4 py-2.5 text-right tabular-nums font-bold ${row.varianceAmount >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                {formatCurrency(row.varianceAmount)}
                              </td>
                              <td className="px-4 py-2.5 text-right tabular-nums font-bold text-slate-700">
                                {row.utilizationPercent.toFixed(1)}%
                              </td>
                              <td className="px-4 py-2.5 text-center">
                                <span className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                  row.statusLabel === 'Over Budget' || row.statusLabel === 'Shortfall'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : row.statusLabel === 'Near Limit'
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}>
                                  {row.statusLabel}
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : reportType === 'SCENARIO_REPORT' ? (
            <div className="space-y-6">
              {!activeScenario || !scenarioProjection ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-10 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-lg bg-[#0f2942]/10 text-[#0f2942] flex items-center justify-center">
                    <GitBranch size={22} />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">No Scenario Configured</h3>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Create a what-if Scenario using Optional, Post-Dated, Memorandum, or Reversing Journal vouchers to simulate financial impact before posting.
                  </p>
                  <Link
                    to="/budgets?tab=scenarios&action=create"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#0f2942] text-white rounded-lg text-xs font-bold hover:bg-[#1a3a5c] transition-colors"
                  >
                    <span>Create First Scenario</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              ) : (
                <>
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-bold text-[#0f2942] text-sm">{activeScenario.name}</span>
                      <p className="text-slate-600 mt-0.5">
                        Include Actuals: <strong>{activeScenario.includeActuals !== false ? 'Yes' : 'No (Provisional Only)'}</strong>
                        {' · '}
                        Provisional Types: <strong>{(activeScenario.includeVoucherTypes || []).join(', ') || 'None'}</strong>
                        {(activeScenario.excludeVoucherTypes || []).length > 0 && (
                          <> · Excluded: <strong>{activeScenario.excludeVoucherTypes!.join(', ')}</strong></>
                        )}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">Provisional Entries Applied</span>
                      <span className="text-sm font-bold text-blue-700 tabular-nums">{scenarioProjection.provisionalIncludedCount} vouchers</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4 font-mono">
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Actual Net Profit</span>
                      <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{formatCurrency(scenarioProjection.actualNetProfit)}</div>
                      <span className="text-[10px] text-slate-500">Inc {formatCurrency(scenarioProjection.actualIncome)} · Exp {formatCurrency(scenarioProjection.actualExpenses)}</span>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Scenario Projected Profit</span>
                      <div className="text-xl font-bold text-[#0f2942] mt-1 tabular-nums">{formatCurrency(scenarioProjection.projectedNetProfit)}</div>
                      <span className="text-[10px] text-slate-500">Inc {formatCurrency(scenarioProjection.projectedIncome)} · Exp {formatCurrency(scenarioProjection.projectedExpenses)}</span>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">What-If Profit Delta</span>
                      <div className={`text-xl font-bold mt-1 tabular-nums ${scenarioProjection.profitImpact >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {scenarioProjection.profitImpact >= 0 ? '+' : ''}{formatCurrency(scenarioProjection.profitImpact)}
                      </div>
                      <span className="text-[10px] text-slate-500">Projected minus Actuals</span>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Projected Net Worth</span>
                      <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{formatCurrency(scenarioProjection.projectedAssets - scenarioProjection.projectedLiabilities)}</div>
                      <span className="text-[10px] text-slate-500">Assets {formatCurrency(scenarioProjection.projectedAssets)}</span>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs">
                    <table className="w-full text-left">
                      <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                        <tr>
                          <th className="px-4 py-2.5 border-r border-slate-700">Ledger Name</th>
                          <th className="px-4 py-2.5 border-r border-slate-700">Group</th>
                          <th className="px-4 py-2.5 border-r border-slate-700">Category</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Actual Balance</th>
                          <th className="px-4 py-2.5 border-r border-slate-700 text-right">Scenario Projected</th>
                          <th className="px-4 py-2.5 text-right">Delta Impact</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {scenarioProjection.rows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                              No ledger balances or provisional scenario impact up to {dateRange.to}.
                            </td>
                          </tr>
                        ) : (
                          scenarioProjection.rows.map((row) => (
                            <tr key={row.ledgerId} className={`hover:bg-blue-50/60 even:bg-slate-50/70 ${Math.abs(row.delta) > 0.005 ? 'bg-blue-50/40' : ''}`}>
                              <td className="px-4 py-2.5 font-bold text-[#0f2942]">{row.ledgerName}</td>
                              <td className="px-4 py-2.5 text-slate-600">{row.group}</td>
                              <td className="px-4 py-2.5 text-slate-500 uppercase text-[10px] font-bold">{row.category}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">{formatCurrency(row.actual)}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums font-bold text-[#0f2942]">{formatCurrency(row.projected)}</td>
                              <td className={`px-4 py-2.5 text-right tabular-nums font-bold ${
                                Math.abs(row.delta) < 0.005
                                  ? 'text-slate-400'
                                  : row.delta > 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }`}>
                                {Math.abs(row.delta) < 0.005 ? '-' : `${row.delta > 0 ? '+' : ''}${formatCurrency(row.delta)}`}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : reportType === 'RATIO_ANALYSIS' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 font-mono">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500">Working Capital</span>
                  <div className={`text-xl font-bold mt-1 tabular-nums ${ratioAnalysisData.workingCapital >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {formatCurrency(ratioAnalysisData.workingCapital)}
                  </div>
                  <span className="text-[11px] font-sans text-slate-500">Current Ratio: <strong>{ratioAnalysisData.currentRatio.toFixed(2)} : 1</strong></span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500">Liquid Cash &amp; Bank</span>
                  <div className="text-xl font-bold text-[#0f2942] mt-1 tabular-nums">{formatCurrency(ratioAnalysisData.cashAndBank)}</div>
                  <span className="text-[11px] font-sans text-slate-500">Quick Ratio: <strong>{ratioAnalysisData.quickRatio.toFixed(2)} : 1</strong></span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500">Profit Margins</span>
                  <div className={`text-xl font-bold mt-1 tabular-nums ${ratioAnalysisData.netProfitMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {ratioAnalysisData.netProfitMargin.toFixed(1)}% Net
                  </div>
                  <span className="text-[11px] font-sans text-slate-500">Gross Margin: <strong>{ratioAnalysisData.grossProfitMargin.toFixed(1)}%</strong></span>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500">Receivables vs Payables</span>
                  <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{formatCurrency(ratioAnalysisData.debtors)}</div>
                  <span className="text-[11px] font-sans text-slate-500">Payables: <strong className="font-mono">{formatCurrency(ratioAnalysisData.creditors)}</strong></span>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto text-xs">
                <table className="w-full text-left">
                  <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                    <tr>
                      <th className="px-4 py-2.5 border-r border-slate-700">Category</th>
                      <th className="px-4 py-2.5 border-r border-slate-700">Financial Ratio</th>
                      <th className="px-4 py-2.5 border-r border-slate-700">Formula</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 text-right">Computed Value</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 text-right">Ideal Benchmark</th>
                      <th className="px-4 py-2.5 text-center">Health Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ratioAnalysisData.rows.map((row) => (
                      <tr key={row.name} className="hover:bg-blue-50/40 even:bg-slate-50/50">
                        <td className="px-4 py-2.5 font-bold uppercase text-[10px] text-slate-500 tracking-wider">{row.category}</td>
                        <td className="px-4 py-2.5 font-bold text-[#0f2942]">{row.name}</td>
                        <td className="px-4 py-2.5 text-slate-500 font-mono text-[11px]">{row.formula}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">{row.valueDisplay}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums">{row.benchmark}</td>
                        <td className="px-4 py-2.5 text-center">
                          <span className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-bold ${
                            row.tone === 'emerald'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : row.tone === 'amber'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}>
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : reportType === 'CASH_BOOK' ? (
            <div className="space-y-4 font-sans text-xs">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Opening Cash Balance</p>
                  <p className="text-lg font-extrabold font-mono text-[#0f2942] mt-1">
                    {formatCurrency(Math.abs(cashBookData.openingBalance))} {cashBookData.openingBalance >= 0 ? 'Dr' : 'Cr'}
                  </p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
                  <p className="text-[10px] font-bold uppercase text-emerald-700">Total Receipts (Dr)</p>
                  <p className="text-lg font-extrabold font-mono text-emerald-800 mt-1">{formatCurrency(cashBookData.totalReceipts)}</p>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
                  <p className="text-[10px] font-bold uppercase text-rose-700">Total Payments (Cr)</p>
                  <p className="text-lg font-extrabold font-mono text-rose-800 mt-1">{formatCurrency(cashBookData.totalPayments)}</p>
                </div>
                <div className="bg-[#0f2942] border border-[#0f2942] rounded-xl p-3.5 text-white">
                  <p className="text-[10px] font-bold uppercase text-amber-300">Closing Cash Balance</p>
                  <p className="text-lg font-extrabold font-mono mt-1">
                    {formatCurrency(Math.abs(cashBookData.closingBalance))} {cashBookData.closingBalance >= 0 ? 'Dr' : 'Cr'}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Voucher</th>
                      <th className="px-4 py-2.5">Particulars</th>
                      <th className="px-4 py-2.5">Cash Account</th>
                      <th className="px-4 py-2.5 text-right">Receipts (Dr)</th>
                      <th className="px-4 py-2.5 text-right">Payments (Cr)</th>
                      <th className="px-4 py-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 font-mono">
                    <tr className="bg-slate-50 font-bold text-[#0f2942]">
                      <td className="px-4 py-2.5">{dateRange.from}</td>
                      <td className="px-4 py-2.5 font-sans">Opening</td>
                      <td className="px-4 py-2.5 font-sans">Opening Balance Brought Forward</td>
                      <td className="px-4 py-2.5 font-sans text-slate-500">
                        {selectedCashLedgerId === 'ALL' ? 'All Cash' : (cashLedgers.find(l => l.id === selectedCashLedgerId)?.name || 'Cash')}
                      </td>
                      <td className="px-4 py-2.5 text-right">-</td>
                      <td className="px-4 py-2.5 text-right">-</td>
                      <td className="px-4 py-2.5 text-right">
                        {formatCurrency(Math.abs(cashBookData.openingBalance))} {cashBookData.openingBalance >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                    {cashBookData.entries.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400 font-sans">
                          No cash transactions recorded in the selected date range.
                        </td>
                      </tr>
                    ) : (
                      cashBookData.entries.map((entry, idx) => (
                        <tr
                          key={entry.voucher.id || idx}
                          onClick={() => setSelectedSummaryVoucher(entry.voucher)}
                          className="even:bg-slate-50/60 hover:bg-blue-50/70 transition-colors cursor-pointer"
                        >
                          <td className="px-4 py-2 text-slate-700">{entry.voucher.date}</td>
                          <td className="px-4 py-2 font-sans font-bold text-[#0f2942]">
                            {entry.voucher.type} #{entry.voucher.voucherNumber}
                          </td>
                          <td className="px-4 py-2 font-sans text-slate-800">{entry.particulars}</td>
                          <td className="px-4 py-2 font-sans text-slate-600">{entry.accountName}</td>
                          <td className="px-4 py-2 text-right font-semibold text-emerald-700">
                            {entry.debit > 0 ? formatCurrency(entry.debit) : '-'}
                          </td>
                          <td className="px-4 py-2 text-right font-semibold text-rose-700">
                            {entry.credit > 0 ? formatCurrency(entry.credit) : '-'}
                          </td>
                          <td className="px-4 py-2 text-right font-bold text-[#0f2942]">
                            {formatCurrency(Math.abs(entry.balance))} {entry.balance >= 0 ? 'Dr' : 'Cr'}
                          </td>
                        </tr>
                      ))
                    )}
                    <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                      <td colSpan={4} className="px-4 py-2.5 font-sans uppercase">Period Totals & Closing Balance</td>
                      <td className="px-4 py-2.5 text-right text-emerald-800">{formatCurrency(cashBookData.totalReceipts)}</td>
                      <td className="px-4 py-2.5 text-right text-rose-800">{formatCurrency(cashBookData.totalPayments)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {formatCurrency(Math.abs(cashBookData.closingBalance))} {cashBookData.closingBalance >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : reportType === 'BANK_BOOK' ? (
            <div className="space-y-4 font-sans text-xs">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Opening Bank Balance</p>
                  <p className="text-lg font-extrabold font-mono text-[#0f2942] mt-1">
                    {formatCurrency(Math.abs(bankBookData.openingBalance))} {bankBookData.openingBalance >= 0 ? 'Dr' : 'Cr'}
                  </p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
                  <p className="text-[10px] font-bold uppercase text-emerald-700">Deposits (Dr)</p>
                  <p className="text-lg font-extrabold font-mono text-emerald-800 mt-1">{formatCurrency(bankBookData.totalReceipts)}</p>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
                  <p className="text-[10px] font-bold uppercase text-rose-700">Withdrawals (Cr)</p>
                  <p className="text-lg font-extrabold font-mono text-rose-800 mt-1">{formatCurrency(bankBookData.totalPayments)}</p>
                </div>
                <div className="bg-[#0f2942] border border-[#0f2942] rounded-xl p-3.5 text-white">
                  <p className="text-[10px] font-bold uppercase text-amber-300">Closing Bank Balance</p>
                  <p className="text-lg font-extrabold font-mono mt-1">
                    {formatCurrency(Math.abs(bankBookData.closingBalance))} {bankBookData.closingBalance >= 0 ? 'Dr' : 'Cr'}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Voucher</th>
                      <th className="px-4 py-2.5">Particulars</th>
                      <th className="px-4 py-2.5">Bank Account</th>
                      <th className="px-4 py-2.5 text-right">Deposits (Dr)</th>
                      <th className="px-4 py-2.5 text-right">Withdrawals (Cr)</th>
                      <th className="px-4 py-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 font-mono">
                    <tr className="bg-slate-50 font-bold text-[#0f2942]">
                      <td className="px-4 py-2.5">{dateRange.from}</td>
                      <td className="px-4 py-2.5 font-sans">Opening</td>
                      <td className="px-4 py-2.5 font-sans">Opening Balance Brought Forward</td>
                      <td className="px-4 py-2.5 font-sans text-slate-500">
                        {!selectedBankLedgerId || selectedBankLedgerId === 'ALL'
                          ? 'All Bank Accounts'
                          : (bankLedgers.find(l => l.id === selectedBankLedgerId)?.name || 'Bank')}
                      </td>
                      <td className="px-4 py-2.5 text-right">-</td>
                      <td className="px-4 py-2.5 text-right">-</td>
                      <td className="px-4 py-2.5 text-right">
                        {formatCurrency(Math.abs(bankBookData.openingBalance))} {bankBookData.openingBalance >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                    {bankBookData.entries.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400 font-sans">
                          No bank transactions recorded in the selected date range.
                        </td>
                      </tr>
                    ) : (
                      bankBookData.entries.map((entry, idx) => (
                        <tr
                          key={entry.voucher.id || idx}
                          onClick={() => setSelectedSummaryVoucher(entry.voucher)}
                          className="even:bg-slate-50/60 hover:bg-blue-50/70 transition-colors cursor-pointer"
                        >
                          <td className="px-4 py-2 text-slate-700">{entry.voucher.date}</td>
                          <td className="px-4 py-2 font-sans font-bold text-[#0f2942]">
                            {entry.voucher.type} #{entry.voucher.voucherNumber}
                          </td>
                          <td className="px-4 py-2 font-sans text-slate-800">{entry.particulars}</td>
                          <td className="px-4 py-2 font-sans text-slate-600">{entry.accountName}</td>
                          <td className="px-4 py-2 text-right font-semibold text-emerald-700">
                            {entry.debit > 0 ? formatCurrency(entry.debit) : '-'}
                          </td>
                          <td className="px-4 py-2 text-right font-semibold text-rose-700">
                            {entry.credit > 0 ? formatCurrency(entry.credit) : '-'}
                          </td>
                          <td className="px-4 py-2 text-right font-bold text-[#0f2942]">
                            {formatCurrency(Math.abs(entry.balance))} {entry.balance >= 0 ? 'Dr' : 'Cr'}
                          </td>
                        </tr>
                      ))
                    )}
                    <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                      <td colSpan={4} className="px-4 py-2.5 font-sans uppercase">Period Totals & Closing Balance</td>
                      <td className="px-4 py-2.5 text-right text-emerald-800">{formatCurrency(bankBookData.totalReceipts)}</td>
                      <td className="px-4 py-2.5 text-right text-rose-800">{formatCurrency(bankBookData.totalPayments)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {formatCurrency(Math.abs(bankBookData.closingBalance))} {bankBookData.closingBalance >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : (reportType === 'SALES_REGISTER' || reportType === 'PURCHASE_REGISTER') ? (
            (() => {
              const isSalesReg = reportType === 'SALES_REGISTER';
              const regData = isSalesReg ? salesRegisterData : purchaseRegisterData;
              const totalTax = regData.netCgst + regData.netSgstUtgst + regData.netIgst;
              return (
                <div className="space-y-4 font-sans text-xs">
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        {isSalesReg ? 'Gross Sales' : 'Gross Purchases'}
                      </p>
                      <p className="text-base font-extrabold font-mono text-[#0f2942] mt-1">{formatCurrency(regData.grossInvoiceTotal)}</p>
                    </div>
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-amber-800">
                        {isSalesReg ? 'Sales Return / CN' : 'Purchase Return / DN'}
                      </p>
                      <p className="text-base font-extrabold font-mono text-amber-900 mt-1">{formatCurrency(regData.returnsTotal)}</p>
                    </div>
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-blue-700">Net Taxable Value</p>
                      <p className="text-base font-extrabold font-mono text-blue-950 mt-1">{formatCurrency(regData.netTaxable)}</p>
                    </div>
                    <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-indigo-700">Net GST / Tax</p>
                      <p className="text-base font-extrabold font-mono text-indigo-950 mt-1">{formatCurrency(totalTax)}</p>
                    </div>
                    <div className="bg-[#0f2942] border border-[#0f2942] rounded-xl p-3.5 text-white">
                      <p className="text-[10px] font-bold uppercase text-amber-300">
                        {isSalesReg ? 'Net Sales Turnover' : 'Net Purchase Value'}
                      </p>
                      <p className="text-base font-extrabold font-mono mt-1">{formatCurrency(regData.netTotal)}</p>
                    </div>
                  </div>

                  {registerViewMode === 'MONTHLY' ? (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                          <tr>
                            <th className="px-4 py-2.5">Month</th>
                            <th className="px-4 py-2.5 text-right">Vouchers</th>
                            <th className="px-4 py-2.5 text-right">Gross Taxable</th>
                            <th className="px-4 py-2.5 text-right">Returns / Notes</th>
                            <th className="px-4 py-2.5 text-right">Net Taxable</th>
                            <th className="px-4 py-2.5 text-right">CGST</th>
                            <th className="px-4 py-2.5 text-right">SGST/UTGST</th>
                            <th className="px-4 py-2.5 text-right">IGST</th>
                            <th className="px-4 py-2.5 text-right">Net Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80 font-mono">
                          {regData.monthlyRows.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="px-4 py-8 text-center text-slate-400 font-sans">
                                No transactions found in this period.
                              </td>
                            </tr>
                          ) : (
                            regData.monthlyRows.map(m => (
                              <tr
                                key={m.monthKey}
                                onClick={() => setRegisterViewMode('VOUCHERS')}
                                className="even:bg-slate-50/60 hover:bg-blue-50/70 transition-colors cursor-pointer"
                                title="Click to switch to Voucher Register"
                              >
                                <td className="px-4 py-2.5 font-sans font-bold text-[#0f2942]">{m.monthLabel}</td>
                                <td className="px-4 py-2.5 text-right text-slate-600">{m.count}</td>
                                <td className="px-4 py-2.5 text-right">{formatCurrency(m.grossTaxable)}</td>
                                <td className="px-4 py-2.5 text-right text-amber-700">{m.returnTaxable > 0 ? `-${formatCurrency(m.returnTaxable)}` : '-'}</td>
                                <td className="px-4 py-2.5 text-right font-semibold">{formatCurrency(m.netTaxable)}</td>
                                <td className="px-4 py-2.5 text-right text-slate-600">{formatCurrency(m.cgst)}</td>
                                <td className="px-4 py-2.5 text-right text-slate-600">{formatCurrency(m.sgstUtgst)}</td>
                                <td className="px-4 py-2.5 text-right text-slate-600">{formatCurrency(m.igst)}</td>
                                <td className="px-4 py-2.5 text-right font-extrabold text-[#0f2942]">{formatCurrency(m.netTotal)}</td>
                              </tr>
                            ))
                          )}
                          <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                            <td className="px-4 py-2.5 font-sans uppercase">Grand Total</td>
                            <td className="px-4 py-2.5 text-right">{regData.rows.length}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.monthlyRows.reduce((s, m) => s + m.grossTaxable, 0))}</td>
                            <td className="px-4 py-2.5 text-right text-amber-800">{formatCurrency(regData.monthlyRows.reduce((s, m) => s + m.returnTaxable, 0))}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netTaxable)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netCgst)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netSgstUtgst)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netIgst)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netTotal)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                          <tr>
                            <th className="px-4 py-2.5">Date</th>
                            <th className="px-4 py-2.5">Voucher</th>
                            <th className="px-4 py-2.5">Party Name</th>
                            <th className="px-4 py-2.5">GSTIN</th>
                            <th className="px-4 py-2.5 text-right">Taxable</th>
                            <th className="px-4 py-2.5 text-right">CGST</th>
                            <th className="px-4 py-2.5 text-right">SGST/UTGST</th>
                            <th className="px-4 py-2.5 text-right">IGST</th>
                            <th className="px-4 py-2.5 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80 font-mono">
                          {regData.rows.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="px-4 py-8 text-center text-slate-400 font-sans">
                                No {isSalesReg ? 'sales or sales return' : 'purchase or purchase return'} vouchers found in this period.
                              </td>
                            </tr>
                          ) : (
                            regData.rows.map((r, idx) => (
                              <tr
                                key={r.voucher.id || idx}
                                onClick={() => setSelectedSummaryVoucher(r.voucher)}
                                className={`even:bg-slate-50/60 hover:bg-blue-50/70 transition-colors cursor-pointer ${r.isReturn ? 'bg-amber-50/40' : ''}`}
                              >
                                <td className="px-4 py-2 text-slate-700">{r.voucher.date}</td>
                                <td className="px-4 py-2 font-sans font-bold text-[#0f2942]">
                                  {r.voucher.type} #{r.voucher.voucherNumber}
                                </td>
                                <td className="px-4 py-2 font-sans text-slate-800">{r.partyName}</td>
                                <td className="px-4 py-2 text-[11px] text-slate-500">{r.gstin}</td>
                                <td className={`px-4 py-2 text-right font-semibold ${r.isReturn ? 'text-amber-800' : 'text-slate-900'}`}>
                                  {r.taxable < 0 ? `-${formatCurrency(Math.abs(r.taxable))}` : formatCurrency(r.taxable)}
                                </td>
                                <td className="px-4 py-2 text-right text-slate-600">{formatCurrency(Math.abs(r.cgst))}</td>
                                <td className="px-4 py-2 text-right text-slate-600">{formatCurrency(Math.abs(r.sgstUtgst))}</td>
                                <td className="px-4 py-2 text-right text-slate-600">{formatCurrency(Math.abs(r.igst))}</td>
                                <td className={`px-4 py-2 text-right font-extrabold ${r.isReturn ? 'text-amber-900' : 'text-[#0f2942]'}`}>
                                  {r.total < 0 ? `-${formatCurrency(Math.abs(r.total))}` : formatCurrency(r.total)}
                                </td>
                              </tr>
                            ))
                          )}
                          <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                            <td colSpan={4} className="px-4 py-2.5 font-sans uppercase">
                              Net Totals ({regData.rows.length} Vouchers)
                            </td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netTaxable)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netCgst)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netSgstUtgst)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netIgst)}</td>
                            <td className="px-4 py-2.5 text-right">{formatCurrency(regData.netTotal)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })()
          ) : reportType === 'STOCK_MOVEMENT' ? (
            <div className="space-y-4 font-sans text-xs">
              {stockMovementTab === 'MOVEMENT' ? (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Opening Stock Value</p>
                      <p className="text-lg font-extrabold font-mono text-[#0f2942] mt-1">{formatCurrency(stockMovementData.totalOpeningValue)}</p>
                    </div>
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-emerald-700">Period Inwards Value</p>
                      <p className="text-lg font-extrabold font-mono text-emerald-800 mt-1">{formatCurrency(stockMovementData.totalInwardsValue)}</p>
                    </div>
                    <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-rose-700">Period Outwards Value</p>
                      <p className="text-lg font-extrabold font-mono text-rose-800 mt-1">{formatCurrency(stockMovementData.totalOutwardsValue)}</p>
                    </div>
                    <div className="bg-[#0f2942] border border-[#0f2942] rounded-xl p-3.5 text-white">
                      <p className="text-[10px] font-bold uppercase text-amber-300">Closing Stock Value</p>
                      <p className="text-lg font-extrabold font-mono mt-1">{formatCurrency(stockMovementData.totalClosingValue)}</p>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                        <tr>
                          <th className="px-4 py-2.5">Stock Item</th>
                          <th className="px-4 py-2.5">Group</th>
                          <th className="px-4 py-2.5 text-right">Opening Qty</th>
                          <th className="px-4 py-2.5 text-right">Inwards Qty</th>
                          <th className="px-4 py-2.5 text-right">Inwards Value</th>
                          <th className="px-4 py-2.5 text-right">Outwards Qty</th>
                          <th className="px-4 py-2.5 text-right">Outwards Value</th>
                          <th className="px-4 py-2.5 text-right">Closing Qty</th>
                          <th className="px-4 py-2.5 text-right">Closing Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80 font-mono">
                        {stockMovementData.rows.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="px-4 py-8 text-center text-slate-400 font-sans">
                              No matching stock items found.
                            </td>
                          </tr>
                        ) : (
                          stockMovementData.rows.map(r => (
                            <tr
                              key={r.product.id}
                              onClick={() => setSelectedSummaryProduct(r.product)}
                              className="even:bg-slate-50/60 hover:bg-blue-50/70 transition-colors cursor-pointer"
                            >
                              <td className="px-4 py-2 font-sans font-bold text-[#0f2942]">{r.product.name}</td>
                              <td className="px-4 py-2 font-sans text-slate-600">{r.stockGroup}</td>
                              <td className="px-4 py-2 text-right">{r.openingQty} {r.product.unit}</td>
                              <td className="px-4 py-2 text-right text-emerald-700 font-semibold">{r.inwardsQty}</td>
                              <td className="px-4 py-2 text-right text-emerald-700">{formatCurrency(r.inwardsValue)}</td>
                              <td className="px-4 py-2 text-right text-rose-700 font-semibold">{r.outwardsQty}</td>
                              <td className="px-4 py-2 text-right text-rose-700">{formatCurrency(r.outwardsValue)}</td>
                              <td className="px-4 py-2 text-right font-bold text-[#0f2942]">{r.closingQty} {r.product.unit}</td>
                              <td className="px-4 py-2 text-right font-extrabold text-[#0f2942]">{formatCurrency(r.closingValue)}</td>
                            </tr>
                          ))
                        )}
                        <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                          <td colSpan={4} className="px-4 py-2.5 font-sans uppercase">Total Stock Movement Valuation</td>
                          <td className="px-4 py-2.5 text-right text-emerald-800">{formatCurrency(stockMovementData.totalInwardsValue)}</td>
                          <td className="px-4 py-2.5 text-right">-</td>
                          <td className="px-4 py-2.5 text-right text-rose-800">{formatCurrency(stockMovementData.totalOutwardsValue)}</td>
                          <td className="px-4 py-2.5 text-right">-</td>
                          <td className="px-4 py-2.5 text-right">{formatCurrency(stockMovementData.totalClosingValue)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-blue-700">Net Sales Revenue</p>
                      <p className="text-lg font-extrabold font-mono text-blue-950 mt-1">{formatCurrency(stockMovementData.totalSalesRevenue)}</p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                      <p className="text-[10px] font-bold uppercase text-slate-600">Cost of Goods Sold (COGS)</p>
                      <p className="text-lg font-extrabold font-mono text-slate-900 mt-1">{formatCurrency(stockMovementData.totalCogs)}</p>
                    </div>
                    <div className={`border rounded-xl p-3.5 ${stockMovementData.totalGrossProfit >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
                      <p className={`text-[10px] font-bold uppercase ${stockMovementData.totalGrossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>Gross Profit</p>
                      <p className={`text-lg font-extrabold font-mono mt-1 ${stockMovementData.totalGrossProfit >= 0 ? 'text-emerald-800' : 'text-rose-800'}`}>
                        {formatCurrency(stockMovementData.totalGrossProfit)}
                      </p>
                    </div>
                    <div className="bg-[#0f2942] border border-[#0f2942] rounded-xl p-3.5 text-white">
                      <p className="text-[10px] font-bold uppercase text-amber-300">Overall Gross Margin</p>
                      <p className="text-lg font-extrabold font-mono mt-1">
                        {stockMovementData.totalSalesRevenue > 0
                          ? `${((stockMovementData.totalGrossProfit / stockMovementData.totalSalesRevenue) * 100).toFixed(1)}%`
                          : '0.0%'}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                        <tr>
                          <th className="px-4 py-2.5">Stock Item</th>
                          <th className="px-4 py-2.5">Group</th>
                          <th className="px-4 py-2.5 text-right">Net Sold Qty</th>
                          <th className="px-4 py-2.5 text-right">Unit Cost</th>
                          <th className="px-4 py-2.5 text-right">Sales Value</th>
                          <th className="px-4 py-2.5 text-right">COGS</th>
                          <th className="px-4 py-2.5 text-right">Gross Profit</th>
                          <th className="px-4 py-2.5 text-right">Margin %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80 font-mono">
                        {stockMovementData.rows.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="px-4 py-8 text-center text-slate-400 font-sans">
                              No matching stock items found.
                            </td>
                          </tr>
                        ) : (
                          stockMovementData.rows.map(r => (
                            <tr
                              key={r.product.id}
                              onClick={() => setSelectedSummaryProduct(r.product)}
                              className="even:bg-slate-50/60 hover:bg-blue-50/70 transition-colors cursor-pointer"
                            >
                              <td className="px-4 py-2 font-sans font-bold text-[#0f2942]">{r.product.name}</td>
                              <td className="px-4 py-2 font-sans text-slate-600">{r.stockGroup}</td>
                              <td className="px-4 py-2 text-right font-semibold">{r.soldQty} {r.product.unit}</td>
                              <td className="px-4 py-2 text-right text-slate-600">{formatCurrency(r.unitCost)}</td>
                              <td className="px-4 py-2 text-right font-semibold text-blue-900">{formatCurrency(r.salesRevenue)}</td>
                              <td className="px-4 py-2 text-right text-slate-700">{formatCurrency(r.cogs)}</td>
                              <td className={`px-4 py-2 text-right font-extrabold ${r.grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                {formatCurrency(r.grossProfit)}
                              </td>
                              <td className={`px-4 py-2 text-right font-bold ${r.marginPercent >= 20 ? 'text-emerald-700' : r.marginPercent > 0 ? 'text-amber-700' : 'text-rose-700'}`}>
                                {r.marginPercent.toFixed(1)}%
                              </td>
                            </tr>
                          ))
                        )}
                        <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                          <td colSpan={4} className="px-4 py-2.5 font-sans uppercase">Total Item-wise Profitability</td>
                          <td className="px-4 py-2.5 text-right">{formatCurrency(stockMovementData.totalSalesRevenue)}</td>
                          <td className="px-4 py-2.5 text-right">{formatCurrency(stockMovementData.totalCogs)}</td>
                          <td className={`px-4 py-2.5 text-right ${stockMovementData.totalGrossProfit >= 0 ? 'text-emerald-800' : 'text-rose-800'}`}>
                            {formatCurrency(stockMovementData.totalGrossProfit)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {stockMovementData.totalSalesRevenue > 0
                              ? `${((stockMovementData.totalGrossProfit / stockMovementData.totalSalesRevenue) * 100).toFixed(1)}%`
                              : '0.0%'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : reportType === 'FUND_FLOW' ? (
            <div className="space-y-6 font-sans text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                  <div className="bg-emerald-700 text-white px-4 py-2.5 font-bold uppercase tracking-wider flex justify-between items-center">
                    <span>Sources of Funds</span>
                    <span className="font-mono">{formatCurrency(fundFlowData.totalSources)}</span>
                  </div>
                  <div className="divide-y divide-slate-200/80">
                    {fundFlowData.sources.length === 0 ? (
                      <div className="px-4 py-6 text-center text-slate-400">No long-term fund inflows recorded in this period.</div>
                    ) : (
                      fundFlowData.sources.map((s, idx) => (
                        <div key={idx} className="flex justify-between items-center px-4 py-2.5">
                          <span className="font-semibold text-slate-800">{s.label}</span>
                          <span className="font-mono font-bold text-emerald-700">{formatCurrency(s.amount)}</span>
                        </div>
                      ))
                    )}
                    <div className="flex justify-between items-center px-4 py-2.5 bg-slate-100 font-extrabold text-[#0f2942]">
                      <span>Total Sources</span>
                      <span className="font-mono">{formatCurrency(fundFlowData.totalSources)}</span>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                  <div className="bg-rose-700 text-white px-4 py-2.5 font-bold uppercase tracking-wider flex justify-between items-center">
                    <span>Applications of Funds</span>
                    <span className="font-mono">{formatCurrency(fundFlowData.totalApplications)}</span>
                  </div>
                  <div className="divide-y divide-slate-200/80">
                    {fundFlowData.applications.length === 0 ? (
                      <div className="px-4 py-6 text-center text-slate-400">No long-term fund applications recorded in this period.</div>
                    ) : (
                      fundFlowData.applications.map((a, idx) => (
                        <div key={idx} className="flex justify-between items-center px-4 py-2.5">
                          <span className="font-semibold text-slate-800">{a.label}</span>
                          <span className="font-mono font-bold text-rose-700">{formatCurrency(a.amount)}</span>
                        </div>
                      ))
                    )}
                    <div className="flex justify-between items-center px-4 py-2.5 bg-slate-100 font-extrabold text-[#0f2942]">
                      <span>Total Applications</span>
                      <span className="font-mono">{formatCurrency(fundFlowData.totalApplications)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex justify-between items-center">
                  <h4 className="font-extrabold text-[#0f2942] uppercase tracking-wider">Schedule of Changes in Working Capital</h4>
                  <span className={`font-mono font-bold ${fundFlowData.netChangeInWorkingCapital >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    Net WC Change: {fundFlowData.netChangeInWorkingCapital >= 0 ? '+' : '-'}{formatCurrency(Math.abs(fundFlowData.netChangeInWorkingCapital))}
                  </span>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase font-bold tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5">Working Capital Component</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5 text-right">Opening ({dateRange.from})</th>
                      <th className="px-4 py-2.5 text-right">Closing ({dateRange.to})</th>
                      <th className="px-4 py-2.5 text-right">Working Capital Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 font-mono">
                    {fundFlowData.wcItems.map((item, idx) => (
                      <tr key={idx} className="even:bg-slate-50/60 hover:bg-blue-50/60 transition-colors">
                        <td className="px-4 py-2.5 font-sans font-bold text-[#0f2942]">{item.label}</td>
                        <td className="px-4 py-2.5 font-sans text-slate-600">{item.kind === 'Asset' ? 'Current Asset' : 'Current Liability'}</td>
                        <td className="px-4 py-2.5 text-right">{formatCurrency(item.opening)}</td>
                        <td className="px-4 py-2.5 text-right">{formatCurrency(item.closing)}</td>
                        <td className={`px-4 py-2.5 text-right font-bold ${item.wcImpact > 0.005 ? 'text-emerald-700' : item.wcImpact < -0.005 ? 'text-rose-700' : 'text-slate-500'}`}>
                          {item.wcImpact > 0.005
                            ? `+${formatCurrency(item.wcImpact)} (Increase)`
                            : item.wcImpact < -0.005
                            ? `-${formatCurrency(Math.abs(item.wcImpact))} (Decrease)`
                            : formatCurrency(0)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-[#0f2942]">
                      <td colSpan={2} className="px-4 py-2.5 font-sans uppercase">Net Working Capital (Current Assets - Current Liabilities)</td>
                      <td className="px-4 py-2.5 text-right">{formatCurrency(fundFlowData.openingWorkingCapital)}</td>
                      <td className="px-4 py-2.5 text-right">{formatCurrency(fundFlowData.closingWorkingCapital)}</td>
                      <td className={`px-4 py-2.5 text-right ${fundFlowData.netChangeInWorkingCapital >= 0 ? 'text-emerald-800' : 'text-rose-800'}`}>
                        {fundFlowData.netChangeInWorkingCapital >= 0 ? '+' : '-'}{formatCurrency(Math.abs(fundFlowData.netChangeInWorkingCapital))}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : reportType === 'CASH_FLOW' ? (
            <div className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-4">
                  <h3 className="text-lg font-bold text-emerald-600 border-b pb-2 flex items-center gap-2">
                    <TrendingUp size={20} />
                    Cash Inflow (Receipts)
                  </h3>
                  <div className="space-y-2">
                    {(() => {
                      const inflows = vouchers.filter(v => 
                        v.date >= dateRange.from && v.date <= dateRange.to && 
                        !isNonPostingVoucher(v) &&
                        (v.type === 'Receipt' || v.type === 'Sales')
                      );
                      const totalInflow = inflows.reduce((sum, v) => sum + v.totalAmount, 0);
                      return (
                        <>
                          {inflows.map(v => (
                            <div key={v.id} className="flex justify-between text-sm py-2 border-b border-gray-50 cursor-pointer hover:bg-gray-100/50 px-2 rounded transition-colors" onClick={() => setSelectedSummaryVoucher(v)}>
                              <div>
                                <span className="text-gray-900 font-bold">{v.type} #{v.voucherNumber}</span>
                                <span className="block text-xs text-gray-500">{v.date} - {ledgers.find(l => l.id === v.ledgerId)?.name}</span>
                              </div>
                              <span className="font-bold text-emerald-600">{formatCurrency(v.totalAmount)}</span>
                            </div>
                          ))}
                          <div className="flex justify-between pt-4 font-bold text-gray-900">
                            <span>Total Inflow</span>
                            <span>{formatCurrency(totalInflow)}</span>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-lg font-bold text-rose-600 border-b pb-2 flex items-center gap-2">
                    <TrendingDown size={20} />
                    Cash Outflow (Payments)
                  </h3>
                  <div className="space-y-2">
                    {(() => {
                      const outflows = vouchers.filter(v => 
                        v.date >= dateRange.from && v.date <= dateRange.to && 
                        !isNonPostingVoucher(v) &&
                        (v.type === 'Payment' || v.type === 'Purchase')
                      );
                      const totalOutflow = outflows.reduce((sum, v) => sum + v.totalAmount, 0);
                      return (
                        <>
                          {outflows.map(v => (
                            <div key={v.id} className="flex justify-between text-sm py-2 border-b border-gray-50 cursor-pointer hover:bg-gray-100/50 px-2 rounded transition-colors" onClick={() => setSelectedSummaryVoucher(v)}>
                              <div>
                                <span className="text-gray-900 font-bold">{v.type} #{v.voucherNumber}</span>
                                <span className="block text-xs text-gray-500">{v.date} - {ledgers.find(l => l.id === v.ledgerId)?.name}</span>
                              </div>
                              <span className="font-bold text-rose-600">{formatCurrency(v.totalAmount)}</span>
                            </div>
                          ))}
                          <div className="flex justify-between pt-4 font-bold text-gray-900">
                            <span>Total Outflow</span>
                            <span>{formatCurrency(totalOutflow)}</span>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <div className="p-6 bg-blue-50 rounded-xl flex justify-between items-center">
                {(() => {
                  const inflows = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v) && (v.type === 'Receipt' || v.type === 'Sales')).reduce((sum, v) => sum + v.totalAmount, 0);
                  const outflows = vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v) && (v.type === 'Payment' || v.type === 'Purchase')).reduce((sum, v) => sum + v.totalAmount, 0);
                  const netFlow = inflows - outflows;
                  return (
                    <>
                      <div>
                        <p className="text-sm text-blue-600 font-medium uppercase tracking-wider">Net Cash Flow</p>
                        <h2 className="text-3xl font-bold text-blue-900">
                          {formatCurrency(netFlow)}
                        </h2>
                      </div>
                      <div className={`p-4 rounded-full ${netFlow >= 0 ? 'bg-emerald-100 text-emerald-600' : 'bg-rose-100 text-rose-600'}`}>
                        {netFlow >= 0 ? <TrendingUp size={32} /> : <TrendingDown size={32} />}
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          ) : reportType === 'AUDIT_TRAIL' ? (
            <AuditTrailPanel
              company={activeCompany}
              dateRange={dateRange}
            />
          ) : reportType === 'OUTSTANDING' ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center space-x-4">
                  <h3 className="text-lg font-bold text-[#0f2942]">
                    {outstandingType === 'RECEIVABLES' ? t('bills_receivable') : t('bills_payable')}
                  </h3>
                  <button
                    onClick={() => setShowOutstandingAging(!showOutstandingAging)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all border cursor-pointer ${
                      showOutstandingAging
                        ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {showOutstandingAging ? 'Standard View' : 'Show Aging Analysis'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRemindersModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-all cursor-pointer"
                  >
                    <Bell size={13} />
                    <span>Payment Reminders</span>
                    {(() => {
                      const rules = loadReminderRules(activeCompany?.id || 'default');
                      const odCount = computePartyAgeingAlerts({
                        ledgers,
                        vouchers,
                        mode: outstandingType,
                        asOfDate: dateRange.to,
                        defaultCreditDays: rules.defaultCreditDays,
                      }).filter((a) => a.overdueAmount > 0).length;
                      return odCount > 0 ? (
                        <span className="ml-0.5 px-1.5 py-0.5 bg-amber-400 text-slate-950 rounded-full text-[10px] font-black leading-none">
                          {odCount}
                        </span>
                      ) : null;
                    })()}
                  </button>
                </div>
                <div className="text-sm text-slate-500">
                  {t('total_outstanding')}: <span className="font-bold text-[#0f2942]">
                    {(() => {
                      const group = outstandingType === 'RECEIVABLES' ? 'Sundry Debtors' : 'Sundry Creditors';
                      const total = ledgers
                        .filter(l => l.group === group)
                        .reduce((sum, l) => sum + Math.abs(getLedgerBalanceAsOf(l.id!, dateRange.to)), 0);
                      return formatCurrency(total);
                    })()}
                  </span>
                </div>
              </div>

              {/* Advanced CFO Aging Distribution Chart */}
              {showOutstandingAging && (
                <div className="bg-slate-50 p-5 rounded-xl border border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-4">
                  {(() => {
                    const group = outstandingType === 'RECEIVABLES' ? 'Sundry Debtors' : 'Sundry Creditors';
                    let currentTotal = 0;
                    let intermediateTotal = 0;
                    let oldTotal = 0;
                    let oldestTotal = 0;

                    ledgers
                      .filter(l => l.group === group)
                      .forEach(l => {
                        const bal = getLedgerBalanceAsOf(l.id!, dateRange.to);
                        if (bal !== 0) {
                          const aging = getLedgerOutstandingAging(l.id!, bal, outstandingType);
                          currentTotal += aging.current;
                          intermediateTotal += aging.intermediate;
                          oldTotal += aging.old;
                          oldestTotal += aging.oldest;
                        }
                      });

                    const grand = currentTotal + intermediateTotal + oldTotal + oldestTotal || 1;

                    return (
                      <>
                        <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-xs">
                          <p className="text-xs font-semibold text-blue-600 uppercase tracking-wider">0 - 15 Days</p>
                          <h4 className="text-lg font-bold text-blue-900 mt-1">{formatCurrency(currentTotal)}</h4>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full mt-2">
                            <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${(currentTotal / grand) * 100}%` }}></div>
                          </div>
                        </div>
                        <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-xs">
                          <p className="text-xs font-semibold text-emerald-600 uppercase tracking-wider">16 - 30 Days</p>
                          <h4 className="text-lg font-bold text-emerald-900 mt-1">{formatCurrency(intermediateTotal)}</h4>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full mt-2">
                            <div className="bg-emerald-500 h-1.5 rounded-full" style={{ width: `${(intermediateTotal / grand) * 100}%` }}></div>
                          </div>
                        </div>
                        <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-xs">
                          <p className="text-xs font-semibold text-amber-600 uppercase tracking-wider">31 - 60 Days</p>
                          <h4 className="text-lg font-bold text-amber-900 mt-1">{formatCurrency(oldTotal)}</h4>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full mt-2">
                            <div className="bg-amber-500 h-1.5 rounded-full" style={{ width: `${(oldTotal / grand) * 100}%` }}></div>
                          </div>
                        </div>
                        <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-xs">
                          <p className="text-xs font-semibold text-rose-600 uppercase tracking-wider">61+ Days (Overdue)</p>
                          <h4 className="text-lg font-bold text-rose-900 mt-1">{formatCurrency(oldestTotal)}</h4>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full mt-2">
                            <div className="bg-rose-500 h-1.5 rounded-full" style={{ width: `${(oldestTotal / grand) * 100}%` }}></div>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs shadow-xs pb-8">
                <table className="w-full text-left">
                  <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                    {!showOutstandingAging ? (
                      <tr>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0">{t('ledger_name')}</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0">{t('group')}</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">{t('opening')}</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">{t('pending_amount')}</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-center">{t('status')}</th>
                        <th className="px-4 py-2.5 text-right">{t('actions')}</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0">{t('ledger_name')}</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">0 - 15 Days</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">16 - 30 Days</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">31 - 60 Days</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">61+ Days</th>
                        <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">Total Pending</th>
                        <th className="px-4 py-2.5 text-right">{t('actions')}</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {ledgers
                      .filter(l => l.group === (outstandingType === 'RECEIVABLES' ? 'Sundry Debtors' : 'Sundry Creditors'))
                      .map((l, index) => {
                        const balance = getLedgerBalanceAsOf(l.id!, dateRange.to);
                        if (balance === 0) return null;
                        const absBalance = Math.abs(balance);
                        
                        const handleWhatsAppStatement = (ledger: Ledger) => {
                          setWhatsAppTargetLedger(ledger);
                          setIsWhatsAppModalOpen(true);
                        };

                        if (!showOutstandingAging) {
                          return (
                            <tr key={l.id} className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'}`} onClick={() => { setSelectedIndex(index); setSelectedLedgerId(l.id!); setReportType('LEDGER'); }}>
                              <td className="px-4 py-2 font-bold text-[#0f2942]">{l.name}</td>
                              <td className="px-4 py-2 text-xs text-slate-500">{l.group}</td>
                              <td className="px-4 py-2 text-slate-600 text-right">{formatCurrency(l.openingBalance || 0)}</td>
                              <td className="px-4 py-2 font-bold text-slate-900 text-right">{formatCurrency(absBalance)}</td>
                              <td className="px-4 py-2 text-center">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${balance > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                                  {balance > 0 ? t('debit_short') : t('credit_short')}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-right">
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleWhatsAppStatement(l); }}
                                  className="p-1 px-2 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded transition-colors flex items-center gap-1 ml-auto inline-flex cursor-pointer"
                                  title="Send WhatsApp Statement & PDF"
                                >
                                  <MessageCircle size={12} />
                                  <span className="text-[10px] font-bold">WhatsApp Stmt</span>
                                </button>
                              </td>
                            </tr>
                          );
                        } else {
                          const aging = getLedgerOutstandingAging(l.id!, balance, outstandingType);
                          return (
                            <tr key={l.id} className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'}`} onClick={() => { setSelectedIndex(index); setSelectedLedgerId(l.id!); setReportType('LEDGER'); }}>
                              <td className="px-4 py-2 font-bold text-[#0f2942]">{l.name}</td>
                              <td className="px-4 py-2 text-blue-700 text-right font-medium">{aging.current > 0 ? formatCurrency(aging.current) : '-'}</td>
                              <td className="px-4 py-2 text-emerald-700 text-right font-medium">{aging.intermediate > 0 ? formatCurrency(aging.intermediate) : '-'}</td>
                              <td className="px-4 py-2 text-amber-700 text-right font-medium">{aging.old > 0 ? formatCurrency(aging.old) : '-'}</td>
                              <td className="px-4 py-2 text-rose-700 text-right font-bold">{aging.oldest > 0 ? formatCurrency(aging.oldest) : '-'}</td>
                              <td className="px-4 py-2 font-bold text-[#0f2942] text-right bg-blue-50/40">{formatCurrency(absBalance)}</td>
                              <td className="px-4 py-2 text-right">
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleWhatsAppStatement(l); }}
                                  className="p-1 px-2 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded transition-colors flex items-center gap-1 ml-auto inline-flex cursor-pointer"
                                  title="Send WhatsApp Statement & PDF"
                                >
                                  <MessageCircle size={12} />
                                  <span className="text-[10px] font-bold">WhatsApp Stmt</span>
                                </button>
                              </td>
                            </tr>
                          );
                        }
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : reportType === 'BRS' ? (
            <div className="space-y-6">
              {/* Bank Account Selection & Headers */}
              <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="space-y-1">
                  <h3 className="text-lg font-bold text-[#0f2942]">Bank Reconciliation Statement (BRS)</h3>
                  <p className="text-xs text-slate-500">Reconcile book balances against your bank statements for the reporting period.</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 no-print">
                  <label className="text-xs font-bold text-[#0f2942] uppercase">Select Bank Ledger:</label>
                  <select
                    value={selectedBankLedgerId}
                    onChange={(e) => setSelectedBankLedgerId(e.target.value)}
                    className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white font-bold text-slate-800 focus:border-[#0f2942] outline-none"
                  >
                    <option value="">-- Choose Bank Account --</option>
                    {ledgers
                      .filter(l => ['Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group))
                      .map(l => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setIsBankScannerOpen(true)}
                    className="px-3.5 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <Upload size={14} />
                    <span>Scan / Import Statement</span>
                  </button>
                </div>
              </div>

              {(() => {
                const activeBankId = selectedBankLedgerId || ledgers.find(l => ['Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group))?.id;
                if (!activeBankId) {
                  return (
                    <div className="bg-amber-50 border border-amber-100 text-amber-800 p-6 rounded-lg text-center font-medium">
                      Please create a Bank Account ledger (under 'Bank Accounts' group) in order to use the Bank Reconciliation Statement.
                    </div>
                  );
                }

                // Gather and parse all transactions that impact this bank account
                const getBankImpact = (v: Voucher) => {
                  if (['Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note'].includes(v.type)) return { isBank: false, amount: 0, type: 'DEPOSIT' as 'DEPOSIT' | 'WITHDRAWAL' };
                  let isBank = false;
                  let amount = 0;
                  let type: 'DEPOSIT' | 'WITHDRAWAL' = 'DEPOSIT';

                  if (v.mode === 'Double Entry') {
                    v.items?.forEach(item => {
                      if (item.ledgerId === activeBankId) {
                        isBank = true;
                        amount += item.amount;
                        type = (item.type === 'Dr' ? 'DEPOSIT' : 'WITHDRAWAL');
                      }
                    });
                  } else if (v.mode === 'Normal') {
                    if (v.ledgerId === activeBankId) {
                      isBank = true;
                      amount = v.totalAmount;
                      type = (v.type === 'Receipt' || v.type === 'Contra' ? 'DEPOSIT' : 'WITHDRAWAL');
                    }
                    v.items?.forEach(item => {
                      if (item.ledgerId === activeBankId) {
                        isBank = true;
                        amount = item.amount;
                        type = (v.type === 'Receipt' ? 'DEPOSIT' : 'WITHDRAWAL');
                      }
                    });
                    if (!v.items || v.items.length === 0) {
                      if (v.debitLedgerId === activeBankId) {
                        isBank = true;
                        amount = v.totalAmount;
                        type = 'DEPOSIT';
                      }
                      if (v.creditLedgerId === activeBankId) {
                        isBank = true;
                        amount = v.totalAmount;
                        type = 'WITHDRAWAL';
                      }
                    }
                  } else if (v.mode === 'Invoice') {
                    if (v.ledgerId === activeBankId) {
                      isBank = true;
                      amount = v.totalAmount;
                      type = (['Sales', 'Debit Note', 'Payment'].includes(v.type) ? 'DEPOSIT' : 'WITHDRAWAL');
                    }
                    if (v.salesPurchaseLedgerId === activeBankId) {
                      isBank = true;
                      amount = v.totalAmount;
                      type = (['Sales', 'Debit Note', 'Payment'].includes(v.type) ? 'WITHDRAWAL' : 'DEPOSIT');
                    }
                  }

                  return { isBank, amount, type };
                };

                const bankTrans = vouchers
                  .map(v => ({ voucher: v, impact: getBankImpact(v) }))
                  .filter(item => item.impact && item.impact.isBank && item.voucher.date <= dateRange.to) as { voucher: Voucher; impact: { isBank: boolean; amount: number; type: 'DEPOSIT' | 'WITHDRAWAL' } }[];

                const bookBalance = getLedgerBalanceAsOf(activeBankId, dateRange.to);

                // Compute uncleared totals based on stored clearing dates
                const unclearedDeposits = bankTrans
                  .filter(item => item.impact.type === 'DEPOSIT' && (!brsClearedDates[item.voucher.id] || brsClearedDates[item.voucher.id] > dateRange.to))
                  .reduce((sum, item) => sum + item.impact.amount, 0);

                const unclearedWithdrawals = bankTrans
                  .filter(item => item.impact.type === 'WITHDRAWAL' && (!brsClearedDates[item.voucher.id] || brsClearedDates[item.voucher.id] > dateRange.to))
                  .reduce((sum, item) => sum + item.impact.amount, 0);

                // Bank Statement Balance formula: Book Balance - Uncleared Deposits + Uncleared Withdrawals
                const bankStatementBalance = bookBalance - unclearedDeposits + unclearedWithdrawals;

                const filteredTrans = bankTrans.filter(item => {
                  const clearingDate = brsClearedDates[item.voucher.id];
                  const isCleared = clearingDate && clearingDate <= dateRange.to;
                  if (brsFilter === 'CLEARED') return isCleared;
                  if (brsFilter === 'UNCLEARED') return !isCleared;
                  return true;
                });

                return (
                  <div className="space-y-6">
                    {/* BRS Calculations Summary Dashboard */}
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                      <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm">
                        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">Balance as per Books</p>
                        <h4 className="text-xl font-bold text-gray-900">{formatCurrency(bookBalance)}</h4>
                        <span className="text-[10px] bg-slate-100 text-slate-800 font-semibold px-2 py-0.5 rounded uppercase mt-2 inline-block">
                          {bookBalance >= 0 ? 'Dr (Company Books)' : 'Cr (Overdraft)'}
                        </span>
                      </div>
                      <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm text-rose-700">
                        <p className="text-xs font-bold text-rose-400 uppercase tracking-wider mb-1">(-) Uncleared Deposits</p>
                        <h4 className="text-xl font-bold">{formatCurrency(unclearedDeposits)}</h4>
                        <p className="text-[10px] text-gray-400 mt-2">Deposits not yet cleared in bank</p>
                      </div>
                      <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm text-emerald-700">
                        <p className="text-xs font-bold text-emerald-400 uppercase tracking-wider mb-1">(+) Uncleared Withdrawals</p>
                        <h4 className="text-xl font-bold">{formatCurrency(unclearedWithdrawals)}</h4>
                        <p className="text-[10px] text-gray-400 mt-2">Checks issued but not cleared</p>
                      </div>
                      <div className="bg-indigo-50 p-5 rounded-xl border border-indigo-100 shadow-sm">
                        <p className="text-xs font-bold text-indigo-600 uppercase tracking-wider mb-1">Balance as per Bank</p>
                        <h4 className="text-xl font-bold text-indigo-950">{formatCurrency(bankStatementBalance)}</h4>
                        <span className="text-[10px] bg-indigo-100 text-indigo-800 font-semibold px-2 py-0.5 rounded uppercase mt-2 inline-block">
                          Reconciled Bank Balance
                        </span>
                      </div>
                    </div>

                    {/* Filter and Table Panel */}
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                      <div className="bg-slate-100 px-4 py-2.5 border-b border-slate-200 flex flex-wrap gap-4 items-center justify-between no-print">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            onClick={() => setBrsFilter('ALL')}
                            className={`px-3 py-1.5 text-xs font-bold font-mono uppercase transition-all rounded-lg cursor-pointer ${
                              brsFilter === 'ALL'
                                ? 'bg-[#0f2942] text-amber-300'
                                : 'text-slate-700 hover:bg-white hover:text-[#0f2942]'
                            }`}
                          >
                            All Transactions
                          </button>
                          <button
                            onClick={() => setBrsFilter('UNCLEARED')}
                            className={`px-3 py-1.5 text-xs font-bold font-mono uppercase transition-all rounded-lg cursor-pointer ${
                              brsFilter === 'UNCLEARED'
                                ? 'bg-[#0f2942] text-amber-300'
                                : 'text-slate-700 hover:bg-white hover:text-[#0f2942]'
                            }`}
                          >
                            Uncleared Only ({bankTrans.filter(i => !brsClearedDates[i.voucher.id] || brsClearedDates[i.voucher.id] > dateRange.to).length})
                          </button>
                          <button
                            onClick={() => setBrsFilter('CLEARED')}
                            className={`px-3 py-1.5 text-xs font-bold font-mono uppercase transition-all rounded-lg cursor-pointer ${
                              brsFilter === 'CLEARED'
                                ? 'bg-[#0f2942] text-amber-300'
                                : 'text-slate-700 hover:bg-white hover:text-[#0f2942]'
                            }`}
                          >
                            Cleared Only
                          </button>
                        </div>
                        <span className="text-xs text-[#0f2942] font-bold font-mono">Showing {filteredTrans.length} transactions</span>
                      </div>

                      <table className="w-full text-left font-mono text-xs">
                        <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                          <tr>
                            <th className="px-4 py-2.5 border-r border-slate-700 last:border-0">Voucher Date</th>
                            <th className="px-4 py-2.5 border-r border-slate-700 last:border-0">Type / No.</th>
                            <th className="px-4 py-2.5 border-r border-slate-700 last:border-0">Particulars (Opposite party)</th>
                            <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">Debit (Deposit)</th>
                            <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-right">Credit (Withdrawal)</th>
                            <th className="px-4 py-2.5 border-r border-slate-700 last:border-0 text-center">Bank Clearing Date</th>
                            <th className="px-4 py-2.5 text-right no-print">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {filteredTrans.length === 0 ? (
                            <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400 font-bold font-mono">No matching bank transactions found for reconciliation.</td></tr>
                          ) : (
                            filteredTrans.map(item => {
                              const v = item.voucher;
                              const imp = item.impact;
                              const oppositeLedgerId =
                                v.ledgerId === activeBankId
                                  ? v.items?.find(i => i.ledgerId && i.ledgerId !== activeBankId)?.ledgerId || v.debitLedgerId || v.creditLedgerId
                                  : v.ledgerId;
                              const oppositeParty = ledgers.find(l => l.id === oppositeLedgerId)?.name || 'Multiple Ledgers';
                              const clearingVal = brsClearedDates[v.id] || '';

                              return (
                                <tr key={v.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                                  <td className="px-4 py-2.5 font-bold text-slate-900">{v.date}</td>
                                  <td className="px-4 py-2.5 text-xs">
                                    <span className="font-bold text-[#0f2942]">{v.type}</span>
                                    <span className="text-slate-400 block">No. {v.voucherNumber}</span>
                                  </td>
                                  <td className="px-4 py-2.5 text-[#0f2942] font-bold">{oppositeParty}</td>
                                  <td className="px-4 py-2.5 text-right font-bold text-emerald-700">
                                    {imp.type === 'DEPOSIT' ? formatCurrency(imp.amount) : '-'}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-bold text-rose-700">
                                    {imp.type === 'WITHDRAWAL' ? formatCurrency(imp.amount) : '-'}
                                  </td>
                                  <td className="px-4 py-2.5 text-center">
                                    <input
                                      type="date"
                                      value={clearingVal}
                                      onChange={(e) => handleUpdateBrsClearedDate(v.id, e.target.value)}
                                      className="px-2 py-1 border border-slate-300 bg-white rounded-lg text-xs outline-none font-medium focus:border-[#0f2942]"
                                    />
                                  </td>
                                  <td className="px-4 py-2.5 text-right no-print">
                                    {!clearingVal ? (
                                      <button
                                        onClick={() => handleUpdateBrsClearedDate(v.id, v.date)}
                                        className="text-[10px] bg-blue-50 border border-blue-200 text-[#0f2942] hover:bg-[#0f2942] hover:text-amber-300 px-2.5 py-1 rounded-lg transition-colors font-bold uppercase cursor-pointer"
                                      >
                                        Clear Today
                                      </button>
                                    ) : (
                                      <button
                                        onClick={() => handleUpdateBrsClearedDate(v.id, '')}
                                        className="text-[10px] text-rose-600 hover:bg-rose-50 border border-rose-300 px-2.5 py-1 rounded-lg transition-colors font-bold uppercase cursor-pointer"
                                      >
                                        Unclear
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : reportType === 'STOCK' ? (
            /* ===== Tally Prime Style Stock Summary ===== */
            <div className="bg-white border border-slate-300 flex flex-col lg:flex-row overflow-hidden print:border-0 font-sans">
              {/* Left Main Sheet */}
              <div className="flex-1 min-w-0 flex flex-col">
                {/* Tally Prime Report Title Bar */}
                <div className="bg-[#0c2038] text-white px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 bg-[#0f766e] text-white text-[11px] font-bold tracking-wide rounded-[2px]">
                      Stock Summary
                    </span>
                    <span className="text-slate-400 text-xs hidden sm:inline">|</span>
                    <span className="text-xs font-semibold text-white truncate">
                      {activeCompany?.name || 'Smart Accounting'}
                    </span>
                    {selectedStockGroup !== 'ALL' && (
                      <>
                        <ChevronRight size={13} className="text-slate-400 shrink-0" />
                        <span className="text-xs font-bold text-amber-300 truncate">{selectedStockGroup}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-200 shrink-0">
                    <span className="px-1.5 py-0.5 bg-white/10 border border-white/15 rounded-[2px] font-sans text-[10px] font-bold uppercase tracking-wider text-sky-200">
                      {stockSummaryViewMode === 'BILL'
                        ? stockSummaryDetailed
                          ? 'Bill-wise · By Item'
                          : 'Bill-wise'
                        : stockSummaryViewMode === 'ITEM' || selectedStockGroup !== 'ALL' || stockSearchTerm.trim()
                        ? 'Item-wise'
                        : stockSummaryDetailed
                        ? 'Group · Detailed'
                        : 'Group-wise'}
                    </span>
                    <span>
                      {stockSummaryViewMode === 'BILL' && !stockBillUseDateFilter
                        ? 'All Dates'
                        : `${dateRange.from} to ${dateRange.to}`}
                    </span>
                  </div>
                </div>

                {/* Inline Bill-wise Filter Strip (only shown in F6 Bill-wise mode) */}
                {stockSummaryViewMode === 'BILL' && (
                  <div className="bg-[#f8fafc] border-b border-slate-300 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] no-print">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0c2038] mr-1">
                        Bills:
                      </span>
                      {(['ALL', 'IN', 'OUT'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => {
                            setStockBillTypeFilter(f);
                            setSelectedIndex(0);
                          }}
                          className={`px-2 py-0.5 border text-[10px] font-bold cursor-pointer ${
                            stockBillTypeFilter === f
                              ? 'bg-[#0c2038] text-white border-[#0c2038]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-[#fef9c3]'
                          }`}
                        >
                          {f === 'ALL' ? 'All Bills' : f === 'IN' ? 'Inwards / Purchase' : 'Outwards / Sales'}
                        </button>
                      ))}
                      <span className="text-slate-300 mx-1">|</span>
                      <button
                        type="button"
                        onClick={() => {
                          setStockBillUseDateFilter((prev) => !prev);
                          setSelectedIndex(0);
                        }}
                        className={`px-2 py-0.5 border text-[10px] font-bold cursor-pointer ${
                          stockBillUseDateFilter
                            ? 'bg-[#0f766e] text-white border-[#0f766e]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-[#fef9c3]'
                        }`}
                      >
                        {stockBillUseDateFilter ? `Period: ${dateRange.from} to ${dateRange.to}` : 'Showing: All Dates'}
                      </button>
                    </div>
                    <span className="text-[10px] font-mono text-slate-600">
                      {stockSummaryModel.billTotals.billCount} {stockSummaryModel.billTotals.billCount === 1 ? 'bill' : 'bills'} · Enter: Open Bill
                    </span>
                  </div>
                )}

                {/* Inline Sub-strip: Breadcrumb + Item Count (when drilled or searching) */}
                {(selectedStockGroup !== 'ALL' || stockSearchTerm.trim()) && (
                  <div className="bg-[#f8fafc] border-b border-slate-300 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] no-print">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStockGroup('ALL');
                          setStockSearchTerm('');
                          setSelectedIndex(0);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 bg-white hover:bg-[#fef9c3] border border-slate-300 text-[#0c2038] font-bold rounded-[2px] cursor-pointer"
                      >
                        <ArrowLeft size={12} />
                        <span>All Stock Groups</span>
                      </button>
                      <span className="text-slate-700 font-semibold">
                        {stockSearchTerm.trim()
                          ? `Search: "${stockSearchTerm.trim()}"`
                          : `Group: ${selectedStockGroup}`}
                      </span>
                      <span className="text-slate-500 font-mono tabular-nums">
                        ({stockSummaryModel.totals.totalItemsCount} {stockSummaryModel.totals.totalItemsCount === 1 ? 'item' : 'items'})
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-500 font-mono">Enter: Open Item · Esc: Go Back</span>
                  </div>
                )}

                {/* Inline F12 Configure Panel */}
                {stockShowConfig && (
                  <div className="bg-[#f8fafc] border-b border-slate-300 px-3.5 py-2.5 no-print">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0c2038]">
                        F12 : Stock Summary Configuration
                      </span>
                      <button
                        type="button"
                        onClick={() => setStockShowConfig(false)}
                        className="text-[10px] font-bold px-2 py-0.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Done (Esc)
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-800">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stockShowOpening}
                          onChange={(e) => setStockShowOpening(e.target.checked)}
                          className="accent-[#0f766e]"
                        />
                        <span className="font-semibold">Opening Balance (F8)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stockShowInOut}
                          onChange={(e) => setStockShowInOut(e.target.checked)}
                          className="accent-[#0f766e]"
                        />
                        <span className="font-semibold">Goods Inwards &amp; Outwards (F7)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stockShowRates}
                          onChange={(e) => setStockShowRates(e.target.checked)}
                          className="accent-[#0f766e]"
                        />
                        <span className="font-semibold">Show Rate Column</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stockShowZero}
                          onChange={(e) => setStockShowZero(e.target.checked)}
                          className="accent-[#0f766e]"
                        />
                        <span className="font-semibold">Show Zero / Nil Balance Items</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stockShowHsnSku}
                          onChange={(e) => setStockShowHsnSku(e.target.checked)}
                          className="accent-[#0f766e]"
                        />
                        <span className="font-semibold">Show HSN / SKU / Barcode</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Authentic Tally Prime 2-Tier Stock Summary / Bill-wise Table */}
                <div className="overflow-x-auto flex-1">
                  {stockSummaryViewMode === 'BILL' ? (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#f8fafc] border-b border-slate-300 text-[#0c2038] text-[10px] font-bold uppercase tracking-wider">
                          <th rowSpan={2} className="px-2.5 py-2 border-r border-slate-300 align-bottom whitespace-nowrap w-[88px]">Date</th>
                          <th rowSpan={2} className="px-3 py-2 border-r border-slate-300 align-bottom min-w-[200px]">Particulars (Party / Item)</th>
                          <th rowSpan={2} className="px-2.5 py-2 border-r border-slate-300 align-bottom whitespace-nowrap w-[100px]">Vch Type</th>
                          <th rowSpan={2} className="px-2.5 py-2 border-r border-slate-300 align-bottom whitespace-nowrap w-[92px]">Bill No.</th>
                          <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-slate-300 bg-emerald-50/70 text-emerald-900">Inwards</th>
                          <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-slate-300 bg-rose-50/70 text-rose-900">Outwards</th>
                          <th colSpan={2} className="px-2 py-1 text-center border-b border-slate-300 bg-[#eef2f6]">Closing Balance</th>
                        </tr>
                        <tr className="bg-[#f8fafc] border-b-2 border-[#0c2038] text-[#0c2038] text-[10px] font-bold uppercase tracking-wider">
                          <th className="px-2.5 py-1.5 text-right border-r border-slate-200 whitespace-nowrap">Qty</th>
                          <th className="px-2.5 py-1.5 text-right border-r border-slate-300 whitespace-nowrap">Value</th>
                          <th className="px-2.5 py-1.5 text-right border-r border-slate-200 whitespace-nowrap">Qty</th>
                          <th className="px-2.5 py-1.5 text-right border-r border-slate-300 whitespace-nowrap">Value</th>
                          <th className="px-2.5 py-1.5 text-right border-r border-slate-200 whitespace-nowrap">Qty</th>
                          <th className="px-2.5 py-1.5 text-right whitespace-nowrap">Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stockSummaryModel.billRows.length === 0 ? (
                          <tr>
                            <td colSpan={10} className="px-4 py-14 text-center text-slate-400 text-xs">
                              No stock bills found matching current filters.
                              {stockBillUseDateFilter && (
                                <button
                                  type="button"
                                  onClick={() => setStockBillUseDateFilter(false)}
                                  className="ml-2 underline text-[#0f766e] font-bold cursor-pointer"
                                >
                                  Show All Dates
                                </button>
                              )}
                            </td>
                          </tr>
                        ) : (
                          stockSummaryModel.billRows.map((row, rIdx) => {
                            const isActive = selectedIndex === rIdx;

                            if (row.kind === 'bill-item-header') {
                              return (
                                <tr
                                  key={row.key}
                                  data-stock-row-idx={rIdx}
                                  onClick={() => {
                                    setSelectedIndex(rIdx);
                                    setSelectedSummaryProduct(row.product);
                                  }}
                                  className={`cursor-pointer select-none border-t border-b border-slate-300 ${
                                    isActive
                                      ? 'bg-[#fef9c3] text-[#091b2e] shadow-[inset_3px_0_0_#0c2038]'
                                      : 'bg-[#eef2f6] hover:bg-[#e2e8f0]'
                                  }`}
                                >
                                  <td colSpan={4} className="px-3 py-1.5 border-r border-slate-300 font-extrabold text-[#0c2038]">
                                    <div className="flex items-center justify-between gap-2">
                                      <span>{row.product.name}</span>
                                      <span className="text-[10px] font-mono font-normal text-slate-600">
                                        {row.groupName} · {row.billCount} {row.billCount === 1 ? 'bill' : 'bills'} · Op: {row.openingQty} {row.product.unit}
                                      </span>
                                    </div>
                                  </td>
                                  <td colSpan={4} className="px-3 py-1.5 border-r border-slate-300 text-right text-[10px] font-mono text-slate-600">
                                    Opening Value: {formatCurrency(row.openingValue)}
                                  </td>
                                  <td className="px-2.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-bold text-[#0c2038] whitespace-nowrap">
                                    {row.closingQty} {row.product.unit}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono tabular-nums font-bold text-[#0c2038] whitespace-nowrap">
                                    {formatCurrency(row.closingValue)}
                                  </td>
                                </tr>
                              );
                            }

                            return (
                              <tr
                                key={row.key}
                                data-stock-row-idx={rIdx}
                                onClick={() => {
                                  setSelectedIndex(rIdx);
                                  setSelectedSummaryVoucher(row.voucher);
                                }}
                                className={`cursor-pointer select-none border-b border-slate-100 transition-colors ${
                                  isActive
                                    ? 'bg-[#fef9c3] text-[#091b2e] shadow-[inset_3px_0_0_#0f766e]'
                                    : 'bg-white hover:bg-[#f0fdfa]'
                                }`}
                                title="Click or press Enter to open Bill / Voucher Summary"
                              >
                                <td className="px-2.5 py-1.5 border-r border-slate-200 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                  {row.date}
                                </td>
                                <td className={`py-1.5 border-r border-slate-200 ${stockSummaryDetailed ? 'pl-6 pr-3' : 'px-3'}`}>
                                  <div className="font-semibold text-slate-900 truncate max-w-[260px]">{row.partyName}</div>
                                  {!stockSummaryDetailed && (
                                    <div className="text-[10px] text-slate-500 truncate max-w-[260px]">
                                      {row.product.name}
                                      {stockShowHsnSku && row.product.hsnCode ? ` · HSN: ${row.product.hsnCode}` : ''}
                                      {row.godownName && row.godownName !== 'Main Location' ? ` · ${row.godownName}` : ''}
                                    </div>
                                  )}
                                </td>
                                <td className="px-2.5 py-1.5 border-r border-slate-200 whitespace-nowrap">
                                  <span
                                    className={`text-[10px] font-bold uppercase ${
                                      row.flowType === 'IN'
                                        ? 'text-emerald-700'
                                        : row.flowType === 'OUT'
                                        ? 'text-rose-700'
                                        : 'text-[#0c2038]'
                                    }`}
                                  >
                                    {row.voucherType}
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 border-r border-slate-200 font-mono font-bold text-[#0c2038] whitespace-nowrap">
                                  {row.voucherNumber}
                                </td>
                                <td className="px-2.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                  {row.inQty > 0 ? `${row.inQty} ${row.unit}` : ''}
                                </td>
                                <td className="px-2.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                                  {row.inValue > 0 ? formatCurrency(row.inValue) : ''}
                                </td>
                                <td className="px-2.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                                  {row.outQty > 0 ? `${row.outQty} ${row.unit}` : ''}
                                </td>
                                <td className="px-2.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-rose-800 whitespace-nowrap">
                                  {row.outValue > 0 ? formatCurrency(row.outValue) : ''}
                                </td>
                                <td
                                  className={`px-2.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                    row.closingQty < 0 ? 'text-rose-700' : 'text-slate-900'
                                  }`}
                                >
                                  {row.closingQty} {row.unit}
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                  {formatCurrency(row.closingValue)}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                      <tfoot>
                        <tr className="bg-[#f8fafc] border-t-2 border-b-2 border-[#0c2038] text-[#0c2038] font-extrabold text-xs">
                          <td colSpan={4} className="px-3 py-2 border-r border-slate-300">
                            Grand Total ({stockSummaryModel.billTotals.billCount} {stockSummaryModel.billTotals.billCount === 1 ? 'bill' : 'bills'})
                          </td>
                          <td className="px-2.5 py-2 border-r border-slate-200 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                            {stockSummaryModel.billTotals.singleUnitLabel
                              ? `${stockSummaryModel.billTotals.totalInQty} ${stockSummaryModel.billTotals.singleUnitLabel}`
                              : stockSummaryModel.billTotals.totalInQty}
                          </td>
                          <td className="px-2.5 py-2 border-r border-slate-300 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                            {formatCurrency(stockSummaryModel.billTotals.totalInVal)}
                          </td>
                          <td className="px-2.5 py-2 border-r border-slate-200 text-right font-mono tabular-nums text-rose-800 whitespace-nowrap">
                            {stockSummaryModel.billTotals.singleUnitLabel
                              ? `${stockSummaryModel.billTotals.totalOutQty} ${stockSummaryModel.billTotals.singleUnitLabel}`
                              : stockSummaryModel.billTotals.totalOutQty}
                          </td>
                          <td className="px-2.5 py-2 border-r border-slate-300 text-right font-mono tabular-nums text-rose-800 whitespace-nowrap">
                            {formatCurrency(stockSummaryModel.billTotals.totalOutVal)}
                          </td>
                          <td className="px-2.5 py-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                            {stockSummaryModel.totals.singleUnitLabel
                              ? `${stockSummaryModel.totals.totalClosingQty} ${stockSummaryModel.totals.singleUnitLabel}`
                              : ''}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatCurrency(stockSummaryModel.totals.totalClosingValue)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      {/* Tier 1: Grouped Headers */}
                      <tr className="bg-[#f8fafc] border-b border-slate-300 text-[#0c2038] text-[11px] font-bold">
                        <th
                          rowSpan={2}
                          className="px-3 py-2 border-r border-slate-300 align-bottom min-w-[230px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="uppercase tracking-wider">Particulars</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {stockSummaryModel.totals.totalItemsCount} {stockSummaryModel.totals.totalItemsCount === 1 ? 'item' : 'items'}
                            </span>
                          </div>
                        </th>
                        {stockShowOpening && (
                          <th
                            colSpan={2}
                            className="px-2 py-1 text-center border-r border-b border-slate-300 uppercase tracking-wider text-[10px] bg-slate-100"
                          >
                            Opening Balance
                          </th>
                        )}
                        {stockShowInOut && (
                          <>
                            <th
                              rowSpan={2}
                              className="px-3 py-1.5 text-right border-r border-slate-300 align-bottom uppercase tracking-wider text-[10px] text-emerald-800 whitespace-nowrap"
                            >
                              Inwards<br /><span className="font-normal text-slate-500 normal-case">Qty</span>
                            </th>
                            <th
                              rowSpan={2}
                              className="px-3 py-1.5 text-right border-r border-slate-300 align-bottom uppercase tracking-wider text-[10px] text-rose-800 whitespace-nowrap"
                            >
                              Outwards<br /><span className="font-normal text-slate-500 normal-case">Qty</span>
                            </th>
                          </>
                        )}
                        <th
                          colSpan={stockShowRates ? 3 : 2}
                          className="px-2 py-1 text-center border-b border-slate-300 uppercase tracking-wider text-[10px] bg-[#eef2f6]"
                        >
                          Closing Balance
                        </th>
                      </tr>
                      {/* Tier 2: Quantity / Rate / Value */}
                      <tr className="bg-[#f8fafc] border-b-2 border-[#0c2038] text-[#0c2038] text-[10px] font-bold uppercase tracking-wider">
                        {stockShowOpening && (
                          <>
                            <th className="px-3 py-1.5 text-right border-r border-slate-200 whitespace-nowrap w-[105px]">Quantity</th>
                            <th className="px-3 py-1.5 text-right border-r border-slate-300 whitespace-nowrap w-[120px]">Value</th>
                          </>
                        )}
                        <th className="px-3 py-1.5 text-right border-r border-slate-200 whitespace-nowrap w-[110px]">Quantity</th>
                        {stockShowRates && (
                          <th className="px-3 py-1.5 text-right border-r border-slate-200 whitespace-nowrap w-[100px]">Rate</th>
                        )}
                        <th className="px-3 py-1.5 text-right whitespace-nowrap w-[135px]">Value</th>
                      </tr>
                    </thead>

                    <tbody>
                      {stockSummaryModel.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={
                              1 +
                              (stockShowOpening ? 2 : 0) +
                              (stockShowInOut ? 2 : 0) +
                              (stockShowRates ? 3 : 2)
                            }
                            className="px-4 py-14 text-center text-slate-400 text-xs"
                          >
                            {stockSearchTerm.trim()
                              ? `No stock items matched "${stockSearchTerm.trim()}" (try Name, SKU, Barcode, or HSN).`
                              : selectedStockGroup !== 'ALL'
                              ? `No stock items found in Stock Group "${selectedStockGroup}".`
                              : t('no_products_found')}
                          </td>
                        </tr>
                      ) : (
                        stockSummaryModel.rows.map((row, rIdx) => {
                          const isActive = selectedIndex === rIdx;

                          if (row.kind === 'group') {
                            return (
                              <tr
                                key={row.key}
                                data-stock-row-idx={rIdx}
                                onClick={() => {
                                  setSelectedIndex(rIdx);
                                  setSelectedStockGroup(row.groupName);
                                  setSelectedIndex(0);
                                }}
                                className={`cursor-pointer select-none border-b border-slate-200/80 transition-colors ${
                                  isActive
                                    ? 'bg-[#fef9c3] text-[#091b2e] shadow-[inset_3px_0_0_#0c2038]'
                                    : 'bg-white hover:bg-[#f0fdfa]'
                                }`}
                                title={`Click or press Enter to open ${row.groupName}`}
                              >
                                <td className="px-3 py-1.5 border-r border-slate-200 font-bold text-[#0c2038]">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate">{row.groupName}</span>
                                    <span className="text-[10px] font-mono font-normal text-slate-500 shrink-0">
                                      ({row.itemCount})
                                    </span>
                                  </div>
                                </td>
                                {stockShowOpening && (
                                  <>
                                    <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
                                      {row.unitLabel ? `${row.openingQty} ${row.unitLabel}` : row.openingQty || ''}
                                    </td>
                                    <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
                                      {formatCurrency(row.openingValue)}
                                    </td>
                                  </>
                                )}
                                {stockShowInOut && (
                                  <>
                                    <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                                      {row.inwardsQty ? `${row.inwardsQty}${row.unitLabel ? ` ${row.unitLabel}` : ''}` : '-'}
                                    </td>
                                    <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-rose-700 whitespace-nowrap">
                                      {row.outwardsQty ? `${row.outwardsQty}${row.unitLabel ? ` ${row.unitLabel}` : ''}` : '-'}
                                    </td>
                                  </>
                                )}
                                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums font-bold text-[#0c2038] whitespace-nowrap">
                                  {row.unitLabel ? `${row.closingQty} ${row.unitLabel}` : row.closingQty}
                                </td>
                                {stockShowRates && (
                                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                    {row.avgRate > 0 ? row.avgRate.toFixed(2) : ''}
                                  </td>
                                )}
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums font-bold text-[#0c2038] whitespace-nowrap">
                                  {formatCurrency(row.closingValue)}
                                </td>
                              </tr>
                            );
                          }

                          const p = row.product;
                          return (
                            <tr
                              key={row.key}
                              data-stock-row-idx={rIdx}
                              onClick={() => {
                                setSelectedIndex(rIdx);
                                setSelectedSummaryProduct(p);
                              }}
                              className={`cursor-pointer select-none border-b border-slate-100 transition-colors ${
                                isActive
                                  ? 'bg-[#fef9c3] text-[#091b2e] shadow-[inset_3px_0_0_#0f766e]'
                                  : row.isNested
                                  ? 'bg-[#fafcff] hover:bg-[#f0fdfa]'
                                  : 'bg-white hover:bg-[#f0fdfa]'
                              }`}
                              title="Click or press Enter for Item Monthly / Voucher Summary"
                            >
                              <td
                                className={`py-1.5 border-r border-slate-200 ${
                                  row.isNested ? 'pl-8 pr-3 italic text-slate-700' : 'px-3 font-semibold text-slate-900'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <span className="truncate block">{p.name}</span>
                                    {stockShowHsnSku && (
                                      <span className="text-[10px] not-italic font-mono text-slate-500 block">
                                        {p.hsnCode ? `HSN: ${p.hsnCode}` : 'HSN: -'}
                                        {p.sku?.trim() ? ` · SKU: ${p.sku}` : ''}
                                        {` · ${p.barcode?.trim() ? p.barcode : `${getProductBarcode(p)} (Auto)`}`}
                                      </span>
                                    )}
                                  </div>
                                  {!row.isNested && stockSummaryViewMode === 'ITEM' && (
                                    <span className="text-[10px] font-mono text-slate-400 shrink-0">{row.groupName}</span>
                                  )}
                                </div>
                              </td>
                              {stockShowOpening && (
                                <>
                                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {row.openingQty} {row.unit}
                                  </td>
                                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {formatCurrency(row.openingValue)}
                                  </td>
                                </>
                              )}
                              {stockShowInOut && (
                                <>
                                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                    {row.inwardsQty ? `${row.inwardsQty} ${row.unit}` : '-'}
                                  </td>
                                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                                    {row.outwardsQty ? `${row.outwardsQty} ${row.unit}` : '-'}
                                  </td>
                                </>
                              )}
                              <td
                                className={`px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap ${
                                  row.closingQty < 0 ? 'text-rose-700 font-bold' : 'text-slate-900 font-semibold'
                                }`}
                              >
                                {row.closingQty} {row.unit}
                              </td>
                              {stockShowRates && (
                                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                  {row.rate.toFixed(2)}
                                </td>
                              )}
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatCurrency(row.closingValue)}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>

                    {/* Classic Double-Rule Tally Prime Grand Total */}
                    <tfoot>
                      <tr className="bg-[#f8fafc] border-t-2 border-b-2 border-[#0c2038] text-[#0c2038] font-extrabold text-xs">
                        <td className="px-3 py-2 border-r border-slate-300">Grand Total</td>
                        {stockShowOpening && (
                          <>
                            <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                              {stockSummaryModel.totals.singleUnitLabel
                                ? `${stockSummaryModel.totals.totalOpeningQty} ${stockSummaryModel.totals.singleUnitLabel}`
                                : ''}
                            </td>
                            <td className="px-3 py-2 border-r border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                              {formatCurrency(stockSummaryModel.totals.totalOpeningValue)}
                            </td>
                          </>
                        )}
                        {stockShowInOut && (
                          <>
                            <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                              {stockSummaryModel.totals.singleUnitLabel
                                ? `${stockSummaryModel.totals.totalInwardsQty} ${stockSummaryModel.totals.singleUnitLabel}`
                                : stockSummaryModel.totals.totalInwardsQty}
                            </td>
                            <td className="px-3 py-2 border-r border-slate-300 text-right font-mono tabular-nums text-rose-800 whitespace-nowrap">
                              {stockSummaryModel.totals.singleUnitLabel
                                ? `${stockSummaryModel.totals.totalOutwardsQty} ${stockSummaryModel.totals.singleUnitLabel}`
                                : stockSummaryModel.totals.totalOutwardsQty}
                            </td>
                          </>
                        )}
                        <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                          {stockSummaryModel.totals.singleUnitLabel
                            ? `${stockSummaryModel.totals.totalClosingQty} ${stockSummaryModel.totals.singleUnitLabel}`
                            : ''}
                        </td>
                        {stockShowRates && <td className="px-3 py-2 border-r border-slate-200" />}
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatCurrency(stockSummaryModel.totals.totalClosingValue)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                  )}
                </div>

                {/* Bottom Tally Prime Key Hint Strip */}
                <div className="bg-[#f8fafc] border-t border-slate-300 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-600 font-mono no-print">
                  <span>↑↓ Select · Enter Open · Alt+F1 {stockSummaryViewMode === 'BILL' ? 'By Item' : 'Detailed'} · F5 Item-wise · F6 Bill-wise · F7 In/Out · F8 Opening · F12 Configure · Esc Back</span>
                  <span className="font-semibold text-[#0c2038]">
                    Valuation: Cost / Purchase Price
                  </span>
                </div>
              </div>

              {/* Slim Right Tally Prime Function Key Button Bar */}
              <aside className="lg:w-[156px] shrink-0 bg-[#e9edf2] border-t lg:border-t-0 lg:border-l border-slate-300 p-2 flex lg:flex-col flex-wrap gap-1.5 no-print">
                <div className="hidden lg:block text-[9px] font-extrabold uppercase tracking-wider text-slate-500 px-1 pb-0.5">
                  Stock Keys
                </div>
                <button
                  type="button"
                  onClick={() => applyDatePreset('FULL_FY')}
                  className="flex items-center justify-between px-2 py-1.5 bg-white hover:bg-[#fef9c3] border border-slate-300 text-[11px] font-semibold text-[#0c2038] cursor-pointer text-left"
                  title="Full Financial Year"
                >
                  <span className="font-mono text-[10px] font-bold text-[#0f766e]">F2</span>
                  <span>Full FY</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockSummaryViewMode((prev) => (prev === 'GROUP' ? 'ITEM' : 'GROUP'));
                    setSelectedIndex(0);
                  }}
                  className={`flex items-center justify-between px-2 py-1.5 border text-[11px] font-semibold cursor-pointer text-left ${
                    stockSummaryViewMode === 'ITEM'
                      ? 'bg-[#0f766e] text-white border-[#0f766e]'
                      : 'bg-white hover:bg-[#fef9c3] text-[#0c2038] border-slate-300'
                  }`}
                >
                  <span className={`font-mono text-[10px] font-bold ${stockSummaryViewMode === 'ITEM' ? 'text-white' : 'text-[#0f766e]'}`}>F5</span>
                  <span>{stockSummaryViewMode === 'ITEM' ? 'Group-wise' : 'Item-wise'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockSummaryViewMode((prev) => (prev === 'BILL' ? 'GROUP' : 'BILL'));
                    setSelectedIndex(0);
                  }}
                  className={`flex items-center justify-between px-2 py-1.5 border text-[11px] font-semibold cursor-pointer text-left ${
                    stockSummaryViewMode === 'BILL'
                      ? 'bg-[#0f766e] text-white border-[#0f766e]'
                      : 'bg-white hover:bg-[#fef9c3] text-[#0c2038] border-slate-300'
                  }`}
                >
                  <span className={`font-mono text-[10px] font-bold ${stockSummaryViewMode === 'BILL' ? 'text-white' : 'text-[#0f766e]'}`}>F6</span>
                  <span>{stockSummaryViewMode === 'BILL' ? 'Group-wise' : 'Bill-wise'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockSummaryDetailed((prev) => !prev);
                    setSelectedIndex(0);
                  }}
                  className={`flex items-center justify-between px-2 py-1.5 border text-[11px] font-semibold cursor-pointer text-left ${
                    stockSummaryDetailed
                      ? 'bg-[#0c2038] text-white border-[#0c2038]'
                      : 'bg-white hover:bg-[#fef9c3] text-[#0c2038] border-slate-300'
                  }`}
                >
                  <span className={`font-mono text-[10px] font-bold ${stockSummaryDetailed ? 'text-amber-300' : 'text-[#0f766e]'}`}>^F1</span>
                  <span>{stockSummaryViewMode === 'BILL' ? (stockSummaryDetailed ? 'Flat Bills' : 'By Item') : (stockSummaryDetailed ? 'Condensed' : 'Detailed')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStockShowInOut((prev) => !prev)}
                  className={`flex items-center justify-between px-2 py-1.5 border text-[11px] font-semibold cursor-pointer text-left ${
                    stockShowInOut
                      ? 'bg-[#0c2038] text-white border-[#0c2038]'
                      : 'bg-white hover:bg-[#fef9c3] text-[#0c2038] border-slate-300'
                  }`}
                >
                  <span className={`font-mono text-[10px] font-bold ${stockShowInOut ? 'text-amber-300' : 'text-[#0f766e]'}`}>F7</span>
                  <span>In / Out</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStockShowOpening((prev) => !prev)}
                  className={`flex items-center justify-between px-2 py-1.5 border text-[11px] font-semibold cursor-pointer text-left ${
                    stockShowOpening
                      ? 'bg-[#0c2038] text-white border-[#0c2038]'
                      : 'bg-white hover:bg-[#fef9c3] text-[#0c2038] border-slate-300'
                  }`}
                >
                  <span className={`font-mono text-[10px] font-bold ${stockShowOpening ? 'text-amber-300' : 'text-[#0f766e]'}`}>F8</span>
                  <span>Opening</span>
                </button>

                <div className="hidden lg:block border-t border-slate-300 my-1" />
                <div className="hidden lg:block text-[9px] font-extrabold uppercase tracking-wider text-slate-500 px-1 pb-0.5">
                  Views
                </div>
                {activeCompany?.enableGodowns !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      setReportType('GODOWN_SUMMARY');
                      setSelectedIndex(0);
                    }}
                    className="flex items-center justify-between px-2 py-1.5 bg-white hover:bg-[#fef9c3] border border-slate-300 text-[11px] font-semibold text-[#0c2038] cursor-pointer text-left"
                  >
                    <span className="font-mono text-[10px] font-bold text-[#0f766e]">G</span>
                    <span>Godowns</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setReportType('STOCK_MOVEMENT');
                    setSelectedIndex(0);
                  }}
                  className="flex items-center justify-between px-2 py-1.5 bg-white hover:bg-[#fef9c3] border border-slate-300 text-[11px] font-semibold text-[#0c2038] cursor-pointer text-left"
                >
                  <span className="font-mono text-[10px] font-bold text-[#0f766e]">M</span>
                  <span>Movement</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="flex items-center justify-between px-2 py-1.5 bg-white hover:bg-[#fef9c3] border border-slate-300 text-[11px] font-semibold text-[#0c2038] cursor-pointer text-left"
                >
                  <span className="font-mono text-[10px] font-bold text-[#0f766e]">+</span>
                  <span>Items</span>
                </button>

                <div className="lg:mt-auto flex lg:flex-col gap-1.5 pt-1 lg:border-t lg:border-slate-300">
                  <button
                    type="button"
                    onClick={() => setStockShowConfig((prev) => !prev)}
                    className={`flex items-center justify-between px-2 py-1.5 border text-[11px] font-semibold cursor-pointer text-left ${
                      stockShowConfig
                        ? 'bg-[#0c2038] text-white border-[#0c2038]'
                        : 'bg-white hover:bg-[#fef9c3] text-[#0c2038] border-slate-300'
                    }`}
                  >
                    <span className={`font-mono text-[10px] font-bold ${stockShowConfig ? 'text-amber-300' : 'text-[#0f766e]'}`}>F12</span>
                    <span>Configure</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (stockShowConfig) {
                        setStockShowConfig(false);
                      } else if (selectedStockGroup !== 'ALL') {
                        setSelectedStockGroup('ALL');
                        setSelectedIndex(0);
                      } else {
                        navigate('/');
                      }
                    }}
                    className="flex items-center justify-between px-2 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-semibold text-slate-700 cursor-pointer text-left"
                  >
                    <span className="font-mono text-[10px] font-bold text-slate-500">Esc</span>
                    <span>{selectedStockGroup !== 'ALL' ? 'Groups' : 'Back'}</span>
                  </button>
                </div>
              </aside>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden font-mono text-xs shadow-xs pb-8">
              <table className="w-full text-left">
            {reportType === 'GODOWN_SUMMARY' ? (
              <>
                <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Godown</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Item Name</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Available Stock</th>
                    <th className="px-4 py-2.5 text-right">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {canonicalGodownList.filter(g => selectedGodownId === 'all' || normalizeGodownKey(selectedGodownId, godowns) === g.id).map((g) => {
                    const godownProducts = products.filter(p => {
                      if (stockSearchTerm.trim() && !matchesProductSearch(p, stockSearchTerm, [resolveProductStockGroup(p)])) {
                        return false;
                      }
                      const stock = calculateGodownStock(p.id!, g.id, vouchers, p.openingStock || 0, godowns);
                      return stock !== 0;
                    });
                    
                    if (godownProducts.length === 0) return null;
                    
                    return (
                      <React.Fragment key={g.id}>
                        <tr className="bg-blue-50/70 border-b border-slate-200">
                          <td colSpan={4} className="px-4 py-2 font-bold text-[#0f2942] uppercase">
                            {g.name}
                          </td>
                        </tr>
                        {godownProducts.map((p, index) => {
                          const stock = calculateGodownStock(p.id!, g.id, vouchers, p.openingStock || 0, godowns);
                          return (
                            <tr key={`${g.id}-${p.id}`} className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'}`} onClick={() => setSelectedIndex(index)}>
                              <td className="px-4 py-2"></td>
                              <td className="px-4 py-2">
                                <div className="flex items-center space-x-2">
                                  <Package size={14} className="text-[#0f2942]" />
                                  <div>
                                    <span className="text-xs font-bold text-[#0f2942] block">{p.name}</span>
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      {p.hsnCode || '-'}
                                      {p.sku?.trim() ? ` · SKU: ${p.sku}` : ''}
                                      {` · ${p.barcode?.trim() ? p.barcode : `${getProductBarcode(p)} (Auto)`}`}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-2 text-slate-900 font-bold text-right">
                                {stock} {p.unit}
                              </td>
                              <td className="px-4 py-2 font-bold text-slate-900 text-right">
                                {formatCurrency(stock * p.purchasePrice)}
                              </td>
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </>
            ) : reportType === 'COST_CENTER' ? (
              <>
                <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Cost Centre</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Total Debit</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Total Credit</th>
                    <th className="px-4 py-2.5 text-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {(() => {
                    const filteredCostCenters = costCenters.filter(cc => {
                      if (selectedCostCenterId !== 'all') return cc.id === selectedCostCenterId;
                      if (selectedCostCategoryId !== 'all') {
                        if (selectedCostCategoryId === 'primary') return !cc.categoryId;
                        return cc.categoryId === selectedCostCategoryId;
                      }
                      return true;
                    });
                    if (filteredCostCenters.length === 0) {
                      return (
                        <tr>
                          <td colSpan={4} className="px-4 py-12 text-center text-slate-400">
                            No Cost Centres found.
                          </td>
                        </tr>
                      );
                    }

                    // First calculate balances for each cost center
                    const costCenterBalances: Record<string, { dr: number, cr: number }> = {};
                    filteredCostCenters.forEach(cc => {
                      costCenterBalances[cc.id] = { dr: 0, cr: 0 };
                    });

                    vouchers.filter(v => v.date >= dateRange.from && v.date <= dateRange.to && !isNonPostingVoucher(v)).forEach(v => {
                      v.items?.forEach(item => {
                        item.costCenterAllocations?.forEach(alloc => {
                          if (costCenterBalances[alloc.costCenterId]) {
                            // If voucher is normal mode or double entry
                            let isDr = item.type === 'Dr';
                            if (v.mode === 'Invoice') {
                              // If sales, item ledger is income (Cr), so allocations are Cr
                              if (['Sales', 'Credit Note', 'Receipt'].includes(v.type)) {
                                isDr = false;
                              } else {
                                isDr = true;
                              }
                            }
                            if (isDr) {
                              costCenterBalances[alloc.costCenterId].dr += alloc.amount;
                            } else {
                              costCenterBalances[alloc.costCenterId].cr += alloc.amount;
                            }
                          }
                        });
                      });
                    });

                    return (
                      <>
                      {/* Group by category */}
                      {costCategories.map(cat => {
                        const catCenters = filteredCostCenters.filter(cc => cc.categoryId === cat.id);
                        if (catCenters.length === 0) return null;

                        const catDr = catCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.dr || 0), 0);
                        const catCr = catCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.cr || 0), 0);
                        const catBal = catDr - catCr;

                        return (
                          <React.Fragment key={cat.id}>
                            <tr className="bg-blue-50/70 border-b border-slate-200">
                              <td className="px-4 py-2 font-bold text-[#0f2942] uppercase">
                                {cat.name}
                              </td>
                              <td className="px-4 py-2 font-bold text-right text-[#0f2942]">
                                {formatCurrency(catDr)}
                              </td>
                              <td className="px-4 py-2 font-bold text-right text-[#0f2942]">
                                {formatCurrency(catCr)}
                              </td>
                              <td className="px-4 py-2 font-bold text-right text-[#0f2942]">
                                <span className={catBal > 0 ? "text-rose-700" : catBal < 0 ? "text-emerald-700" : "text-slate-900"}>
                                  {formatBalance(catBal)}
                                </span>
                              </td>
                            </tr>
                            {catCenters.map(cc => {
                              const bal = (costCenterBalances[cc.id]?.dr || 0) - (costCenterBalances[cc.id]?.cr || 0);
                              return (
                                <tr key={cc.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors cursor-pointer">
                                  <td className="px-4 py-2 pl-8">
                                    <span className="text-xs font-bold text-[#0f2942]">{cc.name}</span>
                                  </td>
                                  <td className="px-4 py-2 text-right">
                                    {formatCurrency(costCenterBalances[cc.id]?.dr || 0)}
                                  </td>
                                  <td className="px-4 py-2 text-right">
                                    {formatCurrency(costCenterBalances[cc.id]?.cr || 0)}
                                  </td>
                                  <td className="px-4 py-2 font-bold text-right">
                                    <span className={bal > 0 ? "text-rose-700" : bal < 0 ? "text-emerald-700" : "text-slate-900"}>
                                      {formatBalance(bal)}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}

                      {/* Primary Cost Category (no category) */}
                      {filteredCostCenters.filter(cc => !cc.categoryId).length > 0 && (() => {
                        const noCatCenters = filteredCostCenters.filter(cc => !cc.categoryId);
                        const catDr = noCatCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.dr || 0), 0);
                        const catCr = noCatCenters.reduce((sum, cc) => sum + (costCenterBalances[cc.id]?.cr || 0), 0);
                        const catBal = catDr - catCr;

                        return (
                        <React.Fragment>
                          <tr className="bg-blue-50/70 border-b border-slate-200">
                            <td className="px-4 py-2 font-bold text-[#0f2942] uppercase">
                              Primary Cost Category
                            </td>
                            <td className="px-4 py-2 font-bold text-right text-[#0f2942]">
                                {formatCurrency(catDr)}
                            </td>
                            <td className="px-4 py-2 font-bold text-right text-[#0f2942]">
                                {formatCurrency(catCr)}
                            </td>
                            <td className="px-4 py-2 font-bold text-right text-[#0f2942]">
                                <span className={catBal > 0 ? "text-rose-700" : catBal < 0 ? "text-emerald-700" : "text-slate-900"}>
                                  {formatBalance(catBal)}
                                </span>
                            </td>
                          </tr>
                          {noCatCenters.map(cc => {
                            const bal = (costCenterBalances[cc.id]?.dr || 0) - (costCenterBalances[cc.id]?.cr || 0);
                            return (
                              <tr key={cc.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors cursor-pointer">
                                <td className="px-4 py-2 pl-8">
                                  <span className="text-xs font-bold text-[#0f2942]">{cc.name}</span>
                                </td>
                                <td className="px-4 py-2 text-right">
                                  {formatCurrency(costCenterBalances[cc.id]?.dr || 0)}
                                </td>
                                <td className="px-4 py-2 text-right">
                                  {formatCurrency(costCenterBalances[cc.id]?.cr || 0)}
                                </td>
                                <td className="px-4 py-2 font-bold text-right">
                                  <span className={bal > 0 ? "text-rose-700" : bal < 0 ? "text-emerald-700" : "text-slate-900"}>
                                    {formatBalance(bal)}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </React.Fragment>
                        );
                      })()}
                      </>
                    );
                  })()}
                </tbody>
              </>
            ) : reportType === 'LEDGER' ? (
              <>
                {showInterestCalc ? (
                  <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                    <tr>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-left">{t('date')}</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-left">Voucher Particulars</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Debit / (Credit) Principal</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-center">Days Active</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-center">Applied Rate</th>
                      <th className="px-4 py-2.5 text-right">Accrued Interest</th>
                    </tr>
                  </thead>
                ) : (
                  <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                    <tr>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('date')}</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('particulars')}</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('debit')}</th>
                      <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('credit')}</th>
                      <th className="px-4 py-2.5 text-right">{t('balance')}</th>
                    </tr>
                  </thead>
                )}
                <tbody className="divide-y divide-slate-200/80">
                  {(() => {
                    const ledger = ledgers.find(l => l.id === selectedLedgerId);
                    if (!selectedLedgerId) {
                      return (
                        <tr>
                          <td colSpan={showInterestCalc ? 6 : 5} className="px-4 py-12 text-center text-gray-400">
                            {t('please_select_ledger')}
                          </td>
                        </tr>
                      );
                    }

                    const ledgerVouchers = vouchers
                      .filter(v => (v.ledgerId === selectedLedgerId || v.salesPurchaseLedgerId === selectedLedgerId || v.debitLedgerId === selectedLedgerId || v.creditLedgerId === selectedLedgerId || v.items?.some(i => i.ledgerId === selectedLedgerId)) && v.date >= dateRange.from && v.date <= dateRange.to)
                      .sort((a, b) => a.date.localeCompare(b.date));

                    if (showInterestCalc) {
                      let totalPrincipal = 0;
                      let totalAccruedInterest = 0;
                      const getDaysBetween = (d1Str: string, d2Str: string) => {
                        const d1 = new Date(d1Str);
                        const d2 = new Date(d2Str);
                        const diff = d2.getTime() - d1.getTime();
                        return isNaN(diff) ? 0 : Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
                      };

                      const openingStockOrBal = ledger?.openingBalance || 0;
                      const daysForOpening = getDaysBetween(dateRange.from, dateRange.to);
                      const effectiveOpeningDays = Math.max(0, daysForOpening - interestGraceDays);
                      const openingInterest = Math.abs(openingStockOrBal) * (interestRate / 100) * (effectiveOpeningDays / 365);
                      
                      totalPrincipal += openingStockOrBal;
                      totalAccruedInterest += openingInterest;

                      return (
                        <>
                          <tr className="bg-blue-50/70 border-b border-slate-200">
                            <td className="px-4 py-2 text-slate-500">{dateRange.from}</td>
                            <td className="px-4 py-2 font-bold text-[#0f2942]">{t('opening_balance')}</td>
                            <td className="px-4 py-2 text-right font-bold text-[#0f2942]">{formatBalance(openingStockOrBal)}</td>
                            <td className="px-4 py-2 text-center font-bold text-slate-600">
                              <div>{daysForOpening} days</div>
                              {interestGraceDays > 0 && (
                                <span className="block text-[10px] text-amber-700 font-semibold leading-tight">
                                  ({effectiveOpeningDays} post-grace)
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2 text-center text-xs font-semibold text-[#0f2942]">
                              {interestRate}% Simple
                              {interestGraceDays > 0 && <span className="block text-[9px] text-amber-700">-{interestGraceDays} days grace</span>}
                            </td>
                            <td className="px-4 py-2 font-extrabold text-emerald-800 text-right">{formatCurrency(openingInterest)}</td>
                          </tr>
                          
                          {ledgerVouchers.map((v, index) => {
                            const ledgerChange = getVoucherLedgerChange(v, selectedLedgerId);
                            if (Math.abs(ledgerChange) < 0.01) return null;

                            const daysActive = getDaysBetween(v.date, dateRange.to);
                            const effectiveDaysActive = Math.max(0, daysActive - interestGraceDays);
                            const accruedInterest = Math.abs(ledgerChange) * (interestRate / 100) * (effectiveDaysActive / 365);
                            totalPrincipal += ledgerChange;
                            totalAccruedInterest += accruedInterest;

                            return (
                              <tr key={v.id} className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'}`} onClick={() => { setSelectedIndex(index); setSelectedSummaryVoucher(v); }}>
                                <td className="px-4 py-2 text-slate-900">{v.date}</td>
                                <td className="px-4 py-2 font-bold text-[#0f2942]">
                                  {v.type} #{v.voucherNumber}
                                  {v.status && (
                                    <span className="ml-1.5 text-[8px] bg-blue-100 px-1 py-0.5 rounded text-[#0f2942] font-bold uppercase">{v.status}</span>
                                  )}
                                  <span className="block text-[11px] text-slate-500 font-normal mt-0.5">{v.narration}</span>
                                </td>
                                <td className={`px-4 py-2 text-right font-bold ${ledgerChange > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                                  {formatBalance(ledgerChange)}
                                </td>
                                <td className="px-4 py-2 text-center font-bold text-slate-600">
                                  <div>{daysActive} days</div>
                                  {interestGraceDays > 0 && (
                                    <span className="block text-[10px] text-amber-700 font-semibold leading-tight">
                                      ({effectiveDaysActive} post-grace)
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-2 text-center text-xs font-bold text-[#0f2942]">
                                  {interestRate}% Simple
                                  {interestGraceDays > 0 && <span className="block text-[9px] text-amber-600">-{interestGraceDays} days grace</span>}
                                </td>
                                <td className="px-4 py-2 font-extrabold text-emerald-800 text-right">
                                  {accruedInterest > 0 ? formatCurrency(accruedInterest) : '-'}
                                </td>
                              </tr>
                            );
                          })}

                          <tr className="bg-slate-100 font-bold border-t-2 border-slate-300 border-b border-slate-200">
                            <td colSpan={2} className="px-4 py-3 text-[#0f2942] font-extrabold text-xs tracking-wider uppercase">
                              <div>Total Accrued Interest For Period</div>
                              {interestGraceDays > 0 && (
                                <span className="block text-[10px] text-amber-800 font-bold normal-case mt-1 bg-amber-100/70 px-2 py-0.5 rounded inline-block">
                                  (With Concessional Grace / Off Period of {interestGraceDays} days per transaction)
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-800 font-extrabold">{formatBalance(totalPrincipal)}</td>
                            <td className="px-4 py-3 text-center text-xs text-slate-500">-</td>
                            <td className="px-4 py-3 text-center text-[#0f2942] font-bold">{interestRate}% Simple</td>
                            <td className="px-4 py-3 text-emerald-800 text-right font-extrabold text-base">
                              {formatCurrency(totalAccruedInterest)}
                            </td>
                          </tr>
                        </>
                      );
                    }

                    let runningBalance = ledger?.openingBalance || 0;
                    let totalDebit = 0;
                    let totalCredit = 0;

                    return (
                      <>
                        <tr className="bg-blue-50/70 font-medium border-b border-slate-200">
                          <td className="px-4 py-2 text-slate-500">{dateRange.from}</td>
                          <td className="px-4 py-2 text-[#0f2942] font-bold">{t('opening_balance')}</td>
                          <td className="px-4 py-2"></td>
                          <td className="px-4 py-2"></td>
                          <td className="px-4 py-2 font-bold text-[#0f2942] text-right">
                            {formatBalance(runningBalance)}
                          </td>
                        </tr>
                        {ledgerVouchers.map((v, index) => {
                          const ledgerChange = getVoucherLedgerChange(v, selectedLedgerId);
                          if (Math.abs(ledgerChange) < 0.001) return null;
                          const debit = ledgerChange > 0 ? ledgerChange : 0;
                          const credit = ledgerChange < 0 ? -ledgerChange : 0;
                          
                          totalDebit += debit;
                          totalCredit += credit;
                          runningBalance += (debit - credit);
                          
                          return (
                            <tr key={v.id} className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'}`} onClick={() => { setSelectedIndex(index); setSelectedSummaryVoucher(v); }}>
                              <td className="px-4 py-2 text-slate-900">{v.date}</td>
                              <td className="px-4 py-2 font-bold text-[#0f2942]">
                                {v.type} #{v.voucherNumber}
                                {v.status && (
                                  <span className="ml-1.5 text-[8px] bg-blue-100 px-1 py-0.5 rounded text-[#0f2942] font-bold uppercase">{v.status}</span>
                                )}
                                <span className="block text-[11px] text-slate-500 font-normal mt-0.5">{v.narration}</span>
                              </td>
                              <td className="px-4 py-2 text-rose-700 font-bold">
                                {debit > 0 ? formatCurrency(debit) : '-'}
                              </td>
                              <td className="px-4 py-2 text-emerald-700 font-bold">
                                {credit > 0 ? formatCurrency(credit) : '-'}
                              </td>
                              <td className="px-4 py-2 font-bold text-[#0f2942] text-right">
                                {formatBalance(runningBalance)}
                              </td>
                            </tr>
                          );
                        })}
                        {ledgerVouchers.length > 0 && (
                          <tr className="bg-slate-100 font-bold border-t-2 border-slate-300 border-b border-slate-200 text-[#0f2942]">
                            <td colSpan={2} className="px-4 py-2.5 text-[#0f2942]">
                              {ledger?.group === 'Sales Accounts' ? t('total_sales') : 
                               ledger?.group === 'Purchase Accounts' ? t('total_purchases') : 
                               t('total_for_period')}
                            </td>
                            <td className="px-4 py-2.5 text-rose-700">{formatCurrency(totalDebit)}</td>
                            <td className="px-4 py-2.5 text-emerald-700">{formatCurrency(totalCredit)}</td>
                            <td className="px-4 py-2.5 text-[#0f2942] text-right">
                              {formatBalance(runningBalance)}
                            </td>
                          </tr>
                        )}
                        {ledgerVouchers.length === 0 && (
                          <tr>
                            <td colSpan={5} className="px-4 py-8 text-center text-slate-400 italic">
                              {t('no_transactions_found')}
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })()}
                </tbody>
              </>
            ) : reportType === 'POS_REGISTER' ? (
              <>
                <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Date</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Invoice No</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Customer Name</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">Payment Mode</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Sub Total</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">CGST SGST IGST</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Total Amount</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0 text-right">Cash Received</th>
                    <th className="px-4 py-2.5 text-right">Card Charged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {(() => {
                    const posVouchers = vouchers
                      .filter(v => v.type === 'Sales' && v.isPos && v.date >= dateRange.from && v.date <= dateRange.to)
                      .sort((a, b) => a.date.localeCompare(b.date));

                    if (posVouchers.length === 0) {
                      return (
                        <tr>
                          <td colSpan={9} className="px-4 py-12 text-center text-slate-400 italic">
                            No POS transactions found for the specified period.
                          </td>
                        </tr>
                      );
                    }

                    let grandSubTotal = 0;
                    let grandTaxTotal = 0;
                    let grandTotalAmount = 0;
                    let grandCashAmount = 0;
                    let grandCardAmount = 0;

                    return (
                      <>
                        {posVouchers.map((v) => {
                          const taxAmount = (v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0);
                          const total = v.totalAmount || 0;
                          const subTotal = v.amount || 0;

                          let cashPortion = 0;
                          let cardPortion = 0;
                          if (v.posPaymentMode === 'Cash') {
                            cashPortion = total;
                          } else if (v.posPaymentMode === 'Card') {
                            cardPortion = total;
                          } else if (v.posPaymentMode === 'Multi-Mode') {
                            cashPortion = v.posCashAmount || 0;
                            cardPortion = v.posCardAmount || 0;
                          }

                          grandSubTotal += subTotal;
                          grandTaxTotal += taxAmount;
                          grandTotalAmount += total;
                          grandCashAmount += cashPortion;
                          grandCardAmount += cardPortion;

                          return (
                            <tr key={v.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors cursor-pointer" onClick={() => setSelectedSummaryVoucher(v)}>
                              <td className="px-4 py-2 text-slate-800">{v.date}</td>
                              <td className="px-4 py-2 font-bold text-[#0f2942]">{v.voucherNumber}</td>
                              <td className="px-4 py-2 text-slate-900 font-semibold">
                                {ledgers.find(l => l.id === v.ledgerId)?.name || 'Walk-in Customer'}
                              </td>
                              <td className="px-4 py-1.5 uppercase font-bold text-[10px]">
                                <span className={`px-2 py-0.5 rounded ${
                                  v.posPaymentMode === 'Cash' ? 'bg-amber-100 text-amber-800 border border-amber-300/40' :
                                  v.posPaymentMode === 'Card' ? 'bg-blue-100 text-blue-800 border border-blue-300/40' :
                                  'bg-purple-100 text-purple-800 border border-purple-300/40'
                                }`}>
                                  {v.posPaymentMode || 'Cash'}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-right text-slate-700">{formatCurrency(subTotal)}</td>
                              <td className="px-4 py-2 text-right text-slate-500">{formatCurrency(taxAmount)}</td>
                              <td className="px-4 py-2 text-right font-extrabold text-[#0f2942]">{formatCurrency(total)}</td>
                              <td className="px-4 py-2 text-right text-emerald-800 font-medium">{cashPortion > 0 ? formatCurrency(cashPortion) : '-'}</td>
                              <td className="px-4 py-2 text-right text-indigo-700 font-medium">{cardPortion > 0 ? formatCurrency(cardPortion) : '-'}</td>
                            </tr>
                          );
                        })}
                        <tr className="bg-slate-100 font-bold uppercase text-xs border-t-2 border-slate-300 font-mono text-[#0f2942]">
                          <td colSpan={4} className="px-4 py-3 text-left font-black tracking-wider">
                            Grand Total ({posVouchers.length} POS Sales)
                          </td>
                          <td className="px-4 py-3 text-right">{formatCurrency(grandSubTotal)}</td>
                          <td className="px-4 py-3 text-right">{formatCurrency(grandTaxTotal)}</td>
                          <td className="px-4 py-3 text-right text-[#0f2942] font-black">{formatCurrency(grandTotalAmount)}</td>
                          <td className="px-4 py-3 text-right text-emerald-900 font-black">{formatCurrency(grandCashAmount)}</td>
                          <td className="px-4 py-3 text-right text-indigo-900 font-black">{formatCurrency(grandCardAmount)}</td>
                        </tr>
                      </>
                    );
                  })()}
                </tbody>
              </>
            ) : (
              <>
                <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase border-b border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('date')}</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('voucher')}</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('ledger')}</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('amount')}</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('gst')}</th>
                    <th className="px-4 py-2.5 border-r border-slate-700 last:border-r-0">{t('total')}</th>
                    <th className="px-4 py-2.5 text-center no-print">{t('action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {vouchers
                    .filter(v => v.date >= dateRange.from && v.date <= dateRange.to)
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((v, index) => {
                      const isCancelled = v.status === 'Cancelled';
                      const isOptional = v.status === 'Optional';
                      const isMemorandum = v.status === 'Memorandum' || v.type === 'Memorandum' || v.type === 'Reversing Journal';
                      return (
                        <tr 
                          key={v.id} 
                          className={`hover:bg-blue-50/70 transition-colors cursor-pointer ${
                            selectedIndex === index ? 'bg-blue-50 text-[#0f2942] font-semibold' : 'even:bg-slate-50/70'
                          } ${
                            isCancelled ? 'opacity-50 line-through text-slate-500' : 
                            (isOptional || isMemorandum) ? 'bg-amber-50/50 italic' : ''
                          }`} 
                          onClick={() => { setSelectedIndex(index); setSelectedSummaryVoucher(v); }}
                        >
                          <td className="px-4 py-2 text-slate-900">{v.date}</td>
                          <td className="px-4 py-2 font-bold text-[#0f2942]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{v.type} #{v.voucherNumber}</span>
                              {v.status && v.status !== 'Regular' && (
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                  isCancelled ? 'bg-rose-100 text-rose-700 border border-rose-300' :
                                  isOptional ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                                  'bg-blue-100 text-[#0f2942] border border-blue-200'
                                }`}>
                                  {v.status}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2 text-slate-600">
                            {ledgers.find(l => l.id === v.ledgerId)?.name || t('unknown')}
                          </td>
                          <td className="px-4 py-2 text-slate-900">{isCancelled ? '-' : formatCurrency(v.amount)}</td>
                          <td className="px-4 py-2 text-slate-500">{isCancelled ? '-' : formatCurrency((v.cgst || 0) + (v.sgst || 0) + (v.utgst || 0) + (v.igst || 0))}</td>
                          <td className="px-4 py-2 font-bold text-[#0f2942]">{isCancelled ? formatCurrency(0) : formatCurrency(v.totalAmount)}</td>
                          <td className="px-4 py-2 text-center no-print">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleEditVoucher(v); }}
                                className="p-1.5 text-[#0f2942] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer"
                                title={t('edit') || 'Edit Voucher'}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleDeleteVoucher(v); }}
                                className="p-1.5 text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md transition-colors cursor-pointer"
                                title={t('delete_voucher')}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  {vouchers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                        {t('no_transactions_found_criteria')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </>
            )}
          </table>
          </div>
          )}
        </div>
        {/* Formal Accounting Report Footer (Print-Only) */}
        <div className="hidden print:flex items-center justify-between mt-5 pt-2.5 border-t border-slate-300 text-[9px] text-slate-600">
          <span>{activeCompany?.name || 'Smart Accounting'} · Statement of Accounts</span>
          <span>Printed on {new Date().toLocaleDateString('en-IN')}</span>
        </div>
      </div>
      {isAiModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 no-print">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[82vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="px-5 py-4 bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/15 border border-white/20 rounded-lg text-amber-300">
                  <Bot size={22} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold uppercase tracking-wider text-amber-300">AI Financial Insights</h3>
                  <p className="text-xs text-sky-200">Automated Financial Statement Review</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsAiModalOpen(false)}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-white/15 hover:bg-white/25 border border-white/20 rounded-lg text-xs font-bold text-white transition-colors cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 prose prose-sm max-w-none bg-slate-50">
              {aiError ? (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 p-5 rounded-xl space-y-3">
                  <div className="font-extrabold text-sm">Could not generate AI Financial Insights</div>
                  <p className="text-xs leading-relaxed">{aiError}</p>
                  <button
                    type="button"
                    onClick={handleAiInsights}
                    className="px-4 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : aiInsights ? (
                <div className="markdown-body bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
                  <Markdown>{aiInsights}</Markdown>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-4">
                  <Loader2 size={40} className="animate-spin text-[#0f2942]" />
                  <p className="font-bold text-[#0f2942]">Generating financial insights...</p>
                </div>
              )}
            </div>
            <div className="px-5 py-3 bg-[#0f2942] border-t border-slate-700 flex justify-end">
              <button
                type="button"
                onClick={() => setIsAiModalOpen(false)}
                className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg font-extrabold text-xs uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 no-print">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden max-w-sm w-full">
            <div className="px-5 py-3.5 bg-gradient-to-r from-rose-700 to-rose-800 text-white flex items-center justify-between">
              <h3 className="text-sm font-extrabold uppercase tracking-wider">{t('delete_voucher')}</h3>
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="flex items-center gap-1 px-2 py-0.5 bg-white/15 hover:bg-white/25 border border-white/20 rounded-lg text-[11px] font-bold text-white cursor-pointer"
              >
                <span>Esc</span>
                <X size={13} />
              </button>
            </div>
            <div className="p-5">
              <p className="text-sm text-slate-700 mb-5">{t('confirm_delete_voucher', { number: voucherToDelete?.voucherNumber })}</p>
              <div className="flex space-x-3">
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(false)}
                  className="flex-1 px-4 py-2 border border-slate-300 rounded-lg font-bold text-slate-700 hover:bg-slate-50 text-xs uppercase cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={confirmDelete}
                  className="flex-1 px-4 py-2 bg-rose-700 text-white rounded-lg font-extrabold hover:bg-rose-800 text-xs uppercase cursor-pointer"
                >
                  {t('delete')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {selectedSummaryVoucher && (
        <div className="voucher-print-modal-backdrop fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="voucher-print-modal-card bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden w-full max-w-4xl max-h-[90vh] flex flex-col my-8">
            <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex items-center justify-between flex-shrink-0 no-print">
              <h3 className="font-extrabold text-amber-300 text-sm uppercase tracking-wider flex items-center gap-2">
                <FileText size={16} />
                Voucher Summary &amp; Bill: {selectedSummaryVoucher.type} #{selectedSummaryVoucher.voucherNumber}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Delivery Note', 'Receipt Note', 'Sales Order', 'Purchase Order'].includes(
                  selectedSummaryVoucher.type
                ) && (
                  <button
                    type="button"
                    onClick={() => setEinvoiceVoucher(selectedSummaryVoucher)}
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold uppercase tracking-wider rounded-lg flex items-center gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap"
                  >
                    <QrCode size={13} /> e-Invoice / EWB
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleEditVoucher(selectedSummaryVoucher)}
                  className="px-3.5 py-1.5 bg-white text-[#0f2942] hover:bg-blue-50 text-xs font-extrabold uppercase tracking-wider rounded-lg flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                >
                  <Pencil size={13} /> {t('edit') || 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={() => triggerScopedPrint('voucher')}
                  className="px-3.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold uppercase tracking-wider rounded-lg flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                >
                  <Printer size={13} /> Print
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSummaryVoucher(null)}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-white/15 hover:bg-white/25 border border-white/20 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  <span>Esc</span>
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="voucher-print-modal-scroll p-6 overflow-y-auto bg-slate-100 flex-1">
              <div id="voucher-print-area" className="bg-white shadow-xs border border-slate-200 rounded-xl p-2 max-w-3xl mx-auto">
                <VoucherPrint 
                  voucher={selectedSummaryVoucher}
                  ledgers={ledgers}
                  products={products}
                  godowns={godowns}
                  costCenters={costCenters}
                  company={activeCompany!}
                />
              </div>
            </div>
            <div className="bg-[#0f2942] px-5 py-3 border-t border-slate-700 flex justify-end flex-shrink-0 no-print">
              <button
                type="button"
                onClick={() => setSelectedSummaryVoucher(null)}
                className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg font-extrabold transition-colors text-xs uppercase tracking-wider cursor-pointer"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
      {selectedSummaryProduct && activeCompany?.id && (
        <ProductSummaryModal 
          product={selectedSummaryProduct}
          companyId={activeCompany.id}
          onClose={() => setSelectedSummaryProduct(null)}
        />
      )}
      {activeCompany?.id && (
        <BankStatementScannerModal
          isOpen={isBankScannerOpen}
          onClose={() => setIsBankScannerOpen(false)}
          companyId={activeCompany.id}
          currencySymbol={currencySymbol}
          ledgers={ledgers}
          vouchers={vouchers}
          defaultBankLedgerId={selectedBankLedgerId}
          onImported={({ bankLedgerId }) => {
            if (bankLedgerId) setSelectedBankLedgerId(bankLedgerId);
            try {
              const stored = localStorage.getItem(`smartacc_brs_${activeCompany.id}`);
              if (stored) setBrsClearedDates(JSON.parse(stored));
            } catch {
              // ignore
            }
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
        dateRange={dateRange}
      />
      <EInvoiceEwayModal
        isOpen={Boolean(einvoiceVoucher)}
        onClose={() => setEinvoiceVoucher(null)}
        voucher={einvoiceVoucher}
        company={activeCompany}
        ledgers={ledgers}
        products={products}
        onSaved={(updated) => {
          setVouchers((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
          setEinvoiceVoucher(updated);
          if (selectedSummaryVoucher?.id === updated.id) {
            setSelectedSummaryVoucher(updated);
          }
        }}
      />
      <PaymentRemindersModal
        isOpen={isRemindersModalOpen}
        onClose={() => setIsRemindersModalOpen(false)}
        company={activeCompany}
        ledgers={ledgers}
        vouchers={vouchers}
        initialMode={outstandingType}
      />
    </div>
  );
}
