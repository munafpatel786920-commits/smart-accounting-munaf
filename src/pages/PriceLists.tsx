import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Layers,
  Percent,
  Plus,
  Printer,
  Save,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { useCompany } from '../contexts/CompanyContext';
import { authService, dataService } from '../services/dataService';
import { PriceList, PriceListItem, PriceListSlab, Product } from '../types';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import {
  applyBulkPercentageAdjustment,
  calculateMarginPercent,
  formatSlabSummary,
  sortSlabs,
} from '../lib/priceListUtils';
import { matchesProductSearch } from '../lib/barcodeUtils';

function getTodayIso() {
  const tzoffset = new Date().getTimezoneOffset() * 60000;
  return new Date(Date.now() - tzoffset).toISOString().split('T')[0];
}

function buildEmptyDraft(type: 'Sales' | 'Purchase' = 'Sales', name = ''): Omit<PriceList, 'id' | 'companyId' | 'createdBy' | 'createdAt'> {
  return {
    name,
    description: '',
    type,
    applicableFrom: getTodayIso(),
    isDefault: false,
    isActive: true,
    items: [],
  };
}

export default function PriceLists() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeCompany } = useCompany();
  const currencySymbol =
    activeCompany?.currencySymbol ||
    (activeCompany?.country === 'India' ? '₹' : activeCompany?.country ? '' : '₹');
  const formatCurrency = (amount: number) => formatCurrencyUtil(amount, currencySymbol);

  const [priceLists, setPriceLists] = useState<PriceList[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stockGroups, setStockGroups] = useState<{ id?: string; name: string }[]>([]);

  const [listFilterType, setListFilterType] = useState<'All' | 'Sales' | 'Purchase'>('All');
  const [listSearch, setListSearch] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [draft, setDraft] = useState<Omit<PriceList, 'id' | 'companyId' | 'createdBy' | 'createdAt'>>(buildEmptyDraft());
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [itemSearch, setItemSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [showOnlyConfigured, setShowOnlyConfigured] = useState(false);
  const [expandedSlabs, setExpandedSlabs] = useState<Set<string>>(new Set());
  const [bulkPercent, setBulkPercent] = useState<string>('10');
  const [deletingTarget, setDeletingTarget] = useState<PriceList | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initialSelectionAppliedRef = useRef(false);

  useEffect(() => {
    if (!activeCompany?.id) return;
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubPL = dataService.onSnapshotCollection<PriceList>(
      'priceLists',
      conditions,
      (fetched) => setPriceLists(fetched || []),
      (err) => {
        console.error('Error loading price lists:', err);
      }
    );
    const unsubP = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (fetched) => setProducts((fetched || []).sort((a, b) => a.name.localeCompare(b.name))),
      () => {}
    );
    const unsubSG = dataService.onSnapshotCollection<any>(
      'stockGroups',
      conditions,
      (fetched) => setStockGroups(fetched || []),
      () => {}
    );
    return () => {
      unsubPL();
      unsubP();
      unsubSG();
    };
  }, [activeCompany?.id]);

  // Handle ?action=create or ?mode=create query params
  useEffect(() => {
    const mode = searchParams.get('mode') || searchParams.get('action');
    if (mode === 'create') {
      startCreateNew('Sales', '');
      const next = new URLSearchParams(searchParams);
      next.delete('mode');
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Auto-select first list on initial load
  useEffect(() => {
    if (initialSelectionAppliedRef.current || isCreatingNew) return;
    if (priceLists.length > 0 && !selectedId) {
      initialSelectionAppliedRef.current = true;
      loadIntoDraft(priceLists[0]);
    }
  }, [priceLists, selectedId, isCreatingNew]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deletingTarget) {
          setDeletingTarget(null);
          return;
        }
        if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
          (document.activeElement as HTMLElement).blur();
          return;
        }
        navigate(-1);
      }
    };
    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (deletingTarget) return;
      ev.preventDefault();
      startCreateNew('Sales', '');
    };
    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (deletingTarget) return;
      if (isCreatingNew || selectedId) {
        ev.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('tally-alt-c', onAltC);
    window.addEventListener('tally-ctrl-a', onCtrlA);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('tally-alt-c', onAltC);
      window.removeEventListener('tally-ctrl-a', onCtrlA);
      window.removeEventListener('keydown', onKeyDown);
    };
  });

  const loadIntoDraft = (pl: PriceList) => {
    setSelectedId(pl.id || null);
    setIsCreatingNew(false);
    setDraft({
      name: pl.name || '',
      description: pl.description || '',
      type: pl.type === 'Purchase' ? 'Purchase' : 'Sales',
      applicableFrom: pl.applicableFrom || getTodayIso(),
      isDefault: Boolean(pl.isDefault),
      isActive: pl.isActive !== false,
      items: Array.isArray(pl.items)
        ? pl.items.map((it) => ({
            ...it,
            slabs: Array.isArray(it.slabs) ? it.slabs.map((s) => ({ ...s })) : [],
          }))
        : [],
    });
    setIsDirty(false);
    setExpandedSlabs(new Set());
  };

  const startCreateNew = (type: 'Sales' | 'Purchase' = 'Sales', presetName = '') => {
    setSelectedId(null);
    setIsCreatingNew(true);
    setDraft(buildEmptyDraft(type, presetName));
    setIsDirty(Boolean(presetName));
    setExpandedSlabs(new Set());
    window.setTimeout(() => nameInputRef.current?.focus(), 60);
  };

  const handleDuplicate = (pl: PriceList) => {
    setSelectedId(null);
    setIsCreatingNew(true);
    setDraft({
      name: `${pl.name} (Copy)`,
      description: pl.description || '',
      type: pl.type === 'Purchase' ? 'Purchase' : 'Sales',
      applicableFrom: getTodayIso(),
      isDefault: false,
      isActive: true,
      items: (pl.items || []).map((it) => ({
        ...it,
        slabs: Array.isArray(it.slabs) ? it.slabs.map((s) => ({ ...s })) : [],
      })),
    });
    setIsDirty(true);
    window.setTimeout(() => nameInputRef.current?.focus(), 60);
    toast.info(`Duplicated "${pl.name}" — rename and save.`);
  };

  const filteredPriceLists = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return priceLists
      .filter((pl) => {
        if (listFilterType !== 'All' && pl.type !== listFilterType) return false;
        if (!q) return true;
        return (
          pl.name.toLowerCase().includes(q) ||
          (pl.description || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isDefault && !b.isDefault) return -1;
        if (!a.isDefault && b.isDefault) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [priceLists, listFilterType, listSearch]);

  const groupOptions = useMemo(() => {
    const set = new Set<string>();
    stockGroups.forEach((sg) => sg.name && set.add(sg.name));
    products.forEach((p) => {
      if (p.stockGroup) set.add(p.stockGroup);
      else if (p.group) set.add(p.group);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [stockGroups, products]);

  const itemMap = useMemo(() => {
    const map = new Map<string, PriceListItem>();
    (draft.items || []).forEach((it) => {
      if (it.productId) map.set(it.productId, it);
    });
    return map;
  }, [draft.items]);

  const visibleProducts = useMemo(() => {
    const q = itemSearch.trim();
    return products.filter((p) => {
      if (!p.id) return false;
      if (groupFilter !== 'ALL' && (p.stockGroup || p.group || 'Primary') !== groupFilter) {
        return false;
      }
      if (showOnlyConfigured) {
        const entry = itemMap.get(p.id);
        if (!entry || ((Number(entry.rate) || 0) <= 0 && (Number(entry.discount) || 0) <= 0 && !(entry.slabs?.length))) {
          return false;
        }
      }
      if (!q) return true;
      return matchesProductSearch(p, q);
    });
  }, [products, itemSearch, groupFilter, showOnlyConfigured, itemMap]);

  const configuredCount = useMemo(() => {
    return (draft.items || []).filter(
      (it) => (Number(it.rate) || 0) > 0 || (Number(it.discount) || 0) > 0 || (it.slabs?.length || 0) > 0
    ).length;
  }, [draft.items]);

  const upsertDraftItem = (product: Product, patch: Partial<PriceListItem>) => {
    if (!product.id) return;
    setDraft((prev) => {
      const nextItems = [...(prev.items || [])];
      const idx = nextItems.findIndex((it) => it.productId === product.id);
      if (idx >= 0) {
        nextItems[idx] = { ...nextItems[idx], productName: product.name, unit: product.unit || 'Pcs', ...patch };
      } else {
        const stdRate = prev.type === 'Sales' ? Number(product.salesPrice) || 0 : Number(product.purchasePrice) || 0;
        nextItems.push({
          productId: product.id,
          productName: product.name,
          unit: product.unit || 'Pcs',
          rate: stdRate,
          discount: 0,
          slabs: [],
          ...patch,
        });
      }
      return { ...prev, items: nextItems };
    });
    setIsDirty(true);
  };

  const clearDraftItem = (productId: string) => {
    setDraft((prev) => ({
      ...prev,
      items: (prev.items || []).filter((it) => it.productId !== productId),
    }));
    setExpandedSlabs((prev) => {
      const next = new Set(prev);
      next.delete(productId);
      return next;
    });
    setIsDirty(true);
  };

  const toggleSlabRow = (productId: string) => {
    setExpandedSlabs((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const addSlab = (product: Product) => {
    if (!product.id) return;
    const existing = itemMap.get(product.id);
    const currentSlabs = sortSlabs(existing?.slabs);
    const lastSlab = currentSlabs[currentSlabs.length - 1];
    const nextFrom = lastSlab ? (Number(lastSlab.toQty || lastSlab.fromQty) || 0) + 1 : 1;
    const baseRate =
      existing && Number(existing.rate) > 0
        ? Number(existing.rate)
        : draft.type === 'Sales'
          ? Number(product.salesPrice) || 0
          : Number(product.purchasePrice) || 0;
    upsertDraftItem(product, {
      slabs: [...currentSlabs, { fromQty: nextFrom, rate: baseRate, discount: existing?.discount || 0 }],
    });
    setExpandedSlabs((prev) => new Set(prev).add(product.id!));
  };

  const updateSlab = (product: Product, slabIdx: number, patch: Partial<PriceListSlab>) => {
    if (!product.id) return;
    const existing = itemMap.get(product.id);
    const slabs = [...(existing?.slabs || [])];
    if (!slabs[slabIdx]) return;
    slabs[slabIdx] = { ...slabs[slabIdx], ...patch };
    upsertDraftItem(product, { slabs });
  };

  const removeSlab = (product: Product, slabIdx: number) => {
    if (!product.id) return;
    const existing = itemMap.get(product.id);
    const slabs = (existing?.slabs || []).filter((_, i) => i !== slabIdx);
    upsertDraftItem(product, { slabs });
  };

  const handleFillStandardRates = () => {
    if (visibleProducts.length === 0) return;
    setDraft((prev) => {
      const byId = new Map((prev.items || []).map((it) => [it.productId, it]));
      visibleProducts.forEach((p) => {
        if (!p.id) return;
        const stdRate = prev.type === 'Sales' ? Number(p.salesPrice) || 0 : Number(p.purchasePrice) || 0;
        const existing = byId.get(p.id);
        byId.set(p.id, {
          productId: p.id,
          productName: p.name,
          unit: p.unit || 'Pcs',
          rate: stdRate,
          discount: existing?.discount ?? 0,
          slabs: existing?.slabs ?? [],
        });
      });
      return { ...prev, items: Array.from(byId.values()) };
    });
    setIsDirty(true);
    toast.success(`Filled standard ${draft.type} rates for ${visibleProducts.length} items.`);
  };

  const handleApplyBulkPercent = (sign: 1 | -1) => {
    const num = Math.abs(Number(bulkPercent) || 0);
    if (num <= 0) {
      toast.error('Enter a valid percentage greater than 0.');
      return;
    }
    const targetIds = new Set(visibleProducts.map((p) => p.id!).filter(Boolean));
    if (targetIds.size === 0) return;
    setDraft((prev) => ({
      ...prev,
      items: applyBulkPercentageAdjustment(prev.items || [], products, prev.type, sign * num, targetIds),
    }));
    setIsDirty(true);
    toast.success(`Applied ${sign > 0 ? '+' : '-'}${num}% to ${targetIds.size} visible items.`);
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeCompany?.id) {
      toast.error('No active company selected');
      return;
    }
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      toast.error('Price list name is required');
      nameInputRef.current?.focus();
      return;
    }
    const dup = priceLists.find(
      (pl) =>
        pl.id !== selectedId &&
        pl.type === draft.type &&
        pl.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      toast.error(`A ${draft.type} price list named "${trimmedName}" already exists.`);
      return;
    }

    setSaving(true);
    try {
      const cleanedItems: PriceListItem[] = (draft.items || [])
        .filter((it) => it.productId)
        .map((it) => ({
          productId: it.productId,
          productName: it.productName || products.find((p) => p.id === it.productId)?.name || '',
          unit: it.unit || products.find((p) => p.id === it.productId)?.unit || 'Pcs',
          rate: Math.max(0, Number(it.rate) || 0),
          discount: Math.max(0, Math.min(100, Number(it.discount) || 0)),
          slabs: sortSlabs(it.slabs).map((s) => ({
            fromQty: Math.max(0, Number(s.fromQty) || 0),
            ...(s.toQty !== undefined && Number(s.toQty) > 0 ? { toQty: Number(s.toQty) } : {}),
            rate: Math.max(0, Number(s.rate) || 0),
            discount: Math.max(0, Math.min(100, Number(s.discount) || 0)),
          })),
        }))
        .filter((it) => it.rate > 0 || (it.discount || 0) > 0 || (it.slabs?.length || 0) > 0);

      const nowIso = new Date().toISOString();
      const existing = selectedId ? priceLists.find((p) => p.id === selectedId) : undefined;
      const uid = authService.getUser()?.uid || 'local-user';

      const payload: Omit<PriceList, 'id'> = {
        name: trimmedName,
        description: (draft.description || '').trim(),
        type: draft.type,
        applicableFrom: draft.applicableFrom || getTodayIso(),
        isDefault: Boolean(draft.isDefault),
        isActive: draft.isActive !== false,
        items: cleanedItems,
        companyId: activeCompany.id,
        createdBy: existing?.createdBy || uid,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      // If marked Default, unset other defaults of the same type
      if (payload.isDefault) {
        const otherDefaults = priceLists.filter(
          (pl) => pl.id && pl.id !== selectedId && pl.type === payload.type && pl.isDefault
        );
        for (const od of otherDefaults) {
          await dataService.updateDocument('priceLists', od.id!, { isDefault: false, updatedAt: nowIso });
        }
      }

      if (selectedId && !isCreatingNew) {
        await dataService.updateDocument('priceLists', selectedId, payload);
        toast.success(`Price list "${trimmedName}" updated`);
      } else {
        const created = await dataService.addDocument('priceLists', payload);
        const newId = typeof created === 'string' ? created : (created as any)?.id || null;
        if (newId) setSelectedId(newId);
        setIsCreatingNew(false);
        toast.success(`Price list "${trimmedName}" created`);
      }
      setIsDirty(false);
    } catch (err: any) {
      console.error('Error saving price list:', err);
      toast.error(err?.message || 'Failed to save price list');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingTarget?.id) return;
    try {
      await dataService.deleteDocument('priceLists', deletingTarget.id);
      toast.success(`Deleted "${deletingTarget.name}"`);
      if (selectedId === deletingTarget.id) {
        const remaining = priceLists.filter((pl) => pl.id !== deletingTarget.id);
        if (remaining.length > 0) loadIntoDraft(remaining[0]);
        else {
          setSelectedId(null);
          setIsCreatingNew(false);
          setDraft(buildEmptyDraft());
          setIsDirty(false);
        }
      }
      setDeletingTarget(null);
    } catch (err: any) {
      console.error('Error deleting price list:', err);
      toast.error(err?.message || 'Failed to delete price list');
    }
  };

  const handleExportCsv = () => {
    const rows = products.map((p) => {
      const entry = p.id ? itemMap.get(p.id) : undefined;
      return {
        SKU: p.sku || '',
        Barcode: p.barcode || '',
        'Item Name': p.name,
        Group: p.stockGroup || p.group || 'Primary',
        Unit: p.unit || 'Pcs',
        [`Standard ${draft.type} Rate`]:
          draft.type === 'Sales' ? Number(p.salesPrice) || 0 : Number(p.purchasePrice) || 0,
        'Price List Rate': entry?.rate ?? '',
        'Discount %': entry?.discount ?? 0,
        'Slab Summary': entry ? formatSlabSummary(entry, '') : '',
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Price List');
    const safeName = (draft.name || 'price_list').replace(/[^a-z0-9_-]+/gi, '_');
    XLSX.writeFile(wb, `${safeName}.csv`);
    toast.success('Price list exported as CSV');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws);
      let matched = 0;

      setDraft((prev) => {
        const byId = new Map((prev.items || []).map((it) => [it.productId, it]));
        rows.forEach((row) => {
          const sku = String(row.SKU ?? row.sku ?? '').trim().toLowerCase();
          const barcode = String(row.Barcode ?? row.barcode ?? '').trim().toLowerCase();
          const name = String(row['Item Name'] ?? row.Name ?? row.name ?? row.productName ?? '').trim().toLowerCase();
          const product = products.find(
            (p) =>
              (sku && (p.sku || '').trim().toLowerCase() === sku) ||
              (barcode && (p.barcode || '').trim().toLowerCase() === barcode) ||
              (name && p.name.trim().toLowerCase() === name)
          );
          if (!product?.id) return;
          const rawRate = row['Price List Rate'] ?? row.Rate ?? row.rate ?? row.price;
          const rawDisc = row['Discount %'] ?? row.Discount ?? row.discount ?? 0;
          if (rawRate === undefined || rawRate === '') return;
          const rate = Math.max(0, Number(rawRate) || 0);
          const discount = Math.max(0, Math.min(100, Number(rawDisc) || 0));
          const existing = byId.get(product.id);
          byId.set(product.id, {
            productId: product.id,
            productName: product.name,
            unit: product.unit || 'Pcs',
            rate,
            discount,
            slabs: existing?.slabs || [],
          });
          matched += 1;
        });
        return { ...prev, items: Array.from(byId.values()) };
      });

      if (matched > 0) {
        setIsDirty(true);
        toast.success(`Imported rates for ${matched} matching items.`);
      } else {
        toast.error('No matching items found. Include "Item Name", "SKU", or "Barcode" and "Rate" columns.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to read import file');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const showEditor = isCreatingNew || Boolean(selectedId);

  return (
    <div className="h-full flex flex-col bg-white text-slate-800 font-sans overflow-hidden">
      {/* Classic Top Header */}
      <div className="bg-[#0c2038] text-white h-11 px-3 flex items-center justify-between shrink-0 border-b border-slate-800 print:hidden">
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => navigate(-1)}
            className="hover:bg-white/15 px-2 py-1 rounded-[3px] text-white text-xs flex items-center gap-1 border border-white/20 cursor-pointer"
            title="Back (Esc)"
          >
            <ArrowLeft size={13} />
            <span className="hidden sm:inline">Back</span>
          </button>
          <span className="px-2 py-0.5 bg-[#0f766e] text-white text-[11px] font-bold rounded-[3px] tracking-wide flex items-center gap-1.5">
            <Tag size={12} />
            Price Lists
          </span>
          <span className="text-slate-400 text-xs hidden sm:inline">|</span>
          <span className="text-xs text-slate-200 font-medium truncate hidden sm:inline">
            {activeCompany?.name || 'Smart Accounting'} · Wholesale, Retail, Dealer &amp; Quantity Slabs
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => startCreateNew('Sales', '')}
            className="bg-[#0f766e] hover:bg-[#0d625c] text-white px-3 py-1 rounded-[3px] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus size={13} />
            <span>New Price List</span>
          </button>
        </div>
      </div>

      {/* Main Split Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2.5 p-2.5 bg-[#f4f6f9] overflow-hidden">
        {/* Left Sidebar: Saved Price Levels */}
        <aside className="w-full lg:w-[290px] shrink-0 bg-white border border-slate-200 rounded-xl shadow-sm flex flex-col overflow-hidden print:hidden max-h-[240px] lg:max-h-none">
          <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg">
              {(['All', 'Sales', 'Purchase'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setListFilterType(tab)}
                  className={`flex-1 py-1 text-[11px] font-bold rounded-md cursor-pointer transition-all ${
                    listFilterType === tab
                      ? 'bg-[#0f2942] text-amber-300 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                data-global-search="true"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Search price levels (Ctrl+F)..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {filteredPriceLists.length === 0 ? (
              <div className="text-center py-6 px-3 space-y-3">
                <Tag size={28} className="mx-auto text-slate-300" />
                <p className="text-xs text-slate-500 font-medium">
                  No price lists yet. Quick-start with a template:
                </p>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {(['Wholesale', 'Retail', 'Dealer'] as const).map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => startCreateNew('Sales', tpl)}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-200 rounded-md text-[11px] font-bold text-slate-700 cursor-pointer flex items-center gap-1"
                    >
                      <Sparkles size={11} /> {tpl}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              filteredPriceLists.map((pl) => {
                const isSelected = !isCreatingNew && selectedId === pl.id;
                const activeItemCount = (pl.items || []).filter(
                  (it) => (Number(it.rate) || 0) > 0 || (Number(it.discount) || 0) > 0 || (it.slabs?.length || 0) > 0
                ).length;
                return (
                  <div
                    key={pl.id}
                    onClick={() => loadIntoDraft(pl)}
                    className={`group p-2.5 rounded-lg border cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-[#0f2942] text-white border-[#0f2942] shadow-sm'
                        : 'bg-white border-slate-200 hover:border-blue-300 hover:bg-sky-50/50 text-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-xs truncate flex items-center gap-1.5">
                          <span className="truncate">{pl.name}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          <span
                            className={`text-[9.5px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wide ${
                              isSelected
                                ? 'bg-white/15 text-amber-300'
                                : pl.type === 'Sales'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            }`}
                          >
                            {pl.type}
                          </span>
                          {pl.isDefault && (
                            <span
                              className={`text-[9.5px] px-1.5 py-0.5 rounded font-bold uppercase ${
                                isSelected
                                  ? 'bg-amber-400 text-[#0f2942]'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              Default
                            </span>
                          )}
                          {pl.isActive === false && (
                            <span
                              className={`text-[9.5px] px-1.5 py-0.5 rounded font-bold uppercase ${
                                isSelected ? 'bg-rose-500/40 text-white' : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}
                            >
                              Inactive
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicate(pl);
                          }}
                          className={`p-1 rounded cursor-pointer ${
                            isSelected ? 'hover:bg-white/15 text-sky-200' : 'hover:bg-slate-200 text-slate-500'
                          }`}
                          title="Duplicate Price List"
                        >
                          <Copy size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeletingTarget(pl);
                          }}
                          className={`p-1 rounded cursor-pointer ${
                            isSelected ? 'hover:bg-rose-500/30 text-rose-200' : 'hover:bg-rose-50 text-rose-600'
                          }`}
                          title="Delete Price List"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div
                      className={`mt-2 pt-1.5 border-t text-[10px] font-mono flex items-center justify-between ${
                        isSelected ? 'border-white/15 text-sky-200' : 'border-slate-100 text-slate-500'
                      }`}
                    >
                      <span>{activeItemCount} items priced</span>
                      <span>{pl.applicableFrom || 'Active'}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Panel: Price List Editor */}
        <section className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl shadow-sm flex flex-col overflow-hidden">
          {!showEditor ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-14 h-14 rounded-2xl bg-[#0f2942]/10 text-[#0f2942] flex items-center justify-center mb-3">
                <Tag size={28} />
              </div>
              <h2 className="text-base font-bold text-slate-900">Create Your First Price List</h2>
              <p className="text-xs text-slate-500 max-w-md mt-1.5">
                Define separate Wholesale, Retail, Dealer, or Supplier rates with optional discounts and quantity slabs. Assigned rates apply automatically in Ledgers, Sales/Purchase Invoices, Barcode Scan, and POS.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
                <button
                  type="button"
                  onClick={() => startCreateNew('Sales', 'Wholesale')}
                  className="px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} /> Create Wholesale List
                </button>
                <button
                  type="button"
                  onClick={() => startCreateNew('Sales', 'Retail')}
                  className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} /> Create Retail List
                </button>
                <button
                  type="button"
                  onClick={() => startCreateNew('Purchase', 'Supplier Standard')}
                  className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} /> Create Purchase List
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Metadata Header */}
              <div className="p-3.5 border-b border-slate-200 bg-slate-50/80 space-y-3 shrink-0">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-[10.5px] font-bold text-slate-600 uppercase tracking-wide mb-1">
                      Price Level Name *
                    </label>
                    <input
                      ref={nameInputRef}
                      type="text"
                      required
                      value={draft.name}
                      onChange={(e) => {
                        setDraft((prev) => ({ ...prev, name: e.target.value }));
                        setIsDirty(true);
                      }}
                      placeholder="e.g. Wholesale, Retail, Dealer, Distributor"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>

                  <div className="w-[150px]">
                    <label className="block text-[10.5px] font-bold text-slate-600 uppercase tracking-wide mb-1">
                      Applies To
                    </label>
                    <div className="flex bg-slate-200/80 p-0.5 rounded-lg">
                      {(['Sales', 'Purchase'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({ ...prev, type: t }));
                            setIsDirty(true);
                          }}
                          className={`flex-1 py-1 text-[11px] font-bold rounded-md cursor-pointer transition-all ${
                            draft.type === t
                              ? 'bg-[#0f2942] text-amber-300 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="w-[140px]">
                    <label className="block text-[10.5px] font-bold text-slate-600 uppercase tracking-wide mb-1">
                      Effective From
                    </label>
                    <input
                      type="date"
                      value={draft.applicableFrom || ''}
                      onChange={(e) => {
                        setDraft((prev) => ({ ...prev, applicableFrom: e.target.value }));
                        setIsDirty(true);
                      }}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="flex items-center gap-3 pb-1 print:hidden">
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.isDefault)}
                        onChange={(e) => {
                          setDraft((prev) => ({ ...prev, isDefault: e.target.checked }));
                          setIsDirty(true);
                        }}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      Default
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={draft.isActive !== false}
                        onChange={(e) => {
                          setDraft((prev) => ({ ...prev, isActive: e.target.checked }));
                          setIsDirty(true);
                        }}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      Active
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={draft.description || ''}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, description: e.target.value }));
                      setIsDirty(true);
                    }}
                    placeholder="Optional note (e.g. Applicable for bulk orders and regular dealers)"
                    className="flex-1 min-w-[220px] px-3 py-1 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 outline-none focus:border-blue-500"
                  />

                  <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.xlsx,.xls"
                      className="hidden"
                      onChange={handleImportFile}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Import CSV / Excel"
                    >
                      <Upload size={12} /> Import
                    </button>
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Export CSV"
                    >
                      <Download size={12} /> Export
                    </button>
                    <button
                      type="button"
                      onClick={handlePrint}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Print Price List"
                    >
                      <Printer size={12} /> Print
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-3.5 py-1.5 bg-[#0f2942] hover:bg-[#163d66] disabled:opacity-60 text-amber-300 rounded-lg text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <Save size={13} />
                      <span>{saving ? 'Saving...' : isDirty ? 'Save Changes*' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Bulk Tools & Item Filter Bar */}
              <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center gap-2 shrink-0 print:hidden">
                <div className="relative flex-1 min-w-[200px] max-w-[300px]">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Search item, SKU, barcode, HSN..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>

                <select
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-medium outline-none focus:border-blue-600"
                >
                  <option value="ALL">All Stock Groups</option>
                  {groupOptions.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 px-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showOnlyConfigured}
                    onChange={(e) => setShowOnlyConfigured(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Priced only ({configuredCount})
                </label>

                <div className="flex-1" />

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleFillStandardRates}
                    className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-md text-[11px] font-bold cursor-pointer"
                  >
                    Fill Std Rates
                  </button>
                  <div className="flex items-center bg-slate-100 border border-slate-200 rounded-md overflow-hidden">
                    <span className="px-1.5 text-[10px] font-bold text-slate-500">
                      <Percent size={11} />
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="500"
                      step="0.5"
                      value={bulkPercent}
                      onChange={(e) => setBulkPercent(e.target.value)}
                      className="w-12 py-1 text-[11px] font-mono font-bold text-center bg-white border-x border-slate-200 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleApplyBulkPercent(-1)}
                      className="px-2 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                      title="Decrease visible rates by %"
                    >
                      -%
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyBulkPercent(1)}
                      className="px-2 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-50 border-l border-slate-200 cursor-pointer"
                      title="Increase visible rates by %"
                    >
                      +%
                    </button>
                  </div>
                </div>
              </div>

              {/* Bulk Item Pricing Table */}
              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-200 text-[10.5px] uppercase tracking-wider font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Stock Item</th>
                      <th className="py-2.5 px-2 text-center w-16">Unit</th>
                      <th className="py-2.5 px-2 text-right w-28">Std. {draft.type === 'Sales' ? 'Sell' : 'Buy'}</th>
                      <th className="py-2.5 px-2 text-right w-32">List Rate ({currencySymbol})</th>
                      <th className="py-2.5 px-2 text-right w-24">Disc %</th>
                      <th className="py-2.5 px-2 text-right w-32">Net Rate</th>
                      <th className="py-2.5 px-2 text-center w-28">Qty Slabs</th>
                      <th className="py-2.5 px-2 w-10 print:hidden"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {visibleProducts.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-400 text-xs">
                          {products.length === 0
                            ? 'No stock items found. Add items in Inventory first.'
                            : 'No stock items match your filter.'}
                        </td>
                      </tr>
                    ) : (
                      visibleProducts.map((product) => {
                        const pid = product.id!;
                        const entry = itemMap.get(pid);
                        const stdRate =
                          draft.type === 'Sales'
                            ? Number(product.salesPrice) || 0
                            : Number(product.purchasePrice) || 0;
                        const costRef = Number(product.purchasePrice) || 0;
                        const hasEntry = Boolean(entry);
                        const rateVal = entry ? entry.rate : '';
                        const discVal = entry ? entry.discount ?? 0 : '';
                        const netRate = entry
                          ? Number(((Number(entry.rate) || 0) * (1 - (Number(entry.discount) || 0) / 100)).toFixed(2))
                          : 0;
                        const margin =
                          draft.type === 'Sales' && entry && netRate > 0
                            ? calculateMarginPercent(costRef, netRate)
                            : null;
                        const slabs = sortSlabs(entry?.slabs);
                        const isExpanded = expandedSlabs.has(pid);

                        return (
                          <React.Fragment key={pid}>
                            <tr
                              className={`transition-colors ${
                                hasEntry
                                  ? 'bg-sky-50/40 hover:bg-sky-50/80'
                                  : 'bg-white hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2 px-3">
                                <div className="font-bold text-slate-900">{product.name}</div>
                                <div className="text-[10px] text-slate-500 font-mono flex flex-wrap gap-1.5">
                                  <span>{product.stockGroup || product.group || 'Primary'}</span>
                                  {product.sku && <span>· SKU: {product.sku}</span>}
                                  {product.barcode && <span>· #{product.barcode}</span>}
                                </div>
                              </td>
                              <td className="py-2 px-2 text-center text-slate-600 font-mono text-[11px]">
                                {product.unit || 'Pcs'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                                {formatCurrency(stdRate)}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={rateVal}
                                  placeholder={stdRate.toFixed(2)}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' && !slabs.length && !(Number(entry?.discount) > 0)) {
                                      clearDraftItem(pid);
                                      return;
                                    }
                                    upsertDraftItem(product, { rate: raw === '' ? 0 : Math.max(0, Number(raw)) });
                                  }}
                                  className="w-24 px-2 py-1 text-right font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-md outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                                />
                              </td>
                              <td className="py-2 px-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.1"
                                  value={discVal}
                                  placeholder="0"
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    upsertDraftItem(product, {
                                      rate: entry ? entry.rate : stdRate,
                                      discount: raw === '' ? 0 : Math.max(0, Math.min(100, Number(raw))),
                                    });
                                  }}
                                  className="w-16 px-2 py-1 text-right font-mono tabular-nums bg-white border border-slate-300 rounded-md outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                                />
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">
                                {hasEntry && netRate > 0 ? (
                                  <div>
                                    <div className="font-bold text-[#0f2942]">{formatCurrency(netRate)}</div>
                                    {margin !== null && (
                                      <div
                                        className={`text-[10px] font-bold ${
                                          margin < 0
                                            ? 'text-rose-600'
                                            : margin < 10
                                              ? 'text-amber-600'
                                              : 'text-emerald-700'
                                        }`}
                                      >
                                        {margin}% margin
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[10.5px] text-slate-400">Std. rate</span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => (isExpanded ? toggleSlabRow(pid) : slabs.length > 0 ? toggleSlabRow(pid) : addSlab(product))}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-bold cursor-pointer transition-colors ${
                                    slabs.length > 0
                                      ? 'bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100'
                                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                  }`}
                                >
                                  {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                  <Layers size={11} />
                                  <span>{slabs.length > 0 ? `${slabs.length} Slab${slabs.length > 1 ? 's' : ''}` : 'Slabs'}</span>
                                </button>
                              </td>
                              <td className="py-2 px-2 text-center print:hidden">
                                {hasEntry && (
                                  <button
                                    type="button"
                                    onClick={() => clearDraftItem(pid)}
                                    className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                    title="Reset to standard rate"
                                  >
                                    <X size={13} />
                                  </button>
                                )}
                              </td>
                            </tr>

                            {/* Expandable Quantity Slabs Panel */}
                            {isExpanded && (
                              <tr className="bg-indigo-50/40">
                                <td colSpan={8} className="px-6 py-3 border-t border-indigo-100">
                                  <div className="flex items-center justify-between mb-2">
                                    <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1.5">
                                      <Layers size={13} />
                                      Quantity Slabs for {product.name} ({product.unit || 'Pcs'})
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => addSlab(product)}
                                      className="px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                                    >
                                      <Plus size={11} /> Add Slab
                                    </button>
                                  </div>
                                  {slabs.length === 0 ? (
                                    <p className="text-[11px] text-slate-500">No slabs added yet.</p>
                                  ) : (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                      {slabs.map((slab, sIdx) => (
                                        <div
                                          key={sIdx}
                                          className="flex items-center gap-2 bg-white border border-indigo-200 rounded-lg p-2"
                                        >
                                          <div className="flex-1 min-w-0">
                                            <label className="block text-[9px] font-bold text-slate-500 uppercase">From Qty</label>
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              value={slab.fromQty}
                                              onChange={(e) =>
                                                updateSlab(product, sIdx, { fromQty: Math.max(0, Number(e.target.value) || 0) })
                                              }
                                              className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded outline-none focus:border-indigo-500"
                                            />
                                          </div>
                                          <div className="flex-1 min-w-0">
                                            <label className="block text-[9px] font-bold text-slate-500 uppercase">To Qty (∞)</label>
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              value={slab.toQty ?? ''}
                                              placeholder="Any"
                                              onChange={(e) =>
                                                updateSlab(product, sIdx, {
                                                  toQty: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)),
                                                })
                                              }
                                              className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded outline-none focus:border-indigo-500"
                                            />
                                          </div>
                                          <div className="flex-1 min-w-0">
                                            <label className="block text-[9px] font-bold text-slate-500 uppercase">Rate ({currencySymbol})</label>
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              value={slab.rate}
                                              onChange={(e) =>
                                                updateSlab(product, sIdx, { rate: Math.max(0, Number(e.target.value) || 0) })
                                              }
                                              className="w-full px-1.5 py-1 text-xs font-mono font-bold border border-slate-300 rounded outline-none focus:border-indigo-500"
                                            />
                                          </div>
                                          <div className="w-16 shrink-0">
                                            <label className="block text-[9px] font-bold text-slate-500 uppercase">Disc %</label>
                                            <input
                                              type="number"
                                              min="0"
                                              max="100"
                                              step="0.1"
                                              value={slab.discount ?? 0}
                                              onChange={(e) =>
                                                updateSlab(product, sIdx, {
                                                  discount: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                                })
                                              }
                                              className="w-full px-1.5 py-1 text-xs font-mono border border-slate-300 rounded outline-none focus:border-indigo-500"
                                            />
                                          </div>
                                          <button
                                            type="button"
                                            onClick={() => removeSlab(product, sIdx)}
                                            className="mt-3 p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                                            title="Remove slab"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer Summary */}
              <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] font-mono text-slate-600 shrink-0 print:hidden">
                <span>
                  {configuredCount} of {products.length} items have custom {draft.type} pricing
                </span>
                <span className={isDirty ? 'text-amber-700 font-bold' : 'text-emerald-700 font-semibold'}>
                  {isDirty ? '● Unsaved changes' : '✓ Saved'}
                </span>
              </div>
            </form>
          )}
        </section>
      </div>

      {/* Delete Confirmation Modal */}
      {deletingTarget && (
        <div
          data-global-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-sm w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Delete Price List?</h3>
            <p className="text-xs text-slate-600">
              Delete <strong className="text-slate-900">"{deletingTarget.name}"</strong>? Parties linked to this price level will automatically fall back to standard item rates.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingTarget(null)}
                className="px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="px-3 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
