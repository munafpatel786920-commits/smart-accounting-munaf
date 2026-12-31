import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { format, parseISO } from 'date-fns';

interface MasterItem {
  id: string;
  label: string;
  shortcut: string;
  path: string;
  type?: 'header' | 'item';
}

export default function MasterSelection() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeCompany } = useCompany();
  const { workingDate } = useWorkingDate();
  const rawMode = searchParams.get('mode') || 'create';
  const mode: 'create' | 'alter' | 'display' =
    rawMode === 'alter' ? 'alter' : rawMode === 'display' ? 'display' : 'create';
  const [selectedIndex, setSelectedIndex] = useState(0);

  const masterItems: MasterItem[] = [
    { id: 'accounting', label: 'Accounting Masters', shortcut: '', type: 'header', path: '' },
    { id: 'group', label: 'Group', shortcut: 'G', path: mode === 'create' ? '/groups?mode=create' : '/groups' },
    {
      id: 'ledger',
      label: 'Ledger',
      shortcut: 'L',
      path: mode === 'create' ? '/ledgers?action=create' : mode === 'display' ? '/ledgers?mode=display' : '/ledgers',
    },
    {
      id: 'bank_accounts',
      label: 'Bank Accounts',
      shortcut: 'K',
      path: mode === 'create' ? '/ledgers?filter=bank&action=create' : `/ledgers?filter=bank${mode === 'display' ? '&mode=display' : ''}`,
    },
    {
      id: 'tax_ledgers',
      label: 'Tax Ledgers (GST / Duties)',
      shortcut: 'T',
      path: mode === 'create' ? '/ledgers?filter=tax&action=create' : `/ledgers?filter=tax${mode === 'display' ? '&mode=display' : ''}`,
    },
    {
      id: 'voucher_type',
      label: 'Voucher Type',
      shortcut: 'V',
      path: `/voucher-types${mode === 'create' ? '?mode=create' : mode === 'display' ? '?mode=display' : ''}`,
    },
    ...(activeCompany?.enableCostCenters !== false
      ? [
          {
            id: 'cost_category',
            label: 'Cost Category',
            shortcut: 'A',
            path: `/cost-centers?tab=categories${mode === 'create' ? '&action=create' : ''}`,
          },
          {
            id: 'cost_center',
            label: 'Cost Centre',
            shortcut: 'C',
            path: `/cost-centers${mode === 'create' ? '?action=create' : ''}`,
          },
        ]
      : []),
    ...(activeCompany?.enableBudgetsAndScenarios !== false
      ? [
          { id: 'budget', label: 'Budget', shortcut: 'B', path: mode === 'create' ? '/budgets?tab=budgets&action=create' : '/budgets?tab=budgets' },
          { id: 'scenario', label: 'Scenario', shortcut: 'N', path: mode === 'create' ? '/budgets?tab=scenarios&action=create' : '/budgets?tab=scenarios' },
        ]
      : []),
    { id: 'inventory', label: 'Inventory Masters', shortcut: '', type: 'header', path: '' },
    { id: 'stock_group', label: 'Stock Group', shortcut: 'S', path: mode === 'create' ? '/stock-groups?action=create' : '/stock-groups' },
    { id: 'stock_item', label: 'Stock Item', shortcut: 'I', path: mode === 'create' ? '/inventory?action=create' : '/inventory' },
    { id: 'unit', label: 'Unit', shortcut: 'U', path: mode === 'create' ? '/units?mode=create' : '/units' },
    { id: 'godown', label: 'Godown', shortcut: 'O', path: mode === 'create' ? '/godowns?mode=create' : '/godowns' },
    { id: 'price_list', label: 'Price List', shortcut: 'P', path: mode === 'create' ? '/price-lists?mode=create' : '/price-lists' },
  ];

  const selectableItems = masterItems.filter(item => item.type !== 'header');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
      if (!isInput) {
        containerRef.current?.focus();
      }
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % selectableItems.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + selectableItems.length) % selectableItems.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = selectableItems[selectedIndex];
        if (item?.path) navigate(item.path);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        navigate('/gateway');
      } else {
        const key = e.key.toUpperCase();
        const item = selectableItems.find(i => i.shortcut === key);
        if (item && item.path) {
          e.preventDefault();
          navigate(item.path);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedIndex, navigate, selectableItems]);

  const switchMode = (nextMode: 'create' | 'alter' | 'display') => {
    const params = new URLSearchParams(searchParams);
    params.set('mode', nextMode);
    setSearchParams(params, { replace: true });
  };

  let formattedDate = workingDate;
  try {
    formattedDate = format(parseISO(workingDate), 'd-MMM-yyyy');
  } catch {
    // keep workingDate
  }

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className="h-full flex flex-col bg-white overflow-hidden outline-none font-sans text-slate-800 select-none"
    >
      {/* Compact Navy Sub-header Strip */}
      <div className="bg-[#f8fafc] border-b border-slate-300 px-4 h-9 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center px-2 py-0.5 rounded-[3px] bg-[#0f766e] text-white text-[11px] font-bold tracking-tight uppercase">
            Masters
          </span>
          <span className="text-[12.5px] font-bold text-[#0c2038] truncate">
            {mode === 'create' ? 'Create Master' : mode === 'alter' ? 'Alter Master' : 'Display Master'}
          </span>
          <span className="hidden sm:inline text-[11px] text-slate-500">
            · {activeCompany?.name || 'Smart Accounting'}
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11.5px] font-mono text-slate-600 tabular-nums shrink-0">
          <span>{formattedDate}</span>
          <button
            type="button"
            onClick={() => navigate('/gateway')}
            className="h-6 px-2 bg-white hover:bg-slate-100 border border-slate-300 rounded-[2px] text-[11px] font-sans font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
            title="Back to Smart Desk (Esc)"
          >
            <ArrowLeft size={12} />
            <span>Esc Back</span>
          </button>
        </div>
      </div>

      {/* Split Workspace: Crisp White Sheet + Slim Right QUICK KEYS Rail */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-white">
          <div className="px-4 py-2 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-500 bg-white shrink-0">
            <span className="font-semibold text-slate-700">List of Accounting &amp; Inventory Masters</span>
            <span className="font-mono text-[10.5px]">↑↓ Move · Enter Open · Shortcut Key Jump</span>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
            {masterItems.map((item) => {
              if (item.type === 'header') {
                return (
                  <div
                    key={item.id}
                    className="px-4 py-1.5 text-[10.5px] font-bold text-[#0c2038] bg-[#f1f5f9] border-y border-slate-300 uppercase tracking-wider"
                  >
                    {item.label}
                  </div>
                );
              }

              const currentSelectableIndex = selectableItems.findIndex(si => si.id === item.id);
              const isSelected = selectedIndex === currentSelectableIndex;
              const labelParts = item.label.split('');
              const shortcutIndex = item.label.toUpperCase().indexOf(item.shortcut);

              return (
                <div
                  key={item.id}
                  onMouseEnter={() => setSelectedIndex(currentSelectableIndex)}
                  onClick={() => navigate(item.path)}
                  className={`px-5 py-2 text-[12.5px] leading-snug cursor-pointer transition-colors flex justify-between items-center ${
                    isSelected
                      ? 'bg-[#0f766e] text-white font-semibold'
                      : 'hover:bg-teal-50/50 text-slate-800 font-medium'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: isSelected ? '#fef08a' : 'transparent' }} />
                    <span>
                      {labelParts.map((char, idx) => (
                        <span
                          key={idx}
                          className={
                            idx === shortcutIndex
                              ? isSelected
                                ? 'text-amber-300 font-black underline underline-offset-2'
                                : 'text-[#0f766e] font-black underline underline-offset-2'
                              : ''
                          }
                        >
                          {char}
                        </span>
                      ))}
                    </span>
                  </div>
                  {item.shortcut && (
                    <span
                      className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded-[2px] border ${
                        isSelected
                          ? 'bg-white/15 border-white/25 text-amber-300 font-bold'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      {item.shortcut}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="h-9 px-4 border-t border-slate-300 bg-[#f8fafc] flex items-center justify-between text-[11px] text-slate-600 shrink-0">
            <span className="font-mono text-[10.5px]">Esc Back · ↑↓ Select · Enter Open</span>
            <span className="font-semibold text-[#0c2038]">{selectableItems.length} Master Types</span>
          </div>
        </div>

        {/* Right Slim Classic QUICK KEYS Rail */}
        <aside className="w-[156px] shrink-0 bg-[#e9edf2] border-l border-slate-300 flex flex-col justify-between p-1.5 select-none">
          <div className="space-y-1">
            <div className="px-1.5 py-1 text-[10px] font-bold text-[#0c2038] uppercase tracking-wider border-b border-slate-300">
              Mode
            </div>
            {(['create', 'alter', 'display'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={`w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border cursor-pointer capitalize ${
                  mode === m
                    ? 'bg-[#0f766e] text-white border-[#0f766e] font-bold'
                    : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium'
                }`}
              >
                <span>{m}</span>
                {mode === m && <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />}
              </button>
            ))}

            <div className="my-1.5 border-t border-slate-300/80" />
            <div className="px-1.5 py-0.5 text-[10px] font-bold text-[#0c2038] uppercase tracking-wider">
              Quick Keys
            </div>
            <button
              type="button"
              onClick={() => navigate('/ledgers')}
              className="w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium cursor-pointer"
            >
              <span className="font-mono font-bold text-[#0f766e]">L</span>
              <span>Ledgers</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium cursor-pointer"
            >
              <span className="font-mono font-bold text-[#0f766e]">I</span>
              <span>Stock Items</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry' } })}
              className="w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium cursor-pointer"
            >
              <span className="font-mono font-bold text-[#0f766e]">F8</span>
              <span>Sales Vch</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigate('/gateway')}
            className="w-full h-7 px-2 rounded-[2px] flex items-center justify-between text-[11px] border bg-white hover:bg-slate-50 text-slate-800 border-slate-300 font-medium cursor-pointer"
          >
            <span className="font-mono font-bold text-slate-600">Esc</span>
            <span>Smart Desk</span>
          </button>
        </aside>
      </div>
    </div>
  );
}
