import { Ledger, PriceList, PriceListItem, PriceListSlab, Product, VoucherItem } from '../types';

export const SALES_SIDE_VOUCHERS = [
  'Sales',
  'Credit Note',
  'Sales Return',
  'Sales Order',
  'Delivery Note',
  'Rejection In',
] as const;

export const PURCHASE_SIDE_VOUCHERS = [
  'Purchase',
  'Debit Note',
  'Purchase Return',
  'Purchase Order',
  'Receipt Note',
  'Rejection Out',
] as const;

export function isSalesSideVoucherType(type?: string): boolean {
  return SALES_SIDE_VOUCHERS.includes(String(type || '') as any);
}

export function isPurchaseSideVoucherType(type?: string): boolean {
  return PURCHASE_SIDE_VOUCHERS.includes(String(type || '') as any);
}

export function isPriceListSupportedVoucherType(type?: string): boolean {
  return isSalesSideVoucherType(type) || isPurchaseSideVoucherType(type);
}

export function getApplicablePriceLists(
  priceLists: PriceList[],
  voucherType?: string
): PriceList[] {
  const isSales = isSalesSideVoucherType(voucherType);
  const isPurchase = isPurchaseSideVoucherType(voucherType);
  if (!isSales && !isPurchase) return [];
  const targetType: 'Sales' | 'Purchase' = isSales ? 'Sales' : 'Purchase';
  return priceLists
    .filter((pl) => pl.type === targetType && pl.isActive !== false)
    .sort((a, b) => {
      if (a.isDefault && !b.isDefault) return -1;
      if (!a.isDefault && b.isDefault) return 1;
      return a.name.localeCompare(b.name);
    });
}

export function getActivePriceListForVoucher(
  priceLists: PriceList[],
  selectedPriceListId?: string | null,
  partyLedger?: Ledger | null,
  voucherType?: string,
  explicitlyCleared = false
): PriceList | null {
  const applicable = getApplicablePriceLists(priceLists, voucherType);
  if (applicable.length === 0) return null;

  // Explicit voucher override takes highest priority
  if (selectedPriceListId) {
    const exact = applicable.find((pl) => pl.id === selectedPriceListId);
    if (exact) return exact;
  }

  // If the user explicitly switched to "Standard Rate", don't silently re-apply ledger/default
  if (explicitlyCleared) return null;

  // Fall back to party ledger's assigned price level
  if (partyLedger?.priceListId) {
    const byId = applicable.find((pl) => pl.id === partyLedger.priceListId);
    if (byId) return byId;
  }
  if (partyLedger?.priceLevel) {
    const targetName = partyLedger.priceLevel.trim().toLowerCase();
    const byName = applicable.find((pl) => pl.name.trim().toLowerCase() === targetName);
    if (byName) return byName;
  }

  // Fall back to company default price list for this voucher side
  return applicable.find((pl) => pl.isDefault) || null;
}

export function sortSlabs(slabs?: PriceListSlab[]): PriceListSlab[] {
  if (!Array.isArray(slabs) || slabs.length === 0) return [];
  return [...slabs]
    .filter((s) => Number.isFinite(Number(s.fromQty)) && Number(s.rate) >= 0)
    .sort((a, b) => (Number(a.fromQty) || 0) - (Number(b.fromQty) || 0));
}

export interface ResolvedPriceResult {
  rate: number;
  discount: number;
  source: 'slab' | 'flat' | 'standard';
  matchedSlab?: PriceListSlab;
  priceListName?: string;
}

