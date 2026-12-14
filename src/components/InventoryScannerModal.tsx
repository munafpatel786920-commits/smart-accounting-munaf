import React, { useMemo, useRef, useState } from 'react';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Product, UnitMaster } from '../types';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { parsePriceList, ParsedPriceListItem } from '../services/geminiService';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  X,
  Upload,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  Check,
  Package
} from 'lucide-react';

interface InventoryScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currencySymbol: string;
  defaultTaxRate?: number;
  products: Product[];
  stockGroups: { id?: string; name?: string }[];
  units: UnitMaster[];
  defaultGroupName?: string;
  onImported?: (info: { createdCount: number; updatedCount: number }) => void;
}

interface ReviewItemRow {
  id: string;
  selected: boolean;
  existingProductId: string;
  name: string;
  stockGroup: string;
  hsnCode: string;
  unit: string;
  openingStock: number;
  purchasePrice: number;
  salesPrice: number;
  gstRate: number;
}

const DEFAULT_UNITS = ['Pcs', 'Kg', 'Ltr', 'Mtr', 'Box', 'Nos'];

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

const parseNum = (raw: any): number => {
  if (typeof raw === 'number') return isNaN(raw) ? 0 : Math.max(0, raw);
  if (raw === null || raw === undefined) return 0;
  const cleaned = String(raw).replace(/[,₹$€£%\s]/g, '').trim();
  const n = parseFloat(cleaned);
  return isNaN(n) ? 0 : Math.max(0, n);
};

