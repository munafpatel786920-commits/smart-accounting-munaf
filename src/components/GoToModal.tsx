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
  Tag,
  Landmark,
  Sliders,
  Compass,
  FolderTree,
  Warehouse,
  Scale,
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
    { id: 'act_sales', label: 'New Sale Bill (Invoice)', subLabel: 'Create customer tax invoice', path: '/vouchers', state: { defaultType: 'Sales', viewMode: 'entry', ts: Date.now() }, icon: Receipt, category: 'Quick Action', shortcut: 'F8' },
    { id: 'act_purchase', label: 'New Purchase Bill', subLabel: 'Record supplier purchase', path: '/vouchers', state: { defaultType: 'Purchase', viewMode: 'entry', ts: Date.now() }, icon: ShoppingCart, category: 'Quick Action', shortcut: 'F9' },
    { id: 'act_receipt', label: 'Receive Money (Receipt)', subLabel: 'Customer payment received', path: '/vouchers', state: { defaultType: 'Receipt', viewMode: 'entry', ts: Date.now() }, icon: ArrowDownLeft, category: 'Quick Action', shortcut: 'F6' },
    { id: 'act_payment', label: 'Pay Money (Payment)', subLabel: 'Supplier or expense payment', path: '/vouchers', state: { defaultType: 'Payment', viewMode: 'entry', ts: Date.now() }, icon: ArrowUpRight, category: 'Quick Action', shortcut: 'F5' },
    { id: 'act_contra', label: 'Contra Entry (Cash / Bank)', subLabel: 'Deposit, withdraw or internal transfer', path: '/vouchers', state: { defaultType: 'Contra', viewMode: 'entry', ts: Date.now() }, icon: Landmark, category: 'Quick Action', shortcut: 'F4' },
    { id: 'act_journal', label: 'Journal Entry (Adjustment)', subLabel: 'Non-cash adjustment voucher', path: '/vouchers', state: { defaultType: 'Journal', viewMode: 'entry', ts: Date.now() }, icon: FileText, category: 'Quick Action', shortcut: 'F7' },
    { id: 'act_party', label: 'Add Customer / Party Ledger', subLabel: 'Create party or account', path: '/ledgers?action=create', icon: UserPlus, category: 'Quick Action', shortcut: 'Alt+C' },
    { id: 'act_item', label: 'Add Stock Item (Product)', subLabel: 'Create inventory item', path: '/inventory?action=create', icon: PackagePlus, category: 'Quick Action' },

    // Core Pages & Navigation
    { id: 'dash', label: 'Dashboard Overview', path: '/dashboard', icon: LayoutDashboard, category: 'Pages', shortcut: 'Alt+M' },
    { id: 'gateway', label: 'Gateway of Smart Accounting (Classic Menu)', subLabel: 'Keyboard-driven Tally-style main menu', path: '/gateway', icon: Compass, category: 'Pages' },
    { id: 'vouchers', label: 'All Vouchers & Day Book', path: '/vouchers', icon: FileText, category: 'Transactions' },
    { id: 'cheque_print', label: 'Cheque Printing (SBI, HDFC, ICICI, Axis)', subLabel: 'Direct CTS-2010 cheque print & alignment', path: '/cheque-printing', icon: Landmark, category: 'Transactions' },

    // Masters
    { id: 'masters_hub', label: 'Master Hub (Create / Alter / Display)', path: '/masters', icon: Sliders, category: 'Masters' },
    { id: 'ledgers', label: 'All Ledgers', path: '/ledgers', icon: BookOpen, category: 'Masters' },
    { id: 'bank_accounts', label: 'Bank Accounts (Ledgers)', path: '/ledgers?filter=bank', icon: Landmark, category: 'Masters' },
    { id: 'tax_ledgers', label: 'Tax Ledgers (CGST / SGST / IGST / UTGST / TDS)', path: '/ledgers?filter=tax', icon: Receipt, category: 'Masters' },
    { id: 'groups', label: 'Account Groups', path: '/groups', icon: FolderTree, category: 'Masters' },
    { id: 'voucher_types', label: 'Voucher Types (Numbering & Rules)', path: '/voucher-types', icon: FileText, category: 'Masters' },
    { id: 'inventory_list', label: 'Stock Items (Products)', path: '/inventory', icon: Package, category: 'Masters' },
    { id: 'stock_groups', label: 'Stock Groups', path: '/stock-groups', icon: FolderTree, category: 'Masters' },
    { id: 'units', label: 'Units of Measurement', path: '/units', icon: Scale, category: 'Masters' },
    { id: 'godowns', label: 'Godowns / Warehouses', path: '/godowns', icon: Warehouse, category: 'Masters' },
    { id: 'price_lists', label: 'Price Lists & Price Levels', subLabel: 'Wholesale, Retail & quantity slabs', path: '/price-lists', icon: Tag, category: 'Masters' },
    ...(activeCompany?.enableCostCenters !== false ? [{ id: 'cost_centers', label: 'Cost Centres & Cost Categories', path: '/cost-centers', icon: Package, category: 'Masters' }] : []),
    ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
      { id: 'budgets_hub', label: 'Budgets & Scenarios', path: '/budgets', icon: Plus, category: 'Masters' },
    ] : []),
    ...(activeCompany?.enablePayroll ? [{ id: 'payroll', label: 'Payroll Management', path: '/payroll', icon: FileText, category: 'Masters' }] : []),

    // Accounting & Inventory Reports
    { id: 'all_reports', label: 'All Reports Hub', path: '/reports', icon: BarChart3, category: 'Reports' },
    { id: 'daybook', label: 'Day Book Report', path: '/reports?type=DAYBOOK', icon: FileText, category: 'Reports' },
    { id: 'cash_book', label: 'Cash Book', path: '/reports?type=CASH_BOOK', icon: BookOpen, category: 'Reports' },
    { id: 'bank_book', label: 'Bank Book', path: '/reports?type=BANK_BOOK', icon: Landmark, category: 'Reports' },
    { id: 'ledger_rep', label: 'Ledger Statement', path: '/reports?type=LEDGER', icon: BookOpen, category: 'Reports' },
    { id: 'trial_balance', label: 'Trial Balance', path: '/reports?type=TRIAL_BALANCE', icon: BarChart3, category: 'Reports' },
    { id: 'pl', label: 'Profit & Loss Statement', path: '/reports?type=PL', icon: BarChart3, category: 'Reports' },
    { id: 'bs', label: 'Balance Sheet', path: '/reports?type=BS', icon: BarChart3, category: 'Reports' },
    { id: 'receivables', label: 'Outstanding Receivables', path: '/reports?type=OUTSTANDING&sub=RECEIVABLES', icon: ArrowDownLeft, category: 'Reports' },
    { id: 'payables', label: 'Outstanding Payables', path: '/reports?type=OUTSTANDING&sub=PAYABLES', icon: ArrowUpRight, category: 'Reports' },
    { id: 'sales_reg', label: 'Sales Register', path: '/reports?type=SALES_REGISTER', icon: Receipt, category: 'Reports' },
    { id: 'purchase_reg', label: 'Purchase Register', path: '/reports?type=PURCHASE_REGISTER', icon: ShoppingCart, category: 'Reports' },
    { id: 'gst', label: 'GST & HSN Summary Report', path: '/reports?type=GST', icon: FileText, category: 'Reports' },
    { id: 'inventory_rep', label: 'Stock Summary & Item Profitability', path: '/reports?type=STOCK', icon: Package, category: 'Reports' },
    { id: 'stock_movement', label: 'Stock Movement (Inward / Outward)', path: '/reports?type=STOCK_MOVEMENT', icon: Package, category: 'Reports' },
    { id: 'cash_flow', label: 'Cash Flow Statement', path: '/reports?type=CASH_FLOW', icon: BarChart3, category: 'Reports' },
    { id: 'fund_flow', label: 'Fund Flow Statement', path: '/reports?type=FUND_FLOW', icon: BarChart3, category: 'Reports' },
    { id: 'ratio_analysis', label: 'Ratio Analysis', path: '/reports?type=RATIO_ANALYSIS', icon: BarChart3, category: 'Reports' },
    { id: 'brs', label: 'Bank Reconciliation (BRS)', path: '/reports?type=BRS', icon: BarChart3, category: 'Reports' },
    ...(activeCompany?.enableBudgetsAndScenarios !== false ? [
      { id: 'budget_variance', label: 'Budget Variance Report', path: '/reports?type=BUDGET_VARIANCE', icon: BarChart3, category: 'Reports' },
      { id: 'scenario_report', label: 'Scenario Projection Report', path: '/reports?type=SCENARIO_REPORT', icon: BarChart3, category: 'Reports' },
    ] : []),

    { id: 'company', label: 'Companies & Backup', path: '/company', icon: Building2, category: 'System' },
    { id: 'features', label: 'Company Features (F11)', path: '/settings?tab=features', icon: Settings, category: 'System' },
    { id: 'settings', label: 'Settings & Configuration (F12)', path: '/settings?tab=configure', icon: Settings, category: 'System' },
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
      className="fixed inset-0 z-[200] flex items-start justify-center pt-[10vh] bg-slate-950/55 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#0f1f33] w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-700 flex flex-col max-h-[72vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-[#0c2038] via-[#112d4e] to-[#0f4c5c] px-4 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <Search className="text-teal-300" size={16} />
            <span className="text-xs font-bold uppercase tracking-wider text-white">
              Global Search &amp; Navigation
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[10.5px] font-mono font-semibold bg-white/10 hover:bg-white/20 text-white px-2 py-0.5 rounded-md border border-white/20 cursor-pointer"
          >
            Esc
          </button>
        </div>

        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3 bg-slate-50 dark:bg-slate-900/60">
          <Search className="text-teal-700 dark:text-teal-400 shrink-0" size={17} />
          <input
            ref={inputRef}
            type="text"
            placeholder="Search any page, party name, stock item, or report..."
            className="flex-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 outline-none text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400"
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
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-700"
              title="Clear search"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2 custom-scrollbar bg-white dark:bg-[#0f1f33]">
          {filteredOptions.length > 0 ? (
            <div className="space-y-0.5">
              {filteredOptions.map((opt, index) => {
                const Icon = opt.icon;
                const isSelected = index === selectedIndex;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => handleSelectOption(opt)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-lg transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#0c2038] text-white'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`p-2 rounded-lg shrink-0 ${isSelected ? 'bg-teal-500/20 text-teal-300' : 'bg-slate-100 dark:bg-slate-800 text-[#0c2038] dark:text-teal-400'}`}>
                        <Icon size={15} />
                      </div>
                      <div className="text-left min-w-0">
                        <p className="font-semibold text-xs sm:text-sm truncate">{opt.label}</p>
                        <p className={`text-[11px] truncate ${isSelected ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}`}>
                          {opt.category}{opt.subLabel ? ` · ${opt.subLabel}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-2">
                      {opt.shortcut && (
                        <kbd className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                          isSelected ? 'bg-white/15 text-teal-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'
                        }`}>
                          {opt.shortcut}
                        </kbd>
                      )}
                      {isSelected && <ArrowRight size={15} className="text-teal-300" />}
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

        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>Type a party name, item, or report name</span>
          <span className="font-mono text-[#0c2038] dark:text-teal-400 font-semibold">↑↓ Navigate · Enter Open · Esc Close</span>
        </div>
      </div>
    </div>
  );
}
