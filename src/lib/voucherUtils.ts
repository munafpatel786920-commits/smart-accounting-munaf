import { doc, updateDoc, increment, Firestore, DocumentReference } from 'firebase/firestore';
import { Voucher, Ledger, Product, Budget, BudgetAllocation, Scenario, GroupMaster } from '../types';
import { getGroupCategory } from '../constants';

export const isNonPostingVoucher = (v: Partial<Voucher>): boolean => {
  return (
    v.status === 'Optional' ||
    v.status === 'Cancelled' ||
    v.status === 'Memorandum' ||
    v.type === 'Memorandum' ||
    v.type === 'Reversing Journal'
  );
};

const safeUpdateDoc = async (docRef: DocumentReference, data: any) => {
  try {
    await updateDoc(docRef, data);
  } catch (err: any) {
    if (err.code === 'not-found' || (err.message && err.message.includes('No document to update'))) {
      console.warn(`safeUpdateDoc: Document ${docRef.path} not found. Skipping.`);
    } else {
      throw err;
    }
  }
};

const NON_FINANCIAL_VOUCHER_TYPES = new Set([
  'Sales Order',
  'Purchase Order',
  'Delivery Note',
  'Receipt Note',
  'Stock Journal',
  'Physical Stock',
  'Rejection In',
  'Rejection Out'
]);

