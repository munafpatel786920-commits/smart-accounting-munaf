import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Godown, Ledger, Product, Voucher } from '../types';
import { buildRateLedgerName, findRateMatchedLedger, syncLocalProductStocks, updateBalances } from '../lib/voucherUtils';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { parsePurchaseBill, ParsedPurchaseBillResponse, prepareFileForAiUpload } from '../services/geminiService';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { toast } from 'sonner';
import {
  X,
  Upload,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  Package,
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  Check,
  Building2
} from 'lucide-react';

interface BillScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  companyState?: string;
  currencySymbol: string;
  defaultTaxRate?: number;
  ledgers: Ledger[];
  products: Product[];
  godowns: Godown[];
  vouchers: Voucher[];
  enableGodowns?: boolean;
  initialMode?: 'PURCHASE_INVENTORY' | 'EXPENSE_RECEIPT';
  onSaved?: (info: { voucherId: string; voucherType: string }) => void;
}

interface ReviewBillItem {
  id: string;
  selected: boolean;
  matchedProductId: string; // '' = auto-create new Product
  name: string;
  hsnCode: string;
  quantity: number;
  unit: string;
  rate: number;
  discountPercent: number;
  taxableAmount: number;
  gstRate: number;
}

const EXPENSE_GROUPS = ['Indirect Expenses', 'Direct Expenses', 'Fixed Assets'] as const;

const getTodayIso = () => {
  const tzoffset = new Date().getTimezoneOffset() * 60000;
  return new Date(Date.now() - tzoffset).toISOString().split('T')[0];
};

