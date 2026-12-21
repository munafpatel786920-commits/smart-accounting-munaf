import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { format } from 'date-fns';

interface MasterItem {
  id: string;
  label: string;
  shortcut: string;
  path: string;
  type?: 'header' | 'item';
}

export default function MasterSelection() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { activeCompany } = useCompany();
  const mode = searchParams.get('mode') || 'create'; // 'create' or 'alter'
  const [selectedIndex, setSelectedIndex] = useState(0);

  const masterItems: MasterItem[] = [
    { id: 'accounting', label: 'Accounting Masters', shortcut: '', type: 'header', path: '' },
    { id: 'group', label: 'Group', shortcut: 'G', path: mode === 'create' ? '/groups?mode=create' : '/groups' },
    { id: 'ledger', label: 'Ledger', shortcut: 'L', path: mode === 'create' ? '/ledgers?action=create' : '/ledgers' },
    ...(activeCompany?.enableCostCenters !== false ? [{ id: 'cost_center', label: 'Cost Centre', shortcut: 'C', path: '/cost-centers' }] : []),
    ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
      { id: 'budget', label: 'Budget', shortcut: 'B', path: mode === 'create' ? '/budgets?tab=budgets&action=create' : '/budgets?tab=budgets' },
      { id: 'scenario', label: 'Scenario', shortcut: 'S', path: mode === 'create' ? '/budgets?tab=scenarios&action=create' : '/budgets?tab=scenarios' },
    ] : []),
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
        navigate('/');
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

  return (
    <div 
      ref={containerRef}
      tabIndex={0}
      className="h-full flex flex-col bg-[#e8eef5] overflow-hidden outline-none font-sans text-slate-800 select-none"
    >
      {/* Top Executive Header */}
      <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white h-10 flex items-center px-4 text-xs font-medium shrink-0 justify-between shadow-sm">
        <div className="flex items-center space-x-4">
          <span className="font-bold text-amber-300 uppercase tracking-wider">
            Master {mode === 'create' ? 'Creation' : 'Alteration'}
          </span>
        </div>
        <div className="flex-1 text-center font-bold text-sm text-white">
          {activeCompany?.name || 'Smart Accounting'}
        </div>
        <div className="flex items-center space-x-4 font-mono text-xs text-sky-200 tabular-nums">
          <span>{format(new Date(), 'd-MMM-yyyy')}</span>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center p-4">
        <div className="w-[420px] max-h-full flex flex-col border border-slate-200 rounded-xl shadow-lg bg-white overflow-hidden">
          <div className="bg-[#0f2942] text-white px-4 py-2.5 flex items-center justify-between text-xs font-bold uppercase tracking-wider shrink-0">
            <span className="text-amber-300">List of Masters</span>
            <button 
              onClick={() => navigate('/')} 
              className="hover:bg-white/15 px-2 py-1 rounded-md text-white text-xs flex items-center gap-1 border border-white/20 cursor-pointer"
              title="Back to Gateway (Esc)"
            >
              <ArrowLeft size={13} />
              <span>Esc</span>
            </button>
          </div>
          <div className="py-1.5 bg-white overflow-y-auto custom-scrollbar">
            {masterItems.map((item) => {
              if (item.type === 'header') {
                return (
                  <div key={item.id} className="px-5 py-1 text-[9.5px] font-bold text-slate-500 mt-1 first:mt-0 border-y border-slate-100 mb-0.5 uppercase tracking-widest bg-slate-50">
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
                  onClick={() => navigate(item.path)}
                  className={`mx-2 px-5 py-1.5 rounded-md text-[13px] leading-snug cursor-pointer transition-all flex justify-between items-center ${
                    isSelected 
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold shadow-xs' 
                      : 'hover:bg-slate-100 text-slate-800 font-medium'
                  }`}
                >
                  <div>
                    {labelParts.map((char, idx) => (
                      <span key={idx} className={idx === shortcutIndex ? (isSelected ? 'text-amber-300 font-black underline underline-offset-2' : 'text-blue-600 font-black underline underline-offset-2') : ''}>
                        {char}
                      </span>
                    ))}
                  </div>
                  {item.shortcut && (
                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${isSelected ? 'bg-white/20 text-white font-bold' : 'bg-slate-100 text-slate-500'}`}>
                      {item.shortcut}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="bg-[#0f2942] text-sky-200 px-4 py-1.5 text-center text-[10px] font-mono border-t border-slate-200 shrink-0">
            Press Esc to return to Gateway
          </div>
        </div>
      </div>
    </div>
  );
}
