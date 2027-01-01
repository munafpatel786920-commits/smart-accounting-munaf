import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useLocation } from 'react-router-dom';
import { collection, addDoc, doc, updateDoc, increment, deleteDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { updateBalances, calculateLedgerBalances, calculateGodownStock, calculateProductStocks, syncLocalProductStocks, getAffectedProductIdsFromVoucher, cleanupOrphanedStockItemsAndGroups, findRateMatchedLedger, buildRateLedgerName } from '../lib/voucherUtils';
import { Voucher, Ledger, Product, VoucherTemplate, Godown, CostCenter, CostCategory, UnitMaster, PriceList } from '../types';
import { formatCurrency as formatCurrencyUtil, formatBalance as formatBalanceUtil } from '../lib/utils';
import { TALLY_GROUPS, getGroupCategory, getCountryCurrency, getCountryTaxInfo, isUnionTerritoryState } from '../constants';
import { Plus, Search, FileText, X, Calculator, Printer, Download, Edit2, Trash2, Trash, AlertCircle, AlertTriangle, CheckCircle2, Copy, Save, Sparkles, Loader2, ShoppingBag, Check, ArrowRightLeft, ArrowDownLeft, ArrowUpRight, Receipt, ShoppingCart, BookOpen, SlidersHorizontal, Wallet, Building2, Zap, ChevronDown, ChevronRight, ChevronLeft, Layers, ArrowLeft, Wrench, Upload, QrCode, ScanLine, ShieldCheck, Tag, Calendar, MoreHorizontal, Settings, PanelRightClose, PanelRightOpen, Maximize2, Minimize2 } from 'lucide-react';
import { toast } from 'sonner';
import { jsPDF } from 'jspdf';
import { toPng } from 'html-to-image';
import * as XLSX from 'xlsx';
import VoucherPrint from '../components/VoucherPrint';
import { triggerScopedPrint } from '../lib/printUtils';
import EasyPicker, { EasyPickerOption } from '../components/EasyPicker';
import BankStatementScannerModal from '../components/BankStatementScannerModal';
import BillScannerModal from '../components/BillScannerModal';
import EInvoiceEwayModal from '../components/EInvoiceEwayModal';
import CameraBarcodeScannerModal from '../components/CameraBarcodeScannerModal';
import AuditTrailPanel from '../components/AuditTrailPanel';
import SmartAccountingLogo from '../components/SmartAccountingLogo';
import { recordVoucherAudit } from '../lib/auditLog';
import {
  findDuplicateSkuOrBarcode,
  findProductByScan,
  generateUniqueSku,
  getAllProductBarcodes,
  getProductBarcode,
  matchesProductSearch,
  playScanBeep,
} from '../lib/barcodeUtils';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { useFullscreen } from '../lib/useFullscreen';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { getNarrationSuggestions } from '../services/geminiService';
import {
  applyPriceListToVoucherItems,
  getActivePriceListForVoucher,
  getApplicablePriceLists,
  isPriceListSupportedVoucherType,
  isSalesSideVoucherType,
  resolvePriceListItemRate,
} from '../lib/priceListUtils';

const DEFAULT_UNIT_OPTIONS = [
  { symbol: 'Pcs', formalName: 'Pieces', decimalPlaces: 0 },
  { symbol: 'Kg', formalName: 'Kilograms', decimalPlaces: 2 },
  { symbol: 'Ltr', formalName: 'Litres', decimalPlaces: 2 },
  { symbol: 'Mtr', formalName: 'Metres', decimalPlaces: 0 },
  { symbol: 'Box', formalName: 'Box', decimalPlaces: 0 },
  { symbol: 'Nos', formalName: 'Numbers', decimalPlaces: 0 },
];

const getLocalDateString = () => {
  const tzoffset = (new Date()).getTimezoneOffset() * 60000;
  const iso = (new Date(Date.now() - tzoffset)).toISOString().split('T')[0];
  if (isDemoMode()) {
    const parts = iso.split('-');
    const day = Number(parts[2]);
    if (day !== 1 && day !== 2) {
      return `${parts[0]}-${parts[1]}-01`;
    }
  }
  return iso;
};

const isAllowedDemoVoucherDate = (dateStr?: string): boolean => {
  if (!isDemoMode()) return true;
  if (!dateStr) return false;
  const parts = dateStr.split('-');
  if (parts.length !== 3) return false;
  const day = Number(parts[2]);
  return day === 1 || day === 2;
};

const FLATTENED_OTHER_VOUCHERS: Array<{
  type: string;
  key?: string;
  parentType?: string;
  category: string;
  shortcut: string;
  mode: string;
  items: any[];
}> = [
  { type: 'Credit Note', category: 'Accounting Vouchers', shortcut: 'Alt+F6', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Debit Note', category: 'Accounting Vouchers', shortcut: 'Alt+F5', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Sales Return', category: 'Accounting Vouchers', shortcut: 'SR', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Purchase Return', category: 'Accounting Vouchers', shortcut: 'PR', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Memorandum', category: 'Accounting Vouchers', shortcut: 'Ctrl+F10', mode: 'Double Entry', items: [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }] },
  { type: 'Reversing Journal', category: 'Accounting Vouchers', shortcut: 'F10', mode: 'Double Entry', items: [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }] },
  { type: 'Stock Journal', category: 'Inventory Vouchers', shortcut: 'Alt+F7', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0, godownId: '', destinationGodownId: '' }] },
  { type: 'Manufacturing Journal', category: 'Inventory Vouchers', shortcut: 'Alt+M', mode: 'Invoice', items: [] },
  { type: 'Physical Stock', category: 'Inventory Vouchers', shortcut: 'Ctrl+F7', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 0, systemQuantity: 0, rate: 0, amount: 0, godownId: '' }] },
  { type: 'Delivery Note', category: 'Inventory Vouchers', shortcut: 'Alt+F8', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Receipt Note', category: 'Inventory Vouchers', shortcut: 'Alt+F9', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Rejection In', category: 'Inventory Vouchers', shortcut: 'Ctrl+F6', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Rejection Out', category: 'Inventory Vouchers', shortcut: 'Alt+R', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Sales Order', category: 'Order Vouchers', shortcut: 'Ctrl+F8', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] },
  { type: 'Purchase Order', category: 'Order Vouchers', shortcut: 'Ctrl+F9', mode: 'Invoice', items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] }
];

const NON_TAX_VOUCHER_TYPES = ['Stock Journal', 'Manufacturing Journal', 'Physical Stock', 'Payment', 'Receipt', 'Contra'];