export default function BillScannerModal({
  isOpen,
  onClose,
  companyId,
  companyState,
  currencySymbol,
  defaultTaxRate = 18,
  ledgers,
  products,
  godowns,
  vouchers,
  enableGodowns,
  initialMode,
  onSaved
}: BillScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [uploadedFileName, setUploadedFileName] = useState('');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewIsPdf, setPreviewIsPdf] = useState(false);
  const [hasScannedData, setHasScannedData] = useState(false);

  // Form fields populated after scan
  const [billCategory, setBillCategory] = useState<'PURCHASE_INVENTORY' | 'EXPENSE_RECEIPT'>(
    initialMode || 'PURCHASE_INVENTORY'
  );
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(getTodayIso());
  const [narration, setNarration] = useState('');

  // Supplier / Vendor Ledger
  const [matchedSupplierId, setMatchedSupplierId] = useState('');
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierGstin, setNewSupplierGstin] = useState('');
  const [newSupplierState, setNewSupplierState] = useState('');

  // Purchase Account (for inventory bills)
  const [purchaseLedgerId, setPurchaseLedgerId] = useState('');
  const [selectedGodownId, setSelectedGodownId] = useState('');

  // Expense Account & Payment options
  const [matchedExpenseLedgerId, setMatchedExpenseLedgerId] = useState('');
  const [newExpenseName, setNewExpenseName] = useState('Office Expenses');
  const [newExpenseGroup, setNewExpenseGroup] = useState<'Indirect Expenses' | 'Direct Expenses' | 'Fixed Assets'>('Indirect Expenses');
  const [isPaidNow, setIsPaidNow] = useState(false);
  const [paidFromLedgerId, setPaidFromLedgerId] = useState('');

  // Tax & Totals
  const [taxType, setTaxType] = useState<'INTRA_STATE' | 'INTER_STATE' | 'NO_TAX'>('INTRA_STATE');
  const [cgstAmount, setCgstAmount] = useState(0);
  const [sgstAmount, setSgstAmount] = useState(0);
  const [igstAmount, setIgstAmount] = useState(0);
  const [roundOff, setRoundOff] = useState(0);

  const [items, setItems] = useState<ReviewBillItem[]>([]);

  const cashBankLedgers = useMemo(
    () =>
      ledgers.filter(l =>
        ['Cash-in-Hand', 'Bank Accounts', 'Bank OCC A/c', 'Bank OD A/c'].includes(l.group)
      ),
    [ledgers]
  );

  const purchaseAccountLedgers = useMemo(
    () =>
      ledgers.filter(
        l =>
          l.group === 'Purchase Accounts' ||
          l.name.toLowerCase().includes('purchase')
      ),
    [ledgers]
  );

  useEffect(() => {
    if (isOpen) {
      setScanError(null);
      if (initialMode && !hasScannedData) {
        setBillCategory(initialMode);
      }
      if (!purchaseLedgerId && purchaseAccountLedgers[0]?.id) {
        setPurchaseLedgerId(purchaseAccountLedgers[0].id);
      }
      if (!paidFromLedgerId && cashBankLedgers[0]?.id) {
        setPaidFromLedgerId(cashBankLedgers[0].id);
      }
      if (!selectedGodownId && godowns[0]?.id) {
        setSelectedGodownId(godowns[0].id);
      }
    }
  }, [isOpen, initialMode, hasScannedData, purchaseAccountLedgers, cashBankLedgers, godowns, purchaseLedgerId, paidFromLedgerId, selectedGodownId]);

  const matchExistingLedger = (name: string, gstin?: string, preferredGroups?: string[]): string => {
    const cleanGstin = (gstin || '').trim().toUpperCase();
    if (cleanGstin.length >= 10) {
      const byGst = ledgers.find(
        l => (l.gstNumber || '').trim().toUpperCase() === cleanGstin
      );
      if (byGst?.id) return byGst.id;
    }

    const cleanName = (name || '').trim().toLowerCase();
    if (!cleanName) return '';

    const pool = preferredGroups?.length
      ? ledgers.filter(l => preferredGroups.includes(l.group))
      : ledgers;

    const exact =
      pool.find(l => l.name.trim().toLowerCase() === cleanName || l.alias?.trim().toLowerCase() === cleanName) ||
      ledgers.find(l => l.name.trim().toLowerCase() === cleanName);
    if (exact?.id) return exact.id;

    if (cleanName.length >= 4) {
      const partial =
        pool.find(l => {
          const ln = l.name.trim().toLowerCase();
          return (ln.length >= 4 && cleanName.includes(ln)) || ln.includes(cleanName);
        }) ||
        ledgers.find(l => {
          const ln = l.name.trim().toLowerCase();
          return ln.length >= 4 && (cleanName.includes(ln) || ln.includes(cleanName));
        });
      if (partial?.id) return partial.id;
    }
    return '';
  };

  const matchExistingProduct = (name: string, hsn?: string): string => {
    const cleanName = (name || '').trim().toLowerCase();
    const cleanHsn = (hsn || '').trim().toLowerCase();

    if (cleanName) {
      const exact = products.find(
        p => p.name.trim().toLowerCase() === cleanName || p.alias?.trim().toLowerCase() === cleanName
      );
      if (exact?.id) return exact.id;

      if (cleanName.length >= 4) {
        const partial = products.find(p => {
          const pn = p.name.trim().toLowerCase();
          return (pn.length >= 4 && cleanName.includes(pn)) || pn.includes(cleanName);
        });
        if (partial?.id) return partial.id;
      }
    }

    if (cleanHsn.length >= 4 && cleanName) {
      const firstToken = cleanName.split(/\s+/)[0];
      const byHsnAndWord = products.find(
        p =>
          (p.hsnCode || '').trim().toLowerCase() === cleanHsn &&
          firstToken.length >= 3 &&
          p.name.toLowerCase().includes(firstToken)
      );
      if (byHsnAndWord?.id) return byHsnAndWord.id;
    }

    return '';
  };

  const applyScannedResult = (res: ParsedPurchaseBillResponse) => {
    const modeToUse = initialMode && res.items.length <= 1 && res.billCategory === 'EXPENSE_RECEIPT'
      ? initialMode
      : res.billCategory;

    setBillCategory(modeToUse);
    setInvoiceNumber(res.invoiceNumber || '');
    setInvoiceDate(res.invoiceDate || getTodayIso());
    setNarration(
      res.narration ||
        `Being ${modeToUse === 'EXPENSE_RECEIPT' ? 'expense' : 'purchase'} vide bill ${res.invoiceNumber || 'scan'} from ${res.supplierName}`
    );

    const matchedSup = matchExistingLedger(res.supplierName, res.supplierGstin, ['Sundry Creditors']);
    setMatchedSupplierId(matchedSup);
    setNewSupplierName(res.supplierName || 'Vendor');
    setNewSupplierGstin(res.supplierGstin || '');
    setNewSupplierState(res.supplierState || '');

    const matchedExp = matchExistingLedger(res.suggestedExpenseLedger, '', [...EXPENSE_GROUPS]);
    setMatchedExpenseLedgerId(matchedExp);
    setNewExpenseName(res.suggestedExpenseLedger || 'Office Expenses');
    setNewExpenseGroup(res.suggestedExpenseGroup || 'Indirect Expenses');

    if (res.paymentStatus === 'PAID_CASH') {
      setIsPaidNow(true);
      const cashL = cashBankLedgers.find(l => l.group === 'Cash-in-Hand');
      if (cashL?.id) setPaidFromLedgerId(cashL.id);
    } else if (res.paymentStatus === 'PAID_BANK') {
      setIsPaidNow(true);
      const bankL = cashBankLedgers.find(l => l.group !== 'Cash-in-Hand') || cashBankLedgers[0];
      if (bankL?.id) setPaidFromLedgerId(bankL.id);
    } else {
      setIsPaidNow(false);
    }

    setTaxType(res.taxType || 'NO_TAX');
    setCgstAmount(res.cgstAmount || 0);
    setSgstAmount(res.sgstAmount || 0);
    setIgstAmount(res.igstAmount || 0);
    setRoundOff(res.roundOff || 0);

    const mappedItems: ReviewBillItem[] = (res.items || []).map((it, idx) => ({
      id: `bitem_${Date.now()}_${idx}`,
      selected: true,
      matchedProductId: matchExistingProduct(it.name, it.hsnCode),
      name: it.name,
      hsnCode: it.hsnCode || '',
      quantity: it.quantity || 1,
      unit: it.unit || 'Pcs',
      rate: it.rate || 0,
      discountPercent: it.discountPercent || 0,
      taxableAmount: it.taxableAmount || 0,
      gstRate: it.gstRate || defaultTaxRate
    }));
    setItems(mappedItems);
    setHasScannedData(true);
  };

  const handleFileSelect = async (file: File) => {
    setScanError(null);
    setUploadedFileName(file.name);
    setIsScanning(true);

    try {
      const lower = file.name.toLowerCase();
      const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
      const isImage = /\.(jpg|jpeg|png|webp|gif)$/i.test(lower) || file.type.startsWith('image/');

      if (!isPdf && !isImage) {
        throw new Error('Please upload a PDF or clear photo (JPG, PNG, WEBP) of your purchase bill or receipt.');
      }
      if (file.size > 18 * 1024 * 1024) {
        throw new Error('File size exceeds 18 MB limit. Please upload a smaller image or PDF.');
      }

      const fallbackMime =
        isPdf ? 'application/pdf' : lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      const prepared = await prepareFileForAiUpload(file, fallbackMime);

      setPreviewIsPdf(isPdf);
      setPreviewDataUrl(isImage ? prepared.dataUrl : null);

      const result = await parsePurchaseBill({
        fileBase64: prepared.base64,
        mimeType: prepared.mimeType,
        fileName: file.name,
        companyState,
        defaultTaxRate,
        ledgers: ledgers.map(l => ({ name: l.name, group: l.group, gstNumber: l.gstNumber })),
        products: products.map(p => ({ name: p.name, hsnCode: p.hsnCode, unit: p.unit, gstRate: p.gstRate }))
      });

      applyScannedResult(result);
      toast.success(`Bill scanned successfully (${result.items.length} ${result.items.length === 1 ? 'item' : 'items'})`);
    } catch (err: any) {
      console.error('Bill scan error:', err);
      const msg = err?.message || 'Failed to scan bill.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setIsScanning(false);
    }
  };

  const updateItemRow = (id: string, patch: Partial<ReviewBillItem>) => {
    setItems(prev =>
      prev.map(it => {
        if (it.id !== id) return it;
        const next = { ...it, ...patch };
        if ('quantity' in patch || 'rate' in patch || 'discountPercent' in patch) {
          next.taxableAmount = Number(
            (Math.max(0, next.quantity) * Math.max(0, next.rate) * (1 - Math.min(100, Math.max(0, next.discountPercent)) / 100)).toFixed(2)
          );
        }
        return next;
      })
    );
  };

  const selectedItems = useMemo(() => items.filter(i => i.selected && (i.taxableAmount > 0 || i.rate > 0)), [items]);

  const taxableSubtotal = useMemo(
    () => Number(selectedItems.reduce((sum, i) => sum + (Number(i.taxableAmount) || 0), 0).toFixed(2)),
    [selectedItems]
  );

  const totalTaxAmount = useMemo(() => {
    if (taxType === 'NO_TAX') return 0;
    if (taxType === 'INTER_STATE') return Number((Number(igstAmount) || 0).toFixed(2));
    return Number(((Number(cgstAmount) || 0) + (Number(sgstAmount) || 0)).toFixed(2));
  }, [taxType, cgstAmount, sgstAmount, igstAmount]);

  const grandTotal = useMemo(
    () => Number((taxableSubtotal + totalTaxAmount + (Number(roundOff) || 0)).toFixed(2)),
    [taxableSubtotal, totalTaxAmount, roundOff]
  );

  const effectiveGstRate = useMemo(() => {
    if (taxType === 'NO_TAX' || taxableSubtotal <= 0) return 0;
    return Number(((totalTaxAmount / taxableSubtotal) * 100).toFixed(2));
  }, [taxType, taxableSubtotal, totalTaxAmount]);

  const isDuplicateBill = useMemo(() => {
    const cleanInv = invoiceNumber.trim().toLowerCase();
    if (!cleanInv) return false;
    return vouchers.some(v => {
      if (v.status === 'Cancelled') return false;
      const vRef = (v.orderNumber || v.referenceOrderNo || '').trim().toLowerCase();
      const vNar = (v.narration || '').toLowerCase();
      return (vRef && vRef === cleanInv) || (cleanInv.length >= 3 && vNar.includes(cleanInv) && Math.abs((v.totalAmount || 0) - grandTotal) < 1);
    });
  }, [vouchers, invoiceNumber, grandTotal]);

  const getNextVoucherNumber = (vType: string) => {
    const nums = vouchers
      .filter(v => v.type === vType && /^\d+$/.test(String(v.voucherNumber || '')))
      .map(v => Number(v.voucherNumber));
    return String(nums.length > 0 ? Math.max(...nums) + 1 : 1);
  };

  const handleSaveEntry = async () => {
    if (!invoiceDate) {
      toast.error('Please enter Bill Date.');
      return;
    }
    if (grandTotal <= 0) {
      toast.error('Grand Total must be greater than 0.');
      return;
    }
    if (billCategory === 'PURCHASE_INVENTORY' && selectedItems.length === 0) {
      toast.error('Please select or add at least one item.');
      return;
    }

    setIsSaving(true);
    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      const currentUser = useLocalStore ? authService.getUser() : auth.currentUser;
      const uid = currentUser?.uid || 'system';
      const nowIso = new Date().toISOString();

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

      const createLedgerIfNeeded = async (
        existingId: string,
        name: string,
        group: string,
        extra?: Partial<Ledger>
      ): Promise<string> => {
        if (existingId) return existingId;
        const cleanName = name.trim();
        const foundExisting = ledgers.find(
          l => l.id && l.name.trim().toLowerCase() === cleanName.toLowerCase()
        );
        if (foundExisting?.id) return foundExisting.id;

        const payload: any = cleanUndefined({
          name: cleanName,
          group,
          openingBalance: 0,
          balanceType: group === 'Sundry Creditors' ? 'Cr' : 'Dr',
          currentBalance: 0,
          companyId,
          createdBy: uid,
          createdAt: nowIso,
          ...(extra || {})
        });
        const created = useLocalStore
          ? await dataService.addDocument('ledgers', payload)
          : await addDoc(collection(db, 'ledgers'), payload);
        if (!created?.id) throw new Error(`Could not create ledger ${cleanName}`);
        return created.id;
      };

      const billRefTag = invoiceNumber.trim() ? `Inv No: ${invoiceNumber.trim()}` : '';
      const finalNarration = [narration.trim(), billRefTag].filter(Boolean).join(' | ');

      if (billCategory === 'PURCHASE_INVENTORY') {
        // 1. Resolve Supplier & Purchase A/c Ledgers
        const supplierExtra: Partial<Ledger> = {};
        if (newSupplierGstin.trim()) supplierExtra.gstNumber = newSupplierGstin.trim().toUpperCase();
        if (newSupplierState.trim()) supplierExtra.state = newSupplierState.trim();

        const supplierLedgerId = await createLedgerIfNeeded(
          matchedSupplierId,
          newSupplierName || 'Cash / Supplier',
          'Sundry Creditors',
          supplierExtra
        );

        const distinctRatesPre = new Set(
          selectedItems.map(r => (taxType !== 'NO_TAX' ? Number(r.gstRate) || 0 : 0))
        );
        const useRateWisePurchase = taxType !== 'NO_TAX' && distinctRatesPre.size > 1;
        const ratePurchaseCache = new Map<number, string>();
        const localLedgerPool = [...ledgers];

        const resolvedPurchaseLedgerId = useRateWisePurchase
          ? ''
          : await createLedgerIfNeeded(
              purchaseLedgerId,
              'Purchase A/c',
              'Purchase Accounts'
            );

        // 2. Resolve or Auto-create Stock Items
        const productNameMap = new Map<string, Product>();
        products.forEach(p => {
          if (p.id) productNameMap.set(p.name.trim().toLowerCase(), p);
        });

        const newlyCreatedProducts: Product[] = [];
        const resolvedVoucherItems = [];

        for (const row of selectedItems) {
          let productId = row.matchedProductId;
          let productName = row.name.trim();

          if (!productId) {
            const existingByName = productNameMap.get(productName.toLowerCase());
            if (existingByName?.id) {
              productId = existingByName.id;
              productName = existingByName.name;
            } else {
              const prodPayload: Omit<Product, 'id'> = {
                name: productName,
                stockGroup: 'Primary',
                hsnCode: row.hsnCode || '',
                unit: row.unit || 'Pcs',
                openingStock: 0,
                stockQuantity: 0,
                purchasePrice: Number(row.rate) || 0,
                salesPrice: Number(row.rate) || 0,
                gstRate: Number(row.gstRate) || defaultTaxRate,
                taxability: row.gstRate > 0 ? 'Taxable' : 'Exempt',
                decimalPlaces: 0,
                companyId,
                createdBy: uid,
                createdAt: nowIso
              };
              const createdProd = useLocalStore
                ? await dataService.addDocument('products', prodPayload)
                : await addDoc(collection(db, 'products'), prodPayload);
              productId = createdProd.id;
              const fullProd = { ...prodPayload, id: productId } as Product;
              productNameMap.set(productName.toLowerCase(), fullProd);
              newlyCreatedProducts.push(fullProd);
            }
          } else {
            const existing = products.find(p => p.id === productId);
            if (existing) productName = existing.name;
          }

          const rowTaxable = Number(row.taxableAmount) || 0;
          const rowGstRate = Number(row.gstRate) || 0;
          const rowTax = taxType !== 'NO_TAX' ? Number(((rowTaxable * rowGstRate) / 100).toFixed(2)) : 0;

          let rowPurchaseLedgerId: string | undefined;
          if (useRateWisePurchase) {
            if (ratePurchaseCache.has(rowGstRate)) {
              rowPurchaseLedgerId = ratePurchaseCache.get(rowGstRate);
            } else {
              const matchedRateL = findRateMatchedLedger(localLedgerPool, false, rowGstRate, companyId);
              if (matchedRateL?.id) {
                rowPurchaseLedgerId = matchedRateL.id;
                ratePurchaseCache.set(rowGstRate, rowPurchaseLedgerId);
              } else {
                const newLedgerTitle = buildRateLedgerName(false, rowGstRate);
                const newId = await createLedgerIfNeeded('', newLedgerTitle, 'Purchase Accounts');
                rowPurchaseLedgerId = newId;
                ratePurchaseCache.set(rowGstRate, newId);
                localLedgerPool.push({
                  id: newId,
                  name: newLedgerTitle,
                  group: 'Purchase Accounts',
                  openingBalance: 0,
                  currentBalance: 0,
                  companyId
                } as Ledger);
              }
            }
          }

          resolvedVoucherItems.push({
            productId,
            productName,
            ...(rowPurchaseLedgerId ? { ledgerId: rowPurchaseLedgerId } : {}),
            quantity: Number(row.quantity) || 1,
            actualQuantity: Number(row.quantity) || 1,
            billedQuantity: Number(row.quantity) || 1,
            rate: Number(row.rate) || 0,
            discount: Number(row.discountPercent) || 0,
            gstRate: taxType !== 'NO_TAX' ? rowGstRate : 0,
            cgst: taxType === 'INTRA_STATE' ? Number((rowTax / 2).toFixed(2)) : 0,
            sgst: taxType === 'INTRA_STATE' ? Number((rowTax / 2).toFixed(2)) : 0,
            igst: taxType === 'INTER_STATE' ? rowTax : 0,
            amount: rowTaxable,
            ...(enableGodowns && selectedGodownId ? { godownId: selectedGodownId } : {})
          });
        }

        const purchaseVoucherNumber = getNextVoucherNumber('Purchase');
        const cgst = taxType === 'INTRA_STATE' ? Number(cgstAmount) || 0 : 0;
        const sgst = taxType === 'INTRA_STATE' ? Number(sgstAmount) || 0 : 0;
        const igst = taxType === 'INTER_STATE' ? Number(igstAmount) || 0 : 0;
        const taxableWithRoundOff = Number((taxableSubtotal + (Number(roundOff) || 0)).toFixed(2));
        const distinctScannerRates = new Set(resolvedVoucherItems.map(it => it.gstRate));
        const finalHeaderPurchaseId = (useRateWisePurchase && resolvedVoucherItems[0]?.ledgerId) || resolvedPurchaseLedgerId;

        const purchasePayload: Omit<Voucher, 'id'> = cleanUndefined({
          type: 'Purchase',
          mode: 'Invoice',
          date: invoiceDate,
          voucherNumber: purchaseVoucherNumber,
          ...(invoiceNumber.trim() ? { orderNumber: invoiceNumber.trim() } : {}),
          ledgerId: supplierLedgerId,
          salesPurchaseLedgerId: finalHeaderPurchaseId,
          amount: taxableWithRoundOff,
          gstRate: effectiveGstRate,
          withTax: taxType !== 'NO_TAX' && totalTaxAmount > 0,
          cgst,
          sgst,
          igst,
          isInterState: taxType === 'INTER_STATE',
          isMultiGst: taxType !== 'NO_TAX' && distinctScannerRates.size > 1,
          totalAmount: grandTotal,
          narration: finalNarration,
          status: 'Regular',
          items: resolvedVoucherItems,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });

        const savedPurchase = useLocalStore
          ? await dataService.addDocument('vouchers', purchasePayload)
          : await addDoc(collection(db, 'vouchers'), purchasePayload);

        let allCurrentVouchers = [...vouchers, { ...purchasePayload, id: savedPurchase.id } as Voucher];

        if (useLocalStore) {
          const allProducts = [...products, ...newlyCreatedProducts];
          await syncLocalProductStocks(allProducts, allCurrentVouchers, godowns, (pid, qty) =>
            dataService.updateDocument('products', pid, { stockQuantity: qty })
          );
        } else {
          await updateBalances(db, { ...purchasePayload, id: savedPurchase.id }, 1);
        }

        // 3. Optional immediate Payment Voucher if Cash/UPI/Bank bill was paid on the spot
        if (isPaidNow && paidFromLedgerId) {
          const payPayload: Omit<Voucher, 'id'> = {
            type: 'Payment',
            mode: 'Normal',
            date: invoiceDate,
            voucherNumber: getNextVoucherNumber('Payment'),
            ledgerId: paidFromLedgerId,
            debitLedgerId: supplierLedgerId,
            creditLedgerId: paidFromLedgerId,
            amount: grandTotal,
            gstRate: 0,
            withTax: false,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalAmount: grandTotal,
            narration: `Paid against Purchase Bill ${invoiceNumber.trim() || `#${purchaseVoucherNumber}`}`,
            status: 'Regular',
            items: [{ ledgerId: supplierLedgerId, amount: grandTotal, type: 'Dr' }],
            companyId,
            createdBy: uid,
            createdAt: nowIso
          };
          const savedPay = useLocalStore
            ? await dataService.addDocument('vouchers', payPayload)
            : await addDoc(collection(db, 'vouchers'), payPayload);
          if (!useLocalStore && savedPay?.id) {
            await updateBalances(db, { ...payPayload, id: savedPay.id }, 1);
          }
        }

        toast.success(
          `Purchase Bill #${purchaseVoucherNumber} (${resolvedVoucherItems.length} items)${isPaidNow && paidFromLedgerId ? ' + Payment' : ''} saved!`
        );
        onSaved?.({ voucherId: savedPurchase.id, voucherType: 'Purchase' });
      } else {
        // EXPENSE_RECEIPT mode
        const expenseLedgerId = await createLedgerIfNeeded(
          matchedExpenseLedgerId,
          newExpenseName || 'Office Expenses',
          newExpenseGroup || 'Indirect Expenses'
        );

        if (isPaidNow && paidFromLedgerId) {
          // Paid Expense -> Payment Voucher (Normal mode)
          const payVoucherNum = getNextVoucherNumber('Payment');
          const payPayload: Omit<Voucher, 'id'> = cleanUndefined({
            type: 'Payment',
            mode: 'Normal',
            date: invoiceDate,
            voucherNumber: payVoucherNum,
            ...(invoiceNumber.trim() ? { orderNumber: invoiceNumber.trim() } : {}),
            ledgerId: paidFromLedgerId,
            debitLedgerId: expenseLedgerId,
            creditLedgerId: paidFromLedgerId,
            amount: grandTotal,
            gstRate: effectiveGstRate,
            withTax: false,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalAmount: grandTotal,
            narration: finalNarration || `Expense paid to ${newSupplierName || 'vendor'}`,
            status: 'Regular',
            items: [{ ledgerId: expenseLedgerId, amount: grandTotal, type: 'Dr' }],
            companyId,
            createdBy: uid,
            createdAt: nowIso
          });

          const savedPay = useLocalStore
            ? await dataService.addDocument('vouchers', payPayload)
            : await addDoc(collection(db, 'vouchers'), payPayload);

          if (!useLocalStore && savedPay?.id) {
            await updateBalances(db, { ...payPayload, id: savedPay.id }, 1);
          }

          toast.success(`Expense Payment #${payVoucherNum} posted successfully!`);
          onSaved?.({ voucherId: savedPay.id, voucherType: 'Payment' });
        } else {
          // Unpaid Expense Bill -> Double Entry Journal (Expense Dr + Tax Dr if any, Vendor Cr)
          const expSupplierExtra: Partial<Ledger> = {};
          if (newSupplierGstin.trim()) expSupplierExtra.gstNumber = newSupplierGstin.trim().toUpperCase();
          if (newSupplierState.trim()) expSupplierExtra.state = newSupplierState.trim();

          const supplierLedgerId = await createLedgerIfNeeded(
            matchedSupplierId,
            newSupplierName || 'Misc Vendor',
            'Sundry Creditors',
            expSupplierExtra
          );

          const journalNum = getNextVoucherNumber('Journal');
          const journalItems: { ledgerId: string; amount: number; type: 'Dr' | 'Cr' }[] = [];

          if (taxType !== 'NO_TAX' && totalTaxAmount > 0) {
            const cgst = taxType === 'INTRA_STATE' ? Number(cgstAmount) || 0 : 0;
            const sgst = taxType === 'INTRA_STATE' ? Number(sgstAmount) || 0 : 0;
            const igst = taxType === 'INTER_STATE' ? Number(igstAmount) || 0 : 0;
            const netExp = Number((grandTotal - cgst - sgst - igst).toFixed(2));
            journalItems.push({ ledgerId: expenseLedgerId, amount: netExp, type: 'Dr' });

            const findTaxLedger = async (kind: 'CGST' | 'SGST' | 'IGST') => {
              const existing = ledgers.find(
                l =>
                  l.id === `default_${kind.toLowerCase()}_${companyId}` ||
                  l.name.toLowerCase().includes(kind.toLowerCase())
              );
              if (existing?.id) return existing.id;
              return createLedgerIfNeeded('', `Input ${kind}`, 'Duties & Taxes');
            };

            if (cgst > 0) journalItems.push({ ledgerId: await findTaxLedger('CGST'), amount: cgst, type: 'Dr' });
            if (sgst > 0) journalItems.push({ ledgerId: await findTaxLedger('SGST'), amount: sgst, type: 'Dr' });
            if (igst > 0) journalItems.push({ ledgerId: await findTaxLedger('IGST'), amount: igst, type: 'Dr' });
          } else {
            journalItems.push({ ledgerId: expenseLedgerId, amount: grandTotal, type: 'Dr' });
          }

          journalItems.push({ ledgerId: supplierLedgerId, amount: grandTotal, type: 'Cr' });

          const journalPayload: Omit<Voucher, 'id'> = cleanUndefined({
            type: 'Journal',
            mode: 'Double Entry',
            date: invoiceDate,
            voucherNumber: journalNum,
            ...(invoiceNumber.trim() ? { orderNumber: invoiceNumber.trim() } : {}),
            ledgerId: supplierLedgerId,
            amount: grandTotal,
            gstRate: effectiveGstRate,
            withTax: false,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalAmount: grandTotal,
            narration: finalNarration || `Expense bill from ${newSupplierName}`,
            status: 'Regular',
            items: journalItems,
            companyId,
            createdBy: uid,
            createdAt: nowIso
          });

          const savedJournal = useLocalStore
            ? await dataService.addDocument('vouchers', journalPayload)
            : await addDoc(collection(db, 'vouchers'), journalPayload);

          if (!useLocalStore && savedJournal?.id) {
            await updateBalances(db, { ...journalPayload, id: savedJournal.id }, 1);
          }

          toast.success(`Expense Bill Journal #${journalNum} posted successfully!`);
          onSaved?.({ voucherId: savedJournal.id, voucherType: 'Journal' });
        }
      }

      setHasScannedData(false);
      setPreviewDataUrl(null);
      setUploadedFileName('');
      setItems([]);
      onClose();
    } catch (err: any) {
      console.error('Failed to save scanned bill:', err);
      toast.error('Failed to save bill entry: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const formatMoney = (val: number) => formatCurrencyUtil(val, currencySymbol);

  return (
    <div className="fixed inset-0 z-[105] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white w-full max-w-6xl max-h-[93vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#0f2942] px-5 py-4 flex items-center justify-between text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-400 text-[#0f2942]">
              <Sparkles size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                Scan Purchase Bill & Expense Receipt
              </h2>
              <p className="text-xs text-sky-200">
                Upload supplier invoice or expense bill (PDF / Photo) — items, GST, supplier & stock update automatically.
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
          {/* Upload Box */}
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
              if (file) handleFileSelect(file);
            }}
            onClick={() => !isScanning && fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center transition-all cursor-pointer ${
              isDragging
                ? 'border-[#0f2942] bg-blue-50'
                : 'border-slate-300 bg-white hover:border-[#0f2942] hover:bg-slate-50/80'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileSelect(file);
                e.target.value = '';
              }}
            />

            {isScanning ? (
              <div className="py-4 flex flex-col items-center gap-2.5">
                <Loader2 size={32} className="text-[#0f2942] animate-spin" />
                <div>
                  <p className="text-sm font-bold text-[#0f2942]">
                    Reading Bill & Extracting Items, GST & Party ({uploadedFileName})...
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Matching supplier ledger, stock items, HSN codes & GST breakup...
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                <div className="p-3 rounded-full bg-blue-50 text-[#0f2942]">
                  <Upload size={22} />
                </div>
                <div className="text-center sm:text-left">
                  <p className="text-sm font-bold text-[#0f2942]">
                    {hasScannedData
                      ? `Scanned: ${uploadedFileName} (Click to scan another bill)`
                      : 'Click to upload or drag & drop Purchase Bill / Expense Receipt'}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Supports PDF Invoices & Clear Camera Photos (JPG, PNG, WEBP)
                  </p>
                </div>
                <div className="flex gap-2 text-[11px] font-semibold text-slate-600">
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md">
                    <FileText size={12} /> PDF Bill
                  </span>
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md">
                    <ImageIcon size={12} /> Bill Photo
                  </span>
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

          {hasScannedData && (
            <div className="space-y-4">
              {/* Entry Category & Duplicate Alert */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-500 uppercase mr-1">Save As:</span>
                  <button
                    type="button"
                    onClick={() => setBillCategory('PURCHASE_INVENTORY')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                      billCategory === 'PURCHASE_INVENTORY'
                        ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Package size={14} /> Purchase Bill (Stock + GST)
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillCategory('EXPENSE_RECEIPT')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                      billCategory === 'EXPENSE_RECEIPT'
                        ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Receipt size={14} /> Expense Receipt
                  </button>
                </div>

                {isDuplicateBill && (
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-100 border border-amber-300 px-3 py-1 rounded-lg">
                    <AlertTriangle size={14} />
                    <span>Warning: Same Bill No. / Amount already exists in vouchers!</span>
                  </div>
                )}
              </div>

              {/* Main Bill Header + Preview Grid */}
              <div className={`grid gap-4 ${previewDataUrl ? 'grid-cols-1 lg:grid-cols-3' : 'grid-cols-1'}`}>
                {previewDataUrl && (
                  <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col">
                    <span className="text-[11px] font-bold uppercase text-slate-500 mb-2">Uploaded Bill Preview</span>
                    <div className="flex-1 bg-slate-100 rounded-lg overflow-hidden flex items-center justify-center max-h-72">
                      <img
                        src={previewDataUrl}
                        alt="Scanned bill preview"
                        className="max-h-72 w-auto object-contain"
                      />
                    </div>
                  </div>
                )}

                <div className={`bg-white border border-slate-200 rounded-xl p-4 space-y-4 ${previewDataUrl ? 'lg:col-span-2' : ''}`}>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                        Bill / Invoice No.
                      </label>
                      <input
                        type="text"
                        value={invoiceNumber}
                        onChange={(e) => setInvoiceNumber(e.target.value)}
                        placeholder="e.g. INV-1042"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold focus:border-[#0f2942] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                        Bill Date
                      </label>
                      <input
                        type="date"
                        value={invoiceDate}
                        onChange={(e) => setInvoiceDate(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold focus:border-[#0f2942] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                        Tax Regime
                      </label>
                      <select
                        value={taxType}
                        onChange={(e) => setTaxType(e.target.value as any)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-[#0f2942] bg-white focus:border-[#0f2942] outline-none"
                      >
                        <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
                        <option value="INTER_STATE">Inter-State (IGST)</option>
                        <option value="NO_TAX">No Tax / Composition</option>
                      </select>
                    </div>
                  </div>

                  {/* Supplier & Expense/Purchase Ledger Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-bold text-[#0f2942] uppercase flex items-center gap-1">
                        <Building2 size={12} /> Supplier / Vendor Ledger
                      </label>
                      <select
                        value={matchedSupplierId}
                        onChange={(e) => setMatchedSupplierId(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-[#0f2942] bg-white"
                      >
                        <option value="">
                          + Auto-create Supplier: {newSupplierName || 'Vendor'}
                        </option>
                        {ledgers
                          .filter(l => l.id)
                          .map(l => (
                            <option key={l.id} value={l.id}>
                              {l.name} ({l.group})
                            </option>
                          ))}
                      </select>
                      {!matchedSupplierId && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            value={newSupplierName}
                            onChange={(e) => setNewSupplierName(e.target.value)}
                            placeholder="New Supplier Name"
                            className="px-2.5 py-1 border border-amber-300 bg-amber-50/70 rounded text-[11px] font-medium"
                          />
                          <input
                            type="text"
                            value={newSupplierGstin}
                            onChange={(e) => setNewSupplierGstin(e.target.value.toUpperCase())}
                            placeholder="GSTIN (optional)"
                            className="px-2.5 py-1 border border-amber-300 bg-amber-50/70 rounded text-[11px] font-mono"
                          />
                        </div>
                      )}
                    </div>

                    {billCategory === 'PURCHASE_INVENTORY' ? (
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#0f2942] uppercase">
                          Purchase Account Ledger
                        </label>
                        <select
                          value={purchaseLedgerId}
                          onChange={(e) => setPurchaseLedgerId(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-[#0f2942] bg-white"
                        >
                          <option value="">+ Auto-create: Purchase A/c</option>
                          {purchaseAccountLedgers.map(l => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                        {enableGodowns && godowns.length > 0 && (
                          <select
                            value={selectedGodownId}
                            onChange={(e) => setSelectedGodownId(e.target.value)}
                            className="w-full px-3 py-1 border border-slate-300 rounded text-[11px] font-semibold bg-slate-50"
                          >
                            <option value="">Default Godown / Main Location</option>
                            {godowns.map(g => (
                              <option key={g.id} value={g.id}>
                                Godown: {g.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#0f2942] uppercase">
                          Expense Account Head
                        </label>
                        <select
                          value={matchedExpenseLedgerId}
                          onChange={(e) => setMatchedExpenseLedgerId(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-[#0f2942] bg-white"
                        >
                          <option value="">
                            + Auto-create Expense: {newExpenseName}
                          </option>
                          {ledgers
                            .filter(l => EXPENSE_GROUPS.includes(l.group as any))
                            .map(l => (
                              <option key={l.id} value={l.id}>
                                {l.name} ({l.group})
                              </option>
                            ))}
                        </select>
                        {!matchedExpenseLedgerId && (
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={newExpenseName}
                              onChange={(e) => setNewExpenseName(e.target.value)}
                              placeholder="Expense Head Name"
                              className="flex-1 px-2.5 py-1 border border-amber-300 bg-amber-50/70 rounded text-[11px] font-medium"
                            />
                            <select
                              value={newExpenseGroup}
                              onChange={(e) => setNewExpenseGroup(e.target.value as any)}
                              className="w-36 px-2 py-1 border border-amber-300 bg-amber-50/70 rounded text-[11px]"
                            >
                              {EXPENSE_GROUPS.map(g => (
                                <option key={g} value={g}>{g}</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Payment Option + Narration */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 items-start">
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-2 text-xs font-bold text-[#0f2942] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isPaidNow}
                          onChange={(e) => setIsPaidNow(e.target.checked)}
                          className="w-4 h-4 accent-[#0f2942]"
                        />
                        <span>
                          {billCategory === 'PURCHASE_INVENTORY'
                            ? 'Also record Cash/Bank Payment immediately'
                            : 'Paid immediately via Cash / Bank (creates Payment voucher)'}
                        </span>
                      </label>
                      {isPaidNow && (
                        <select
                          value={paidFromLedgerId}
                          onChange={(e) => setPaidFromLedgerId(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-emerald-800 bg-emerald-50/50"
                        >
                          <option value="">-- Select Cash / Bank Account --</option>
                          {cashBankLedgers.map(l => (
                            <option key={l.id} value={l.id}>
                              {l.name} ({l.group})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                        Narration
                      </label>
                      <input
                        type="text"
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                        placeholder="Voucher narration"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Line Items Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <div className="bg-slate-100 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#0f2942] flex items-center gap-2">
                    <CheckCircle2 size={15} className="text-emerald-600" />
                    <span>Extracted Bill Items ({selectedItems.length} selected)</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setItems(prev => [
                        ...prev,
                        {
                          id: `bitem_${Date.now()}`,
                          selected: true,
                          matchedProductId: '',
                          name: 'New Item',
                          hsnCode: '',
                          quantity: 1,
                          unit: 'Pcs',
                          rate: 0,
                          discountPercent: 0,
                          taxableAmount: 0,
                          gstRate: defaultTaxRate
                        }
                      ])
                    }
                    className="text-xs font-bold text-[#0f2942] hover:text-blue-700 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={14} /> Add Line
                  </button>
                </div>

                <div className="overflow-x-auto max-h-64">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase sticky top-0">
                      <tr>
                        <th className="px-2.5 py-2 w-8 text-center">Use</th>
                        <th className="px-2.5 py-2 min-w-[210px]">
                          {billCategory === 'PURCHASE_INVENTORY' ? 'Stock Item (Match / Auto-Create)' : 'Particulars / Description'}
                        </th>
                        <th className="px-2 py-2 w-24">HSN</th>
                        <th className="px-2 py-2 w-20 text-right">Qty</th>
                        <th className="px-2 py-2 w-20">Unit</th>
                        <th className="px-2 py-2 w-24 text-right">Rate</th>
                        <th className="px-2 py-2 w-16 text-right">GST%</th>
                        <th className="px-2.5 py-2 w-28 text-right">Taxable ({currencySymbol})</th>
                        <th className="px-2 py-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {items.map(it => (
                        <tr key={it.id} className={it.selected ? 'bg-white' : 'bg-slate-50 opacity-60'}>
                          <td className="px-2.5 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={it.selected}
                              onChange={(e) => updateItemRow(it.id, { selected: e.target.checked })}
                              className="w-4 h-4 accent-[#0f2942] cursor-pointer"
                            />
                          </td>
                          <td className="px-2.5 py-2 space-y-1">
                            {billCategory === 'PURCHASE_INVENTORY' && (
                              <select
                                value={it.matchedProductId}
                                onChange={(e) => updateItemRow(it.id, { matchedProductId: e.target.value })}
                                className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-bold text-[#0f2942] bg-white"
                              >
                                <option value="">+ Auto-create Stock Item: {it.name}</option>
                                {products.map(p => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} ({p.unit})
                                  </option>
                                ))}
                              </select>
                            )}
                            {(!it.matchedProductId || billCategory === 'EXPENSE_RECEIPT') && (
                              <input
                                type="text"
                                value={it.name}
                                onChange={(e) => updateItemRow(it.id, { name: e.target.value })}
                                className="w-full px-2 py-1 border border-amber-300 bg-amber-50/50 rounded text-xs font-medium"
                                placeholder="Item name"
                              />
                            )}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={it.hsnCode}
                              onChange={(e) => updateItemRow(it.id, { hsnCode: e.target.value })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono"
                              placeholder="HSN"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={it.quantity}
                              onChange={(e) => updateItemRow(it.id, { quantity: Number(e.target.value) || 0 })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={it.unit}
                              onChange={(e) => updateItemRow(it.id, { unit: e.target.value })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={it.rate}
                              onChange={(e) => updateItemRow(it.id, { rate: Number(e.target.value) || 0 })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={it.gstRate}
                              onChange={(e) => updateItemRow(it.id, { gstRate: Number(e.target.value) || 0 })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono text-right"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={it.taxableAmount}
                              onChange={(e) => updateItemRow(it.id, { taxableAmount: Number(e.target.value) || 0 })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono font-bold text-right text-[#0f2942]"
                            />
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => setItems(prev => prev.filter(x => x.id !== it.id))}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Tax & Grand Total Strip */}
                <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-end gap-4 text-xs font-mono">
                  <div>
                    <span className="text-slate-500 mr-1.5">Taxable:</span>
                    <span className="font-bold text-[#0f2942]">{formatMoney(taxableSubtotal)}</span>
                  </div>
                  {taxType === 'INTRA_STATE' && (
                    <>
                      <label className="flex items-center gap-1.5">
                        <span className="text-slate-600 font-bold">CGST:</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={cgstAmount}
                          onChange={(e) => setCgstAmount(Math.max(0, Number(e.target.value) || 0))}
                          className="w-24 px-2 py-1 border border-slate-300 rounded bg-white text-right font-bold"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        <span className="text-slate-600 font-bold">SGST:</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={sgstAmount}
                          onChange={(e) => setSgstAmount(Math.max(0, Number(e.target.value) || 0))}
                          className="w-24 px-2 py-1 border border-slate-300 rounded bg-white text-right font-bold"
                        />
                      </label>
                    </>
                  )}
                  {taxType === 'INTER_STATE' && (
                    <label className="flex items-center gap-1.5">
                      <span className="text-slate-600 font-bold">IGST:</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={igstAmount}
                        onChange={(e) => setIgstAmount(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 px-2 py-1 border border-slate-300 rounded bg-white text-right font-bold"
                      />
                    </label>
                  )}
                  <label className="flex items-center gap-1.5">
                    <span className="text-slate-600 font-bold">Round Off:</span>
                    <input
                      type="number"
                      step="0.01"
                      value={roundOff}
                      onChange={(e) => setRoundOff(Number(e.target.value) || 0)}
                      className="w-20 px-2 py-1 border border-slate-300 rounded bg-white text-right font-bold"
                    />
                  </label>
                  <div className="bg-[#0f2942] text-amber-300 px-3.5 py-1.5 rounded-lg font-extrabold text-sm">
                    Total: {formatMoney(grandTotal)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-500">
            {hasScannedData
              ? `Ready to save ${billCategory === 'PURCHASE_INVENTORY' ? 'Purchase Invoice & Stock' : isPaidNow ? 'Expense Payment' : 'Expense Journal'}`
              : 'Upload a supplier invoice or expense bill above to get started.'}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveEntry}
              disabled={isSaving || isScanning || !hasScannedData}
              className="px-5 py-2 text-xs font-bold bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              <span>
                {isSaving
                  ? 'Saving Entry...'
                  : billCategory === 'PURCHASE_INVENTORY'
                    ? 'Post Purchase Bill'
                    : isPaidNow
                      ? 'Post Expense Payment'
                      : 'Post Expense Journal'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