export function resolvePriceListItemRate(
  priceList: PriceList | null | undefined,
  product: Pick<Product, 'id' | 'salesPrice' | 'purchasePrice'>,
  quantity = 1,
  isSalesSide = true
): ResolvedPriceResult {
  const standardRate = isSalesSide
    ? Number(product.salesPrice) || 0
    : Number(product.purchasePrice) || 0;

  if (!priceList || !product.id || !Array.isArray(priceList.items)) {
    return { rate: standardRate, discount: 0, source: 'standard' };
  }

  const entry = priceList.items.find((it) => it.productId === product.id);
  if (!entry) {
    return { rate: standardRate, discount: 0, source: 'standard' };
  }

  const qty = Math.max(0, Number(quantity) || 0);
  const slabs = sortSlabs(entry.slabs);

  if (slabs.length > 0 && qty > 0) {
    // Check inclusive [fromQty, toQty] match first (open-ended if toQty is undefined/0/empty)
    const exactSlabs = slabs.filter((s) => {
      const from = Number(s.fromQty) || 0;
      const hasUpper = s.toQty !== undefined && s.toQty !== null && Number(s.toQty) > 0;
      const to = hasUpper ? Number(s.toQty) : Infinity;
      return qty >= from && qty <= to;
    });

    if (exactSlabs.length > 0) {
      const matched = exactSlabs[exactSlabs.length - 1];
      return {
        rate: Math.max(0, Number(matched.rate) || 0),
        discount: Math.max(0, Math.min(100, Number(matched.discount) || 0)),
        source: 'slab',
        matchedSlab: matched,
        priceListName: priceList.name,
      };
    }

    // If qty is below the first slab threshold, fall back to flat entry rate (if set) or standard rate
  }

  const hasFlatRate = entry.rate !== undefined && entry.rate !== null && Number(entry.rate) >= 0 && !Number.isNaN(Number(entry.rate));
  if (hasFlatRate && (Number(entry.rate) > 0 || (Number(entry.discount) || 0) > 0)) {
    return {
      rate: Math.max(0, Number(entry.rate) || 0),
      discount: Math.max(0, Math.min(100, Number(entry.discount) || 0)),
      source: 'flat',
      priceListName: priceList.name,
    };
  }

  return { rate: standardRate, discount: 0, source: 'standard' };
}

export function applyPriceListToVoucherItems(
  items: VoucherItem[],
  priceList: PriceList | null | undefined,
  products: Product[],
  isSalesSide: boolean,
  useSeparateQtyColumns = false
): VoucherItem[] {
  return items.map((item) => {
    if (!item.productId) return item;
    const product = products.find((p) => p.id === item.productId);
    if (!product) return item;
    const calcQty = useSeparateQtyColumns
      ? (item.billedQuantity !== undefined ? Number(item.billedQuantity) : Number(item.quantity) || 0)
      : (item.quantity !== undefined ? Number(item.quantity) : 0);
    const resolved = resolvePriceListItemRate(priceList, product, calcQty || 1, isSalesSide);
    const nextAmount = Number((calcQty * resolved.rate * (1 - resolved.discount / 100)).toFixed(2));
    return {
      ...item,
      rate: resolved.rate,
      discount: resolved.discount,
      amount: nextAmount,
    };
  });
}

export function formatSlabSummary(item: PriceListItem, currencySymbol = '₹'): string {
  const slabs = sortSlabs(item.slabs);
  if (slabs.length === 0) return 'No quantity slabs';
  return slabs
    .map((s) => {
      const hasUpper = s.toQty !== undefined && s.toQty !== null && Number(s.toQty) > 0;
      const range = hasUpper ? `${s.fromQty}–${s.toQty}` : `${s.fromQty}+`;
      const discText = (Number(s.discount) || 0) > 0 ? ` (-${s.discount}%)` : '';
      return `${range}: ${currencySymbol}${Number(s.rate || 0).toFixed(2)}${discText}`;
    })
    .join(' · ');
}

export function calculateMarginPercent(costPrice: number, sellingPrice: number): number | null {
  const cost = Number(costPrice) || 0;
  const sell = Number(sellingPrice) || 0;
  if (sell <= 0 || cost <= 0) return null;
  return Number((((sell - cost) / sell) * 100).toFixed(1));
}

export function applyBulkPercentageAdjustment(
  items: PriceListItem[],
  products: Product[],
  targetType: 'Sales' | 'Purchase',
  percentDelta: number,
  targetProductIds?: Set<string>
): PriceListItem[] {
  const factor = 1 + percentDelta / 100;
  const byId = new Map(items.map((it) => [it.productId, it]));
  const resultMap = new Map(items.map((it) => [it.productId, { ...it }]));

  products.forEach((p) => {
    if (!p.id) return;
    if (targetProductIds && !targetProductIds.has(p.id)) return;
    const existing = byId.get(p.id);
    const baseRate =
      existing && Number(existing.rate) > 0
        ? Number(existing.rate)
        : targetType === 'Sales'
          ? Number(p.salesPrice) || 0
          : Number(p.purchasePrice) || 0;
    const nextRate = Math.max(0, Number((baseRate * factor).toFixed(2)));
    const nextSlabs = existing?.slabs?.map((s) => ({
      ...s,
      rate: Math.max(0, Number(((Number(s.rate) || 0) * factor).toFixed(2))),
    }));
    resultMap.set(p.id, {
      productId: p.id,
      productName: p.name,
      unit: p.unit || 'Pcs',
      rate: nextRate,
      discount: existing?.discount ?? 0,
      ...(nextSlabs && nextSlabs.length > 0 ? { slabs: nextSlabs } : {}),
    });
  });

  return Array.from(resultMap.values());
}
