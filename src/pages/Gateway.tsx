import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../firebase';
import { useCompany } from '../contexts/CompanyContext';
import { dataService } from '../services/dataService';
import { format } from 'date-fns';
import { Building2, LayoutGrid } from 'lucide-react';
import { getCountryTaxInfo } from '../constants';

interface MenuItem {
  id: string;
  label: string;
  shortcut: string;
  path?: string;
  type?: 'header' | 'item';
  action?: () => void;
}

type MenuMode = 'main' | 'create' | 'alter' | 'display';

export default function Gateway() {
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const [menuMode, setMenuMode] = useState<MenuMode>('main');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lastEntryDate, setLastEntryDate] = useState<string>('No Vouchers');
  const [showQuitModal, setShowQuitModal] = useState(false);
  const [quitSelectedIndex, setQuitSelectedIndex] = useState<0 | 1>(0); // 0 = Yes, 1 = No
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    containerRef.current?.focus();
  }, [menuMode, showQuitModal]);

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

  // Fetch date of last entry
  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribe = dataService.onSnapshotCollection<any>(
      'vouchers',
      conditions,
      (fetchedVouchers) => {
        if (fetchedVouchers && fetchedVouchers.length > 0) {
          const sorted = [...fetchedVouchers].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          const date = sorted[0]?.date;
          if (date) {
            setLastEntryDate(format(new Date(date), 'd-MMM-yyyy'));
          } else {
            setLastEntryDate('No Vouchers');
          }
        } else {
          setLastEntryDate('No Vouchers');
        }
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        setLastEntryDate('No Vouchers');
      }
    );

    return () => unsubscribe();
  }, [activeCompany?.id]);

  // Define Menu Configurations based on mode
  const getMenuItems = (): { title: string; items: MenuItem[] } => {
    switch (menuMode) {
      case 'create':
        return {
          title: 'Master Creation',
          items: [
            { id: 'h_acc', label: 'ACCOUNTING MASTERS', shortcut: '', type: 'header' },
            { id: 'group', label: 'Group', shortcut: 'G', path: '/groups?mode=create' },
            { id: 'ledger', label: 'Ledger', shortcut: 'L', path: '/ledgers?action=create' },
            ...(activeCompany?.enableCostCenters !== false ? [{ id: 'cost', label: 'Cost Centre', shortcut: 'C', path: '/cost-centers' }] : []),
            ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
              { id: 'budget', label: 'Budget', shortcut: 'B', path: '/budgets?tab=budgets&action=create' },
              { id: 'scenario', label: 'Scenario', shortcut: 'S', path: '/budgets?tab=scenarios&action=create' },
            ] : []),
            { id: 'h_inv', label: 'INVENTORY MASTERS', shortcut: '', type: 'header' },
            { id: 'stock_group', label: 'Stock Group', shortcut: 'S', path: '/stock-groups?action=create' },
            { id: 'stock_item', label: 'Stock Item', shortcut: 'I', path: '/inventory?action=create' },
            { id: 'unit', label: 'Unit', shortcut: 'U', path: '/units?mode=create' },
            { id: 'godown', label: 'Godown', shortcut: 'O', path: '/godowns?mode=create' },
            { id: 'h_back', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Quit / Back', shortcut: 'Q', action: () => setMenuMode('main') },
          ]
        };

      case 'alter':
        return {
          title: 'Master Alteration',
          items: [
            { id: 'h_acc', label: 'ACCOUNTING MASTERS', shortcut: '', type: 'header' },
            { id: 'group_alter', label: 'Group', shortcut: 'G', path: '/groups' },
            { id: 'ledger_alter', label: 'Ledger', shortcut: 'L', path: '/ledgers' },
            ...(activeCompany?.enableCostCenters !== false ? [{ id: 'cost_alter', label: 'Cost Centre', shortcut: 'C', path: '/cost-centers' }] : []),
            ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
              { id: 'budget_alter', label: 'Budget', shortcut: 'B', path: '/budgets?tab=budgets' },
              { id: 'scenario_alter', label: 'Scenario', shortcut: 'S', path: '/budgets?tab=scenarios' },
            ] : []),
            { id: 'h_inv', label: 'INVENTORY MASTERS', shortcut: '', type: 'header' },
            { id: 'stock_group_alter', label: 'Stock Group', shortcut: 'S', path: '/stock-groups' },
            { id: 'item_alter', label: 'Stock Item', shortcut: 'I', path: '/inventory' },
            { id: 'unit_alter', label: 'Unit', shortcut: 'U', path: '/units' },
            { id: 'godown_alter', label: 'Godown', shortcut: 'O', path: '/godowns' },
            { id: 'h_back', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Quit / Back', shortcut: 'Q', action: () => setMenuMode('main') },
          ]
        };

      case 'display':
        return {
          title: 'Display More Reports',
          items: [
            { id: 'h_accounting', label: 'ACCOUNTING', shortcut: '', type: 'header' },
            { id: 'tb', label: 'Trial Balance', shortcut: 'T', path: '/reports?type=TRIAL_BALANCE' },
            { id: 'db', label: 'Day Book', shortcut: 'D', path: '/reports?type=DAYBOOK' },
            { id: 'cash_bank', label: 'Account Books (Ledger)', shortcut: 'A', path: '/reports?type=LEDGER' },
            { id: 'statement', label: 'Statement of Accounts', shortcut: 'S', path: '/reports?type=OUTSTANDING' },
            ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
              { id: 'budget_var', label: 'Budget Variance', shortcut: 'B', path: '/reports?type=BUDGET_VARIANCE' },
              { id: 'scenario_rep', label: 'Scenario Projection', shortcut: 'N', path: '/reports?type=SCENARIO_REPORT' },
            ] : []),
            { id: 'h_inventory', label: 'INVENTORY & STATUTORY', shortcut: '', type: 'header' },
            { id: 'inv_books', label: 'Inventory Books', shortcut: 'I', path: '/reports?type=STOCK' },
            { id: 'gst_rep', label: 'Statutory Reports (GST)', shortcut: 'G', path: '/reports?type=GST' },
            { id: 'cash_flow', label: 'Cash Flow', shortcut: 'C', path: '/reports?type=CASH_FLOW' },
            { id: 'ratio_rep', label: 'Ratio Analysis', shortcut: 'R', path: '/reports?type=RATIO_ANALYSIS' },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Quit / Back', shortcut: 'Q', action: () => setMenuMode('main') },
          ]
        };

      case 'main':
      default:
        return {
          title: 'Gateway of Smart Accounting',
          items: [
            { id: 'masters', label: 'MASTERS', shortcut: '', type: 'header' },
            { id: 'create', label: 'Create', shortcut: 'C', action: () => { setMenuMode('create'); setSelectedIndex(0); } },
            { id: 'alter', label: 'Alter', shortcut: 'A', action: () => { setMenuMode('alter'); setSelectedIndex(0); } },
            { id: 'chart', label: 'Chart of Accounts', shortcut: 'H', path: '/ledgers' },
            
            { id: 'transactions', label: 'TRANSACTIONS', shortcut: '', type: 'header' },
            { id: 'vouchers', label: 'Vouchers', shortcut: 'V', path: '/vouchers' },
            { id: 'daybook', label: 'Day Book', shortcut: 'K', path: '/reports?type=DAYBOOK' },
            
            { id: 'utilities', label: 'UTILITIES', shortcut: '', type: 'header' },
            { id: 'banking', label: 'Banking', shortcut: 'N', path: '/reports?type=BRS' },
            ...(activeCompany?.enablePayroll ? [{ id: 'payroll', label: 'Payroll', shortcut: 'Y', path: '/payroll' }] : []),
            { id: 'settings', label: 'Settings & Features', shortcut: 'T', path: '/settings' },
            
            { id: 'reports', label: 'REPORTS', shortcut: '', type: 'header' },
            { id: 'balance', label: 'Balance Sheet', shortcut: 'B', path: '/reports?type=BS' },
            { id: 'pl', label: 'Profit & Loss A/c', shortcut: 'P', path: '/reports?type=PL' },
            { id: 'stock', label: 'Stock Summary', shortcut: 'S', path: '/reports?type=STOCK' },
            { id: 'ratio', label: 'Ratio Analysis', shortcut: 'R', path: '/reports?type=RATIO_ANALYSIS' },
            { id: 'display', label: 'Display More Reports', shortcut: 'D', action: () => { setMenuMode('display'); setSelectedIndex(0); } },

            { id: 'overview', label: 'DASHBOARD & EXIT', shortcut: '', type: 'header' },
            { id: 'dashboard', label: 'Dashboard', shortcut: 'O', path: '/dashboard' },
            { id: 'quit', label: 'Quit', shortcut: 'Q', action: () => setShowQuitModal(true) },
          ]
        };
    }
  };

  const { title: menuTitle, items: menuItems } = getMenuItems();
  const selectableItems = menuItems.filter(item => item.type !== 'header');

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;

      // If Quit Modal is open
      if (showQuitModal) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          setQuitSelectedIndex(prev => (prev === 0 ? 1 : 0));
        } else if (e.key.toLowerCase() === 'y' || (e.key === 'Enter' && quitSelectedIndex === 0)) {
          e.preventDefault();
          auth.signOut();
        } else if (e.key.toLowerCase() === 'n' || e.key === 'Escape' || (e.key === 'Enter' && quitSelectedIndex === 1)) {
          e.preventDefault();
          setShowQuitModal(false);
        }
        return;
      }

      if (document.querySelector('[data-global-modal="true"]')) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % selectableItems.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + selectableItems.length) % selectableItems.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = selectableItems[selectedIndex];
        if (item?.action) item.action();
        else if (item?.path) navigate(item.path);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (menuMode !== 'main') {
          setMenuMode('main');
          setSelectedIndex(0);
        } else {
          setShowQuitModal(true);
        }
      } else {
        const key = e.key.toUpperCase();
        const item = selectableItems.find(i => i.shortcut === key);
        if (item) {
          e.preventDefault();
          if (item.action) item.action();
          else if (item.path) navigate(item.path);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedIndex, selectableItems, menuMode, showQuitModal, quitSelectedIndex, navigate]);

  // Determine financial year label
  const finYear = activeCompany?.financialYear || '2025-26';
  const finYearRange = `1-Apr-${finYear.split('-')[0] || '2025'} to 31-Mar-${parseInt(finYear.split('-')[0] || '2025') + 1}`;

  return (
    <div 
      ref={containerRef}
      tabIndex={0}
      className="h-full flex flex-col bg-[#e8eef5] outline-none font-sans text-slate-800 select-none"
    >
      {/* Workspace Area */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 lg:gap-5 items-stretch">
        
        {/* Left Side: Current Period, Date & Company Details */}
        <div className="w-full lg:w-1/2 bg-white rounded-xl border border-slate-200/80 shadow-sm p-4 sm:p-5 flex flex-col justify-between">
          <div>
            {/* Executive Strip Header */}
            <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white rounded-xl p-3.5 mb-4 shadow-sm flex justify-between items-center">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-sky-200">Current Period</div>
                <div className="text-sm font-bold tabular-nums mt-0.5">{finYearRange}</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] font-bold uppercase tracking-widest text-sky-200">Current Date</div>
                <div className="text-sm font-bold tabular-nums mt-0.5 text-amber-300">{format(new Date(), 'EEEE, d-MMM-yyyy')}</div>
              </div>
            </div>

            {/* List of Selected Companies */}
            <div className="text-[11px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">
              List of Selected Companies
            </div>
            <div className="flex justify-between text-[11px] font-bold bg-[#0f2942] text-white px-4 py-1.5 rounded-t-lg uppercase tracking-wider">
              <span>Name of Company</span>
              <span>Date of Last Entry</span>
            </div>
            
            <div className="flex justify-between items-center py-2.5 px-4 rounded-b-lg bg-slate-50 border border-t-0 border-slate-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <Building2 size={16} className="text-[#0f2942] shrink-0" />
                <span className="text-[14.5px] font-bold text-[#0f2942] tracking-tight truncate">
                  {activeCompany?.name || 'Smart Accounting System'}
                </span>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md tabular-nums shrink-0">
                {lastEntryDate}
              </span>
            </div>

            {/* Statutory / Tax Details Summary */}
            {activeCompany?.gstNumber && (
              <div className="mt-3 text-xs font-mono text-slate-600 space-y-1 bg-blue-50/70 p-3 border border-blue-200/80 rounded-lg">
                <div className="flex justify-between">
                  <span className="text-slate-500 font-semibold">{activeCompany.taxLabel || (activeCompany.country ? getCountryTaxInfo(activeCompany.country).taxLabel : 'GSTIN / UIN')}:</span>
                  <span className="font-bold text-[#0f2942] tabular-nums">{activeCompany.gstNumber}</span>
                </div>
                {activeCompany?.state && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-semibold">State / Region:</span>
                    <span className="font-bold text-slate-800">{activeCompany.state}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Keyboard Guide */}
          <div className="mt-4 text-[11px] text-[#0f2942] font-mono bg-slate-100 px-3 py-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2">
            <span>Use <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold shadow-2xs">↑</kbd> <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold shadow-2xs">↓</kbd> or Hotkeys</span>
            <span><kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold shadow-2xs">Enter</kbd> Select • <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold shadow-2xs">Esc</kbd> Back</span>
          </div>
        </div>

        {/* Right Side: Executive Gateway Menu Box */}
        <div className="w-full lg:w-1/2 flex justify-center items-stretch min-h-0">
          <div className="w-full max-w-[420px] h-full border border-slate-200 rounded-xl shadow-md bg-white overflow-hidden flex flex-col">
            
            {/* Executive Navy Box Header */}
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-4 py-2 text-center text-xs font-bold uppercase tracking-wider flex items-center justify-between shrink-0">
              <span className="w-8"></span>
              <span className="text-amber-300">{menuTitle}</span>
              {menuMode !== 'main' ? (
                <button 
                  onClick={() => setMenuMode('main')}
                  className="text-[10px] bg-white/15 hover:bg-white/25 text-white px-2 py-0.5 rounded cursor-pointer border border-white/20"
                  title="Back to Gateway (Esc)"
                >
                  Esc
                </button>
              ) : (
                <span className="w-8"></span>
              )}
            </div>

            {/* Menu List */}
            <div className="flex-1 min-h-0 py-1.5 bg-white flex flex-col overflow-y-auto custom-scrollbar">
              {menuItems.map((item) => {
                if (item.type === 'header') {
                  return (
                    <div 
                      key={item.id} 
                      className="px-5 py-0.5 text-[9.5px] font-bold text-slate-500 mt-1 first:mt-0 border-y border-slate-100 mb-0.5 uppercase tracking-widest bg-slate-50 shrink-0"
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
                    onClick={() => {
                      setSelectedIndex(currentSelectableIndex);
                      if (item.action) item.action();
                      else if (item.path) navigate(item.path);
                    }}
                    className={`mx-2 px-4 py-[3px] rounded-md text-[12.5px] leading-snug cursor-pointer transition-all flex justify-between items-center shrink-0 ${
                      isSelected 
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold shadow-xs' 
                        : 'hover:bg-slate-100 text-slate-800 font-medium'
                    }`}
                  >
                    <div>
                      {labelParts.map((char, idx) => (
                        <span 
                          key={idx} 
                          className={idx === shortcutIndex ? (isSelected ? 'text-amber-300 font-black underline underline-offset-2' : 'text-blue-600 font-black underline underline-offset-2') : ''}
                        >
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

            {/* Bottom Quick Dashboard Action inside menu box */}
            <div className="bg-[#0f2942] px-4 py-2 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] font-medium text-sky-200 truncate">
                {menuMode === 'main' ? 'Smart Accounting · Classic Menu' : `Classic Menu · ${menuTitle}`}
              </span>
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LayoutGrid size={12} />
                <span>Dashboard</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Quit Modal */}
      {showQuitModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center z-50">
          <div className="w-[340px] bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden font-sans">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white font-bold px-4 py-2.5 text-center text-xs uppercase tracking-wider">
              Confirm Exit
            </div>
            <div className="p-6 text-center">
              <div className="text-sm font-bold text-slate-800 mb-6">
                Do you want to sign out of Smart Accounting?
              </div>
              <div className="flex justify-center gap-3 font-mono text-xs">
                <button
                  onClick={() => auth.signOut()}
                  className={`px-5 py-2 rounded-lg font-bold cursor-pointer border transition-colors ${
                    quitSelectedIndex === 0 
                      ? 'bg-rose-600 text-white border-rose-700 shadow-xs' 
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span className="underline font-black">Y</span>es
                </button>
                <button
                  onClick={() => setShowQuitModal(false)}
                  className={`px-5 py-2 rounded-lg font-bold cursor-pointer border transition-colors ${
                    quitSelectedIndex === 1 
                      ? 'bg-blue-600 text-white border-blue-700 shadow-xs' 
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span className="underline font-black">N</span>o
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