export const calculateLedgerBalances = (ledgers: Ledger[], vouchers: Voucher[]) => {
  const balances: Record<string, number> = {};
  
  // Initialize with opening balances according to standard Dr (+) / Cr (-) accounting convention
  ledgers.forEach(l => {
    const groupCat = getGroupCategory(l.group);
    let opening = Number(l.openingBalance) || 0;
    if (l.balanceType === 'Cr' || (l.balanceType !== 'Dr' && (groupCat === 'Liabilities' || groupCat === 'Income'))) {
      opening = -Math.abs(opening);
    } else {
      opening = Math.abs(opening);
    }
    balances[l.id!] = opening;
  });

  const defaultSalesLedger = ledgers.find(l => l.group === 'Sales Accounts' || (l.name || '').trim().toLowerCase() === 'sales a/c');
  const defaultPurchaseLedger = ledgers.find(l => l.group === 'Purchase Accounts' || (l.name || '').trim().toLowerCase() === 'purchase a/c');

  // Apply vouchers
  vouchers.forEach(v => {
    if (isNonPostingVoucher(v)) return;
    if (NON_FINANCIAL_VOUCHER_TYPES.has((v.type || '').trim())) return;

    const total = Number(v.totalAmount) || Number(v.amount) || 0;

    if (v.type === 'Manufacturing Journal') {
      if (v.additionalCharges && Array.isArray(v.additionalCharges)) {
        v.additionalCharges.forEach(charge => {
          if (charge.ledgerId && balances[charge.ledgerId] !== undefined) {
            balances[charge.ledgerId] -= (Number(charge.amount) || 0);
          }
        });
      }
      return;
    }
    
    if (v.mode === 'Double Entry') {
      if (v.items) {
        v.items.forEach(item => {
          if (item.ledgerId && balances[item.ledgerId] !== undefined) {
            let balanceChange = Number(item.amount) || 0;
            if (item.type === 'Cr') {
              balanceChange = -balanceChange;
            }
            balances[item.ledgerId] += balanceChange;
          }
        });
      }
    } else if (v.mode === 'Normal') {
      const isSalesSideNormal = v.type === 'Sales' || v.type === 'Debit Note' || v.type === 'Purchase Return';
      const isPurchaseSideNormal = v.type === 'Purchase' || v.type === 'Credit Note' || v.type === 'Sales Return';
      const isInvoiceLikeNormal = isSalesSideNormal || isPurchaseSideNormal;

      if (v.ledgerId && balances[v.ledgerId] !== undefined) {
        let balanceChange = 0;
        if (v.type === 'Payment' || v.type === 'Journal' || isPurchaseSideNormal) {
          balanceChange = -total;
        } else if (v.type === 'Receipt' || v.type === 'Contra' || isSalesSideNormal) {
          balanceChange = total;
        }
        balances[v.ledgerId] += balanceChange;
      }

      if (v.items) {
        v.items.forEach(item => {
          if (item.ledgerId && balances[item.ledgerId] !== undefined) {
            const rawItemAmt = Number(item.amount) || 0;
            const itemGstRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(v.gstRate) || 0);
            const itemAmt =
              isInvoiceLikeNormal && v.taxInclusive && v.withTax !== false && itemGstRate > 0
                ? Number((rawItemAmt / (1 + itemGstRate / 100)).toFixed(2))
                : rawItemAmt;
            let itemBalanceChange = 0;
            if (v.type === 'Payment' || isPurchaseSideNormal) {
              itemBalanceChange = itemAmt;
            } else if (v.type === 'Receipt' || v.type === 'Contra' || isSalesSideNormal) {
              itemBalanceChange = -itemAmt;
            } else if (v.type === 'Journal' || v.type === 'Memorandum' || v.type === 'Reversing Journal') {
              itemBalanceChange = itemAmt;
            }
            balances[item.ledgerId] += itemBalanceChange;
          }
        });
      }

      if (isInvoiceLikeNormal) {
        const cgst = Number(v.cgst) || 0;
        const sgst = Number(v.sgst) || 0;
        const utgst = Number(v.utgst) || 0;
        const igst = Number(v.igst) || 0;
        if (cgst > 0) {
          const cgstLedger = ledgers.find(l =>
            (l.companyId === v.companyId || !v.companyId) &&
            (l.id === `default_cgst_${v.companyId}` || (l.name || '').toLowerCase() === 'cgst' || (l.name || '').toLowerCase().includes('cgst'))
          );
          if (cgstLedger && balances[cgstLedger.id!] !== undefined) {
            balances[cgstLedger.id!] += (isSalesSideNormal ? -cgst : cgst);
          }
        }
        if (sgst > 0) {
          const sgstLedger = ledgers.find(l =>
            (l.companyId === v.companyId || !v.companyId) &&
            (l.id === `default_sgst_${v.companyId}` || (l.name || '').toLowerCase() === 'sgst' || (l.name || '').toLowerCase().includes('sgst'))
          );
          if (sgstLedger && balances[sgstLedger.id!] !== undefined) {
            balances[sgstLedger.id!] += (isSalesSideNormal ? -sgst : sgst);
          }
        }
        if (utgst > 0) {
          const utgstLedger = ledgers.find(l =>
            (l.companyId === v.companyId || !v.companyId) &&
            (l.id === `default_utgst_${v.companyId}` || (l.name || '').toLowerCase() === 'utgst' || (l.name || '').toLowerCase().includes('utgst'))
          );
          if (utgstLedger && balances[utgstLedger.id!] !== undefined) {
            balances[utgstLedger.id!] += (isSalesSideNormal ? -utgst : utgst);
          }
        }
        if (igst > 0) {
          const igstLedger = ledgers.find(l =>
            (l.companyId === v.companyId || !v.companyId) &&
            (l.id === `default_igst_${v.companyId}` || (l.name || '').toLowerCase() === 'igst' || (l.name || '').toLowerCase().includes('igst'))
          );
          if (igstLedger && balances[igstLedger.id!] !== undefined) {
            balances[igstLedger.id!] += (isSalesSideNormal ? -igst : igst);
          }
        }
      }

      // Fallback for old single-ledger Normal mode
      if (!v.items || v.items.length === 0) {
        if (v.debitLedgerId && balances[v.debitLedgerId] !== undefined) {
          balances[v.debitLedgerId] += total;
        }
        if (v.creditLedgerId && balances[v.creditLedgerId] !== undefined) {
          balances[v.creditLedgerId] -= total;
        }
      }
    } else {
      // Invoice Mode
      if (v.ledgerId && balances[v.ledgerId] !== undefined) {
        let balanceChange = 0;
        if (v.type === 'Sales' || v.type === 'Debit Note' || v.type === 'Purchase Return' || v.type === 'Receipt') {
          balanceChange = total;
        } else if (v.type === 'Purchase' || v.type === 'Credit Note' || v.type === 'Sales Return' || v.type === 'Payment') {
          balanceChange = -total;
        }
        balances[v.ledgerId] += balanceChange;
      }

      const isSalesSide = v.type === 'Sales' || v.type === 'Debit Note' || v.type === 'Purchase Return';
      const isPurchaseSide = v.type === 'Purchase' || v.type === 'Credit Note' || v.type === 'Sales Return';

      if (isSalesSide || isPurchaseSide) {
        const hasTaxableAmount =
          v.amount !== undefined &&
          v.amount !== null &&
          String(v.amount).trim() !== '' &&
          !isNaN(Number(v.amount));
        const amountToUpdate = hasTaxableAmount ? Number(v.amount) : total;

        const targetSpLedgerId = v.salesPurchaseLedgerId
          ? v.salesPurchaseLedgerId
          : (isSalesSide ? defaultSalesLedger?.id : defaultPurchaseLedger?.id);

        const hasItemLedgers =
          Array.isArray(v.items) &&
          v.items.some(it => it.ledgerId && balances[it.ledgerId] !== undefined);

        if (hasItemLedgers && v.items) {
          let allocated = 0;
          v.items.forEach(item => {
            const rawItemAmt = Number(item.amount) || 0;
            const itemGstRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(v.gstRate) || 0);
            const itemAmt =
              v.taxInclusive && v.withTax !== false && itemGstRate > 0
                ? Number((rawItemAmt / (1 + itemGstRate / 100)).toFixed(2))
                : rawItemAmt;
            const lid =
              item.ledgerId && balances[item.ledgerId] !== undefined
                ? item.ledgerId
                : targetSpLedgerId;
            if (lid && balances[lid] !== undefined) {
              balances[lid] += isSalesSide ? -itemAmt : itemAmt;
              allocated += itemAmt;
            }
          });
          const diff = Number((amountToUpdate - allocated).toFixed(2));
          if (Math.abs(diff) > 0.001 && targetSpLedgerId && balances[targetSpLedgerId] !== undefined) {
            balances[targetSpLedgerId] += isSalesSide ? -diff : diff;
          }
        } else if (targetSpLedgerId && balances[targetSpLedgerId] !== undefined) {
          balances[targetSpLedgerId] += (isSalesSide ? -amountToUpdate : amountToUpdate);
        }

        // Handle GST in Invoice Mode (CGST, SGST, UTGST, IGST)
        const cgst = Number(v.cgst) || 0;
        const sgst = Number(v.sgst) || 0;
        const utgst = Number(v.utgst) || 0;
        const igst = Number(v.igst) || 0;

        if (cgst > 0) {
          const cgstLedger = ledgers.find(l => 
            (l.companyId === v.companyId || !v.companyId) && 
            (l.id === `default_cgst_${v.companyId}` || (l.name || '').toLowerCase() === 'cgst' || (l.name || '').toLowerCase().includes('cgst'))
          );
          if (cgstLedger && balances[cgstLedger.id!] !== undefined) {
            balances[cgstLedger.id!] += (isSalesSide ? -cgst : cgst);
          }
        }

        if (sgst > 0) {
          const sgstLedger = ledgers.find(l => 
            (l.companyId === v.companyId || !v.companyId) && 
            (l.id === `default_sgst_${v.companyId}` || (l.name || '').toLowerCase() === 'sgst' || (l.name || '').toLowerCase().includes('sgst'))
          );
          if (sgstLedger && balances[sgstLedger.id!] !== undefined) {
            balances[sgstLedger.id!] += (isSalesSide ? -sgst : sgst);
          }
        }

        if (utgst > 0) {
          const utgstLedger = ledgers.find(l => 
            (l.companyId === v.companyId || !v.companyId) && 
            (l.id === `default_utgst_${v.companyId}` || (l.name || '').toLowerCase() === 'utgst' || (l.name || '').toLowerCase().includes('utgst'))
          );
          if (utgstLedger && balances[utgstLedger.id!] !== undefined) {
            balances[utgstLedger.id!] += (isSalesSide ? -utgst : utgst);
          }
        }

        if (igst > 0) {
          const igstLedger = ledgers.find(l => 
            (l.companyId === v.companyId || !v.companyId) && 
            (l.id === `default_igst_${v.companyId}` || (l.name || '').toLowerCase() === 'igst' || (l.name || '').toLowerCase().includes('igst'))
          );
          if (igstLedger && balances[igstLedger.id!] !== undefined) {
            balances[igstLedger.id!] += (isSalesSide ? -igst : igst);
          }
        }
      } else if ((v.type === 'Payment' || v.type === 'Receipt') && v.salesPurchaseLedgerId && balances[v.salesPurchaseLedgerId] !== undefined) {
        balances[v.salesPurchaseLedgerId] += (v.type === 'Payment' ? total : -total);
      }

      // Handle Additional Charges in Invoice Mode
      if (v.additionalCharges && Array.isArray(v.additionalCharges)) {
        v.additionalCharges.forEach(charge => {
          if (charge.ledgerId && balances[charge.ledgerId] !== undefined) {
            const chargeAmt = Number(charge.amount) || 0;
            balances[charge.ledgerId] += (isSalesSide ? -chargeAmt : chargeAmt);
          }
        });
      }
    }
  });

  return balances;
};

export interface FinancialSummary {
  openingStockValue: number;
  closingStockValue: number;
  purchaseTotal: number;
  directExpTotal: number;
  salesTotal: number;
  directIncTotal: number;
  grossProfit: number;
  indirectExpTotal: number;
  indirectIncTotal: number;
  currentNetProfit: number;
  plOpeningBalance: number;
  netProfit: number;
  totalIncome: number;
  totalExpenses: number;
  ledgerBalances: Record<string, number>;
  productStocks: Record<string, number>;
  purchaseLedgers: Ledger[];
  directExpLedgers: Ledger[];
  salesLedgers: Ledger[];
  directIncLedgers: Ledger[];
  indirectExpLedgers: Ledger[];
  indirectIncLedgers: Ledger[];
}

export const isPurchaseLedgerGroup = (l: Ledger): boolean => {
  const g = (l.group || '').trim().toLowerCase();
  const n = (l.name || '').trim().toLowerCase();
  if (g === 'purchase accounts' || g === 'purchase account' || g === 'purchases' || g === 'purchase') return true;
  return getGroupCategory(l.group) === 'Expenses' && n.includes('purchase');
};

