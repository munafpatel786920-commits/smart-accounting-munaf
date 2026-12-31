import React, { useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Search,
  Plus,
  Edit3,
  Eye,
  Trash2,
  X,
  CheckCircle2,
  XCircle,
  Sparkles,
  Hash,
  FileCheck2
} from 'lucide-react';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router-dom';
import { useCompany } from '../contexts/CompanyContext';
import { dataService } from '../services/dataService';
import { VoucherSettings } from '../types';

interface StandardVoucherTypeDef {
  key: string;
  defaultLabel: string;
  category: 'Accounting' | 'Inventory' | 'Order & Statutory';
  defaultPrefix: string;
  shortcut?: string;
}

const STANDARD_VOUCHER_TYPES: StandardVoucherTypeDef[] = [
  { key: 'Contra', defaultLabel: 'Contra', category: 'Accounting', defaultPrefix: 'CNT/', shortcut: 'F4' },
  { key: 'Payment', defaultLabel: 'Payment', category: 'Accounting', defaultPrefix: 'PAY/', shortcut: 'F5' },
  { key: 'Receipt', defaultLabel: 'Receipt', category: 'Accounting', defaultPrefix: 'REC/', shortcut: 'F6' },
  { key: 'Journal', defaultLabel: 'Journal', category: 'Accounting', defaultPrefix: 'JRN/', shortcut: 'F7' },
  { key: 'Sales', defaultLabel: 'Sales', category: 'Accounting', defaultPrefix: 'INV/', shortcut: 'F8' },
  { key: 'Purchase', defaultLabel: 'Purchase', category: 'Accounting', defaultPrefix: 'PUR/', shortcut: 'F9' },
  { key: 'Credit Note', defaultLabel: 'Credit Note', category: 'Accounting', defaultPrefix: 'CN/', shortcut: 'Alt+F6' },
  { key: 'Debit Note', defaultLabel: 'Debit Note', category: 'Accounting', defaultPrefix: 'DN/', shortcut: 'Alt+F5' },
  { key: 'Sales Return', defaultLabel: 'Sales Return', category: 'Accounting', defaultPrefix: 'SR/' },
  { key: 'Purchase Return', defaultLabel: 'Purchase Return', category: 'Accounting', defaultPrefix: 'PR/' },
  { key: 'Memorandum', defaultLabel: 'Memorandum', category: 'Accounting', defaultPrefix: 'MEM/' },
  { key: 'Reversing Journal', defaultLabel: 'Reversing Journal', category: 'Accounting', defaultPrefix: 'REV/' },
  { key: 'Stock Journal', defaultLabel: 'Stock Journal', category: 'Inventory', defaultPrefix: 'SJ/' },
  { key: 'Manufacturing Journal', defaultLabel: 'Manufacturing Journal', category: 'Inventory', defaultPrefix: 'MFG/' },
  { key: 'Physical Stock', defaultLabel: 'Physical Stock', category: 'Inventory', defaultPrefix: 'PHY/' },
  { key: 'Delivery Note', defaultLabel: 'Delivery Note', category: 'Inventory', defaultPrefix: 'DLN/' },
  { key: 'Receipt Note', defaultLabel: 'Receipt Note', category: 'Inventory', defaultPrefix: 'RCN/' },
  { key: 'Rejection In', defaultLabel: 'Rejection In', category: 'Inventory', defaultPrefix: 'RJI/' },
  { key: 'Rejection Out', defaultLabel: 'Rejection Out', category: 'Inventory', defaultPrefix: 'RJO/' },
  { key: 'Sales Order', defaultLabel: 'Sales Order', category: 'Order & Statutory', defaultPrefix: 'SO/' },
  { key: 'Purchase Order', defaultLabel: 'Purchase Order', category: 'Order & Statutory', defaultPrefix: 'PO/' },
];

const PARENT_VOUCHER_TYPES = [
  'Sales',
  'Purchase',
  'Payment',
  'Receipt',
  'Contra',
  'Journal',
  'Credit Note',
  'Debit Note',
  'Sales Return',
  'Purchase Return',
  'Stock Journal',
  'Delivery Note',
  'Receipt Note',
  'Sales Order',
  'Purchase Order',
];

interface VoucherTypeRow {
  key: string;
  label: string;
  parentType: string;
  category: string;
  shortcut?: string;
  isCustom: boolean;
  isActive: boolean;
  prefix: string;
  suffix: string;
  padding: number;
  startingNumber: number;
  numberingMethod: 'Automatic' | 'Manual';
  requireNarration: boolean;
  allowPrintAfterSave: boolean;
}

