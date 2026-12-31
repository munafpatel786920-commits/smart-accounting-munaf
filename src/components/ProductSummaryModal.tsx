import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dataService } from '../services/dataService';
import { Product, Voucher, Godown } from '../types';
import { formatCurrency } from '../lib/utils';
import { X, Search, Calendar, Package, ArrowUpRight, ArrowDownLeft, Layers, Landmark, RefreshCw, Eye, FileSpreadsheet, Barcode, Printer } from 'lucide-react';
import { calculateGodownStock, calculateProductStocks, normalizeGodownKey } from '../lib/voucherUtils';
import { getProductBarcode } from '../lib/barcodeUtils';
import * as XLSX from 'xlsx';

interface ProductSummaryModalProps {
  product: Product;
  companyId: string;
  onClose: () => void;
  onPrintLabel?: (product: Product) => void;
}

export default function ProductSummaryModal({ product, companyId, onClose, onPrintLabel }: ProductSummaryModalProps) {
  const { t } = useTranslation();
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [voucherTypeFilter, setVoucherTypeFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);
  
  // Fetch vouchers, ledgers and godowns via dataService (supports Demo, SQLite, and authenticated Cloud modes)
  useEffect(() => {
    if (!companyId) return;

    setLoading(true);
    const companyFilter = [{ field: 'companyId', operator: '==' as const, value: companyId }];

    // 1. Vouchers Snapshot
    const unsubVouchers = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      companyFilter,
      (list) => {
        const vList = [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setVouchers(vList);
      },
      (err) => {
        console.error('Error loading vouchers in ProductSummary:', err);
      }
    );

    // 2. Ledgers Snapshot
    const unsubLedgers = dataService.onSnapshotCollection<any>(
      'ledgers',
      companyFilter,
      (list) => {
        setLedgers(list);
      },
      (err) => {
        console.error('Error loading ledgers in ProductSummary:', err);
      }
    );

    // 3. Godowns Snapshot
    const unsubGodowns = dataService.onSnapshotCollection<Godown>(
      'godowns',
      companyFilter,
      (list) => {
        setGodowns(list);
        setLoading(false);
      },
      (err) => {
        console.error('Error loading godowns in ProductSummary:', err);
        setLoading(false);
      }
    );

    return () => {
      unsubVouchers();
      unsubLedgers();
      unsubGodowns();
    };
  }, [companyId]);

  // Calculations for transactions related to this product (chronological for accurate variance tracking)
  const productTransactions = React.useMemo(() => {
    const list: Array<{
      id: string;
      date: string;
      voucherNumber: string;
      type: Voucher['type'];
      partyName: string;
      flowType: 'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT';
      godownName: string;
      destinationGodownName?: string;
      quantity: number;
      rate: number;
      amount: number;
      batchNumber?: string;
      manufacturingDate?: string;
      expiryDate?: string;
      closingQty: number;
      closingValue: number;
      rawVoucher: Voucher;
    }> = [];

    const runningGodown: Record<string, number> = {
      'Main Location': Number(product.openingStock) || 0
    };
    let runningTotalQty = Number(product.openingStock) || 0;
    const costRate = Number(product.purchasePrice) || 0;

    const sortedVouchers = [...vouchers].sort(
      (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || '')
    );

    sortedVouchers.forEach(v => {
      if (v.status === 'Optional' || v.status === 'Cancelled') return;

      const vType = (v.type || '').trim();
      const canSkip = ['Sales', 'Purchase'].includes(vType);
      const isSkippedByNote = v.skipStockUpdate === true && canSkip;

      // Determine overall primary ledger party name
      const partyId = v.ledgerId || v.debitLedgerId || v.creditLedgerId || '';
      const basePartyName = ledgers.find(l => l.id === partyId)?.name || 'Cash/Bank / Auto';

      // Check Manufacturing Journal manufactured output
      if (vType === 'Manufacturing Journal' && v.manufacturedProductId === product.id) {
        const manufacturedQty = Number(v.manufacturedQuantity) || 0;
        const destKey = normalizeGodownKey(v.manufacturedGodownId, godowns);
        runningGodown[destKey] = (runningGodown[destKey] || 0) + manufacturedQty;
        runningTotalQty += manufacturedQty;
        const godownName = destKey === 'Main Location'
          ? 'Main Location'
          : godowns.find(g => g.id === destKey)?.name || destKey;

        list.push({
          id: v.id || '',
          date: v.date,
          voucherNumber: v.voucherNumber,
          type: vType as Voucher['type'],
          partyName: 'Manufactured Output',
          flowType: 'IN',
          godownName,
          quantity: manufacturedQty,
          rate: product.purchasePrice || 0,
          amount: manufacturedQty * (product.purchasePrice || 0),
          closingQty: runningTotalQty,
          closingValue: runningTotalQty * costRate,
          rawVoucher: v
        });
      }

      // Check standard items
      if (v.items) {
        v.items.forEach(item => {
          if (item.productId === product.id) {
            const rawQty = item.actualQuantity !== undefined ? Number(item.actualQuantity) : (Number(item.quantity) || 0);
            const rate = Number(item.rate) || product.purchasePrice || 0;
            let txQty = rawQty;
            let txAmount = Number(item.amount) || (rawQty * rate);
            let partyName = basePartyName;

            const srcKey = normalizeGodownKey(item.godownId, godowns);
            const godownName = srcKey === 'Main Location'
              ? 'Main Location'
              : godowns.find(g => g.id === srcKey)?.name || srcKey;

            let flowType: 'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT' = 'ADJUSTMENT';

            if (vType === 'Sales' || vType === 'Debit Note' || vType === 'Delivery Note' || vType === 'Rejection Out') {
              flowType = 'OUT';
              if (!isSkippedByNote) {
                runningGodown[srcKey] = (runningGodown[srcKey] || 0) - rawQty;
                runningTotalQty -= rawQty;
              }
            } else if (vType === 'Purchase' || vType === 'Credit Note' || vType === 'Receipt Note' || vType === 'Rejection In') {
              flowType = 'IN';
              if (!isSkippedByNote) {
                runningGodown[srcKey] = (runningGodown[srcKey] || 0) + rawQty;
                runningTotalQty += rawQty;
              }
            } else if (vType === 'Stock Journal') {
              flowType = 'TRANSFER';
              const dstKey = normalizeGodownKey(item.destinationGodownId, godowns);
              runningGodown[srcKey] = (runningGodown[srcKey] || 0) - rawQty;
              runningGodown[dstKey] = (runningGodown[dstKey] || 0) + rawQty;
            } else if (vType === 'Physical Stock') {
              const bookBefore = runningGodown[srcKey] || 0;
              const diff = rawQty - bookBefore;
              runningGodown[srcKey] = rawQty;
              runningTotalQty += diff;
              flowType = diff > 0 ? 'IN' : diff < 0 ? 'OUT' : 'ADJUSTMENT';
              txQty = Math.abs(diff);
              txAmount = txQty * rate;
              partyName = `Physical Stock (Count: ${rawQty}, Book: ${bookBefore})`;
            } else if (vType === 'Manufacturing Journal') {
              // As a consumed material component
              flowType = 'OUT';
              runningGodown[srcKey] = (runningGodown[srcKey] || 0) - rawQty;
              runningTotalQty -= rawQty;
              partyName = 'Manufacturing Raw Material';
            }

            let destinationGodownName = undefined;
            if (item.destinationGodownId) {
              const dstKey = normalizeGodownKey(item.destinationGodownId, godowns);
              destinationGodownName = dstKey === 'Main Location'
                ? 'Main Location'
                : godowns.find(g => g.id === dstKey)?.name || dstKey;
            }

            list.push({
              id: v.id || '',
              date: v.date,
              voucherNumber: v.voucherNumber,
              type: vType as Voucher['type'],
              partyName,
              flowType,
              godownName,
              destinationGodownName,
              quantity: txQty,
              rate,
              amount: txAmount,
              batchNumber: item.batchNumber || '',
              manufacturingDate: item.manufacturingDate || '',
              expiryDate: item.expiryDate || '',
              closingQty: runningTotalQty,
              closingValue: runningTotalQty * costRate,
              rawVoucher: v
            });
          }
        });
      }
    });

    // Display latest first in Item History table
    return list.reverse();
  }, [vouchers, ledgers, godowns, product.id, product.openingStock, product.purchasePrice]);

  // Aggregate transaction stats
  const aggregateStats = React.useMemo(() => {
    let inwardQty = 0;
    let inwardVal = 0;
    let outwardQty = 0;
    let outwardVal = 0;

    productTransactions.forEach(tx => {
      if (tx.flowType === 'IN') {
        inwardQty += tx.quantity;
        inwardVal += tx.amount;
      } else if (tx.flowType === 'OUT') {
        outwardQty += tx.quantity;
        outwardVal += tx.amount;
      }
    });

    const openingStock = product.openingStock || 0;
    const openingValue = openingStock * (product.purchasePrice || 0);

    const calculatedStocks = calculateProductStocks([product], vouchers, godowns);
    const closingStock = product.id && calculatedStocks[product.id] !== undefined
      ? calculatedStocks[product.id]
      : (openingStock + inwardQty - outwardQty);
    const closingValue = closingStock * (product.purchasePrice || 0);

    return {
      openingStock,
      openingValue,
      inwardQty,
      inwardVal,
      outwardQty,
      outwardVal,
      closingStock,
      closingValue
    };
  }, [productTransactions, product, vouchers, godowns]);

  // Godown Breakdown calculations
  const godownStockBreakdown = React.useMemo(() => {
    const entries: Array<{ id: string; name: string }> = [{ id: 'Main Location', name: 'Main Location' }];
    const seenKeys = new Set<string>(['Main Location']);

    godowns.forEach(g => {
      const key = normalizeGodownKey(g.id, godowns);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        entries.push({ id: key, name: g.name || key });
      }
    });

    return entries.map(g => ({
      name: g.name,
      stock: calculateGodownStock(product.id || '', g.id, vouchers, product.openingStock || 0, godowns)
    })).filter(item => item.stock !== 0 || item.name === 'Main Location');
  }, [godowns, vouchers, product.id, product.openingStock]);

  const batchStockBreakdown = React.useMemo(() => {
    const map = new Map<string, { batchNumber: string; manufacturingDate: string; expiryDate: string; qty: number }>();
    (product.openingBatches || []).forEach(b => {
      const bNo = (b.batchNumber || '').trim();
      if (!bNo) return;
      const cur = map.get(bNo.toLowerCase()) || {
        batchNumber: bNo,
        manufacturingDate: b.manufacturingDate || '',
        expiryDate: b.expiryDate || '',
        qty: 0
      };
      cur.qty += Number(b.quantity) || 0;
      if (!cur.manufacturingDate && b.manufacturingDate) cur.manufacturingDate = b.manufacturingDate;
      if (!cur.expiryDate && b.expiryDate) cur.expiryDate = b.expiryDate;
      map.set(bNo.toLowerCase(), cur);
    });
    vouchers.forEach(v => {
      if (v.status === 'Optional' || v.status === 'Cancelled' || v.status === 'Memorandum') return;
      const vType = (v.type || '').trim();
      if (v.skipStockUpdate === true && ['Sales', 'Purchase'].includes(vType)) return;
      (v.items || []).forEach(it => {
        if (it.productId !== product.id) return;
        const bNo = (it.batchNumber || '').trim();
        if (!bNo && !it.manufacturingDate && !it.expiryDate) return;
        const key = (bNo || `${it.manufacturingDate || ''}_${it.expiryDate || ''}`).toLowerCase();
        const rawQty = it.actualQuantity !== undefined ? Number(it.actualQuantity) : (Number(it.quantity) || 0);
        const cur = map.get(key) || {
          batchNumber: bNo || 'Default',
          manufacturingDate: it.manufacturingDate || '',
          expiryDate: it.expiryDate || '',
          qty: 0
        };
        if (['Purchase', 'Credit Note', 'Receipt Note', 'Rejection In'].includes(vType)) {
          cur.qty += rawQty;
        } else if (['Sales', 'Debit Note', 'Delivery Note', 'Rejection Out'].includes(vType)) {
          cur.qty -= rawQty;
        }
        if (!cur.manufacturingDate && it.manufacturingDate) cur.manufacturingDate = it.manufacturingDate;
        if (!cur.expiryDate && it.expiryDate) cur.expiryDate = it.expiryDate;
        map.set(key, cur);
      });
    });
    return Array.from(map.values());
  }, [product.openingBatches, product.id, vouchers]);

  // Filter Transactions list based on filters
  const filteredTransactions = React.useMemo(() => {
    return productTransactions.filter(tx => {
      // Search text match
      const matchesSearch = 
        tx.voucherNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        tx.partyName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        tx.type?.toLowerCase().includes(searchTerm.toLowerCase());
      
      // Voucher type match
      const matchesType = voucherTypeFilter === 'ALL' || tx.type === voucherTypeFilter;

      // Date range match
      const matchesFromDate = !dateFrom || new Date(tx.date) >= new Date(dateFrom);
      const matchesToDate = !dateTo || new Date(tx.date) <= new Date(dateTo);

      return matchesSearch && matchesType && matchesFromDate && matchesToDate;
    });
  }, [productTransactions, searchTerm, voucherTypeFilter, dateFrom, dateTo]);

  // Export to Excel helper
  const handleExportExcel = () => {
    const dataToExport = filteredTransactions.map(tx => ({
      'Date': tx.date,
      'Voucher Type': tx.type,
      'Voucher No': tx.voucherNumber,
      'Party Name / Particulars': tx.partyName,
      'Transaction Flow': tx.flowType,
      'Godown Location': tx.godownName + (tx.destinationGodownName ? ` ➔ ${tx.destinationGodownName}` : ''),
      'Quantity': tx.quantity,
      'Rate': tx.rate,
      'Amount': tx.amount,
      'Closing Qty': tx.closingQty,
      'Closing Value': tx.closingValue
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Item Ledger");
    XLSX.writeFile(wb, `${product.name.replace(/\s+/g, '_')}_Summary.xlsx`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-[#e8eef5] w-full max-w-5xl rounded-xl border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden modal-content font-sans">
        
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <Package className="text-amber-300 w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-amber-300 tracking-tight truncate">{product.name}</h2>
              <p className="text-[11px] text-sky-200 font-medium mt-0.5 truncate">
                Group: {product.stockGroup || 'Primary'} · {product.hsnCode ? `HSN Code: ${product.hsnCode}` : 'No HSN Code'} · Unit: {product.unit} · GST Rate: {product.gstRate}%
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] font-mono text-white/90">
                {product.sku?.trim() && (
                  <span>SKU: <strong className="text-amber-200">{product.sku}</strong></span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Barcode size={12} className="text-amber-300" />
                  <span>
                    {product.barcode?.trim() ? product.barcode : `${getProductBarcode(product)} (Auto)`}
                    {product.barcodeType ? ` · ${product.barcodeType}` : ''}
                  </span>
                </span>
                {(product.additionalBarcodes?.length || 0) > 0 && (
                  <span className="text-sky-200">
                    Extra: {product.additionalBarcodes!.join(', ')}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onPrintLabel && (
              <button
                type="button"
                onClick={() => onPrintLabel(product)}
                className="px-2.5 py-1 text-slate-950 bg-amber-400 hover:bg-amber-300 font-bold text-xs rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Printer size={13} /> <span>Print Label</span>
              </button>
            )}
            <button 
              type="button"
              onClick={onClose} 
              className="px-2.5 py-1 text-white bg-white/15 hover:bg-white/25 font-bold font-mono text-xs border border-white/20 rounded-lg transition-colors flex items-center gap-1 cursor-pointer shrink-0"
            >
              <X size={14} /> <span>Esc</span>
            </button>
          </div>
        </div>

        {/* Modal Content container */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          
          {/* Summary Bento Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            
            {/* Left/Middle: Flow Totals */}
            <div className="md:col-span-2 bg-white border border-slate-200 p-4 rounded-xl shadow-xs grid grid-cols-2 md:grid-cols-4 gap-3">
              
              {/* Opening Stock Card */}
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <p className="text-[10px] uppercase text-slate-500 font-bold tracking-wider">Opening Stock</p>
                <p className="text-sm font-bold text-[#0f2942] font-mono tabular-nums mt-1.5">
                  {(aggregateStats.openingStock).toFixed(product.decimalPlaces || 0)} <span className="text-xs text-slate-500 font-sans">{product.unit}</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Valued: <span className="font-semibold text-slate-800 tabular-nums">{formatCurrency(aggregateStats.openingValue)}</span>
                </p>
              </div>

              {/* Inwards (Total Added) */}
              <div className="border border-emerald-200 rounded-lg p-3 bg-emerald-50/60">
                <div className="flex items-center gap-1">
                  <ArrowDownLeft size={12} className="text-emerald-700" />
                  <p className="text-[10px] uppercase text-emerald-800 font-bold tracking-wider">Total Inwards</p>
                </div>
                <p className="text-sm font-bold text-emerald-800 font-mono tabular-nums mt-1.5">
                  +{(aggregateStats.inwardQty).toFixed(product.decimalPlaces || 0)} <span className="text-xs text-slate-500 font-sans">{product.unit}</span>
                </p>
                <p className="text-[11px] text-emerald-700 mt-1 font-medium tabular-nums">
                  Valued: <span>{formatCurrency(aggregateStats.inwardVal)}</span>
                </p>
              </div>

              {/* Outwards (Total Dispatched) */}
              <div className="border border-rose-200 rounded-lg p-3 bg-rose-50/60">
                <div className="flex items-center gap-1">
                  <ArrowUpRight size={12} className="text-rose-700" />
                  <p className="text-[10px] uppercase text-rose-800 font-bold tracking-wider">Total Outwards</p>
                </div>
                <p className="text-sm font-bold text-rose-800 font-mono tabular-nums mt-1.5">
                  -{(aggregateStats.outwardQty).toFixed(product.decimalPlaces || 0)} <span className="text-xs text-slate-500 font-sans">{product.unit}</span>
                </p>
                <p className="text-[11px] text-rose-700 mt-1 font-medium tabular-nums">
                  Valued: <span>{formatCurrency(aggregateStats.outwardVal)}</span>
                </p>
              </div>

              {/* Closing Stock Card */}
              <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/70">
                <p className="text-[10px] uppercase text-[#0f2942] font-bold tracking-wider">Closing Stock</p>
                <p className="text-sm font-bold text-[#0f2942] font-mono tabular-nums mt-1.5">
                  {(aggregateStats.closingStock).toFixed(product.decimalPlaces || 0)} <span className="text-xs text-slate-500 font-sans">{product.unit}</span>
                </p>
                <p className="text-[11px] text-[#0f2942] mt-1 font-semibold tabular-nums">
                  Value: <span>{formatCurrency(aggregateStats.closingValue)}</span>
                </p>
              </div>

            </div>

            {/* Right: Godown stocking breakdown */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col overflow-hidden text-xs">
              <div className="flex items-center gap-1.5 px-4 py-2.5 bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase tracking-wider">
                <Layers size={13} />
                <span>Godown Stock Status</span>
              </div>
              
              <div className="flex-1 overflow-y-auto max-h-[140px] p-3 space-y-1.5 divide-y divide-slate-100">
                {godownStockBreakdown.map((Break, i) => (
                  <div key={i} className="flex justify-between items-center py-1.5 text-xs first:pt-0">
                    <span className="text-slate-600 font-medium">{Break.name}</span>
                    <span className={`font-bold font-mono tabular-nums ${Break.stock < 0 ? 'text-rose-700' : 'text-[#0f2942]'}`}>
                      {Break.stock.toFixed(product.decimalPlaces || 0)} {product.unit}
                    </span>
                  </div>
                ))}
                {godownStockBreakdown.length === 0 && (
                  <p className="text-center text-slate-400 py-4 text-xs">No active godown stocks</p>
                )}
              </div>
            </div>

          </div>

          {batchStockBreakdown.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden text-xs">
              <div className="flex items-center justify-between px-4 py-2 bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase tracking-wider">
                <span>Batch-wise Details (Opening &amp; Movement)</span>
                <span className="font-mono">{batchStockBreakdown.length} Batch(es)</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Batch No.</th>
                      <th className="py-2 px-3">Mfg Date</th>
                      <th className="py-2 px-3">Exp Date</th>
                      <th className="py-2 px-3 text-right">Available Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchStockBreakdown.map((b, bIdx) => (
                      <tr key={bIdx} className="hover:bg-slate-50/70">
                        <td className="py-1.5 px-3 font-mono font-bold text-[#0f2942]">{b.batchNumber}</td>
                        <td className="py-1.5 px-3 font-mono text-slate-600">{b.manufacturingDate || '-'}</td>
                        <td className="py-1.5 px-3 font-mono text-slate-600">{b.expiryDate || '-'}</td>
                        <td className={`py-1.5 px-3 text-right font-mono font-bold ${b.qty < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {b.qty.toFixed(product.decimalPlaces || 0)} {product.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Table Filters & Toolbar */}
          <div className="bg-white border border-slate-200 p-3.5 rounded-xl shadow-xs space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#0f2942] uppercase tracking-wider">
                <Landmark size={14} className="text-blue-600" />
                <span>Product Transaction Ledger / Item History</span>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="px-3 py-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet size={13} /> Export Excel
                </button>
                <div className="text-slate-500 text-[11px] font-mono tabular-nums">
                  {filteredTransactions.length} of {productTransactions.length} entries
                </div>
              </div>
            </div>

            {/* Filters layout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
              
              {/* Search */}
              <div className="relative">
                <span className="absolute inset-y-0 left-0 flex items-center pl-2.5 pointer-events-none text-slate-400">
                  <Search size={14} />
                </span>
                <input
                  type="text"
                  placeholder="Voucher No, Party name..."
                  className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-[#0f2942]"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              {/* Type select */}
              <div>
                <select
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-[#0f2942]"
                  value={voucherTypeFilter}
                  onChange={(e) => setVoucherTypeFilter(e.target.value)}
                >
                  <option value="ALL">All Voucher Types</option>
                  <option value="Sales">Sales Vouchers</option>
                  <option value="Purchase">Purchase Vouchers</option>
                  <option value="Credit Note">Credit Note / Sales Return</option>
                  <option value="Debit Note">Debit Note / Purchase Return</option>
                  <option value="Stock Journal">Stock Journal</option>
                  <option value="Delivery Note">Delivery Note</option>
                  <option value="Receipt Note">Receipt Note</option>
                  <option value="Manufacturing Journal">Manufacturing Journal</option>
                  <option value="Physical Stock">Physical Stock</option>
                </select>
              </div>

              {/* Date From */}
              <div className="relative flex items-center">
                <span className="absolute left-2.5 text-[10px] uppercase tracking-wider text-slate-500 font-bold">From</span>
                <input
                  type="date"
                  className="w-full pl-12 pr-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 font-mono"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                />
              </div>

              {/* Date To */}
              <div className="relative flex items-center">
                <span className="absolute left-2.5 text-[10px] uppercase tracking-wider text-slate-500 font-bold">To</span>
                <input
                  type="date"
                  className="w-full pl-9 pr-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 font-mono"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                />
              </div>

              {/* Reset filter */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setVoucherTypeFilter('ALL');
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="w-full bg-slate-100 border border-slate-300 hover:bg-slate-200 text-slate-700 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw size={12} /> Reset Filters
                </button>
              </div>

            </div>
          </div>

          {/* Transactions Table */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden flex-1 flex flex-col">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#0f2942] text-amber-300 font-bold text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Voc Type</th>
                    <th className="py-2.5 px-3">Doc No.</th>
                    <th className="py-2.5 px-3">Account / Party</th>
                    <th className="py-2.5 px-3 text-center">Godown</th>
                    <th className="py-2.5 px-3 text-right">Inwards Qty</th>
                    <th className="py-2.5 px-3 text-right">Outwards Qty</th>
                    <th className="py-2.5 px-3 text-right">Rate</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 text-right">Closing Bal.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 bg-white">
                  {filteredTransactions.map((tx, idx) => (
                    <tr 
                      key={idx} 
                      className="hover:bg-blue-50/70 transition-colors text-slate-800"
                    >
                      {/* Date */}
                      <td className="py-2 px-3 whitespace-nowrap text-slate-600 font-mono tabular-nums">
                        {tx.date}
                      </td>

                      {/* Voc Type */}
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 font-bold uppercase text-[10px] rounded-md ${
                          tx.flowType === 'IN' 
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                            : tx.flowType === 'OUT'
                            ? 'bg-rose-50 text-rose-800 border border-rose-200'
                            : 'bg-blue-50 text-[#0f2942] border border-blue-200'
                        }`}>
                          {tx.type}
                        </span>
                      </td>

                      {/* Number */}
                      <td className="py-2 px-3 whitespace-nowrap font-bold font-mono text-[#0f2942]">
                        {tx.voucherNumber}
                      </td>

                      {/* Party Name */}
                      <td className="py-2 px-3 max-w-[210px] break-words text-slate-900 font-semibold">
                        <div>{tx.partyName}</div>
                        {(tx.batchNumber || tx.manufacturingDate || tx.expiryDate) && (
                          <div className="text-[10px] font-mono font-normal text-slate-600 mt-0.5">
                            {tx.batchNumber ? `Batch: ${tx.batchNumber}` : 'Batch'}
                            {tx.manufacturingDate && ` · Mfg: ${tx.manufacturingDate}`}
                            {tx.expiryDate && ` · Exp: ${tx.expiryDate}`}
                          </div>
                        )}
                      </td>

                      {/* Godown */}
                      <td className="py-2 px-3 text-slate-600 text-center text-[11px]">
                        {tx.destinationGodownName ? (
                          <div className="flex items-center justify-center gap-1 text-slate-500">
                            <span>{tx.godownName}</span>
                            <span className="text-blue-700 font-bold">&#10142;</span>
                            <span className="font-bold text-[#0f2942]">{tx.destinationGodownName}</span>
                          </div>
                        ) : (
                          <span>{tx.godownName}</span>
                        )}
                      </td>

                      {/* In Qty */}
                      <td className="py-2 px-3 text-right font-bold font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {tx.flowType === 'IN' ? `${tx.quantity.toFixed(product.decimalPlaces || 0)} ${product.unit}` : ''}
                      </td>

                      {/* Out Qty */}
                      <td className="py-2 px-3 text-right font-bold font-mono tabular-nums text-rose-700 whitespace-nowrap">
                        {tx.flowType === 'OUT' ? `${tx.quantity.toFixed(product.decimalPlaces || 0)} ${product.unit}` : ''}
                      </td>

                      {/* Rate */}
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatCurrency(tx.rate)}
                      </td>

                      {/* Amount */}
                      <td className="py-2 px-3 text-right font-bold font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatCurrency(tx.amount)}
                      </td>

                      {/* Running Bill-wise Closing Balance */}
                      <td className={`py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap ${tx.closingQty < 0 ? 'text-rose-700' : 'text-[#0c2038]'}`}>
                        <div className="font-bold">{tx.closingQty.toFixed(product.decimalPlaces || 0)} {product.unit}</div>
                        <div className="text-[10px] text-slate-500">{formatCurrency(tx.closingValue)}</div>
                      </td>
                    </tr>
                  ))}

                  {filteredTransactions.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400 text-xs">
                        No transactions found matching selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>

                {filteredTransactions.length > 0 && (
                  <tfoot className="bg-slate-100 border-t-2 border-[#0f2942]/30 font-bold text-[#0f2942] font-mono tabular-nums text-xs">
                    <tr>
                      <td colSpan={5} className="py-2.5 px-3 font-sans">Filtered Totals</td>
                      <td className="py-2.5 px-3 text-right text-emerald-800">
                        {filteredTransactions
                          .filter(tx => tx.flowType === 'IN')
                          .reduce((sum, tx) => sum + tx.quantity, 0)
                          .toFixed(product.decimalPlaces || 0)} {product.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right text-rose-800">
                        {filteredTransactions
                          .filter(tx => tx.flowType === 'OUT')
                          .reduce((sum, tx) => sum + tx.quantity, 0)
                          .toFixed(product.decimalPlaces || 0)} {product.unit}
                      </td>
                      <td className="py-2.5 px-3"></td>
                      <td className="py-2.5 px-3 text-right text-[#0f2942]">
                        {formatCurrency(
                          filteredTransactions.reduce((sum, tx) => sum + tx.amount, 0)
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#0c2038]">
                        {aggregateStats.closingStock.toFixed(product.decimalPlaces || 0)} {product.unit}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

        </div>

        {/* Modal Footer */}
        <div className="bg-[#0f2942] px-5 py-2.5 border-t border-slate-700/60 text-sky-200 font-sans text-[11px] flex items-center justify-between gap-3">
          <span>Tip: Filter by Voucher type or Date to narrow records. Press Esc to close.</span>
          <button 
            type="button" 
            onClick={onClose} 
            className="px-4 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs rounded-lg transition-colors cursor-pointer shrink-0"
          >
            Close Summary
          </button>
        </div>

      </div>
    </div>
  );
}