export const isSalesLedgerGroup = (l: Ledger): boolean => {
  const g = (l.group || '').trim().toLowerCase();
  const n = (l.name || '').trim().toLowerCase();
  if (g === 'sales accounts' || g === 'sales account' || g === 'sales') return true;
  return getGroupCategory(l.group) === 'Income' && n.includes('sales');
};

export const buildRateLedgerName = (isSalesSide: boolean, gstRate: number): string => {
  const num = Number(gstRate) || 0;
  const cleanRate = Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
  return isSalesSide ? `Sales ${cleanRate}%` : `Purchase ${cleanRate}%`;
};

export const findRateMatchedLedger = (
  ledgers: Ledger[],
  isSalesSide: boolean,
  gstRate: number,
  companyId?: string
): Ledger | undefined => {
  const targetGroupFn = isSalesSide ? isSalesLedgerGroup : isPurchaseLedgerGroup;
  const cleanRate = Number(gstRate) || 0;
  const rateStr = Number.isInteger(cleanRate) ? String(cleanRate) : String(Number(cleanRate.toFixed(2)));
  const escapedRate = rateStr.replace('.', '\\.');
  const rateRegex = new RegExp(`(^|[^0-9.])${escapedRate}\\s*%?($|[^0-9.])`, 'i');

  const candidates = ledgers.filter(
    l => (!companyId || !l.companyId || l.companyId === companyId) && targetGroupFn(l)
  );

  const exactName = buildRateLedgerName(isSalesSide, cleanRate).toLowerCase();
  const exactStd = candidates.find(l => (l.name || '').trim().toLowerCase() === exactName);
  if (exactStd) return exactStd;

  const rateMatched = candidates.find(l => {
    const n = (l.name || '').trim();
    if (!rateRegex.test(n)) return false;
    return n.includes('%') || /\b(sales|sale|purchase|purchases|gst|igst|cgst|sgst|tax|exempt|nil)\b/i.test(n);
  });
  if (rateMatched) return rateMatched;

  if (cleanRate === 0) {
    const exemptMatch = candidates.find(l => /\b(exempt|nil|zero)\b/i.test(l.name || ''));
    if (exemptMatch) return exemptMatch;
  }

  return undefined;
};

export const isDirectExpLedgerGroup = (l: Ledger): boolean => {
  const g = (l.group || '').trim().toLowerCase();
  return !g.includes('indirect') && (g === 'direct expenses' || g === 'direct expense' || g.startsWith('direct exp')) && !isPurchaseLedgerGroup(l);
};

export const isDirectIncLedgerGroup = (l: Ledger): boolean => {
  const g = (l.group || '').trim().toLowerCase();
  return !g.includes('indirect') && (g === 'direct incomes' || g === 'direct income' || g.startsWith('direct inc')) && !isSalesLedgerGroup(l);
};

export const calculateFinancialSummary = (
  ledgers: Ledger[],
  vouchers: Voucher[],
  products: Product[],
  godowns: { id?: string; name?: string }[] = [],
  asOfDate?: string
): FinancialSummary => {
  const effectiveVouchers = asOfDate
    ? vouchers.filter(v => !v.date || v.date <= asOfDate)
    : vouchers;

  const ledgerBalances = calculateLedgerBalances(ledgers, effectiveVouchers);
  const productStocks = calculateProductStocks(products, effectiveVouchers, godowns);

  const isStockLedger = (l: Ledger) => {
    const g = (l.group || '').trim().toLowerCase();
    const n = (l.name || '').trim().toLowerCase();
    return g === 'stock-in-hand' || g.includes('stock') || n === 'stock-in-hand' || n === 'closing stock';
  };

  const stockLedgers = ledgers.filter(l => getGroupCategory(l.group) === 'Assets' && isStockLedger(l));
  const stockLedgersOpening = stockLedgers.reduce((s, l) => s + (Number(l.openingBalance) || 0), 0);
  const stockLedgersBal = stockLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);

  const productsStockValue = products.reduce((sum, p) => {
    const qty = (p.id && productStocks[p.id] !== undefined) ? productStocks[p.id] : (p.stockQuantity || 0);
    return sum + (qty * (p.purchasePrice || 0));
  }, 0);
  const productsOpeningStock = products.reduce((sum, p) => sum + ((p.openingStock || 0) * (p.purchasePrice || 0)), 0);

  const openingStockValue = stockLedgersOpening > 0 ? stockLedgersOpening : productsOpeningStock;
  const closingStockValue = productsStockValue > 0 ? productsStockValue : (stockLedgersBal > 0 ? stockLedgersBal : 0);

  const purchaseLedgers = ledgers.filter(isPurchaseLedgerGroup);
  const directExpLedgers = ledgers.filter(isDirectExpLedgerGroup);
  const salesLedgers = ledgers.filter(isSalesLedgerGroup);
  const directIncLedgers = ledgers.filter(isDirectIncLedgerGroup);
  const indirectExpLedgers = ledgers.filter(
    l => getGroupCategory(l.group) === 'Expenses' && !isPurchaseLedgerGroup(l) && !isDirectExpLedgerGroup(l)
  );
  const indirectIncLedgers = ledgers.filter(
    l => getGroupCategory(l.group) === 'Income' && !isSalesLedgerGroup(l) && !isDirectIncLedgerGroup(l)
  );

  const purchaseTotal = purchaseLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);
  const directExpTotal = directExpLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);
  const salesTotal = -salesLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);
  const directIncTotal = -directIncLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);

  const grossProfit = (salesTotal + directIncTotal + closingStockValue) - (openingStockValue + purchaseTotal + directExpTotal);

  const indirectExpTotal = indirectExpLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);
  const indirectIncTotal = -indirectIncLedgers.reduce((sum, l) => sum + (ledgerBalances[l.id!] || 0), 0);

  const isPL = (name: string) => {
    const n = (name || '').toLowerCase();
    return n === 'profit & loss a/c' || n === 'profit & loss' || n === 'p & l a/c' || n === 'p&l a/c' || n.includes('profit & loss') || n.includes('p & l') || n.includes('p&l');
  };
  const plLedger = ledgers.find(l => isPL(l.name));
  const plOpenSigned = plLedger?.openingBalance
    ? ((plLedger.balanceType === 'Dr' || plLedger.openingBalance < 0) ? -Math.abs(plLedger.openingBalance) : Math.abs(plLedger.openingBalance))
    : 0;

  const currentNetProfit = (grossProfit + indirectIncTotal) - indirectExpTotal;
  const netProfit = currentNetProfit + plOpenSigned;

  const totalIncome = salesTotal + directIncTotal + indirectIncTotal;
  const totalExpenses = purchaseTotal + directExpTotal + indirectExpTotal;

  return {
    openingStockValue,
    closingStockValue,
    purchaseTotal,
    directExpTotal,
    salesTotal,
    directIncTotal,
    grossProfit,
    indirectExpTotal,
    indirectIncTotal,
    currentNetProfit,
    plOpeningBalance: plOpenSigned,
    netProfit,
    totalIncome,
    totalExpenses,
    ledgerBalances,
    productStocks,
    purchaseLedgers,
    directExpLedgers,
    salesLedgers,
    directIncLedgers,
    indirectExpLedgers,
    indirectIncLedgers
  };
};

