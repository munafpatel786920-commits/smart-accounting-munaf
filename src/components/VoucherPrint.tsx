import React from 'react';
import { Voucher, Ledger, Product, Company, Godown, CostCenter } from '../types';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { amountToWords } from '../lib/printUtils';
import { getCountryCurrency, getCountryTaxInfo } from '../constants';

interface VoucherPrintProps {
  voucher: Voucher;
  ledgers: Ledger[];
  products: Product[];
  godowns?: Godown[];
  costCenters?: CostCenter[];
  company?: Company;
  copyLabel?: string;
}

export default function VoucherPrint({
  voucher,
  ledgers,
  products,
  godowns = [],
  costCenters = [],
  company,
  copyLabel,
}: VoucherPrintProps) {
  const currencySymbol =
    company?.currencySymbol ||
    (company?.country ? getCountryCurrency(company.country).symbol : '₹');
  const formatCurrency = (amount: number) =>
    formatCurrencyUtil(Number(amount) || 0, currencySymbol);
  const companyTaxLabel =
    company?.taxLabel ||
    (company?.country ? getCountryTaxInfo(company.country).taxLabel : 'GSTIN');

  const ledger = ledgers.find((l) => l.id === voucher.ledgerId);
  const salesPurchaseLedger = ledgers.find(
    (l) => l.id === voucher.salesPurchaseLedgerId
  );
  const itemSpLedgerNames = Array.from(
    new Set(
      (voucher.items || [])
        .map((it) =>
          it.ledgerId ? ledgers.find((l) => l.id === it.ledgerId)?.name : ''
        )
        .filter((n): n is string => Boolean(n))
    )
  );
  const debitLedger = ledgers.find((l) => l.id === voucher.debitLedgerId);
  const creditLedger = ledgers.find((l) => l.id === voucher.creditLedgerId);

  const printSeqQty =
    voucher.useSeparateQtyColumns !== undefined
      ? voucher.useSeparateQtyColumns
      : !!company?.useSeparateQtyColumns;
  const isStockJournal = voucher.type === 'Stock Journal';
  const isPhysicalStock = voucher.type === 'Physical Stock';
  const isManufacturing = voucher.type === 'Manufacturing Journal';
  const isOrderVoucher =
    voucher.type === 'Sales Order' || voucher.type === 'Purchase Order';
  const hasBatchDetails = Boolean(
    voucher.items?.some((i) => Boolean(i.batchNumber || i.manufacturingDate || i.expiryDate))
  );

  const resolveGodownName = (id?: string) =>
    id ? godowns.find((g) => g.id === id)?.name || id : 'Main Location';

  const resolveCostCenterName = (id?: string) => {
    if (!id) return '';
    return costCenters.find((c) => c.id === id)?.name || id;
  };

  const uniqueSrcGodowns = Array.from(
    new Set((voucher.items || []).map((i) => resolveGodownName(i.godownId)))
  );
  const uniqueDstGodowns = Array.from(
    new Set(
      (voucher.items || []).map((i) => resolveGodownName(i.destinationGodownId))
    )
  );

  const activeParty = ledger || debitLedger || creditLedger;
  const paymentDueDate = React.useMemo(() => {
    if (
      voucher.type !== 'Sales' ||
      !voucher.date ||
      !ledger?.creditPeriod ||
      ledger.creditPeriod <= 0
    )
      return null;
    const base = new Date(`${voucher.date}T00:00:00`);
    if (Number.isNaN(base.getTime())) return null;
    base.setDate(base.getDate() + Number(ledger.creditPeriod));
    return base.toISOString().split('T')[0];
  }, [voucher.type, voucher.date, ledger?.creditPeriod]);

  const companyBankLedger = React.useMemo(() => {
    return ledgers.find(
      (l) =>
        ['Bank Accounts', 'Bank OD A/c', 'Bank OCC A/c'].includes(
          String(l.group || '')
        ) &&
        (l.bankAccountNumber || l.bankName || l.bankIfscCode)
    );
  }, [ledgers]);

  const printGstSlabs = React.useMemo(() => {
    if (
      voucher.mode !== 'Invoice' ||
      voucher.withTax === false ||
      (voucher.taxType && voucher.taxType !== 'GST')
    )
      return [];
    const items = voucher.items || [];
    if (items.length === 0) return [];
    const isInclusive = Boolean(voucher.taxInclusive);
    const useUtgst = Boolean(voucher.useUtgst || (Number(voucher.utgst) || 0) > 0);
    const map = new Map<
      number,
      { rate: number; taxable: number; cgst: number; sgst: number; utgst: number; igst: number }
    >();
    items.forEach((it) => {
      const prod = products.find((p) => p.id === it.productId);
      const r =
        it.gstRate !== undefined
          ? Number(it.gstRate)
          : voucher.isMultiGst && prod?.gstRate !== undefined
          ? Number(prod.gstRate)
          : Number(voucher.gstRate) || 0;
      const rawAmt = Number(it.amount) || 0;
      const taxableAmt = isInclusive && r > 0 ? Number((rawAmt / (1 + r / 100)).toFixed(2)) : rawAmt;
      const itemTax = isInclusive && r > 0 ? Number((rawAmt - taxableAmt).toFixed(2)) : Number(((taxableAmt * r) / 100).toFixed(2));
      const cgst =
        it.cgst !== undefined
          ? Number(it.cgst)
          : !voucher.isInterState
          ? Number((itemTax / 2).toFixed(2))
          : 0;
      const secondHalf = Number((itemTax - cgst).toFixed(2));
      const sgst =
        it.sgst !== undefined
          ? Number(it.sgst)
          : !voucher.isInterState && !useUtgst
          ? secondHalf
          : 0;
      const utgst =
        it.utgst !== undefined
          ? Number(it.utgst)
          : !voucher.isInterState && useUtgst
          ? secondHalf
          : 0;
      const igst =
        it.igst !== undefined
          ? Number(it.igst)
          : voucher.isInterState
          ? Number(itemTax.toFixed(2))
          : 0;
      const cur = map.get(r) || {
        rate: r,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        utgst: 0,
        igst: 0,
      };
      cur.taxable += taxableAmt;
      cur.cgst += cgst;
      cur.sgst += sgst;
      cur.utgst += utgst;
      cur.igst += igst;
      map.set(r, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.rate - b.rate);
  }, [voucher, products]);

  const hsnSummaryRows = React.useMemo(() => {
    if (
      voucher.mode !== 'Invoice' ||
      isStockJournal ||
      isPhysicalStock ||
      isManufacturing ||
      voucher.withTax === false ||
      (voucher.taxType && voucher.taxType !== 'GST')
    ) {
      return [];
    }
    const items = voucher.items || [];
    const isInclusive = Boolean(voucher.taxInclusive);
    const useUtgst = Boolean(voucher.useUtgst || (Number(voucher.utgst) || 0) > 0);
    const map = new Map<
      string,
      {
        hsn: string;
        rate: number;
        taxable: number;
        cgst: number;
        sgst: number;
        utgst: number;
        igst: number;
      }
    >();
    items.forEach((it) => {
      const prod = products.find((p) => p.id === it.productId);
      const hsn = prod?.hsnCode || '-';
      const rate =
        it.gstRate !== undefined
          ? Number(it.gstRate)
          : voucher.isMultiGst && prod?.gstRate !== undefined
          ? Number(prod.gstRate)
          : Number(voucher.gstRate) || 0;
      const key = `${hsn}__${rate}`;
      const rawAmt = Number(it.amount) || 0;
      const taxableAmt = isInclusive && rate > 0 ? Number((rawAmt / (1 + rate / 100)).toFixed(2)) : rawAmt;
      const itemTax = isInclusive && rate > 0 ? Number((rawAmt - taxableAmt).toFixed(2)) : Number(((taxableAmt * rate) / 100).toFixed(2));
      const cgst =
        it.cgst !== undefined
          ? Number(it.cgst)
          : !voucher.isInterState
          ? Number((itemTax / 2).toFixed(2))
          : 0;
      const secondHalf = Number((itemTax - cgst).toFixed(2));
      const sgst =
        it.sgst !== undefined
          ? Number(it.sgst)
          : !voucher.isInterState && !useUtgst
          ? secondHalf
          : 0;
      const utgst =
        it.utgst !== undefined
          ? Number(it.utgst)
          : !voucher.isInterState && useUtgst
          ? secondHalf
          : 0;
      const igst =
        it.igst !== undefined
          ? Number(it.igst)
          : voucher.isInterState
          ? Number(itemTax.toFixed(2))
          : 0;
      const cur = map.get(key) || {
        hsn,
        rate,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        utgst: 0,
        igst: 0,
      };
      cur.taxable += taxableAmt;
      cur.cgst += cgst;
      cur.sgst += sgst;
      cur.utgst += utgst;
      cur.igst += igst;
      map.set(key, cur);
    });
    return Array.from(map.values()).filter(
      (r) => r.taxable > 0 || r.cgst > 0 || r.sgst > 0 || r.utgst > 0 || r.igst > 0
    );
  }, [voucher, products, isStockJournal, isPhysicalStock, isManufacturing]);

  const showPrintGstCol = Boolean(
    voucher.mode === 'Invoice' &&
      !isStockJournal &&
      !isPhysicalStock &&
      voucher.withTax !== false &&
      (!voucher.taxType || voucher.taxType === 'GST') &&
      (voucher.isMultiGst ||
        printGstSlabs.length > 1 ||
        voucher.items?.some((i) => i.gstRate !== undefined))
  );

  const isUtgstVoucher = Boolean(voucher.useUtgst || (Number(voucher.utgst) || 0) > 0);
  const totalGstAmount =
    (Number(voucher.cgst) || 0) +
    (Number(voucher.sgst) || 0) +
    (Number(voucher.utgst) || 0) +
    (Number(voucher.igst) || 0);

  const documentTitle = React.useMemo(() => {
    if (isPhysicalStock) return 'PHYSICAL STOCK VERIFICATION';
    if (isStockJournal) return 'STOCK TRANSFER JOURNAL';
    if (isManufacturing) return 'MANUFACTURING JOURNAL';
    if (voucher.type === 'Sales') {
      if (voucher.withTax !== false && (!voucher.taxType || voucher.taxType === 'GST')) {
        return 'TAX INVOICE';
      }
      return 'BILL OF SUPPLY / INVOICE';
    }
    if (voucher.type === 'Purchase') return 'PURCHASE INVOICE';
    if (voucher.type === 'Sales Return') return 'SALES RETURN (CREDIT NOTE)';
    if (voucher.type === 'Purchase Return') return 'PURCHASE RETURN (DEBIT NOTE)';
    if (voucher.type === 'Sales Order') return 'SALES ORDER';
    if (voucher.type === 'Purchase Order') return 'PURCHASE ORDER';
    if (voucher.type === 'Delivery Note') return 'DELIVERY CHALLAN';
    if (voucher.type === 'Receipt Note') return 'GOODS RECEIPT NOTE';
    return `${String(voucher.type || 'ACCOUNTING').toUpperCase()} VOUCHER`;
  }, [voucher.type, voucher.withTax, voucher.taxType, isPhysicalStock, isStockJournal, isManufacturing]);

  const defaultCopyLabel =
    copyLabel ||
    (voucher.type === 'Sales' && voucher.mode === 'Invoice'
      ? 'ORIGINAL FOR RECIPIENT'
      : voucher.status && voucher.status !== 'Regular'
      ? String(voucher.status).toUpperCase()
      : '');

  // ==================== THERMAL POS 80mm RECEIPT ====================
  if (voucher.isPos) {
    return (
      <div className="voucher-print-paper p-4 bg-white text-black font-mono max-w-[80mm] mx-auto border-2 border-dashed border-gray-300 rounded shadow-sm text-xs print:border-0 print:shadow-none print:p-0">
        <div className="text-center space-y-1 mb-3">
          {company?.logoUrl && (
            <div className="w-12 h-12 mx-auto mb-1 border border-gray-200 rounded overflow-hidden">
              <img
                src={company.logoUrl}
                alt="Logo"
                className="w-full h-full object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
          )}
          <h2 className="text-sm font-black uppercase text-gray-900 tracking-wide">
            {company?.name}
          </h2>
          <p className="text-[10px] leading-tight text-gray-700">{company?.address}</p>
          <p className="text-[10px] text-gray-700">
            {company?.state}
            {company?.country ? `, ${company.country}` : ''}
          </p>
          {company?.gstNumber && (
            <p className="text-[10px] font-bold text-gray-950">
              {companyTaxLabel}: {company.gstNumber}
            </p>
          )}
          {company?.phone && (
            <p className="text-[10px] text-gray-700">Tel: {company.phone}</p>
          )}
        </div>

        <div className="border-t border-dashed border-gray-400 my-2" />

        <div className="space-y-0.5 text-[10px] text-gray-800 tabular-nums">
          <div className="flex justify-between">
            <span>RECEIPT NO:</span>
            <span className="font-bold">{voucher.voucherNumber}</span>
          </div>
          <div className="flex justify-between">
            <span>DATE:</span>
            <span>{voucher.date}</span>
          </div>
          <div className="flex justify-between">
            <span>CUSTOMER:</span>
            <span className="font-bold uppercase">{ledger?.name || 'CASH CUSTOMER'}</span>
          </div>
          <div className="flex justify-between">
            <span>PAY MODE:</span>
            <span className="font-bold uppercase text-teal-900">
              {voucher.posPaymentMode || 'CASH'}
            </span>
          </div>
        </div>

        <div className="border-t border-dashed border-gray-400 my-2" />

        <div className="space-y-2 tabular-nums">
          <div className="flex justify-between text-[10px] font-bold text-gray-900">
            <span className="w-2/5">ITEM</span>
            <span className="w-1/5 text-center">QTY</span>
            <span className="w-1/5 text-right">RATE</span>
            <span className="w-1/5 text-right">AMT</span>
          </div>
          <div className="border-t border-dashed border-gray-300 my-1" />
          {voucher.items?.map((item, index) => {
            const product = products.find((p) => p.id === item.productId);
            return (
              <div key={index} className="text-[10px] text-gray-800 leading-tight">
                <div className="font-bold uppercase">
                  {item.productName || product?.name || 'Item'}
                </div>
                <div className="flex justify-between">
                  <span className="text-[9px] text-gray-500">
                    {product?.hsnCode ? `HSN:${product.hsnCode}` : ''}
                  </span>
                  <span className="w-1/5 text-center font-bold">
                    {item.quantity} {product?.unit || 'Nos'}
                  </span>
                  <span className="w-1/5 text-right">{formatCurrency(item.rate || 0)}</span>
                  <span className="w-1/5 text-right font-bold">
                    {formatCurrency(item.amount)}
                  </span>
                </div>
                {(item.batchNumber || item.manufacturingDate || item.expiryDate) && (
                  <div className="text-[9px] text-gray-600 pl-2">
                    {item.batchNumber ? `Batch: ${item.batchNumber}` : 'Batch'}
                    {item.manufacturingDate && ` · Mfg: ${item.manufacturingDate}`}
                    {item.expiryDate && ` · Exp: ${item.expiryDate}`}
                  </div>
                )}
                {item.discount !== undefined && item.discount > 0 && (
                  <div className="text-[9px] text-emerald-700 font-bold pl-2">
                    - Discount {item.discount}% applied
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="border-t border-dashed border-gray-400 my-2" />

        <div className="space-y-1 text-[10px] text-gray-800 tabular-nums">
          <div className="flex justify-between">
            <span>SUB TOTAL:</span>
            <span>{formatCurrency(voucher.amount)}</span>
          </div>
          {voucher.withTax !== false &&
            !['Payment', 'Receipt', 'Contra'].includes(voucher.type) && (
              <>
                {printGstSlabs.length > 1 ? (
                  printGstSlabs.map((slab) => (
                    <div key={slab.rate} className="flex justify-between">
                      <span>
                        {voucher.isInterState
                          ? `IGST (${slab.rate}%):`
                          : isUtgstVoucher
                          ? `CGST+UTGST (${slab.rate}%):`
                          : `CGST+SGST (${slab.rate}%):`}
                      </span>
                      <span>
                        {formatCurrency(
                          voucher.isInterState ? slab.igst : slab.cgst + slab.sgst + slab.utgst
                        )}
                      </span>
                    </div>
                  ))
                ) : voucher.igst !== undefined && voucher.igst > 0 ? (
                  <div className="flex justify-between">
                    <span>IGST ({printGstSlabs[0]?.rate ?? voucher.gstRate}%):</span>
                    <span>{formatCurrency(voucher.igst)}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span>
                        CGST ({((printGstSlabs[0]?.rate ?? voucher.gstRate) || 18) / 2}%):
                      </span>
                      <span>{formatCurrency(voucher.cgst || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>
                        {isUtgstVoucher ? 'UTGST' : 'SGST'} ({((printGstSlabs[0]?.rate ?? voucher.gstRate) || 18) / 2}%):
                      </span>
                      <span>{formatCurrency(isUtgstVoucher ? (voucher.utgst || 0) : (voucher.sgst || 0))}</span>
                    </div>
                  </>
                )}
              </>
            )}
          <div className="flex justify-between text-xs font-black text-gray-950 border-t border-dashed border-gray-300 pt-1">
            <span>NET AMOUNT:</span>
            <span>{formatCurrency(voucher.totalAmount)}</span>
          </div>
        </div>

        <div className="border-t border-dashed border-gray-400 my-2" />

        <div className="space-y-0.5 text-[10px] text-gray-800 font-bold tabular-nums">
          {voucher.posPaymentMode === 'Cash' && (
            <>
              <div className="flex justify-between">
                <span>CASH RECEIVED:</span>
                <span>{formatCurrency(voucher.posCashReceived || 0)}</span>
              </div>
              <div className="flex justify-between text-emerald-800">
                <span>CHANGE RETURNED:</span>
                <span>{formatCurrency(voucher.posCashReturned || 0)}</span>
              </div>
            </>
          )}
          {voucher.posPaymentMode === 'Card' && (
            <div className="flex justify-between text-blue-900">
              <span>CARD CHARGED:</span>
              <span>{formatCurrency(voucher.posCardAmount || voucher.totalAmount)}</span>
            </div>
          )}
          {voucher.posPaymentMode === 'Multi-Mode' && (
            <>
              <div className="flex justify-between">
                <span>CASH RECEIVED:</span>
                <span>{formatCurrency(voucher.posCashAmount || 0)}</span>
              </div>
              <div className="flex justify-between">
                <span>CARD CHARGED:</span>
                <span>{formatCurrency(voucher.posCardAmount || 0)}</span>
              </div>
            </>
          )}
        </div>

        {voucher.narration && (
          <>
            <div className="border-t border-dashed border-gray-300 my-2" />
            <div className="text-[9px] text-gray-600 italic">
              <span className="font-bold">Memo:</span> {voucher.narration}
            </div>
          </>
        )}

        <div className="border-t border-dashed border-gray-400 my-3" />

        <div className="text-center space-y-1 select-none">
          <p className="text-[10px] font-bold text-gray-950 tracking-wider">
            ★ THANK YOU &amp; VISIT AGAIN ★
          </p>
          <span className="text-[8px] font-mono tracking-widest text-gray-500 font-bold">
            POS-{voucher.voucherNumber}
          </span>
        </div>
      </div>
    );
  }

  // ==================== PREPARE NORMAL / DOUBLE-ENTRY LEDGER ROWS ====================
  const accountingLines: Array<{
    particulars: string;
    debit: number;
    credit: number;
    costCenters: Array<{ name: string; amount: number }>;
  }> = [];

  if (voucher.mode !== 'Invoice') {
    if (voucher.items && voucher.items.length > 0 && voucher.mode === 'Double Entry') {
      voucher.items.forEach((item) => {
        const l = ledgers.find((x) => x.id === item.ledgerId);
        const side = item.type === 'Cr' ? 'Cr' : 'Dr';
        accountingLines.push({
          particulars: l?.name || 'Unknown Ledger',
          debit: side === 'Dr' ? Number(item.amount) || 0 : 0,
          credit: side === 'Cr' ? Number(item.amount) || 0 : 0,
          costCenters: (item.costCenterAllocations || []).map((a) => ({
            name: resolveCostCenterName(a.costCenterId),
            amount: Number(a.amount) || 0,
          })),
        });
      });
    } else if (voucher.mode === 'Normal') {
      const partyItems =
        voucher.items && voucher.items.length > 0
          ? voucher.items
          : [
              {
                ledgerId:
                  voucher.type === 'Receipt'
                    ? voucher.creditLedgerId
                    : voucher.debitLedgerId,
                amount: voucher.amount,
                costCenterAllocations: undefined,
              },
            ];
      const mainAcctLedger =
        ledger ||
        (voucher.type === 'Receipt' ? debitLedger : creditLedger) ||
        ledgers.find((l) => l.name === 'Cash');

      if (voucher.type === 'Receipt') {
        accountingLines.push({
          particulars: `${mainAcctLedger?.name || 'Cash'} (Received In)`,
          debit: Number(voucher.totalAmount) || 0,
          credit: 0,
          costCenters: [],
        });
        partyItems.forEach((it) => {
          const l = ledgers.find((x) => x.id === it.ledgerId);
          accountingLines.push({
            particulars: l?.name || creditLedger?.name || 'Party / Income A/c',
            debit: 0,
            credit: Number(it.amount) || 0,
            costCenters: (it.costCenterAllocations || []).map((a) => ({
              name: resolveCostCenterName(a.costCenterId),
              amount: Number(a.amount) || 0,
            })),
          });
        });
      } else {
        // Payment / Contra
        partyItems.forEach((it) => {
          const l = ledgers.find((x) => x.id === it.ledgerId);
          accountingLines.push({
            particulars: l?.name || debitLedger?.name || 'Account',
            debit: Number(it.amount) || 0,
            credit: 0,
            costCenters: (it.costCenterAllocations || []).map((a) => ({
              name: resolveCostCenterName(a.costCenterId),
              amount: Number(a.amount) || 0,
            })),
          });
        });
        accountingLines.push({
          particulars: `${mainAcctLedger?.name || 'Cash'} (${
            voucher.type === 'Contra' ? 'Transfer From' : 'Paid From'
          })`,
          debit: 0,
          credit: Number(voucher.totalAmount) || 0,
          costCenters: [],
        });
      }
    } else {
      if (voucher.debitLedgerId) {
        accountingLines.push({
          particulars: debitLedger?.name || 'Debit Account',
          debit: Number(voucher.amount) || 0,
          credit: 0,
          costCenters: [],
        });
      }
      if (voucher.creditLedgerId) {
        accountingLines.push({
          particulars: creditLedger?.name || 'Credit Account',
          debit: 0,
          credit: Number(voucher.amount) || 0,
          costCenters: [],
        });
      }
    }
  }

  const totalDr = accountingLines.reduce((s, r) => s + r.debit, 0);
  const totalCr = accountingLines.reduce((s, r) => s + r.credit, 0);
  const fillerRowsCount =
    voucher.mode === 'Invoice'
      ? Math.max(0, 4 - (voucher.items?.length || 0))
      : Math.max(0, 3 - accountingLines.length);

  // ==================== PROFESSIONAL A4 FORMAL PRINT SHEET ====================
  return (
    <div className="voucher-print-paper bg-[#ffffff] text-[#0f172a] font-sans max-w-[210mm] mx-auto p-6 sm:p-7 border border-slate-300 shadow-sm print:border-0 print:shadow-none print:p-0 text-[11px] leading-snug">
      {/* Document Title Header Strip */}
      <div className="flex items-center justify-between border-b-2 border-[#0f2942] pb-2 mb-0">
        <div className="w-1/4" />
        <div className="text-center">
          <h2 className="text-base font-extrabold tracking-widest uppercase text-[#0f2942]">
            {documentTitle}
          </h2>
        </div>
        <div className="w-1/4 text-right">
          {defaultCopyLabel && (
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-600">
              {defaultCopyLabel}
            </span>
          )}
        </div>
      </div>

      {/* Outer Statutory Frame */}
      <div className="border-x border-b border-[#0f2942]">
        {/* Seller & Document Metadata Grid */}
        <div className="grid grid-cols-12 border-b border-[#0f2942]">
          {/* Left Seller Info */}
          <div className="col-span-7 p-3 border-r border-[#0f2942] flex items-start gap-3">
            {company?.logoUrl && (
              <div className="w-14 h-14 border border-slate-200 rounded overflow-hidden shrink-0 bg-white p-0.5">
                <img
                  src={company.logoUrl}
                  alt="Company Logo"
                  className="w-full h-full object-contain"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-[15px] font-extrabold uppercase text-[#0f2942] leading-tight">
                {company?.name || 'Smart Accounting'}
              </h1>
              {company?.address && (
                <p className="text-[10.5px] text-slate-700 mt-0.5">{company.address}</p>
              )}
              <p className="text-[10.5px] text-slate-700">
                {company?.state}
                {company?.country ? `, ${company.country}` : ''}
              </p>
              {company?.gstNumber && (
                <p className="text-[10.5px] font-bold text-[#0f2942] mt-1 font-mono">
                  {companyTaxLabel}: {company.gstNumber}
                </p>
              )}
              {(company?.phone || company?.email) && (
                <p className="text-[10px] text-slate-600 mt-0.5">
                  {company?.phone ? `Ph: ${company.phone}` : ''}
                  {company?.phone && company?.email ? '  |  ' : ''}
                  {company?.email ? `Email: ${company.email}` : ''}
                </p>
              )}
            </div>
          </div>

          {/* Right Metadata Grid */}
          <div className="col-span-5 grid grid-cols-2 text-[10.5px] tabular-nums">
            <div className="p-2 border-r border-b border-slate-300">
              <span className="block text-[9px] font-bold uppercase text-slate-500">
                {voucher.mode === 'Invoice' ? 'Invoice / Voucher No.' : 'Voucher No.'}
              </span>
              <span className="font-extrabold text-[#0f2942] text-xs font-mono">
                {voucher.voucherNumber}
              </span>
            </div>
            <div className="p-2 border-b border-slate-300">
              <span className="block text-[9px] font-bold uppercase text-slate-500">
                Dated
              </span>
              <span className="font-bold text-slate-900 font-mono">{voucher.date}</span>
            </div>

            <div className="p-2 border-r border-b border-slate-300">
              <span className="block text-[9px] font-bold uppercase text-slate-500">
                {isOrderVoucher ? 'Order Ref. No.' : 'Reference / Order No.'}
              </span>
              <span className="font-semibold text-slate-800">
                {voucher.orderNumber || voucher.referenceOrderNo || '-'}
              </span>
            </div>
            <div className="p-2 border-b border-slate-300">
              <span className="block text-[9px] font-bold uppercase text-slate-500">
                Financial Year
              </span>
              <span className="font-semibold text-slate-800">
                {company?.financialYear || '-'}
              </span>
            </div>

            <div className="p-2 border-r border-slate-300">
              <span className="block text-[9px] font-bold uppercase text-slate-500">
                {paymentDueDate ? 'Payment Due Date' : 'Supply / Mode'}
              </span>
              <span className="font-semibold text-slate-800">
                {paymentDueDate
                  ? `${paymentDueDate} (${ledger?.creditPeriod}d)`
                  : voucher.mode === 'Invoice' && voucher.withTax !== false
                  ? voucher.isInterState
                    ? `Inter-State (IGST)${voucher.taxInclusive ? ' · Tax Incl.' : ''}`
                    : isUtgstVoucher
                    ? `Intra-UT (CGST+UTGST)${voucher.taxInclusive ? ' · Tax Incl.' : ''}`
                    : `Intra-State (CGST+SGST)${voucher.taxInclusive ? ' · Tax Incl.' : ''}`
                  : voucher.mode}
              </span>
            </div>
            <div className="p-2">
              <span className="block text-[9px] font-bold uppercase text-slate-500">
                Place of Supply
              </span>
              <span className="font-semibold text-slate-800">
                {activeParty?.state || company?.state || '-'}
              </span>
            </div>
          </div>
        </div>

        {/* Party / Godown / Account Details Strip */}
        <div className="grid grid-cols-12 border-b border-[#0f2942] bg-slate-50/50">
          {isManufacturing ? (
            <>
              <div className="col-span-8 p-2.5 border-r border-[#0f2942] space-y-0.5">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Finished Goods Manufactured
                </span>
                <p className="text-xs font-extrabold text-[#0f2942]">
                  {products.find((p) => p.id === voucher.manufacturedProductId)?.name ||
                    'Manufactured Item'}
                </p>
                <p className="text-[10.5px] text-slate-700">
                  Quantity Produced:{' '}
                  <span className="font-bold">
                    {voucher.manufacturedQuantity}{' '}
                    {products.find((p) => p.id === voucher.manufacturedProductId)?.unit ||
                      'Pcs'}
                  </span>
                </p>
              </div>
              <div className="col-span-4 p-2.5 flex flex-col justify-center">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Effective Unit Cost
                </span>
                <p className="text-sm font-extrabold text-[#0f2942] font-mono tabular-nums">
                  {formatCurrency(
                    (voucher.totalAmount || 0) / (Number(voucher.manufacturedQuantity) || 1)
                  )}{' '}
                  /{' '}
                  {products.find((p) => p.id === voucher.manufacturedProductId)?.unit ||
                    'Pc'}
                </p>
              </div>
            </>
          ) : isStockJournal ? (
            <>
              <div className="col-span-6 p-2.5 border-r border-[#0f2942]">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Source Godown(s)
                </span>
                <p className="text-xs font-bold text-[#0f2942]">
                  {uniqueSrcGodowns.length > 0 ? uniqueSrcGodowns.join(', ') : 'Main Location'}
                </p>
              </div>
              <div className="col-span-6 p-2.5">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Destination Godown(s)
                </span>
                <p className="text-xs font-bold text-[#0f2942]">
                  {uniqueDstGodowns.length > 0 ? uniqueDstGodowns.join(', ') : 'Main Location'}
                </p>
              </div>
            </>
          ) : isPhysicalStock ? (
            <>
              <div className="col-span-6 p-2.5 border-r border-[#0f2942]">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Godown(s) Verified
                </span>
                <p className="text-xs font-bold text-[#0f2942]">
                  {uniqueSrcGodowns.length > 0 ? uniqueSrcGodowns.join(', ') : 'Main Location'}
                </p>
              </div>
              <div className="col-span-6 p-2.5">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Audit Scope
                </span>
                <p className="text-xs font-bold text-slate-800">
                  {voucher.items?.length || 0} item
                  {(voucher.items?.length || 0) === 1 ? '' : 's'} verified
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="col-span-7 p-2.5 border-r border-[#0f2942] space-y-0.5">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  {voucher.mode === 'Invoice'
                    ? ['Purchase', 'Purchase Order', 'Debit Note', 'Purchase Return', 'Receipt Note'].includes(
                        voucher.type
                      )
                      ? 'Supplier / Vendor'
                      : 'Buyer / Bill To'
                    : 'Primary Account'}
                </span>
                <p className="text-xs font-extrabold text-[#0f2942]">
                  {activeParty?.name || 'Cash'}
                </p>
                {activeParty?.address && (
                  <p className="text-[10.5px] text-slate-700">
                    {activeParty.address}
                    {activeParty.state ? `, ${activeParty.state}` : ''}
                    {activeParty.pincode ? ` - ${activeParty.pincode}` : ''}
                  </p>
                )}
                {!activeParty?.address && activeParty?.state && (
                  <p className="text-[10.5px] text-slate-700">State: {activeParty.state}</p>
                )}
                {(activeParty?.gstNumber || activeParty?.panNumber || activeParty?.phone) && (
                  <p className="text-[10px] text-slate-700 font-mono">
                    {activeParty?.gstNumber
                      ? `${companyTaxLabel}: ${activeParty.gstNumber}`
                      : ''}
                    {activeParty?.gstNumber && activeParty?.panNumber ? ' | ' : ''}
                    {activeParty?.panNumber ? `PAN: ${activeParty.panNumber}` : ''}
                    {(activeParty?.gstNumber || activeParty?.panNumber) &&
                    activeParty?.phone
                      ? ' | '
                      : ''}
                    {activeParty?.phone ? `Ph: ${activeParty.phone}` : ''}
                  </p>
                )}
              </div>
              <div className="col-span-5 p-2.5 space-y-1 text-[10.5px]">
                {(itemSpLedgerNames.length > 0 || salesPurchaseLedger) && (
                  <div>
                    <span className="block text-[9px] font-bold uppercase text-slate-500">
                      {[
                        'Sales',
                        'Credit Note',
                        'Sales Return',
                        'Sales Order',
                        'Delivery Note',
                        'Rejection In',
                      ].includes(voucher.type)
                        ? 'Accounting Ledger'
                        : 'Purchase Ledger'}
                    </span>
                    <span className="font-bold text-slate-800">
                      {itemSpLedgerNames.length > 0
                        ? itemSpLedgerNames.join(', ')
                        : salesPurchaseLedger?.name}
                    </span>
                  </div>
                )}
                {voucher.mode !== 'Invoice' && (
                  <div>
                    <span className="block text-[9px] font-bold uppercase text-slate-500">
                      Voucher Classification
                    </span>
                    <span className="font-bold text-slate-800">
                      {voucher.type} ({voucher.mode})
                    </span>
                  </div>
                )}
                {voucher.status && voucher.status !== 'Regular' && (
                  <div>
                    <span className="block text-[9px] font-bold uppercase text-slate-500">
                      Status
                    </span>
                    <span className="font-bold text-rose-700 uppercase">
                      {voucher.status}
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* ==================== LINE ITEMS / PARTICULARS TABLE ==================== */}
        {voucher.mode === 'Invoice' ? (
          <table className="w-full text-[10.5px] border-collapse tabular-nums">
            <thead>
              <tr className="border-b border-[#0f2942] bg-[#eef3f8] text-[#0f2942] uppercase text-[9.5px] font-extrabold tracking-wide">
                <th className="border-r border-slate-300 p-2 text-center w-9">Sr.</th>
                <th className="border-r border-slate-300 p-2 text-left">
                  {isStockJournal || isPhysicalStock
                    ? 'Description of Stock Item'
                    : 'Description of Goods / Services'}
                </th>
                {isStockJournal ? (
                  <>
                    <th className="border-r border-slate-300 p-2 text-left w-28">
                      From Godown
                    </th>
                    <th className="border-r border-slate-300 p-2 text-left w-28">
                      To Godown
                    </th>
                  </>
                ) : isPhysicalStock ? (
                  <th className="border-r border-slate-300 p-2 text-left w-28">Godown</th>
                ) : (
                  <th className="border-r border-slate-300 p-2 text-center w-20">
                    HSN/SAC
                  </th>
                )}
                {hasBatchDetails && (
                  <>
                    <th className="border-r border-slate-300 p-2 text-left w-18">Batch No.</th>
                    <th className="border-r border-slate-300 p-2 text-center w-20">Mfg Date</th>
                    <th className="border-r border-slate-300 p-2 text-center w-20">Exp Date</th>
                  </>
                )}
                {isPhysicalStock ? (
                  <>
                    <th className="border-r border-slate-300 p-2 text-right w-18">
                      Book Qty
                    </th>
                    <th className="border-r border-slate-300 p-2 text-right w-20">
                      Phys Qty
                    </th>
                    <th className="border-r border-slate-300 p-2 text-right w-18">
                      Var
                    </th>
                  </>
                ) : printSeqQty ? (
                  <>
                    <th className="border-r border-slate-300 p-2 text-right w-20">
                      Actual Qty
                    </th>
                    <th className="border-r border-slate-300 p-2 text-right w-20">
                      Billed Qty
                    </th>
                  </>
                ) : (
                  <th className="border-r border-slate-300 p-2 text-right w-20">Qty</th>
                )}
                <th className="border-r border-slate-300 p-2 text-right w-22">Rate</th>
                {!isStockJournal && !isPhysicalStock && (
                  <th className="border-r border-slate-300 p-2 text-right w-14">Disc</th>
                )}
                {showPrintGstCol && (
                  <th className="border-r border-slate-300 p-2 text-right w-14">GST</th>
                )}
                <th className="p-2 text-right w-24">
                  {isPhysicalStock ? 'Value' : 'Amount'}
                </th>
              </tr>
            </thead>
            <tbody>
              {voucher.items?.map((item, index) => {
                const product = products.find((p) => p.id === item.productId);
                const unitLabel = product?.unit || '';
                const bookQty = Number(item.systemQuantity) || 0;
                const physQty = Number(item.quantity) || 0;
                const variance = physQty - bookQty;
                return (
                  <tr
                    key={index}
                    className="border-b border-slate-200 align-top"
                  >
                    <td className="border-r border-slate-300 p-2 text-center text-slate-600 font-mono">
                      {index + 1}
                    </td>
                    <td className="border-r border-slate-300 p-2">
                      <div className="font-bold text-slate-900">
                        {item.productName || product?.name || 'Item'}
                      </div>
                      {(item.batchNumber || item.manufacturingDate || item.expiryDate) && !hasBatchDetails && (
                        <div className="text-[9.5px] text-slate-600 mt-0.5">
                          {item.batchNumber ? `Batch: ${item.batchNumber}` : 'Batch'}
                          {item.manufacturingDate && ` · Mfg: ${item.manufacturingDate}`}
                          {item.expiryDate && ` · Exp: ${item.expiryDate}`}
                        </div>
                      )}
                      {!isStockJournal && !isPhysicalStock && item.godownId && (
                        <div className="text-[9.5px] text-slate-600 mt-0.5">
                          Godown: {resolveGodownName(item.godownId)}
                        </div>
                      )}
                      {!isStockJournal &&
                        !isPhysicalStock &&
                        itemSpLedgerNames.length > 1 &&
                        item.ledgerId && (
                          <div className="text-[9.5px] text-slate-600 mt-0.5">
                            Ledger: {ledgers.find((l) => l.id === item.ledgerId)?.name}
                          </div>
                        )}
                      {item.costCenterAllocations &&
                        item.costCenterAllocations.length > 0 && (
                          <div className="text-[9.5px] text-slate-600 mt-0.5">
                            Cost Centre:{' '}
                            {item.costCenterAllocations
                              .map(
                                (cc) =>
                                  `${resolveCostCenterName(cc.costCenterId)} (${formatCurrency(
                                    cc.amount
                                  )})`
                              )
                              .join(', ')}
                          </div>
                        )}
                    </td>
                    {isStockJournal ? (
                      <>
                        <td className="border-r border-slate-300 p-2 font-medium">
                          {resolveGodownName(item.godownId)}
                        </td>
                        <td className="border-r border-slate-300 p-2 font-medium">
                          {resolveGodownName(item.destinationGodownId)}
                        </td>
                      </>
                    ) : isPhysicalStock ? (
                      <td className="border-r border-slate-300 p-2 font-medium">
                        {resolveGodownName(item.godownId)}
                      </td>
                    ) : (
                      <td className="border-r border-slate-300 p-2 text-center font-mono text-slate-700">
                        {product?.hsnCode || '-'}
                      </td>
                    )}
                    {hasBatchDetails && (
                      <>
                        <td className="border-r border-slate-300 p-2 text-left font-mono text-[9.5px] font-semibold text-slate-800">
                          {item.batchNumber || '-'}
                        </td>
                        <td className="border-r border-slate-300 p-2 text-center font-mono text-[9.5px] text-slate-700 whitespace-nowrap">
                          {item.manufacturingDate || '-'}
                        </td>
                        <td className="border-r border-slate-300 p-2 text-center font-mono text-[9.5px] text-slate-700 whitespace-nowrap">
                          {item.expiryDate || '-'}
                        </td>
                      </>
                    )}
                    {isPhysicalStock ? (
                      <>
                        <td className="border-r border-slate-300 p-2 text-right font-mono">
                          {bookQty} {unitLabel}
                        </td>
                        <td className="border-r border-slate-300 p-2 text-right font-bold font-mono">
                          {physQty} {unitLabel}
                        </td>
                        <td
                          className={`border-r border-slate-300 p-2 text-right font-bold font-mono ${
                            variance > 0
                              ? 'text-emerald-700'
                              : variance < 0
                              ? 'text-rose-700'
                              : 'text-slate-600'
                          }`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                      </>
                    ) : printSeqQty ? (
                      <>
                        <td className="border-r border-slate-300 p-2 text-right font-mono">
                          {item.actualQuantity !== undefined
                            ? item.actualQuantity
                            : item.quantity}{' '}
                          {unitLabel}
                        </td>
                        <td className="border-r border-slate-300 p-2 text-right font-mono font-semibold">
                          {item.billedQuantity !== undefined
                            ? item.billedQuantity
                            : item.quantity}{' '}
                          {unitLabel}
                        </td>
                      </>
                    ) : (
                      <td className="border-r border-slate-300 p-2 text-right font-mono font-semibold">
                        {item.quantity} {unitLabel}
                      </td>
                    )}
                    <td className="border-r border-slate-300 p-2 text-right font-mono">
                      {formatCurrency(item.rate || 0)}
                    </td>
                    {!isStockJournal && !isPhysicalStock && (
                      <td className="border-r border-slate-300 p-2 text-right font-mono text-slate-700">
                        {item.discount !== undefined && item.discount > 0
                          ? `${item.discount}%`
                          : '-'}
                      </td>
                    )}
                    {showPrintGstCol && (
                      <td className="border-r border-slate-300 p-2 text-right font-mono">
                        {item.gstRate !== undefined
                          ? item.gstRate
                          : product?.gstRate ?? voucher.gstRate ?? 0}
                        %
                      </td>
                    )}
                    <td className="p-2 text-right font-bold font-mono text-slate-900">
                      {formatCurrency(item.amount)}
                    </td>
                  </tr>
                );
              })}

              {isManufacturing &&
                voucher.additionalCharges &&
                voucher.additionalCharges.length > 0 && (
                  <>
                    <tr className="border-t border-[#0f2942] bg-slate-100">
                      <td
                        className="border-r border-slate-300 p-1.5 font-bold uppercase text-[9.5px]"
                        colSpan={(printSeqQty ? 7 : 6) + (hasBatchDetails ? 3 : 0)}
                      >
                        Additional Production Costs
                      </td>
                      <td className="p-1.5 text-right font-bold font-mono text-[10px]">
                        {formatCurrency(
                          voucher.additionalCharges.reduce(
                            (s, c) => s + (c.amount || 0),
                            0
                          )
                        )}
                      </td>
                    </tr>
                    {voucher.additionalCharges.map((charge, idx) => (
                      <tr key={`charge-${idx}`} className="border-b border-slate-200">
                        <td
                          className="border-r border-slate-300 p-2 italic text-slate-700"
                          colSpan={(printSeqQty ? 7 : 6) + (hasBatchDetails ? 3 : 0)}
                        >
                          {ledgers.find((l) => l.id === charge.ledgerId)?.name ||
                            'Additional Charge'}
                        </td>
                        <td className="p-2 text-right font-mono text-slate-900">
                          {formatCurrency(charge.amount || 0)}
                        </td>
                      </tr>
                    ))}
                  </>
                )}

              {[...Array(fillerRowsCount)].map((_, i) => (
                <tr key={`empty-${i}`} className="h-6 border-b border-slate-100">
                  <td className="border-r border-slate-300 p-1.5" />
                  <td className="border-r border-slate-300 p-1.5" />
                  {isStockJournal ? (
                    <>
                      <td className="border-r border-slate-300 p-1.5" />
                      <td className="border-r border-slate-300 p-1.5" />
                    </>
                  ) : (
                    <td className="border-r border-slate-300 p-1.5" />
                  )}
                  {hasBatchDetails && (
                    <>
                      <td className="border-r border-slate-300 p-1.5" />
                      <td className="border-r border-slate-300 p-1.5" />
                      <td className="border-r border-slate-300 p-1.5" />
                    </>
                  )}
                  {isPhysicalStock ? (
                    <>
                      <td className="border-r border-slate-300 p-1.5" />
                      <td className="border-r border-slate-300 p-1.5" />
                      <td className="border-r border-slate-300 p-1.5" />
                    </>
                  ) : printSeqQty ? (
                    <>
                      <td className="border-r border-slate-300 p-1.5" />
                      <td className="border-r border-slate-300 p-1.5" />
                    </>
                  ) : (
                    <td className="border-r border-slate-300 p-1.5" />
                  )}
                  <td className="border-r border-slate-300 p-1.5" />
                  {!isStockJournal && !isPhysicalStock && (
                    <td className="border-r border-slate-300 p-1.5" />
                  )}
                  {showPrintGstCol && <td className="border-r border-slate-300 p-1.5" />}
                  <td className="p-1.5" />
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-[10.5px] border-collapse tabular-nums">
            <thead>
              <tr className="border-b border-[#0f2942] bg-[#eef3f8] text-[#0f2942] uppercase text-[9.5px] font-extrabold tracking-wide">
                <th className="border-r border-slate-300 p-2 text-center w-10">Sr.</th>
                <th className="border-r border-slate-300 p-2 text-left">
                  Particulars (Ledger &amp; Cost Centre Allocation)
                </th>
                <th className="border-r border-slate-300 p-2 text-right w-32">
                  Debit ({currencySymbol})
                </th>
                <th className="p-2 text-right w-32">Credit ({currencySymbol})</th>
              </tr>
            </thead>
            <tbody>
              {accountingLines.map((row, idx) => (
                <tr key={idx} className="border-b border-slate-200 align-top">
                  <td className="border-r border-slate-300 p-2 text-center text-slate-600 font-mono">
                    {idx + 1}
                  </td>
                  <td className="border-r border-slate-300 p-2">
                    <div className="font-bold text-slate-900">
                      {row.debit > 0 ? 'Dr. ' : 'Cr. '}
                      {row.particulars}
                    </div>
                    {row.costCenters.length > 0 && (
                      <div className="mt-1 pl-3 border-l border-slate-300 space-y-0.5 text-[9.5px] text-slate-700">
                        {row.costCenters.map((cc, cIdx) => (
                          <div key={cIdx} className="flex justify-between max-w-xs">
                            <span>{cc.name}</span>
                            <span className="font-mono font-semibold">
                              {formatCurrency(cc.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="border-r border-slate-300 p-2 text-right font-mono font-semibold text-slate-900">
                    {row.debit > 0 ? formatCurrency(row.debit) : '-'}
                  </td>
                  <td className="p-2 text-right font-mono font-semibold text-slate-900">
                    {row.credit > 0 ? formatCurrency(row.credit) : '-'}
                  </td>
                </tr>
              ))}
              {[...Array(fillerRowsCount)].map((_, i) => (
                <tr key={`empty-${i}`} className="h-6 border-b border-slate-100">
                  <td className="border-r border-slate-300 p-1.5" />
                  <td className="border-r border-slate-300 p-1.5" />
                  <td className="border-r border-slate-300 p-1.5" />
                  <td className="p-1.5" />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#0f2942] bg-[#f8fafc] font-extrabold text-[#0f2942]">
                <td className="border-r border-slate-300 p-2" colSpan={2}>
                  Total
                </td>
                <td className="border-r border-slate-300 p-2 text-right font-mono">
                  {formatCurrency(totalDr)}
                </td>
                <td className="p-2 text-right font-mono">{formatCurrency(totalCr)}</td>
              </tr>
            </tfoot>
          </table>
        )}

        {/* ==================== TAX BREAKDOWN & TOTALS BLOCK ==================== */}
        <div className="grid grid-cols-12 border-t border-[#0f2942]">
          <div className="col-span-7 p-2.5 border-r border-[#0f2942] flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              <div>
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Amount Chargeable (in words)
                </span>
                <p className="font-bold text-[#0f2942] text-[11px]">
                  {amountToWords(
                    voucher.totalAmount,
                    currencySymbol,
                    company?.currencyCode
                  )}
                </p>
              </div>
              {totalGstAmount > 0 && (
                <div>
                  <span className="block text-[9px] font-bold uppercase text-slate-500">
                    Tax Amount (in words)
                  </span>
                  <p className="font-semibold text-slate-800 text-[10px]">
                    {amountToWords(
                      totalGstAmount,
                      currencySymbol,
                      company?.currencyCode
                    )}
                  </p>
                </div>
              )}
              {voucher.narration && (
                <div className="pt-1 border-t border-slate-200">
                  <span className="text-[9px] font-bold uppercase text-slate-500">
                    Narration / Remarks:{' '}
                  </span>
                  <span className="text-[10.5px] text-slate-800">{voucher.narration}</span>
                </div>
              )}
            </div>
          </div>

          <div className="col-span-5 p-2.5 space-y-1 text-[10.5px] tabular-nums bg-[#fafbfd]">
            <div className="flex justify-between text-slate-700">
              <span>
                {voucher.mode === 'Double Entry'
                  ? 'Total Ledger Value:'
                  : isStockJournal
                  ? 'Total Transfer Value:'
                  : isPhysicalStock
                  ? 'Total Verified Value:'
                  : voucher.withTax !== false
                  ? 'Taxable Value / Sub Total:'
                  : 'Sub Total:'}
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {formatCurrency(voucher.amount)}
              </span>
            </div>

            {!isStockJournal &&
              !isPhysicalStock &&
              !['Payment', 'Receipt', 'Contra'].includes(voucher.type) &&
              voucher.mode !== 'Double Entry' &&
              voucher.withTax !== false && (
                <>
                  {(!voucher.taxType || voucher.taxType === 'GST') && (
                    <>
                      {printGstSlabs.length > 1 ? (
                        printGstSlabs.map((slab) => (
                          <React.Fragment key={slab.rate}>
                            {voucher.isInterState ||
                            (voucher.igst && voucher.igst > 0) ? (
                              <div className="flex justify-between text-slate-700">
                                <span>
                                  IGST ({slab.rate}% on {formatCurrency(slab.taxable)}):
                                </span>
                                <span className="font-mono">{formatCurrency(slab.igst)}</span>
                              </div>
                            ) : (
                              <>
                                <div className="flex justify-between text-slate-700">
                                  <span>
                                    CGST ({slab.rate / 2}% on {formatCurrency(slab.taxable)}):
                                  </span>
                                  <span className="font-mono">{formatCurrency(slab.cgst)}</span>
                                </div>
                                <div className="flex justify-between text-slate-700">
                                  <span>
                                    {isUtgstVoucher ? 'UTGST' : 'SGST'} ({slab.rate / 2}% on {formatCurrency(slab.taxable)}):
                                  </span>
                                  <span className="font-mono">{formatCurrency(isUtgstVoucher ? slab.utgst : slab.sgst)}</span>
                                </div>
                              </>
                            )}
                          </React.Fragment>
                        ))
                      ) : voucher.igst && voucher.igst > 0 ? (
                        <div className="flex justify-between text-slate-700">
                          <span>IGST ({printGstSlabs[0]?.rate ?? voucher.gstRate}%):</span>
                          <span className="font-mono">{formatCurrency(voucher.igst)}</span>
                        </div>
                      ) : (
                        <>
                          <div className="flex justify-between text-slate-700">
                            <span>
                              CGST (
                              {((printGstSlabs[0]?.rate ?? voucher.gstRate) || 18) / 2}%):
                            </span>
                            <span className="font-mono">{formatCurrency(voucher.cgst || 0)}</span>
                          </div>
                          <div className="flex justify-between text-slate-700">
                            <span>
                              {isUtgstVoucher ? 'UTGST' : 'SGST'} (
                              {((printGstSlabs[0]?.rate ?? voucher.gstRate) || 18) / 2}%):
                            </span>
                            <span className="font-mono">{formatCurrency(isUtgstVoucher ? (voucher.utgst || 0) : (voucher.sgst || 0))}</span>
                          </div>
                        </>
                      )}
                    </>
                  )}
                  {voucher.taxType === 'VAT' && (
                    <div className="flex justify-between text-slate-700">
                      <span>VAT ({voucher.gstRate || 18}%):</span>
                      <span className="font-mono">
                        {formatCurrency((voucher as any).vatAmount || 0)}
                      </span>
                    </div>
                  )}
                  {voucher.taxType === 'TDS' && (
                    <div className="flex justify-between text-rose-700 font-semibold">
                      <span>TDS Deduction (-{(voucher as any).gstRate || 18}%):</span>
                      <span className="font-mono">
                        -{formatCurrency((voucher as any).tdsAmount || 0)}
                      </span>
                    </div>
                  )}
                  {voucher.taxType === 'Excise' && (
                    <div className="flex justify-between text-slate-700">
                      <span>Excise Duty ({voucher.gstRate || 18}%):</span>
                      <span className="font-mono">
                        {formatCurrency((voucher as any).exciseAmount || 0)}
                      </span>
                    </div>
                  )}
                  {voucher.taxType === 'Service Tax' && (
                    <div className="flex justify-between text-slate-700">
                      <span>Service Tax ({voucher.gstRate || 18}%):</span>
                      <span className="font-mono">
                        {formatCurrency((voucher as any).serviceTaxAmount || 0)}
                      </span>
                    </div>
                  )}
                </>
              )}

            <div className="flex justify-between items-center font-extrabold text-xs pt-1.5 mt-1 border-t-2 border-[#0f2942] text-[#0f2942]">
              <span>GRAND TOTAL:</span>
              <span className="font-mono text-sm">
                {formatCurrency(voucher.totalAmount)}
              </span>
            </div>
          </div>
        </div>

        {/* ==================== HSN / SAC TAX SUMMARY TABLE (STATUTORY GST) ==================== */}
        {hsnSummaryRows.length > 0 && totalGstAmount > 0 && (
          <div className="border-t border-[#0f2942]">
            <table className="w-full text-[9.5px] border-collapse tabular-nums">
              <thead>
                <tr className="bg-[#eef3f8] border-b border-slate-300 text-[#0f2942] font-bold">
                  <th className="border-r border-slate-300 px-2 py-1 text-left">HSN / SAC</th>
                  <th className="border-r border-slate-300 px-2 py-1 text-right">
                    Taxable Value
                  </th>
                  {voucher.isInterState || (voucher.igst && voucher.igst > 0) ? (
                    <>
                      <th className="border-r border-slate-300 px-2 py-1 text-right">
                        IGST Rate
                      </th>
                      <th className="border-r border-slate-300 px-2 py-1 text-right">
                        IGST Amount
                      </th>
                    </>
                  ) : (
                    <>
                      <th className="border-r border-slate-300 px-2 py-1 text-right">
                        CGST Rate
                      </th>
                      <th className="border-r border-slate-300 px-2 py-1 text-right">
                        CGST Amt
                      </th>
                      <th className="border-r border-slate-300 px-2 py-1 text-right">
                        {isUtgstVoucher ? 'UTGST Rate' : 'SGST Rate'}
                      </th>
                      <th className="border-r border-slate-300 px-2 py-1 text-right">
                        {isUtgstVoucher ? 'UTGST Amt' : 'SGST Amt'}
                      </th>
                    </>
                  )}
                  <th className="px-2 py-1 text-right">Total Tax Amount</th>
                </tr>
              </thead>
              <tbody>
                {hsnSummaryRows.map((row, idx) => {
                  const rowTax =
                    voucher.isInterState || (voucher.igst && voucher.igst > 0)
                      ? row.igst
                      : row.cgst + (isUtgstVoucher ? row.utgst : row.sgst);
                  return (
                    <tr key={idx} className="border-b border-slate-200 font-mono">
                      <td className="border-r border-slate-300 px-2 py-1 text-left font-semibold">
                        {row.hsn}
                      </td>
                      <td className="border-r border-slate-300 px-2 py-1 text-right">
                        {formatCurrency(row.taxable)}
                      </td>
                      {voucher.isInterState || (voucher.igst && voucher.igst > 0) ? (
                        <>
                          <td className="border-r border-slate-300 px-2 py-1 text-right">
                            {row.rate}%
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1 text-right">
                            {formatCurrency(row.igst)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="border-r border-slate-300 px-2 py-1 text-right">
                            {row.rate / 2}%
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1 text-right">
                            {formatCurrency(row.cgst)}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1 text-right">
                            {row.rate / 2}%
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1 text-right">
                            {formatCurrency(isUtgstVoucher ? row.utgst : row.sgst)}
                          </td>
                        </>
                      )}
                      <td className="px-2 py-1 text-right font-bold">
                        {formatCurrency(rowTax)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* ==================== e-INVOICE (IRN / QR) & e-WAY BILL DETAILS ==================== */}
        {(voucher.eInvoice?.irn || voucher.eWayBill?.ewbNo) && (
          <div className="border-t border-[#0f2942] bg-slate-50/70 px-2.5 py-2 flex flex-wrap items-center justify-between gap-3 text-[9.5px]">
            <div className="flex-1 min-w-[220px] space-y-1">
              {voucher.eInvoice?.irn && (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold uppercase tracking-wider text-[#0f2942]">
                      e-Invoice Details
                    </span>
                    <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 uppercase">
                      {voucher.eInvoice.status === 'VERIFIED' ? 'Verified' : 'IRP Draft'}
                    </span>
                  </div>
                  <div className="font-mono text-[8.5px] text-slate-800 break-all mt-0.5">
                    <strong className="font-sans">IRN:</strong> {voucher.eInvoice.irn}
                  </div>
                  <div className="font-mono text-[8.5px] text-slate-700 flex flex-wrap gap-x-4 gap-y-0.5 mt-0.5">
                    <span>
                      <strong className="font-sans">Ack No:</strong> {voucher.eInvoice.ackNo}
                    </span>
                    <span>
                      <strong className="font-sans">Ack Date:</strong> {voucher.eInvoice.ackDate}
                    </span>
                  </div>
                </div>
              )}

              {voucher.eWayBill?.ewbNo && (
                <div className={voucher.eInvoice?.irn ? 'pt-1 border-t border-slate-200' : ''}>
                  <span className="font-extrabold uppercase tracking-wider text-[#0f2942] mr-2">
                    e-Way Bill:
                  </span>
                  <span className="font-mono font-bold text-slate-900 mr-3">
                    {voucher.eWayBill.ewbNo}
                  </span>
                  <span className="font-mono text-slate-700 mr-3">
                    Valid Till: {voucher.eWayBill.validUntil}
                  </span>
                  {voucher.eWayBill.vehicleNo && (
                    <span className="font-mono text-slate-700 mr-3">
                      Vehicle: {voucher.eWayBill.vehicleNo}
                    </span>
                  )}
                  <span className="font-mono text-slate-700">
                    {voucher.eWayBill.distanceKm} KM ({voucher.eWayBill.transportMode})
                  </span>
                </div>
              )}
            </div>

            {voucher.eInvoice?.qrCodeDataUrl && (
              <div className="shrink-0 flex flex-col items-center">
                <img
                  src={voucher.eInvoice.qrCodeDataUrl}
                  alt="e-Invoice QR"
                  className="w-[74px] h-[74px] border border-slate-300 bg-white p-0.5"
                />
                <span className="text-[7.5px] font-bold text-slate-500 uppercase mt-0.5">
                  Scan QR
                </span>
              </div>
            )}
          </div>
        )}

        {/* ==================== BANK DETAILS, DECLARATION & SIGNATORIES ==================== */}
        <div className="grid grid-cols-12 border-t border-[#0f2942]">
          <div className="col-span-7 p-2.5 border-r border-[#0f2942] space-y-2 text-[9.5px] text-slate-700">
            {['Sales', 'Sales Order', 'Credit Note'].includes(voucher.type) &&
              companyBankLedger && (
                <div className="bg-slate-50 border border-slate-300 p-2 rounded">
                  <p className="font-extrabold uppercase tracking-wider text-[9px] text-[#0f2942] mb-0.5">
                    Company&apos;s Bank Details (NEFT / RTGS / IMPS)
                  </p>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                    <span>
                      <strong>A/c Holder:</strong> {company?.name || companyBankLedger.name}
                    </span>
                    {companyBankLedger.bankName && (
                      <span>
                        <strong>Bank:</strong> {companyBankLedger.bankName}
                      </span>
                    )}
                    {companyBankLedger.bankAccountNumber && (
                      <span className="font-mono">
                        <strong className="font-sans">A/c No:</strong>{' '}
                        {companyBankLedger.bankAccountNumber}
                      </span>
                    )}
                    {companyBankLedger.bankIfscCode && (
                      <span className="font-mono">
                        <strong className="font-sans">IFSC:</strong>{' '}
                        {companyBankLedger.bankIfscCode}
                      </span>
                    )}
                  </div>
                </div>
              )}
            <div>
              <p className="font-bold uppercase text-[9px] text-[#0f2942]">Declaration</p>
              <p className="text-[9.5px] leading-snug text-slate-600 mt-0.5">
                {voucher.mode === 'Invoice' && !isStockJournal && !isPhysicalStock
                  ? 'We declare that this invoice shows the actual price of the goods/services described and that all particulars are true and correct. Subject to local jurisdiction.'
                  : 'Certified that the particulars given above are true, verified, and entered into the books of account.'}
              </p>
            </div>
          </div>

          <div className="col-span-5 p-2.5 flex flex-col justify-between text-[10px]">
            <div className="text-right">
              <span className="font-bold text-[#0f2942]">
                For {company?.name || 'Authorised Entity'}
              </span>
            </div>
            <div className="mt-10 flex items-end justify-between pt-1">
              <span className="text-[9.5px] text-slate-600 border-t border-slate-400 pt-1 px-2">
                Receiver&apos;s Signature
              </span>
              <span className="text-[9.5px] font-bold text-[#0f2942] border-t border-[#0f2942] pt-1 px-2">
                Authorised Signatory
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Footer Note */}
      <div className="mt-1.5 flex justify-between text-[8.5px] text-slate-500">
        <span>This is a computer-generated document.</span>
        <span>
          {company?.name || ''}
          {company?.financialYear ? ` · FY ${company.financialYear}` : ''}
        </span>
      </div>
    </div>
  );
}