export default function InventoryScannerModal({
  isOpen,
  onClose,
  companyId,
  currencySymbol,
  defaultTaxRate = 18,
  products,
  stockGroups,
  units,
  defaultGroupName,
  onImported
}: InventoryScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [sourceTitle, setSourceTitle] = useState('');
  const [duplicateMode, setDuplicateMode] = useState<'SKIP' | 'UPDATE'>('SKIP');
  const [rows, setRows] = useState<ReviewItemRow[]>([]);

  const existingProductMap = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach(p => {
      if (p.id && p.name) {
        map.set(p.name.trim().toLowerCase(), p);
      }
    });
    return map;
  }, [products]);

  const availableGroupOptions = useMemo(() => {
    const set = new Set<string>(['Primary']);
    if (defaultGroupName && defaultGroupName !== 'ALL') set.add(defaultGroupName);
    stockGroups.forEach(g => {
      if (g.name?.trim()) set.add(g.name.trim());
    });
    rows.forEach(r => {
      if (r.stockGroup?.trim()) set.add(r.stockGroup.trim());
    });
    return Array.from(set).sort((a, b) => (a === 'Primary' ? -1 : b === 'Primary' ? 1 : a.localeCompare(b)));
  }, [stockGroups, rows, defaultGroupName]);

  const availableUnitOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_UNITS);
    units.forEach(u => {
      if (u.symbol?.trim()) set.add(u.symbol.trim());
    });
    rows.forEach(r => {
      if (r.unit?.trim()) set.add(r.unit.trim());
    });
    return Array.from(set);
  }, [units, rows]);

  const buildReviewRows = (parsedItems: ParsedPriceListItem[], dupMode: 'SKIP' | 'UPDATE'): ReviewItemRow[] => {
    const seenInBatch = new Set<string>();
    const output: ReviewItemRow[] = [];

    parsedItems.forEach((it, idx) => {
      const cleanName = (it.name || '').trim();
      if (!cleanName) return;
      const key = cleanName.toLowerCase();
      if (seenInBatch.has(key)) return;
      seenInBatch.add(key);

      const matched = existingProductMap.get(key);
      const fallbackGroup =
        defaultGroupName && defaultGroupName !== 'ALL' && (!it.stockGroup || it.stockGroup === 'Primary')
          ? defaultGroupName
          : it.stockGroup || 'Primary';

      output.push({
        id: `invscan_${Date.now()}_${idx}`,
        selected: !matched || dupMode === 'UPDATE',
        existingProductId: matched?.id || '',
        name: cleanName,
        stockGroup: fallbackGroup,
        hsnCode: (it.hsnCode || '').trim(),
        unit: (it.unit || '').trim() || 'Pcs',
        openingStock: Math.max(0, Number(it.openingStock) || 0),
        purchasePrice: Number((Math.max(0, Number(it.purchasePrice) || 0)).toFixed(2)),
        salesPrice: Number((Math.max(0, Number(it.salesPrice) || 0)).toFixed(2)),
        gstRate: Math.min(100, Math.max(0, Number(it.gstRate) || 0))
      });
    });

    return output;
  };

  const handleDuplicateModeChange = (mode: 'SKIP' | 'UPDATE') => {
    setDuplicateMode(mode);
    setRows(prev =>
      prev.map(r => (r.existingProductId ? { ...r, selected: mode === 'UPDATE' } : r))
    );
  };

  const tryDirectSpreadsheetParse = (sheetRows: any[][]): ParsedPriceListItem[] | null => {
    if (!sheetRows || sheetRows.length < 2) return null;

    let headerIdx = -1;
    let cols = {
      name: -1,
      group: -1,
      hsn: -1,
      unit: -1,
      qty: -1,
      purchase: -1,
      sales: -1,
      gst: -1
    };

    for (let r = 0; r < Math.min(12, sheetRows.length); r++) {
      const row = sheetRows[r] || [];
      const cells = row.map(c => String(c || '').toLowerCase().trim());

      const nameCol = cells.findIndex(c => /^(product\s*name|item\s*name|stock\s*item|item|product|particulars|description|name)$/.test(c) || c.includes('item name') || c.includes('product name'));
      const groupCol = cells.findIndex(c => /(stock\s*group|category|group|brand)/.test(c));
      const hsnCol = cells.findIndex(c => /(hsn|sac)/.test(c));
      const unitCol = cells.findIndex(c => /^(unit|uom|units|per)$/.test(c));
      const qtyCol = cells.findIndex(c => /(opening\s*stock|current\s*stock|qty|quantity|stock)/.test(c) && !/group|value|amount/.test(c));
      const purchaseCol = cells.findIndex(c => /(purchase|cost|buying|landing|dealer)/.test(c));
      const salesCol = cells.findIndex(c => /(sales|selling|mrp|retail|rate|price)/.test(c) && !/purchase|cost|buying/.test(c));
      const gstCol = cells.findIndex(c => /(gst|tax\s*%|tax\s*rate|igst)/.test(c));

      if (nameCol !== -1 && (purchaseCol !== -1 || salesCol !== -1 || qtyCol !== -1 || hsnCol !== -1)) {
        headerIdx = r;
        cols = { name: nameCol, group: groupCol, hsn: hsnCol, unit: unitCol, qty: qtyCol, purchase: purchaseCol, sales: salesCol, gst: gstCol };
        break;
      }
    }

    if (headerIdx === -1) return null;

    const extracted: ParsedPriceListItem[] = [];
    for (let r = headerIdx + 1; r < sheetRows.length; r++) {
      const row = sheetRows[r] || [];
      const name = String(row[cols.name] || '').trim();
      if (!name || /^total$/i.test(name)) continue;

      const stockGroup = cols.group !== -1 ? String(row[cols.group] || '').trim() || 'Primary' : 'Primary';
      const hsnCode = cols.hsn !== -1 ? String(row[cols.hsn] || '').trim() : '';
      const unit = cols.unit !== -1 ? String(row[cols.unit] || '').trim() || 'Pcs' : 'Pcs';
      const openingStock = cols.qty !== -1 ? parseNum(row[cols.qty]) : 0;
      const purchasePrice = cols.purchase !== -1 ? parseNum(row[cols.purchase]) : 0;
      const salesPrice = cols.sales !== -1 ? parseNum(row[cols.sales]) : 0;
      const gstRate = cols.gst !== -1 ? parseNum(row[cols.gst]) : Number(defaultTaxRate) || 18;

      extracted.push({
        name,
        stockGroup,
        hsnCode,
        unit,
        openingStock,
        purchasePrice,
        salesPrice,
        gstRate
      });
    }

    return extracted.length > 0 ? extracted : null;
  };

  const handleFileSelect = async (file: File) => {
    setScanError(null);
    setUploadedFileName(file.name);
    setSourceTitle('');
    setRows([]);
    setIsScanning(true);

    try {
      const lower = file.name.toLowerCase();
      const isSpreadsheet =
        lower.endsWith('.xlsx') ||
        lower.endsWith('.xls') ||
        lower.endsWith('.csv') ||
        file.type.includes('spreadsheet') ||
        file.type === 'text/csv';

      const existingGroupNames = stockGroups.map(g => g.name || '').filter(Boolean);
      const existingUnitSymbols = units.map(u => u.symbol || '').filter(Boolean);
      const existingProdNames = products.map(p => p.name || '').filter(Boolean);

      if (isSpreadsheet) {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const sheetRows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });

        const directItems = tryDirectSpreadsheetParse(sheetRows);
        if (directItems && directItems.length > 0) {
          setRows(buildReviewRows(directItems, duplicateMode));
          toast.success(`Extracted ${directItems.length} stock items from ${file.name}`);
          return;
        }

        const csvText = XLSX.utils.sheet_to_csv(ws);
        if (!csvText.trim()) {
          throw new Error('Spreadsheet appears to be empty.');
        }

        const aiRes = await parsePriceList({
          textContent: csvText,
          fileName: file.name,
          defaultTaxRate,
          existingStockGroups: existingGroupNames,
          existingUnits: existingUnitSymbols,
          existingProducts: existingProdNames
        });

        if (!aiRes.items.length) {
          throw new Error('No stock items could be extracted from this spreadsheet.');
        }
        setSourceTitle(aiRes.sourceTitle || '');
        setRows(buildReviewRows(aiRes.items, duplicateMode));
        toast.success(`Scanned ${aiRes.items.length} stock items from ${file.name}`);
        return;
      }

      const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
      const isImage = /\.(jpg|jpeg|png|webp|gif)$/i.test(lower) || file.type.startsWith('image/');
      if (!isPdf && !isImage) {
        throw new Error('Please upload a PDF, Photo (JPG/PNG/WEBP), Excel (.xlsx/.xls), or CSV price list.');
      }
      if (file.size > 18 * 1024 * 1024) {
        throw new Error('File exceeds 18 MB limit. Please upload a smaller PDF or image.');
      }

      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });

      const resolvedMime =
        file.type ||
        (isPdf ? 'application/pdf' : lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg');

      const aiRes = await parsePriceList({
        fileBase64: base64Data,
        mimeType: resolvedMime,
        fileName: file.name,
        defaultTaxRate,
        existingStockGroups: existingGroupNames,
        existingUnits: existingUnitSymbols,
        existingProducts: existingProdNames
      });

      if (!aiRes.items.length) {
        throw new Error('No stock items were found in this document.');
      }

      setSourceTitle(aiRes.sourceTitle || '');
      setRows(buildReviewRows(aiRes.items, duplicateMode));
      toast.success(`Scanned ${aiRes.items.length} stock items automatically`);
    } catch (err: any) {
      console.error('Inventory scan error:', err);
      const msg = err?.message || 'Failed to scan price list.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setIsScanning(false);
    }
  };

  const updateRow = (id: string, patch: Partial<ReviewItemRow>) => {
    setRows(prev =>
      prev.map(r => {
        if (r.id !== id) return r;
        const next = { ...r, ...patch };
        if ('name' in patch) {
          const matched = existingProductMap.get(next.name.trim().toLowerCase());
          next.existingProductId = matched?.id || '';
        }
        return next;
      })
    );
  };

  const removeRow = (id: string) => {
    setRows(prev => prev.filter(r => r.id !== id));
  };

  const selectedRows = useMemo(() => rows.filter(r => r.selected && r.name.trim().length > 0), [rows]);

  const counts = useMemo(() => {
    let createCount = 0;
    let updateCount = 0;
    selectedRows.forEach(r => {
      if (r.existingProductId && duplicateMode === 'UPDATE') updateCount++;
      else if (!r.existingProductId) createCount++;
    });
    return { createCount, updateCount, totalSelected: createCount + updateCount };
  }, [selectedRows, duplicateMode]);

  const handleSaveItems = async () => {
    if (counts.totalSelected === 0) {
      toast.error('Please select at least one item to import or update.');
      return;
    }

    setIsSaving(true);
    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      const currentUser = useLocalStore ? authService.getUser() : auth.currentUser;
      const uid = currentUser?.uid || 'system';
      const nowIso = new Date().toISOString();

      // Track existing stock groups & units so missing ones are auto-created once
      const knownGroups = new Set<string>(['primary']);
      stockGroups.forEach(g => {
        if (g.name?.trim()) knownGroups.add(g.name.trim().toLowerCase());
      });

      const knownUnits = new Set<string>(DEFAULT_UNITS.map(u => u.toLowerCase()));
      units.forEach(u => {
        if (u.symbol?.trim()) knownUnits.add(u.symbol.trim().toLowerCase());
      });

      const ensureStockGroup = async (groupName: string): Promise<string> => {
        const clean = (groupName || '').trim() || 'Primary';
        const key = clean.toLowerCase();
        if (knownGroups.has(key)) return clean;

        const payload = cleanUndefined({
          name: clean,
          parentGroup: 'Primary',
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });
        if (useLocalStore) {
          await dataService.addDocument('stockGroups', payload);
        } else {
          await addDoc(collection(db, 'stockGroups'), payload);
        }
        knownGroups.add(key);
        return clean;
      };

      const ensureUnit = async (unitSymbol: string): Promise<string> => {
        const clean = (unitSymbol || '').trim() || 'Pcs';
        const key = clean.toLowerCase();
        if (knownUnits.has(key)) return clean;

        const payload = cleanUndefined({
          symbol: clean,
          formalName: clean,
          uqc: 'OTH-OTHERS',
          decimalPlaces: 0,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });
        if (useLocalStore) {
          await dataService.addDocument('units', payload);
        } else {
          await addDoc(collection(db, 'units'), payload);
        }
        knownUnits.add(key);
        return clean;
      };

      const createdNamesInBatch = new Set<string>();
      let createdCount = 0;
      let updatedCount = 0;

      for (const row of selectedRows) {
        const cleanName = row.name.trim();
        const key = cleanName.toLowerCase();

        if (row.existingProductId) {
          if (duplicateMode !== 'UPDATE') continue;

          const resolvedGroup = await ensureStockGroup(row.stockGroup);
          const resolvedUnit = await ensureUnit(row.unit);
          const existing = products.find(p => p.id === row.existingProductId);

          const updatePayload = cleanUndefined({
            stockGroup: resolvedGroup,
            hsnCode: row.hsnCode.trim(),
            unit: resolvedUnit,
            purchasePrice: Number(row.purchasePrice) || 0,
            salesPrice: Number(row.salesPrice) || 0,
            gstRate: Number(row.gstRate) || 0,
            taxability: (Number(row.gstRate) || 0) > 0 ? 'Taxable' : 'Exempt',
            ...(row.openingStock > 0 && existing
              ? {
                  openingStock: row.openingStock,
                  stockQuantity: Number(existing.stockQuantity || 0) - Number(existing.openingStock || 0) + row.openingStock
                }
              : {})
          });

          if (useLocalStore) {
            await dataService.updateDocument('products', row.existingProductId, updatePayload);
          } else {
            await updateDoc(doc(db, 'products', row.existingProductId), updatePayload);
          }
          updatedCount++;
          continue;
        }

        if (createdNamesInBatch.has(key) || existingProductMap.has(key)) continue;
        createdNamesInBatch.add(key);

        const resolvedGroup = await ensureStockGroup(row.stockGroup);
        const resolvedUnit = await ensureUnit(row.unit);

        const productPayload: Omit<Product, 'id'> = cleanUndefined({
          name: cleanName,
          stockGroup: resolvedGroup,
          hsnCode: row.hsnCode.trim(),
          unit: resolvedUnit,
          openingStock: Number(row.openingStock) || 0,
          stockQuantity: Number(row.openingStock) || 0,
          purchasePrice: Number(row.purchasePrice) || 0,
          salesPrice: Number(row.salesPrice) || 0,
          gstRate: Number(row.gstRate) || 0,
          taxability: (Number(row.gstRate) || 0) > 0 ? 'Taxable' : 'Exempt',
          decimalPlaces: 0,
          companyId,
          createdBy: uid,
          createdAt: nowIso
        });

        if (useLocalStore) {
          await dataService.addDocument('products', productPayload);
        } else {
          await addDoc(collection(db, 'products'), productPayload);
        }
        createdCount++;
      }

      const parts: string[] = [];
      if (createdCount > 0) parts.push(`${createdCount} new items added`);
      if (updatedCount > 0) parts.push(`${updatedCount} items updated`);
      toast.success(parts.length > 0 ? parts.join(' & ') + '!' : 'No changes applied.');

      onImported?.({ createdCount, updatedCount });
      setRows([]);
      onClose();
    } catch (err: any) {
      console.error('Error importing scanned stock items:', err);
      toast.error('Failed to save stock items: ' + (err?.message || 'Unknown error'));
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
                Scan Stock Items & Price List
              </h2>
              <p className="text-xs text-sky-200">
                Upload price list, product catalogue, or inventory sheet (PDF, Photo, Excel, CSV) to bulk-create Stock Items, Groups, Units, HSN & Rates.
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
          {/* Upload Zone */}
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
                if (file) handleFileSelect(file);
                e.target.value = '';
              }}
            />

            {isScanning ? (
              <div className="py-4 flex flex-col items-center gap-3">
                <Loader2 size={32} className="text-[#0f2942] animate-spin" />
                <div>
                  <p className="text-sm font-bold text-[#0f2942]">
                    Scanning & Extracting Stock Items ({uploadedFileName})...
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Reading product names, categories, units, HSN codes, stock & rates...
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
                    Click to upload or drag & drop Inventory Sheet / Price List
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Supports PDF Price Lists, Catalogue Photos (JPG/PNG/WEBP), Excel (.xlsx/.xls), and CSV
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-3 text-[11px] font-semibold text-slate-600 mt-1">
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md"><FileText size={12} /> PDF</span>
                  <span className="flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-md"><ImageIcon size={12} /> Catalogue Photo</span>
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

          {rows.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              {/* Review Toolbar */}
              <div className="bg-slate-100 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0f2942] flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-600" />
                    <span>
                      Extracted {rows.length} Stock Items {uploadedFileName ? `from ${uploadedFileName}` : ''}
                    </span>
                  </h3>
                  {sourceTitle && (
                    <p className="text-[11px] text-slate-600 mt-0.5">Document: {sourceTitle}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs">
                    <span className="font-bold text-slate-600">If item exists:</span>
                    <select
                      value={duplicateMode}
                      onChange={(e) => handleDuplicateModeChange(e.target.value as 'SKIP' | 'UPDATE')}
                      className="font-bold text-[#0f2942] bg-transparent outline-none cursor-pointer"
                    >
                      <option value="SKIP">Skip existing items</option>
                      <option value="UPDATE">Update rates & HSN</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setRows(prev => [
                        ...prev,
                        {
                          id: `invscan_${Date.now()}`,
                          selected: true,
                          existingProductId: '',
                          name: '',
                          stockGroup: defaultGroupName && defaultGroupName !== 'ALL' ? defaultGroupName : 'Primary',
                          hsnCode: '',
                          unit: 'Pcs',
                          openingStock: 0,
                          purchasePrice: 0,
                          salesPrice: 0,
                          gstRate: defaultTaxRate
                        }
                      ])
                    }
                    className="text-xs font-bold text-[#0f2942] hover:text-blue-700 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={14} /> Add Row
                  </button>

                  <button
                    type="button"
                    onClick={() => setRows(prev => prev.map(r => ({ ...r, selected: true })))}
                    className="text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setRows(prev => prev.map(r => ({ ...r, selected: false })))}
                    className="text-xs font-bold text-slate-600 hover:underline cursor-pointer"
                  >
                    None
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[46vh]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#0f2942] text-amber-300 text-[11px] uppercase sticky top-0 z-10">
                    <tr>
                      <th className="px-2.5 py-2.5 w-8 text-center">Use</th>
                      <th className="px-3 py-2.5 min-w-[200px]">Stock Item Name</th>
                      <th className="px-2.5 py-2.5 min-w-[140px]">Stock Group</th>
                      <th className="px-2 py-2.5 w-24">HSN</th>
                      <th className="px-2 py-2.5 w-24">Unit</th>
                      <th className="px-2 py-2.5 w-20 text-right">Qty</th>
                      <th className="px-2 py-2.5 w-24 text-right">Purchase ({currencySymbol})</th>
                      <th className="px-2 py-2.5 w-24 text-right">Sales ({currencySymbol})</th>
                      <th className="px-2 py-2.5 w-16 text-right">GST%</th>
                      <th className="px-2 py-2.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {rows.map(row => (
                      <tr key={row.id} className={row.selected ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/70 opacity-60'}>
                        <td className="px-2.5 py-2 text-center align-top pt-2.5">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) => updateRow(row.id, { selected: e.target.checked })}
                            className="w-4 h-4 accent-[#0f2942] cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2 align-top">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) => updateRow(row.id, { name: e.target.value })}
                            placeholder="Item name"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-bold text-[#0f2942] bg-white"
                          />
                          {row.existingProductId && (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded mt-1 ${
                                duplicateMode === 'UPDATE'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              <Package size={10} />
                              {duplicateMode === 'UPDATE' ? 'Will update existing' : 'Already exists'}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 align-top">
                          <input
                            type="text"
                            list="scanner-stock-groups"
                            value={row.stockGroup}
                            onChange={(e) => updateRow(row.id, { stockGroup: e.target.value })}
                            placeholder="Primary"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="text"
                            value={row.hsnCode}
                            onChange={(e) => updateRow(row.id, { hsnCode: e.target.value })}
                            placeholder="HSN"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono bg-white"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="text"
                            list="scanner-units"
                            value={row.unit}
                            onChange={(e) => updateRow(row.id, { unit: e.target.value })}
                            placeholder="Pcs"
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={row.openingStock}
                            onChange={(e) => updateRow(row.id, { openingStock: Math.max(0, Number(e.target.value) || 0) })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono text-right bg-white"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.purchasePrice}
                            onChange={(e) => updateRow(row.id, { purchasePrice: Math.max(0, Number(e.target.value) || 0) })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono text-right bg-white"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.salesPrice}
                            onChange={(e) => updateRow(row.id, { salesPrice: Math.max(0, Number(e.target.value) || 0) })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono font-bold text-right text-[#0f2942] bg-white"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max="100"
                            value={row.gstRate}
                            onChange={(e) => updateRow(row.id, { gstRate: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-mono text-right bg-white"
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

                <datalist id="scanner-stock-groups">
                  {availableGroupOptions.map(g => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
                <datalist id="scanner-units">
                  {availableUnitOptions.map(u => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
            <span className="font-bold text-[#0f2942]">
              New Items: {counts.createCount}
            </span>
            {counts.updateCount > 0 && (
              <span className="font-bold text-sky-700">
                Updates: {counts.updateCount}
              </span>
            )}
            <span className="text-slate-500">
              Total Stock Value Preview:{' '}
              {formatMoney(selectedRows.reduce((s, r) => s + r.openingStock * r.purchasePrice, 0))}
            </span>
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
              onClick={handleSaveItems}
              disabled={isSaving || isScanning || counts.totalSelected === 0}
              className="px-5 py-2 text-xs font-bold bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg shadow-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              <span>
                {isSaving
                  ? 'Saving Stock Items...'
                  : `Import ${counts.totalSelected} Stock ${counts.totalSelected === 1 ? 'Item' : 'Items'}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
