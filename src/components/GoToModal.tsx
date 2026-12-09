import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCompany } from '../contexts/CompanyContext';
import { dataService } from '../services/dataService';
import { Ledger, Product } from '../types';
import { 
  Search, 
  FileText, 
  BookOpen, 
  Package, 
  BarChart3, 
  Settings, 
  LayoutDashboard,
  ArrowRight,
  Plus,
  Receipt,
  ShoppingCart,
  ArrowDownLeft,
  ArrowUpRight,
  UserPlus,
  PackagePlus,
  Building2,
  X
} from 'lucide-react';

interface GoToOption {
  id: string;
  label: string;
  subLabel?: string;
  path: string;
  state?: Record<string, any>;
  icon: any;
  category: string;
  shortcut?: string;
}

interface GoToModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function GoToModal({ isOpen, onClose }: GoToModalProps) {
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen || !activeCompany?.id) return;
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubL = dataService.onSnapshotCollection<Ledger>('ledgers', conditions, setLedgers, () => {});
    const unsubP = dataService.onSnapshotCollection<Product>('products', conditions, setProducts, () => {});
    return () => {
      unsubL();
      unsubP();
    };
  }, [isOpen, activeCompany?.id]);

  const baseOptions: GoToOption[] = useMemo(() => [
    // 1-Click Fast Actions
    { id: 'act_sales', label: 'New Sale Bill (Invoice)', subLabel: 'Create customer GST invoice', path: '/vouchers', state: { defaultType: 'Sales', viewMode: 'entry' }, icon: Receipt, category: 'Quick Action', shortcut: 'F8' },
    { id: 'act_purchase', label: 'New Purchase Bill', subLabel: 'Record supplier purchase', path: '/vouchers', state: { defaultType: 'Purchase', viewMode: 'entry' }, icon: ShoppingCart, category: 'Quick Action', shortcut: 'F9' },
    { id: 'act_receipt', label: 'Receive Money (Receipt)', subLabel: 'Customer payment received', path: '/vouchers', state: { defaultType: 'Receipt', viewMode: 'entry' }, icon: ArrowDownLeft, category: 'Quick Action', shortcut: 'F6' },
    { id: 'act_payment', label: 'Pay Money (Payment)', subLabel: 'Supplier or expense payment', path: '/vouchers', state: { defaultType: 'Payment', viewMode: 'entry' }, icon: ArrowUpRight, category: 'Quick Action', shortcut: 'F5' },
    { id: 'act_party', label: 'Add Customer / Party Ledger', subLabel: 'Create party or account', path: '/ledgers?action=create', icon: UserPlus, category: 'Quick Action' },
    { id: 'act_item', label: 'Add Stock Item (Product)', subLabel: 'Create inventory item', path: '/inventory?action=create', icon: PackagePlus, category: 'Quick Action' },

    // Core Pages & Reports
    { id: 'gateway', label: 'Gateway of Smart Accounting (Classic Menu)', path: '/', icon: LayoutDashboard, category: 'Pages' },
    { id: 'dash', label: 'Dashboard Overview', path: '/dashboard', icon: LayoutDashboard, category: 'Pages' },
    { id: 'vouchers', label: 'All Vouchers & Day Book', path: '/vouchers', icon: FileText, category: 'Transactions' },
    { id: 'daybook', label: 'Day Book Report', path: '/reports?type=DAYBOOK', icon: FileText, category: 'Reports' },
    { id: 'ledgers', label: 'Parties & Ledgers', path: '/ledgers', icon: BookOpen, category: 'Masters' },
    { id: 'inventory_list', label: 'Products & Stock List', path: '/inventory', icon: Package, category: 'Masters' },
    { id: 'inventory_rep', label: 'Stock Summary Report', path: '/reports?type=STOCK', icon: Package, category: 'Reports' },
    { id: 'pl', label: 'Profit & Loss Statement', path: '/reports?type=PL', icon: BarChart3, category: 'Reports' },
    { id: 'bs', label: 'Balance Sheet', path: '/reports?type=BS', icon: BarChart3, category: 'Reports' },
    { id: 'gst', label: 'GST & HSN Summary Report', path: '/reports?type=GST', icon: FileText, category: 'Reports' },
    { id: 'outstanding', label: 'Pending Receivables & Payables', path: '/reports?type=OUTSTANDING', icon: FileText, category: 'Reports' },
    { id: 'trial_balance', label: 'Trial Balance', path: '/reports?type=TRIAL_BALANCE', icon: BarChart3, category: 'Reports' },
    { id: 'ratio_analysis', label: 'Ratio Analysis', path: '/reports?type=RATIO_ANALYSIS', icon: BarChart3, category: 'Reports' },
    { id: 'cash_flow', label: 'Cash Flow Statement', path: '/reports?type=CASH_FLOW', icon: BarChart3, category: 'Reports' },
    { id: 'brs', label: 'Bank Reconciliation (BRS)', path: '/reports?type=BRS', icon: BarChart3, category: 'Reports' },
    ...(activeCompany?.enableCostCenters !== false ? [{ id: 'cost_centers', label: 'Cost Centres', path: '/cost-centers', icon: Package, category: 'Masters' }] : []),
    ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
      { id: 'budgets_hub', label: 'Budgets & Scenarios', path: '/budgets', icon: Plus, category: 'Masters' },
      { id: 'budget_variance', label: 'Budget Variance Report', path: '/reports?type=BUDGET_VARIANCE', icon: BarChart3, category: 'Reports' },
      { id: 'scenario_report', label: 'Scenario Projection Report', path: '/reports?type=SCENARIO_REPORT', icon: BarChart3, category: 'Reports' },
    ] : []),
    ...(activeCompany?.enablePayroll ? [{ id: 'payroll', label: 'Payroll Management', path: '/payroll', icon: FileText, category: 'Masters' }] : []),
    { id: 'company', label: 'Companies & Backup', path: '/company', icon: Building2, category: 'System' },
    { id: 'settings', label: 'Settings & Features', path: '/settings', icon: Settings, category: 'System' },
  ], [activeCompany?.enableCostCenters, activeCompany?.enableBudgetsAndScenarios, activeCompany?.enablePayroll]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const staticMatches = q
      ? baseOptions.filter(opt =>
          opt.label.toLowerCase().includes(q) ||
          opt.category.toLowerCase().includes(q) ||
          (opt.subLabel && opt.subLabel.toLowerCase().includes(q))
        )
      : baseOptions;

    if (!q) {
      return staticMatches;
    }

    const ledgerMatches: GoToOption[] = ledgers
      .filter(l => l.name.toLowerCase().includes(q) || (l.group || '').toLowerCase().includes(q))
      .slice(0, 6)
      .map(l => ({
        id: `ledger-${l.id}`,
        label: l.name,
        subLabel: `${l.group} · Open Ledger Statement`,
        path: `/reports?type=LEDGER&ledgerId=${l.id}`,
        icon: BookOpen,
        category: 'Party / Ledger'
      }));

    const productMatches: GoToOption[] = products
      .filter(p => p.name.toLowerCase().includes(q) || (p.hsnCode || '').toLowerCase().includes(q))
      .slice(0, 6)
      .map(p => ({
        id: `prod-${p.id}`,
        label: p.name,
        subLabel: `Unit: ${p.unit || 'Pcs'}${p.hsnCode ? ` · HSN ${p.hsnCode}` : ''}`,
        path: '/inventory',
        icon: Package,
        category: 'Stock Item'
      }));

    return [...staticMatches, ...ledgerMatches, ...productMatches];
  }, [search, baseOptions, ledgers, products]);

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const handleSelectOption = (opt: GoToOption) => {
    if (opt.state) {
      navigate(opt.path, { state: opt.state });
    } else {
      navigate(opt.path);
    }
    onClose();
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filteredOptions.length > 0) {
          setSelectedIndex(prev => (prev + 1) % filteredOptions.length);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filteredOptions.length > 0) {
          setSelectedIndex(prev => (prev - 1 + filteredOptions.length) % filteredOptions.length);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filteredOptions[selectedIndex]) {
          handleSelectOption(filteredOptions[selectedIndex]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, filteredOptions, selectedIndex, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-start justify-center pt-[12vh] bg-slate-950/50 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[68vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-200 flex items-center gap-3 bg-slate-50">
          <Search className="text-blue-600 shrink-0" size={19} />
          <input
            ref={inputRef}
            type="text"
            placeholder="Search any page, party name, stock item, or report..."
            className="flex-1 bg-transparent border-none outline-none text-sm font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setSelectedIndex(0);
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              title="Clear search"
            >
              <X size={15} />
            </button>
          )}
          <kbd className="px-2 py-1 bg-slate-200/80 rounded text-[10px] font-bold text-slate-600 font-mono">
            ESC
          </kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-2 custom-scrollbar">
          {filteredOptions.length > 0 ? (
            <div className="space-y-1">
              {filteredOptions.map((opt, index) => {
                const Icon = opt.icon;
                const isSelected = index === selectedIndex;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => handleSelectOption(opt)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-xl transition-colors cursor-pointer ${
                      isSelected 
                        ? 'bg-blue-600 text-white shadow-sm' 
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`p-2 rounded-lg shrink-0 ${isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
                        <Icon size={17} />
                      </div>
                      <div className="text-left min-w-0">
                        <p className="font-bold text-xs sm:text-sm truncate">{opt.label}</p>
                        <p className={`text-[11px] truncate ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                          {opt.category}{opt.subLabel ? ` · ${opt.subLabel}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-2">
                      {opt.shortcut && (
                        <kbd className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                        }`}>
                          {opt.shortcut}
                        </kbd>
                      )}
                      {isSelected && <ArrowRight size={16} />}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="py-12 text-center text-slate-400 text-xs">
              No matching pages, parties, or stock items found for &quot;{search}&quot;.
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex justify-between items-center text-[11px] font-medium text-slate-500">
          <span>Type a party name, item, or report name</span>
          <span className="font-mono">↑↓ Navigate · Enter Open</span>
        </div>
      </div>
    </div>
  );
}