export const getMainLocationIds = (godowns: { id?: string; name?: string }[] = []): Set<string> => {
  const ids = new Set<string>(['', 'Main Location', 'Primary']);
  godowns.forEach(g => {
    const n = (g.name || '').trim().toLowerCase();
    if (n === 'main location' || n === 'primary') {
      if (g.id) ids.add(g.id);
      if (g.name) ids.add(g.name);
    }
  });
  return ids;
};

export const normalizeGodownKey = (id: string | undefined, godowns: { id?: string; name?: string }[] = []): string => {
  const raw = (id || '').trim();
  if (!raw || raw === 'Main Location' || raw === 'Primary') return 'Main Location';
  const mainIds = getMainLocationIds(godowns);
  if (mainIds.has(raw)) return 'Main Location';
  const byName = godowns.find(g => (g.name || '').trim().toLowerCase() === raw.toLowerCase());
  if (byName?.id) return mainIds.has(byName.id) ? 'Main Location' : byName.id;
  return raw;
};

export const calculateGodownStock = (
  productId: string,
  godownId: string,
  vouchers: Voucher[],
  openingStock: number = 0,
  godowns: { id?: string; name?: string }[] = []
) => {
  if (!productId || !godownId) return 0;

  const targetKey = normalizeGodownKey(godownId, godowns);
  let stock = targetKey === 'Main Location' ? (Number(openingStock) || 0) : 0;

  const sortedVouchers = [...vouchers].sort(
    (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || '')
  );

  sortedVouchers.forEach(v => {
    if (isNonPostingVoucher(v)) return;
    
    const type = (v.type || '').trim();
    if (type === 'Manufacturing Journal') {
      if (v.manufacturedProductId === productId) {
        const manufacturedQty = Number(v.manufacturedQuantity) || 0;
        const destKey = normalizeGodownKey(v.manufacturedGodownId, godowns);
        if (destKey === targetKey) stock += manufacturedQty;
      }
      if (v.items) {
        v.items.forEach(item => {
          if (item.productId === productId) {
            const srcKey = normalizeGodownKey(item.godownId, godowns);
            const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
            if (srcKey === targetKey) stock -= qty;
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
        ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Physical Stock'].includes(type));

    if (isItemVoucher && v.items) {
      v.items.forEach(item => {
        const canSkip = ['Sales', 'Purchase'].includes(type);
        if (item.productId === productId && !(v.skipStockUpdate === true && canSkip)) {
          const srcKey = normalizeGodownKey(item.godownId, godowns);
          const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
          
          if (type === 'Stock Journal') {
             const dstKey = normalizeGodownKey(item.destinationGodownId, godowns);
             if (srcKey === targetKey) stock -= qty;
             if (dstKey === targetKey) stock += qty;
          } else if (type === 'Physical Stock') {
             if (srcKey === targetKey) stock = qty;
          } else {
             if (srcKey === targetKey) {
               if (type === 'Sales' || type === 'Debit Note' || type === 'Purchase Return' || type === 'Delivery Note' || type === 'Rejection Out') {
                 stock -= qty;
               } else if (type === 'Purchase' || type === 'Credit Note' || type === 'Sales Return' || type === 'Receipt Note' || type === 'Rejection In') {
                 stock += qty;
               }
             }
          }
        }
      });
    }
  });

  return stock;
};

export const calculateProductStocks = (
  products: Product[],
  vouchers: Voucher[],
  godowns: { id?: string; name?: string }[] = []
) => {
  const godownStocks: Record<string, Record<string, number>> = {};

  // Initialize with opening stocks in Main Location
  products.forEach(p => {
    godownStocks[p.id!] = {
      'Main Location': Number(p.openingStock) || 0
    };
  });

  const sortedVouchers = [...vouchers].sort(
    (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || '')
  );

  // Apply vouchers chronologically per godown
  sortedVouchers.forEach(v => {
    if (isNonPostingVoucher(v)) return;
    
    const type = (v.type || '').trim();
    if (type === 'Manufacturing Journal') {
      if (v.manufacturedProductId && godownStocks[v.manufacturedProductId]) {
        const manufacturedQty = Number(v.manufacturedQuantity) || 0;
        const destKey = normalizeGodownKey(v.manufacturedGodownId, godowns);
        godownStocks[v.manufacturedProductId][destKey] = (godownStocks[v.manufacturedProductId][destKey] || 0) + manufacturedQty;
      }
      if (v.items) {
        v.items.forEach(item => {
          if (item.productId && godownStocks[item.productId]) {
            const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
            const srcKey = normalizeGodownKey(item.godownId, godowns);
            godownStocks[item.productId][srcKey] = (godownStocks[item.productId][srcKey] || 0) - qty;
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
        ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Physical Stock'].includes(type));

    if (isItemVoucher && v.items) {
      v.items.forEach(item => {
        const canSkip = ['Sales', 'Purchase'].includes(type);
        if (item.productId && godownStocks[item.productId] && !(v.skipStockUpdate === true && canSkip)) {
          const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
          const srcKey = normalizeGodownKey(item.godownId, godowns);

          if (type === 'Stock Journal') {
            const dstKey = normalizeGodownKey(item.destinationGodownId, godowns);
            godownStocks[item.productId][srcKey] = (godownStocks[item.productId][srcKey] || 0) - qty;
            godownStocks[item.productId][dstKey] = (godownStocks[item.productId][dstKey] || 0) + qty;
          } else if (type === 'Physical Stock') {
            godownStocks[item.productId][srcKey] = qty;
          } else if (type === 'Sales' || type === 'Debit Note' || type === 'Purchase Return' || type === 'Delivery Note' || type === 'Rejection Out') {
            godownStocks[item.productId][srcKey] = (godownStocks[item.productId][srcKey] || 0) - qty;
          } else if (type === 'Purchase' || type === 'Credit Note' || type === 'Sales Return' || type === 'Receipt Note' || type === 'Rejection In') {
            godownStocks[item.productId][srcKey] = (godownStocks[item.productId][srcKey] || 0) + qty;
          }
        }
      });
    }
  });

  const stocks: Record<string, number> = {};
  products.forEach(p => {
    const map = godownStocks[p.id!] || {};
    stocks[p.id!] = Object.values(map).reduce((sum, val) => sum + val, 0);
  });

  return stocks;
};

export const syncLocalProductStocks = async (
  products: Product[],
  vouchers: Voucher[],
  godowns: { id?: string; name?: string }[] = [],
  updateProductFn: (productId: string, stockQuantity: number) => Promise<void>
) => {
  const nextStocks = calculateProductStocks(products, vouchers, godowns);
  const updates: Promise<void>[] = [];
  for (const p of products) {
    if (!p.id) continue;
    const computed = nextStocks[p.id];
    if (computed !== undefined && Number(p.stockQuantity) !== computed) {
      updates.push(updateProductFn(p.id, computed).catch(() => {}));
    }
  }
  await Promise.all(updates);
};

export const getActiveProductIdsFromVouchers = (vouchers: Voucher[]): Set<string> => {
  const activeIds = new Set<string>();
  vouchers.forEach(v => {
    if (isNonPostingVoucher(v)) return;
    if (v.manufacturedProductId) {
      activeIds.add(v.manufacturedProductId);
    }
    if (Array.isArray(v.items)) {
      v.items.forEach(item => {
        if (item.productId) {
          activeIds.add(item.productId);
        }
      });
    }
  });
  return activeIds;
};

export const isStockItemVisibleInInventory = (
  product: Product,
  activeVoucherProductIds: Set<string>
): boolean => {
  if ((Number(product.openingStock) || 0) !== 0) return true;
  if (product.id && activeVoucherProductIds.has(product.id)) return true;
  return false;
};

export const getAffectedProductIdsFromVoucher = (voucher: Partial<Voucher>): Set<string> => {
  const ids = new Set<string>();
  if (voucher.manufacturedProductId) {
    ids.add(voucher.manufacturedProductId);
  }
  if (Array.isArray(voucher.items)) {
    voucher.items.forEach(item => {
      if (item.productId) {
        ids.add(item.productId);
      }
    });
  }
  return ids;
};

export const cleanupOrphanedStockItemsAndGroups = async ({
  affectedProductIds,
  products,
  remainingVouchers,
  stockGroups,
  deleteProductFn,
  deleteStockGroupFn
}: {
  affectedProductIds: Set<string>;
  products: Product[];
  remainingVouchers: Voucher[];
  stockGroups: { id?: string; name?: string }[];
  deleteProductFn: (productId: string) => Promise<void>;
  deleteStockGroupFn: (stockGroupId: string) => Promise<void>;
}): Promise<{ deletedProductIds: string[]; deletedGroupIds: string[] }> => {
  if (affectedProductIds.size === 0) {
    return { deletedProductIds: [], deletedGroupIds: [] };
  }

  const activeIdsInRemaining = getActiveProductIdsFromVouchers(remainingVouchers);

  const productsToDelete = products.filter(p => {
    if (!p.id || !affectedProductIds.has(p.id)) return false;
    if ((Number(p.openingStock) || 0) !== 0) return false;
    return !activeIdsInRemaining.has(p.id);
  });

  if (productsToDelete.length === 0) {
    return { deletedProductIds: [], deletedGroupIds: [] };
  }

  const deletedProductIds: string[] = [];
  for (const prod of productsToDelete) {
    if (!prod.id) continue;
    await deleteProductFn(prod.id).catch(err => {
      console.warn(`Failed to auto-delete orphaned product ${prod.id}:`, err);
    });
    deletedProductIds.push(prod.id);
  }

  const deletedProductIdSet = new Set(deletedProductIds);
  const remainingProducts = products.filter(p => !p.id || !deletedProductIdSet.has(p.id));

  const resolveGroupKey = (rawGroup?: string): string => {
    const raw = (rawGroup || '').trim();
    if (!raw) return 'primary';
    const matched = stockGroups.find(
      sg => sg.id === raw || (sg.name || '').trim().toLowerCase() === raw.toLowerCase()
    );
    return (matched?.name || raw).trim().toLowerCase();
  };

  const candidateGroupKeys = new Set<string>();
  productsToDelete.forEach(dp => {
    const key = resolveGroupKey(dp.stockGroup);
    if (key && key !== 'primary') {
      candidateGroupKeys.add(key);
    }
  });

  const usedGroupKeys = new Set<string>();
  remainingProducts.forEach(rp => {
    usedGroupKeys.add(resolveGroupKey(rp.stockGroup));
  });

  const deletedGroupIds: string[] = [];
  for (const gKey of candidateGroupKeys) {
    if (usedGroupKeys.has(gKey)) continue;
    const matchingGroups = stockGroups.filter(
      sg => sg.id && (sg.name || '').trim().toLowerCase() === gKey
    );
    for (const sg of matchingGroups) {
      if (!sg.id) continue;
      await deleteStockGroupFn(sg.id).catch(err => {
        console.warn(`Failed to auto-delete orphaned stock group ${sg.id}:`, err);
      });
      deletedGroupIds.push(sg.id);
    }
  }

  return { deletedProductIds, deletedGroupIds };
};

export const updateBalances = async (db: Firestore, voucher: Partial<Voucher>, multiplier: number = 1) => {
  if (isNonPostingVoucher(voucher)) {
    console.log(`Balance update skipped for voucher ${voucher.id} with type/status ${voucher.type}/${voucher.status}`);
    return;
  }
  const total = Number(voucher.totalAmount) || 0;
  if (isNaN(total)) {
    console.warn('updateBalances: totalAmount is NaN, using 0');
  }
  
  console.log(`updateBalances: multiplier=${multiplier}, total=${total}, voucherId=${voucher.id}`);

  try {
    // Update Ledger Balance for Double Entry / Single Entry
    if (voucher.mode === 'Double Entry') {
      if (voucher.items) {
        for (const item of voucher.items) {
          if (item.ledgerId && item.ledgerId.trim() !== '') {
            const ledgerRef = doc(db, 'ledgers', item.ledgerId);
            let balanceChange = item.amount;
            if (item.type === 'Cr') {
              balanceChange = -item.amount;
            }
            await safeUpdateDoc(ledgerRef, { currentBalance: increment(balanceChange * multiplier) });
          }
        }
      }
    } else if (voucher.mode === 'Normal') {
      const isSalesSideNormal = voucher.type === 'Sales' || voucher.type === 'Debit Note' || voucher.type === 'Purchase Return';
      const isPurchaseSideNormal = voucher.type === 'Purchase' || voucher.type === 'Credit Note' || voucher.type === 'Sales Return';
      const isInvoiceLikeNormal = isSalesSideNormal || isPurchaseSideNormal;

      // Single Entry / Accounting Invoice Style: Account/Party at top, multiple particulars in items
      if (voucher.ledgerId && voucher.ledgerId.trim() !== '') {
        const ledgerRef = doc(db, 'ledgers', voucher.ledgerId);
        let balanceChange = 0;
        if (voucher.type === 'Payment' || isPurchaseSideNormal) {
          balanceChange = -total;
        } else if (voucher.type === 'Receipt' || voucher.type === 'Contra' || isSalesSideNormal) {
          balanceChange = total;
        }
        await safeUpdateDoc(ledgerRef, { currentBalance: increment(balanceChange * multiplier) });
      }

      // Update Particulars (items)
      if (voucher.items) {
        for (const item of voucher.items) {
          if (item.ledgerId && item.ledgerId.trim() !== '') {
            const itemLedgerRef = doc(db, 'ledgers', item.ledgerId);
            const rawAmt = Number(item.amount) || 0;
            const itemGstRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(voucher.gstRate) || 0);
            const itemAmt =
              isInvoiceLikeNormal && voucher.taxInclusive && voucher.withTax !== false && itemGstRate > 0
                ? Number((rawAmt / (1 + itemGstRate / 100)).toFixed(2))
                : rawAmt;
            let itemBalanceChange = 0;
            if (voucher.type === 'Payment' || isPurchaseSideNormal) {
              itemBalanceChange = itemAmt;
            } else if (voucher.type === 'Receipt' || voucher.type === 'Contra' || isSalesSideNormal) {
              itemBalanceChange = -itemAmt;
            } else if (voucher.type === 'Journal') {
              itemBalanceChange = itemAmt; // Default to debit
            }
            await safeUpdateDoc(itemLedgerRef, { currentBalance: increment(itemBalanceChange * multiplier) });
          }
        }
      }

      // Update GST Ledgers for Accounting Invoice (Normal mode)
      if (isInvoiceLikeNormal && voucher.companyId) {
        const cgst = Number(voucher.cgst) || 0;
        const sgst = Number(voucher.sgst) || 0;
        const utgst = Number(voucher.utgst) || 0;
        const igst = Number(voucher.igst) || 0;
        if (cgst > 0) {
          await safeUpdateDoc(doc(db, 'ledgers', `default_cgst_${voucher.companyId}`), { currentBalance: increment((isSalesSideNormal ? -cgst : cgst) * multiplier) });
        }
        if (sgst > 0) {
          await safeUpdateDoc(doc(db, 'ledgers', `default_sgst_${voucher.companyId}`), { currentBalance: increment((isSalesSideNormal ? -sgst : sgst) * multiplier) });
        }
        if (utgst > 0) {
          await safeUpdateDoc(doc(db, 'ledgers', `default_utgst_${voucher.companyId}`), { currentBalance: increment((isSalesSideNormal ? -utgst : utgst) * multiplier) });
        }
        if (igst > 0) {
          await safeUpdateDoc(doc(db, 'ledgers', `default_igst_${voucher.companyId}`), { currentBalance: increment((isSalesSideNormal ? -igst : igst) * multiplier) });
        }
      }

      // Fallback for old single-ledger Normal mode
      if (!voucher.items || voucher.items.length === 0) {
        if (voucher.debitLedgerId && voucher.debitLedgerId.trim() !== '') {
          const debitRef = doc(db, 'ledgers', voucher.debitLedgerId);
          await safeUpdateDoc(debitRef, { currentBalance: increment(total * multiplier) });
        }
        if (voucher.creditLedgerId && voucher.creditLedgerId.trim() !== '') {
          const creditRef = doc(db, 'ledgers', voucher.creditLedgerId);
          await safeUpdateDoc(creditRef, { currentBalance: increment(-total * multiplier) });
        }
      }
    } else {
      // Invoice Mode: Party is primary ledger
      if (voucher.ledgerId && voucher.ledgerId.trim() !== '') {
        const ledgerRef = doc(db, 'ledgers', voucher.ledgerId);
        let balanceChange = 0;
        if (voucher.type === 'Sales' || voucher.type === 'Debit Note' || voucher.type === 'Purchase Return' || voucher.type === 'Payment') {
          balanceChange = total;
        } else if (voucher.type === 'Purchase' || voucher.type === 'Credit Note' || voucher.type === 'Sales Return' || voucher.type === 'Receipt') {
          balanceChange = -total;
        }
        
        await safeUpdateDoc(ledgerRef, {
          currentBalance: increment(balanceChange * multiplier)
        });
      }

      // Update Sales/Purchase Ledger(s) — supporting per-item rate-wise Sales/Purchase ledgers
      const isSpType = ['Sales', 'Debit Note', 'Purchase Return', 'Purchase', 'Credit Note', 'Sales Return'].includes(voucher.type || '');
      const hasItemSpLedgers =
        isSpType &&
        Array.isArray(voucher.items) &&
        voucher.items.some(it => it.ledgerId && it.ledgerId.trim() !== '');

      if (hasItemSpLedgers && voucher.items) {
        const isCreditOnSp = voucher.type === 'Sales' || voucher.type === 'Debit Note' || voucher.type === 'Purchase Return';
        const spAllocations: Record<string, number> = {};
        let allocatedSum = 0;

        for (const item of voucher.items) {
          const rawItemAmt = Number(item.amount) || 0;
          const itemGstRate = item.gstRate !== undefined ? Number(item.gstRate) : (Number(voucher.gstRate) || 0);
          const itemAmt =
            voucher.taxInclusive && voucher.withTax !== false && itemGstRate > 0
              ? Number((rawItemAmt / (1 + itemGstRate / 100)).toFixed(2))
              : rawItemAmt;
          const lid =
            item.ledgerId && item.ledgerId.trim() !== ''
              ? item.ledgerId
              : (voucher.salesPurchaseLedgerId || '');
          if (lid && itemAmt !== 0) {
            spAllocations[lid] = (spAllocations[lid] || 0) + itemAmt;
            allocatedSum += itemAmt;
          }
        }

        const headerTaxable = Number(voucher.amount) || 0;
        const diff = Number((headerTaxable - allocatedSum).toFixed(2));
        if (Math.abs(diff) > 0.001 && voucher.salesPurchaseLedgerId && voucher.salesPurchaseLedgerId.trim() !== '') {
          spAllocations[voucher.salesPurchaseLedgerId] =
            (spAllocations[voucher.salesPurchaseLedgerId] || 0) + diff;
        }

        for (const [lid, amt] of Object.entries(spAllocations)) {
          if (Math.abs(amt) < 0.001) continue;
          const spLedgerRef = doc(db, 'ledgers', lid);
          const delta = (isCreditOnSp ? -amt : amt) * multiplier;
          await safeUpdateDoc(spLedgerRef, {
            currentBalance: increment(delta)
          });
        }
      } else if (voucher.salesPurchaseLedgerId && voucher.salesPurchaseLedgerId.trim() !== '') {
        const spLedgerRef = doc(db, 'ledgers', voucher.salesPurchaseLedgerId);
        const amountToUpdate = (voucher.type === 'Payment' || voucher.type === 'Receipt') 
          ? total 
          : (Number(voucher.amount) || 0);
          
        let balanceChange = 0;
        if (voucher.type === 'Sales' || voucher.type === 'Debit Note' || voucher.type === 'Purchase Return' || voucher.type === 'Payment') {
          balanceChange = amountToUpdate;
        } else if (voucher.type === 'Purchase' || voucher.type === 'Credit Note' || voucher.type === 'Sales Return' || voucher.type === 'Receipt') {
          balanceChange = -amountToUpdate;
        }
        
        await safeUpdateDoc(spLedgerRef, {
          currentBalance: increment(-balanceChange * multiplier)
        });
      }

      // Update Additional Charges Ledgers in Invoice mode
      if (voucher.additionalCharges && Array.isArray(voucher.additionalCharges)) {
        for (const charge of voucher.additionalCharges) {
          if (charge.ledgerId && charge.ledgerId.trim() !== '') {
            const chargeRef = doc(db, 'ledgers', charge.ledgerId);
            const amt = Number(charge.amount) || 0;
            const chargeChange = (voucher.type === 'Sales' || voucher.type === 'Debit Note' || voucher.type === 'Purchase Return') ? -amt : amt;
            await safeUpdateDoc(chargeRef, {
              currentBalance: increment(chargeChange * multiplier)
            });
          }
        }
      }

      // Update GST Ledgers if present for active company
      if (voucher.companyId) {
        const isSalesSide = voucher.type === 'Sales' || voucher.type === 'Debit Note' || voucher.type === 'Purchase Return';
        const isPurchaseSide = voucher.type === 'Purchase' || voucher.type === 'Credit Note' || voucher.type === 'Sales Return';
        if (isSalesSide || isPurchaseSide) {
          const cgst = Number(voucher.cgst) || 0;
          const sgst = Number(voucher.sgst) || 0;
          const utgst = Number(voucher.utgst) || 0;
          const igst = Number(voucher.igst) || 0;

          if (cgst > 0) {
            const cgstRef = doc(db, 'ledgers', `default_cgst_${voucher.companyId}`);
            const cgstChange = isSalesSide ? -cgst : cgst;
            await safeUpdateDoc(cgstRef, { currentBalance: increment(cgstChange * multiplier) });
          }
          if (sgst > 0) {
            const sgstRef = doc(db, 'ledgers', `default_sgst_${voucher.companyId}`);
            const sgstChange = isSalesSide ? -sgst : sgst;
            await safeUpdateDoc(sgstRef, { currentBalance: increment(sgstChange * multiplier) });
          }
          if (utgst > 0) {
            const utgstRef = doc(db, 'ledgers', `default_utgst_${voucher.companyId}`);
            const utgstChange = isSalesSide ? -utgst : utgst;
            await safeUpdateDoc(utgstRef, { currentBalance: increment(utgstChange * multiplier) });
          }
          if (igst > 0) {
            const igstRef = doc(db, 'ledgers', `default_igst_${voucher.companyId}`);
            const igstChange = isSalesSide ? -igst : igst;
            await safeUpdateDoc(igstRef, { currentBalance: increment(igstChange * multiplier) });
          }
        }
      }

      // Update Product Stocks if Invoice mode
      const type = (voucher.type || '').trim();
      const canSkip = ['Sales', 'Purchase'].includes(type);

      if (type === 'Manufacturing Journal') {
        // 1. Finished Product Produced
        if (voucher.manufacturedProductId && voucher.manufacturedProductId.trim() !== '') {
          const productRef = doc(db, 'products', voucher.manufacturedProductId);
          const manufacturedQty = Number(voucher.manufacturedQuantity) || 0;
          const updateData: any = {
            stockQuantity: increment(manufacturedQty * multiplier)
          };
          if (multiplier === 1 && manufacturedQty > 0 && voucher.totalAmount) {
            updateData.purchasePrice = Number(voucher.totalAmount) / manufacturedQty;
          }
          await safeUpdateDoc(productRef, updateData);
        }
        // 2. Components Consumed
        if (voucher.items) {
          for (const item of voucher.items) {
            if (item.productId && item.productId.trim() !== '') {
              const productRef = doc(db, 'products', item.productId);
              const qty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
              await safeUpdateDoc(productRef, {
                stockQuantity: increment(-qty * multiplier)
              });
            }
          }
        }
        // 3. Additional Charges Ledgers (Credit the expense linked to manufacturing)
        if (voucher.additionalCharges) {
          for (const charge of voucher.additionalCharges) {
            if (charge.ledgerId && charge.ledgerId.trim() !== '') {
              const expenseLedgerRef = doc(db, 'ledgers', charge.ledgerId);
              // We credit the expense ledger because its value is transferred to inventory
              await safeUpdateDoc(expenseLedgerRef, {
                currentBalance: increment(-(Number(charge.amount) || 0) * multiplier)
              });
            }
          }
        }
      } else if (type === 'Physical Stock' && voucher.items) {
        for (const item of voucher.items) {
          if (item.productId && item.productId.trim() !== '') {
            const productRef = doc(db, 'products', item.productId);
            const countedQty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
            const bookQty = Number(item.systemQuantity) || 0;
            const variance = countedQty - bookQty;
            if (variance !== 0) {
              await safeUpdateDoc(productRef, {
                stockQuantity: increment(variance * multiplier)
              });
            }
          }
        }
      } else if (
        (voucher.mode === 'Invoice' ||
          (voucher.mode !== 'Double Entry' &&
            voucher.mode !== 'Normal' &&
            ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Return', 'Purchase Return', 'Delivery Note', 'Receipt Note', 'Rejection In', 'Rejection Out', 'Stock Journal', 'Physical Stock'].includes(type))) &&
        voucher.items &&
        !(voucher.skipStockUpdate === true && canSkip)
      ) {
        for (const item of voucher.items) {
          if (item.productId && item.productId.trim() !== '') {
            const productRef = doc(db, 'products', item.productId);
            const qty = item.actualQuantity !== undefined ? item.actualQuantity : (item.quantity || 0);
            let stockChange = 0;
            if (type === 'Sales' || type === 'Debit Note' || type === 'Purchase Return' || type === 'Delivery Note' || type === 'Rejection Out') {
              stockChange = -qty;
            } else if (type === 'Purchase' || type === 'Credit Note' || type === 'Sales Return' || type === 'Receipt Note' || type === 'Rejection In') {
              stockChange = qty;
            }
            
            const updateData: any = {
              stockQuantity: increment(stockChange * multiplier)
            };
            // Update purchase price on Purchase or Receipt Note to keep valuation accurate
            if (multiplier === 1 && (type === 'Purchase' || type === 'Receipt Note') && qty > 0 && item.rate) {
              updateData.purchasePrice = Number(item.rate);
            }
            
            await safeUpdateDoc(productRef, updateData);
          }
        }
      }
    }
  } catch (error) {
    console.error('Error updating balances:', error);
    throw error;
  }
};

export interface BudgetVarianceRow {
  scope: 'Group' | 'Ledger' | 'Cost Centre';
  targetId?: string;
  targetName: string;
  allocationType: 'Closing Balance' | 'On Nett Transactions';
  budgetAmount: number;
  actualAmount: number;
  varianceAmount: number;
  utilizationPercent: number;
  nature: 'Assets' | 'Liabilities' | 'Income' | 'Expenses' | 'Neutral';
  statusLabel: 'Under Budget' | 'Near Limit' | 'Over Budget' | 'Target Met' | 'Shortfall';
}

export const calculateNettTransactionsByLedger = (
  ledgers: Ledger[],
  vouchers: Voucher[],
  fromDate: string,
  toDate: string
): Record<string, number> => {
  const zeroLedgers = ledgers.map(l => ({ ...l, openingBalance: 0 }));
  const filteredVouchers = vouchers.filter(v => {
    if (isNonPostingVoucher(v)) return false;
    if (fromDate && (v.date || '') < fromDate) return false;
    if (toDate && (v.date || '') > toDate) return false;
    return true;
  });
  return calculateLedgerBalances(zeroLedgers, filteredVouchers);
};

export const calculateBudgetVarianceRows = (
  budget: Budget,
  ledgers: Ledger[],
  vouchers: Voucher[],
  costCenters: { id?: string; name: string }[] = [],
  customGroups: GroupMaster[] = []
): BudgetVarianceRow[] => {
  const closingVouchers = vouchers.filter(v => !budget.periodTo || (v.date || '') <= budget.periodTo);
  const closingBalances = calculateLedgerBalances(ledgers, closingVouchers);
  const nettTransactions = calculateNettTransactionsByLedger(ledgers, vouchers, budget.periodFrom, budget.periodTo);

  const normalizeNaturalMagnitude = (rawSigned: number, groupName: string): { value: number; nature: 'Assets' | 'Liabilities' | 'Income' | 'Expenses' | 'Neutral' } => {
    const cat = getGroupCategory(groupName);
    if (cat === 'Liabilities' || cat === 'Income') {
      return { value: -rawSigned, nature: cat };
    }
    if (cat === 'Assets' || cat === 'Expenses') {
      return { value: rawSigned, nature: cat };
    }
    return { value: Math.abs(rawSigned), nature: 'Neutral' };
  };

  const resolveMatchingGroupNames = (targetGroup: string): Set<string> => {
    const result = new Set<string>([targetGroup.toLowerCase()]);
    let added = true;
    while (added) {
      added = false;
      customGroups.forEach(g => {
        if (g.parentGroup && result.has(g.parentGroup.toLowerCase()) && !result.has(g.name.toLowerCase())) {
          result.add(g.name.toLowerCase());
          added = true;
        }
      });
    }
    return result;
  };

  const computeStatus = (
    budgetAmt: number,
    actualAmt: number,
    nature: BudgetVarianceRow['nature']
  ): { variance: number; utilPct: number; status: BudgetVarianceRow['statusLabel'] } => {
    const utilPct = budgetAmt > 0 ? (actualAmt / budgetAmt) * 100 : (actualAmt > 0 ? 100 : 0);
    if (nature === 'Income') {
      const variance = actualAmt - budgetAmt;
      const status: BudgetVarianceRow['statusLabel'] = actualAmt >= budgetAmt ? 'Target Met' : 'Shortfall';
      return { variance, utilPct, status };
    }
    const variance = budgetAmt - actualAmt;
    let status: BudgetVarianceRow['statusLabel'] = 'Under Budget';
    if (actualAmt > budgetAmt) {
      status = 'Over Budget';
    } else if (budgetAmt > 0 && actualAmt >= budgetAmt * 0.85) {
      status = 'Near Limit';
    }
    return { variance, utilPct, status };
  };

  const rows: BudgetVarianceRow[] = [];

  (budget.groupAllocations || []).forEach((alloc: BudgetAllocation) => {
    const groupSet = resolveMatchingGroupNames(alloc.targetName);
    const matchingLedgers = ledgers.filter(l => groupSet.has((l.group || '').toLowerCase()));
    const sourceMap = alloc.type === 'Closing Balance' ? closingBalances : nettTransactions;
    const rawSigned = matchingLedgers.reduce((sum, l) => sum + (sourceMap[l.id!] || 0), 0);
    const { value: actualAmount, nature } = normalizeNaturalMagnitude(rawSigned, alloc.targetName);
    const budgetAmount = Number(alloc.amount) || 0;
    const { variance, utilPct, status } = computeStatus(budgetAmount, actualAmount, nature);
    rows.push({
      scope: 'Group',
      targetName: alloc.targetName,
      allocationType: alloc.type,
      budgetAmount,
      actualAmount,
      varianceAmount: variance,
      utilizationPercent: utilPct,
      nature,
      statusLabel: status
    });
  });

  (budget.ledgerAllocations || []).forEach((alloc: BudgetAllocation) => {
    const ledger = ledgers.find(l => l.id === alloc.targetId || l.name.toLowerCase() === alloc.targetName.toLowerCase());
    const sourceMap = alloc.type === 'Closing Balance' ? closingBalances : nettTransactions;
    const rawSigned = ledger?.id ? (sourceMap[ledger.id] || 0) : 0;
    const { value: actualAmount, nature } = normalizeNaturalMagnitude(rawSigned, ledger?.group || '');
    const budgetAmount = Number(alloc.amount) || 0;
    const { variance, utilPct, status } = computeStatus(budgetAmount, actualAmount, nature);
    rows.push({
      scope: 'Ledger',
      targetId: ledger?.id || alloc.targetId,
      targetName: ledger?.name || alloc.targetName,
      allocationType: alloc.type,
      budgetAmount,
      actualAmount,
      varianceAmount: variance,
      utilizationPercent: utilPct,
      nature,
      statusLabel: status
    });
  });

  (budget.costCenterAllocations || []).forEach((alloc: BudgetAllocation) => {
    const cc = costCenters.find(c => c.id === alloc.targetId || c.name.toLowerCase() === alloc.targetName.toLowerCase());
    const ccId = cc?.id || alloc.targetId;
    let actualAmount = 0;
    vouchers.forEach(v => {
      if (isNonPostingVoucher(v)) return;
      if (alloc.type === 'On Nett Transactions') {
        if (budget.periodFrom && (v.date || '') < budget.periodFrom) return;
        if (budget.periodTo && (v.date || '') > budget.periodTo) return;
      } else {
        if (budget.periodTo && (v.date || '') > budget.periodTo) return;
      }
      (v.items || []).forEach(item => {
        (item.costCenterAllocations || []).forEach(cca => {
          if (cca.costCenterId === ccId) {
            actualAmount += Number(cca.amount) || 0;
          }
        });
      });
    });
    const budgetAmount = Number(alloc.amount) || 0;
    const { variance, utilPct, status } = computeStatus(budgetAmount, actualAmount, 'Expenses');
    rows.push({
      scope: 'Cost Centre',
      targetId: ccId,
      targetName: cc?.name || alloc.targetName,
      allocationType: alloc.type,
      budgetAmount,
      actualAmount,
      varianceAmount: variance,
      utilizationPercent: utilPct,
      nature: 'Expenses',
      statusLabel: status
    });
  });

  return rows;
};

export const getScenarioEffectiveVouchers = (
  vouchers: Voucher[],
  scenario: Scenario
): Voucher[] => {
  const includeSet = new Set(scenario.includeVoucherTypes || []);
  const excludeSet = new Set(scenario.excludeVoucherTypes || []);

  const result: Voucher[] = [];

  vouchers.forEach(v => {
    if (v.status === 'Cancelled') return;

    const status = v.status || 'Regular';
    const type = v.type;

    if (excludeSet.has(type) || excludeSet.has(status)) return;

    const isProvisional =
      status === 'Optional' ||
      status === 'Post-Dated' ||
      status === 'Memorandum' ||
      type === 'Memorandum' ||
      type === 'Reversing Journal' ||
      type === 'Sales Order' ||
      type === 'Purchase Order';

    let shouldInclude = false;

    if (!isProvisional) {
      shouldInclude = scenario.includeActuals !== false;
    } else {
      if (
        (status === 'Optional' && includeSet.has('Optional')) ||
        (status === 'Post-Dated' && includeSet.has('Post-Dated')) ||
        ((status === 'Memorandum' || type === 'Memorandum') && includeSet.has('Memorandum')) ||
        (type === 'Reversing Journal' && includeSet.has('Reversing Journal')) ||
        (type === 'Sales Order' && includeSet.has('Sales Order')) ||
        (type === 'Purchase Order' && includeSet.has('Purchase Order')) ||
        includeSet.has(type)
      ) {
        shouldInclude = true;
      }
    }

    if (!shouldInclude) return;

    // Normalize provisional voucher to Regular accounting effect for projection
    let projectedType = v.type;
    if (type === 'Sales Order') projectedType = 'Sales';
    else if (type === 'Purchase Order') projectedType = 'Purchase';

    result.push({
      ...v,
      type: projectedType,
      status: 'Regular'
    });
  });

  return result;
};

export const calculateScenarioLedgerBalances = (
  ledgers: Ledger[],
  vouchers: Voucher[],
  scenario: Scenario
): Record<string, number> => {
  const effectiveVouchers = getScenarioEffectiveVouchers(vouchers, scenario);
  return calculateLedgerBalances(ledgers, effectiveVouchers);
};