export default function VoucherTypes() {
  const { activeCompany, setActiveCompany, refreshCompanies } = useCompany();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'Accounting' | 'Inventory' | 'Order & Statutory' | 'Custom'>('ALL');
  const [saving, setSaving] = useState(false);

  // Modal state
  const [modalMode, setModalMode] = useState<'create' | 'alter' | 'display' | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [deleteConfirmKey, setDeleteConfirmKey] = useState<string | null>(null);

  const [formState, setFormState] = useState<{
    name: string;
    parentType: string;
    prefix: string;
    suffix: string;
    padding: number;
    startingNumber: number;
    numberingMethod: 'Automatic' | 'Manual';
    requireNarration: boolean;
    allowPrintAfterSave: boolean;
    isActive: boolean;
  }>({
    name: '',
    parentType: 'Sales',
    prefix: 'CV/',
    suffix: '',
    padding: 3,
    startingNumber: 1,
    numberingMethod: 'Automatic',
    requireNarration: false,
    allowPrintAfterSave: false,
    isActive: true,
  });

  const rows: VoucherTypeRow[] = useMemo(() => {
    const saved = activeCompany?.voucherSettings || {};
    const list: VoucherTypeRow[] = STANDARD_VOUCHER_TYPES.map((def) => {
      const cfg = saved[def.key] || {};
      return {
        key: def.key,
        label: cfg.label || def.defaultLabel,
        parentType: cfg.parentType || def.key,
        category: def.category,
        shortcut: def.shortcut,
        isCustom: false,
        isActive: cfg.isActive !== false,
        prefix: cfg.prefix !== undefined ? cfg.prefix : def.defaultPrefix,
        suffix: cfg.suffix || '',
        padding: Number(cfg.padding || 3),
        startingNumber: Number(cfg.startingNumber || 1),
        numberingMethod: cfg.numberingMethod || 'Automatic',
        requireNarration: !!cfg.requireNarration,
        allowPrintAfterSave: !!cfg.allowPrintAfterSave,
      };
    });

    Object.entries(saved).forEach(([key, cfg]) => {
      if (cfg && cfg.isCustom && !STANDARD_VOUCHER_TYPES.some((s) => s.key === key)) {
        list.push({
          key,
          label: cfg.label || key,
          parentType: cfg.parentType || 'Sales',
          category: 'Custom',
          isCustom: true,
          isActive: cfg.isActive !== false,
          prefix: cfg.prefix || '',
          suffix: cfg.suffix || '',
          padding: Number(cfg.padding || 3),
          startingNumber: Number(cfg.startingNumber || 1),
          numberingMethod: cfg.numberingMethod || 'Automatic',
          requireNarration: !!cfg.requireNarration,
          allowPrintAfterSave: !!cfg.allowPrintAfterSave,
        });
      }
    });

    return list;
  }, [activeCompany?.voucherSettings]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((r) => {
      const matchesCat =
        categoryFilter === 'ALL'
          ? true
          : categoryFilter === 'Custom'
            ? r.isCustom
            : r.category === categoryFilter;
      const matchesQuery =
        !q ||
        r.label.toLowerCase().includes(q) ||
        r.key.toLowerCase().includes(q) ||
        r.parentType.toLowerCase().includes(q) ||
        r.prefix.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [rows, searchTerm, categoryFilter]);

  const openCreateModal = () => {
    setEditingKey(null);
    setFormState({
      name: '',
      parentType: 'Sales',
      prefix: 'SL-B2B/',
      suffix: '',
      padding: 3,
      startingNumber: 1,
      numberingMethod: 'Automatic',
      requireNarration: false,
      allowPrintAfterSave: false,
      isActive: true,
    });
    setModalMode('create');
  };

  const openRowModal = (row: VoucherTypeRow, mode: 'alter' | 'display') => {
    setEditingKey(row.key);
    setFormState({
      name: row.label,
      parentType: row.parentType,
      prefix: row.prefix,
      suffix: row.suffix,
      padding: row.padding,
      startingNumber: row.startingNumber,
      numberingMethod: row.numberingMethod,
      requireNarration: row.requireNarration,
      allowPrintAfterSave: row.allowPrintAfterSave,
      isActive: row.isActive,
    });
    setModalMode(mode);
  };

  // Handle ?action=create
  useEffect(() => {
    if (searchParams.get('action') === 'create' || searchParams.get('mode') === 'create') {
      openCreateModal();
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      next.delete('mode');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Global keyboard integration (Alt+C, Ctrl+A, Esc)
  useEffect(() => {
    const handleAltC = (e: Event) => {
      e.preventDefault();
      openCreateModal();
    };
    const handleCtrlA = (e: Event) => {
      if (modalMode === 'create' || modalMode === 'alter') {
        e.preventDefault();
        void handleSaveModal();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteConfirmKey) {
          e.preventDefault();
          setDeleteConfirmKey(null);
        } else if (modalMode) {
          e.preventDefault();
          setModalMode(null);
        }
      }
    };
    window.addEventListener('tally-alt-c', handleAltC);
    window.addEventListener('tally-ctrl-a', handleCtrlA);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('tally-alt-c', handleAltC);
      window.removeEventListener('tally-ctrl-a', handleCtrlA);
      window.removeEventListener('keydown', handleKeyDown);
    };
  });

  const handleSaveModal = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeCompany?.id) {
      toast.error('Please select an active company first.');
      return;
    }
    if (modalMode === 'display') {
      setModalMode(null);
      return;
    }

    const trimmedName = formState.name.trim();
    if (!trimmedName) {
      toast.error('Voucher Type name is required.');
      return;
    }

    const existingSettings = { ...(activeCompany.voucherSettings || {}) };
    const isStandard = editingKey ? STANDARD_VOUCHER_TYPES.some((s) => s.key === editingKey) : false;

    if (modalMode === 'create') {
      const collision = rows.some((r) => r.key.toLowerCase() === trimmedName.toLowerCase() || r.label.toLowerCase() === trimmedName.toLowerCase());
      if (collision) {
        toast.error(`Voucher Type "${trimmedName}" already exists.`);
        return;
      }
    }

    const targetKey = modalMode === 'create' ? trimmedName : (editingKey || trimmedName);
    const updatedEntry: VoucherSettings = {
      ...(existingSettings[targetKey] || {}),
      label: trimmedName,
      parentType: isStandard ? targetKey : formState.parentType,
      prefix: formState.prefix,
      suffix: formState.suffix,
      padding: Math.max(1, Math.min(8, Number(formState.padding) || 3)),
      startingNumber: Math.max(1, Number(formState.startingNumber) || 1),
      numberingMethod: formState.numberingMethod,
      requireNarration: formState.requireNarration,
      allowPrintAfterSave: formState.allowPrintAfterSave,
      isCustom: modalMode === 'create' ? true : !isStandard,
      isActive: formState.isActive,
    };

    const nextVoucherSettings = {
      ...existingSettings,
      [targetKey]: updatedEntry,
    };

    setSaving(true);
    try {
      const updatedAt = new Date().toISOString();
      await dataService.updateDocument('companies', activeCompany.id, {
        voucherSettings: nextVoucherSettings,
        updatedAt,
      });
      setActiveCompany({
        ...activeCompany,
        voucherSettings: nextVoucherSettings,
      });
      toast.success(
        modalMode === 'create'
          ? `Voucher Type "${trimmedName}" created successfully.`
          : `Voucher Type "${trimmedName}" updated.`
      );
      setModalMode(null);
      refreshCompanies();
    } catch (err: any) {
      toast.error('Failed to save Voucher Type: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomType = async (key: string) => {
    if (!activeCompany?.id) return;
    const nextVoucherSettings = { ...(activeCompany.voucherSettings || {}) };
    delete nextVoucherSettings[key];

    setSaving(true);
    try {
      await dataService.updateDocument('companies', activeCompany.id, {
        voucherSettings: nextVoucherSettings,
        updatedAt: new Date().toISOString(),
      });
      setActiveCompany({
        ...activeCompany,
        voucherSettings: nextVoucherSettings,
      });
      toast.success(`Custom Voucher Type "${key}" deleted.`);
      setDeleteConfirmKey(null);
      refreshCompanies();
    } catch (err: any) {
      toast.error('Failed to delete Voucher Type: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  };

  const formatPreview = (prefix: string, startingNumber: number, padding: number, suffix: string) => {
    const num = String(Math.max(1, startingNumber)).padStart(Math.max(1, padding), '0');
    return `${prefix}${num}${suffix}`;
  };

  return (
    <div className="space-y-3 font-sans text-slate-800">
      {/* Classic Header Bar */}
      <div className="bg-[#0c2038] text-white rounded-[3px] border border-slate-800 px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <h1 className="px-2 py-0.5 bg-[#0f766e] text-white rounded-[3px] text-xs font-bold uppercase tracking-wide flex items-center gap-1.5 shrink-0">
            <FileSpreadsheet size={13} />
            <span>Voucher Types</span>
          </h1>
          <span className="text-[11px] text-slate-300 hidden md:block">
            Configure numbering series, prefixes, suffixes, narration rules, and custom sub-voucher types.
          </span>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] bg-[#0f766e] hover:bg-[#0d625c] text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
        >
          <Plus size={14} />
          <span>Create Voucher Type (Alt+C)</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-[#e9edf2] rounded-[3px] border border-slate-300 px-2.5 py-1.5 flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(['ALL', 'Accounting', 'Inventory', 'Order & Statutory', 'Custom'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 rounded-[3px] text-[11px] font-bold uppercase transition-colors cursor-pointer border ${
                categoryFilter === cat
                  ? 'bg-[#0c2038] text-white border-[#0c2038]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-[#f0fdfa]'
              }`}
            >
              {cat === 'ALL' ? `All (${rows.length})` : cat}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            data-global-search="true"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search voucher type or prefix... (Ctrl+F)"
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
          />
        </div>
      </div>

      {/* Voucher Types Register Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0f2942] text-white uppercase tracking-wider text-[10px] font-bold">
                <th className="px-3 py-2.5 border-r border-white/10">Voucher Type</th>
                <th className="px-3 py-2.5 border-r border-white/10">Under / Parent</th>
                <th className="px-3 py-2.5 border-r border-white/10">Category</th>
                <th className="px-3 py-2.5 border-r border-white/10">Numbering</th>
                <th className="px-3 py-2.5 border-r border-white/10">Sample Format</th>
                <th className="px-3 py-2.5 border-r border-white/10 text-center">Rules</th>
                <th className="px-3 py-2.5 border-r border-white/10 text-center">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No voucher types match your search filter.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.key} className="hover:bg-blue-50/40 transition-colors">
                    <td className="px-3 py-2 font-bold text-[#0f2942]">
                      <div className="flex items-center gap-2">
                        <span>{row.label}</span>
                        {row.shortcut && (
                          <span className="text-[10px] font-mono bg-slate-100 border border-slate-200 text-slate-600 px-1.5 py-0.5 rounded">
                            {row.shortcut}
                          </span>
                        )}
                        {row.isCustom && (
                          <span className="text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded inline-flex items-center gap-0.5">
                            <Sparkles size={10} /> Custom
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-slate-600 font-medium">{row.parentType}</td>
                    <td className="px-3 py-2 text-slate-500">{row.category}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold">
                        {row.numberingMethod}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono font-bold text-blue-700 tabular-nums">
                      {formatPreview(row.prefix, row.startingNumber, row.padding, row.suffix)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <div className="inline-flex items-center gap-1 text-[10px]">
                        {row.requireNarration && (
                          <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded font-semibold">
                            Narration Req
                          </span>
                        )}
                        {row.allowPrintAfterSave && (
                          <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded font-semibold">
                            Auto Print
                          </span>
                        )}
                        {!row.requireNarration && !row.allowPrintAfterSave && (
                          <span className="text-slate-400">Standard</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      {row.isActive ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded text-[10px] font-bold">
                          <CheckCircle2 size={11} /> Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-[10px] font-bold">
                          <XCircle size={11} /> Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openRowModal(row, 'display')}
                          title="Display Voucher Type"
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-[#0f2942] cursor-pointer"
                        >
                          <Eye size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openRowModal(row, 'alter')}
                          title="Alter Voucher Type"
                          className="p-1.5 rounded border border-blue-200 text-blue-700 bg-blue-50/50 hover:bg-blue-100 cursor-pointer"
                        >
                          <Edit3 size={13} />
                        </button>
                        {row.isCustom && (
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmKey(row.key)}
                            title="Delete Custom Voucher Type"
                            className="p-1.5 rounded border border-rose-200 text-rose-700 bg-rose-50/50 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Alter / Display Modal */}
      {modalMode && (
        <div
          data-global-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileCheck2 size={16} className="text-amber-300" />
                <h2 className="text-xs font-bold uppercase tracking-wider">
                  {modalMode === 'create'
                    ? 'Create Custom Voucher Type'
                    : modalMode === 'display'
                      ? 'Display Voucher Type'
                      : `Alter Voucher Type — ${editingKey}`}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="p-1 rounded hover:bg-white/15 cursor-pointer"
                title="Close (Esc)"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Name *</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    disabled={modalMode === 'display' || (modalMode === 'alter' && STANDARD_VOUCHER_TYPES.some((s) => s.key === editingKey))}
                    value={formState.name}
                    onChange={(e) => setFormState((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g. Export Sales Invoice"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Select Type of Voucher (Parent)</label>
                  <select
                    disabled={modalMode === 'display' || (modalMode === 'alter' && STANDARD_VOUCHER_TYPES.some((s) => s.key === editingKey))}
                    value={formState.parentType}
                    onChange={(e) => setFormState((prev) => ({ ...prev, parentType: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100"
                  >
                    {PARENT_VOUCHER_TYPES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Prefix</label>
                  <input
                    type="text"
                    disabled={modalMode === 'display'}
                    value={formState.prefix}
                    onChange={(e) => setFormState((prev) => ({ ...prev, prefix: e.target.value }))}
                    placeholder="INV/"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Suffix</label>
                  <input
                    type="text"
                    disabled={modalMode === 'display'}
                    value={formState.suffix}
                    onChange={(e) => setFormState((prev) => ({ ...prev, suffix: e.target.value }))}
                    placeholder="/25-26"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Start No.</label>
                  <input
                    type="number"
                    min={1}
                    disabled={modalMode === 'display'}
                    value={formState.startingNumber}
                    onChange={(e) => setFormState((prev) => ({ ...prev, startingNumber: parseInt(e.target.value, 10) || 1 }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Zero Pad</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    disabled={modalMode === 'display'}
                    value={formState.padding}
                    onChange={(e) => setFormState((prev) => ({ ...prev, padding: parseInt(e.target.value, 10) || 3 }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
                  />
                </div>
              </div>

              {/* Sample Voucher Number Preview */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Hash size={13} className="text-[#0f2942]" /> Voucher Number Preview:
                </span>
                <span className="font-mono font-bold text-sm text-blue-700">
                  {formatPreview(formState.prefix, formState.startingNumber, formState.padding, formState.suffix)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Method of Voucher Numbering</label>
                  <select
                    disabled={modalMode === 'display'}
                    value={formState.numberingMethod}
                    onChange={(e) => setFormState((prev) => ({ ...prev, numberingMethod: e.target.value as 'Automatic' | 'Manual' }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md disabled:bg-slate-100"
                  >
                    <option value="Automatic">Automatic</option>
                    <option value="Manual">Manual</option>
                  </select>
                </div>

                <div className="flex flex-col justify-center space-y-1.5 pt-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={modalMode === 'display'}
                      checked={formState.isActive}
                      onChange={(e) => setFormState((prev) => ({ ...prev, isActive: e.target.checked }))}
                    />
                    <span className="font-semibold text-slate-700">Activate this Voucher Type</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={modalMode === 'display'}
                      checked={formState.requireNarration}
                      onChange={(e) => setFormState((prev) => ({ ...prev, requireNarration: e.target.checked }))}
                    />
                    <span className="font-semibold text-slate-700">Make Narration Mandatory</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={modalMode === 'display'}
                      checked={formState.allowPrintAfterSave}
                      onChange={(e) => setFormState((prev) => ({ ...prev, allowPrintAfterSave: e.target.checked }))}
                    />
                    <span className="font-semibold text-slate-700">Print Voucher After Saving</span>
                  </label>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="px-3 py-1.5 rounded-md border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  {modalMode === 'display' ? 'Close (Esc)' : 'Cancel (Esc)'}
                </button>
                {modalMode !== 'display' && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-1.5 rounded-md bg-[#0f2942] hover:bg-[#163d66] text-white font-bold cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : 'Accept & Save (Ctrl+A)'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {deleteConfirmKey && (
        <div
          data-global-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
            <div className="bg-rose-700 text-white px-4 py-2.5 text-xs font-bold uppercase tracking-wider">
              Delete Custom Voucher Type
            </div>
            <div className="p-4 text-xs text-slate-700 space-y-3">
              <p>
                Are you sure you want to delete custom Voucher Type{' '}
                <strong className="text-slate-900">"{deleteConfirmKey}"</strong>? Existing vouchers will remain preserved in your database.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmKey(null)}
                  className="px-3 py-1.5 rounded border border-slate-300 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleDeleteCustomType(deleteConfirmKey)}
                  className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