export default function Vouchers() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { activeCompany } = useCompany();
  const { workingDate, openDateModal } = useWorkingDate();
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const defaultUtgstForCompany = useMemo(() => isUnionTerritoryState(activeCompany?.state), [activeCompany?.state]);
  const currencySymbol = activeCompany?.currencySymbol || getCountryCurrency(activeCompany?.country).symbol;
  const companyTaxInfo = useMemo(() => getCountryTaxInfo(activeCompany?.country), [activeCompany?.country]);
  const defaultTaxType = (activeCompany?.taxType || companyTaxInfo.taxType) as any;
  const defaultTaxRate = activeCompany?.defaultTaxRate !== undefined ? activeCompany.defaultTaxRate : companyTaxInfo.defaultTaxRate;
  const formatCurrency = (amount: number) => formatCurrencyUtil(amount, currencySymbol);
  const formatBalance = (amount: number) => formatBalanceUtil(amount, currencySymbol);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [units, setUnits] = useState<UnitMaster[]>([]);
  const [stockGroups, setStockGroups] = useState<any[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [costCategories, setCostCategories] = useState<CostCategory[]>([]);
  const [templates, setTemplates] = useState<VoucherTemplate[]>([]);
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);
  const [priceListClearedByUser, setPriceListClearedByUser] = useState(false);
  const activePriceListRef = useRef<PriceList | null>(null);
  const ledgerBalances = calculateLedgerBalances(ledgers, vouchers);
  const [error, setError] = useState<string | null>(null);
  const [isQuickLedgerModalOpen, setIsQuickLedgerModalOpen] = useState(false);
  const [isQuickProductModalOpen, setIsQuickProductModalOpen] = useState(false);
  const [isBankScannerOpen, setIsBankScannerOpen] = useState(false);
  const [isBillScannerOpen, setIsBillScannerOpen] = useState(false);
  const [isCreatingUnitInline, setIsCreatingUnitInline] = useState(false);
  const [newUnitData, setNewUnitData] = useState({ symbol: '', formalName: '', decimalPlaces: 0 });
  const [savingNewUnit, setSavingNewUnit] = useState(false);
  const newUnitSymbolRef = useRef<HTMLInputElement>(null);
  const [isCreatingStockGroupInline, setIsCreatingStockGroupInline] = useState(false);
  const [newStockGroupName, setNewStockGroupName] = useState('');
  const [savingNewStockGroup, setSavingNewStockGroup] = useState(false);
  const newStockGroupRef = useRef<HTMLInputElement>(null);
  const [quickLedgerTarget, setQuickLedgerTarget] = useState<'ledgerId' | 'debitLedgerId' | 'creditLedgerId' | 'salesPurchaseLedgerId' | 'additionalCharge' | null>(null);
  const [quickProductTargetIndex, setQuickProductTargetIndex] = useState<number | null>(null);
  const [quickLedgerTargetIndex, setQuickLedgerTargetIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!isQuickLedgerModalOpen) {
      setQuickLedgerTarget(null);
      setQuickLedgerTargetIndex(null);
    }
  }, [isQuickLedgerModalOpen]);

  useEffect(() => {
    if (!isQuickProductModalOpen) {
      setIsCreatingUnitInline(false);
      setNewUnitData({ symbol: '', formalName: '', decimalPlaces: 0 });
      setIsCreatingStockGroupInline(false);
      setNewStockGroupName('');
    }
  }, [isQuickProductModalOpen]);
  const [searchTerm, setSearchTerm] = useState('');
  const [posSearchTerm, setPosSearchTerm] = useState('');
  const [invoiceScanInput, setInvoiceScanInput] = useState('');
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
  const [scannerInitialUnmatchedCode, setScannerInitialUnmatchedCode] = useState<string | null>(null);
  const [auditModalVoucher, setAuditModalVoucher] = useState<Voucher | null>(null);
  const [lastScannedFlash, setLastScannedFlash] = useState<{
    productId: string;
    name: string;
    sku?: string;
    barcode: string;
    qty: number;
    rate: number;
    amount: number;
    unit: string;
    ts: number;
  } | null>(null);
  const [highlightedProductId, setHighlightedProductId] = useState<string | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);
  const formItemsRef = useRef<any[]>([]);
  const invoiceScanInputRef = useRef<HTMLInputElement>(null);
  const posSearchInputRef = useRef<HTMLInputElement>(null);

  const refocusScanInput = () => {
    window.setTimeout(() => {
      if (formData.isPos && formData.type === 'Sales') {
        posSearchInputRef.current?.focus();
      } else if (formData.mode === 'Invoice') {
        invoiceScanInputRef.current?.focus();
      }
    }, 30);
  };

  const triggerScannedFlash = (matched: Product, nextQty: number, rate: number) => {
    const pid = matched.id || '';
    setLastScannedFlash({
      productId: pid,
      name: matched.name,
      sku: matched.sku || '',
      barcode: matched.barcode || getProductBarcode(matched),
      qty: nextQty,
      rate,
      amount: Number((nextQty * rate).toFixed(2)),
      unit: matched.unit || 'Pcs',
      ts: Date.now(),
    });
    setHighlightedProductId(pid || matched.name);
    if (highlightTimeoutRef.current) {
      window.clearTimeout(highlightTimeoutRef.current);
    }
    highlightTimeoutRef.current = window.setTimeout(() => {
      setHighlightedProductId(null);
    }, 3800);
    window.setTimeout(() => {
      if (!pid) return;
      const rowEl = document.querySelector(`[data-scanned-row="${pid}"]`) as HTMLElement | null;
      rowEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  };

  const addMatchedProductToBill = (matched: Product) => {
    if (formData.isPos && formData.type === 'Sales') {
      handlePosAddProduct(matched);
      toast.success(`Added: ${matched.name}`);
      return;
    }

    // Invoice mode (Sales, Purchase, Orders, Notes, etc.)
    const isSalesSide = isSalesSideVoucherType(formData.type as string);
    const activePl = activePriceListRef.current;
    const itemGst = matched.gstRate !== undefined ? Number(matched.gstRate) : (Number(formData.gstRate) || defaultTaxRate);
    const matchedSp = findRateMatchedLedger(ledgers, ['Sales', 'Credit Note', 'Sales Return'].includes(formData.type as string), itemGst, activeCompany?.id);

    const existingItem = formItemsRef.current.find((i: any) => i.productId === matched.id);
    const updatedQty = existingItem ? (Number(existingItem.quantity) || 0) + 1 : 1;
    const initialResolved = resolvePriceListItemRate(activePl, matched, updatedQty, isSalesSide);
    const effectiveRate = existingItem
      ? (initialResolved.source === 'slab' ? initialResolved.rate : (Number(existingItem.rate) || initialResolved.rate))
      : initialResolved.rate;
    const effectiveDisc = existingItem
      ? (initialResolved.source === 'slab' ? initialResolved.discount : (Number(existingItem.discount) || 0))
      : initialResolved.discount;

    setFormData((prev: any) => {
      const currentItems = [...(prev.items || [])];
      const existingIndex = currentItems.findIndex((i: any) => i.productId === matched.id);
      if (existingIndex >= 0) {
        const existing = { ...currentItems[existingIndex] };
        const nextQty = (Number(existing.quantity) || 0) + 1;
        const slabCheck = resolvePriceListItemRate(activePl, matched, nextQty, isSalesSide);
        const nextRate = slabCheck.source === 'slab' ? slabCheck.rate : (Number(existing.rate) || slabCheck.rate);
        const nextDisc = slabCheck.source === 'slab' ? slabCheck.discount : (Number(existing.discount) || 0);
        existing.quantity = nextQty;
        existing.actualQuantity = nextQty;
        existing.billedQuantity = nextQty;
        existing.rate = nextRate;
        existing.discount = nextDisc;
        existing.amount = Number((nextQty * nextRate * (1 - nextDisc / 100)).toFixed(2));
        currentItems[existingIndex] = existing;
      } else {
        const newRow = {
          productId: matched.id,
          productName: matched.name,
          quantity: 1,
          actualQuantity: 1,
          billedQuantity: 1,
          rate: initialResolved.rate,
          discount: initialResolved.discount,
          gstRate: itemGst,
          ...(matchedSp?.id ? { ledgerId: matchedSp.id } : {}),
          amount: Number((initialResolved.rate * (1 - initialResolved.discount / 100)).toFixed(2)),
        };
        const emptyIdx = currentItems.findIndex((i: any) => !i.productId);
        if (emptyIdx >= 0) {
          currentItems[emptyIdx] = { ...currentItems[emptyIdx], ...newRow };
        } else {
          currentItems.push(newRow);
        }
      }
      return { ...prev, items: currentItems };
    });

    triggerScannedFlash(matched, updatedQty, effectiveRate);
    toast.success(`Added: ${matched.name} (Qty: ${updatedQty})${effectiveDisc > 0 ? ` · ${effectiveDisc}% off` : ''}`);
    refocusScanInput();
  };

  const handleBarcodeScan = (rawCode: string, openLinkerIfUnmatched = false): boolean => {
    const matched = findProductByScan(products, rawCode);
    if (!matched) {
      if (openLinkerIfUnmatched) {
        setScannerInitialUnmatchedCode(rawCode);
        setIsCameraScannerOpen(true);
      } else {
        toast.error(`Product Not Found for barcode: ${rawCode}`);
      }
      return false;
    }
    addMatchedProductToBill(matched);
    return true;
  };

  const handleBarcodeScanRef = useRef(handleBarcodeScan);
  useEffect(() => {
    handleBarcodeScanRef.current = handleBarcodeScan;
  });

  const handlePosAddProduct = (product: Product) => {
    const activePl = activePriceListRef.current;
    const itemGst = product.gstRate !== undefined ? Number(product.gstRate) : (Number(formData.gstRate) || defaultTaxRate);
    const matchedSp = findRateMatchedLedger(ledgers, true, itemGst, activeCompany?.id);

    const existingItem = formItemsRef.current.find((i: any) => i.productId === product.id);
    const nextQty = existingItem ? (Number(existingItem.quantity) || 0) + 1 : 1;
    const resolved = resolvePriceListItemRate(activePl, product, nextQty, true);
    const effectiveRate = existingItem
      ? (resolved.source === 'slab' ? resolved.rate : (Number(existingItem.rate) || resolved.rate))
      : resolved.rate;

    setFormData((prev: any) => {
      const currentItems = [...(prev.items || [])];
      const existingIndex = currentItems.findIndex((i: any) => i.productId === product.id);

      if (existingIndex >= 0) {
        const item = { ...currentItems[existingIndex] };
        const newQty = (item.quantity !== undefined ? Number(item.quantity) : 0) + 1;
        const slabCheck = resolvePriceListItemRate(activePl, product, newQty, true);
        const nextRate = slabCheck.source === 'slab' ? slabCheck.rate : (Number(item.rate) || slabCheck.rate);
        const nextDisc = slabCheck.source === 'slab' ? slabCheck.discount : (Number(item.discount) || 0);
        item.quantity = newQty;
        item.actualQuantity = newQty;
        item.billedQuantity = newQty;
        item.rate = nextRate;
        item.discount = nextDisc;
        item.amount = Number((newQty * nextRate * (1 - nextDisc / 100)).toFixed(2));
        currentItems[existingIndex] = item;
      } else {
        currentItems.push({
          productId: product.id,
          productName: product.name,
          quantity: 1,
          actualQuantity: 1,
          billedQuantity: 1,
          rate: resolved.rate,
          discount: resolved.discount,
          gstRate: itemGst,
          ...(matchedSp?.id ? { ledgerId: matchedSp.id } : {}),
          amount: Number((resolved.rate * (1 - resolved.discount / 100)).toFixed(2))
        });
      }

      const filteredItems = currentItems.filter((i: any) => i.productId !== '');
      return {
        ...prev,
        items: filteredItems.length > 0 ? filteredItems : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }]
      };
    });

    triggerScannedFlash(product, nextQty, effectiveRate);
  };

  const handlePosAdjustQuantity = (index: number, delta: number) => {
    const currentItems = [...(formData.items || [])];
    const item = { ...currentItems[index] };
    if (!item.productId) return;

    const newQty = Math.max(1, (item.quantity !== undefined ? item.quantity : 0) + delta);
    const product = products.find(p => p.id === item.productId);
    const slabCheck = product
      ? resolvePriceListItemRate(activePriceListRef.current, product, newQty, true)
      : null;
    const nextRate = slabCheck && slabCheck.source === 'slab' ? slabCheck.rate : (Number(item.rate) || 0);
    const nextDisc = slabCheck && slabCheck.source === 'slab' ? slabCheck.discount : (Number(item.discount) || 0);
    item.quantity = newQty;
    item.actualQuantity = newQty;
    item.billedQuantity = newQty;
    item.rate = nextRate;
    item.discount = nextDisc;
    item.amount = Number((newQty * nextRate * (1 - nextDisc / 100)).toFixed(2));

    currentItems[index] = item;
    setFormData((prev: any) => ({ ...prev, items: currentItems }));
  };
  const [printingVoucher, setPrintingVoucher] = useState<Voucher | null>(null);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [einvoiceVoucher, setEinvoiceVoucher] = useState<Voucher | null>(null);
  const [printCopyLabel, setPrintCopyLabel] = useState<'ORIGINAL FOR RECIPIENT' | 'DUPLICATE FOR TRANSPORTER' | 'TRIPLICATE FOR SUPPLIER'>('ORIGINAL FOR RECIPIENT');
  const [isEditing, setIsEditing] = useState(false);
  const [costCenterModal, setCostCenterModal] = useState<{ index: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingEditVoucherId, setPendingEditVoucherId] = useState<string | null>(null);
  const [returnToPath, setReturnToPath] = useState<string | null>(null);
  const [useRateWiseLedgers, setUseRateWiseLedgers] = useState(false);
  const prevMultiSlabRef = useRef(false);
  const editingOriginalRef = useRef<Voucher | null>(null);
  const lastSavedVoucherRef = useRef<Voucher | null>(null);
  const postQuickModalFocusRef = useRef<string | null>(null);
  const isSubmittingRef = useRef(false);
  const handleSubmitRef = useRef<((e: React.FormEvent) => Promise<void>) | null>(null);
  const handleQuickLedgerSubmitRef = useRef<((e: React.FormEvent) => Promise<void>) | null>(null);
  const handleQuickProductSubmitRef = useRef<((e: React.FormEvent) => Promise<void>) | null>(null);
  const handleStepVoucherRef = useRef<((direction: 'prev' | 'next' | 'new') => void) | null>(null);
  const openAltCCreatorRef = useRef<(() => void) | null>(null);
  const openCtrlEnterEditorRef = useRef<((overrideField?: string, overrideId?: string) => void) | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [voucherToDelete, setVoucherToDelete] = useState<Voucher | null>(null);
  const [isChangeModeModalOpen, setIsChangeModeModalOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'entry' | 'list'>('entry');
  const [showExtraColumns, setShowExtraColumns] = useState(false);
  const [showShortcutsGuide, setShowShortcutsGuide] = useState(false);
  const [isTypeDropdownOpen, setIsTypeDropdownOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isMoreDetailsOpen, setIsMoreDetailsOpen] = useState(false);
  const [isQuickKeysCollapsed, setIsQuickKeysCollapsed] = useState(false);
  const [isZeroValueVoucher, setIsZeroValueVoucher] = useState(false);
  const [defaultGodownId, setDefaultGodownId] = useState('');
  const [selectedDisplayCurrency, setSelectedDisplayCurrency] = useState('BASE');
  const saveAndPrintRef = useRef(false);
  const saveAndNewRef = useRef(false);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const [isAiSuggesting, setIsAiSuggesting] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [showAiSuggestions, setShowAiSuggestions] = useState(false);

  const [isOtherVouchersOpen, setIsOtherVouchersOpen] = useState(false);
  const [otherVoucherSearch, setOtherVoucherSearch] = useState('');
  const [selectedOtherIdx, setSelectedOtherIdx] = useState(0);

  const allOtherVoucherTypes = useMemo(() => {
    const base = [...FLATTENED_OTHER_VOUCHERS];
    const customSettings = activeCompany?.voucherSettings || {};
    Object.entries(customSettings).forEach(([key, cfg]) => {
      if (cfg && cfg.isCustom && cfg.isActive !== false) {
        const parent = cfg.parentType || 'Sales';
        const mode = parent === 'Journal'
          ? 'Double Entry'
          : ['Payment', 'Receipt', 'Contra'].includes(parent)
            ? 'Normal'
            : 'Invoice';
        const defaultItems = mode === 'Double Entry'
          ? [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }]
          : mode === 'Normal'
            ? [{ ledgerId: '', amount: 0 }]
            : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }];
        base.push({
          type: cfg.label || key,
          key,
          parentType: parent,
          category: 'Custom Voucher Types',
          shortcut: 'Custom',
          mode,
          items: defaultItems,
        });
      }
    });
    return base;
  }, [activeCompany?.voucherSettings]);

  const filteredOtherList = allOtherVoucherTypes.filter(v => {
    if (v.type === 'Manufacturing Journal' && !activeCompany?.enableBOM) return false;
    return v.type.toLowerCase().includes(otherVoucherSearch.toLowerCase()) ||
           v.category.toLowerCase().includes(otherVoucherSearch.toLowerCase());
  });

  useEffect(() => {
    setSelectedOtherIdx(0);
  }, [otherVoucherSearch]);

  const otherSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOtherVouchersOpen) {
      setTimeout(() => {
        otherSearchInputRef.current?.focus();
      }, 50);
    }
  }, [isOtherVouchersOpen]);

  const firstInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const focusFieldElement = useCallback((fieldName: string) => {
    const el = document.querySelector(`[data-tally-field="${fieldName}"]`) as HTMLElement | null;
    if (!el) return false;
    el.focus();
    if (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio') {
      try {
        el.select();
      } catch {
        // Ignore non-selectable inputs
      }
    }
    return true;
  }, []);

  const focusEntryStart = useCallback((delay = 80) => {
    setTimeout(() => {
      if (focusFieldElement('ledgerId')) return;
      if (focusFieldElement('item-type-0')) return;
      if (focusFieldElement('item-name-0')) return;
      if (focusFieldElement('voucherNumber')) return;
      firstInputRef.current?.focus();
    }, delay);
  }, [focusFieldElement]);

  useEffect(() => {
    if (viewMode === 'entry') {
      focusEntryStart(100);
    } else {
      containerRef.current?.focus();
    }
  }, [viewMode, focusEntryStart]);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
      const isInsideModal = target.closest('.modal-content');
      
      if (!isInput && !isInsideModal && viewMode === 'list') {
        containerRef.current?.focus();
      }
    };

    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, [viewMode]);

  const filteredVouchers = vouchers.filter(v => 
    v.voucherNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
    v.type.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const [quickLedgerData, setQuickLedgerData] = useState<Partial<Ledger>>({
    name: '',
    group: 'Current Assets',
    openingBalance: 0,
    currentBalance: 0
  });

  const [quickProductData, setQuickProductData] = useState<Partial<Product>>({
    name: '',
    stockGroup: 'Primary',
    hsnCode: '',
    unit: 'Pcs',
    openingStock: 0,
    stockQuantity: 0,
    purchasePrice: 0,
    salesPrice: 0,
    gstRate: 18,
    decimalPlaces: 0
  });

  const mergedUnitOptions = useMemo(() => {
    const map = new Map<string, { symbol: string; formalName: string; decimalPlaces: number }>();
    DEFAULT_UNIT_OPTIONS.forEach(u => {
      map.set(u.symbol.toLowerCase(), u);
    });
    units.forEach(u => {
      if (u.symbol?.trim()) {
        map.set(u.symbol.trim().toLowerCase(), {
          symbol: u.symbol.trim(),
          formalName: u.formalName?.trim() || u.symbol.trim(),
          decimalPlaces: Number(u.decimalPlaces) || 0
        });
      }
    });
    if (quickProductData.unit?.trim() && !map.has(quickProductData.unit.trim().toLowerCase())) {
      map.set(quickProductData.unit.trim().toLowerCase(), {
        symbol: quickProductData.unit.trim(),
        formalName: quickProductData.unit.trim(),
        decimalPlaces: Number(quickProductData.decimalPlaces) || 0
      });
    }
    return Array.from(map.values());
  }, [units, quickProductData.unit, quickProductData.decimalPlaces]);

  const [formData, setFormData] = useState<Partial<Voucher>>({
    type: 'Sales',
    mode: 'Invoice',
    status: 'Regular',
    date: workingDate || getLocalDateString(),
    voucherNumber: '',
    ledgerId: '',
    salesPurchaseLedgerId: '',
    debitLedgerId: '',
    creditLedgerId: '',
    amount: 0,
    gstRate: 18,
    withTax: true,
    cgst: 0,
    sgst: 0,
    utgst: 0,
    igst: 0,
    useUtgst: isUnionTerritoryState(activeCompany?.state),
    taxInclusive: false,
    priceListId: '',
    priceLevel: '',
    totalAmount: 0,
    narration: '',
    items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }],
    isInterState: false
  } as any);

  const getNextVoucherNumber = useCallback((type: string) => {
    const typeVouchers = vouchers.filter(v => v.type === type);
    const settings = activeCompany?.voucherSettings?.[type] || { startingNumber: 1, padding: 0, prefix: '', suffix: '' };
    
    let nextNum = settings.startingNumber || 1;
    
    if (typeVouchers.length > 0) {
      const numbers = typeVouchers
        .map(v => {
          let numStr = v.voucherNumber;
          if (settings.prefix && numStr.startsWith(settings.prefix)) {
            numStr = numStr.substring(settings.prefix.length);
          }
          if (settings.suffix && numStr.endsWith(settings.suffix)) {
            numStr = numStr.substring(0, numStr.length - settings.suffix.length);
          }
          const num = parseInt(numStr);
          return isNaN(num) ? 0 : num;
        })
        .filter(n => n > 0);
      
      if (numbers.length > 0) {
        nextNum = Math.max(...numbers) + 1;
      }
    }

    let finalNum = nextNum.toString();
    if (settings.padding && settings.padding > 0) {
      finalNum = finalNum.padStart(settings.padding, '0');
    }
    
    return `${settings.prefix || ''}${finalNum}${settings.suffix || ''}`;
  }, [vouchers, activeCompany?.voucherSettings]);

  const applyVoucherType = useCallback((targetType: Voucher['type'], seriesKey?: string) => {
    let mode: Voucher['mode'] = 'Normal';
    let defaultItems: any[] = [{ ledgerId: '', amount: 0 }];

    if (targetType === 'Journal' || targetType === 'Memorandum' || targetType === 'Reversing Journal') {
      mode = 'Double Entry';
      defaultItems = [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }];
    } else if (['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out'].includes(targetType)) {
      mode = 'Invoice';
      defaultItems = [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }];
    } else if (targetType === 'Stock Journal') {
      mode = 'Invoice';
      defaultItems = [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0, godownId: '', destinationGodownId: '' }];
    } else if (targetType === 'Physical Stock') {
      mode = 'Invoice';
      defaultItems = [{ productId: '', productName: '', quantity: 0, systemQuantity: 0, rate: 0, amount: 0, godownId: '' }];
    } else if (targetType === 'Manufacturing Journal') {
      mode = 'Invoice';
      defaultItems = [];
    }

    const isPurchase = ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(targetType);
    const isSales = ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(targetType);
    let defaultLedger = '';
    if (isPurchase) {
      const found = ledgers.find(l => {
        const g = (l.group || '').trim().toLowerCase();
        const n = (l.name || '').trim().toLowerCase();
        return g === 'purchase accounts' || g === 'purchase account' || g === 'purchase' || g === 'purchases' || n.includes('purchase');
      });
      if (found) defaultLedger = found.id || '';
    } else if (isSales) {
      const found = ledgers.find(l => {
        const g = (l.group || '').trim().toLowerCase();
        const n = (l.name || '').trim().toLowerCase();
        return g === 'sales accounts' || g === 'sales account' || g === 'sales' || n.includes('sales');
      });
      if (found) defaultLedger = found.id || '';
    }

    setUseRateWiseLedgers(false);
    prevMultiSlabRef.current = false;
    setFormData({
      type: targetType,
      mode,
      status: 'Regular',
      date: workingDate || getLocalDateString(),
      voucherNumber: getNextVoucherNumber(seriesKey || targetType),
      ledgerId: '',
      salesPurchaseLedgerId: ['Stock Journal', 'Manufacturing Journal', 'Physical Stock'].includes(targetType) ? '' : defaultLedger,
      debitLedgerId: '',
      creditLedgerId: '',
      amount: 0,
      taxType: defaultTaxType,
      gstRate: defaultTaxRate,
      withTax: !NON_TAX_VOUCHER_TYPES.includes(targetType) && mode !== 'Double Entry',
      cgst: 0,
      sgst: 0,
      utgst: 0,
      igst: 0,
      useUtgst: defaultUtgstForCompany,
      taxInclusive: false,
      totalAmount: 0,
      narration: '',
      items: defaultItems,
      isInterState: false,
      priceListId: '',
      priceLevel: ''
    } as any);
    setPriceListClearedByUser(false);
    setIsEditing(false);
    setEditingId(null);
    setViewMode('entry');
    setIsOtherVouchersOpen(false);
  }, [getNextVoucherNumber, ledgers, defaultTaxRate, defaultTaxType, workingDate, defaultUtgstForCompany]);

  useEffect(() => {
    if (location.state) {
      const state = location.state as {
        defaultType?: Voucher['type'];
        openOtherVouchers?: boolean;
        viewMode?: 'entry' | 'list';
        openBillScanner?: boolean;
        editVoucherId?: string;
        editVoucherData?: Voucher;
        returnTo?: string;
      };
      if (state.returnTo) {
        setReturnToPath(state.returnTo);
      }
      if (state.editVoucherId) {
        setPendingEditVoucherId(state.editVoucherId);
        if (state.editVoucherData && state.editVoucherData.type !== 'Physical Stock') {
          editingOriginalRef.current = state.editVoucherData;
          setEditingId(state.editVoucherData.id);
          setIsEditing(true);
          const inferredMode =
            state.editVoucherData.mode ||
            (['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Manufacturing Journal', 'Physical Stock'].includes(state.editVoucherData.type)
              ? 'Invoice'
              : state.editVoucherData.type === 'Journal'
                ? 'Double Entry'
                : 'Normal');
          setFormData(
            NON_TAX_VOUCHER_TYPES.includes(state.editVoucherData.type)
              ? { ...state.editVoucherData, mode: inferredMode, withTax: false, cgst: 0, sgst: 0, utgst: 0, igst: 0, vatAmount: 0, tdsAmount: 0, exciseAmount: 0, serviceTaxAmount: 0 }
              : { ...state.editVoucherData, mode: inferredMode }
          );
          setShowExtraColumns(Boolean(
            state.editVoucherData.referenceOrderNo ||
            state.editVoucherData.orderNumber ||
            state.editVoucherData.useSeparateQtyColumns ||
            state.editVoucherData.items?.some((i: any) => i.batchNumber || i.manufacturingDate || i.expiryDate || i.godownId)
          ));
          setViewMode('entry');
          setPendingEditVoucherId(null);
        }
        return;
      }
      if (state.openOtherVouchers) {
        setIsOtherVouchersOpen(true);
        setViewMode('entry');
        setIsEditing(false);
        setEditingId(null);
      } else if (state.defaultType) {
        applyVoucherType(state.defaultType);
      }
      if (state.viewMode) {
        setViewMode(state.viewMode);
      }
      if (state.openBillScanner) {
        setIsBillScannerOpen(true);
      }
    }
  }, [location.key, location.state, applyVoucherType]);

  const [focusTarget, setFocusTarget] = useState<string | null>(null);

  const getTallyFieldSequence = useCallback(() => {
    const seq: string[] = ['voucherNumber', 'referenceOrderNo'];
    if (!['Stock Journal', 'Manufacturing Journal', 'Physical Stock'].includes(formData.type as string) && formData.mode !== 'Double Entry') {
      seq.push('ledgerId');
    }

    if (['Sales Order', 'Purchase Order'].includes(formData.type as string)) {
      seq.push('orderNumber');
    }

    if (formData.mode === 'Invoice' && ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out'].includes(formData.type as string)) {
      seq.push('salesPurchaseLedgerId');
    }

    (formData.items || []).forEach((_, idx) => {
      if (formData.mode === 'Double Entry') {
        seq.push(`item-type-${idx}`);
      }
      seq.push(`item-name-${idx}`);
      if (formData.mode === 'Invoice') {
        seq.push(`item-godown-${idx}`);
        if (formData.type === 'Stock Journal') {
          seq.push(`item-dst-godown-${idx}`);
        }
        seq.push(`item-batch-${idx}`);
        seq.push(`item-mfg-${idx}`);
        seq.push(`item-exp-${idx}`);
        seq.push(`item-actualQty-${idx}`);
        seq.push(`item-billedQty-${idx}`);
        seq.push(`item-quantity-${idx}`);
        seq.push(`item-rate-${idx}`);
        seq.push(`item-discount-${idx}`);
        seq.push(`item-gst-${idx}`);
        seq.push(`item-spLedger-${idx}`);
      }
      seq.push(`item-amount-${idx}`);
    });

    seq.push('narration');
    seq.push('submit');

    // Only keep fields currently rendered in the DOM so hidden columns never trap Enter/Arrow navigation
    return seq.filter((field) => {
      const el = document.querySelector(`[data-tally-field="${field}"]`) as HTMLElement | null;
      return Boolean(el && !(el as HTMLButtonElement).disabled);
    });
  }, [formData.type, formData.mode, formData.items]);

  const advanceFromField = useCallback((fieldName: string, direction: 'next' | 'prev' = 'next') => {
    const seq = getTallyFieldSequence();
    const currIdx = seq.indexOf(fieldName);
    if (currIdx === -1) {
      const currentEl = document.querySelector(`[data-tally-field="${fieldName}"]`) as HTMLElement | null;
      const form = currentEl?.closest('form');
      if (form && currentEl) {
        const navEls = Array.from(
          form.querySelectorAll(
            'input:not([type="hidden"]):not([data-scan-input]), select, textarea, button[data-tally-field], button[type="submit"]'
          )
        ).filter((el) => !(el as HTMLButtonElement).disabled && (el as HTMLElement).offsetParent !== null) as HTMLElement[];
        const domIdx = navEls.indexOf(currentEl);
        if (domIdx !== -1 && navEls.length > 0) {
          const targetIdx = direction === 'next' ? (domIdx + 1) % navEls.length : (domIdx - 1 + navEls.length) % navEls.length;
          const nextEl = navEls[targetIdx];
          nextEl?.focus();
          if (nextEl && (nextEl.tagName === 'INPUT' || nextEl.tagName === 'TEXTAREA')) {
            try { (nextEl as HTMLInputElement).select?.(); } catch {}
          }
        }
      }
      return;
    }

    if (direction === 'next') {
      // Enter on the amount of the last filled item row creates a fresh row & focuses its item picker
      if (fieldName.startsWith('item-amount-')) {
        const itemIdx = parseInt(fieldName.split('-')[2], 10);
        const isLastRow = itemIdx === (formData.items?.length || 0) - 1;
        const currentItem = formData.items?.[itemIdx];
        const hasItemValue = Boolean(currentItem && (formData.mode === 'Invoice' ? currentItem.productId : currentItem.ledgerId));
        if (isLastRow && hasItemValue) {
          addItem();
          setFocusTarget(formData.mode === 'Double Entry' ? `item-type-${itemIdx + 1}` : `item-name-${itemIdx + 1}`);
          return;
        }
      }

      const nextField = seq[currIdx + 1];
      if (nextField) {
        focusFieldElement(nextField);
      }
    } else {
      const prevField = seq[currIdx - 1];
      if (prevField) {
        focusFieldElement(prevField);
      }
    }
  }, [getTallyFieldSequence, focusFieldElement, formData.items, formData.mode]);

  useEffect(() => {
    if (focusTarget) {
      const timer = setTimeout(() => {
        if (focusFieldElement(focusTarget)) {
          setFocusTarget(null);
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [formData.items?.length, focusTarget, focusFieldElement]);

  // Calculate totals whenever items or tax settings change
  useEffect(() => {
    let rawSubtotal = 0;
    if (formData.mode === 'Double Entry') {
      rawSubtotal = (formData.items || [])
        .filter(item => item.type === 'Dr')
        .reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    } else {
      rawSubtotal = (formData.items || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    }

    let subtotal = rawSubtotal;
    let cgst = 0;
    let sgst = 0;
    let utgst = 0;
    let igst = 0;
    let vatAmount = 0;
    let tdsAmount = 0;
    let exciseAmount = 0;
    let serviceTaxAmount = 0;
    let isMultiGst = false;

    const rate = Number(formData.gstRate) === 0 ? 0 : (formData.gstRate !== undefined && (formData.gstRate as any) !== '' ? Number(formData.gstRate) : defaultTaxRate);
    const taxType = formData.taxType || defaultTaxType;
    const isInclusive = Boolean(formData.taxInclusive);
    const useUtgst = Boolean(formData.useUtgst);

    if (activeCompany?.enableGst !== false && formData.withTax && formData.mode !== 'Double Entry' && !NON_TAX_VOUCHER_TYPES.includes(formData.type as string)) {
      const isItemGstEligible =
        taxType === 'GST' &&
        formData.mode === 'Invoice' &&
        !['Stock Journal', 'Physical Stock', 'Manufacturing Journal'].includes(formData.type as string);

      if (isItemGstEligible) {
        const items = formData.items || [];
        const activeRates = new Set<number>();
        let taxableSum = 0;
        items.forEach((item: any) => {
          const rawItemAmt = Number(item.amount) || 0;
          const itemRate =
            item.gstRate !== undefined && item.gstRate !== '' && item.gstRate !== null
              ? Number(item.gstRate)
              : rate;
          if (item.productId || rawItemAmt > 0) {
            activeRates.add(itemRate);
          }
          const taxableAmt = isInclusive && itemRate > 0
            ? Number((rawItemAmt / (1 + itemRate / 100)).toFixed(2))
            : rawItemAmt;
          const itemTax = isInclusive && itemRate > 0
            ? Number((rawItemAmt - taxableAmt).toFixed(2))
            : Number(((taxableAmt * itemRate) / 100).toFixed(2));
          taxableSum += taxableAmt;
          if (formData.isInterState) {
            igst += itemTax;
          } else {
            const firstHalf = Number((itemTax / 2).toFixed(2));
            const secondHalf = Number((itemTax - firstHalf).toFixed(2));
            cgst += firstHalf;
            if (useUtgst) {
              utgst += secondHalf;
            } else {
              sgst += secondHalf;
            }
          }
        });
        subtotal = Number(taxableSum.toFixed(2));
        cgst = Number(cgst.toFixed(2));
        sgst = Number(sgst.toFixed(2));
        utgst = Number(utgst.toFixed(2));
        igst = Number(igst.toFixed(2));
        isMultiGst = activeRates.size > 1;
      } else if (taxType === 'GST') {
        const taxableAmt = isInclusive && rate > 0 ? Number((rawSubtotal / (1 + rate / 100)).toFixed(2)) : rawSubtotal;
        const gstTotal = isInclusive && rate > 0 ? Number((rawSubtotal - taxableAmt).toFixed(2)) : Number(((taxableAmt * rate) / 100).toFixed(2));
        subtotal = taxableAmt;
        if (formData.isInterState) {
          igst = gstTotal;
        } else {
          cgst = Number((gstTotal / 2).toFixed(2));
          const secondHalf = Number((gstTotal - cgst).toFixed(2));
          if (useUtgst) {
            utgst = secondHalf;
          } else {
            sgst = secondHalf;
          }
        }
      } else if (taxType === 'VAT' || taxType === 'Sales Tax' || taxType === 'Tax') {
        if (isInclusive && rate > 0) {
          subtotal = Number((rawSubtotal / (1 + rate / 100)).toFixed(2));
          vatAmount = Number((rawSubtotal - subtotal).toFixed(2));
        } else {
          vatAmount = Number(((rawSubtotal * rate) / 100).toFixed(2));
        }
      } else if (taxType === 'TDS') {
        tdsAmount = Number(((rawSubtotal * rate) / 100).toFixed(2));
      } else if (taxType === 'Excise') {
        exciseAmount = Number(((rawSubtotal * rate) / 100).toFixed(2));
      } else if (taxType === 'Service Tax') {
        serviceTaxAmount = Number(((rawSubtotal * rate) / 100).toFixed(2));
      }
    }

    const totalAmount = Number((subtotal + cgst + sgst + utgst + igst + vatAmount - tdsAmount + exciseAmount + serviceTaxAmount).toFixed(2));

    setFormData(prev => {
      if (
        prev.totalAmount === totalAmount && 
        prev.cgst === cgst && 
        prev.sgst === sgst && 
        (prev.utgst || 0) === utgst &&
        prev.igst === igst && 
        prev.vatAmount === vatAmount &&
        prev.tdsAmount === tdsAmount &&
        prev.exciseAmount === exciseAmount &&
        prev.serviceTaxAmount === serviceTaxAmount &&
        prev.amount === subtotal &&
        prev.taxType === taxType &&
        Boolean(prev.isMultiGst) === isMultiGst
      ) {
        return prev;
      }
      return {
        ...prev,
        amount: subtotal,
        cgst,
        sgst,
        utgst,
        igst,
        vatAmount,
        tdsAmount,
        exciseAmount,
        serviceTaxAmount,
        totalAmount,
        taxType,
        isMultiGst
      };
    });
  }, [formData.items, formData.withTax, formData.isInterState, formData.useUtgst, formData.taxInclusive, formData.gstRate, formData.mode, formData.taxType, formData.type, activeCompany?.enableGst, defaultTaxRate, defaultTaxType]);

  // Auto-generate voucher number when type changes
  useEffect(() => {
    if (!isEditing && viewMode === 'entry') {
      const nextNum = getNextVoucherNumber(formData.type || 'Sales');
      if (formData.voucherNumber !== nextNum) {
        setFormData(prev => ({ ...prev, voucherNumber: nextNum }));
      }
    }
  }, [formData.type, viewMode, isEditing, vouchers]);

  const handleEdit = React.useCallback((voucher: Voucher) => {
    editingOriginalRef.current = voucher;
    setEditingId(voucher.id);
    setIsEditing(true);
    const inferredMode: Voucher['mode'] =
      voucher.mode ||
      (['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Manufacturing Journal', 'Physical Stock'].includes(voucher.type)
        ? 'Invoice'
        : voucher.type === 'Journal'
          ? 'Double Entry'
          : 'Normal');
    if (voucher.type === 'Physical Stock' && voucher.items) {
      const otherVouchers = vouchers.filter(v => v.id !== voucher.id);
      const godownEnabled = activeCompany?.enableGodowns !== false;
      const updatedItems = voucher.items.map((it: any) => {
        const prod = products.find(p => p.id === it.productId);
        if (!prod) return it;
        const bookQty = godownEnabled
          ? calculateGodownStock(prod.id!, it.godownId || 'Main Location', otherVouchers, prod.openingStock || 0, godowns)
          : (calculateProductStocks(products, otherVouchers, godowns)[prod.id!] ?? (Number(prod.stockQuantity) || 0));
        return { ...it, systemQuantity: bookQty };
      });
      setFormData({ ...voucher, mode: inferredMode, items: updatedItems });
    } else {
      setFormData(
        NON_TAX_VOUCHER_TYPES.includes(voucher.type)
          ? { ...voucher, mode: inferredMode, withTax: false, cgst: 0, sgst: 0, utgst: 0, igst: 0, vatAmount: 0, tdsAmount: 0, exciseAmount: 0, serviceTaxAmount: 0 }
          : { ...voucher, mode: inferredMode }
      );
    }
    setShowExtraColumns(Boolean(
      voucher.referenceOrderNo ||
      voucher.orderNumber ||
      voucher.useSeparateQtyColumns ||
      voucher.items?.some((i: any) => i.batchNumber || i.manufacturingDate || i.expiryDate || i.godownId)
    ));
    const hasPerItemSpLedger = Boolean(
      ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return'].includes(voucher.type) &&
      voucher.items?.some((i: any) => !!i.ledgerId)
    );
    setUseRateWiseLedgers(hasPerItemSpLedger);
    prevMultiSlabRef.current = Boolean(voucher.isMultiGst);
    setViewMode('entry');
  }, [vouchers, products, godowns, activeCompany?.enableGodowns]);

  useEffect(() => {
    if (pendingEditVoucherId && vouchers.length > 0) {
      const found = vouchers.find(v => v.id === pendingEditVoucherId);
      if (found) {
        handleEdit(found);
        setPendingEditVoucherId(null);
      }
    }
  }, [pendingEditVoucherId, vouchers, handleEdit]);

  const handleDelete = React.useCallback((voucher: Voucher) => {
    console.log('handleDelete called for voucher:', voucher.id);
    setVoucherToDelete(voucher);
    setIsDeleteModalOpen(true);
  }, []);

  // Sync form with selection
  useEffect(() => {
    if (viewMode === 'list' && filteredVouchers[selectedIndex] && isEditing) {
      const voucher = filteredVouchers[selectedIndex];
      setEditingId(voucher.id);
      setFormData(voucher);
    }
  }, [selectedIndex, filteredVouchers, isEditing, viewMode]);

  const handleDeleteVoucher = (voucher: Voucher) => {
    setVoucherToDelete(voucher);
    setIsDeleteModalOpen(true);
  };

  const handleCancelVoucher = async (v: Voucher) => {
    if (!v.id) return;
    if (v.status === 'Cancelled') {
      toast.info("Voucher is already cancelled.");
      return;
    }
    if (window.confirm(`Are you sure you want to CANCEL voucher #${v.voucherNumber}? This sets all amounts to 0, preserves the numbering record, and registers status as Cancelled.`)) {
      try {
        const cancelledVoucher = {
          ...v,
          status: 'Cancelled' as any,
          amount: 0,
          totalAmount: 0,
          cgst: 0,
          sgst: 0,
          utgst: 0,
          igst: 0,
          items: v.items ? v.items.map(item => ({ ...item, amount: 0, quantity: 0, rate: 0 })) : [],
          additionalCharges: v.additionalCharges ? v.additionalCharges.map(charge => ({ ...charge, amount: 0 })) : [],
          narration: `[Cancelled] ${v.narration || ''}`.trim()
        };
        const isLocalStorageMode = isDemoMode() || isElectronEnvironment();
        if (!isLocalStorageMode) {
          // Subtract old balance
          await updateBalances(db, v, -1);
          await updateDoc(doc(db, 'vouchers', v.id), {
            status: 'Cancelled',
            amount: 0,
            totalAmount: 0,
            cgst: 0,
            sgst: 0,
            utgst: 0,
            igst: 0,
            items: cancelledVoucher.items,
            additionalCharges: cancelledVoucher.additionalCharges,
            narration: cancelledVoucher.narration,
            updatedAt: new Date().toISOString()
          } as any);
        } else {
          const cancelledUpdate = {
            status: 'Cancelled',
            amount: 0,
            totalAmount: 0,
            cgst: 0,
            sgst: 0,
            utgst: 0,
            igst: 0,
            items: cancelledVoucher.items,
            additionalCharges: cancelledVoucher.additionalCharges,
            narration: cancelledVoucher.narration,
            updatedAt: new Date().toISOString()
          };
          await dataService.updateDocument('vouchers', v.id, cancelledUpdate as any);
          const nextVouchers = vouchers.map(item => item.id === v.id ? { ...item, ...cancelledUpdate, status: 'Cancelled' as const } : item);
          await syncLocalProductStocks(products, nextVouchers, godowns, (pid, qty) =>
            dataService.updateDocument('products', pid, { stockQuantity: qty })
          );
        }
        await recordVoucherAudit({
          companyId: activeCompany?.id,
          action: 'CANCEL',
          voucherId: v.id!,
          oldVoucher: v,
          newVoucher: cancelledVoucher,
          ledgers,
        });
        toast.success("Voucher cancelled successfully.");
        setIsEditing(false);
        setEditingId(null);
        editingOriginalRef.current = null;
        if (returnToPath) {
          const target = returnToPath;
          setReturnToPath(null);
          navigate(target);
        } else {
          setViewMode('list');
        }
      } catch (err: any) {
        console.error("Error cancelling voucher:", err);
        toast.error("Failed to cancel voucher: " + err.message);
      }
    }
  };

  // Flexible matching for Purchase Ledgers
  const matchingPurchaseLedgers = useMemo(() => {
    return ledgers.filter(l => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      return (
        g === 'purchase accounts' ||
        g === 'purchase account' ||
        g === 'purchase' ||
        g === 'purchases' ||
        g.includes('purchase') ||
        n.includes('purchase')
      );
    });
  }, [ledgers]);

  // Other expense ledgers that can be allocated in Purchase
  const otherExpenseLedgers = useMemo(() => {
    return ledgers.filter(l => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      const isPurchaseMatch = g === 'purchase accounts' || g === 'purchase account' || g === 'purchase' || g === 'purchases' || g.includes('purchase') || n.includes('purchase');
      if (isPurchaseMatch) return false;
      return g === 'direct expenses' || g === 'indirect expenses' || g.includes('expense');
    });
  }, [ledgers]);

  // Flexible matching for Sales Ledgers
  const matchingSalesLedgers = useMemo(() => {
    return ledgers.filter(l => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      return (
        g === 'sales accounts' ||
        g === 'sales account' ||
        g === 'sales' ||
        g.includes('sales') ||
        n.includes('sales')
      );
    });
  }, [ledgers]);

  const otherIncomeLedgers = useMemo(() => {
    return ledgers.filter(l => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      const isSalesMatch = g === 'sales accounts' || g === 'sales account' || g === 'sales' || g.includes('sales') || n.includes('sales');
      if (isSalesMatch) return false;
      return g === 'direct incomes' || g === 'indirect incomes' || g.includes('income');
    });
  }, [ledgers]);

  // 1-Click creation of default Purchase Account
  const handleCreateDefaultPurchaseLedger = async () => {
    if (!activeCompany?.id) return;
    const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
    try {
      const newLedger = {
        name: 'Purchase A/c',
        group: 'Purchase Accounts',
        openingBalance: 0,
        currentBalance: 0,
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const res = await dataService.addDocument('ledgers', newLedger);
      const created = { ...newLedger, id: res.id } as Ledger;
      setLedgers(prev => {
        const exists = prev.some(l => l.id === res.id);
        return exists ? prev : [...prev, created];
      });
      setFormData(prev => ({ ...prev, salesPurchaseLedgerId: res.id }));
      toast.success('Purchase A/c ledger created & selected!');
    } catch (err: any) {
      console.error('Error creating Purchase ledger:', err);
      toast.error('Failed to create Purchase ledger: ' + err.message);
    }
  };

  // 1-Click creation of default Sales Account
  const handleCreateDefaultSalesLedger = async () => {
    if (!activeCompany?.id) return;
    const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
    try {
      const newLedger = {
        name: 'Sales A/c',
        group: 'Sales Accounts',
        openingBalance: 0,
        currentBalance: 0,
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const res = await dataService.addDocument('ledgers', newLedger);
      const created = { ...newLedger, id: res.id } as Ledger;
      setLedgers(prev => {
        const exists = prev.some(l => l.id === res.id);
        return exists ? prev : [...prev, created];
      });
      setFormData(prev => ({ ...prev, salesPurchaseLedgerId: res.id }));
      toast.success('Sales A/c ledger created & selected!');
    } catch (err: any) {
      console.error('Error creating Sales ledger:', err);
      toast.error('Failed to create Sales ledger: ' + err.message);
    }
  };

  const handleSelectPurchaseVoucher = useCallback(() => {
    const pLedger = matchingPurchaseLedgers[0] || ledgers.find(l => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      return g === 'purchase accounts' || g === 'purchase account' || g === 'purchase' || g === 'purchases' || n.includes('purchase');
    });

    setUseRateWiseLedgers(false);
    prevMultiSlabRef.current = false;
    setFormData(prev => ({
      ...prev,
      type: 'Purchase',
      mode: 'Invoice',
      withTax: true,
      useUtgst: defaultUtgstForCompany,
      voucherNumber: getNextVoucherNumber('Purchase'),
      salesPurchaseLedgerId: pLedger ? pLedger.id! : (prev.salesPurchaseLedgerId || ''),
      items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }]
    }));
  }, [matchingPurchaseLedgers, ledgers, getNextVoucherNumber, defaultUtgstForCompany]);

  const handleSelectSalesVoucher = useCallback(() => {
    const sLedger = matchingSalesLedgers[0] || ledgers.find(l => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      return g === 'sales accounts' || g === 'sales account' || g === 'sales' || n.includes('sales');
    });

    setUseRateWiseLedgers(false);
    prevMultiSlabRef.current = false;
    setFormData(prev => ({
      ...prev,
      type: 'Sales',
      mode: 'Invoice',
      withTax: true,
      useUtgst: defaultUtgstForCompany,
      voucherNumber: getNextVoucherNumber('Sales'),
      salesPurchaseLedgerId: sLedger ? sLedger.id! : (prev.salesPurchaseLedgerId || ''),
      items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }]
    }));
  }, [matchingSalesLedgers, ledgers, getNextVoucherNumber, defaultUtgstForCompany]);

  // Auto-select purchase/sales ledger if not set yet
  useEffect(() => {
    const isPurchase = ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(formData.type as string);
    if (isPurchase && !formData.salesPurchaseLedgerId && matchingPurchaseLedgers.length > 0) {
      setFormData(prev => ({
        ...prev,
        salesPurchaseLedgerId: matchingPurchaseLedgers[0].id!
      }));
    }
    const isSales = ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(formData.type as string);
    if (isSales && !formData.salesPurchaseLedgerId && matchingSalesLedgers.length > 0) {
      setFormData(prev => ({
        ...prev,
        salesPurchaseLedgerId: matchingSalesLedgers[0].id!
      }));
    }
  }, [formData.type, matchingPurchaseLedgers, matchingSalesLedgers, formData.salesPurchaseLedgerId]);

  const getShortcutItems = () => {
    return [
      { key: 'F2', label: 'Date' },
      { key: 'F4', label: 'Contra' },
      { key: 'F5', label: 'Payment' },
      { key: 'F6', label: 'Receipt' },
      { key: 'F7', label: 'Journal' },
      { key: 'F8', label: 'Sales' },
      { key: 'F9', label: 'Purchase' },
      { key: 'Alt+F5', label: 'Debit Note' },
      { key: 'Alt+F6', label: 'Credit Note' },
      { key: 'Ctrl+A', label: 'Accept' },
      { key: 'Esc', label: 'Quit' }
    ];
  };

  const confirmDelete = React.useCallback(async () => {
    if (!voucherToDelete) {
      console.warn('confirmDelete called but voucherToDelete is null');
      return;
    }

    console.log('confirmDelete initiated for voucher:', voucherToDelete.id);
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
        // Reverse balances
        await updateBalances(db, voucherToDelete, -1);
        // Delete document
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
      console.log('Voucher document deleted successfully');
      setIsDeleteModalOpen(false);
      setVoucherToDelete(null);
      setIsEditing(false);
      setEditingId(null);
      editingOriginalRef.current = null;
      toast.success('Voucher deleted successfully');
      if (returnToPath) {
        const target = returnToPath;
        setReturnToPath(null);
        navigate(target);
      }
    } catch (error: any) {
      console.error('Error deleting voucher:', error);
      if (error.code === 'permission-denied' || error.message?.includes('permission')) {
        const errInfo = {
          error: error.message,
          operationType: 'delete',
          path: `vouchers/${voucherToDelete.id}`,
          authInfo: {
            userId: auth.currentUser?.uid,
            email: auth.currentUser?.email,
          }
        };
        console.error('Firestore Permission Error:', JSON.stringify(errInfo));
        toast.error('Permission denied: You cannot delete this voucher');
      } else {
        toast.error('Failed to delete voucher: ' + (error.message || 'Unknown error'));
      }
    }
  }, [voucherToDelete, vouchers, products, godowns, stockGroups, returnToPath, navigate]);

  // Fetch data
  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribeV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (fetchedVouchers) => {
        fetchedVouchers.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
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
        ) return;
        console.error('Error fetching vouchers:', error);
        if (error.code === 'failed-precondition' && error.message.includes('index')) {
          const match = error.message.match(/https:\/\/console\.firebase\.google\.com[^\s]*/);
          if (match) {
            setError(`A database index is missing. [Click here to create it](${match[0]})`);
          } else {
            setError('A database index is missing. Please check the browser console for the setup link.');
          }
        } else {
          setError(error.message || 'Failed to load vouchers. Please try again.');
        }
      }
    );

    const unsubscribeL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (fetchedLedgers) => {
        setLedgers(fetchedLedgers);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Error fetching ledgers:', error);
      }
    );

    const unsubscribeP = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (pData) => {
        console.log('Vouchers: Products loaded:', pData.length);
        setProducts(pData);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Error fetching products:', error);
      }
    );

    const unsubscribeG = dataService.onSnapshotCollection<Godown>(
      'godowns',
      conditions,
      (fetchedGodowns) => {
        setGodowns(fetchedGodowns);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribeCC = dataService.onSnapshotCollection<CostCenter>(
      'costCenters',
      conditions,
      (fetchedCC) => {
        setCostCenters(fetchedCC);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribeCategories = dataService.onSnapshotCollection<CostCategory>(
      'costCategories',
      conditions,
      (fetchedCat) => {
        setCostCategories(fetchedCat);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribeT = dataService.onSnapshotCollection<VoucherTemplate>(
      'voucher_templates',
      conditions,
      (fetchedTemplates) => {
        setTemplates(fetchedTemplates);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribeU = dataService.onSnapshotCollection<UnitMaster>(
      'units',
      conditions,
      (fetchedUnits) => {
        setUnits(fetchedUnits || []);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribeSG = dataService.onSnapshotCollection<any>(
      'stockGroups',
      conditions,
      (fetchedSG) => {
        setStockGroups(fetchedSG || []);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribePL = dataService.onSnapshotCollection<PriceList>(
      'priceLists',
      conditions,
      (fetchedPL) => {
        setPriceLists(fetchedPL || []);
      },
      () => {}
    );

    return () => {
      unsubscribeV();
      unsubscribeL();
      unsubscribeP();
      unsubscribeG();
      unsubscribeCC();
      unsubscribeCategories();
      unsubscribeT();
      unsubscribeU();
      unsubscribeSG();
      unsubscribePL();
    };
  }, [activeCompany?.id]);

  const applicablePriceLists = useMemo(
    () => getApplicablePriceLists(priceLists, formData.type as string),
    [priceLists, formData.type]
  );

  const selectedPartyLedger = useMemo(
    () => ledgers.find((l) => l.id === formData.ledgerId) || null,
    [ledgers, formData.ledgerId]
  );

  const activePriceList = useMemo(
    () =>
      getActivePriceListForVoucher(
        priceLists,
        formData.priceListId || null,
        selectedPartyLedger,
        formData.type as string,
        priceListClearedByUser
      ),
    [priceLists, formData.priceListId, selectedPartyLedger, formData.type, priceListClearedByUser]
  );

  useEffect(() => {
    activePriceListRef.current = activePriceList;
  }, [activePriceList]);

  const handleSelectPriceList = (nextId: string) => {
    const isSalesSide = isSalesSideVoucherType(formData.type as string);
    const useSeparate = Boolean(formData.useSeparateQtyColumns || activeCompany?.useSeparateQtyColumns) && formData.type !== 'Physical Stock';
    if (!nextId) {
      setPriceListClearedByUser(true);
      setFormData((prev) => ({
        ...prev,
        priceListId: '',
        priceLevel: '',
        items: applyPriceListToVoucherItems(prev.items || [], null, products, isSalesSide, useSeparate),
      }));
      return;
    }
    const chosen = applicablePriceLists.find((pl) => pl.id === nextId) || null;
    setPriceListClearedByUser(false);
    setFormData((prev) => ({
      ...prev,
      priceListId: chosen?.id || '',
      priceLevel: chosen?.name || '',
      items: applyPriceListToVoucherItems(prev.items || [], chosen, products, isSalesSide, useSeparate),
    }));
  };

  const handlePartyLedgerChange = (nextLedgerId: string) => {
    const party = ledgers.find((l) => l.id === nextLedgerId) || null;
    const isSupported = isPriceListSupportedVoucherType(formData.type as string) && formData.mode === 'Invoice';
    if (!isSupported) {
      setFormData((prev) => ({ ...prev, ledgerId: nextLedgerId }));
      return;
    }
    const isSalesSide = isSalesSideVoucherType(formData.type as string);
    const useSeparate = Boolean(formData.useSeparateQtyColumns || activeCompany?.useSeparateQtyColumns) && formData.type !== 'Physical Stock';
    const partyPl = getActivePriceListForVoucher(priceLists, null, party, formData.type as string, false);
    const hasCustomPriceLevel = Boolean(party?.priceListId || party?.priceLevel);
    setPriceListClearedByUser(false);
    setFormData((prev) => {
      const hasPricedRows = (prev.items || []).some((it) => Boolean(it.productId));
      return {
        ...prev,
        ledgerId: nextLedgerId,
        priceListId: hasCustomPriceLevel ? (partyPl?.id || '') : (prev.priceListId || ''),
        priceLevel: hasCustomPriceLevel ? (partyPl?.name || '') : (prev.priceLevel || ''),
        ...(hasCustomPriceLevel && hasPricedRows
          ? { items: applyPriceListToVoucherItems(prev.items || [], partyPl, products, isSalesSide, useSeparate) }
          : {}),
      };
    });
  };

  const openAltCCreator = useCallback(() => {
    if (document.querySelector('[data-global-modal="true"]')) return;
    if (viewMode !== 'entry') return;
    if (
      isQuickLedgerModalOpen ||
      isQuickProductModalOpen ||
      isDeleteModalOpen ||
      showPrintPreview ||
      isOtherVouchersOpen ||
      isCameraScannerOpen ||
      isBillScannerOpen ||
      isBankScannerOpen ||
      auditModalVoucher
    ) {
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    const isScanFocused = Boolean(activeEl?.hasAttribute?.('data-scan-input'));
    const fieldAttr =
      activeEl?.getAttribute('data-tally-field') ||
      activeEl?.closest('[data-tally-field]')?.getAttribute('data-tally-field') ||
      '';

    if ((fieldAttr.startsWith('item-') || isScanFocused) && formData.mode === 'Invoice') {
      const parsedIdx = fieldAttr.startsWith('item-') ? parseInt(fieldAttr.split('-')[2], 10) : NaN;
      const itemsArr = formData.items || [];
      const fallbackIdx = Math.max(0, itemsArr.findIndex((it: any) => !it.productId));
      const targetIdx = Number.isFinite(parsedIdx) ? parsedIdx : (itemsArr.length > 0 ? fallbackIdx : 0);
      setQuickProductTargetIndex(targetIdx);
      postQuickModalFocusRef.current = `item-quantity-${targetIdx}`;
      setQuickProductData({
        name: '',
        stockGroup: 'Primary',
        hsnCode: '',
        unit: 'Pcs',
        openingStock: 0,
        stockQuantity: 0,
        purchasePrice: 0,
        salesPrice: 0,
        gstRate: 18,
        decimalPlaces: 0
      });
      setIsQuickProductModalOpen(true);
      return;
    }

    if (fieldAttr.startsWith('item-') && formData.mode !== 'Invoice') {
      const parsedIdx = parseInt(fieldAttr.split('-')[2], 10);
      const targetIdx = Number.isFinite(parsedIdx) ? parsedIdx : 0;
      setQuickLedgerTarget(null);
      setQuickLedgerTargetIndex(targetIdx);
      postQuickModalFocusRef.current = `item-amount-${targetIdx}`;
      setQuickLedgerData({ name: '', group: 'Current Assets', openingBalance: 0, currentBalance: 0 });
      setIsQuickLedgerModalOpen(true);
      return;
    }

    if (fieldAttr === 'salesPurchaseLedgerId') {
      setQuickLedgerTarget('salesPurchaseLedgerId');
      setQuickLedgerTargetIndex(null);
      postQuickModalFocusRef.current = 'item-name-0';
      const isPurchaseSide = ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(formData.type as string);
      setQuickLedgerData({
        name: '',
        group: isPurchaseSide ? 'Purchase Accounts' : 'Sales Accounts',
        openingBalance: 0,
        currentBalance: 0
      });
      setIsQuickLedgerModalOpen(true);
      return;
    }

    setQuickLedgerTarget('ledgerId');
    setQuickLedgerTargetIndex(null);
    postQuickModalFocusRef.current = formData.mode === 'Invoice' ? 'salesPurchaseLedgerId' : 'item-name-0';
    setQuickLedgerData({
      name: '',
      group: ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note'].includes(formData.type as string)
        ? 'Sundry Debtors'
        : ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note'].includes(formData.type as string)
          ? 'Sundry Creditors'
          : 'Current Assets',
      openingBalance: 0,
      currentBalance: 0
    });
    setIsQuickLedgerModalOpen(true);
  }, [
    viewMode,
    isQuickLedgerModalOpen,
    isQuickProductModalOpen,
    isDeleteModalOpen,
    showPrintPreview,
    isOtherVouchersOpen,
    isCameraScannerOpen,
    isBillScannerOpen,
    isBankScannerOpen,
    auditModalVoucher,
    formData.mode,
    formData.type,
    formData.items
  ]);

  openAltCCreatorRef.current = openAltCCreator;

  const openCtrlEnterEditor = useCallback((overrideField?: string, overrideId?: string) => {
    if (document.querySelector('[data-global-modal="true"]')) return;
    if (viewMode !== 'entry') return;
    if (
      isQuickLedgerModalOpen ||
      isQuickProductModalOpen ||
      isDeleteModalOpen ||
      showPrintPreview ||
      isOtherVouchersOpen ||
      isCameraScannerOpen ||
      isBillScannerOpen ||
      isBankScannerOpen ||
      auditModalVoucher ||
      isMoreDetailsOpen
    ) {
      return;
    }

    const activeEl = document.activeElement as HTMLElement | null;
    const fieldAttr =
      overrideField ||
      activeEl?.getAttribute('data-tally-field') ||
      activeEl?.closest('[data-tally-field]')?.getAttribute('data-tally-field') ||
      '';

    // 1. Party A/c Name or Cash/Bank Account
    if (fieldAttr === 'ledgerId') {
      const targetId = overrideId !== undefined ? overrideId : (formData.ledgerId || '');
      const ledgerToEdit = ledgers.find((l) => l.id === targetId);
      if (!ledgerToEdit) {
        toast.info('Select a ledger first, or press Alt+C to create a new one');
        return;
      }
      setQuickLedgerTarget('ledgerId');
      setQuickLedgerTargetIndex(null);
      postQuickModalFocusRef.current = 'ledgerId';
      setQuickLedgerData({ ...ledgerToEdit });
      setIsQuickLedgerModalOpen(true);
      return;
    }

    // 2. Sales / Purchase Account Ledger
    if (fieldAttr === 'salesPurchaseLedgerId') {
      const targetId = overrideId !== undefined ? overrideId : (formData.salesPurchaseLedgerId || '');
      const ledgerToEdit = ledgers.find((l) => l.id === targetId);
      if (!ledgerToEdit) {
        toast.info('Select a sales/purchase ledger first, or press Alt+C to create one');
        return;
      }
      setQuickLedgerTarget('salesPurchaseLedgerId');
      setQuickLedgerTargetIndex(null);
      postQuickModalFocusRef.current = 'salesPurchaseLedgerId';
      setQuickLedgerData({ ...ledgerToEdit });
      setIsQuickLedgerModalOpen(true);
      return;
    }

    // 3. Per-item Sales / Purchase Ledger column (if visible)
    if (fieldAttr.startsWith('item-spLedger-')) {
      const parsedIdx = parseInt(fieldAttr.split('-')[2], 10);
      const targetIdx = Number.isFinite(parsedIdx) ? parsedIdx : 0;
      const targetId = overrideId !== undefined ? overrideId : (formData.items?.[targetIdx]?.ledgerId || '');
      const ledgerToEdit = ledgers.find((l) => l.id === targetId);
      if (!ledgerToEdit) {
        toast.info('No rate-wise ledger assigned on this row yet');
        return;
      }
      setQuickLedgerTarget(null);
      setQuickLedgerTargetIndex(targetIdx);
      postQuickModalFocusRef.current = fieldAttr;
      setQuickLedgerData({ ...ledgerToEdit });
      setIsQuickLedgerModalOpen(true);
      return;
    }

    // 4. Invoice Item row -> Edit Stock Item
    if (fieldAttr.startsWith('item-') && formData.mode === 'Invoice') {
      const parsedIdx = parseInt(fieldAttr.split('-')[2], 10);
      const targetIdx = Number.isFinite(parsedIdx) ? parsedIdx : 0;
      const targetId = overrideId !== undefined ? overrideId : (formData.items?.[targetIdx]?.productId || '');
      const productToEdit = products.find((p) => p.id === targetId);
      if (!productToEdit) {
        toast.info('Select a stock item first, or press Alt+C to create a new one');
        return;
      }
      setQuickProductTargetIndex(targetIdx);
      postQuickModalFocusRef.current = fieldAttr || `item-name-${targetIdx}`;
      setIsCreatingStockGroupInline(false);
      setIsCreatingUnitInline(false);
      setQuickProductData({
        ...productToEdit,
        stockGroup: productToEdit.stockGroup || 'Primary',
        unit: productToEdit.unit || 'Pcs',
        openingStock: productToEdit.openingStock ?? productToEdit.stockQuantity ?? 0,
        stockQuantity: productToEdit.stockQuantity ?? productToEdit.openingStock ?? 0,
        gstRate: productToEdit.gstRate ?? 18,
        decimalPlaces: productToEdit.decimalPlaces || 0,
      });
      setIsQuickProductModalOpen(true);
      return;
    }

    // 5. Normal / Double-Entry Particulars row -> Edit Ledger
    if (fieldAttr.startsWith('item-') && formData.mode !== 'Invoice') {
      const parsedIdx = parseInt(fieldAttr.split('-')[2], 10);
      const targetIdx = Number.isFinite(parsedIdx) ? parsedIdx : 0;
      const targetId = overrideId !== undefined ? overrideId : (formData.items?.[targetIdx]?.ledgerId || '');
      const ledgerToEdit = ledgers.find((l) => l.id === targetId);
      if (!ledgerToEdit) {
        toast.info('Select a ledger first, or press Alt+C to create a new one');
        return;
      }
      setQuickLedgerTarget(null);
      setQuickLedgerTargetIndex(targetIdx);
      postQuickModalFocusRef.current = fieldAttr || `item-name-${targetIdx}`;
      setQuickLedgerData({ ...ledgerToEdit });
      setIsQuickLedgerModalOpen(true);
      return;
    }

    // 6. Fallback when focused elsewhere on entry form
    if (formData.ledgerId) {
      const ledgerToEdit = ledgers.find((l) => l.id === formData.ledgerId);
      if (ledgerToEdit) {
        setQuickLedgerTarget('ledgerId');
        setQuickLedgerTargetIndex(null);
        postQuickModalFocusRef.current = 'ledgerId';
        setQuickLedgerData({ ...ledgerToEdit });
        setIsQuickLedgerModalOpen(true);
        return;
      }
    }

    toast.info('Focus a Ledger or Stock Item field and press Ctrl+Enter to edit');
  }, [
    viewMode,
    isQuickLedgerModalOpen,
    isQuickProductModalOpen,
    isDeleteModalOpen,
    showPrintPreview,
    isOtherVouchersOpen,
    isCameraScannerOpen,
    isBillScannerOpen,
    isBankScannerOpen,
    auditModalVoucher,
    isMoreDetailsOpen,
    formData.mode,
    formData.ledgerId,
    formData.salesPurchaseLedgerId,
    formData.items,
    ledgers,
    products
  ]);

  openCtrlEnterEditorRef.current = openCtrlEnterEditor;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;

      // Capture-phase Ctrl+A / Cmd+A: Save voucher or open quick modal from anywhere
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
        const syntheticEvent = { preventDefault: () => {} } as unknown as React.FormEvent;
        if (isQuickLedgerModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          void handleQuickLedgerSubmitRef.current?.(syntheticEvent);
          return;
        }
        if (isQuickProductModalOpen) {
          if (isCreatingUnitInline || isCreatingStockGroupInline) return;
          e.preventDefault();
          e.stopPropagation();
          void handleQuickProductSubmitRef.current?.(syntheticEvent);
          return;
        }
        if (
          viewMode === 'entry' &&
          !isOtherVouchersOpen &&
          !isDeleteModalOpen &&
          !showPrintPreview &&
          !isCameraScannerOpen &&
          !isBillScannerOpen &&
          !isBankScannerOpen &&
          !auditModalVoucher
        ) {
          e.preventDefault();
          e.stopPropagation();
          void handleSubmitRef.current?.(syntheticEvent);
          return;
        }
      }

      // When an EasyPicker dropdown is open, let it handle Arrow/Enter/Esc/Alt+C/Ctrl+A
      if ((e.target as HTMLElement)?.closest('[data-easy-picker-dropdown="true"]')) return;

      if (isOtherVouchersOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setIsOtherVouchersOpen(false);
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedOtherIdx(prev => Math.min(prev + 1, filteredOtherList.length - 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedOtherIdx(prev => Math.max(prev - 1, 0));
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const target = filteredOtherList[selectedOtherIdx];
          if (target) {
            const targetVoucherType = (target.parentType || target.type) as Voucher['type'];
            applyVoucherType(targetVoucherType, target.key || target.type);
            setIsOtherVouchersOpen(false);
            setOtherVoucherSearch('');
            focusEntryStart(100);
          }
          return;
        }
        return;
      }

      if (isDeleteModalOpen || isQuickLedgerModalOpen || isQuickProductModalOpen || showPrintPreview) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (isQuickProductModalOpen && isCreatingStockGroupInline) {
            setIsCreatingStockGroupInline(false);
            return;
          }
          if (isQuickProductModalOpen && isCreatingUnitInline) {
            setIsCreatingUnitInline(false);
            return;
          }
          setIsDeleteModalOpen(false);
          setIsQuickLedgerModalOpen(false);
          setIsQuickProductModalOpen(false);
          setShowPrintPreview(false);
          return;
        }

        if (
          (isQuickLedgerModalOpen || isQuickProductModalOpen) &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp')
        ) {
          const activeEl = (document.activeElement as HTMLElement | null) || (e.target as HTMLElement | null);
          if (activeEl?.closest('[data-inline-creator="true"]')) {
            return;
          }
          const form = activeEl?.closest('form[data-quick-modal-form="true"]') as HTMLFormElement | null;
          if (form && activeEl) {
            if (activeEl.tagName === 'TEXTAREA' && e.key === 'Enter' && e.shiftKey) {
              return;
            }
            if (activeEl.tagName === 'SELECT' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              return;
            }
            if (e.key === 'Enter' && activeEl.tagName === 'BUTTON' && (activeEl as HTMLButtonElement).type === 'submit') {
              return;
            }
            const fields = Array.from(
              form.querySelectorAll(
                'input:not([type="hidden"]), select, textarea, button[type="submit"]'
              )
            ).filter(
              (el) =>
                !(el as HTMLButtonElement).disabled &&
                !(el as HTMLElement).closest('[data-inline-creator="true"]') &&
                (el as HTMLElement).offsetParent !== null
            ) as HTMLElement[];
            const currentIndex = fields.indexOf(activeEl);
            if (currentIndex !== -1 && fields.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const nextIndex =
                e.key === 'ArrowUp'
                  ? (currentIndex - 1 + fields.length) % fields.length
                  : (currentIndex + 1) % fields.length;
              const nextField = fields[nextIndex];
              nextField?.focus();
              if (nextField && nextField.tagName === 'INPUT') {
                try { (nextField as HTMLInputElement).select?.(); } catch {}
              }
            } else if (e.key === 'Enter') {
              e.preventDefault();
            }
          }
        }
        return;
      }

      // Entry Mode: Alt+C (create Ledger or Stock Item) works from ANY field including scan input
      if (viewMode === 'entry' && e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        e.stopPropagation();
        openAltCCreatorRef.current?.();
        return;
      }

      // Entry Mode: Ctrl+Enter (edit selected Ledger or Stock Item inline, Tally style)
      if (
        viewMode === 'entry' &&
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === 'Enter' &&
        !isCameraScannerOpen &&
        !isBillScannerOpen &&
        !isBankScannerOpen &&
        !auditModalVoucher &&
        !isMoreDetailsOpen
      ) {
        e.preventDefault();
        e.stopPropagation();
        openCtrlEnterEditorRef.current?.();
        return;
      }

      // Entry Mode: PageUp / PageDown step through saved vouchers (including last saved entry)
      if (
        viewMode === 'entry' &&
        !isCameraScannerOpen &&
        !isBillScannerOpen &&
        !isBankScannerOpen &&
        !auditModalVoucher &&
        !isMoreDetailsOpen
      ) {
        if (e.key === 'PageUp') {
          e.preventDefault();
          e.stopPropagation();
          handleStepVoucherRef.current?.('prev');
          return;
        }
        if (e.key === 'PageDown') {
          e.preventDefault();
          e.stopPropagation();
          handleStepVoucherRef.current?.('next');
          return;
        }
        if (e.key === 'F3') {
          e.preventDefault();
          e.stopPropagation();
          navigate('/company');
          return;
        }
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'l') {
          e.preventDefault();
          e.stopPropagation();
          const partyEl = document.querySelector('[data-tally-field="ledgerId"]') as HTMLElement | null;
          if (partyEl) {
            partyEl.focus();
            partyEl.click();
          } else {
            navigate('/ledgers');
          }
          return;
        }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'p') {
          e.preventDefault();
          e.stopPropagation();
          saveAndPrintRef.current = true;
          saveAndNewRef.current = false;
          const syntheticEvent = { preventDefault: () => {} } as unknown as React.FormEvent;
          void handleSubmitRef.current?.(syntheticEvent);
          return;
        }
      }

      // View Mode Toggling
      if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setViewMode('list');
        return;
      }

      if (viewMode === 'list') {
        if (e.key.toLowerCase() === 'v') {
          e.preventDefault();
          setViewMode('entry');
          setIsEditing(false);
          setEditingId(null);
          setFormData({
            type: 'Sales',
            mode: 'Invoice',
            date: workingDate || getLocalDateString(),
            voucherNumber: getNextVoucherNumber('Sales'),
            ledgerId: '',
            salesPurchaseLedgerId: '',
            debitLedgerId: '',
            creditLedgerId: '',
            amount: 0,
            gstRate: 18,
            withTax: true,
            useUtgst: defaultUtgstForCompany,
            taxInclusive: false,
            narration: '',
            items: [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }]
          } as any);
          return;
        }

        if (e.altKey && e.key.toLowerCase() === 'p') {
          e.preventDefault();
          if (filteredVouchers[selectedIndex]) {
            setPrintingVoucher(filteredVouchers[selectedIndex]);
            setShowPrintPreview(true);
          }
          return;
        }

        if (e.altKey && e.key.toLowerCase() === 'd') {
          e.preventDefault();
          if (filteredVouchers[selectedIndex]) {
            handleDelete(filteredVouchers[selectedIndex]);
          }
          return;
        }

        if (e.altKey && e.key.toLowerCase() === 'x') {
          e.preventDefault();
          if (filteredVouchers[selectedIndex]) {
            handleCancelVoucher(filteredVouchers[selectedIndex]);
          }
          return;
        }

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIndex(prev => Math.min(prev + 1, filteredVouchers.length - 1));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (filteredVouchers[selectedIndex]) {
            handleEdit(filteredVouchers[selectedIndex]);
            setViewMode('entry');
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          if (window.history.length > 1) {
            navigate(-1);
          } else {
            navigate('/');
          }
        }
        return;
      }

      // Entry Mode Shortcuts
      const activeElement = document.activeElement as HTMLElement | null;
      if (activeElement?.hasAttribute?.('data-scan-input') || (e.target as HTMLElement)?.hasAttribute?.('data-scan-input')) {
        return;
      }
      const isFormInput = activeElement &&
        (activeElement.tagName === 'INPUT' || activeElement.tagName === 'SELECT' || activeElement.tagName === 'TEXTAREA' || activeElement.tagName === 'BUTTON') &&
        !activeElement.classList.contains('search-input');

      if (isFormInput) {
        if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          // Preserve Shift+Enter newline in narration textarea
          if (activeElement.tagName === 'TEXTAREA' && e.key === 'Enter' && e.shiftKey) {
            return;
          }

          const tallyField = activeElement.getAttribute('data-tally-field');
          if (tallyField) {
            // Submit button submits on Enter
            if (e.key === 'Enter' && tallyField === 'submit') {
              return;
            }
            // Let EasyPicker trigger buttons handle Enter (open / jump / advance) themselves
            if (e.key === 'Enter' && activeElement.tagName === 'BUTTON') {
              return;
            }
            // Don't hijack Up/Down inside <select> unless Enter is pressed
            if (activeElement.tagName === 'SELECT' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              return;
            }

            e.preventDefault();
            if (e.key === 'Enter' || e.key === 'ArrowDown') {
              if (e.key === 'Enter' && tallyField.startsWith('item-name-')) {
                const itemIdx = parseInt(tallyField.split('-')[2], 10);
                const currentItem = formData.items?.[itemIdx];
                const isFieldEmpty = !currentItem || (formData.mode === 'Invoice' ? !currentItem.productId : !currentItem.ledgerId);
                if (isFieldEmpty) {
                  focusFieldElement('narration');
                  return;
                }
              }
              advanceFromField(tallyField, 'next');
            } else if (e.key === 'ArrowUp') {
              advanceFromField(tallyField, 'prev');
            }
          } else {
            // Don't hijack Up/Down inside <select> so options stay selectable
            if (activeElement.tagName === 'SELECT' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              return;
            }
            // Fallback to simple form navigation
            const form = activeElement.closest('form');
            if (form) {
              const inputs = Array.from(
                form.querySelectorAll(
                  'input:not([type="hidden"]):not([data-scan-input]), select, textarea, button[data-tally-field], button[type="submit"]'
                )
              ).filter(
                (el) => !(el as HTMLButtonElement).disabled && (el as HTMLElement).offsetParent !== null
              ) as HTMLElement[];
              const currentIndex = inputs.indexOf(activeElement);

              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                if (e.key === 'Enter' && activeElement.tagName === 'BUTTON' && (activeElement as HTMLButtonElement).type === 'submit') {
                  return;
                }
                e.preventDefault();
                const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % inputs.length;
                const nextEl = inputs[nextIndex];
                nextEl?.focus();
                if (nextEl && (nextEl.tagName === 'INPUT' || nextEl.tagName === 'TEXTAREA')) {
                  try { (nextEl as HTMLInputElement).select?.(); } catch {}
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prevIndex = currentIndex === -1 ? Math.max(0, inputs.length - 1) : (currentIndex - 1 + inputs.length) % inputs.length;
                const prevEl = inputs[prevIndex];
                prevEl?.focus();
                if (prevEl && (prevEl.tagName === 'INPUT' || prevEl.tagName === 'TEXTAREA')) {
                  try { (prevEl as HTMLInputElement).select?.(); } catch {}
                }
              }
            }
          }
        }

        if (e.ctrlKey && e.key === 'F6') {
          e.preventDefault();
          applyVoucherType('Rejection In');
          return;
        }

        if (e.altKey && e.key.toLowerCase() === 'r') {
          e.preventDefault();
          applyVoucherType('Rejection Out');
          return;
        }

        if (e.ctrlKey && e.key === 'F8') {
          e.preventDefault();
          applyVoucherType('Sales Order');
          return;
        }

        if (e.ctrlKey && e.key === 'F9') {
          e.preventDefault();
          applyVoucherType('Purchase Order');
          return;
        }

        if (e.altKey && e.key === 'F8') {
          e.preventDefault();
          applyVoucherType('Delivery Note');
          return;
        }

        if (e.altKey && e.key === 'F9') {
          e.preventDefault();
          applyVoucherType('Receipt Note');
          return;
        }

        if (e.altKey && e.key === 'F7') {
          e.preventDefault();
          applyVoucherType('Stock Journal');
          return;
        }

        if (e.ctrlKey && e.key === 'F7') {
          e.preventDefault();
          applyVoucherType('Physical Stock');
          return;
        }

        if (e.ctrlKey && e.key.toLowerCase() === 'h') {
          e.preventDefault();
          toggleMode();
          return;
        }

        if (e.altKey && e.key.toLowerCase() === 'x') {
          e.preventDefault();
          if (isEditing && editingId) {
            const v = vouchers.find(v => v.id === editingId);
            if (v) handleCancelVoucher(v);
          }
          return;
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          activeElement.blur();
        }
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === 'h' && viewMode === 'entry') {
        e.preventDefault();
        toggleMode();
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (returnToPath) {
          const target = returnToPath;
          setReturnToPath(null);
          navigate(target);
        } else if (window.history.length > 1) {
          navigate(-1);
        } else {
          navigate('/');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [activeCompany?.id, isDeleteModalOpen, isQuickLedgerModalOpen, isQuickProductModalOpen, isCreatingUnitInline, isCreatingStockGroupInline, showPrintPreview, filteredVouchers, selectedIndex, formData, navigate, handleDelete, handleEdit, setPrintingVoucher, setShowPrintPreview, setQuickLedgerTarget, setIsQuickLedgerModalOpen, setIsEditing, setEditingId, setFormData, setSelectedIndex, confirmDelete, vouchers, isEditing, editingId, viewMode, isOtherVouchersOpen, selectedOtherIdx, filteredOtherList, otherVoucherSearch, returnToPath, isCameraScannerOpen, isBillScannerOpen, isBankScannerOpen, auditModalVoucher, isMoreDetailsOpen, advanceFromField, focusFieldElement, focusEntryStart]);

  // Sync active voucher type with right ShortcutBar & listen to global Layout events
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('tally-active-voucher-type', {
      detail: { type: viewMode === 'entry' ? (formData.type || '') : '' }
    }));
  }, [viewMode, formData.type]);

  useEffect(() => {
    return () => {
      window.dispatchEvent(new CustomEvent('tally-active-voucher-type', { detail: { type: '' } }));
    };
  }, []);

  useEffect(() => {
    const onSwitchVoucher = (ev: Event) => {
      const targetType = (ev as CustomEvent<{ type?: Voucher['type'] }>).detail?.type;
      if (!targetType) return;
      setViewMode('entry');
      setIsEditing(false);
      setEditingId(null);
      setIsOtherVouchersOpen(false);
      if (targetType === 'Sales') {
        handleSelectSalesVoucher();
      } else if (targetType === 'Purchase') {
        handleSelectPurchaseVoucher();
      } else {
        applyVoucherType(targetType);
      }
      focusEntryStart(80);
    };

    const onOpenOtherVouchers = () => {
      setViewMode('entry');
      setIsOtherVouchersOpen(true);
    };

    const onWorkingDateChanged = (ev: Event) => {
      const nextDate = (ev as CustomEvent<{ date?: string }>).detail?.date;
      if (!nextDate) return;
      if (!isEditing && viewMode === 'entry') {
        setFormData(prev => ({ ...prev, date: nextDate }));
      }
    };

    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (viewMode !== 'entry') return;
      ev.preventDefault();
      openAltCCreatorRef.current?.();
    };

    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      const syntheticEvent = { preventDefault: () => {} } as unknown as React.FormEvent;

      if (isQuickLedgerModalOpen) {
        ev.preventDefault();
        void handleQuickLedgerSubmitRef.current?.(syntheticEvent);
        return;
      }

      if (isQuickProductModalOpen) {
        if (isCreatingUnitInline || isCreatingStockGroupInline) return;
        ev.preventDefault();
        void handleQuickProductSubmitRef.current?.(syntheticEvent);
        return;
      }

      if (
        viewMode === 'entry' &&
        !isOtherVouchersOpen &&
        !isDeleteModalOpen &&
        !showPrintPreview &&
        !isCameraScannerOpen &&
        !isBillScannerOpen &&
        !isBankScannerOpen &&
        !auditModalVoucher
      ) {
        ev.preventDefault();
        void handleSubmitRef.current?.(syntheticEvent);
      }
    };

    window.addEventListener('tally-switch-voucher', onSwitchVoucher);
    window.addEventListener('tally-open-other-vouchers', onOpenOtherVouchers);
    window.addEventListener('tally-working-date-changed', onWorkingDateChanged);
    window.addEventListener('tally-alt-c', onAltC);
    window.addEventListener('tally-ctrl-a', onCtrlA);

    return () => {
      window.removeEventListener('tally-switch-voucher', onSwitchVoucher);
      window.removeEventListener('tally-open-other-vouchers', onOpenOtherVouchers);
      window.removeEventListener('tally-working-date-changed', onWorkingDateChanged);
      window.removeEventListener('tally-alt-c', onAltC);
      window.removeEventListener('tally-ctrl-a', onCtrlA);
    };
  });

  // Keep latest items snapshot synced for instant scan feedback
  useEffect(() => {
    formItemsRef.current = formData.items || [];
    const hasFilled = (formData.items || []).some((i: any) => Boolean(i.productId));
    if (viewMode !== 'entry' || !hasFilled) {
      setLastScannedFlash(null);
      setHighlightedProductId(null);
    }
  }, [viewMode, formData.items]);

  // Global Hardware Barcode-Wedge Listener (mall USB / Bluetooth scanner gun works anywhere on billing screen)
  useEffect(() => {
    if (viewMode !== 'entry' || (!formData.isPos && formData.mode !== 'Invoice')) return;

    let buffer = '';
    let lastKeyAt = 0;

    const handleHardwareWedge = (e: KeyboardEvent) => {
      if (isCameraScannerOpen || isQuickProductModalOpen || isQuickLedgerModalOpen || isDeleteModalOpen || showPrintPreview) return;
      if (document.querySelector('[data-global-modal="true"]') || document.querySelector('[data-easy-picker-dropdown="true"]')) return;

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = Date.now();
      if (now - lastKeyAt > 90) {
        buffer = '';
      }

      if (e.key === 'Enter') {
        if (buffer.trim().length >= 4 && now - lastKeyAt <= 120) {
          e.preventDefault();
          e.stopPropagation();
          const scanned = buffer.trim();
          buffer = '';
          lastKeyAt = 0;
          const ok = handleBarcodeScanRef.current(scanned, true);
          playScanBeep(ok);
        } else {
          buffer = '';
        }
        return;
      }

      if (e.key.length === 1) {
        buffer += e.key;
        lastKeyAt = now;
      }
    };

    window.addEventListener('keydown', handleHardwareWedge, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleHardwareWedge, { capture: true });
    };
  }, [viewMode, formData.isPos, formData.mode, isCameraScannerOpen, isQuickProductModalOpen, isQuickLedgerModalOpen, isDeleteModalOpen, showPrintPreview]);

  useEffect(() => {
    if (filteredVouchers.length > 0 && selectedIndex >= filteredVouchers.length) {
      setSelectedIndex(filteredVouchers.length - 1);
    } else if (filteredVouchers.length === 0 && selectedIndex !== 0) {
      setSelectedIndex(0);
    }
  }, [filteredVouchers.length, selectedIndex]);

  useEffect(() => {
    if (viewMode === 'list' && !showPrintPreview) {
      const selectedRow = document.getElementById(`row-${selectedIndex}`);
      if (selectedRow) {
        selectedRow.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }, [selectedIndex, viewMode, showPrintPreview]);

  const prevTypeRef = useRef(formData.type);
  useEffect(() => {
    if (viewMode === 'entry' && !isEditing) {
      if (prevTypeRef.current !== formData.type || !formData.voucherNumber) {
        const nextNum = getNextVoucherNumber(formData.type as string);
        setFormData(prev => ({ ...prev, voucherNumber: nextNum }));
      }
      prevTypeRef.current = formData.type;
    }
  }, [viewMode, isEditing, formData.type, vouchers]);

  const calculateGst = (amount: number, rate: number, isInterState: boolean = false, withTax: boolean = true) => {
    if (!withTax) {
      return { cgst: 0, sgst: 0, igst: 0, total: amount };
    }
    const gst = (amount * rate) / 100;
    if (isInterState) {
      return { cgst: 0, sgst: 0, igst: gst, total: amount + gst };
    } else {
      const cgst = gst / 2;
      const sgst = gst / 2;
      return { cgst, sgst, igst: 0, total: amount + gst };
    }
  };


  const handleSaveTemplate = async () => {
    const activeUid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!activeUid || !activeCompany?.id) return;
    const templateName = prompt('Enter a name for this template:');
    if (!templateName) return;

    try {
      const templateData: any = {
        name: templateName,
        type: formData.type,
        mode: formData.mode,
        ledgerId: formData.ledgerId || '',
        salesPurchaseLedgerId: formData.salesPurchaseLedgerId || '',
        debitLedgerId: formData.debitLedgerId || '',
        creditLedgerId: formData.creditLedgerId || '',
        amount: formData.amount || 0,
        gstRate: formData.gstRate || 0,
        withTax: formData.withTax || false,
        narration: formData.narration || '',
        items: formData.items || [],
        companyId: activeCompany.id,
        createdBy: activeUid,
        createdAt: new Date().toISOString()
      };

      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.addDocument('voucher_templates', templateData);
      } else {
        await addDoc(collection(db, 'voucher_templates'), templateData);
      }
      toast.success('Template saved successfully');
    } catch (error) {
      console.error('Error saving template:', error);
      toast.error('Failed to save template');
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    try {
      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.deleteDocument('voucher_templates', templateId);
      } else {
        await deleteDoc(doc(db, 'voucher_templates', templateId));
      }
      toast.success('Template deleted');
    } catch (error) {
      console.error('Error deleting template:', error);
      toast.error('Failed to delete template');
    }
  };

  const handleLoadTemplate = (template: VoucherTemplate) => {
    setFormData(prev => ({
      ...prev,
      type: template.type,
      mode: template.mode,
      ledgerId: template.ledgerId,
      salesPurchaseLedgerId: template.salesPurchaseLedgerId,
      debitLedgerId: template.debitLedgerId,
      creditLedgerId: template.creditLedgerId,
      amount: template.amount,
      gstRate: template.gstRate,
      withTax: NON_TAX_VOUCHER_TYPES.includes(template.type) ? false : template.withTax,
      narration: template.narration,
      items: template.items,
      voucherNumber: getNextVoucherNumber(template.type)
    }));
    toast.success(`Template "${template.name}" loaded`);
  };

  const isBillFulfillingNote = (v: Partial<Voucher>) => {
    if (!v.referenceOrderNo || !['Sales', 'Purchase'].includes(v.type as string)) return false;
    const refVoucher = vouchers.find(prev => 
      (prev.type === 'Delivery Note' || prev.type === 'Receipt Note') && 
      (prev.orderNumber === v.referenceOrderNo || prev.voucherNumber === v.referenceOrderNo || prev.referenceOrderNo === v.referenceOrderNo) &&
      prev.ledgerId === v.ledgerId
    );
    return !!refVoucher;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    const activeUid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!activeUid || !activeCompany?.id) return;

    if (!isAllowedDemoVoucherDate(formData.date)) {
      toast.error('Demo Mode restriction: Voucher date must be the 1st or 2nd of any month.');
      return;
    }

    if (formData.mode === 'Double Entry') {
      const drTotal = (formData.items || []).filter(i => i.type === 'Dr').reduce((s, i) => s + (Number(i.amount) || 0), 0);
      const crTotal = (formData.items || []).filter(i => i.type === 'Cr').reduce((s, i) => s + (Number(i.amount) || 0), 0);
      if (Math.abs(drTotal - crTotal) > 0.01) {
        toast.error(`Debit (${formatCurrency(drTotal)}) and Credit (${formatCurrency(crTotal)}) totals must match!`);
        return;
      }
    }

    if (formData.mode === 'Normal') {
      if (!formData.ledgerId || formData.ledgerId.trim() === '') {
        toast.error('Please select an Account (Cash/Bank) for this transaction.');
        return;
      }
      if (formData.items && formData.items.length > 0) {
        for (const item of formData.items) {
          if (!item.ledgerId || item.ledgerId.trim() === '') {
            toast.error('Please select a valid Particulars / Ledger account for each entry line.');
            return;
          }
        }
      }
    }

    // Validate zero quantity or zero rate for Purchase / Sales if not explicitly enabled
    if (['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Delivery Note', 'Receipt Note', 'Sales Order', 'Purchase Order'].includes(formData.type)) {
      if (!activeCompany?.allowZeroValuedTransactions && !isZeroValueVoucher) {
        const items = formData.items || [];
        if (items.length === 0) {
          toast.error('Please add at least one stock item line.');
          return;
        }
        for (const item of items) {
          const qty = Number(item.quantity) !== undefined ? Number(item.quantity) : Number(item.billedQuantity);
          const rate = Number(item.rate) || 0;
          const amount = Number(item.amount) || 0;

          if (!item.productId || item.productId.trim() === '') {
            toast.error('Please select a valid product for each item line.');
            return;
          }
          if (!qty || qty <= 0) {
            toast.error(`Quantity cannot be zero or empty for item '${item.productName || 'Item'}'. Enable 'Allow Zero-Valued Transactions' in Company Settings if needed.`);
            return;
          }
          if (rate <= 0 && amount <= 0) {
            toast.error(`Rate or amount cannot be zero for item '${item.productName || 'Item'}'. Enable 'Allow Zero-Valued Transactions' in Company Settings if needed.`);
            return;
          }
        }
      }
    }

    // Prevent negative stock on Sales / Delivery Note / Purchase Return
    if (['Sales', 'Delivery Note', 'Sales Order', 'Purchase Return'].includes(formData.type)) {
      const otherVouchers = isEditing && editingId ? vouchers.filter(v => v.id !== editingId) : vouchers;
      const productStocks = calculateProductStocks(products, otherVouchers, godowns);
      const items = formData.items || [];

      for (const item of items) {
        if (!item.productId) continue;
        const prod = products.find(p => p.id === item.productId);
        const prodName = prod?.name || item.productName || 'Item';
        const currentStock = showGodown
          ? calculateGodownStock(item.productId, item.godownId || 'Main Location', otherVouchers, prod?.openingStock || 0, godowns)
          : (productStocks[item.productId] ?? (Number(prod?.stockQuantity) || 0));

        const requiredQty = Number(item.quantity) || Number(item.billedQuantity) || 0;

        if (currentStock <= 0) {
          toast.error(`Cannot process voucher for '${prodName}': Current stock is 0 (Negative stock prevented).`);
          return;
        }
        if (requiredQty > currentStock) {
          toast.error(`Insufficient stock for '${prodName}': Requested (${requiredQty}), Available (${currentStock}).`);
          return;
        }
      }
    }

    isSubmittingRef.current = true;
    try {
      const shouldSkip = isBillFulfillingNote(formData);
      const headerRateVal = Number(formData.gstRate) || 0;
      const isInvoiceGstVoucher =
        Boolean(formData.withTax) &&
        (formData.taxType === 'GST' || !formData.taxType) &&
        (formData.mode === 'Invoice' || formData.mode === 'Normal') &&
        !NON_TAX_VOUCHER_TYPES.includes(formData.type as string) &&
        !['Stock Journal', 'Physical Stock', 'Manufacturing Journal'].includes(formData.type as string);

      const isInclusiveSave = Boolean(formData.taxInclusive);
      const useUtgstSave = Boolean(isInvoiceGstVoucher && !formData.isInterState && formData.useUtgst);
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      let normalizedItems = (formData.items || []).map((item: any) => {
        const rawAmt = Number(item.amount) || 0;
        const itemGstRate =
          item.gstRate !== undefined && item.gstRate !== '' && item.gstRate !== null
            ? Number(item.gstRate)
            : headerRateVal;
        const taxableAmt = isInvoiceGstVoucher && isInclusiveSave && itemGstRate > 0
          ? Number((rawAmt / (1 + itemGstRate / 100)).toFixed(2))
          : rawAmt;
        const itemTax = isInvoiceGstVoucher
          ? (isInclusiveSave && itemGstRate > 0
            ? Number((rawAmt - taxableAmt).toFixed(2))
            : Number(((taxableAmt * itemGstRate) / 100).toFixed(2)))
          : 0;
        const firstHalf = isInvoiceGstVoucher && !formData.isInterState ? Number((itemTax / 2).toFixed(2)) : 0;
        const secondHalf = isInvoiceGstVoucher && !formData.isInterState ? Number((itemTax - firstHalf).toFixed(2)) : 0;
        const itemCgst = firstHalf;
        const itemSgst = !useUtgstSave ? secondHalf : 0;
        const itemUtgst = useUtgstSave ? secondHalf : 0;
        const itemIgst = isInvoiceGstVoucher && formData.isInterState ? itemTax : 0;
        return {
          ...item,
          ...(item.quantity !== undefined ? { quantity: Number(item.quantity) || 0 } : {}),
          ...(item.actualQuantity !== undefined ? { actualQuantity: Number(item.actualQuantity) || 0 } : {}),
          ...(item.billedQuantity !== undefined ? { billedQuantity: Number(item.billedQuantity) || 0 } : {}),
          ...(item.rate !== undefined ? { rate: Number(item.rate) || 0 } : {}),
          ...(item.discount !== undefined ? { discount: Number(item.discount) || 0 } : {}),
          ...(isInvoiceGstVoucher ? { gstRate: itemGstRate, cgst: itemCgst, sgst: itemSgst, utgst: itemUtgst, igst: itemIgst } : {}),
          amount: rawAmt
        };
      });
      const distinctRates = new Set(normalizedItems.map((i: any) => i.gstRate).filter((r: any) => r !== undefined));

      // Resolve or auto-create rate-wise Sales/Purchase ledgers (e.g. "Sales 18%", "Sales 12%")
      const isSpRateType = ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return'].includes(formData.type as string);
      const shouldResolveRateWiseLedgers =
        isInvoiceGstVoucher &&
        formData.mode === 'Invoice' &&
        isSpRateType &&
        (useRateWiseLedgers || distinctRates.size > 1 || normalizedItems.some((i: any) => !!i.ledgerId));

      let resolvedHeaderSpLedgerId = formData.salesPurchaseLedgerId || '';
      if (shouldResolveRateWiseLedgers) {
        const isSalesSideSp = ['Sales', 'Credit Note', 'Sales Return'].includes(formData.type as string);
        const targetGroup = isSalesSideSp ? 'Sales Accounts' : 'Purchase Accounts';
        const rateCache = new Map<number, string>();
        const newlyCreatedRateLedgers: Ledger[] = [];
        const localLedgerPool = [...ledgers];

        const updatedRateItems = [];
        for (const it of normalizedItems) {
          const itemRate = Number(it.gstRate) || 0;
          const existingExplicitId = it.ledgerId && !String(it.ledgerId).startsWith('__AUTO_RATE__')
            ? String(it.ledgerId)
            : '';

          let finalLedgerId = existingExplicitId;
          if (!finalLedgerId) {
            if (rateCache.has(itemRate)) {
              finalLedgerId = rateCache.get(itemRate)!;
            } else {
              const matched = findRateMatchedLedger(localLedgerPool, isSalesSideSp, itemRate, activeCompany.id);
              if (matched?.id) {
                finalLedgerId = matched.id;
                rateCache.set(itemRate, finalLedgerId);
              } else {
                const newLedgerName = buildRateLedgerName(isSalesSideSp, itemRate);
                const newLedgerPayload: any = {
                  name: newLedgerName,
                  group: targetGroup,
                  openingBalance: 0,
                  balanceType: isSalesSideSp ? 'Cr' : 'Dr',
                  currentBalance: 0,
                  companyId: activeCompany.id,
                  createdBy: activeUid,
                  createdAt: new Date().toISOString()
                };
                const createdRes = useLocalStore
                  ? await dataService.addDocument('ledgers', newLedgerPayload)
                  : await addDoc(collection(db, 'ledgers'), newLedgerPayload);
                finalLedgerId = createdRes.id;
                const createdLedgerObj = { ...newLedgerPayload, id: finalLedgerId } as Ledger;
                rateCache.set(itemRate, finalLedgerId);
                localLedgerPool.push(createdLedgerObj);
                newlyCreatedRateLedgers.push(createdLedgerObj);
              }
            }
          }
          updatedRateItems.push({ ...it, ledgerId: finalLedgerId });
        }
        normalizedItems = updatedRateItems;
        if (newlyCreatedRateLedgers.length > 0) {
          setLedgers(prev => {
            const seen = new Set(prev.map(l => l.id));
            const additions = newlyCreatedRateLedgers.filter(l => !seen.has(l.id));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        }
        if (normalizedItems[0]?.ledgerId) {
          resolvedHeaderSpLedgerId = normalizedItems[0].ledgerId;
        }
      } else if (isSpRateType && formData.mode === 'Invoice') {
        normalizedItems = normalizedItems.map((it: any) => {
          const { ledgerId: _dropLedger, ...rest } = it;
          return rest;
        });
      }

      const normalizedCharges = (formData.additionalCharges || []).map((c: any) => ({
        ...c,
        amount: Number(c.amount) || 0
      }));
      const voucherData: any = {
        ...formData,
        ...(isSpRateType && formData.mode === 'Invoice' ? { salesPurchaseLedgerId: resolvedHeaderSpLedgerId } : {}),
        items: normalizedItems,
        additionalCharges: normalizedCharges,
        gstRate: headerRateVal,
        useUtgst: useUtgstSave,
        taxInclusive: Boolean(formData.withTax && isInclusiveSave),
        isMultiGst: isInvoiceGstVoucher && distinctRates.size > 1,
        skipStockUpdate: shouldSkip,
        createdBy: activeUid,
        companyId: activeCompany.id,
        updatedAt: new Date().toISOString()
      };

      if (formData.mode === 'Double Entry') {
        const drTotal = (formData.items || []).filter(i => i.type === 'Dr').reduce((s, i) => s + (Number(i.amount) || 0), 0);
        voucherData.amount = drTotal;
        voucherData.totalAmount = drTotal;
        voucherData.cgst = 0;
        voucherData.sgst = 0;
        voucherData.utgst = 0;
        voucherData.igst = 0;
      }

      if (formData.type === 'Stock Journal' || formData.type === 'Physical Stock') {
        const subtotal = normalizedItems.reduce((s: number, i: any) => s + (Number(i.amount) || 0), 0);
        if (formData.type === 'Physical Stock') {
          const otherVouchers = isEditing && editingId ? vouchers.filter(v => v.id !== editingId) : vouchers;
          voucherData.items = normalizedItems.map((it: any) => {
            const prod = products.find(p => p.id === it.productId);
            if (!prod) return it;
            const bookQty = showGodown
              ? calculateGodownStock(prod.id!, it.godownId || 'Main Location', otherVouchers, prod.openingStock || 0, godowns)
              : (calculateProductStocks(products, otherVouchers, godowns)[prod.id!] ?? (Number(prod.stockQuantity) || 0));
            return { ...it, systemQuantity: bookQty };
          });
        }
        voucherData.ledgerId = '';
        voucherData.salesPurchaseLedgerId = '';
        voucherData.withTax = false;
        voucherData.amount = subtotal;
        voucherData.totalAmount = subtotal;
        voucherData.cgst = 0;
        voucherData.sgst = 0;
        voucherData.igst = 0;
        voucherData.vatAmount = 0;
        voucherData.tdsAmount = 0;
        voucherData.exciseAmount = 0;
        voucherData.serviceTaxAmount = 0;
      }

      if (formData.type === 'Manufacturing Journal') {
        const materialCost = (formData.items || []).reduce((s, i) => s + (Number(i.amount) || 0), 0);
        const addChargesTotal = (formData.additionalCharges || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
        voucherData.amount = materialCost + addChargesTotal;
        voucherData.totalAmount = materialCost + addChargesTotal;
        voucherData.cgst = 0;
        voucherData.sgst = 0;
        voucherData.igst = 0;
      }

      if (['Payment', 'Receipt', 'Contra'].includes(formData.type as string)) {
        voucherData.withTax = false;
        voucherData.cgst = 0;
        voucherData.sgst = 0;
        voucherData.igst = 0;
        voucherData.vatAmount = 0;
        voucherData.tdsAmount = 0;
        voucherData.exciseAmount = 0;
        voucherData.serviceTaxAmount = 0;
        voucherData.totalAmount = Number(voucherData.amount) || 0;
      }

      // Recursive cleaner to remove undefined values and top-level id key before saving to Firestore
      const cleanUndefined = (obj: any): any => {
        if (obj === null || obj === undefined) return undefined;
        if (Array.isArray(obj)) {
          return obj
            .map(item => cleanUndefined(item))
            .filter(item => item !== undefined);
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

      const cleanVoucherData = cleanUndefined(voucherData);
      delete cleanVoucherData.id;

      let savedId = '';
      let savedCreatedAt = new Date().toISOString();
      if (isEditing && editingId) {
        const oldVoucherForAudit = vouchers.find(v => v.id === editingId) || editingOriginalRef.current;
        savedCreatedAt = (oldVoucherForAudit as any)?.createdAt || savedCreatedAt;
        if (useLocalStore) {
          await dataService.updateDocument('vouchers', editingId, cleanVoucherData);
          const nextVouchers = vouchers.map(v => v.id === editingId ? { ...v, ...cleanVoucherData, id: editingId } : v);
          await syncLocalProductStocks(products, nextVouchers, godowns, (pid, qty) =>
            dataService.updateDocument('products', pid, { stockQuantity: qty })
          );
        } else {
          // Reverse old balances
          if (oldVoucherForAudit) {
            await updateBalances(db, oldVoucherForAudit, -1);
          }

          // Update voucher
          await updateDoc(doc(db, 'vouchers', editingId), cleanVoucherData);
          await updateBalances(db, { ...cleanVoucherData, id: editingId }, 1);
        }
        savedId = editingId;
        await recordVoucherAudit({
          companyId: activeCompany?.id,
          action: 'EDIT',
          voucherId: savedId,
          oldVoucher: oldVoucherForAudit,
          newVoucher: { ...cleanVoucherData, id: savedId },
          ledgers,
        });
      } else {
        if (useLocalStore) {
          const newVoucherPayload = {
            ...cleanVoucherData,
            createdAt: savedCreatedAt
          };
          const docRef = await dataService.addDocument('vouchers', newVoucherPayload);
          savedId = docRef.id;
          const nextVouchers = [...vouchers, { ...newVoucherPayload, id: docRef.id } as Voucher];
          await syncLocalProductStocks(products, nextVouchers, godowns, (pid, qty) =>
            dataService.updateDocument('products', pid, { stockQuantity: qty })
          );
        } else {
          // Create new voucher
          const docRef = await addDoc(collection(db, 'vouchers'), {
            ...cleanVoucherData,
            createdAt: savedCreatedAt
          });
          await updateBalances(db, { ...cleanVoucherData, id: docRef.id }, 1);
          savedId = docRef.id;
        }
        await recordVoucherAudit({
          companyId: activeCompany?.id,
          action: 'CREATE',
          voucherId: savedId,
          oldVoucher: null,
          newVoucher: { ...cleanVoucherData, id: savedId },
          ledgers,
        });
      }

      const isPosSaved = formData.isPos;
      const shouldPrintAfterSave = Boolean(isPosSaved || saveAndPrintRef.current);
      const shouldStayForNew = Boolean(saveAndNewRef.current);
      saveAndPrintRef.current = false;
      saveAndNewRef.current = false;
      const printedVoucherData = { ...cleanVoucherData, createdAt: savedCreatedAt, id: savedId } as Voucher;
      lastSavedVoucherRef.current = printedVoucherData;
      const wasEditing = isEditing;

      setIsEditing(false);
      setEditingId(null);
      editingOriginalRef.current = null;
      setIsZeroValueVoucher(false);
      if (wasEditing && !shouldPrintAfterSave && !shouldStayForNew) {
        if (returnToPath) {
          const target = returnToPath;
          setReturnToPath(null);
          navigate(target);
        } else {
          setViewMode('list');
        }
      }
      
      // Reset form but keep type and mode
      setUseRateWiseLedgers(false);
      prevMultiSlabRef.current = false;
      setFormData(prev => ({
        type: prev.type,
        mode: prev.mode,
        status: 'Regular',
        date: workingDate || getLocalDateString(),
        voucherNumber: getNextVoucherNumber(prev.type || 'Sales'),
        ledgerId: '',
        salesPurchaseLedgerId: '',
        debitLedgerId: '',
        creditLedgerId: '',
        amount: 0,
        gstRate: defaultTaxRate,
        withTax: !NON_TAX_VOUCHER_TYPES.includes(prev.type as string),
        cgst: 0,
        sgst: 0,
        utgst: 0,
        igst: 0,
        useUtgst: defaultUtgstForCompany,
        taxInclusive: false,
        narration: '',
        items: prev.mode === 'Invoice'
          ? prev.type === 'Stock Journal'
            ? [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0, godownId: '', destinationGodownId: '' }]
            : prev.type === 'Physical Stock'
              ? [{ productId: '', productName: '', quantity: 0, systemQuantity: 0, rate: 0, amount: 0, godownId: '' }]
              : prev.type === 'Manufacturing Journal'
                ? []
                : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }]
          : prev.mode === 'Double Entry'
            ? [{ ledgerId: '', amount: 0, type: 'Dr' }]
            : [{ ledgerId: '', amount: 0 }],
        isInterState: false,
        skipStockUpdate: false,
        referenceOrderNo: '',
        referenceVoucherId: ''
      } as any));
      
      toast.success(wasEditing ? 'Voucher updated successfully' : 'Voucher saved! Press PgUp to view last entry.');
      if (shouldPrintAfterSave) {
        setPrintingVoucher(printedVoucherData);
        setShowPrintPreview(true);
      }
      focusEntryStart(100);
    } catch (error) {
      saveAndPrintRef.current = false;
      console.error('Error saving voucher:', error);
      toast.error('Failed to save voucher');
    } finally {
      isSubmittingRef.current = false;
    }
  };



  const handleQuickLedgerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!uid || !activeCompany?.id) return;

    const trimmedName = quickLedgerData.name?.trim().toLowerCase();
    if (!trimmedName) {
      toast.error('Ledger name cannot be empty');
      return;
    }

    const duplicateExists = ledgers.some(
      l => l.id !== quickLedgerData.id && l.name.trim().toLowerCase() === trimmedName
    );

    if (duplicateExists) {
      toast.error(`A ledger with the name '${quickLedgerData.name}' already exists!`);
      return;
    }

    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (quickLedgerData.id) {
        // Edit existing ledger
        const { id, createdBy, createdAt, ...rawUpdate } = quickLedgerData as any;
        const existingLedger = ledgers.find(l => l.id === id);
        const oldOpening = Number(existingLedger?.openingBalance) || 0;
        const newOpening = Number(quickLedgerData.openingBalance) || 0;
        const resolvedCurrentBalance = existingLedger
          ? (Number(existingLedger.currentBalance) || 0) + (newOpening - oldOpening)
          : newOpening;
        const updateData = {
          ...rawUpdate,
          name: quickLedgerData.name!.trim(),
          openingBalance: newOpening,
          currentBalance: resolvedCurrentBalance,
        };
        if (useLocalStore) {
          await dataService.updateDocument('ledgers', id, updateData);
        } else {
          await updateDoc(doc(db, 'ledgers', id), updateData);
        }

        const updatedLedger = { ...(existingLedger || {}), ...updateData, id } as Ledger;
        setLedgers(prev => prev.map(l => (l.id === id ? updatedLedger : l)));
        
        if (quickLedgerTarget === 'additionalCharge' && quickLedgerTargetIndex !== null) {
          setFormData(prev => {
            const newCharges = [...(prev.additionalCharges || [])];
            if (newCharges[quickLedgerTargetIndex]) {
              newCharges[quickLedgerTargetIndex].ledgerId = id;
            }
            return { ...prev, additionalCharges: newCharges };
          });
        } else if (quickLedgerTargetIndex !== null) {
          updateItem(quickLedgerTargetIndex, 'ledgerId', id);
        } else if (quickLedgerTarget) {
          setFormData(prev => ({
            ...prev,
            [quickLedgerTarget as string]: id,
            ...(quickLedgerTarget === 'ledgerId' ? { ledgerName: updatedLedger.name } : {})
          }));
        }

        setIsQuickLedgerModalOpen(false);
        setQuickLedgerData({ name: '', group: 'Current Assets', openingBalance: 0, currentBalance: 0 });
        setQuickLedgerTarget(null);
        setQuickLedgerTargetIndex(null);
        toast.success('Ledger updated successfully');
        const nextFocus = postQuickModalFocusRef.current;
        postQuickModalFocusRef.current = null;
        if (nextFocus) {
          setTimeout(() => {
            focusFieldElement(nextFocus);
          }, 80);
        }
      } else {
        // Create new ledger
        const payload = {
          ...quickLedgerData,
          createdBy: uid,
          companyId: activeCompany.id,
          createdAt: new Date().toISOString()
        };
        const docRef = useLocalStore
          ? await dataService.addDocument('ledgers', payload)
          : await addDoc(collection(db, 'ledgers'), payload);
        const createdLedger = {
          ...payload,
          id: docRef.id,
        } as Ledger;
        setLedgers(prev => {
          const exists = prev.some(l => l.id === docRef.id);
          return exists ? prev : [...prev, createdLedger];
        });
        
        if (quickLedgerTarget === 'additionalCharge' && quickLedgerTargetIndex !== null) {
          setFormData(prev => {
            const newCharges = [...(prev.additionalCharges || [])];
            if (newCharges[quickLedgerTargetIndex]) {
              newCharges[quickLedgerTargetIndex].ledgerId = docRef.id;
            }
            return { ...prev, additionalCharges: newCharges };
          });
        } else if (quickLedgerTargetIndex !== null) {
          updateItem(quickLedgerTargetIndex, 'ledgerId', docRef.id);
        } else if (quickLedgerTarget) {
          setFormData(prev => ({ ...prev, [quickLedgerTarget as string]: docRef.id }));
        }
        
        setIsQuickLedgerModalOpen(false);
        setQuickLedgerData({ name: '', group: 'Current Assets', openingBalance: 0, currentBalance: 0 });
        setQuickLedgerTarget(null);
        setQuickLedgerTargetIndex(null);
        toast.success('Ledger created successfully');
        const nextFocus = postQuickModalFocusRef.current;
        postQuickModalFocusRef.current = null;
        if (nextFocus) {
          setTimeout(() => {
            if (!focusFieldElement(nextFocus)) {
              focusEntryStart(40);
            }
          }, 80);
        }
      }
    } catch (error) {
      console.error('Error saving ledger:', error);
      toast.error('Failed to save ledger');
    }
  };

  const handleQuickProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany?.id) return;
    const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';

    const trimmedName = quickProductData.name?.trim().toLowerCase();
    if (!trimmedName) {
      toast.error('Product name cannot be empty');
      return;
    }

    const duplicateExists = products.some(
      p => p.id !== quickProductData.id && p.name.trim().toLowerCase() === trimmedName
    );

    if (duplicateExists) {
      toast.error(`A stock item with the name '${quickProductData.name}' already exists!`);
      return;
    }

    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (quickProductData.id) {
        const { id, createdBy, createdAt, ...rawUpdate } = quickProductData as any;
        const existingProd = products.find(p => p.id === id);
        const oldOpening = Number(existingProd?.openingStock) || 0;
        const newOpening = Number(quickProductData.openingStock) || 0;
        const resolvedStockQty = existingProd
          ? Math.max(0, (Number(existingProd.stockQuantity) || 0) + (newOpening - oldOpening))
          : newOpening;
        const updateData = {
          ...rawUpdate,
          name: quickProductData.name!.trim(),
          stockGroup: quickProductData.stockGroup || 'Primary',
          openingStock: newOpening,
          stockQuantity: resolvedStockQty,
          purchasePrice: Number(quickProductData.purchasePrice) || 0,
          salesPrice: Number(quickProductData.salesPrice) || 0,
          gstRate: Number(quickProductData.gstRate) || 0,
          decimalPlaces: quickProductData.decimalPlaces || 0,
        };
        if (useLocalStore) {
          await dataService.updateDocument('products', id, updateData);
        } else {
          await updateDoc(doc(db, 'products', id), updateData);
        }
        const updatedProd = { ...(existingProd || {}), ...updateData, id } as Product;
        setProducts(prev => prev.map(p => (p.id === id ? updatedProd : p)));

        const isSalesSide = isSalesSideVoucherType(formData.type as string);
        setFormData(prev => ({
          ...prev,
          items: (prev.items || []).map((row, idx) => {
            if (row.productId !== id) return row;
            const qty = row.quantity !== undefined ? Number(row.quantity) : 1;
            const oldDefault = existingProd
              ? resolvePriceListItemRate(activePriceListRef.current, existingProd, qty, isSalesSide)
              : null;
            const newResolved = resolvePriceListItemRate(activePriceListRef.current, updatedProd, qty, isSalesSide);
            const rowRate = Number(row.rate) || 0;
            const shouldRefreshRate =
              idx === quickProductTargetIndex &&
              (rowRate === 0 || (oldDefault && Math.abs(rowRate - oldDefault.rate) < 0.01));
            const nextRate = shouldRefreshRate ? newResolved.rate : rowRate;
            const disc = Number(row.discount) || 0;
            const nextGst =
              existingProd && Number(row.gstRate) === Number(existingProd.gstRate)
                ? Number(updatedProd.gstRate)
                : row.gstRate;
            return {
              ...row,
              productName: updatedProd.name,
              rate: nextRate,
              gstRate: nextGst,
              amount: Number((qty * nextRate * (1 - disc / 100)).toFixed(2))
            };
          })
        }));

        setIsQuickProductModalOpen(false);
        setQuickProductData({ name: '', stockGroup: 'Primary', hsnCode: '', unit: 'Pcs', openingStock: 0, stockQuantity: 0, purchasePrice: 0, salesPrice: 0, gstRate: 18, decimalPlaces: 0 });
        setQuickProductTargetIndex(null);
        setIsCreatingStockGroupInline(false);
        setIsCreatingUnitInline(false);
        toast.success('Stock item updated successfully');
        const nextFocus = postQuickModalFocusRef.current;
        postQuickModalFocusRef.current = null;
        if (nextFocus) {
          setTimeout(() => {
            focusFieldElement(nextFocus);
          }, 80);
        }
      } else {
        const newProduct = {
          ...quickProductData,
          openingStock: Number(quickProductData.openingStock) || 0,
          stockQuantity: Number(quickProductData.openingStock) || 0,
          createdBy: uid,
          companyId: activeCompany.id,
          createdAt: new Date().toISOString(),
          decimalPlaces: quickProductData.decimalPlaces || 0
        };
        const res = await dataService.addDocument('products', newProduct);
        const resolvedId = res.id;
        const createdProd = { ...newProduct, id: resolvedId } as Product;
        setProducts(prev => {
          const exists = prev.some(p => p.id === resolvedId);
          return exists ? prev : [...prev, createdProd];
        });
        
        if (quickProductTargetIndex !== null) {
          const newItems = [...(formData.items || [])];
          const currentItem = newItems[quickProductTargetIndex] || { quantity: 1, rate: 0, amount: 0 };
          const qty = currentItem.quantity !== undefined && currentItem.quantity > 0 ? Number(currentItem.quantity) : 1;
          const resolved = resolvePriceListItemRate(activePriceListRef.current, createdProd, qty, isSalesSideVoucherType(formData.type as string));
          const rate = resolved.rate;
          const disc = resolved.discount || (currentItem.discount !== undefined ? Number(currentItem.discount) : 0);
          newItems[quickProductTargetIndex] = {
            ...currentItem,
            productId: resolvedId,
            productName: createdProd.name,
            quantity: qty,
            actualQuantity: qty,
            billedQuantity: qty,
            rate: rate,
            discount: disc,
            amount: Number((qty * rate * (1 - disc / 100)).toFixed(2))
          };
          setFormData(prev => ({ ...prev, items: newItems }));
        }
        
        setIsQuickProductModalOpen(false);
        setQuickProductData({ name: '', stockGroup: 'Primary', hsnCode: '', unit: 'Pcs', openingStock: 0, stockQuantity: 0, purchasePrice: 0, salesPrice: 0, gstRate: 18, decimalPlaces: 0 });
        setQuickProductTargetIndex(null);
        setIsCreatingStockGroupInline(false);
        setIsCreatingUnitInline(false);
        toast.success('Product created successfully');
        const nextFocus = postQuickModalFocusRef.current;
        postQuickModalFocusRef.current = null;
        if (nextFocus) {
          setTimeout(() => {
            if (!focusFieldElement(nextFocus)) {
              focusFieldElement('item-rate-0');
            }
          }, 80);
        }
      }
    } catch (error) {
      console.error('Error saving product:', error);
      toast.error(quickProductData.id ? 'Failed to update stock item' : 'Failed to create product');
    }
  };

  const handleCreateQuickInlineUnit = async () => {
    const symbol = newUnitData.symbol.trim();
    if (!symbol) {
      toast.error('Please enter a unit symbol (e.g. Pkt, Doz, Tin)');
      newUnitSymbolRef.current?.focus();
      return;
    }
    if (!activeCompany?.id) return;

    const existingCustom = units.find(u => u.symbol.trim().toLowerCase() === symbol.toLowerCase());
    if (existingCustom) {
      setQuickProductData(prev => ({
        ...prev,
        unit: existingCustom.symbol,
        decimalPlaces: Number(existingCustom.decimalPlaces) || 0
      }));
      setIsCreatingUnitInline(false);
      setNewUnitData({ symbol: '', formalName: '', decimalPlaces: 0 });
      toast.success(`Unit "${existingCustom.symbol}" selected`);
      return;
    }

    setSavingNewUnit(true);
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
      const payload: Omit<UnitMaster, 'id'> = {
        symbol,
        formalName: newUnitData.formalName.trim() || symbol,
        uqc: 'OTH-OTHERS',
        decimalPlaces: Number(newUnitData.decimalPlaces) || 0,
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const res = await dataService.addDocument('units', payload);
      const createdUnit: UnitMaster = { ...payload, id: res.id };
      setUnits(prev => {
        const exists = prev.some(u => u.id === res.id || u.symbol.trim().toLowerCase() === symbol.toLowerCase());
        return exists ? prev : [...prev, createdUnit];
      });
      setQuickProductData(prev => ({
        ...prev,
        unit: createdUnit.symbol,
        decimalPlaces: createdUnit.decimalPlaces
      }));
      setIsCreatingUnitInline(false);
      setNewUnitData({ symbol: '', formalName: '', decimalPlaces: 0 });
      toast.success(`Unit "${createdUnit.symbol}" created & selected`);
    } catch (error) {
      console.error('Error creating unit inline:', error);
      toast.error('Failed to create unit');
    } finally {
      setSavingNewUnit(false);
    }
  };

  const handleCreateQuickInlineStockGroup = async () => {
    const groupName = newStockGroupName.trim();
    if (!groupName) {
      toast.error('Please enter a stock group name (e.g. Electronics)');
      newStockGroupRef.current?.focus();
      return;
    }
    if (!activeCompany?.id) return;

    if (groupName.toLowerCase() === 'primary') {
      setQuickProductData(prev => ({ ...prev, stockGroup: 'Primary' }));
      setIsCreatingStockGroupInline(false);
      setNewStockGroupName('');
      toast.success('Stock Group "Primary" selected');
      return;
    }

    const existingGroup = stockGroups.find(
      (g: any) => (g.name || '').trim().toLowerCase() === groupName.toLowerCase()
    );
    if (existingGroup) {
      setQuickProductData(prev => ({ ...prev, stockGroup: existingGroup.name }));
      setIsCreatingStockGroupInline(false);
      setNewStockGroupName('');
      toast.success(`Stock Group "${existingGroup.name}" selected`);
      return;
    }

    setSavingNewStockGroup(true);
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
      const payload = {
        name: groupName,
        parentGroup: 'Primary',
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const res = await dataService.addDocument('stockGroups', payload);
      const createdGroup = { ...payload, id: res.id };
      setStockGroups(prev => {
        const exists = prev.some((g: any) => g.id === res.id || (g.name || '').trim().toLowerCase() === groupName.toLowerCase());
        return exists ? prev : [...prev, createdGroup];
      });
      setQuickProductData(prev => ({ ...prev, stockGroup: createdGroup.name }));
      setIsCreatingStockGroupInline(false);
      setNewStockGroupName('');
      toast.success(`Stock Group "${createdGroup.name}" created & selected`);
    } catch (err: any) {
      console.error('Error creating stock group inline:', err);
      toast.error('Failed to create stock group: ' + (err?.message || 'Unknown error'));
    } finally {
      setSavingNewStockGroup(false);
    }
  };

  const addItem = () => {
    let newItem: any;
    if (formData.mode === 'Invoice') {
      if (formData.type === 'Stock Journal') {
        newItem = { productId: '', productName: '', quantity: 1, rate: 0, amount: 0, godownId: '', destinationGodownId: '' };
      } else if (formData.type === 'Physical Stock') {
        newItem = { productId: '', productName: '', quantity: 0, systemQuantity: 0, rate: 0, amount: 0, godownId: '' };
      } else {
        newItem = { productId: '', productName: '', quantity: 1, rate: 0, gstRate: Number(formData.gstRate) || defaultTaxRate, amount: 0 };
      }
    } else if (formData.mode === 'Double Entry') {
      const lastItem = formData.items?.[formData.items.length - 1];
      const nextType = lastItem?.type === 'Dr' ? 'Cr' : 'Dr';
      newItem = { ledgerId: '', amount: 0, type: nextType };
    } else {
      newItem = { ledgerId: '', amount: 0 };
    }
    setFormData({ ...formData, items: [...(formData.items || []), newItem] });
  };

  const removeItem = (index: number) => {
    const newItems = [...(formData.items || [])];
    newItems.splice(index, 1);
    setFormData({ ...formData, items: newItems });
  };

  const handleAiNarration = async () => {
    const ledgerName = ledgers.find(l => l.id === formData.ledgerId)?.name || 'Multiple Ledgers';
    const amount = formData.totalAmount || 0;
    
    if (amount === 0) {
      toast.error('Please enter items or amount first');
      return;
    }

    setIsAiSuggesting(true);
    try {
      const suggestions = await getNarrationSuggestions({
        type: formData.type || 'Voucher',
        ledgerName,
        amount,
        items: formData.items
      });
      setAiSuggestions(suggestions);
      setShowAiSuggestions(true);
    } catch (error) {
      toast.error('Failed to get AI suggestions');
    } finally {
      setIsAiSuggesting(false);
    }
  };

  const updateItem = (index: number, field: string, value: any) => {
    const newItems = [...(formData.items || [])];
    const item = { ...newItems[index], [field]: value };
    
    const computeBookStock = (product: Product | undefined, godownId?: string) => {
      if (!product) return 0;
      const otherVouchers = isEditing && editingId ? vouchers.filter(v => v.id !== editingId) : vouchers;
      if (showGodown) {
        return calculateGodownStock(product.id!, godownId || 'Main Location', otherVouchers, product.openingStock || 0, godowns);
      }
      const stocksMap = calculateProductStocks(products, otherVouchers, godowns);
      return stocksMap[product.id!] !== undefined ? stocksMap[product.id!] : (Number(product.stockQuantity) || 0);
    };

    const isSpRateType = ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return'].includes(formData.type as string);
    const isSalesSideType = ['Sales', 'Credit Note', 'Sales Return'].includes(formData.type as string);

    if (field === 'productId') {
      const product = products.find(p => p.id === value);
      if (product) {
        item.productName = product.name;
        const qtyForPrice = item.quantity !== undefined ? (Number(item.quantity) || 1) : 1;
        const resolved = resolvePriceListItemRate(activePriceList, product, qtyForPrice, isSalesSideVoucherType(formData.type as string));
        item.rate = resolved.rate;
        item.gstRate = product.gstRate !== undefined ? Number(product.gstRate) : (Number(formData.gstRate) || defaultTaxRate);
        if (isSpRateType && formData.mode === 'Invoice') {
          const matchedSp = findRateMatchedLedger(ledgers, isSalesSideType, Number(item.gstRate) || 0, activeCompany?.id);
          item.ledgerId = matchedSp?.id || '';
        }
        if (formData.type === 'Physical Stock') {
          const bookQty = computeBookStock(product, item.godownId);
          item.systemQuantity = bookQty;
          const physQty = item.quantity !== undefined ? Number(item.quantity) : 0;
          item.quantity = physQty;
          item.actualQuantity = physQty;
          item.billedQuantity = physQty;
          item.discount = 0;
          item.amount = Number((physQty * (item.rate || 0)).toFixed(2));
        } else {
          const qty = item.quantity !== undefined ? Number(item.quantity) : 1;
          const disc = resolved.source !== 'standard' ? resolved.discount : (item.discount !== undefined ? Number(item.discount) : 0);
          item.quantity = qty;
          item.actualQuantity = qty;
          item.billedQuantity = qty;
          item.discount = disc;
          item.amount = Number((qty * (item.rate || 0) * (1 - disc / 100)).toFixed(2));
        }
      }
    } else if (field === 'gstRate') {
      (item as any).gstRate = value === '' ? '' : Math.max(0, Number(value));
      if (isSpRateType && formData.mode === 'Invoice') {
        const numericRate = value === '' ? (Number(formData.gstRate) || 0) : Math.max(0, Number(value));
        const matchedSp = findRateMatchedLedger(ledgers, isSalesSideType, numericRate, activeCompany?.id);
        item.ledgerId = matchedSp?.id || '';
      }
    } else if (field === 'godownId' && formData.type === 'Physical Stock') {
      const product = products.find(p => p.id === item.productId);
      if (product) {
        item.systemQuantity = computeBookStock(product, value);
      }
    } else if (field === 'quantity' || field === 'actualQuantity' || field === 'billedQuantity' || field === 'rate' || field === 'discount') {
      const qty = item.quantity !== undefined ? Number(item.quantity) : 0;
      const rate = item.rate !== undefined ? Number(item.rate) : 0;
      const disc = item.discount !== undefined ? Number(item.discount) : 0;
      
      let actQty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : qty;
      let billQty = item.billedQuantity !== undefined ? Number(item.billedQuantity) : qty;
      
      if (field === 'actualQuantity') {
        actQty = value === '' ? 0 : Number(value);
        item.actualQuantity = actQty;
        // fallback synchronizations
        if (item.billedQuantity === undefined) {
          item.billedQuantity = actQty;
          billQty = actQty;
        }
        item.quantity = actQty;
      } else if (field === 'billedQuantity') {
        billQty = value === '' ? 0 : Number(value);
        item.billedQuantity = billQty;
        if (item.actualQuantity === undefined) {
          item.actualQuantity = billQty;
          actQty = billQty;
        }
      } else if (field === 'quantity') {
        const valQty = value === '' ? 0 : Number(value);
        item.quantity = valQty;
        item.actualQuantity = valQty;
        item.billedQuantity = valQty;
        actQty = valQty;
        billQty = valQty;
      }
      
      const calcQty = ((formData.useSeparateQtyColumns || activeCompany?.useSeparateQtyColumns) && formData.type !== 'Physical Stock') ? billQty : (item.quantity || 0);
      let effectiveRate = rate;
      let effectiveDisc = disc;
      if ((field === 'quantity' || field === 'billedQuantity' || field === 'actualQuantity') && item.productId && activePriceList) {
        const prod = products.find(p => p.id === item.productId);
        if (prod) {
          const slabCheck = resolvePriceListItemRate(activePriceList, prod, calcQty, isSalesSideVoucherType(formData.type as string));
          if (slabCheck.source === 'slab') {
            effectiveRate = slabCheck.rate;
            effectiveDisc = slabCheck.discount;
            item.rate = slabCheck.rate;
            item.discount = slabCheck.discount;
          }
        }
      }
      item.amount = Number((calcQty * effectiveRate * (1 - effectiveDisc / 100)).toFixed(2));
    }
    
    newItems[index] = item;
    setFormData({ ...formData, items: newItems });
  };

  const handleSeparateQtyToggle = (checked: boolean) => {
    const newItems = (formData.items || []).map((item: any) => {
      const qty = item.quantity !== undefined ? Number(item.quantity) : 0;
      const actQty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : qty;
      const billQty = item.billedQuantity !== undefined ? Number(item.billedQuantity) : qty;
      const rate = item.rate !== undefined ? Number(item.rate) : 0;
      const disc = item.discount !== undefined ? Number(item.discount) : 0;
      
      const calcQty = checked ? billQty : qty;
      return {
        ...item,
        actualQuantity: actQty,
        billedQuantity: billQty,
        amount: Number((calcQty * rate * (1 - disc / 100)).toFixed(2))
      };
    });
    setFormData((prev: any) => ({
      ...prev,
      useSeparateQtyColumns: checked,
      items: newItems
    }));
  };

  const toggleMode = () => {
    const vType = (formData.type || '') as string;
    if (['Payment', 'Receipt', 'Contra'].includes(vType)) {
      const nextMode = formData.mode === 'Double Entry' ? 'Normal' : 'Double Entry';
      setFormData(prev => ({
        ...prev,
        mode: nextMode,
        isPos: false,
        items: nextMode === 'Double Entry'
          ? [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }]
          : [{ ledgerId: '', amount: 0 }]
      }));
      focusEntryStart(60);
      return;
    }
    if (['Journal', 'Memorandum', 'Reversing Journal', 'Stock Journal', 'Physical Stock', 'Manufacturing Journal'].includes(vType)) {
      return;
    }
    // Sales / Purchase / Notes / Returns / Orders: cycle Item Invoice -> Accounting Inv -> As Voucher
    const nextMode: Voucher['mode'] =
      formData.mode === 'Invoice'
        ? 'Normal'
        : formData.mode === 'Normal'
          ? 'Double Entry'
          : 'Invoice';
    setFormData(prev => ({
      ...prev,
      mode: nextMode,
      isPos: false,
      items: nextMode === 'Double Entry'
        ? [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }]
        : nextMode === 'Normal'
          ? [{ ledgerId: '', amount: 0 }]
          : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0, godownId: defaultGodownId || '' }]
    }));
    focusEntryStart(60);
  };

  const handlePrint = () => {
    if (!printingVoucher) {
      toast.error('No voucher selected for printing.');
      return;
    }
    triggerScopedPrint('voucher');
  };

  const handleDownloadPDF = () => generateVoucherPDF();

  const handleExportExcel = () => {
    try {
      const data = filteredVouchers.map(v => ({
        Date: v.date,
        Type: v.type,
        Number: v.voucherNumber,
        Party: ledgers.find(l => l.id === (v.mode === 'Invoice' ? v.ledgerId : (v.type === 'Receipt' || v.type === 'Contra' || v.type === 'Purchase' ? v.creditLedgerId : v.debitLedgerId)))?.name || 'Cash/Bank',
        Amount: v.totalAmount,
        Narration: v.narration || '',
        Status: v.status || 'Regular'
      }));

      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Daybook");
      XLSX.writeFile(wb, `Daybook_Export_${new Date().toISOString().split('T')[0]}.xlsx`);
      toast.success('Excel exported successfully');
    } catch (err: any) {
      console.error('Export Error:', err);
      toast.error('Failed to export Excel');
    }
  };

  const generateVoucherPDF = async () => {
    if (!printingVoucher) {
      toast.error('No voucher selected for PDF export.');
      return;
    }

    const element = document.getElementById('voucher-print-area');
    if (!element) {
      toast.error('Error: Could not find the voucher content to generate PDF.');
      return;
    }

    try {
      const dataUrl = await toPng(element, {
        quality: 0.98,
        pixelRatio: 2.5,
        skipFonts: true,
        backgroundColor: '#ffffff'
      });

      const pdf = new jsPDF({
        orientation: printingVoucher.isPos ? 'p' : 'p',
        unit: 'mm',
        format: 'a4'
      });

      const margin = printingVoucher.isPos ? 10 : 8;
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const usableWidth = pageWidth - margin * 2;
      const usableHeight = pageHeight - margin * 2;

      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedHeight = (imgProps.height * usableWidth) / imgProps.width;

      if (renderedHeight <= usableHeight) {
        pdf.addImage(dataUrl, 'PNG', margin, margin, usableWidth, renderedHeight);
      } else {
        // Multi-page vertical pagination for tall invoices
        let heightLeft = renderedHeight;
        let position = margin;
        pdf.addImage(dataUrl, 'PNG', margin, position, usableWidth, renderedHeight);
        heightLeft -= usableHeight;

        while (heightLeft > 0.5) {
          position = margin - (renderedHeight - heightLeft);
          pdf.addPage();
          pdf.addImage(dataUrl, 'PNG', margin, position, usableWidth, renderedHeight);
          heightLeft -= usableHeight;
        }
      }

      pdf.save(`${printingVoucher.type.replace(/\s+/g, '_')}_${printingVoucher.voucherNumber}.pdf`);
      toast.success('PDF downloaded successfully');
    } catch (error) {
      console.error('PDF generation failed:', error);
      toast.error('Failed to generate PDF. Please try Print instead.');
    }
  };

  const getDayName = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { weekday: 'long' });
  };

   const formatDateForDisplay = (dateStr: string) => {
     const date = new Date(dateStr);
     const day = date.getDate();
     const month = date.toLocaleDateString('en-US', { month: 'short' });
     const year = date.getFullYear().toString().slice(-2);
     return `${day}-${month}-${year}`;
   };

  const showSeparateQty = formData.useSeparateQtyColumns !== undefined ? formData.useSeparateQtyColumns : !!activeCompany?.useSeparateQtyColumns;
  const showGodown = activeCompany?.enableGodowns !== false;
  const showBatch = activeCompany?.enableBatches !== false;
  const showDiscount = activeCompany?.enableDiscount !== false;
  const showCostCenters = activeCompany?.enableCostCenters !== false;
  const showGst = activeCompany?.enableGst !== false;

  const isPhysicalStock = formData.type === 'Physical Stock';
  const effectiveShowSeparateQty = showSeparateQty && !isPhysicalStock;
  const effectiveShowDiscount = showDiscount && showExtraColumns && !isPhysicalStock;
  const effectiveShowGodown = showGodown && (showExtraColumns || formData.type === 'Stock Journal' || formData.type === 'Manufacturing Journal' || isPhysicalStock);
  const hasBatchDataInItems = (formData.items || []).some((i: any) => Boolean(i.batchNumber || i.manufacturingDate || i.expiryDate));
  const effectiveShowBatch = (showBatch && showExtraColumns) || hasBatchDataInItems;
  const showItemGstCol = Boolean(
    showGst &&
    formData.mode === 'Invoice' &&
    formData.withTax &&
    (formData.taxType === 'GST' || !formData.taxType) &&
    !NON_TAX_VOUCHER_TYPES.includes(formData.type as string) &&
    !['Stock Journal', 'Physical Stock', 'Manufacturing Journal'].includes(formData.type as string)
  );
  const showItemGstColVisible = showItemGstCol && showExtraColumns;

  const gstSlabBreakdown = useMemo(() => {
    if (!showItemGstCol) return [];
    const map = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; utgst: number; igst: number }>();
    const fallbackRate = Number(formData.gstRate) === 0 ? 0 : (formData.gstRate !== undefined && (formData.gstRate as any) !== '' ? Number(formData.gstRate) : defaultTaxRate);
    const isInclusive = Boolean(formData.taxInclusive);
    const useUtgst = Boolean(formData.useUtgst);
    (formData.items || []).forEach((item: any) => {
      const rawAmt = Number(item.amount) || 0;
      const r = item.gstRate !== undefined && item.gstRate !== '' && item.gstRate !== null ? Number(item.gstRate) : fallbackRate;
      if (!item.productId && rawAmt <= 0) return;
      const taxableAmt = isInclusive && r > 0 ? Number((rawAmt / (1 + r / 100)).toFixed(2)) : rawAmt;
      const tax = isInclusive && r > 0 ? Number((rawAmt - taxableAmt).toFixed(2)) : Number(((taxableAmt * r) / 100).toFixed(2));
      const cur = map.get(r) || { rate: r, taxable: 0, cgst: 0, sgst: 0, utgst: 0, igst: 0 };
      cur.taxable += taxableAmt;
      if (formData.isInterState) cur.igst += tax;
      else {
        const firstHalf = Number((tax / 2).toFixed(2));
        const secondHalf = Number((tax - firstHalf).toFixed(2));
        cur.cgst += firstHalf;
        if (useUtgst) cur.utgst += secondHalf;
        else cur.sgst += secondHalf;
      }
      map.set(r, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.rate - b.rate);
  }, [showItemGstCol, formData.items, formData.gstRate, formData.isInterState, formData.taxInclusive, formData.useUtgst, defaultTaxRate]);

  useEffect(() => {
    const isMulti = gstSlabBreakdown.length > 1;
    if (isMulti && !prevMultiSlabRef.current) {
      setUseRateWiseLedgers(true);
    }
    prevMultiSlabRef.current = isMulti;
  }, [gstSlabBreakdown.length]);

  const isRateWiseSpEligible = Boolean(
    showItemGstCol &&
    ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return'].includes(formData.type as string)
  );
  const isSalesSideSpType = ['Sales', 'Credit Note', 'Sales Return'].includes(formData.type as string);
  const showItemSpLedgerCol = Boolean(isRateWiseSpEligible && useRateWiseLedgers);
  const showItemSpLedgerColVisible = showItemSpLedgerCol && showExtraColumns;
  const showItemUnitCol = !isPhysicalStock;

  const invoiceTotalCols = 1 + // Item Name
    (effectiveShowGodown ? 1 : 0) + // Godown
    (effectiveShowGodown && formData.type === 'Stock Journal' ? 1 : 0) + // Dst Godown
    (effectiveShowBatch ? 3 : 0) + // Batch, Mfg, Exp
    (isPhysicalStock ? 3 : (effectiveShowSeparateQty ? 2 : 1)) + // Physical Stock (Book, Physical, Variance) or Qty columns
    1 + // Rate
    (showItemUnitCol ? 1 : 0) + // Unit
    (effectiveShowDiscount ? 1 : 0) + // Disc %
    (showItemGstColVisible ? 1 : 0) + // GST %
    (showItemSpLedgerColVisible ? 1 : 0) + // Item-wise Sales/Purchase A/c
    1; // Amount

  // Contextual plain-English guidance for easy voucher entry
  const voucherGuide = useMemo(() => {
    switch (formData.type) {
      case 'Sales':
        return {
          title: 'Sales Invoice',
          subtitle: 'Select a Customer or Cash, pick items sold, and save.',
          partyLabel: 'Customer / Buyer',
          partyPlaceholder: 'Search customer, cash, or bank...',
          spLabel: 'Sales Ledger',
          particularsLabel: 'Item / Service Sold',
          quickNarrations: ['Being goods sold against cash', 'Being credit sales invoice raised', 'Being goods sold & delivered']
        };
      case 'Purchase':
        return {
          title: 'Purchase Bill',
          subtitle: 'Select your Supplier or Cash, add purchased items, and save.',
          partyLabel: 'Supplier / Vendor',
          partyPlaceholder: 'Search supplier, cash, or bank...',
          spLabel: 'Purchase Ledger',
          particularsLabel: 'Item Purchased',
          quickNarrations: ['Being goods purchased on credit', 'Being stock purchased against cash', 'Being material purchased with bill']
        };
      case 'Payment':
        return {
          title: 'Payment Entry',
          subtitle: 'Choose where you paid FROM (Cash/Bank), then add who you paid TO below.',
          partyLabel: 'Paid From (Cash / Bank)',
          partyPlaceholder: 'Select Cash or Bank account...',
          spLabel: '',
          particularsLabel: 'Paid To (Party / Expense)',
          quickNarrations: ['Being payment made via Bank / UPI', 'Being cash payment to supplier', 'Being office / salary expense paid']
        };
      case 'Receipt':
        return {
          title: 'Receipt Entry',
          subtitle: 'Choose where money arrived IN (Cash/Bank), then add who paid FROM below.',
          partyLabel: 'Received In (Cash / Bank)',
          partyPlaceholder: 'Select Cash or Bank account...',
          spLabel: '',
          particularsLabel: 'Received From (Party / Income)',
          quickNarrations: ['Being payment received from customer', 'Being amount received via Bank / UPI', 'Being advance received']
        };
      case 'Contra':
        return {
          title: 'Cash & Bank Transfer',
          subtitle: 'Deposit cash to bank, withdraw cash, or transfer between bank accounts.',
          partyLabel: 'Destination Account (Cash / Bank)',
          partyPlaceholder: 'Select destination Cash or Bank...',
          spLabel: '',
          particularsLabel: 'Source Account (Cash / Bank)',
          quickNarrations: ['Being cash deposited into Bank', 'Being cash withdrawn from Bank', 'Being bank-to-bank transfer']
        };
      case 'Journal':
        return {
          title: 'Journal Adjustment',
          subtitle: 'Add Debit (Dr) and Credit (Cr) ledger lines so both totals match.',
          partyLabel: 'Account',
          partyPlaceholder: 'Select account...',
          spLabel: '',
          particularsLabel: 'Ledger Account',
          quickNarrations: ['Being adjustment entry passed', 'Being expense payable recorded', 'Being depreciation / tax adjustment']
        };
      case 'Memorandum':
        return {
          title: 'Memorandum Voucher (Non-Accounting)',
          subtitle: 'Provisional entry for reminder or Scenario forecasting — does not affect actual books.',
          partyLabel: 'Account',
          partyPlaceholder: 'Select account...',
          spLabel: '',
          particularsLabel: 'Ledger Account',
          quickNarrations: ['Being provisional expense memo recorded', 'Being tentative what-if entry for scenario']
        };
      case 'Reversing Journal':
        return {
          title: 'Reversing Journal (Scenario Provision)',
          subtitle: 'Temporary provision used in Scenarios — excluded from regular books automatically.',
          partyLabel: 'Account',
          partyPlaceholder: 'Select account...',
          spLabel: '',
          particularsLabel: 'Ledger Account',
          quickNarrations: ['Being provisional salary/expense accrual for scenario', 'Being month-end reversing provision']
        };
      case 'Physical Stock':
        return {
          title: 'Physical Stock Verification',
          subtitle: 'Enter actual counted physical stock to record & auto-adjust stock variance.',
          partyLabel: '',
          partyPlaceholder: '',
          spLabel: '',
          particularsLabel: 'Verified Stock Item',
          quickNarrations: ['Being physical stock verified and reconciled', 'Being month-end physical inventory count recorded', 'Being shortage/excess stock adjusted after audit']
        };
      case 'Sales Return':
        return {
          title: 'Sales Return (Credit Note)',
          subtitle: 'Record goods returned by a customer and adjust stock and GST automatically.',
          partyLabel: 'Customer / Buyer',
          partyPlaceholder: 'Search customer, cash, or bank...',
          spLabel: 'Sales / Return Ledger',
          particularsLabel: 'Returned Stock Item',
          quickNarrations: ['Being goods returned by customer against bill', 'Being sales return credit note issued']
        };
      case 'Purchase Return':
        return {
          title: 'Purchase Return (Debit Note)',
          subtitle: 'Record defective or excess goods returned to supplier and update stock & GST.',
          partyLabel: 'Supplier / Vendor',
          partyPlaceholder: 'Search supplier, cash, or bank...',
          spLabel: 'Purchase / Return Ledger',
          particularsLabel: 'Returned Stock Item',
          quickNarrations: ['Being goods returned to supplier', 'Being purchase return debit note raised']
        };
      default:
        return {
          title: `${formData.type || 'Voucher'} Entry`,
          subtitle: 'Fill in the party details and line items below.',
          partyLabel: 'Party Account',
          partyPlaceholder: 'Search party, cash, or bank...',
          spLabel: ['Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(formData.type as string) ? 'Sales Ledger' : 'Purchase Ledger',
          particularsLabel: formData.mode === 'Invoice' ? 'Stock Item' : 'Ledger Account',
          quickNarrations: [`Being ${formData.type || 'voucher'} recorded`, 'Being adjustment entered against reference']
        };
    }
  }, [formData.type, formData.mode]);

  const cashBankLedgers = useMemo(
    () => ledgers.filter((l) => ['Cash-in-Hand', 'Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group)),
    [ledgers]
  );

  const quickPartyChips = useMemo(() => {
    if (['Payment', 'Receipt', 'Contra'].includes(formData.type as string)) {
      return cashBankLedgers.slice(0, 5);
    }
    if (['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note'].includes(formData.type as string)) {
      const cash = cashBankLedgers.filter((l) => l.group === 'Cash-in-Hand').slice(0, 2);
      const debtors = ledgers.filter((l) => l.group === 'Sundry Debtors' || (l.group || '').toLowerCase().includes('debtor')).slice(0, 3);
      return [...cash, ...debtors];
    }
    if (['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note'].includes(formData.type as string)) {
      const cash = cashBankLedgers.filter((l) => l.group === 'Cash-in-Hand').slice(0, 2);
      const creditors = ledgers.filter((l) => l.group === 'Sundry Creditors' || (l.group || '').toLowerCase().includes('creditor')).slice(0, 3);
      return [...cash, ...creditors];
    }
    return cashBankLedgers.slice(0, 4);
  }, [formData.type, cashBankLedgers, ledgers]);

  const partyPickerOptions: EasyPickerOption[] = useMemo(() => {
    const tType = formData.type as string;
    const isBuy = ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(tType);
    const isSell = ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(tType);
    const isCashOnlyType = ['Payment', 'Receipt', 'Contra'].includes(tType);

    const priorityScore = (l: Ledger) => {
      const isCB = ['Cash-in-Hand', 'Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group);
      if (isCashOnlyType) return isCB ? 0 : 1;
      if (isBuy) {
        if (l.group === 'Sundry Creditors' || (l.group || '').toLowerCase().includes('creditor')) return 0;
        if (isCB) return 1;
        return 2;
      }
      if (isSell) {
        if (l.group === 'Sundry Debtors' || (l.group || '').toLowerCase().includes('debtor')) return 0;
        if (isCB) return 1;
        return 2;
      }
      return isCB ? 0 : 1;
    };

    return [...ledgers]
      .sort((a, b) => {
        const diff = priorityScore(a) - priorityScore(b);
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      })
      .map((l) => ({
        value: l.id!,
        label: l.name,
        subLabel: l.group,
        meta: formatBalance(ledgerBalances[l.id!] || 0),
        group: l.group
      }));
  }, [ledgers, formData.type, ledgerBalances, currencySymbol]);

  const spPickerOptions: EasyPickerOption[] = useMemo(() => {
    const isBuy = ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(formData.type as string);
    const primary = isBuy ? matchingPurchaseLedgers : matchingSalesLedgers;
    const secondary = isBuy ? otherExpenseLedgers : otherIncomeLedgers;
    const rest = ledgers.filter((l) => !primary.some((p) => p.id === l.id) && !secondary.some((s) => s.id === l.id));
    return [...primary, ...secondary, ...rest].map((l) => ({
      value: l.id!,
      label: l.name,
      subLabel: l.group,
      meta: formatBalance(ledgerBalances[l.id!] || 0),
      group: l.group
    }));
  }, [formData.type, matchingPurchaseLedgers, matchingSalesLedgers, otherExpenseLedgers, otherIncomeLedgers, ledgers, ledgerBalances, currencySymbol]);

  const liveProductStocks = useMemo(
    () => calculateProductStocks(products, vouchers, godowns),
    [products, vouchers, godowns]
  );

  const productPickerOptions: EasyPickerOption[] = useMemo(() => {
    const isBuy = ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note'].includes(formData.type as string);
    return [...products]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => {
        const rate = isBuy ? (p.purchasePrice || 0) : (p.salesPrice || 0);
        const liveQty = (p.id && liveProductStocks[p.id] !== undefined) ? liveProductStocks[p.id] : (p.stockQuantity || 0);
        const allBarcodes = getAllProductBarcodes(p);
        return {
          value: p.id!,
          label: p.name,
          subLabel: `Stock: ${liveQty} ${p.unit || 'PCS'}${p.sku ? ` · SKU: ${p.sku}` : ''}${p.hsnCode ? ` · HSN ${p.hsnCode}` : ''}`,
          meta: formatCurrency(rate),
          keywords: [p.sku, p.barcode, getProductBarcode(p), p.hsnCode, ...allBarcodes].filter(Boolean).join(' ')
        };
      });
  }, [products, liveProductStocks, formData.type, currencySymbol]);

  const particularLedgerPickerOptions: EasyPickerOption[] = useMemo(() => {
    const cashBankGroups = ['Cash-in-Hand', 'Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'];
    const vType = formData.type as string;
    const isSalesAccountingInv = formData.mode === 'Normal' && ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(vType);
    const isPurchaseAccountingInv = formData.mode === 'Normal' && ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(vType);

    const priorityScore = (l: Ledger) => {
      const g = (l.group || '').toLowerCase();
      if (isSalesAccountingInv) {
        if (g.includes('sales') || g.includes('income') || g.includes('revenue')) return 0;
        if (g.includes('duties') || g.includes('tax')) return 1;
        return 2;
      }
      if (isPurchaseAccountingInv) {
        if (g.includes('purchase') || g.includes('expense')) return 0;
        if (g.includes('duties') || g.includes('tax')) return 1;
        return 2;
      }
      return 0;
    };

    return ledgers
      .filter((l) => {
        if (formData.mode !== 'Double Entry') {
          if (vType === 'Payment' || vType === 'Receipt') {
            return !cashBankGroups.includes(l.group);
          }
          if (vType === 'Contra') {
            return cashBankGroups.includes(l.group);
          }
        }
        return true;
      })
      .sort((a, b) => {
        const diff = priorityScore(a) - priorityScore(b);
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      })
      .map((l) => ({
        value: l.id!,
        label: l.name,
        subLabel: l.group,
        meta: formatBalance(ledgerBalances[l.id!] || 0)
      }));
  }, [ledgers, formData.mode, formData.type, ledgerBalances, currencySymbol]);

  const drTotal = useMemo(
    () => (formData.items || []).filter((i) => (i.type || 'Dr') === 'Dr').reduce((s, i) => s + (Number(i.amount) || 0), 0),
    [formData.items]
  );
  const crTotal = useMemo(
    () => (formData.items || []).filter((i) => i.type === 'Cr').reduce((s, i) => s + (Number(i.amount) || 0), 0),
    [formData.items]
  );

  const handleAutoBalanceDoubleEntry = () => {
    const diff = Number((drTotal - crTotal).toFixed(2));
    if (Math.abs(diff) < 0.01) {
      toast.info('Debit and Credit are already balanced!');
      return;
    }
    const items = [...(formData.items || [])];
    const neededType: 'Dr' | 'Cr' = diff > 0 ? 'Cr' : 'Dr';
    const absDiff = Math.abs(diff);
    const emptyIdx = items.findIndex((i) => (!i.amount || Number(i.amount) === 0));
    if (emptyIdx >= 0) {
      items[emptyIdx] = { ...items[emptyIdx], type: neededType, amount: absDiff };
    } else {
      items.push({ ledgerId: '', amount: absDiff, type: neededType });
    }
    setFormData((prev) => ({ ...prev, items }));
    toast.success(`Added ${neededType} balance of ${formatCurrency(absDiff)}`);
  };

  // Screenshot 207 helpers: Voucher stepper, mode switcher, tax preset selector, default godown
  const voucherShortCodeMap: Record<string, string> = {
    Contra: 'F4',
    Payment: 'F5',
    Receipt: 'F6',
    Journal: 'F7',
    Sales: 'F8',
    Purchase: 'F9',
  };

  const primaryVoucherTypes: Array<{ type: Voucher['type']; label: string; key: string }> = [
    { type: 'Contra', label: 'Contra', key: 'F4' },
    { type: 'Payment', label: 'Payment', key: 'F5' },
    { type: 'Receipt', label: 'Receipt', key: 'F6' },
    { type: 'Journal', label: 'Journal', key: 'F7' },
    { type: 'Sales', label: 'Sales', key: 'F8' },
    { type: 'Purchase', label: 'Purchase', key: 'F9' },
  ];

  const handleCloseVoucherScreen = useCallback(() => {
    if (returnToPath) {
      const target = returnToPath;
      setReturnToPath(null);
      navigate(target);
    } else {
      navigate('/');
    }
  }, [navigate, returnToPath]);

  const sortedAllVouchers = useMemo(() => {
    const merged = [...vouchers];
    if (lastSavedVoucherRef.current && !merged.some((v) => v.id === lastSavedVoucherRef.current?.id)) {
      merged.push(lastSavedVoucherRef.current);
    }
    const getSortTime = (v: Voucher) => {
      const c = (v as any).createdAt;
      if (typeof c === 'string' && c) {
        const t = Date.parse(c);
        if (!Number.isNaN(t)) return t;
      }
      if (c && typeof c === 'object' && typeof c.toMillis === 'function') {
        return c.toMillis();
      }
      return 0;
    };
    return merged.sort((a, b) => {
      const ta = getSortTime(a);
      const tb = getSortTime(b);
      if (ta && tb && ta !== tb) return ta - tb;
      const dateCmp = (a.date || '').localeCompare(b.date || '');
      if (dateCmp !== 0) return dateCmp;
      return (a.voucherNumber || '').localeCompare(b.voucherNumber || '', undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [vouchers]);

  const handleStepVoucher = useCallback((direction: 'prev' | 'next' | 'new') => {
    if (direction === 'new') {
      applyVoucherType((formData.type || 'Sales') as Voucher['type']);
      focusEntryStart(80);
      return;
    }
    const pool = [...sortedAllVouchers];
    if (lastSavedVoucherRef.current && !pool.some((v) => v.id === lastSavedVoucherRef.current?.id)) {
      pool.push(lastSavedVoucherRef.current);
    }
    if (pool.length === 0) {
      toast.info('No saved vouchers yet.');
      return;
    }
    const currIdx = editingId ? pool.findIndex((v) => v.id === editingId) : -1;
    if (direction === 'prev') {
      const targetIdx = currIdx === -1 ? pool.length - 1 : Math.max(0, currIdx - 1);
      handleEdit(pool[targetIdx]);
      focusEntryStart(90);
    } else {
      if (currIdx === -1) return;
      if (currIdx + 1 >= pool.length) {
        applyVoucherType((formData.type || 'Sales') as Voucher['type']);
        focusEntryStart(80);
      } else {
        handleEdit(pool[currIdx + 1]);
        focusEntryStart(90);
      }
    }
  }, [sortedAllVouchers, editingId, formData.type, applyVoucherType, handleEdit, focusEntryStart]);

  // Keep imperative action refs fresh for capture-phase keyboard handlers
  handleSubmitRef.current = handleSubmit;
  handleQuickLedgerSubmitRef.current = handleQuickLedgerSubmit;
  handleQuickProductSubmitRef.current = handleQuickProductSubmit;
  handleStepVoucherRef.current = handleStepVoucher;

  const availableVoucherModes: Array<{ mode: 'Invoice' | 'Normal' | 'Double Entry'; label: string }> = useMemo(() => {
    const vType = (formData.type || '') as string;
    if (['Payment', 'Receipt', 'Contra'].includes(vType)) {
      return [
        { mode: 'Normal', label: 'Single Entry' },
        { mode: 'Double Entry', label: 'Double Entry' },
      ];
    }
    if (['Journal', 'Memorandum', 'Reversing Journal'].includes(vType)) {
      return [
        { mode: 'Double Entry', label: 'Double Entry' },
      ];
    }
    if (['Stock Journal', 'Physical Stock', 'Manufacturing Journal'].includes(vType)) {
      return [
        { mode: 'Invoice', label: 'Inventory' },
      ];
    }
    return [
      { mode: 'Invoice', label: 'Item Invoice' },
      { mode: 'Normal', label: 'Accounting Inv' },
      { mode: 'Double Entry', label: 'As Voucher' },
    ];
  }, [formData.type]);

  const activeModeBadgeLabel = useMemo(() => {
    const match = availableVoucherModes.find((m) => m.mode === formData.mode);
    if (match) return match.label === 'Accounting Inv' ? 'Accounting Invoice' : match.label;
    return formData.mode === 'Double Entry' ? 'Double Entry' : formData.mode === 'Normal' ? 'Single Entry' : 'Item Invoice';
  }, [availableVoucherModes, formData.mode]);

  const handleSelectVoucherMode = (nextMode: 'Invoice' | 'Normal' | 'Double Entry') => {
    if (formData.mode === nextMode) return;
    setFormData((prev) => ({
      ...prev,
      mode: nextMode,
      isPos: false,
      items:
        nextMode === 'Double Entry'
          ? [{ ledgerId: '', amount: 0, type: 'Dr' }, { ledgerId: '', amount: 0, type: 'Cr' }]
          : nextMode === 'Normal'
            ? [{ ledgerId: '', amount: 0 }]
            : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0, godownId: defaultGodownId || '' }],
    }));
    focusEntryStart(60);
  };

  const getTaxPresetValue = () => {
    if (!formData.withTax) return 'EXEMPT';
    const tt = formData.taxType || defaultTaxType || 'GST';
    if (tt === 'VAT') return 'VAT';
    if (tt === 'Sales Tax') return 'SALES_TAX';
    if (tt === 'TDS') return 'TDS';
    if (tt === 'Excise') return 'EXCISE';
    if (tt === 'Service Tax') return 'SERVICE_TAX';
    if (formData.isInterState) return 'IGST';
    if (formData.useUtgst) return 'UTGST';
    return 'GST_LOCAL';
  };

  const handleSelectTaxPreset = (preset: string) => {
    if (preset === 'EXEMPT') {
      setFormData((prev) => ({ ...prev, withTax: false, cgst: 0, sgst: 0, utgst: 0, igst: 0 }));
    } else if (preset === 'GST_LOCAL') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'GST', isInterState: false, useUtgst: false }));
    } else if (preset === 'IGST') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'GST', isInterState: true, useUtgst: false }));
    } else if (preset === 'UTGST') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'GST', isInterState: false, useUtgst: true }));
    } else if (preset === 'VAT') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'VAT' as any, isInterState: false }));
    } else if (preset === 'SALES_TAX') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'Sales Tax' as any, isInterState: false }));
    } else if (preset === 'TDS') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'TDS' as any, isInterState: false }));
    } else if (preset === 'EXCISE') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'Excise' as any, isInterState: false }));
    } else if (preset === 'SERVICE_TAX') {
      setFormData((prev) => ({ ...prev, withTax: true, taxType: 'Service Tax' as any, isInterState: false }));
    }
  };

  const handleApplyDefaultGodown = (gId: string) => {
    setDefaultGodownId(gId);
    setFormData((prev) => ({
      ...prev,
      items: (prev.items || []).map((it: any) => ({
        ...it,
        godownId: it.godownId || gId,
      })),
    }));
  };

  // Extra shortcuts (F3, Alt+L, PgUp/PgDn, Ctrl+P) are handled in capture phase inside handleKeyDown above

  const activeCurrencySymbol = selectedDisplayCurrency === 'BASE' ? currencySymbol : selectedDisplayCurrency;
  const activeTypeKey = voucherShortCodeMap[formData.type as string] || 'F10';
  const showPartySpFields = formData.mode !== 'Double Entry' && !['Stock Journal', 'Manufacturing Journal', 'Physical Stock'].includes(formData.type as string);
  const showSalesPurchaseLedger =
    formData.mode === 'Invoice' &&
    ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out'].includes(formData.type as string);
  const isSalesSideLabel = ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(formData.type as string);
  const hasVisibleTaxLines =
    formData.mode !== 'Double Entry' &&
    formData.withTax &&
    !NON_TAX_VOUCHER_TYPES.includes(formData.type as string) &&
    ((Number(formData.cgst) || 0) > 0 ||
      (Number(formData.sgst) || 0) > 0 ||
      (Number(formData.utgst) || 0) > 0 ||
      (Number(formData.igst) || 0) > 0 ||
      (Number(formData.vatAmount) || 0) > 0 ||
      (Number(formData.tdsAmount) || 0) > 0 ||
      (Number(formData.exciseAmount) || 0) > 0 ||
      (Number(formData.serviceTaxAmount) || 0) > 0);

  return (
    <div className="flex-1 flex flex-col h-full bg-[#f4f6f9] dark:bg-[#07111e] overflow-hidden print:overflow-visible print:h-auto font-sans text-slate-900 dark:text-slate-100">
      <div className={showPrintPreview ? "print:hidden flex-1 flex flex-col h-full overflow-hidden" : "flex-1 flex flex-col h-full overflow-hidden"}>
        {viewMode === 'entry' ? (
          <>
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Airy Cloud Accounting Voucher Header */}
              <header className="h-12 bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white flex items-center justify-between px-3.5 gap-2 shrink-0 border-b border-slate-200 dark:border-slate-800 z-30 select-none no-print">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard')}
                    title="Back to Dashboard"
                    className="shrink-0 cursor-pointer flex items-center"
                  >
                    <SmartAccountingLogo variant="light" size="sm" showWordmark={false} />
                  </button>

                  {/* Teal Voucher Type Dropdown */}
                  <div className="relative">
                    <button
                      type="button"
                      data-keep-color="true"
                      onClick={() => setIsTypeDropdownOpen((p) => !p)}
                      className="h-8 px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-3 min-w-[148px] justify-between transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <span>{formData.type} ({activeTypeKey})</span>
                      <ChevronDown size={13} className="text-white/90 shrink-0" />
                    </button>
                    {isTypeDropdownOpen && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setIsTypeDropdownOpen(false)} />
                        <div className="absolute left-0 mt-1.5 w-56 bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1.5 z-50">
                          {primaryVoucherTypes.map((vt) => (
                            <button
                              key={vt.type}
                              type="button"
                              onClick={() => {
                                applyVoucherType(vt.type);
                                setIsTypeDropdownOpen(false);
                              }}
                              className={`w-full px-3.5 py-2 text-left text-[12px] flex items-center justify-between hover:bg-slate-50 dark:hover:bg-white/6 cursor-pointer ${
                                formData.type === vt.type ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-800 dark:text-teal-300 font-semibold' : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <span>{vt.label}</span>
                              <span className="text-[11px] font-mono text-slate-400">{vt.key}</span>
                            </button>
                          ))}
                          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                          <button
                            type="button"
                            onClick={() => {
                              setIsTypeDropdownOpen(false);
                              setIsOtherVouchersOpen(true);
                            }}
                            className="w-full px-3.5 py-2 text-left text-[12px] flex items-center justify-between text-teal-700 dark:text-teal-300 font-semibold hover:bg-slate-50 dark:hover:bg-white/6 cursor-pointer"
                          >
                            <span>Other Vouchers…</span>
                            <span className="text-[11px] font-mono text-slate-400">F10</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  <span className="text-slate-200 dark:text-slate-700 text-sm hidden sm:inline">|</span>
                  <span className="text-[13px] font-bold text-slate-900 dark:text-white truncate max-w-[260px] sm:max-w-[380px]">
                    {activeCompany?.name || 'Smart Accounting'}
                  </span>
                  {isEditing && (
                    <span className="text-[10.5px] font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/15 border border-teal-200 dark:border-teal-500/30 px-2 py-0.5 rounded-md whitespace-nowrap">
                      Editing
                    </span>
                  )}
                </div>

                {/* Right Stepper, Menu Dropdown, Close */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="hidden sm:flex items-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden h-8">
                    <button
                      type="button"
                      onClick={() => handleStepVoucher('prev')}
                      title="Previous saved voucher (PgUp)"
                      className="px-2 h-full hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer flex items-center"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStepVoucher('new')}
                      title="Start a new voucher"
                      className="px-3 h-full text-[11.5px] font-semibold text-slate-800 dark:text-white border-x border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      {isEditing ? `#${formData.voucherNumber}` : 'New'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStepVoucher('next')}
                      title="Next saved voucher (PgDn)"
                      className="px-2 h-full hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer flex items-center"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setIsMoreMenuOpen((p) => !p)}
                      className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <MoreHorizontal size={14} />
                      <span>Menu</span>
                    </button>
                    {isMoreMenuOpen && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setIsMoreMenuOpen(false)} />
                        <div className="absolute right-0 mt-1 w-56 bg-white text-slate-900 border border-slate-300 rounded-[4px] shadow-xl py-1 z-50 text-[12px]">
                          <button
                            type="button"
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              setViewMode('list');
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center justify-between cursor-pointer"
                          >
                            <span className="flex items-center gap-2"><FileText size={13} className="text-slate-500" /> Day Book / List</span>
                            <span className="text-[10.5px] font-mono text-slate-400">Alt+F</span>
                          </button>
                          {formData.type === 'Sales' && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsMoreMenuOpen(false);
                                const cashLedger = ledgers.find((l) => l.group === 'Cash-in-Hand')?.id || '';
                                setFormData((prev) => ({
                                  ...prev,
                                  isPos: !prev.isPos,
                                  ledgerId: !prev.isPos ? (prev.ledgerId || cashLedger) : prev.ledgerId,
                                  posPaymentMode: prev.posPaymentMode || 'Cash',
                                }));
                              }}
                              className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                            >
                              <ShoppingBag size={13} className="text-[#0f766e]" />
                              <span>{formData.isPos ? 'Switch to Standard Invoice' : 'Switch to POS Invoice'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              setIsBillScannerOpen(true);
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                          >
                            <Sparkles size={13} className="text-amber-600" /> Scan Purchase Bill
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              setIsBankScannerOpen(true);
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                          >
                            <Upload size={13} className="text-sky-600" /> Scan Bank Statement
                          </button>
                          <div className="my-1 border-t border-slate-200" />
                          <button
                            type="button"
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              setIsMoreDetailsOpen(true);
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center justify-between cursor-pointer"
                          >
                            <span className="flex items-center gap-2"><SlidersHorizontal size={13} className="text-slate-500" /> More Details &amp; Tax</span>
                            <span className="text-[10.5px] font-mono text-slate-400">Dtl</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              handleSaveTemplate();
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                          >
                            <Copy size={13} className="text-slate-500" /> Save as Template
                          </button>
                          {isEditing && editingId && (
                            <>
                              <div className="my-1 border-t border-slate-200" />
                              {['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Delivery Note', 'Receipt Note', 'Sales Order', 'Purchase Order'].includes(formData.type as string) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsMoreMenuOpen(false);
                                    const v = vouchers.find((x) => x.id === editingId);
                                    if (v) setEinvoiceVoucher(v);
                                  }}
                                  className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer text-emerald-700 font-medium"
                                >
                                  <QrCode size={13} /> e-Invoice / EWB
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setIsMoreMenuOpen(false);
                                  const v = vouchers.find((x) => x.id === editingId);
                                  if (v) setAuditModalVoucher(v);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                              >
                                <ShieldCheck size={13} className="text-amber-600" /> Edit History
                              </button>
                              {formData.status !== 'Cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsMoreMenuOpen(false);
                                    const v = vouchers.find((x) => x.id === editingId);
                                    if (v) handleCancelVoucher(v);
                                  }}
                                  className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center justify-between cursor-pointer"
                                >
                                  <span>Cancel Voucher</span>
                                  <span className="text-[10.5px] font-mono text-slate-400">Alt+X</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setIsMoreMenuOpen(false);
                                  const v = vouchers.find((x) => x.id === editingId);
                                  if (v) handleDelete(v);
                                }}
                                className="w-full px-3 py-1.5 text-left hover:bg-rose-50 text-rose-700 flex items-center justify-between cursor-pointer"
                              >
                                <span>Delete Voucher</span>
                                <span className="text-[10.5px] font-mono text-rose-400">Alt+D</span>
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    title={isFullscreen ? 'Exit Full Screen App (Esc)' : 'Open App in Full Screen'}
                    aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen App'}
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                      isFullscreen
                        ? 'bg-teal-50 dark:bg-teal-500/15 border-teal-200 dark:border-teal-500/40 text-teal-800 dark:text-teal-300'
                        : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>

                  <button
                    type="button"
                    onClick={handleCloseVoucherScreen}
                    title="Close back to Smart Desk (Esc)"
                    className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 hover:border-rose-200 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              </header>

              {error && (
                <div className="mx-3 mt-2 p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-[3px] flex items-start gap-2 no-print text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <span className="font-bold mr-1">Database Error:</span>
                    {error.includes('https://console.firebase.google.com') ? (
                      <a
                        href={error.match(/https:\/\/console\.firebase\.google\.com[^\s]*/)?.[0]}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline text-rose-800"
                      >
                        Build required index in Firebase Console
                      </a>
                    ) : (
                      <span>{error}</span>
                    )}
                  </div>
                </div>
              )}

              {/* Split Workspace: Crisp White Entry Sheet + Right Slim QUICK KEYS Panel */}
              <div className="flex-1 flex min-h-0 overflow-hidden">
                <form
                  onSubmit={handleSubmit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                      const target = e.target as HTMLElement | null;
                      if (!target) return;
                      if (target.hasAttribute('data-scan-input')) return;
                      if (target.tagName === 'TEXTAREA' && e.shiftKey) return;
                      const isSubmitBtn = target.tagName === 'BUTTON' && (target as HTMLButtonElement).type === 'submit';
                      if (!isSubmitBtn) {
                        e.preventDefault();
                      }
                    }
                  }}
                  className={`flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden ${formData.isPos && formData.type === 'Sales' ? 'bg-[#e8eef5] p-3' : 'bg-white tally-voucher-entry'}`}
                >
              {formData.isPos && formData.type === 'Sales' ? (
                /* Dynamic POS Workspace */
                <div className="flex-1 flex flex-col lg:flex-row gap-4 overflow-hidden h-full">
                  {/* Left Column: Items Selection & Shopping Cart (60%) */}
                  <div className="flex-1 flex flex-col min-w-0 bg-white shadow-sm border border-slate-200 rounded-xl overflow-hidden h-full">
                    {/* Fast Search Input */}
                    <div className="p-3 bg-slate-50 border-b border-slate-200 flex gap-2 items-center">
                      <div className="flex-1 relative">
                        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          ref={posSearchInputRef}
                          type="text"
                          data-scan-input="true"
                          placeholder="Scan Barcode / Search by Name, SKU or HSN (Enter to Add)..."
                          value={posSearchTerm}
                          onChange={(e) => setPosSearchTerm(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.stopPropagation();
                              const q = posSearchTerm.trim();
                              if (!q) return;
                              const ok = handleBarcodeScan(q, false);
                              if (ok) {
                                playScanBeep(true);
                                setPosSearchTerm('');
                                refocusScanInput();
                                return;
                              }
                              const partialMatches = products.filter((p) => matchesProductSearch(p, q));
                              if (partialMatches.length === 1) {
                                addMatchedProductToBill(partialMatches[0]);
                                playScanBeep(true);
                                setPosSearchTerm('');
                                refocusScanInput();
                              } else {
                                playScanBeep(false);
                                setScannerInitialUnmatchedCode(q);
                                setIsCameraScannerOpen(true);
                              }
                            }
                          }}
                          className="search-input w-full bg-white border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 pl-9 pr-4 py-2 text-xs font-bold font-mono outline-none rounded-lg transition-all shadow-xs"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setScannerInitialUnmatchedCode(null);
                          setIsCameraScannerOpen(true);
                        }}
                        className="p-2 bg-emerald-600 text-white hover:bg-emerald-500 rounded-lg transition-all text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                        title="Scan Barcode / QR using Camera"
                      >
                        <ScanLine size={14} /> <span className="hidden sm:inline">Scan</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQuickProductTargetIndex(formData.items?.length || 0);
                          setIsQuickProductModalOpen(true);
                        }}
                        className="p-2 bg-blue-50 text-blue-700 hover:bg-[#0f2942] hover:text-white rounded-lg border border-blue-200 transition-all text-xs font-bold uppercase tracking-wider flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Plus size={14} /> Add Product
                      </button>
                    </div>

                    {/* Product Fast Tap Cards List */}
                    <div className="px-3 py-2 bg-slate-100 border-b border-gray-200 max-h-36 overflow-y-auto select-none no-print">
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5">
                        {products
                          .filter(p => matchesProductSearch(p, posSearchTerm))
                          .slice(0, 12)
                          .map(product => {
                            const cartCount = (formData.items || []).find(i => i.productId === product.id)?.quantity || 0;
                            return (
                                <button
                                  key={product.id}
                                  type="button"
                                  onClick={() => handlePosAddProduct(product)}
                                  className="p-1.5 bg-white border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/70 text-left transition-all rounded-lg shadow-2xs relative group flex flex-col justify-between cursor-pointer"
                                >
                                  {cartCount > 0 && (
                                    <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-[9px] font-bold text-white shadow-sm ring-1 ring-white">
                                      {cartCount}
                                    </span>
                                  )}
                                  <span className="text-[10px] font-bold text-slate-800 line-clamp-1 group-hover:text-[#0f2942] leading-tight uppercase font-mono">{product.name}</span>
                                  <span className="text-[9px] text-[#0f2942] font-black font-mono mt-0.5 flex items-center gap-1">
                                    <span>{formatCurrency(resolvePriceListItemRate(activePriceList, product, 1, true).rate)}</span>
                                    {resolvePriceListItemRate(activePriceList, product, 1, true).source !== 'standard' && (
                                      <span className="text-[7.5px] px-1 rounded bg-emerald-100 text-emerald-800 font-bold">PL</span>
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          {products.length === 0 && (
                            <div className="col-span-full py-3 text-center text-xs text-slate-400 italic font-mono">No products added. Add or import them.</div>
                          )}
                        </div>
                      </div>

                      {/* Mall Last-Scanned Item Banner */}
                      {lastScannedFlash && (
                        <div className="px-3 py-2 bg-emerald-950 text-white border-b border-emerald-700 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-7 h-7 rounded-lg bg-emerald-500 text-emerald-950 flex items-center justify-center shrink-0">
                              <CheckCircle2 size={16} />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-[9px] uppercase tracking-wider font-black text-emerald-300">Just Scanned</span>
                                {lastScannedFlash.sku && (
                                  <span className="text-[10px] font-mono text-amber-200">SKU: {lastScannedFlash.sku}</span>
                                )}
                                <span className="text-[10px] font-mono text-emerald-200/80">{lastScannedFlash.barcode}</span>
                              </div>
                              <p className="text-xs font-extrabold text-white truncate">{lastScannedFlash.name}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right font-mono">
                              <p className="text-[10px] text-emerald-200">
                                {lastScannedFlash.qty} {lastScannedFlash.unit} × {formatCurrency(lastScannedFlash.rate)}
                              </p>
                              <p className="text-xs font-black text-amber-300">{formatCurrency(lastScannedFlash.amount)}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setLastScannedFlash(null)}
                              className="p-1 text-emerald-300 hover:text-white rounded cursor-pointer"
                              aria-label="Dismiss scanned ticker"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Active Cart/Invoice Table Container */}
                      <div className="flex-1 overflow-y-auto">
                        <table className="w-full text-[11px] font-mono border-collapse select-text">
                          <thead>
                            <tr className="bg-[#0f2942] text-amber-300 uppercase tracking-wider border-b border-slate-700 select-none">
                              <th className="py-2 px-3 text-left w-6">#</th>
                              <th className="py-2 px-2 text-left">Product Name</th>
                              <th className="py-2 px-2 text-center w-28">Qty</th>
                              <th className="py-2 px-2 text-right w-20">Rate</th>
                              <th className="py-2 px-2 text-right w-16">Disc %</th>
                              <th className="py-2 px-3 text-right w-24">Amount</th>
                              <th className="py-2 px-2 text-center w-8"></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {(formData.items || []).map((item: any, index: number) => {
                              const isPlaceholder = !item.productId;
                              const product = products.find(p => p.id === item.productId);
                              const isJustScanned = Boolean(item.productId && highlightedProductId === item.productId);
                              return (
                                <tr
                                  key={index}
                                  data-scanned-row={item.productId || ''}
                                  className={`transition-colors ${
                                    isJustScanned
                                      ? 'bg-emerald-50 ring-2 ring-inset ring-emerald-400'
                                      : 'even:bg-slate-50/70 hover:bg-blue-50/60'
                                  } ${isPlaceholder ? 'opacity-40' : ''}`}
                                >
                                  <td className="py-1.5 px-3 font-semibold text-slate-400 text-center">{index + 1}</td>
                                  <td className="py-1.5 px-2 font-bold text-slate-800">
                                    {isPlaceholder ? (
                                      <span className="text-slate-400 italic font-medium">Select a product or tap above...</span>
                                    ) : (
                                      <div className="flex flex-col">
                                        <div className="flex items-center gap-1.5">
                                          <span>{item.productName || product?.name}</span>
                                          {isJustScanned && (
                                            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-black uppercase tracking-wider">
                                              Scanned
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[9px] text-slate-400 font-normal">
                                          {product?.sku ? `SKU: ${product.sku} · ` : ''}
                                          {product ? `Code: ${product.barcode || getProductBarcode(product)}` : ''}
                                          {product?.hsnCode ? ` · HSN: ${product.hsnCode}` : ''}
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-1.5 px-2">
                                    {!isPlaceholder && (
                                      <div className="flex items-center justify-center space-x-1 select-none">
                                        <button
                                          type="button"
                                          onClick={() => handlePosAdjustQuantity(index, -1)}
                                          className="h-6 w-6 flex items-center justify-center bg-slate-200 hover:bg-slate-300 text-slate-800 rounded font-black border border-slate-300 active:scale-95 transition-all text-xs cursor-pointer"
                                        >
                                          -
                                        </button>
                                        <input
                                          type="number"
                                          min="1"
                                          value={item.quantity !== undefined ? item.quantity : 1}
                                          onChange={(e) => updateItem(index, 'quantity', e.target.value === '' ? '' : Number(e.target.value))}
                                          className="w-10 bg-white border border-slate-300 focus:bg-blue-50/50 focus:border-[#0f2942] focus:ring-0 p-0 text-center text-[10px] font-bold h-6 rounded-md outline-none font-mono"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handlePosAdjustQuantity(index, 1)}
                                          className="h-6 w-6 flex items-center justify-center bg-slate-200 hover:bg-slate-300 text-slate-800 rounded font-black border border-slate-300 active:scale-95 transition-all text-xs cursor-pointer"
                                        >
                                          +
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-1.5 px-2 text-right">
                                    {!isPlaceholder && (
                                      <input
                                        type="number"
                                        value={item.rate !== undefined ? item.rate : 0}
                                        onChange={(e) => updateItem(index, 'rate', e.target.value === '' ? '' : Number(e.target.value))}
                                        className="w-16 bg-transparent hover:bg-white focus:bg-blue-50/50 border-0 focus:border focus:border-[#0f2942] rounded-md p-0 px-1 text-right text-[10px] font-bold outline-none font-mono focus:ring-0 h-6"
                                      />
                                    )}
                                  </td>
                                  <td className="py-1.5 px-2 text-right">
                                    {!isPlaceholder && (
                                      <input
                                        type="number"
                                        value={item.discount !== undefined ? item.discount : ''}
                                        placeholder="0"
                                        onChange={(e) => updateItem(index, 'discount', e.target.value === '' ? '' : Number(e.target.value))}
                                        className="w-12 bg-transparent hover:bg-white focus:bg-blue-50/50 border-0 focus:border focus:border-[#0f2942] rounded-md p-0 px-1 text-right text-[10px] font-bold outline-none font-mono focus:ring-0 h-6"
                                      />
                                    )}
                                  </td>
                                  <td className="py-1.5 px-3 text-right font-extrabold text-[#0f2942]">
                                    {isPlaceholder ? '-' : formatCurrency(item.amount)}
                                  </td>
                                  <td className="py-1.5 px-2 text-center text-rose-500 hover:text-rose-700">
                                    {!isPlaceholder && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const newItems = (formData.items || []).filter((_: any, i: number) => i !== index);
                                          setFormData(prev => ({ ...prev, items: newItems.length > 0 ? newItems : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }] }));
                                        }}
                                        className="p-1 hover:bg-rose-50 rounded cursor-pointer"
                                      >
                                        <Trash size={12} className="mx-auto" />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Right Column: Customer & Checkout Panel */}
                    <div className="w-full lg:w-[380px] shrink-0 flex flex-col bg-[#0b1c36] text-slate-100 rounded-xl border border-slate-700 shadow-lg overflow-hidden h-full font-mono">
                      {/* Customer Selection block */}
                      <div className="p-4 border-b border-slate-800 space-y-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] uppercase font-bold text-sky-300 tracking-wider">Party A/c (Customer)</label>
                            <div className="flex items-center gap-2">
                              {formData.ledgerId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const selectedLedger = ledgers.find(l => l.id === formData.ledgerId);
                                    if (selectedLedger) {
                                      setQuickLedgerTarget('ledgerId');
                                      setQuickLedgerData(selectedLedger);
                                      setIsQuickLedgerModalOpen(true);
                                    }
                                  }}
                                  className="text-[9px] font-bold uppercase text-sky-300 flex items-center gap-1 hover:underline cursor-pointer"
                                  title="Edit Ledger"
                                >
                                  <Edit2 size={12} /> Edit
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickLedgerTarget('ledgerId');
                                  setQuickLedgerData({ name: '', group: 'Current Assets', openingBalance: 0, currentBalance: 0 });
                                  setIsQuickLedgerModalOpen(true);
                                }}
                                className="text-[9px] font-bold uppercase text-amber-300 flex items-center gap-1 hover:underline cursor-pointer"
                              >
                                <Plus size={12} /> Add
                              </button>
                            </div>
                          </div>
                          <select
                            required
                            value={formData.ledgerId || ''}
                            onChange={(e) => handlePartyLedgerChange(e.target.value)}
                            className="w-full bg-slate-800 text-white font-bold text-xs p-2.5 rounded-lg border border-slate-700 outline-none focus:border-amber-400 focus:bg-slate-700 cursor-pointer"
                          >
                          <option value="">Select Customer / walk-in ledger</option>
                          {ledgers
                            .filter(l => l.group === 'Cash-in-Hand' || l.group === 'Sundry Debtors')
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .map(l => (
                              <option key={l.id} value={l.id}>{l.name} ({l.group})</option>
                            ))}
                        </select>
                        {applicablePriceLists.length > 0 && (
                          <div className="pt-1.5 flex items-center gap-2">
                            <Tag size={11} className="text-amber-300 shrink-0" />
                            <select
                              value={activePriceList?.id || ''}
                              onChange={(e) => handleSelectPriceList(e.target.value)}
                              className="flex-1 bg-slate-800 text-amber-200 font-bold text-[10.5px] px-2 py-1 rounded border border-slate-700 outline-none focus:border-amber-400 cursor-pointer"
                              title="Price Level for this POS bill"
                            >
                              <option value="">Standard Rate</option>
                              {applicablePriceLists.map((pl) => (
                                <option key={pl.id} value={pl.id}>
                                  {pl.name}{pl.isDefault ? ' (Default)' : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] uppercase font-bold text-sky-300 tracking-wider">Sales Ledger</label>
                          <select
                            required
                            value={formData.salesPurchaseLedgerId || ''}
                            onChange={(e) => setFormData(prev => ({ ...prev, salesPurchaseLedgerId: e.target.value }))}
                            className="w-full bg-slate-800 text-white font-bold text-[10px] p-2 rounded-lg border border-slate-700 outline-none cursor-pointer"
                          >
                            <option value="">Select Sales A/c</option>
                            {ledgers
                              .filter(l => l.group === 'Sales Accounts')
                              .map(l => (
                                <option key={l.id} value={l.id}>{l.name}</option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] uppercase font-bold text-sky-300 tracking-wider">Voucher No</label>
                          <input
                            type="text"
                            value={formData.voucherNumber}
                            onChange={(e) => setFormData(prev => ({ ...prev, voucherNumber: e.target.value }))}
                            className="w-full bg-slate-800 text-slate-300 font-bold text-[10px] p-2 rounded-lg border border-slate-700 outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Numeric Cash register total display section */}
                    <div className="p-4 bg-[#09182e] border-b border-slate-800 flex flex-col items-stretch space-y-2">
                      <div className="flex justify-between text-xs text-slate-400">
                        <span>SUB-TOTAL:</span>
                        <span>{formatCurrency(formData.amount || 0)}</span>
                      </div>
                      
                      {formData.withTax !== false && (
                        <div className="space-y-1 text-[11px] text-slate-400 font-normal">
                          {gstSlabBreakdown.length > 1 ? (
                            gstSlabBreakdown.map(slab => (
                              <div key={slab.rate} className="flex justify-between">
                                <span>
                                  {formData.isInterState
                                    ? `IGST (${slab.rate}%):`
                                    : formData.useUtgst
                                      ? `CGST+UTGST (${slab.rate}%):`
                                      : `CGST+SGST (${slab.rate}%):`}
                                </span>
                                <span>{formatCurrency(formData.isInterState ? slab.igst : slab.cgst + slab.sgst + slab.utgst)}</span>
                              </div>
                            ))
                          ) : formData.isInterState ? (
                            <div className="flex justify-between">
                              <span>IGST ({gstSlabBreakdown[0]?.rate ?? formData.gstRate}%):</span>
                              <span>{formatCurrency(formData.igst || 0)}</span>
                            </div>
                          ) : (
                            <div className="flex justify-between">
                              <span>CGST/{formData.useUtgst ? 'UTGST' : 'SGST'} ({((gstSlabBreakdown[0]?.rate ?? formData.gstRate) || 18) / 2}% each):</span>
                              <span>{formatCurrency((formData.cgst || 0) + (formData.useUtgst ? (formData.utgst || 0) : (formData.sgst || 0)))}</span>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between bg-[#0f2942] border border-slate-700 p-2.5 rounded-lg">
                        <span className="text-xs font-black text-sky-300 tracking-widest">NET PAYABLE:</span>
                        <span className="text-xl font-black text-amber-300 tracking-wider">
                          {formatCurrency(formData.totalAmount || 0)}
                        </span>
                      </div>
                    </div>

                    {/* Checkout & Payment Modes section */}
                    <div className="p-4 flex-1 space-y-3.5 overflow-y-auto font-mono">
                      <div className="space-y-1.5">
                        <label className="text-[10px] uppercase font-bold text-sky-300 tracking-wider">Payment Mode</label>
                        <div className="grid grid-cols-3 gap-1">
                          {['Cash', 'Card', 'Multi-Mode'].map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setFormData(prev => ({
                                  ...prev,
                                  posPaymentMode: mode as any,
                                  posCashReceived: prev.posCashReceived || prev.totalAmount || 0,
                                  posCashReturned: Math.max(0, (prev.posCashReceived || prev.totalAmount || 0) - (prev.totalAmount || 0)),
                                  posCardAmount: prev.totalAmount || 0,
                                  posCashAmount: Math.floor((prev.totalAmount || 0) / 2),
                                  posCardAmountMulti: Math.ceil((prev.totalAmount || 0) / 2)
                              }))}
                              className={`p-2 font-bold text-[10px] uppercase transition-all rounded-lg text-center border cursor-pointer ${
                                formData.posPaymentMode === mode
                                  ? 'bg-amber-400 text-[#0f2942] border-amber-400 shadow font-extrabold'
                                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Payment Inputs conditional on mode */}
                      {formData.posPaymentMode === 'Cash' && (
                        <div className="p-3 bg-[#09182e] rounded-lg border border-slate-700 space-y-2">
                          <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Cash Received ({currencySymbol})</label>
                          <div className="relative">
                            <input
                              type="number"
                              min="0"
                              value={formData.posCashReceived !== undefined ? formData.posCashReceived : ''}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Number(e.target.value);
                                setFormData(prev => ({
                                  ...prev,
                                  posCashReceived: val,
                                  posCashReturned: Math.max(0, val - (prev.totalAmount || 0))
                                }));
                              }}
                              className="w-full bg-slate-800 text-white font-black text-sm p-2 rounded-lg border border-slate-700 outline-none focus:border-amber-400 focus:ring-0"
                              placeholder="Enter Cash Received"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const roundedVal = Math.ceil(formData.totalAmount || 0);
                                setFormData(prev => ({
                                  ...prev,
                                  posCashReceived: roundedVal,
                                  posCashReturned: Math.max(0, roundedVal - (prev.totalAmount || 0))
                                }));
                              }}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-bold bg-slate-700 hover:bg-slate-600 text-amber-300 px-1.5 py-0.5 rounded transition-all cursor-pointer"
                            >
                              EXACT
                            </button>
                          </div>
                          
                          {/* Quick Denominations click targets */}
                          <div className="flex gap-1.5 pt-1">
                            {[100, 200, 500, 2000].map(demon => (
                              <button
                                key={demon}
                                type="button"
                                onClick={() => {
                                  const currentTotal = formData.totalAmount || 0;
                                  const newVal = demon >= currentTotal ? demon : (Math.ceil(currentTotal / demon) * demon);
                                  setFormData(prev => ({
                                    ...prev,
                                    posCashReceived: newVal,
                                    posCashReturned: Math.max(0, newVal - currentTotal)
                                  }));
                                }}
                                className="flex-1 bg-slate-800 hover:bg-slate-700 active:scale-95 transition-all py-1 text-[9px] font-bold text-slate-300 rounded border border-slate-700 font-mono cursor-pointer"
                              >
                                {currencySymbol}{demon}
                              </button>
                            ))}
                          </div>

                          <div className="flex items-center justify-between border-t border-slate-800 pt-2 mt-1">
                            <span className="text-[10px] text-slate-400 uppercase">Change returned:</span>
                            <span className="text-sm font-black text-emerald-400">
                              {formatCurrency(formData.posCashReturned || 0)}
                            </span>
                          </div>
                        </div>
                      )}

                      {formData.posPaymentMode === 'Card' && (
                        <div className="p-3 bg-[#09182e] rounded-lg border border-slate-700 space-y-1.5 font-bold text-[10px] leading-relaxed text-sky-300 flex items-center gap-2">
                          <Check size={14} className="text-sky-400 shrink-0 select-none" />
                          <span>Charge terminal for card payment of: {formatCurrency(formData.totalAmount || 0)}.</span>
                        </div>
                      )}

                      {formData.posPaymentMode === 'Multi-Mode' && (
                        <div className="p-3 bg-[#0a141a]/60 rounded border border-slate-800 space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label className="text-[9px] uppercase font-bold text-slate-400 tracking-wider">Cash portion</label>
                              <input
                                type="number"
                                value={formData.posCashAmount !== undefined ? formData.posCashAmount : ''}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? 0 : Number(e.target.value);
                                  setFormData(prev => ({
                                    ...prev,
                                    posCashAmount: val,
                                    posCardAmount: Math.max(0, (prev.totalAmount || 0) - val)
                                  }));
                                }}
                                className="w-full bg-slate-800 text-white font-bold text-[11px] p-2 rounded border border-slate-700 outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[9px] uppercase font-bold text-slate-400 tracking-wider">Card portion</label>
                              <input
                                type="number"
                                value={formData.posCardAmount !== undefined ? formData.posCardAmount : ''}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? 0 : Number(e.target.value);
                                  setFormData(prev => ({
                                    ...prev,
                                    posCardAmount: val,
                                    posCashAmount: Math.max(0, (prev.totalAmount || 0) - val)
                                  }));
                                }}
                                className="w-full bg-slate-800 text-white font-bold text-[11px] p-2 rounded border border-slate-700 outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Narration Memo textarea */}
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider flex items-center justify-between">
                          <span>Memo Note</span>
                          <button
                            type="button"
                            onClick={handleAiNarration}
                            className="text-[9px] text-amber-300 hover:underline flex items-center gap-0.5 font-bold"
                          >
                            <Sparkles size={10} /> Suggest Auto
                          </button>
                        </label>
                        <textarea
                          value={formData.narration}
                          onChange={(e) => setFormData(prev => ({ ...prev, narration: e.target.value }))}
                          className="w-full bg-slate-800 text-white border border-slate-700 rounded-md p-2 text-[10px] outline-none h-11 resize-none font-semibold font-mono"
                          placeholder="Quick walk-in memo narration..."
                        />
                      </div>
                    </div>

                    {/* Massive Checkout Trigger Footer bar */}
                    <div className="p-3 bg-[#09182e] border-t border-slate-800 flex gap-2 select-none no-print">
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, isPos: false }))}
                        className="px-3 bg-slate-800 hover:bg-slate-700 outline-none font-bold text-[10px] uppercase rounded-md text-slate-300 transition-colors shrink-0 cursor-pointer"
                      >
                        Standard Bill
                      </button>
                      <button
                        type="submit"
                        disabled={!formData.ledgerId || !formData.items?.[0]?.productId}
                        className="flex-1 bg-amber-400 hover:bg-amber-300 py-2.5 uppercase font-black text-xs text-[#0f2942] text-center rounded-md shadow-md active:scale-[0.98] transition-all disabled:opacity-40 disabled:scale-100 flex items-center justify-center gap-1.5 cursor-pointer font-sans"
                      >
                        <ShoppingBag size={14} /> Accept &amp; Print (Ctrl+A)
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Main Scrollable Classic White Voucher Sheet */}
                  <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 text-slate-800 flex flex-col">
                    {/* Optional / Post-Dated / Cancelled Banner */}
                    {formData.status && formData.status !== 'Regular' && (
                      <div className={`px-3 py-1.5 mb-2.5 rounded-[3px] border text-[11.5px] font-semibold text-center ${
                        formData.status === 'Optional' ? 'bg-amber-50 text-amber-900 border-amber-300' :
                        formData.status === 'Post-Dated' ? 'bg-blue-50 text-[#0c2038] border-blue-200' :
                        'bg-rose-50 text-rose-700 border-rose-200 line-through'
                      }`}>
                        {formData.status} Voucher — will not affect financial ledger balances
                      </div>
                    )}

                    {/* Row 1: Type Badge, No., Ref No. & Right Date */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-slate-200">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-[3px] bg-[#0f766e] text-white text-[12px] font-bold tracking-tight">
                          {formData.type}
                        </span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-[3px] bg-slate-100 border border-slate-300 text-[#0c2038] text-[10.5px] font-semibold tracking-tight">
                          {activeModeBadgeLabel}
                        </span>
                        <label className="flex items-center gap-1.5 text-[12px]">
                          <span className="text-slate-600 font-medium">No.</span>
                          <input
                            type="text"
                            ref={firstInputRef}
                            data-tally-field="voucherNumber"
                            value={formData.voucherNumber}
                            onChange={(e) => setFormData({ ...formData, voucherNumber: e.target.value })}
                            className="w-28 bg-transparent hover:bg-slate-50 focus:bg-white border border-transparent focus:border-[#0f766e] rounded-[3px] px-1.5 py-0.5 font-mono font-bold text-[12.5px] text-slate-900 outline-none"
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-[12px] pl-1">
                          <span className="text-slate-600 font-medium">Ref No.:</span>
                          <input
                            type="text"
                            data-tally-field="referenceOrderNo"
                            value={formData.referenceOrderNo || ''}
                            onChange={(e) => setFormData({ ...formData, referenceOrderNo: e.target.value })}
                            placeholder="Optional"
                            className="w-36 bg-transparent hover:bg-slate-50 focus:bg-white border border-transparent focus:border-[#0f766e] rounded-[3px] px-1.5 py-0.5 text-[12px] text-slate-800 placeholder:text-slate-400 outline-none"
                          />
                        </label>
                      </div>

                      <div className="text-right">
                        <div className="relative inline-flex items-center gap-1.5 cursor-pointer group">
                          <Calendar size={13} className="text-[#0f766e]" />
                          <span
                            onClick={() => {
                              try {
                                dateInputRef.current?.showPicker?.();
                              } catch {
                                dateInputRef.current?.focus();
                              }
                            }}
                            className="text-[12.5px] font-bold text-slate-900 font-mono tabular-nums group-hover:text-[#0f766e] transition-colors"
                          >
                            {formatDateForDisplay(formData.date)}
                          </span>
                          <input
                            ref={dateInputRef}
                            type="date"
                            data-tally-field="date"
                            value={formData.date}
                            onChange={(e) => {
                              const next = e.target.value;
                              if (!isAllowedDemoVoucherDate(next)) {
                                toast.error('Demo Mode restriction: Voucher date must be the 1st or 2nd of any month.');
                                return;
                              }
                              setFormData({ ...formData, date: next });
                            }}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                            title="Change Voucher Date (F2)"
                          />
                        </div>
                        <div className="text-[10.5px] text-slate-500 font-medium leading-tight">
                          {getDayName(formData.date)}
                          {isDemoMode() ? ' · Demo (1/2/31)' : ''}
                          {' · F2'}
                        </div>
                      </div>
                    </div>

                    {/* Row 2: Currency + Zero-Value Voucher */}
                    <div className="py-2.5 flex flex-wrap items-center gap-4 border-b border-slate-100 text-[12px]">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-600 font-medium">Currency :</span>
                        <select
                          value={selectedDisplayCurrency}
                          onChange={(e) => setSelectedDisplayCurrency(e.target.value)}
                          className="h-7 px-2 border border-slate-300 rounded-[3px] bg-white text-[11.5px] font-semibold text-slate-800 outline-none focus:border-[#0f766e] cursor-pointer"
                        >
                          <option value="BASE">Base ({currencySymbol})</option>
                          <option value="$">USD ($)</option>
                          <option value="€">EUR (€)</option>
                          <option value="£">GBP (£)</option>
                          <option value="AED ">AED</option>
                          <option value="SAR ">SAR</option>
                          <option value="S$">SGD (S$)</option>
                        </select>
                      </div>
                      {!['Payment', 'Receipt', 'Contra'].includes(formData.type as string) && (
                        <label className="inline-flex items-center gap-2 cursor-pointer text-[11.5px] font-semibold text-slate-800 select-none">
                          <input
                            type="checkbox"
                            checked={isZeroValueVoucher}
                            onChange={(e) => setIsZeroValueVoucher(e.target.checked)}
                            className="w-3.5 h-3.5 rounded-[2px] border-slate-400 accent-[#0f766e] cursor-pointer"
                          />
                          <span>Zero-Value Voucher (Free Sample / Replacement)</span>
                        </label>
                      )}
                    </div>

                    {/* Row 3: Two-Column Classic Header Grid */}
                    {showPartySpFields && (
                      <div className="py-3 grid grid-cols-1 lg:grid-cols-12 gap-x-8 gap-y-2 items-start">
                        {/* Left Column: Party A/c name + Sales/Purchase Ledger */}
                        <div className="lg:col-span-7 space-y-2">
                          <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                            <label className="text-[12px] font-semibold text-slate-700">
                              {['Payment', 'Receipt', 'Contra'].includes(formData.type as string) && formData.mode === 'Normal'
                                ? 'Account :'
                                : 'Party A/c name :'}
                            </label>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <div className="flex-1 min-w-0">
                                <EasyPicker
                                  value={formData.ledgerId || ''}
                                  onChange={(val) => handlePartyLedgerChange(val)}
                                  options={partyPickerOptions}
                                  placeholder="Type or select party / customer / supplier..."
                                  tallyField="ledgerId"
                                  createNewLabel="+ Create New Party / Ledger (Alt+C)"
                                  className="!rounded-[3px] !border-[#0f766e] focus:!ring-1 focus:!ring-[#0f766e]/25 !py-1.5 !px-2.5 !text-[12px]"
                                  onAfterSelect={() => advanceFromField('ledgerId', 'next')}
                                  onEditSelected={(targetVal) => openCtrlEnterEditor('ledgerId', targetVal)}
                                  onCreateNew={() => {
                                    setQuickLedgerTarget('ledgerId');
                                    setQuickLedgerTargetIndex(null);
                                    postQuickModalFocusRef.current = formData.mode === 'Invoice' ? 'salesPurchaseLedgerId' : 'item-name-0';
                                    setQuickLedgerData({
                                      name: '',
                                      group: ['Purchase', 'Debit Note', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(formData.type as string) ? 'Sundry Creditors' : ['Sales', 'Credit Note', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(formData.type as string) ? 'Sundry Debtors' : 'Current Assets',
                                      openingBalance: 0,
                                      currentBalance: 0
                                    });
                                    setIsQuickLedgerModalOpen(true);
                                  }}
                                />
                              </div>
                            </div>
                          </div>

                          {showSalesPurchaseLedger && (
                            <div className="grid grid-cols-[120px_1fr] items-start gap-2">
                              <label className="text-[12px] font-semibold text-slate-700 pt-1.5">
                                {isSalesSideLabel ? 'Sales ledger :' : 'Purchase ledger :'}
                              </label>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <div className="flex-1 min-w-0">
                                    <EasyPicker
                                      value={formData.salesPurchaseLedgerId || ''}
                                      onChange={(val) => setFormData({ ...formData, salesPurchaseLedgerId: val })}
                                      options={spPickerOptions}
                                      placeholder={isSalesSideLabel ? 'Local Sales' : 'Local Purchase'}
                                      tallyField="salesPurchaseLedgerId"
                                      createNewLabel="+ Create New Account (Alt+C)"
                                      className="!rounded-[3px] !border-transparent hover:!border-slate-300 focus:!border-[#0f766e] !bg-transparent hover:!bg-slate-50 !py-1 !px-2 !text-[12px] !shadow-none !ring-0"
                                      onAfterSelect={() => advanceFromField('salesPurchaseLedgerId', 'next')}
                                      onEditSelected={(targetVal) => openCtrlEnterEditor('salesPurchaseLedgerId', targetVal)}
                                      onCreateNew={() => {
                                        setQuickLedgerTarget('salesPurchaseLedgerId');
                                        setQuickLedgerTargetIndex(null);
                                        postQuickModalFocusRef.current = 'item-name-0';
                                        setQuickLedgerData({
                                          name: isSalesSideLabel ? 'Sales A/c' : 'Purchase A/c',
                                          group: isSalesSideLabel ? 'Sales Accounts' : 'Purchase Accounts',
                                          openingBalance: 0,
                                          currentBalance: 0
                                        });
                                        setIsQuickLedgerModalOpen(true);
                                      }}
                                    />
                                  </div>
                                  {!isSalesSideLabel && matchingPurchaseLedgers.length === 0 && (
                                    <button
                                      type="button"
                                      onClick={handleCreateDefaultPurchaseLedger}
                                      className="px-2 py-1 bg-[#0c2038] text-white rounded-[3px] text-[10.5px] font-semibold cursor-pointer shrink-0"
                                    >
                                      + Auto A/c
                                    </button>
                                  )}
                                  {isSalesSideLabel && matchingSalesLedgers.length === 0 && (
                                    <button
                                      type="button"
                                      onClick={handleCreateDefaultSalesLedger}
                                      className="px-2 py-1 bg-[#0c2038] text-white rounded-[3px] text-[10.5px] font-semibold cursor-pointer shrink-0"
                                    >
                                      + Auto A/c
                                    </button>
                                  )}
                                </div>
                                <div className="px-2 pt-0.5 text-[11px] italic text-slate-500 font-mono tabular-nums">
                                  Current balance: {formatBalance(formData.ledgerId ? (ledgerBalances[formData.ledgerId] || 0) : 0)}
                                  {showItemSpLedgerCol && (
                                    <span className="ml-2 not-italic text-[10px] font-sans font-semibold text-amber-700">
                                      · Rate-wise ledgers active
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}

                          {!showSalesPurchaseLedger && (
                            <div className="grid grid-cols-[120px_1fr] gap-2">
                              <span />
                              <div className="px-1 text-[11px] italic text-slate-500 font-mono tabular-nums">
                                Current balance: {formatBalance(formData.ledgerId ? (ledgerBalances[formData.ledgerId] || 0) : 0)}
                              </div>
                            </div>
                          )}

                          {/* Inline Credit Limit Warning */}
                          {(() => {
                            const selectedParty = ledgers.find((l) => l.id === formData.ledgerId);
                            if (!selectedParty) return null;
                            const isSalesExposure = ['Sales', 'Delivery Note', 'Sales Order'].includes(String(formData.type || ''));
                            const limit = Number(selectedParty.creditLimit) || 0;
                            if (!isSalesExposure || limit <= 0) return null;
                            const existingBal = Number(ledgerBalances[selectedParty.id!] || 0);
                            const editingPriorAmt = isEditing && editingId
                              ? (vouchers.find((v) => v.id === editingId && v.ledgerId === selectedParty.id && ['Sales'].includes(v.type))?.totalAmount || 0)
                              : 0;
                            const projectedExposure = existingBal - editingPriorAmt + (Number(formData.totalAmount) || 0);
                            if (projectedExposure <= limit) return null;
                            return (
                              <div className="ml-[128px] flex items-center gap-2 px-2.5 py-1.5 bg-rose-50 border border-rose-200 rounded-[3px] text-[11px] text-rose-800">
                                <AlertTriangle size={13} className="shrink-0 text-rose-600" />
                                <span>
                                  Credit limit exceeded for <strong>{selectedParty.name}</strong> ({formatCurrency(projectedExposure)} vs {formatCurrency(limit)})
                                </span>
                              </div>
                            );
                          })()}
                        </div>

                        {/* Right Column: Voucher Class, Tax, Price Level, Godown */}
                        <div className="lg:col-span-5 space-y-1.5 text-[11.5px] lg:pl-6">
                          <div className="flex items-center justify-end gap-2">
                            <span className="text-slate-600 font-medium w-28 text-right">Voucher Class :</span>
                            <select
                              value={formData.status || 'Regular'}
                              onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                              className="w-40 h-6.5 px-1.5 bg-transparent hover:bg-slate-50 border border-transparent hover:border-slate-300 focus:border-[#0f766e] rounded-[3px] text-[11.5px] font-semibold text-slate-900 outline-none cursor-pointer"
                            >
                              <option value="Regular">Default (Manual)</option>
                              <option value="Optional">Optional</option>
                              <option value="Post-Dated">Post-Dated</option>
                              <option value="Memorandum">Memorandum</option>
                              {formData.status === 'Cancelled' && <option value="Cancelled">Cancelled</option>}
                            </select>
                          </div>

                          {showGst && !NON_TAX_VOUCHER_TYPES.includes(formData.type as string) && (
                            <div className="flex items-center justify-end gap-2">
                              <span className="text-slate-600 font-medium w-28 text-right">Tax :</span>
                              <select
                                value={getTaxPresetValue()}
                                onChange={(e) => handleSelectTaxPreset(e.target.value)}
                                className="w-40 h-6.5 px-1.5 bg-transparent hover:bg-slate-50 border border-transparent hover:border-slate-300 focus:border-[#0f766e] rounded-[3px] text-[11.5px] font-semibold text-slate-900 outline-none cursor-pointer"
                              >
                                <option value="GST_LOCAL">GST Local</option>
                                <option value="IGST">IGST Inter-State</option>
                                <option value="UTGST">UTGST Local</option>
                                <option value="EXEMPT">Exempt / No Tax</option>
                                <option value="VAT">VAT</option>
                                <option value="SALES_TAX">Sales Tax</option>
                                <option value="TDS">TDS Deduction</option>
                                <option value="EXCISE">Excise Duty</option>
                                <option value="SERVICE_TAX">Service Tax</option>
                              </select>
                            </div>
                          )}

                          {formData.mode === 'Invoice' && isPriceListSupportedVoucherType(formData.type as string) && (
                            <div className="flex items-center justify-end gap-2">
                              <span className="text-slate-600 font-medium w-28 text-right">Price Level :</span>
                              <select
                                value={activePriceList?.id || ''}
                                onChange={(e) => handleSelectPriceList(e.target.value)}
                                className="w-40 h-6.5 px-1.5 bg-transparent hover:bg-slate-50 border border-transparent hover:border-slate-300 focus:border-[#0f766e] rounded-[3px] text-[11.5px] font-semibold text-slate-900 outline-none cursor-pointer"
                              >
                                <option value="">Default</option>
                                {applicablePriceLists.map((pl) => (
                                  <option key={pl.id} value={pl.id}>
                                    {pl.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {formData.mode === 'Invoice' && showGodown && (
                            <div className="flex items-center justify-end gap-2">
                              <span className="text-slate-600 font-medium w-28 text-right">Godown :</span>
                              <div className="w-40 flex items-center gap-1">
                                <select
                                  value={defaultGodownId}
                                  onChange={(e) => handleApplyDefaultGodown(e.target.value)}
                                  className="flex-1 min-w-0 h-6.5 px-1.5 bg-transparent hover:bg-slate-50 border border-transparent hover:border-slate-300 focus:border-[#0f766e] rounded-[3px] text-[11.5px] font-semibold text-slate-900 outline-none cursor-pointer"
                                >
                                  <option value="">Main Location</option>
                                  {godowns.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => navigate('/godowns')}
                                  title="Manage or create godown"
                                  className="w-5 h-5 flex items-center justify-center text-[#0f766e] hover:bg-[#0f766e]/10 rounded-[2px] cursor-pointer shrink-0"
                                >
                                  <Plus size={13} />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Manufacturing Journal Header Block */}
                    {formData.type === 'Manufacturing Journal' && (
                      <div className="my-2.5 p-3 bg-slate-50 border border-slate-200 rounded-[3px] grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Finished Good Item</label>
                          <select
                            value={formData.manufacturedProductId || ''}
                            onChange={(e) => {
                              const pId = e.target.value;
                              const product = products.find((p) => p.id === pId);
                              const qty = formData.manufacturedQuantity || 1;
                              let initialItems: any[] = [];
                              if (product && product.enableBom && product.bom) {
                                initialItems = product.bom.map((bomItem) => {
                                  const compProd = products.find((p) => p.id === bomItem.productId);
                                  const reqQty = bomItem.quantity * qty;
                                  const price = compProd ? (compProd.purchasePrice || compProd.salesPrice || 0) : 0;
                                  return {
                                    productId: bomItem.productId,
                                    productName: compProd?.name || '',
                                    quantity: reqQty,
                                    rate: price,
                                    amount: reqQty * price,
                                    godownId: formData.manufacturedGodownId || ''
                                  };
                                });
                              }
                              setFormData({ ...formData, manufacturedProductId: pId, items: initialItems });
                            }}
                            className="w-full h-8 px-2 border border-slate-300 rounded-[3px] bg-white font-semibold outline-none focus:border-[#0f766e]"
                            required
                          >
                            <option value="">-- Choose Finished BOM Item --</option>
                            {products.filter((p) => p.enableBom).map((p) => (
                              <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                            ))}
                          </select>
                        </div>
                        {activeCompany?.enableGodowns && (
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Destination Godown</label>
                            <select
                              value={formData.manufacturedGodownId || ''}
                              onChange={(e) => {
                                const gId = e.target.value;
                                setFormData({
                                  ...formData,
                                  manufacturedGodownId: gId,
                                  items: (formData.items || []).map((item) => ({ ...item, godownId: item.godownId || gId })),
                                });
                              }}
                              className="w-full h-8 px-2 border border-slate-300 rounded-[3px] bg-white font-semibold outline-none focus:border-[#0f766e]"
                              required
                            >
                              <option value="">-- Select Godown --</option>
                              {godowns.map((g) => (
                                <option key={g.id} value={g.id}>{g.name}</option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Quantity to Produce</label>
                          <input
                            type="number"
                            min="0.00001"
                            step="any"
                            value={formData.manufacturedQuantity || ''}
                            onChange={(e) => {
                              const qty = Number(e.target.value) || 0;
                              const product = products.find((p) => p.id === formData.manufacturedProductId);
                              const updatedItems = (formData.items || []).map((item, idx) => {
                                if (product && product.enableBom && product.bom && product.bom[idx]) {
                                  const newQty = product.bom[idx].quantity * qty;
                                  return { ...item, quantity: newQty, amount: newQty * (item.rate || 0) };
                                }
                                return item;
                              });
                              setFormData({ ...formData, manufacturedQuantity: qty, items: updatedItems });
                            }}
                            className="w-full h-8 px-2 border border-slate-300 rounded-[3px] bg-white font-mono font-semibold outline-none focus:border-[#0f766e]"
                            placeholder="0"
                            required
                          />
                        </div>
                      </div>
                    )}

                    {/* Double Entry Live Balance Strip */}
                    {formData.mode === 'Double Entry' && (
                      <div className="my-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-[3px] flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                        <div className="flex items-center gap-4 font-mono tabular-nums">
                          <span>Dr: <strong className="text-blue-700">{formatCurrency(drTotal)}</strong></span>
                          <span>Cr: <strong className="text-rose-700">{formatCurrency(crTotal)}</strong></span>
                          {Math.abs(drTotal - crTotal) < 0.01 ? (
                            <span className="font-sans font-semibold text-emerald-700 inline-flex items-center gap-1">
                              <Check size={12} /> Balanced
                            </span>
                          ) : (
                            <span className="font-sans font-semibold text-amber-700">
                              Diff: <span className="font-mono">{formatCurrency(Math.abs(drTotal - crTotal))}</span> ({drTotal > crTotal ? 'Cr needed' : 'Dr needed'})
                            </span>
                          )}
                        </div>
                        {Math.abs(drTotal - crTotal) >= 0.01 && (
                          <button
                            type="button"
                            onClick={handleAutoBalanceDoubleEntry}
                            className="px-2 py-0.5 bg-[#0c2038] text-white rounded-[3px] text-[11px] font-semibold cursor-pointer"
                          >
                            Auto-Balance
                          </button>
                        )}
                      </div>
                    )}

                    {/* Row 4: Slim Barcode / SKU Strip (Invoice Mode) */}
                    {formData.mode === 'Invoice' && (
                      <div className="py-2 flex flex-wrap items-center gap-3">
                        <div className="relative w-full sm:w-64">
                          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                          <input
                            ref={invoiceScanInputRef}
                            type="text"
                            data-scan-input="true"
                            value={invoiceScanInput}
                            onChange={(e) => setInvoiceScanInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                const q = invoiceScanInput.trim();
                                if (!q) return;
                                if (handleBarcodeScan(q, false)) {
                                  playScanBeep(true);
                                  setInvoiceScanInput('');
                                  refocusScanInput();
                                  return;
                                }
                                const partialMatches = products.filter((p) => matchesProductSearch(p, q));
                                if (partialMatches.length === 1) {
                                  addMatchedProductToBill(partialMatches[0]);
                                  playScanBeep(true);
                                  setInvoiceScanInput('');
                                  refocusScanInput();
                                } else {
                                  playScanBeep(false);
                                  setScannerInitialUnmatchedCode(q);
                                  setIsCameraScannerOpen(true);
                                }
                              }
                            }}
                            placeholder="Scan Barcode or enter SKU, press Enter..."
                            className="search-input w-full h-7.5 pl-8 pr-7 bg-white border border-slate-300 focus:border-[#0f766e] focus:ring-1 focus:ring-[#0f766e]/20 rounded-[3px] text-[11.5px] outline-none placeholder:text-slate-400"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setScannerInitialUnmatchedCode(null);
                              setIsCameraScannerOpen(true);
                            }}
                            title="Open Camera Barcode Scanner"
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#0f766e] cursor-pointer"
                          >
                            <ScanLine size={13} />
                          </button>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          Repeat scan increments qty · Alt+L Ledger Picker
                        </span>
                      </div>
                    )}

                    {/* Optional Slim Last-Scanned Flash */}
                    {formData.mode === 'Invoice' && lastScannedFlash && (
                      <div className="mb-2 px-2.5 py-1 bg-emerald-50 border border-emerald-200 rounded-[3px] flex items-center justify-between text-[11px] text-emerald-900">
                        <span className="truncate">
                          <strong className="text-emerald-700 mr-1.5">Scanned:</strong>
                          {lastScannedFlash.name} ({lastScannedFlash.qty} {lastScannedFlash.unit} × {formatCurrency(lastScannedFlash.rate)} = <strong>{formatCurrency(lastScannedFlash.amount)}</strong>)
                        </span>
                        <button type="button" onClick={() => setLastScannedFlash(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">
                          <X size={12} />
                        </button>
                      </div>
                    )}

                    {/* Row 5: Clean Hairline Item / Particulars Grid */}
                    <div className="mt-1 flex-1 min-h-[180px] flex flex-col">
                      <div className="overflow-x-auto border-y border-slate-300">
                        <table className="w-full text-[12px] border-collapse">
                          <thead>
                            <tr className="bg-[#f8fafc] text-slate-700 border-b border-slate-300">
                              {formData.mode === 'Double Entry' && (
                                <th className="text-left py-1.5 px-2.5 font-semibold w-18 border-r border-slate-200">Dr/Cr</th>
                              )}
                              {formData.mode === 'Invoice' ? (
                                <>
                                  <th className="text-left py-1.5 px-2.5 font-semibold min-w-[240px]">Item</th>
                                  {effectiveShowGodown && (
                                    <th className="text-left py-1.5 px-2 font-semibold min-w-[110px] border-l border-slate-200">{formData.type === 'Stock Journal' ? 'Src Godown' : 'Godown'}</th>
                                  )}
                                  {effectiveShowGodown && formData.type === 'Stock Journal' && (
                                    <th className="text-left py-1.5 px-2 font-semibold min-w-[110px] border-l border-slate-200">Dst Godown</th>
                                  )}
                                  {effectiveShowBatch && (
                                    <>
                                      <th className="text-left py-1.5 px-2 font-semibold min-w-[85px] border-l border-slate-200">Batch</th>
                                      <th className="text-left py-1.5 px-2 font-semibold min-w-[105px] border-l border-slate-200">Mfg Date</th>
                                      <th className="text-left py-1.5 px-2 font-semibold min-w-[105px] border-l border-slate-200">Exp Date</th>
                                    </>
                                  )}
                                  {isPhysicalStock ? (
                                    <>
                                      <th className="text-right py-1.5 px-2.5 font-semibold w-24 border-l border-slate-200">Book Qty</th>
                                      <th className="text-right py-1.5 px-2.5 font-semibold w-24 border-l border-slate-200">Physical</th>
                                      <th className="text-right py-1.5 px-2.5 font-semibold w-24 border-l border-slate-200">Variance</th>
                                    </>
                                  ) : effectiveShowSeparateQty ? (
                                    <>
                                      <th className="text-right py-1.5 px-2.5 font-semibold w-22 border-l border-slate-200">Actual</th>
                                      <th className="text-right py-1.5 px-2.5 font-semibold w-22 border-l border-slate-200">Billed</th>
                                    </>
                                  ) : (
                                    <th className="text-right py-1.5 px-2.5 font-semibold w-24 border-l border-slate-200">Qty</th>
                                  )}
                                  <th className="text-right py-1.5 px-2.5 font-semibold w-28 border-l border-slate-200">Rate ({activeCurrencySymbol.trim()})</th>
                                  {showItemUnitCol && (
                                    <th className="text-left py-1.5 px-2.5 font-semibold w-20 border-l border-slate-200">Unit</th>
                                  )}
                                  {effectiveShowDiscount && (
                                    <th className="text-right py-1.5 px-2 font-semibold w-18 border-l border-slate-200">Disc %</th>
                                  )}
                                  {showItemGstColVisible && (
                                    <th className="text-right py-1.5 px-2 font-semibold w-18 border-l border-slate-200">GST %</th>
                                  )}
                                  {showItemSpLedgerColVisible && (
                                    <th className="text-left py-1.5 px-2 font-semibold min-w-[130px] border-l border-slate-200">
                                      {isSalesSideSpType ? 'Sales A/c' : 'Purchase A/c'}
                                    </th>
                                  )}
                                  <th className="text-right py-1.5 px-2.5 font-semibold w-32 border-l border-slate-200">{isPhysicalStock ? 'Stock Value' : `Amount (${activeCurrencySymbol.trim()})`}</th>
                                </>
                              ) : (
                                <>
                                  <th className="text-left py-1.5 px-2.5 font-semibold w-[70%]">
                                    {formData.mode === 'Normal' && ['Sales', 'Credit Note', 'Sales Return', 'Sales Order', 'Delivery Note', 'Rejection In'].includes(formData.type as string)
                                      ? 'Particulars (Sales / Income Ledger)'
                                      : formData.mode === 'Normal' && ['Purchase', 'Debit Note', 'Purchase Return', 'Purchase Order', 'Receipt Note', 'Rejection Out'].includes(formData.type as string)
                                        ? 'Particulars (Purchase / Expense Ledger)'
                                        : voucherGuide.particularsLabel}
                                  </th>
                                  <th className="text-right py-1.5 px-2.5 border-l border-slate-200 font-semibold w-[30%]">Amount ({activeCurrencySymbol.trim()})</th>
                                </>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {(formData.items || []).map((item, index) => {
                              const matchedProd = item.productId ? products.find((p) => p.id === item.productId) : null;
                              return (
                                <tr
                                  key={index}
                                  data-scanned-row={item.productId || ''}
                                  className={`group transition-colors ${
                                    item.productId && highlightedProductId === item.productId
                                      ? 'bg-emerald-50'
                                      : 'hover:bg-slate-50/70'
                                  }`}
                                >
                                  {formData.mode === 'Double Entry' && (
                                    <td className="p-0 border-r border-slate-200">
                                      <select
                                        data-tally-field={`item-type-${index}`}
                                        value={item.type || 'Dr'}
                                        onChange={(e) => updateItem(index, 'type', e.target.value)}
                                        className={`w-full h-9 px-2 text-[12px] font-bold outline-none bg-transparent cursor-pointer ${
                                          (item.type || 'Dr') === 'Dr' ? 'text-blue-700' : 'text-rose-700'
                                        }`}
                                      >
                                        <option value="Dr">Dr</option>
                                        <option value="Cr">Cr</option>
                                      </select>
                                    </td>
                                  )}
                                  <td className="p-0">
                                    <div className="flex items-center">
                                      <div className="flex-1 min-w-0">
                                        {formData.mode === 'Invoice' ? (
                                          <EasyPicker
                                            value={item.productId || ''}
                                            onChange={(val) => updateItem(index, 'productId', val)}
                                            options={productPickerOptions}
                                            placeholder="Select item..."
                                            tallyField={`item-name-${index}`}
                                            createNewLabel="+ New Stock Item (Alt+C)"
                                            className="!border-0 !rounded-none !bg-transparent hover:!bg-slate-50 focus:!bg-teal-50/30 !ring-0 !py-2 !px-2.5 !text-[12px] !shadow-none"
                                            onAfterSelect={() => advanceFromField(`item-name-${index}`, 'next')}
                                            onEmptyEnter={() => focusFieldElement('narration')}
                                            onEditSelected={(targetVal) => openCtrlEnterEditor(`item-name-${index}`, targetVal)}
                                            onCreateNew={() => {
                                              setQuickProductTargetIndex(index);
                                              postQuickModalFocusRef.current = `item-quantity-${index}`;
                                              setQuickProductData({
                                                name: '',
                                                stockGroup: 'Primary',
                                                hsnCode: '',
                                                unit: 'Pcs',
                                                openingStock: 0,
                                                stockQuantity: 0,
                                                purchasePrice: 0,
                                                salesPrice: 0,
                                                gstRate: 18,
                                                decimalPlaces: 0
                                              });
                                              setIsQuickProductModalOpen(true);
                                            }}
                                          />
                                        ) : (
                                          <EasyPicker
                                            value={item.ledgerId || ''}
                                            onChange={(val) => updateItem(index, 'ledgerId', val)}
                                            options={particularLedgerPickerOptions}
                                            placeholder={`Select ${voucherGuide.particularsLabel.toLowerCase()}...`}
                                            tallyField={`item-name-${index}`}
                                            createNewLabel="+ New Ledger Account (Alt+C)"
                                            className="!border-0 !rounded-none !bg-transparent hover:!bg-slate-50 focus:!bg-teal-50/30 !ring-0 !py-2 !px-2.5 !text-[12px] !shadow-none"
                                            onAfterSelect={() => advanceFromField(`item-name-${index}`, 'next')}
                                            onEmptyEnter={() => focusFieldElement('narration')}
                                            onEditSelected={(targetVal) => openCtrlEnterEditor(`item-name-${index}`, targetVal)}
                                            onCreateNew={() => {
                                              setQuickLedgerTarget(null);
                                              setQuickLedgerTargetIndex(index);
                                              postQuickModalFocusRef.current = `item-amount-${index}`;
                                              setQuickLedgerData({ name: '', group: 'Current Assets', openingBalance: 0, currentBalance: 0 });
                                              setIsQuickLedgerModalOpen(true);
                                            }}
                                          />
                                        )}
                                      </div>
                                      {(formData.items?.length || 0) > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => removeItem(index)}
                                          title="Remove line"
                                          className="px-2 py-2 text-slate-300 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                                        >
                                          <Trash2 size={12} />
                                        </button>
                                      )}
                                    </div>
                                    {formData.mode !== 'Invoice' && item.ledgerId && (
                                      <div className="px-2.5 pb-1 text-[10.5px] font-mono tabular-nums text-slate-500 flex items-center gap-3">
                                        <span>Cur Bal: <strong className="text-slate-700">{formatBalance(ledgerBalances[item.ledgerId] || 0)}</strong></span>
                                        {ledgers.find((l) => l.id === item.ledgerId)?.costCentersEnabled && (
                                          <button
                                            type="button"
                                            onClick={() => setCostCenterModal({ index })}
                                            className="font-sans text-[10px] font-semibold text-[#0f766e] hover:underline cursor-pointer"
                                          >
                                            Cost Centers ({item.costCenterAllocations?.length || 0})
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </td>

                                  {formData.mode === 'Invoice' && (
                                    <>
                                      {effectiveShowGodown && (
                                        <td className="p-0 border-l border-slate-200">
                                          <input
                                            data-tally-field={`item-godown-${index}`}
                                            list={`godown-list-${index}`}
                                            value={item.godownId ? (godowns.find((g) => g.id === item.godownId)?.name || item.godownId) : ''}
                                            onChange={(e) => {
                                              const godown = godowns.find((g) => g.name === e.target.value);
                                              updateItem(index, 'godownId', godown ? godown.id : e.target.value);
                                            }}
                                            placeholder="Main Location"
                                            className="w-full h-9 px-2 bg-transparent focus:bg-teal-50/30 outline-none text-[11.5px] text-slate-800"
                                          />
                                          <datalist id={`godown-list-${index}`}>
                                            {godowns.map((g) => <option key={g.id} value={g.name} />)}
                                            <option value="Main Location" />
                                          </datalist>
                                        </td>
                                      )}
                                      {effectiveShowGodown && formData.type === 'Stock Journal' && (
                                        <td className="p-0 border-l border-slate-200">
                                          <input
                                            data-tally-field={`item-dst-godown-${index}`}
                                            list={`dst-godown-list-${index}`}
                                            value={item.destinationGodownId ? (godowns.find((g) => g.id === item.destinationGodownId)?.name || item.destinationGodownId) : ''}
                                            onChange={(e) => {
                                              const godown = godowns.find((g) => g.name === e.target.value);
                                              updateItem(index, 'destinationGodownId', godown ? godown.id : e.target.value);
                                            }}
                                            placeholder="Main Location"
                                            className="w-full h-9 px-2 bg-transparent focus:bg-teal-50/30 outline-none text-[11.5px] text-slate-800"
                                          />
                                          <datalist id={`dst-godown-list-${index}`}>
                                            {godowns.map((g) => <option key={g.id} value={g.name} />)}
                                            <option value="Main Location" />
                                          </datalist>
                                        </td>
                                      )}
                                      {effectiveShowBatch && (
                                        <>
                                          <td className="p-0 border-l border-slate-200">
                                            <input
                                              type="text"
                                              data-tally-field={`item-batch-${index}`}
                                              value={item.batchNumber || ''}
                                              onChange={(e) => updateItem(index, 'batchNumber', e.target.value)}
                                              placeholder="Batch"
                                              className="w-full h-9 px-2 bg-transparent focus:bg-teal-50/30 outline-none text-[11.5px]"
                                            />
                                          </td>
                                          <td className="p-0 border-l border-slate-200">
                                            <input
                                              type="date"
                                              data-tally-field={`item-mfg-${index}`}
                                              value={item.manufacturingDate || ''}
                                              onChange={(e) => updateItem(index, 'manufacturingDate', e.target.value)}
                                              className="w-full h-9 px-1.5 bg-transparent focus:bg-teal-50/30 outline-none font-mono text-[11px]"
                                            />
                                          </td>
                                          <td className="p-0 border-l border-slate-200">
                                            <input
                                              type="date"
                                              data-tally-field={`item-exp-${index}`}
                                              value={item.expiryDate || ''}
                                              onChange={(e) => updateItem(index, 'expiryDate', e.target.value)}
                                              className="w-full h-9 px-1.5 bg-transparent focus:bg-teal-50/30 outline-none font-mono text-[11px]"
                                            />
                                          </td>
                                        </>
                                      )}

                                      {isPhysicalStock ? (
                                        <>
                                          <td className="px-2.5 border-l border-slate-200 text-right font-mono tabular-nums text-slate-600 bg-slate-50/60">
                                            {item.systemQuantity ?? 0}
                                          </td>
                                          <td className="p-0 border-l border-slate-200">
                                            <input
                                              type="number"
                                              inputMode="decimal"
                                              data-tally-field={`item-quantity-${index}`}
                                              value={item.quantity !== undefined && String(item.quantity) !== '' ? item.quantity : ''}
                                              onChange={(e) => updateItem(index, 'quantity', e.target.value === '' ? '' : Number(e.target.value))}
                                              onFocus={(e) => e.target.select()}
                                              placeholder="0"
                                              min="0"
                                              step="any"
                                              className="w-full h-9 px-2.5 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono font-semibold tabular-nums"
                                            />
                                          </td>
                                          <td className="px-2.5 border-l border-slate-200 text-right font-mono font-bold tabular-nums bg-slate-50/60">
                                            {(() => {
                                              const diff = (Number(item.quantity) || 0) - (Number(item.systemQuantity) || 0);
                                              if (diff > 0) return <span className="text-emerald-700">+{diff}</span>;
                                              if (diff < 0) return <span className="text-rose-700">{diff}</span>;
                                              return <span className="text-slate-500">0</span>;
                                            })()}
                                          </td>
                                        </>
                                      ) : effectiveShowSeparateQty ? (
                                        <>
                                          <td className="p-0 border-l border-slate-200">
                                            <input
                                              type="number"
                                              inputMode="decimal"
                                              data-tally-field={`item-actualQty-${index}`}
                                              value={item.actualQuantity !== undefined && String(item.actualQuantity) !== '' ? item.actualQuantity : ''}
                                              onChange={(e) => updateItem(index, 'actualQuantity', e.target.value === '' ? '' : Number(e.target.value))}
                                              onFocus={(e) => e.target.select()}
                                              placeholder="0"
                                              min="0"
                                              step="any"
                                              className="w-full h-9 px-2 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono font-semibold tabular-nums"
                                            />
                                          </td>
                                          <td className="p-0 border-l border-slate-200">
                                            <input
                                              type="number"
                                              inputMode="decimal"
                                              data-tally-field={`item-billedQty-${index}`}
                                              value={item.billedQuantity !== undefined && String(item.billedQuantity) !== '' ? item.billedQuantity : ''}
                                              onChange={(e) => updateItem(index, 'billedQuantity', e.target.value === '' ? '' : Number(e.target.value))}
                                              onFocus={(e) => e.target.select()}
                                              placeholder="0"
                                              min="0"
                                              step="any"
                                              className="w-full h-9 px-2 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono font-semibold tabular-nums"
                                            />
                                          </td>
                                        </>
                                      ) : (
                                        <td className="p-0 border-l border-slate-200">
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            data-tally-field={`item-quantity-${index}`}
                                            value={item.quantity !== undefined && String(item.quantity) !== '' ? item.quantity : ''}
                                            onChange={(e) => updateItem(index, 'quantity', e.target.value === '' ? '' : Number(e.target.value))}
                                            onFocus={(e) => e.target.select()}
                                            placeholder="1"
                                            min="0"
                                            step="any"
                                            className="w-full h-9 px-2.5 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono font-semibold tabular-nums text-slate-900"
                                          />
                                        </td>
                                      )}

                                      <td className="p-0 border-l border-slate-200">
                                        <input
                                          type="number"
                                          inputMode="decimal"
                                          data-tally-field={`item-rate-${index}`}
                                          value={!item.rate ? '' : item.rate}
                                          onChange={(e) => updateItem(index, 'rate', e.target.value === '' ? '' : Number(e.target.value))}
                                          onFocus={(e) => e.target.select()}
                                          placeholder="0.00"
                                          min="0"
                                          step="any"
                                          className="w-full h-9 px-2.5 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono tabular-nums text-slate-800 placeholder:text-slate-400"
                                        />
                                      </td>

                                      {showItemUnitCol && (
                                        <td className="px-2.5 border-l border-slate-200 text-slate-500 font-medium text-[11.5px] whitespace-nowrap">
                                          {matchedProd?.unit || '—'}
                                        </td>
                                      )}

                                      {effectiveShowDiscount && (
                                        <td className="p-0 border-l border-slate-200">
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            data-tally-field={`item-discount-${index}`}
                                            value={!item.discount ? '' : item.discount}
                                            onChange={(e) => updateItem(index, 'discount', e.target.value === '' ? '' : Number(e.target.value))}
                                            onFocus={(e) => e.target.select()}
                                            placeholder="0"
                                            min="0"
                                            max="100"
                                            step="any"
                                            className="w-full h-9 px-2 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono tabular-nums"
                                          />
                                        </td>
                                      )}

                                      {showItemGstColVisible && (
                                        <td className="p-0 border-l border-slate-200">
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            list="voucher-gst-slabs"
                                            data-tally-field={`item-gst-${index}`}
                                            value={item.gstRate !== undefined && String(item.gstRate) !== '' ? item.gstRate : (formData.gstRate ?? defaultTaxRate)}
                                            onChange={(e) => updateItem(index, 'gstRate', e.target.value === '' ? '' : Number(e.target.value))}
                                            onFocus={(e) => e.target.select()}
                                            placeholder="18"
                                            min="0"
                                            max="100"
                                            step="any"
                                            className="w-full h-9 px-2 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono tabular-nums"
                                          />
                                        </td>
                                      )}

                                      {showItemSpLedgerColVisible && (() => {
                                        const rowRate = item.gstRate !== undefined && String(item.gstRate) !== ''
                                          ? Number(item.gstRate)
                                          : (Number(formData.gstRate) || defaultTaxRate);
                                        const matchedRateLedger = findRateMatchedLedger(ledgers, isSalesSideSpType, rowRate, activeCompany?.id);
                                        const spList = isSalesSideSpType ? matchingSalesLedgers : matchingPurchaseLedgers;
                                        return (
                                          <td className="p-0 border-l border-slate-200">
                                            <select
                                              data-tally-field={`item-spLedger-${index}`}
                                              value={item.ledgerId || ''}
                                              onChange={(e) => updateItem(index, 'ledgerId', e.target.value)}
                                              className="w-full h-9 px-1.5 bg-transparent outline-none text-[11px] font-medium text-slate-700 cursor-pointer"
                                            >
                                              <option value="">
                                                {matchedRateLedger ? matchedRateLedger.name : `${buildRateLedgerName(isSalesSideSpType, rowRate)} (Auto)`}
                                              </option>
                                              {spList.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                            </select>
                                          </td>
                                        );
                                      })()}
                                    </>
                                  )}

                                  <td className="p-0 border-l border-slate-200 text-right">
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      data-tally-field={`item-amount-${index}`}
                                      value={!item.amount ? '' : item.amount}
                                      onChange={(e) => updateItem(index, 'amount', e.target.value === '' ? '' : Number(e.target.value))}
                                      onFocus={(e) => e.target.select()}
                                      onBlur={() => {
                                        if (formData.mode !== 'Invoice' && item.ledgerId) {
                                          const ledger = ledgers.find((l) => l.id === item.ledgerId);
                                          if (ledger?.costCentersEnabled && (!item.costCenterAllocations || item.costCenterAllocations.length === 0)) {
                                            setCostCenterModal({ index });
                                          }
                                        }
                                      }}
                                      placeholder=""
                                      step="any"
                                      className="w-full h-9 px-2.5 text-right bg-transparent focus:bg-teal-50/30 outline-none font-mono font-bold tabular-nums text-slate-900"
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Inline Action Row Below Table: + Add item | More columns toggle */}
                      <div className="py-2.5 px-2 flex items-center justify-between text-[12px]">
                        <button
                          type="button"
                          onClick={addItem}
                          className="text-[#1d4ed8] hover:text-[#0f766e] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus size={13} />
                          <span>{formData.mode === 'Invoice' ? 'Add item' : 'Add line'}</span>
                        </button>
                        {formData.mode === 'Invoice' && (
                          <button
                            type="button"
                            onClick={() => setShowExtraColumns((p) => !p)}
                            className="text-[11.5px] text-slate-500 hover:text-[#0f766e] font-medium cursor-pointer"
                          >
                            {showExtraColumns ? 'Hide extra columns' : 'More columns (godown, batch, disc, tax)'}
                          </button>
                        )}
                      </div>

                      {/* Additional Costs for Manufacturing Journal */}
                      {formData.type === 'Manufacturing Journal' && (
                        <div className="mt-2 border border-slate-200 rounded-[3px] overflow-hidden">
                          <div className="bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-700 flex items-center justify-between border-b border-slate-200">
                            <span>Additional Costs (Power, Labour, Packing)</span>
                            <span className="font-mono tabular-nums">{formatCurrency((formData.additionalCharges || []).reduce((s, c) => s + (c.amount || 0), 0))}</span>
                          </div>
                          <table className="w-full text-[11.5px] border-collapse">
                            <tbody>
                              {(formData.additionalCharges || []).map((charge, idx) => (
                                <tr key={idx} className="border-t border-slate-200">
                                  <td className="p-0 border-r border-slate-200">
                                    <select
                                      value={charge.ledgerId}
                                      onChange={(e) => {
                                        const newCharges = [...(formData.additionalCharges || [])];
                                        newCharges[idx].ledgerId = e.target.value;
                                        setFormData({ ...formData, additionalCharges: newCharges });
                                      }}
                                      className="w-full h-8 px-2 outline-none bg-transparent"
                                    >
                                      <option value="">-- Select Expense Ledger --</option>
                                      {ledgers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                                    </select>
                                  </td>
                                  <td className="p-0 w-36 border-r border-slate-200">
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      placeholder="0.00"
                                      value={charge.amount || ''}
                                      onChange={(e) => {
                                        const newCharges = [...(formData.additionalCharges || [])];
                                        newCharges[idx].amount = Number(e.target.value) || 0;
                                        const materialCost = (formData.items || []).reduce((s, i) => s + (Number(i.amount) || 0), 0);
                                        const addTotal = newCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
                                        setFormData({ ...formData, additionalCharges: newCharges, amount: materialCost + addTotal, totalAmount: materialCost + addTotal });
                                      }}
                                      className="w-full h-8 px-2 text-right font-mono font-semibold outline-none bg-transparent"
                                    />
                                  </td>
                                  <td className="w-9 text-center">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const newCharges = (formData.additionalCharges || []).filter((_, i) => i !== idx);
                                        const materialCost = (formData.items || []).reduce((s, i) => s + (Number(i.amount) || 0), 0);
                                        const addTotal = newCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
                                        setFormData({ ...formData, additionalCharges: newCharges, amount: materialCost + addTotal, totalAmount: materialCost + addTotal });
                                      }}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                              <tr className="border-t border-slate-200 bg-slate-50/70">
                                <td colSpan={3} className="px-2.5 py-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setFormData({ ...formData, additionalCharges: [...(formData.additionalCharges || []), { ledgerId: '', amount: 0 }] })}
                                    className="text-[11px] font-semibold text-[#0f766e] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus size={12} /> Add Additional Cost
                                  </button>
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row 6: Pinned Narration / Note & Double-Underlined Grand Total */}
                  <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                    <div className="md:col-span-6 relative">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11.5px] font-bold text-slate-800">Narration / note</label>
                        <button
                          type="button"
                          onClick={handleAiNarration}
                          disabled={isAiSuggesting}
                          className="text-[10.5px] font-semibold text-[#0f766e] hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          title="Suggest narration note"
                        >
                          {isAiSuggesting ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                          <span>Suggest</span>
                        </button>
                      </div>
                      <textarea
                        data-tally-field="narration"
                        value={formData.narration}
                        onChange={(e) => setFormData({ ...formData, narration: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            const submitBtn = document.querySelector('[data-tally-field="submit"]') as HTMLElement | null;
                            submitBtn?.focus();
                          }
                        }}
                        rows={2}
                        placeholder="Optional note (Enter → Save button, Shift+Enter → new line)..."
                        className="w-full border border-slate-300 focus:border-[#0f766e] focus:ring-1 focus:ring-[#0f766e]/20 rounded-[3px] px-2.5 py-1.5 text-[12px] outline-none resize-none placeholder:text-slate-400"
                      />
                      {showAiSuggestions && (
                        <div className="absolute left-0 bottom-full mb-1 w-full bg-white rounded-[4px] shadow-xl border border-slate-300 z-50 overflow-hidden">
                          <div className="bg-slate-50 px-3 py-1.5 border-b border-slate-200 flex items-center justify-between text-[11px] font-bold text-slate-700">
                            <span>Suggested Narrations</span>
                            <button type="button" onClick={() => setShowAiSuggestions(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                              <X size={12} />
                            </button>
                          </div>
                          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                            {aiSuggestions.map((s, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => {
                                  setFormData({ ...formData, narration: s });
                                  setShowAiSuggestions(false);
                                }}
                                className="w-full text-left px-3 py-1.5 text-[11.5px] text-slate-700 hover:bg-teal-50 cursor-pointer"
                              >
                                {s}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-6 flex flex-col items-end">
                      {hasVisibleTaxLines && (
                        <div className="w-full max-w-[260px] space-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 mb-1.5">
                          <div className="flex justify-between">
                            <span className="font-sans">Taxable / Sub Total</span>
                            <span>{formatCurrency(formData.amount || 0)}</span>
                          </div>
                          {(formData.taxType === 'GST' || !formData.taxType) && !formData.isInterState && (
                            <>
                              <div className="flex justify-between">
                                <span className="font-sans">CGST</span>
                                <span>{formatCurrency(formData.cgst || 0)}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="font-sans">{formData.useUtgst ? 'UTGST' : 'SGST'}</span>
                                <span>{formatCurrency(formData.useUtgst ? (formData.utgst || 0) : (formData.sgst || 0))}</span>
                              </div>
                            </>
                          )}
                          {(formData.taxType === 'GST' || !formData.taxType) && formData.isInterState && (
                            <div className="flex justify-between">
                              <span className="font-sans">IGST</span>
                              <span>{formatCurrency(formData.igst || 0)}</span>
                            </div>
                          )}
                          {(formData.taxType === 'VAT' || formData.taxType === 'Sales Tax' || formData.taxType === 'Tax') && (
                            <div className="flex justify-between">
                              <span className="font-sans">{formData.taxType}</span>
                              <span>{formatCurrency(formData.vatAmount || 0)}</span>
                            </div>
                          )}
                          {formData.taxType === 'TDS' && (
                            <div className="flex justify-between text-rose-700">
                              <span className="font-sans">TDS Deduction</span>
                              <span>-{formatCurrency(formData.tdsAmount || 0)}</span>
                            </div>
                          )}
                          {formData.taxType === 'Excise' && (
                            <div className="flex justify-between">
                              <span className="font-sans">Excise Duty</span>
                              <span>{formatCurrency(formData.exciseAmount || 0)}</span>
                            </div>
                          )}
                          {formData.taxType === 'Service Tax' && (
                            <div className="flex justify-between">
                              <span className="font-sans">Service Tax</span>
                              <span>{formatCurrency(formData.serviceTaxAmount || 0)}</span>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="w-full max-w-[260px] flex items-baseline justify-between pt-1 pb-1 border-b-4 border-double border-[#0c2038]">
                        <span className="text-[12.5px] font-bold text-slate-800">Total</span>
                        <span className="text-[18px] font-extrabold font-mono tabular-nums text-[#0c2038]">
                          {formatCurrency(formData.totalAmount || 0)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Row 7: Bottom Action Footer */}
                  <div className="shrink-0 h-11 bg-[#f8fafc] border-t border-slate-300 px-3 flex items-center justify-between gap-2 no-print select-none">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={handleCloseVoucherScreen}
                        className="h-7 px-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-[3px] text-[11.5px] font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Esc Back
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          saveAndPrintRef.current = true;
                          saveAndNewRef.current = false;
                          void handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
                        }}
                        className="h-7 px-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-[3px] text-[11.5px] font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Ctrl+P Print
                      </button>
                      <span className="hidden lg:inline text-[10.5px] font-mono text-slate-500 pl-2 truncate">
                        Enter Next · Alt+C New · Ctrl+Enter Edit Master · PgUp/PgDn
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          saveAndPrintRef.current = false;
                          saveAndNewRef.current = true;
                          void handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
                        }}
                        className="h-7 px-3 bg-white hover:bg-slate-100 border border-slate-300 rounded-[3px] text-[11.5px] font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Save &amp; New
                      </button>
                      <button
                        data-tally-field="submit"
                        type="submit"
                        onClick={() => {
                          saveAndPrintRef.current = false;
                          saveAndNewRef.current = false;
                        }}
                        className="h-7 px-3.5 bg-[#0f766e] hover:bg-[#0d9488] text-white rounded-[3px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Save size={12} />
                        <span>{isEditing ? 'Update (Ctrl+A)' : 'Save (Ctrl+A)'}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
                </form>

                {/* Right Slim QUICK KEYS Vertical Panel */}
                <aside
                  className={`hidden md:flex flex-col shrink-0 bg-[#e9eef4] border-l border-slate-300 select-none no-print transition-all ${
                    isQuickKeysCollapsed ? 'w-9' : 'w-[122px]'
                  }`}
                >
                  <div className="h-8 px-2 flex items-center justify-between border-b border-slate-300">
                    {!isQuickKeysCollapsed && (
                      <span className="text-[10px] font-bold tracking-wider text-slate-700 uppercase">Quick Keys</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsQuickKeysCollapsed((p) => !p)}
                      title={isQuickKeysCollapsed ? 'Expand Quick Keys' : 'Collapse Quick Keys'}
                      className="text-slate-500 hover:text-slate-900 p-0.5 cursor-pointer ml-auto"
                    >
                      {isQuickKeysCollapsed ? <PanelRightOpen size={13} /> : <PanelRightClose size={13} />}
                    </button>
                  </div>

                  {!isQuickKeysCollapsed && (
                    <div className="flex-1 flex flex-col p-1.5 gap-1 overflow-y-auto">
                      {/* F2 Date, F3 Company */}
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            dateInputRef.current?.showPicker?.();
                          } catch {
                            openDateModal();
                          }
                        }}
                        className="w-full h-7 px-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-[2px] flex items-center justify-between text-[11px] cursor-pointer"
                      >
                        <span className="font-mono font-bold text-[#0f766e]">F2</span>
                        <span className="text-slate-800 font-medium">Date</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/company')}
                        className="w-full h-7 px-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-[2px] flex items-center justify-between text-[11px] cursor-pointer"
                      >
                        <span className="font-mono font-bold text-[#0f766e]">F3</span>
                        <span className="text-slate-800 font-medium">Company</span>
                      </button>

                      <div className="my-0.5 border-t border-slate-300/80" />

                      {/* F4 - F10 Vouchers */}
                      {primaryVoucherTypes.map((vt) => {
                        const active = formData.type === vt.type;
                        return (
                          <button
                            key={vt.type}
                            type="button"
                            onClick={() => applyVoucherType(vt.type)}
                            className={`w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#0f766e] text-white border-[#0f766e] font-bold'
                                : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium'
                            }`}
                          >
                            <span className={`font-mono font-bold ${active ? 'text-white' : 'text-[#0f766e]'}`}>{vt.key}</span>
                            <span>{vt.label}</span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setIsOtherVouchersOpen(true)}
                        className={`w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border cursor-pointer ${
                          !['Contra', 'Payment', 'Receipt', 'Journal', 'Sales', 'Purchase'].includes(formData.type as string)
                            ? 'bg-[#0f766e] text-white border-[#0f766e] font-bold'
                            : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium'
                        }`}
                      >
                        <span className="font-mono font-bold">F10</span>
                        <span>Other Vch</span>
                      </button>

                      <div className="my-1 border-t border-slate-300/80" />

                      {/* Voucher Mode ^H */}
                      <div className="px-1 flex items-center justify-between text-[9.5px] font-bold text-slate-500 uppercase tracking-wide">
                        <span>Voucher Mode</span>
                        <span className="font-mono text-[#0f766e]">^H</span>
                      </div>
                      {availableVoucherModes.map((m) => {
                        const active = formData.mode === m.mode;
                        return (
                          <button
                            key={m.mode}
                            type="button"
                            onClick={() => handleSelectVoucherMode(m.mode)}
                            className={`w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[10.5px] border cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#0c2038] text-white border-[#0c2038] font-semibold'
                                : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300 font-medium'
                            }`}
                          >
                            <span className="truncate">{m.label}</span>
                            {active && <span className="w-1.5 h-1.5 rounded-full bg-teal-300 shrink-0" />}
                          </button>
                        );
                      })}

                      <div className="my-1 border-t border-slate-300/80" />

                      {/* Optional / More Cols / More Details */}
                      <button
                        type="button"
                        onClick={() =>
                          setFormData((prev) => ({
                            ...prev,
                            status: prev.status === 'Optional' ? 'Regular' : 'Optional',
                          }))
                        }
                        className={`w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border cursor-pointer ${
                          formData.status === 'Optional'
                            ? 'bg-amber-100 border-amber-400 text-amber-900 font-bold'
                            : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800 font-medium'
                        }`}
                      >
                        <span className="font-mono font-bold text-[#0f766e]">Drf</span>
                        <span>Optional</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowExtraColumns((p) => !p)}
                        className={`w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border cursor-pointer ${
                          showExtraColumns
                            ? 'bg-[#0f766e]/10 border-[#0f766e] text-[#0f766e] font-bold'
                            : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800 font-medium'
                        }`}
                      >
                        <span className="font-mono font-bold text-[#0f766e]">Col</span>
                        <span>More Cols</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsMoreDetailsOpen(true)}
                        className="w-full h-7 px-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-[2px] flex items-center justify-between text-[10.5px] font-medium text-slate-800 cursor-pointer"
                      >
                        <span className="font-mono font-bold text-[#0f766e]">Dtl</span>
                        <span>More Details</span>
                      </button>

                      {/* Pinned Bottom F12 Settings */}
                      <div className="mt-auto pt-2">
                        <button
                          type="button"
                          onClick={() => navigate('/settings?tab=configure')}
                          className="w-full h-7 px-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-[2px] flex items-center justify-between text-[11px] cursor-pointer"
                        >
                          <span className="font-mono font-bold text-[#0f766e]">F12</span>
                          <span className="text-slate-800 font-medium">Settings</span>
                        </button>
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            </div>

            {/* More Details / Tax Slabs / Order Linking / Templates Drawer Modal */}
            {isMoreDetailsOpen && (
              <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
                <div className="bg-white border border-slate-300 rounded-[4px] shadow-2xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden">
                  <div className="h-10 bg-[#0c2038] text-white px-4 flex items-center justify-between shrink-0">
                    <span className="text-[12.5px] font-bold">More Voucher Details &amp; Tax Settings</span>
                    <button type="button" onClick={() => setIsMoreDetailsOpen(false)} className="text-slate-300 hover:text-white cursor-pointer">
                      <X size={15} />
                    </button>
                  </div>
                  <div className="p-4 space-y-4 overflow-y-auto text-[12px]">
                    {/* GST / Tax Slabs & Options */}
                    {showGst && formData.mode !== 'Double Entry' && !NON_TAX_VOUCHER_TYPES.includes(formData.type as string) && (
                      <div className="border border-slate-200 rounded-[3px] p-3 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <label className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(formData.withTax)}
                              onChange={(e) => setFormData({ ...formData, withTax: e.target.checked })}
                              className="accent-[#0f766e]"
                            />
                            Apply GST / Tax
                          </label>
                          {formData.mode === 'Invoice' && (
                            <label className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={!!(formData.useSeparateQtyColumns !== undefined ? formData.useSeparateQtyColumns : activeCompany?.useSeparateQtyColumns)}
                                onChange={(e) => handleSeparateQtyToggle(e.target.checked)}
                                className="accent-[#0f766e]"
                              />
                              Separate Actual &amp; Billed Qty
                            </label>
                          )}
                        </div>
                        {formData.withTax && (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {[0, 5, 12, 18, 28].map((pct) => (
                                <button
                                  key={pct}
                                  type="button"
                                  onClick={() => {
                                    setFormData((prev) => ({
                                      ...prev,
                                      gstRate: pct,
                                      ...(showItemGstCol ? { items: (prev.items || []).map((it: any) => ({ ...it, gstRate: pct })) } : {}),
                                    }));
                                  }}
                                  className={`px-2.5 py-1 rounded-[3px] text-[11.5px] font-mono font-bold border cursor-pointer ${
                                    gstSlabBreakdown.length <= 1 && ((gstSlabBreakdown[0]?.rate ?? formData.gstRate ?? 18) === pct)
                                      ? 'bg-[#0f766e] text-white border-[#0f766e]'
                                      : 'bg-white text-slate-700 border-slate-300 hover:border-[#0f766e]'
                                  }`}
                                >
                                  {pct}%
                                </button>
                              ))}
                              <input
                                type="number"
                                min="0"
                                max="100"
                                value={formData.gstRate === undefined || (formData.gstRate as any) === '' ? '' : formData.gstRate}
                                onChange={(e) => {
                                  const nextRate = e.target.value === '' ? '' : Number(e.target.value);
                                  setFormData((prev) => ({
                                    ...prev,
                                    gstRate: nextRate as any,
                                    ...(showItemGstCol && nextRate !== '' ? { items: (prev.items || []).map((it: any) => ({ ...it, gstRate: Number(nextRate) })) } : {}),
                                  }));
                                }}
                                placeholder="Custom %"
                                className="w-20 h-7 px-2 border border-slate-300 rounded-[3px] font-mono text-right outline-none focus:border-[#0f766e]"
                              />
                            </div>
                            <div className="flex flex-wrap gap-4 pt-1">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11.5px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(formData.taxInclusive)}
                                  onChange={(e) => setFormData({ ...formData, taxInclusive: e.target.checked })}
                                  className="accent-[#0f766e]"
                                />
                                Prices Include Tax (Tax-Inclusive)
                              </label>
                              {isRateWiseSpEligible && (
                                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11.5px]">
                                  <input
                                    type="checkbox"
                                    checked={useRateWiseLedgers}
                                    onChange={(e) => setUseRateWiseLedgers(e.target.checked)}
                                    className="accent-[#0f766e]"
                                  />
                                  Separate Ledger per GST%
                                </label>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Order / Delivery Note Linking */}
                    {formData.mode === 'Invoice' && ['Sales Order', 'Purchase Order', 'Delivery Note', 'Receipt Note', 'Sales', 'Purchase', 'Rejection In', 'Rejection Out'].includes(formData.type as string) && (
                      <div className="border border-slate-200 rounded-[3px] p-3 space-y-2.5">
                        <div className="font-bold text-slate-800">Order &amp; Dispatch Reference</div>
                        {['Sales Order', 'Purchase Order'].includes(formData.type as string) && (
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Order Number</label>
                            <input
                              type="text"
                              value={formData.orderNumber || ''}
                              onChange={(e) => setFormData({ ...formData, orderNumber: e.target.value })}
                              placeholder="Enter Order Number"
                              className="w-full h-8 px-2.5 border border-slate-300 rounded-[3px] font-mono outline-none focus:border-[#0f766e]"
                            />
                          </div>
                        )}
                        {['Delivery Note', 'Receipt Note', 'Sales', 'Purchase', 'Rejection In', 'Rejection Out'].includes(formData.type as string) && (
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Link Order / Delivery Note</label>
                            <select
                              value={formData.referenceOrderNo || ''}
                              onChange={(e) => {
                                const orderNo = e.target.value;
                                if (!orderNo) {
                                  setFormData({ ...formData, referenceOrderNo: '', skipStockUpdate: false });
                                  return;
                                }
                                let sourceTypes: string[] = [];
                                if (formData.type === 'Sales') sourceTypes = ['Delivery Note', 'Sales Order'];
                                else if (formData.type === 'Delivery Note') sourceTypes = ['Sales Order'];
                                else if (formData.type === 'Rejection In') sourceTypes = ['Delivery Note'];
                                else if (formData.type === 'Purchase') sourceTypes = ['Receipt Note', 'Purchase Order'];
                                else if (formData.type === 'Receipt Note') sourceTypes = ['Purchase Order'];
                                else if (formData.type === 'Rejection Out') sourceTypes = ['Receipt Note'];
                                let sourceVoucher = null;
                                for (const tName of sourceTypes) {
                                  sourceVoucher = vouchers.find((v) => v.type === tName && (v.orderNumber === orderNo || v.voucherNumber === orderNo || v.referenceOrderNo === orderNo) && v.ledgerId === formData.ledgerId);
                                  if (sourceVoucher) break;
                                }
                                if (sourceVoucher) {
                                  const newItems = sourceVoucher.items ? sourceVoucher.items.map((it) => ({ ...it })) : [];
                                  const isTrackingNote = sourceVoucher.type === 'Delivery Note' || sourceVoucher.type === 'Receipt Note';
                                  const shouldSkipStock = ['Sales', 'Purchase'].includes(formData.type as string) && isTrackingNote;
                                  setFormData({
                                    ...formData,
                                    referenceOrderNo: orderNo,
                                    referenceVoucherId: sourceVoucher.id,
                                    salesPurchaseLedgerId: sourceVoucher.salesPurchaseLedgerId || formData.salesPurchaseLedgerId,
                                    skipStockUpdate: shouldSkipStock,
                                    items: newItems.length > 0 ? newItems : [{ productId: '', productName: '', quantity: 1, rate: 0, amount: 0 }],
                                    narration: `Against ${sourceVoucher.type}: ${orderNo}. ${sourceVoucher.narration || ''}`,
                                  });
                                  toast.success(`Loaded items from ${sourceVoucher.type}: ${orderNo}`);
                                } else {
                                  setFormData({ ...formData, referenceOrderNo: orderNo });
                                }
                              }}
                              className="w-full h-8 px-2 border border-slate-300 rounded-[3px] outline-none focus:border-[#0f766e]"
                            >
                              <option value="">None (Direct Entry)</option>
                              {vouchers
                                .filter((v) => {
                                  let targetTypes: string[] = [];
                                  if (formData.type === 'Sales') targetTypes = ['Delivery Note', 'Sales Order'];
                                  else if (formData.type === 'Delivery Note') targetTypes = ['Sales Order'];
                                  else if (formData.type === 'Rejection In') targetTypes = ['Delivery Note'];
                                  else if (formData.type === 'Purchase') targetTypes = ['Receipt Note', 'Purchase Order'];
                                  else if (formData.type === 'Receipt Note') targetTypes = ['Purchase Order'];
                                  else if (formData.type === 'Rejection Out') targetTypes = ['Receipt Note'];
                                  return targetTypes.includes(v.type) && v.ledgerId === formData.ledgerId && (v.orderNumber || v.voucherNumber);
                                })
                                .map((v) => {
                                  const refNo = v.orderNumber || v.voucherNumber;
                                  return <option key={v.id} value={refNo}>{refNo} ({v.type} - {v.date})</option>;
                                })}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Quick Narration Chips */}
                    <div className="border border-slate-200 rounded-[3px] p-3 space-y-2">
                      <div className="font-bold text-slate-800">Quick Narration Notes</div>
                      <div className="flex flex-wrap gap-1.5">
                        {voucherGuide.quickNarrations.map((note, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setFormData({ ...formData, narration: note });
                              setIsMoreDetailsOpen(false);
                            }}
                            className="px-2 py-1 rounded-[3px] text-[11px] bg-slate-50 border border-slate-300 hover:border-[#0f766e] hover:text-[#0f766e] cursor-pointer"
                          >
                            + {note}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Quick Templates */}
                    <div className="border border-slate-200 rounded-[3px] p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-800">Saved {formData.type} Templates</span>
                        <button
                          type="button"
                          onClick={handleSaveTemplate}
                          className="text-[11px] font-semibold text-[#0f766e] hover:underline cursor-pointer"
                        >
                          + Save Current as Template
                        </button>
                      </div>
                      {templates.filter((tpl) => tpl.type === formData.type).length > 0 ? (
                        <div className="divide-y divide-slate-200 border border-slate-200 rounded-[3px]">
                          {templates.filter((tpl) => tpl.type === formData.type).map((tpl) => (
                            <div key={tpl.id} className="px-2.5 py-1.5 flex items-center justify-between hover:bg-slate-50">
                              <button
                                type="button"
                                onClick={() => {
                                  handleLoadTemplate(tpl);
                                  setIsMoreDetailsOpen(false);
                                }}
                                className="flex-1 text-left cursor-pointer"
                              >
                                <span className="font-semibold text-slate-800">{tpl.name}</span>
                                <span className="ml-2 font-mono text-slate-500">{formatCurrency(tpl.amount)}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTemplate(tpl.id!)}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">No saved templates for {formData.type} yet.</p>
                      )}
                    </div>

                    {/* Live Party Balance Impact */}
                    {formData.ledgerId && (
                      <div className="border border-slate-200 rounded-[3px] p-3 bg-slate-50">
                        <div className="font-bold text-slate-800 mb-1.5">Account Balance Impact</div>
                        {(() => {
                          const currentBal = ledgerBalances[formData.ledgerId] || 0;
                          const amt = Number(formData.totalAmount) || 0;
                          const delta = ['Sales', 'Debit Note', 'Purchase Return', 'Payment', 'Contra'].includes(formData.type as string) ? amt : -amt;
                          const after = formData.status === 'Regular' || !formData.status ? currentBal + delta : currentBal;
                          return (
                            <div className="flex flex-wrap gap-6 font-mono tabular-nums text-[11.5px]">
                              <span>Before: <strong>{formatBalance(currentBal)}</strong></span>
                              <span>This Entry: <strong className="text-[#0f766e]">{formatCurrency(amt)}</strong></span>
                              <span>After Save: <strong className="text-[#0c2038]">{formatBalance(after)}</strong></span>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsMoreDetailsOpen(false)}
                      className="h-7 px-4 bg-[#0f766e] hover:bg-[#0d9488] text-white rounded-[3px] text-[12px] font-semibold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}

            <datalist id="voucher-gst-slabs">
              <option value="0" />
              <option value="5" />
              <option value="12" />
              <option value="18" />
              <option value="28" />
            </datalist>
          </>
      ) : (
        /* Day Book View (Master-Detail) */
        <div className="flex-1 flex overflow-hidden font-mono">
          {/* Left Voucher List Panel */}
          <div className="w-96 bg-[#0b1c36] text-white flex flex-col border-r border-slate-800 shadow-lg z-10 font-mono">
            <div className="p-4 bg-gradient-to-r from-[#0f2942] to-[#163d66] border-b border-slate-700">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/gateway')}
                    title="Back to Smart Desk"
                    className="p-1 bg-white/10 hover:bg-white/20 rounded text-white cursor-pointer"
                  >
                    <ArrowLeft size={12} />
                  </button>
                  <h2 className="text-xs font-bold uppercase tracking-widest text-amber-300">{t('day_book')}</h2>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => setIsBillScannerOpen(true)}
                    className="text-[10px] bg-amber-400 text-[#0f2942] px-2 py-1 rounded-md hover:bg-amber-300 font-bold uppercase flex items-center gap-1 cursor-pointer"
                    title="Scan Purchase Bill / Expense Receipt"
                  >
                    <Sparkles size={10} /> Bill
                  </button>
                  <button
                    onClick={() => setIsBankScannerOpen(true)}
                    className="text-[10px] bg-sky-500 text-white px-2 py-1 rounded-md hover:bg-sky-600 font-bold uppercase flex items-center gap-1 cursor-pointer"
                    title="Scan Bank Statement"
                  >
                    <Upload size={10} /> Bank
                  </button>
                  <button 
                    onClick={handleExportExcel} 
                    className="text-[10px] bg-emerald-600 text-white px-2.5 py-1 rounded-md hover:bg-emerald-700 font-bold uppercase flex items-center gap-1"
                    title="Export to Excel"
                  >
                    <Download size={10} /> XL
                  </button>
                  <button onClick={() => setViewMode('entry')} className="text-[10px] bg-amber-400 text-[#0f2942] px-2.5 py-1 rounded-md hover:bg-amber-300 font-bold uppercase">{t('entry_v')}</button>
                </div>
              </div>
              <div className="relative group">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={12} />
                <input
                  type="text"
                  data-global-search="true"
                  placeholder={t('search_vouchers')}
                  className="w-full bg-[#09182e] border border-slate-700 rounded-lg text-xs py-1.5 pl-8 pr-3 outline-none text-white placeholder-slate-400 focus:border-amber-400"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {filteredVouchers.length === 0 ? (
                <div className="p-8 text-center text-slate-400 italic text-xs">
                  {t('no_vouchers_found')}
                </div>
              ) : (
                filteredVouchers.map((voucher, index) => (
                  <div
                    key={voucher.id}
                    id={`row-${index}`}
                    onClick={() => {
                      setSelectedIndex(index);
                    }}
                    className={`p-3 cursor-pointer border-b border-slate-800/80 transition-all relative group ${
                      selectedIndex === index 
                        ? 'bg-amber-400 text-[#0f2942] font-bold' 
                        : 'hover:bg-[#122b4d] text-white'
                    } ${
                      voucher.status === 'Cancelled' ? 'opacity-50 line-through text-rose-300' :
                      voucher.status === 'Optional' ? 'border-dashed border-orange-400' : ''
                    }`}
                  >
                    <div className="flex justify-between items-start mb-1">
                      <div className="flex flex-col">
                        <span className={`text-[9px] font-bold uppercase tracking-wider ${selectedIndex === index ? 'text-[#0f2942]/75' : 'text-sky-300'}`}>{formatDateForDisplay(voucher.date)}</span>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-mono ${selectedIndex === index ? 'text-[#0f2942]' : 'text-amber-300'}`}>#{voucher.voucherNumber}</span>
                          {voucher.status && voucher.status !== 'Regular' && (
                            <span className={`text-[8px] font-mono font-bold px-1 rounded ${
                              voucher.status === 'Cancelled' ? 'bg-rose-950 text-rose-300 border border-rose-800' :
                              voucher.status === 'Optional' ? 'bg-orange-950 text-orange-300 border border-orange-800' :
                              'bg-indigo-950 text-indigo-300 border border-indigo-800'
                            }`}>
                              [{voucher.status}]
                            </span>
                          )}
                        </div>
                      </div>
                      <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase ${
                        selectedIndex === index ? 'bg-[#0f2942]/10 text-[#0f2942] border border-[#0f2942]/30' :
                        voucher.type === 'Sales' ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-700' :
                        voucher.type === 'Purchase' ? 'bg-sky-950/60 text-sky-300 border border-sky-700' :
                        voucher.type === 'Payment' ? 'bg-rose-950/60 text-rose-300 border border-rose-700' :
                        voucher.type === 'Receipt' ? 'bg-cyan-950/60 text-cyan-300 border border-cyan-700' :
                        'bg-slate-800 text-slate-300'
                      }`}>
                        {voucher.type}
                      </span>
                    </div>
                    
                    <div className="text-xs font-bold truncate mb-1">
                      {voucher.type === 'Stock Journal'
                        ? (() => {
                            const firstItem = voucher.items?.[0];
                            const src = firstItem?.godownId ? (godowns.find(g => g.id === firstItem.godownId)?.name || firstItem.godownId) : 'Main Location';
                            const dst = firstItem?.destinationGodownId ? (godowns.find(g => g.id === firstItem.destinationGodownId)?.name || firstItem.destinationGodownId) : 'Main Location';
                            return `${src} → ${dst}`;
                          })()
                        : voucher.type === 'Physical Stock'
                          ? `${voucher.items?.length || 0} item${(voucher.items?.length || 0) === 1 ? '' : 's'} verified`
                          : (ledgers.find(l => l.id === (voucher.mode === 'Invoice' ? voucher.ledgerId : (voucher.type === 'Receipt' || voucher.type === 'Contra' || voucher.type === 'Purchase' ? voucher.creditLedgerId : voucher.debitLedgerId)))?.name || 'Cash/Bank')}
                    </div>
                    
                    <div className="flex justify-between items-center text-[10px]">
                      <span className={`italic truncate max-w-[150px] ${selectedIndex === index ? 'text-[#0f2942]/75' : 'text-slate-300'}`}>
                        {voucher.narration || 'No narration'}
                      </span>
                      <span className={`font-bold tabular-nums ${selectedIndex === index ? 'text-[#0f2942]' : 'text-amber-300'}`}>
                        {voucher.status === 'Cancelled' ? formatCurrency(0) : formatCurrency(voucher.totalAmount)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-2.5 bg-[#0f2942] border-t border-slate-700 flex justify-between items-center text-[10px] text-amber-300 font-bold tabular-nums">
              <span>{filteredVouchers.length} {t('vouchers')}</span>
              <span className="flex items-center gap-1">
                {t('total')}: {formatCurrency(filteredVouchers.reduce((sum, v) => sum + v.totalAmount, 0))}
              </span>
            </div>
          </div>

          {/* Right Content: Voucher Details View */}
          <div className="flex-1 bg-[#e8eef5] overflow-y-auto custom-scrollbar p-6 relative">
            {filteredVouchers[selectedIndex] ? (
              <div className="max-w-4xl mx-auto">
                {/* Action Toolbar */}
                <div className="mb-4 flex flex-wrap justify-between items-center gap-2 bg-gradient-to-r from-[#0f2942] to-[#163d66] p-2.5 px-4 rounded-xl border border-slate-700/60 text-white shadow-sm">
                  <div className="flex items-center gap-4">
                    <h3 className="text-xs font-bold text-amber-300 uppercase tracking-wider flex items-center gap-2">
                      <FileText size={14} className="text-amber-300" />
                      {t('voucher_details')}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => {
                        const v = filteredVouchers[selectedIndex];
                        if (v) {
                          const duplicate = { 
                            ...v, 
                            id: undefined, 
                            date: getLocalDateString(),
                            voucherNumber: getNextVoucherNumber(v.type),
                            createdAt: new Date().toISOString() 
                          };
                          setFormData(duplicate);
                          setIsEditing(false);
                          setEditingId(null);
                          setViewMode('entry');
                          toast.info(`Duplicating ${v.type} #${v.voucherNumber}`);
                        }
                      }}
                      className="flex items-center gap-1.5 px-3 py-1 bg-indigo-600 text-white hover:bg-indigo-500 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer"
                    >
                      <Copy size={12} /> {t('duplicate')}
                    </button>
                    <button
                      onClick={() => handleEdit(filteredVouchers[selectedIndex])}
                      className="flex items-center gap-1.5 px-3 py-1 bg-amber-400 text-[#0f2942] hover:bg-amber-300 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer"
                    >
                      <Edit2 size={12} /> {t('edit')}
                    </button>
                    {['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Delivery Note', 'Receipt Note', 'Sales Order', 'Purchase Order'].includes(
                      filteredVouchers[selectedIndex].type
                    ) && (
                      <button
                        type="button"
                        onClick={() => setEinvoiceVoucher(filteredVouchers[selectedIndex])}
                        className="flex items-center gap-1.5 px-3 py-1 bg-emerald-600 text-white hover:bg-emerald-500 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer whitespace-nowrap"
                        title="Generate e-Invoice (IRN / QR) or e-Way Bill"
                      >
                        <QrCode size={12} /> e-Invoice / EWB
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAuditModalVoucher(filteredVouchers[selectedIndex])}
                      className="flex items-center gap-1.5 px-3 py-1 bg-amber-400/20 text-amber-200 hover:bg-amber-400/30 border border-amber-300/40 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap"
                      title="View MCA Edit History / Audit Trail"
                    >
                      <ShieldCheck size={12} /> History
                    </button>
                    {['Payment', 'Contra'].includes(filteredVouchers[selectedIndex].type) && (
                      <button
                        type="button"
                        onClick={() =>
                          navigate('/cheque-printing', {
                            state: {
                              voucherId: filteredVouchers[selectedIndex].id,
                              voucherData: filteredVouchers[selectedIndex],
                            },
                          })
                        }
                        className="flex items-center gap-1.5 px-3 py-1 bg-sky-600 text-white hover:bg-sky-500 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer whitespace-nowrap"
                        title="Print on SBI / HDFC / ICICI / Axis Cheque Leaf"
                      >
                        <Printer size={12} /> Print Cheque
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setPrintingVoucher(filteredVouchers[selectedIndex]);
                        setShowPrintPreview(true);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1 bg-white/10 text-white hover:bg-white/20 border border-white/20 rounded-lg text-xs font-bold transition-all shadow-sm"
                    >
                      <Printer size={12} /> {t('print_alt_p')}
                    </button>
                    <button
                      onClick={() => handleDelete(filteredVouchers[selectedIndex])}
                      className="flex items-center gap-1.5 px-3 py-1 bg-rose-600 text-white hover:bg-rose-700 rounded-lg text-xs font-bold transition-all shadow-sm"
                    >
                      <Trash2 size={12} /> {t('delete_alt_d')}
                    </button>
                  </div>
                </div>

                {/* Voucher Content */}
                <div className="bg-white shadow-sm rounded-xl border border-slate-200 overflow-hidden transform transition-all">
                  <VoucherPrint 
                    voucher={filteredVouchers[selectedIndex]} 
                    ledgers={ledgers}
                    products={products}
                    godowns={godowns}
                    company={activeCompany!} 
                  />
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-slate-400">
                <FileText size={80} className="opacity-20 mb-4" />
                <h3 className="text-xl font-bold text-slate-500">{t('no_voucher_selected')}</h3>
              </div>
            )}
          </div>
        </div>
      )}
      </div>

      {isQuickLedgerModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-md rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-extrabold text-amber-300 uppercase tracking-wider text-xs">{quickLedgerData.id ? 'Edit Ledger Details' : t('quick_create_ledger')}</h3>
              <button type="button" onClick={() => setIsQuickLedgerModalOpen(false)} className="flex items-center gap-1 px-2 py-1 bg-white/15 hover:bg-white/25 border border-white/20 rounded text-[10px] font-bold cursor-pointer">
                <span>Esc</span>
                <X size={13} />
              </button>
            </div>
            <form
              data-quick-modal-form="true"
              onSubmit={handleQuickLedgerSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  const target = e.target as HTMLElement | null;
                  if (target && !(target.tagName === 'BUTTON' && (target as HTMLButtonElement).type === 'submit')) {
                    e.preventDefault();
                  }
                }
              }}
              className="p-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('ledger_name')}</label>
                <input
                  autoFocus
                  required
                  type="text"
                  value={quickLedgerData.name}
                  onChange={(e) => setQuickLedgerData({ ...quickLedgerData, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="Enter ledger name"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('group')}</label>
                <select
                  required
                  value={quickLedgerData.group}
                  onChange={(e) => setQuickLedgerData({ ...quickLedgerData, group: e.target.value as any })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  {TALLY_GROUPS.map(group => (
                    <option key={group} value={group}>{group}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('opening_balance')}</label>
                  <input
                    type="number"
                    value={quickLedgerData.openingBalance}
                    onChange={(e) => setQuickLedgerData({ ...quickLedgerData, openingBalance: Number(e.target.value), currentBalance: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{activeCompany?.taxLabel || 'GSTIN'}</label>
                  <input
                    type="text"
                    value={quickLedgerData.gstNumber || ''}
                    onChange={(e) => setQuickLedgerData({ ...quickLedgerData, gstNumber: e.target.value.toUpperCase() })}
                    placeholder="Optional"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono uppercase"
                  />
                </div>
              </div>
              {['Sundry Debtors', 'Sundry Creditors'].includes(String(quickLedgerData.group || '')) && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Credit Days</label>
                    <input
                      type="number"
                      min="0"
                      value={quickLedgerData.creditPeriod ?? 0}
                      onChange={(e) => setQuickLedgerData({ ...quickLedgerData, creditPeriod: Math.max(0, Number(e.target.value)) })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Credit Limit</label>
                    <input
                      type="number"
                      min="0"
                      value={quickLedgerData.creditLimit ?? 0}
                      onChange={(e) => setQuickLedgerData({ ...quickLedgerData, creditLimit: Math.max(0, Number(e.target.value)) })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    />
                  </div>
                </div>
              )}
              <div className="pt-4 flex space-x-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsQuickLedgerModalOpen(false)}
                  className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-[#0f2942] text-amber-300 rounded-lg font-extrabold text-xs hover:bg-[#163d66] transition-colors cursor-pointer"
                >
                  {quickLedgerData.id ? 'Save Changes' : t('create_ledger')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isQuickProductModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-md rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-extrabold text-amber-300 uppercase tracking-wider text-xs">{quickProductData.id ? 'Edit Stock Item' : t('quick_create_product')}</h3>
              <button type="button" onClick={() => setIsQuickProductModalOpen(false)} className="flex items-center gap-1 px-2 py-1 bg-white/15 hover:bg-white/25 border border-white/20 rounded text-[10px] font-bold cursor-pointer">
                <span>Esc</span>
                <X size={13} />
              </button>
            </div>
            <form
              data-quick-modal-form="true"
              onSubmit={handleQuickProductSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  const target = e.target as HTMLElement | null;
                  if (target?.closest('[data-inline-creator="true"]')) return;
                  if (target && !(target.tagName === 'BUTTON' && (target as HTMLButtonElement).type === 'submit')) {
                    e.preventDefault();
                  }
                }
              }}
              className="p-6 space-y-4 max-h-[85vh] overflow-y-auto"
            >
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('product_name')}</label>
                <input
                  autoFocus
                  required
                  type="text"
                  value={quickProductData.name}
                  onChange={(e) => setQuickProductData({ ...quickProductData, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="Enter product name"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase">Stock Group</label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingStockGroupInline(prev => !prev);
                      setTimeout(() => newStockGroupRef.current?.focus(), 60);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-[#0f2942] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>{isCreatingStockGroupInline ? 'Close' : 'New Group'}</span>
                  </button>
                </div>
                <select
                  value={quickProductData.stockGroup || 'Primary'}
                  onChange={(e) => setQuickProductData({ ...quickProductData, stockGroup: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                >
                  <option value="Primary">Primary</option>
                  {stockGroups
                    .filter((sg: any) => (sg.name || '').trim().toLowerCase() !== 'primary')
                    .map((sg: any) => (
                      <option key={sg.id || sg.name} value={sg.name}>
                        {sg.name}
                      </option>
                    ))}
                </select>
              </div>
              {isCreatingStockGroupInline && (
                <div data-inline-creator="true" className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0f2942]">Create New Stock Group (Direct Add)</span>
                    <button
                      type="button"
                      onClick={() => setIsCreatingStockGroupInline(false)}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={newStockGroupRef}
                      type="text"
                      placeholder="e.g. Electronics, Garments"
                      value={newStockGroupName}
                      onChange={(e) => setNewStockGroupName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleCreateQuickInlineStockGroup();
                        }
                      }}
                      className="flex-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-[#0f2942]"
                    />
                    <button
                      type="button"
                      disabled={savingNewStockGroup}
                      onClick={handleCreateQuickInlineStockGroup}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-extrabold text-amber-300 bg-[#0f2942] hover:bg-[#163d66] rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Check size={13} />
                      <span>{savingNewStockGroup ? 'Saving...' : 'Save & Select'}</span>
                    </button>
                  </div>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('hsn_code')}</label>
                <input
                  type="text"
                  value={quickProductData.hsnCode}
                  onChange={(e) => setQuickProductData({ ...quickProductData, hsnCode: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="Enter HSN code"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-slate-500 uppercase">{t('unit')}</label>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingUnitInline(prev => !prev);
                        setTimeout(() => newUnitSymbolRef.current?.focus(), 60);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-[#0f2942] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>{isCreatingUnitInline ? 'Close' : 'New Unit'}</span>
                    </button>
                  </div>
                  <select
                    value={quickProductData.unit}
                    onChange={(e) => {
                      const newUnit = e.target.value;
                      const matchedUnit = mergedUnitOptions.find(u => u.symbol.toLowerCase() === newUnit.toLowerCase());
                      setQuickProductData({ 
                        ...quickProductData, 
                        unit: newUnit,
                        decimalPlaces: matchedUnit ? matchedUnit.decimalPlaces : ((newUnit === 'Kg' || newUnit === 'Ltr') ? (quickProductData.decimalPlaces || 2) : 0)
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                  >
                    {mergedUnitOptions.map((u) => (
                      <option key={u.symbol} value={u.symbol}>
                        {u.symbol}{u.formalName && u.formalName.toLowerCase() !== u.symbol.toLowerCase() ? ` (${u.formalName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('gst_rate')} (%)</label>
                  <input
                    type="number"
                    value={quickProductData.gstRate}
                    onChange={(e) => setQuickProductData({ ...quickProductData, gstRate: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                  />
                </div>
              </div>
              {isCreatingUnitInline && (
                <div data-inline-creator="true" className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0f2942]">Create New Unit (Direct Add)</span>
                    <button
                      type="button"
                      onClick={() => setIsCreatingUnitInline(false)}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Symbol *</label>
                      <input
                        ref={newUnitSymbolRef}
                        type="text"
                        placeholder="e.g. Pkt, Doz"
                        value={newUnitData.symbol}
                        onChange={(e) => setNewUnitData(prev => ({ ...prev, symbol: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            handleCreateQuickInlineUnit();
                          }
                        }}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-[#0f2942]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Formal Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Packet"
                        value={newUnitData.formalName}
                        onChange={(e) => setNewUnitData(prev => ({ ...prev, formalName: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            handleCreateQuickInlineUnit();
                          }
                        }}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-[#0f2942]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Decimals</label>
                      <select
                        value={newUnitData.decimalPlaces}
                        onChange={(e) => setNewUnitData(prev => ({ ...prev, decimalPlaces: Number(e.target.value) }))}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-[#0f2942]"
                      >
                        <option value={0}>0</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsCreatingUnitInline(false)}
                      className="px-3 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={savingNewUnit}
                      onClick={handleCreateQuickInlineUnit}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-extrabold text-amber-300 bg-[#0f2942] hover:bg-[#163d66] rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      <Check size={13} />
                      <span>{savingNewUnit ? 'Saving...' : 'Save & Select'}</span>
                    </button>
                  </div>
                </div>
              )}
              {(quickProductData.unit === 'Kg' || quickProductData.unit === 'Ltr' || (quickProductData.decimalPlaces || 0) > 0) && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('number_of_decimal_places')}</label>
                    <select
                      value={quickProductData.decimalPlaces}
                      onChange={(e) => setQuickProductData({ ...quickProductData, decimalPlaces: Number(e.target.value) })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                    >
                      <option value={0}>0</option>
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                      <option value={3}>3</option>
                    </select>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('purchase_price')}</label>
                  <input
                    type="number"
                    value={quickProductData.purchasePrice}
                    onChange={(e) => setQuickProductData({ ...quickProductData, purchasePrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{t('sales_price')}</label>
                  <input
                    type="number"
                    value={quickProductData.salesPrice}
                    onChange={(e) => setQuickProductData({ ...quickProductData, salesPrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#0f2942] outline-none"
                  />
                </div>
              </div>
              <div className="pt-4 flex space-x-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsQuickProductModalOpen(false)}
                  className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-[#0f2942] text-amber-300 rounded-lg font-extrabold text-xs hover:bg-[#163d66] transition-colors cursor-pointer"
                >
                  {quickProductData.id ? 'Save Changes' : t('create_product')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showPrintPreview && printingVoucher && (
        <div className="voucher-print-modal-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="voucher-print-modal-card bg-white w-full max-w-4xl rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white no-print">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-amber-300 flex items-center space-x-2">
                <Printer size={16} />
                <span>{t('print_preview')}</span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {printingVoucher.mode === 'Invoice' && !printingVoucher.isPos && (
                  <select
                    value={printCopyLabel}
                    onChange={(e) => setPrintCopyLabel(e.target.value as any)}
                    className="bg-white/10 text-white border border-white/25 rounded-lg px-2.5 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                    title="Select Invoice Copy Type"
                  >
                    <option value="ORIGINAL FOR RECIPIENT" className="text-slate-900">Original for Recipient</option>
                    <option value="DUPLICATE FOR TRANSPORTER" className="text-slate-900">Duplicate for Transporter</option>
                    <option value="TRIPLICATE FOR SUPPLIER" className="text-slate-900">Triplicate for Supplier</option>
                  </select>
                )}
                {['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Delivery Note', 'Receipt Note'].includes(
                  printingVoucher.type
                ) && (
                  <button
                    type="button"
                    onClick={() => setEinvoiceVoucher(printingVoucher)}
                    className="bg-blue-600 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold hover:bg-blue-500 flex items-center space-x-1.5 shadow-sm cursor-pointer"
                  >
                    <QrCode size={14} />
                    <span>e-Invoice / EWB</span>
                  </button>
                )}
                {['Payment', 'Contra'].includes(printingVoucher.type) && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowPrintPreview(false);
                      navigate('/cheque-printing', {
                        state: {
                          voucherId: printingVoucher.id,
                          voucherData: printingVoucher,
                        },
                      });
                    }}
                    className="bg-sky-600 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold hover:bg-sky-500 flex items-center space-x-1.5 shadow-sm cursor-pointer"
                  >
                    <Printer size={14} />
                    <span>Print Cheque</span>
                  </button>
                )}
                <button
                  onClick={handleDownloadPDF}
                  className="bg-emerald-600 text-white px-4 py-1.5 rounded-lg text-xs font-bold hover:bg-emerald-700 flex items-center space-x-1.5 shadow-sm cursor-pointer"
                >
                  <Download size={14} />
                  <span>{t('download_pdf')}</span>
                </button>
                <button
                  onClick={handlePrint}
                  className="bg-amber-400 text-slate-950 px-4 py-1.5 rounded-lg text-xs font-extrabold hover:bg-amber-300 flex items-center space-x-1.5 shadow-sm cursor-pointer"
                >
                  <Printer size={14} />
                  <span>{t('print_now')}</span>
                </button>
                <button
                  onClick={() => setShowPrintPreview(false)}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-white/15 hover:bg-white/25 border border-white/20 rounded-lg text-xs font-bold cursor-pointer"
                >
                  <span>Esc</span>
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="voucher-print-modal-scroll p-6 sm:p-8 bg-[#e8eef5] overflow-y-auto max-h-[82vh]">
              <div id="voucher-print-area" style={{ backgroundColor: '#ffffff' }}>
                <VoucherPrint 
                  voucher={printingVoucher} 
                  ledgers={ledgers} 
                  products={products} 
                  godowns={godowns}
                  costCenters={costCenters}
                  company={activeCompany}
                  copyLabel={printingVoucher.mode === 'Invoice' ? printCopyLabel : undefined}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {costCenterModal && (
        <div className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-2xl relative flex flex-col overflow-hidden">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-4 py-3 flex justify-between items-center border-b-2 border-amber-400">
              <h2 className="text-sm font-bold uppercase tracking-wider font-mono">Cost Centre Allocations</h2>
              <button type="button" onClick={() => setCostCenterModal(null)} className="text-slate-300 hover:text-amber-300 transition-colors"><X size={18} /></button>
            </div>
            <div className="p-4 flex-1 bg-[#e8eef5]">
              {(() => {
                const item = formData.items![costCenterModal.index];
                const totalTarget = item.amount || 0;
                const allocations = item.costCenterAllocations || [];
                const allocatedTotal = allocations.reduce((sum, a) => sum + a.amount, 0);
                const remaining = totalTarget - allocatedTotal;

                return (
                  <div className="space-y-4">
                    <div className="flex justify-between items-center text-xs font-bold text-[#0f2942] bg-white p-2.5 rounded-lg border border-slate-200 tabular-nums">
                      <span>Amount: {totalTarget}</span>
                      <span className={remaining === 0 ? "text-emerald-600" : "text-rose-600"}>Remaining: {remaining}</span>
                    </div>

                    <table className="w-full text-left bg-white border border-slate-200 rounded-lg overflow-hidden">
                      <thead>
                        <tr className="bg-[#0f2942] text-amber-300 text-[10px] uppercase font-bold font-mono">
                          <th className="p-2 border-r border-slate-700">Cost Centre</th>
                          <th className="p-2 border-r border-slate-700 w-32 text-right">Amount</th>
                          <th className="p-2 w-10 text-center">Act</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {allocations.map((alloc, aidx) => (
                          <tr key={aidx}>
                            <td className="p-1 border-r border-gray-200">
                              <select 
                                value={alloc.costCenterId}
                                onChange={(e) => {
                                  const newAlloc = [...allocations];
                                  newAlloc[aidx].costCenterId = e.target.value;
                                  updateItem(costCenterModal.index, 'costCenterAllocations', newAlloc);
                                }}
                                className="w-full text-xs p-1 outline-none font-bold"
                              >
                                <option value="">Select...</option>
                                {costCategories.length > 0 ? (
                                  <>
                                    {costCategories.map(cat => {
                                      const catCenters = costCenters.filter(cc => cc.categoryId === cat.id);
                                      if (catCenters.length === 0) return null;
                                      return (
                                        <optgroup key={cat.id} label={cat.name}>
                                          {catCenters.map(cc => (
                                            <option key={cc.id} value={cc.id}>{cc.name}</option>
                                          ))}
                                        </optgroup>
                                      );
                                    })}
                                    {costCenters.filter(cc => !cc.categoryId).length > 0 && (
                                      <optgroup label="Primary Cost Category">
                                        {costCenters.filter(cc => !cc.categoryId).map(cc => (
                                          <option key={cc.id} value={cc.id}>{cc.name}</option>
                                        ))}
                                      </optgroup>
                                    )}
                                  </>
                                ) : (
                                  costCenters.map(cc => (
                                    <option key={cc.id} value={cc.id}>{cc.name}</option>
                                  ))
                                )}
                              </select>
                            </td>
                            <td className="p-1 border-r border-gray-200">
                              <input 
                                type="number" 
                                value={alloc.amount}
                                onChange={(e) => {
                                  const newAlloc = [...allocations];
                                  newAlloc[aidx].amount = Number(e.target.value);
                                  updateItem(costCenterModal.index, 'costCenterAllocations', newAlloc);
                                }}
                                className="w-full text-xs p-1 outline-none text-right font-bold"
                                step="any"
                              />
                            </td>
                            <td className="p-1 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const newAlloc = allocations.filter((_, i) => i !== aidx);
                                  updateItem(costCenterModal.index, 'costCenterAllocations', newAlloc);
                                }}
                                className="text-red-600 hover:text-red-800"
                              >
                                <X size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <button
                      type="button"
                      onClick={() => {
                        const newAlloc = [...allocations, { costCenterId: '', amount: remaining > 0 ? remaining : 0 }];
                        updateItem(costCenterModal.index, 'costCenterAllocations', newAlloc);
                      }}
                      className="text-xs font-bold text-teal-700 bg-teal-50 hover:bg-teal-100 px-3 py-1.5 rounded transition-colors"
                    >
                      + Add Allocation
                    </button>
                    
                    {remaining !== 0 && (
                      <p className="text-[10px] text-red-500 font-bold max-w-[300px]">Warning: Total allocated amount does not match the ledger amount.</p>
                    )}
                  </div>
                );
              })()}
            </div>
            <div className="bg-slate-50 border-t border-slate-200 p-3 flex justify-end">
              <button 
                type="button" 
                onClick={() => setCostCenterModal(null)}
                className="bg-[#0f2942] hover:bg-[#163d66] text-amber-300 px-6 py-1.5 text-xs font-bold tracking-wider rounded-lg uppercase transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {isOtherVouchersOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-[#0b1c36] border border-amber-400/70 w-full max-w-sm rounded-xl shadow-2xl overflow-hidden font-mono text-slate-100 flex flex-col">
            {/* Header in Executive Style */}
            <div className="bg-[#09182e] border-b border-slate-800 px-3.5 py-2.5 flex items-center justify-between select-none">
              <span className="text-amber-300 font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles size={13} className="text-amber-400" />
                List of Voucher Types
              </span>
              <button 
                onClick={() => {
                  setIsOtherVouchersOpen(false);
                  setOtherVoucherSearch('');
                }} 
                className="text-slate-400 hover:text-white transition-colors"
                id="close-other-vouchers-btn"
              >
                <X size={15} />
              </button>
            </div>

            {/* Search Input Box */}
            <div className="p-2 border-b border-slate-800 bg-[#0f2942]">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                <input
                  ref={otherSearchInputRef}
                  type="text"
                  placeholder="Typing filters..."
                  value={otherVoucherSearch}
                  onChange={(e) => setOtherVoucherSearch(e.target.value)}
                  className="w-full bg-[#09182e] border border-slate-700 rounded-lg pl-7 pr-2 py-1 text-xs text-white focus:outline-none focus:border-amber-400 outline-none placeholder-slate-500 font-mono"
                  id="other-voucher-search-input"
                />
              </div>
            </div>

            {/* Vouchers List */}
            <div className="max-h-[280px] overflow-y-auto p-1.5 bg-[#0b1c36]">
              {filteredOtherList.length > 0 ? (
                Object.entries(
                  filteredOtherList.reduce((acc, current) => {
                    if (!acc[current.category]) acc[current.category] = [];
                    acc[current.category].push(current);
                    return acc;
                  }, {} as Record<string, typeof filteredOtherList>)
                ).map(([category, items]) => (
                  <div key={category} className="mb-2 last:mb-0">
                    <div className="text-[10px] uppercase text-sky-400 font-bold px-2 py-1 select-none tracking-wide text-left">
                      {category}
                    </div>
                    <div className="space-y-0.5">
                      {items.map((item) => {
                        const globalIdx = filteredOtherList.indexOf(item);
                        const isSelected = globalIdx === selectedOtherIdx;
                        return (
                          <div
                            key={item.key || item.type}
                            onClick={() => {
                              const resolvedType = (item.parentType || item.type) as Voucher['type'];
                              applyVoucherType(resolvedType, item.key || item.type);
                              setIsOtherVouchersOpen(false);
                              setOtherVoucherSearch('');
                              focusEntryStart(100);
                            }}
                            className={`flex items-center justify-between px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-all select-none ${
                              isSelected
                                ? 'bg-amber-400 text-[#0f2942]'
                                : 'text-slate-200 hover:bg-[#122b4d] hover:text-white'
                            }`}
                          >
                            <span>{item.type}</span>
                            <span className={`text-[9px] font-mono font-bold ${
                              isSelected ? 'text-[#0f2942]/75' : 'text-amber-400'
                            }`}>
                              {item.shortcut}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-center py-5 text-[11px] text-gray-500 font-mono">
                  No matching voucher types.
                </div>
              )}
            </div>

            {/* Visual Hints Footer */}
            <div className="bg-[#0f2942] border-t border-slate-700 px-3 py-1.5 text-[9px] text-sky-200 flex justify-between select-none">
              <span>↑↓: Move</span>
              <span>Enter / Click: Select</span>
              <span>Esc: Quit</span>
            </div>
          </div>
        </div>
      )}

      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-md rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-extrabold uppercase tracking-wider text-xs flex items-center gap-2">
                <Trash2 size={15} />
                <span>{t('confirm_delete')}</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setVoucherToDelete(null);
                }}
                className="flex items-center gap-1 px-2 py-1 bg-white/15 hover:bg-white/25 border border-white/20 rounded text-[10px] font-bold cursor-pointer"
              >
                <span>Esc</span>
                <X size={13} />
              </button>
            </div>
            <div className="p-6">
              <p className="text-sm text-slate-600 mb-6 leading-relaxed">
                {t('confirm_delete_voucher_msg')} <span className="font-bold text-[#0f2942]">{voucherToDelete?.voucherNumber}</span>?{' '}
                {t('reverse_impact_msg')}
              </p>
              <div className="flex space-x-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsDeleteModalOpen(false);
                    setVoucherToDelete(null);
                  }}
                  className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={confirmDelete}
                  className="flex-1 px-4 py-2 bg-rose-600 text-white rounded-lg font-extrabold text-xs hover:bg-rose-700 transition-colors shadow-xs cursor-pointer"
                >
                  {t('delete_voucher')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {activeCompany?.id && (
        <>
          <BankStatementScannerModal
            isOpen={isBankScannerOpen}
            onClose={() => setIsBankScannerOpen(false)}
            companyId={activeCompany.id}
            currencySymbol={currencySymbol}
            ledgers={ledgers}
            vouchers={vouchers}
          />
          <BillScannerModal
            isOpen={isBillScannerOpen}
            onClose={() => setIsBillScannerOpen(false)}
            companyId={activeCompany.id}
            companyState={activeCompany.state}
            currencySymbol={currencySymbol}
            defaultTaxRate={defaultTaxRate}
            ledgers={ledgers}
            products={products}
            godowns={godowns}
            vouchers={vouchers}
            enableGodowns={activeCompany.enableGodowns}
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
              if (printingVoucher?.id === updated.id) {
                setPrintingVoucher(updated);
              }
            }}
          />
          <CameraBarcodeScannerModal
            isOpen={isCameraScannerOpen}
            onClose={() => {
              setIsCameraScannerOpen(false);
              setScannerInitialUnmatchedCode(null);
            }}
            onScan={(code) => handleBarcodeScan(code, false)}
            products={products}
            currencySymbol={currencySymbol}
            initialUnmatchedCode={scannerInitialUnmatchedCode}
            onLinkBarcode={async (product, barcode) => {
              if (!product.id) return;
              try {
                const useLocalStore = isDemoMode() || isElectronEnvironment();
                if (useLocalStore) {
                  await dataService.updateDocument('products', product.id, { barcode });
                } else {
                  await updateDoc(doc(db, 'products', product.id), { barcode });
                }
                const updatedProd = { ...product, barcode };
                setProducts((prev) => prev.map((p) => (p.id === product.id ? updatedProd : p)));
                addMatchedProductToBill(updatedProd);
              } catch (err: any) {
                toast.error('Could not save barcode link: ' + (err?.message || 'Permission / network error'));
                throw err;
              }
            }}
            onCreateProductWithBarcode={async (input) => {
              if (!activeCompany?.id) return;
              const dup = findDuplicateSkuOrBarcode(products, { barcode: input.barcode });
              if (dup) {
                toast.error(dup.message);
                throw new Error(dup.message);
              }
              const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
              const newProdPayload = {
                name: input.name,
                sku: generateUniqueSku(products, input.name),
                barcode: input.barcode,
                barcodeType: 'Code 128' as const,
                additionalBarcodes: [],
                stockGroup: 'Primary',
                hsnCode: '',
                unit: input.unit || 'Pcs',
                openingStock: 0,
                stockQuantity: 0,
                purchasePrice: Number(input.purchasePrice) || 0,
                salesPrice: Number(input.salesPrice) || 0,
                gstRate: Number(input.gstRate) || 0,
                decimalPlaces: 0,
                companyId: activeCompany.id,
                createdBy: uid,
                createdAt: new Date().toISOString(),
              };
              const res = await dataService.addDocument('products', newProdPayload);
              const createdProd: Product = { ...newProdPayload, id: res.id };
              setProducts((prev) => (prev.some((p) => p.id === res.id) ? prev : [...prev, createdProd]));
              addMatchedProductToBill(createdProd);
            }}
            title={formData.isPos ? 'POS Barcode / QR Scanner' : `Scan Item into ${formData.type}`}
          />
          {auditModalVoucher && (
            <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/65 backdrop-blur-sm p-4" data-global-modal="true">
              <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
                <div className="bg-[#0f2942] text-white px-5 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={18} className="text-amber-300" />
                    <h3 className="text-sm font-extrabold">
                      Edit History: {auditModalVoucher.type} #{auditModalVoucher.voucherNumber}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAuditModalVoucher(null)}
                    className="p-1 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 bg-slate-50">
                  <AuditTrailPanel
                    company={activeCompany}
                    filterVoucherId={auditModalVoucher.id}
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
