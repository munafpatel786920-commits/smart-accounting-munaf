import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../firebase';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { dataService, isDemoMode } from '../services/dataService';
import { calculateFinancialSummary } from '../lib/voucherUtils';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { Ledger, Product, Voucher } from '../types';
import { format } from 'date-fns';
import {
  Building2,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  Settings,
  ChevronRight,
  FolderKanban,
  FileText,
  Landmark,
  BarChart3,
  ArrowLeft,
  Menu,
  X,
  Sparkles,
  Bot,
} from 'lucide-react';

type SubMenuMode =
  | 'main'
  | 'create'
  | 'alter'
  | 'banking'
  | 'utilities'
  | 'outstandings'
  | 'gst'
  | 'display';

interface GatewayItem {
  id: string;
  label: string;
  hotkey: string;
  shortcutLabel?: string;
  hasSubmenu?: boolean;
  path?: string;
  state?: Record<string, unknown>;
  action?: () => void;
}

interface SubMenuEntry {
  id: string;
  label: string;
  shortcut: string;
  path?: string;
  state?: Record<string, unknown>;
  type?: 'header' | 'item';
  action?: () => void;
}

interface SearchResultEntry {
  id: string;
  title: string;
  category: string;
  hint?: string;
  path?: string;
  state?: Record<string, unknown>;
  action?: () => void;
}

function formatFinancialPeriod(financialYear?: string): string {
  const fy = (financialYear || '2026-27').trim();
  const match = fy.match(/^(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  const endYear = startYear + 1;
  return `01-04-${startYear} – 31-03-${endYear}`;
}

function renderLabelWithHotkey(label: string, hotkey: string, isSelected: boolean) {
  if (!hotkey) return <span>{label}</span>;

  // Check if the hotkey appears inside parentheses e.g. "(1)", "(V)", "(K)", "(X)", "(W)", "(0)"
  const parenToken = `(${hotkey.toUpperCase()})`;
  const parenIdx = label.toUpperCase().indexOf(parenToken);
  if (parenIdx !== -1) {
    const before = label.slice(0, parenIdx);
    const token = label.slice(parenIdx, parenIdx + parenToken.length);
    const after = label.slice(parenIdx + parenToken.length);
    return (
      <span>
        {before}
        <span
          className={`underline underline-offset-2 font-bold ${
            isSelected ? 'text-[#fef08a]' : 'text-[#0c2038] dark:text-slate-100'
          }`}
        >
          {token}
        </span>
        {after}
      </span>
    );
  }

  // Otherwise match exact case first (e.g. 'y' in Company, 'l' in Payroll, 'i' in Overview), then fallback case-insensitive
  let idx = label.indexOf(hotkey);
  if (idx === -1) {
    idx = label.toUpperCase().indexOf(hotkey.toUpperCase());
  }
  if (idx === -1) return <span>{label}</span>;

  return (
    <span>
      {label.slice(0, idx)}
      <span
        className={`underline underline-offset-2 font-bold ${
          isSelected ? 'text-[#fef08a]' : 'text-[#0c2038] dark:text-slate-100'
        }`}
      >
        {label[idx]}
      </span>
      {label.slice(idx + 1)}
    </span>
  );
}

export default function Gateway() {
  const navigate = useNavigate();
  const { activeCompany, isOfflineMode } = useCompany();
  const { workingDate, openDateModal } = useWorkingDate();

  const [menuMode, setMenuMode] = useState<SubMenuMode>('main');
  // 2D cursor inside the 3x2 main Gateway grid: col 0..2, isBottom false(top)/true(sec4), row index
  const [cursor, setCursor] = useState<{ col: 0 | 1 | 2; bottom: boolean; row: number }>({
    col: 1,
    bottom: false,
    row: 0,
  });
  const [subSelectedIndex, setSubSelectedIndex] = useState(0);

  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchHighlightIdx, setSearchHighlightIdx] = useState(0);

  const [showQuitModal, setShowQuitModal] = useState(false);
  const [quitSelectedIndex, setQuitSelectedIndex] = useState<0 | 1>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const currencySymbol =
    activeCompany?.currencySymbol ||
    (activeCompany?.country === 'India' ? '₹' : activeCompany?.country ? '' : '₹');

  // Subscribe to company data cleanly for live counts, financial KPI strip, and instant search
  useEffect(() => {
    if (!activeCompany?.id) {
      setVouchers([]);
      setLedgers([]);
      setProducts([]);
      setGodowns([]);
      return;
    }

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubVouchers = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (rows) => setVouchers(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubLedgers = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (rows) => setLedgers(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubProducts = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (rows) => setProducts(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubGodowns = dataService.onSnapshotCollection<any>(
      'godowns',
      conditions,
      (rows) => setGodowns(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    return () => {
      unsubVouchers();
      unsubLedgers();
      unsubProducts();
      unsubGodowns();
    };
  }, [activeCompany?.id]);

  // Compute live 8-metric financial strip
  const kpiStats = useMemo(() => {
    const summary = calculateFinancialSummary(ledgers, vouchers, products, godowns);
    const balances = summary.ledgerBalances;

    const getGroupSum = (groupNames: string[], matchCashName = false) =>
      ledgers
        .filter((l) => {
          const g = (l.group || '').trim().toLowerCase();
          const n = (l.name || '').trim().toLowerCase();
          return (
            groupNames.some((gn) => g === gn.toLowerCase()) ||
            (matchCashName && (n === 'cash' || n === 'cash a/c'))
          );
        })
        .reduce((acc, l) => acc + (Number(balances[l.id!]) || 0), 0);

    const cashInHand = getGroupSum(['Cash-in-Hand', 'Cash in Hand'], true);
    const bankBalance = getGroupSum(['Bank Accounts', 'Bank Account', 'Bank OD A/c', 'Bank OCC A/c']);
    const cashAndBank = cashInHand + bankBalance;

    const receivablesRaw = getGroupSum(['Sundry Debtors']);
    const payablesRaw = getGroupSum(['Sundry Creditors']);

    const gstLedgers = ledgers.filter((l) => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      return (
        g === 'duties & taxes' ||
        g.includes('tax') ||
        g.includes('gst') ||
        n.includes('cgst') ||
        n.includes('sgst') ||
        n.includes('igst') ||
        n.includes('utgst') ||
        n === 'gst payable'
      );
    });
    const gstNetCredit = -gstLedgers.reduce((acc, l) => acc + (Number(balances[l.id!]) || 0), 0);

    return {
      totalSales: summary.salesTotal || 0,
      totalPurchases: summary.purchaseTotal || 0,
      cashAndBank,
      netProfit: summary.netProfit || 0,
      receivables: Math.max(0, receivablesRaw),
      payables: payablesRaw < 0 ? Math.abs(payablesRaw) : 0,
      closingStock: summary.closingStockValue || 0,
      gstPayable: Math.max(0, gstNetCredit),
    };
  }, [ledgers, vouchers, products, godowns]);

  // Define the exact columns for the classic Gateway grid
  const topColumns: { num: string; title: string; icon: React.ReactNode; items: GatewayItem[] }[] = useMemo(
    () => [
      {
        num: '01',
        title: 'MASTERS & ACCOUNTS',
        icon: <FolderKanban size={13} className="text-slate-400" />,
        items: [
          {
            id: 'create_master',
            label: 'Create Master',
            hotkey: 'C',
            hasSubmenu: true,
            action: () => {
              setMenuMode('create');
              setSubSelectedIndex(0);
            },
          },
          {
            id: 'alter_master',
            label: 'Alter / View Masters',
            hotkey: 'A',
            hasSubmenu: true,
            action: () => {
              setMenuMode('alter');
              setSubSelectedIndex(0);
            },
          },
          {
            id: 'chart_of_accounts',
            label: 'Chart of Accounts',
            hotkey: 'h',
            path: '/ledgers',
          },
          {
            id: 'multi_create_ledgers',
            label: 'Multi-Create Ledgers (K)',
            hotkey: 'K',
            shortcutLabel: 'Alt+C',
            path: '/ledgers?action=multi_create',
          },
        ],
      },
      {
        num: '02',
        title: 'TRANSACTIONS & VOUCHERS',
        icon: <FileText size={13} className="text-slate-400" />,
        items: [
          {
            id: 'sales_invoice',
            label: 'Sales Invoice (1)',
            hotkey: '1',
            shortcutLabel: 'F8',
            path: '/vouchers',
            state: { defaultType: 'Sales', viewMode: 'entry' },
          },
          {
            id: 'purchase_invoice',
            label: 'Purchase Invoice (2)',
            hotkey: '2',
            shortcutLabel: 'F9',
            path: '/vouchers',
            state: { defaultType: 'Purchase', viewMode: 'entry' },
          },
          {
            id: 'payment_entry',
            label: 'Payment Entry (V)',
            hotkey: 'V',
            shortcutLabel: 'F5',
            path: '/vouchers',
            state: { defaultType: 'Payment', viewMode: 'entry' },
          },
          {
            id: 'receipt_entry',
            label: 'Receipt Entry (3)',
            hotkey: '3',
            shortcutLabel: 'F6',
            path: '/vouchers',
            state: { defaultType: 'Receipt', viewMode: 'entry' },
          },
          {
            id: 'journal_entry',
            label: 'Journal Entry',
            hotkey: 'J',
            shortcutLabel: 'F7',
            path: '/vouchers',
            state: { defaultType: 'Journal', viewMode: 'entry' },
          },
          {
            id: 'day_book',
            label: 'Day Book',
            hotkey: 'D',
            path: '/reports?type=DAYBOOK',
          },
          {
            id: 'payroll_entry',
            label: 'Payroll Entry',
            hotkey: 'l',
            path: '/payroll',
          },
        ],
      },
      {
        num: '03',
        title: 'BANKING, COMPANY & UTILITIES',
        icon: <Landmark size={13} className="text-slate-400" />,
        items: [
          {
            id: 'banking_cheques',
            label: 'Banking & Cheques',
            hotkey: 'B',
            hasSubmenu: true,
            action: () => {
              setMenuMode('banking');
              setSubSelectedIndex(0);
            },
          },
          {
            id: 'brs',
            label: 'Bank Reconciliation (BRS) (0)',
            hotkey: '0',
            shortcutLabel: 'Ctrl+B',
            path: '/reports?type=BRS',
          },
          {
            id: 'company_period',
            label: 'Company & Period',
            hotkey: 'y',
            hasSubmenu: true,
            path: '/company',
          },
          {
            id: 'feature_controls',
            label: 'Feature Controls (X)',
            hotkey: 'X',
            shortcutLabel: 'F11',
            path: '/settings?tab=features',
          },
          {
            id: 'settings_shortcuts',
            label: 'Settings & Shortcuts (W)',
            hotkey: 'W',
            shortcutLabel: 'F12',
            path: '/settings?tab=configure',
          },
          {
            id: 'utilities_data',
            label: 'Utilities & Data',
            hotkey: 'U',
            hasSubmenu: true,
            action: () => {
              setMenuMode('utilities');
              setSubSelectedIndex(0);
            },
          },
        ],
      },
    ],
    []
  );

  const reportColumns: { subtitle: string; items: GatewayItem[] }[] = useMemo(
    () => [
      {
        subtitle: 'FINAL ACCOUNTS',
        items: [
          { id: 'balance_sheet', label: 'Balance Sheet', hotkey: 'B', path: '/reports?type=BS' },
          { id: 'pl_statement', label: 'Profit & Loss Statement', hotkey: 'P', path: '/reports?type=PL' },
          { id: 'trial_balance', label: 'Trial Balance', hotkey: 'T', path: '/reports?type=TRIAL_BALANCE' },
        ],
      },
      {
        subtitle: 'BOOKS & INVENTORY',
        items: [
          { id: 'ledger_statement', label: 'Ledger Statement', hotkey: 'L', path: '/reports?type=LEDGER' },
          { id: 'stock_summary', label: 'Stock Summary', hotkey: 'S', path: '/reports?type=STOCK' },
          {
            id: 'outstandings',
            label: 'Outstandings',
            hotkey: 'O',
            hasSubmenu: true,
            action: () => {
              setMenuMode('outstandings');
              setSubSelectedIndex(0);
            },
          },
        ],
      },
      {
        subtitle: 'TAXATION & ANALYTICS',
        items: [
          {
            id: 'gst_taxation',
            label: 'GST & Taxation',
            hotkey: 'G',
            hasSubmenu: true,
            action: () => {
              setMenuMode('gst');
              setSubSelectedIndex(0);
            },
          },
          { id: 'financial_ratios', label: 'Financial Ratios', hotkey: 'R', path: '/reports?type=RATIO_ANALYSIS' },
          {
            id: 'more_reports',
            label: 'More Reports',
            hotkey: 'M',
            hasSubmenu: true,
            action: () => {
              setMenuMode('display');
              setSubSelectedIndex(0);
            },
          },
          { id: 'dashboard_overview', label: 'Dashboard Overview', hotkey: 'i', path: '/dashboard' },
        ],
      },
    ],
    []
  );

  // Drill-down submenus so every '>' item acts like authentic Tally sub-menus while preserving routes
  const subMenuConfig = useMemo<{ title: string; items: SubMenuEntry[] }>(() => {
    switch (menuMode) {
      case 'create':
        return {
          title: 'Master Creation',
          items: [
            { id: 'h_acc', label: 'ACCOUNTING MASTERS', shortcut: '', type: 'header' },
            { id: 'group', label: 'Group', shortcut: 'G', path: '/groups?mode=create' },
            { id: 'ledger', label: 'Ledger', shortcut: 'L', path: '/ledgers?action=create' },
            { id: 'bank_acc', label: 'Bank Account', shortcut: 'K', path: '/ledgers?filter=bank&action=create' },
            { id: 'tax_led', label: 'Tax Ledger (GST / Duties)', shortcut: 'T', path: '/ledgers?filter=tax&action=create' },
            { id: 'voucher_type', label: 'Voucher Type', shortcut: 'V', path: '/voucher-types?mode=create' },
            ...(activeCompany?.enableCostCenters !== false
              ? [{ id: 'cost', label: 'Cost Centre & Category', shortcut: 'C', path: '/cost-centers?action=create' }]
              : []),
            ...(activeCompany?.enableBudgetsAndScenarios !== false
              ? [
                  { id: 'budget', label: 'Budget', shortcut: 'B', path: '/budgets?tab=budgets&action=create' },
                  { id: 'scenario', label: 'Scenario', shortcut: 'N', path: '/budgets?tab=scenarios&action=create' },
                ]
              : []),
            { id: 'h_inv', label: 'INVENTORY & PRICING MASTERS', shortcut: '', type: 'header' },
            { id: 'stock_group', label: 'Stock Group', shortcut: 'S', path: '/stock-groups?action=create' },
            { id: 'stock_item', label: 'Stock Item', shortcut: 'I', path: '/inventory?action=create' },
            { id: 'unit', label: 'Unit of Measurement', shortcut: 'U', path: '/units?mode=create' },
            { id: 'godown', label: 'Godown / Warehouse', shortcut: 'O', path: '/godowns?mode=create' },
            { id: 'price_list', label: 'Price List', shortcut: 'P', path: '/price-lists?mode=create' },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
      case 'alter':
        return {
          title: 'Alter / View Masters',
          items: [
            { id: 'h_acc', label: 'ACCOUNTING MASTERS', shortcut: '', type: 'header' },
            { id: 'group', label: 'Group', shortcut: 'G', path: '/groups' },
            { id: 'ledger', label: 'Ledger', shortcut: 'L', path: '/ledgers' },
            { id: 'bank_acc', label: 'Bank Accounts', shortcut: 'K', path: '/ledgers?filter=bank' },
            { id: 'tax_led', label: 'Tax Ledgers', shortcut: 'T', path: '/ledgers?filter=tax' },
            { id: 'voucher_type', label: 'Voucher Type', shortcut: 'V', path: '/voucher-types' },
            ...(activeCompany?.enableCostCenters !== false
              ? [{ id: 'cost', label: 'Cost Centre & Category', shortcut: 'C', path: '/cost-centers' }]
              : []),
            ...(activeCompany?.enableBudgetsAndScenarios !== false
              ? [
                  { id: 'budget', label: 'Budgets', shortcut: 'B', path: '/budgets?tab=budgets' },
                  { id: 'scenario', label: 'Scenarios', shortcut: 'N', path: '/budgets?tab=scenarios' },
                ]
              : []),
            { id: 'h_inv', label: 'INVENTORY & PRICING MASTERS', shortcut: '', type: 'header' },
            { id: 'stock_group', label: 'Stock Group', shortcut: 'S', path: '/stock-groups' },
            { id: 'stock_item', label: 'Stock Item', shortcut: 'I', path: '/inventory' },
            { id: 'unit', label: 'Units', shortcut: 'U', path: '/units' },
            { id: 'godown', label: 'Godowns', shortcut: 'O', path: '/godowns' },
            { id: 'price_list', label: 'Price Lists', shortcut: 'P', path: '/price-lists' },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
      case 'banking':
        return {
          title: 'Banking & Cheques',
          items: [
            { id: 'h_bank', label: 'BANKING OPERATIONS', shortcut: '', type: 'header' },
            { id: 'cheque_print', label: 'Cheque Printing (SBI / HDFC / ICICI / Axis)', shortcut: 'C', path: '/cheque-printing' },
            { id: 'brs', label: 'Bank Reconciliation (BRS)', shortcut: 'R', path: '/reports?type=BRS' },
            { id: 'bank_book', label: 'Bank Book', shortcut: 'B', path: '/reports?type=BANK_BOOK' },
            { id: 'cash_book', label: 'Cash Book', shortcut: 'K', path: '/reports?type=CASH_BOOK' },
            { id: 'bank_ledgers', label: 'Bank Account Ledgers', shortcut: 'A', path: '/ledgers?filter=bank' },
            {
              id: 'contra',
              label: 'Contra Voucher (Deposit / Withdrawal)',
              shortcut: 'N',
              path: '/vouchers',
              state: { defaultType: 'Contra', viewMode: 'entry' },
            },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
      case 'utilities':
        return {
          title: 'Utilities & Data Management',
          items: [
            { id: 'h_data', label: 'COMPANY & SYSTEM UTILITIES', shortcut: '', type: 'header' },
            { id: 'backup', label: 'Backup, Restore & SQLite Migration', shortcut: 'B', path: '/settings?tab=configure' },
            { id: 'price_lists', label: 'Price Lists & Slab Rules', shortcut: 'P', path: '/price-lists' },
            { id: 'voucher_types', label: 'Voucher Types & Numbering Series', shortcut: 'V', path: '/voucher-types' },
            { id: 'company_hub', label: 'Company Hub & Financial Periods', shortcut: 'C', path: '/company' },
            { id: 'all_vouchers', label: 'All Vouchers & Registers (F10)', shortcut: 'O', path: '/vouchers' },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
      case 'outstandings':
        return {
          title: 'Outstandings & Party Ageing',
          items: [
            { id: 'h_out', label: 'STATEMENT OF ACCOUNTS', shortcut: '', type: 'header' },
            { id: 'receivables', label: 'Outstanding Receivables (Debtors)', shortcut: 'R', path: '/reports?type=OUTSTANDING&sub=RECEIVABLES' },
            { id: 'payables', label: 'Outstanding Payables (Creditors)', shortcut: 'P', path: '/reports?type=OUTSTANDING&sub=PAYABLES' },
            { id: 'all_out', label: 'Combined Outstandings & Ageing', shortcut: 'O', path: '/reports?type=OUTSTANDING' },
            { id: 'ledger_stmt', label: 'Party Ledger Statement', shortcut: 'L', path: '/reports?type=LEDGER' },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
      case 'gst':
        return {
          title: 'GST & Statutory Taxation',
          items: [
            { id: 'h_gst', label: 'GST RETURNS & TAX SUMMARY', shortcut: '', type: 'header' },
            { id: 'gst_summary', label: 'GST Computation & Tax Returns (GSTR-1 / 3B)', shortcut: 'G', path: '/reports?type=GST' },
            { id: 'tax_ledgers', label: 'Tax Ledgers (CGST / SGST / IGST / UTGST)', shortcut: 'T', path: '/ledgers?filter=tax' },
            { id: 'sales_reg', label: 'Sales Register', shortcut: 'S', path: '/reports?type=SALES_REGISTER' },
            { id: 'purchase_reg', label: 'Purchase Register', shortcut: 'P', path: '/reports?type=PURCHASE_REGISTER' },
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
      case 'display':
      default:
        return {
          title: 'Display More Reports',
          items: [
            { id: 'h_books', label: 'ACCOUNTING BOOKS & REGISTERS', shortcut: '', type: 'header' },
            { id: 'day_book', label: 'Day Book', shortcut: 'D', path: '/reports?type=DAYBOOK' },
            { id: 'cash_book', label: 'Cash Book', shortcut: 'C', path: '/reports?type=CASH_BOOK' },
            { id: 'bank_book', label: 'Bank Book', shortcut: 'K', path: '/reports?type=BANK_BOOK' },
            { id: 'sales_reg', label: 'Sales Register', shortcut: 'S', path: '/reports?type=SALES_REGISTER' },
            { id: 'purchase_reg', label: 'Purchase Register', shortcut: 'P', path: '/reports?type=PURCHASE_REGISTER' },
            { id: 'h_fin', label: 'FINANCIAL & INVENTORY ANALYTICS', shortcut: '', type: 'header' },
            { id: 'stock_move', label: 'Stock Movement & Item Profitability', shortcut: 'M', path: '/reports?type=STOCK_MOVEMENT' },
            { id: 'cash_flow', label: 'Cash Flow Statement', shortcut: 'F', path: '/reports?type=CASH_FLOW' },
            { id: 'fund_flow', label: 'Fund Flow Statement', shortcut: 'U', path: '/reports?type=FUND_FLOW' },
            ...(activeCompany?.enableBudgetsAndScenarios !== false
              ? [
                  { id: 'budget_var', label: 'Budget Variance', shortcut: 'B', path: '/reports?type=BUDGET_VARIANCE' },
                  { id: 'scenario_proj', label: 'Scenario Projection', shortcut: 'N', path: '/reports?type=SCENARIO_REPORT' },
                ]
              : []),
            { id: 'h_nav', label: 'NAVIGATION', shortcut: '', type: 'header' },
            { id: 'back', label: 'Back to Gateway', shortcut: 'Q', action: () => setMenuMode('main') },
          ],
        };
    }
  }, [menuMode, activeCompany?.enableCostCenters, activeCompany?.enableBudgetsAndScenarios]);

  const selectableSubItems = useMemo(
    () => subMenuConfig.items.filter((i) => i.type !== 'header'),
    [subMenuConfig.items]
  );

  // Live instant command search across menus, vouchers, masters, reports, ledgers, and stock items
  const searchResults = useMemo<SearchResultEntry[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    const staticEntries: SearchResultEntry[] = [
      ...topColumns.flatMap((c) =>
        c.items.map((it) => ({
          id: `menu_${it.id}`,
          title: it.label,
          category: c.title,
          hint: it.shortcutLabel || it.hotkey,
          path: it.path,
          state: it.state,
          action: it.action,
        }))
      ),
      ...reportColumns.flatMap((c) =>
        c.items.map((it) => ({
          id: `rep_${it.id}`,
          title: it.label,
          category: `Reports · ${c.subtitle}`,
          hint: it.hotkey,
          path: it.path,
          state: it.state,
          action: it.action,
        }))
      ),
      { id: 'act_contra', title: 'Contra Voucher', category: 'Vouchers', hint: 'F4', path: '/vouchers', state: { defaultType: 'Contra', viewMode: 'entry' } },
      { id: 'act_credit_note', title: 'Credit Note (Sales Return)', category: 'Vouchers', hint: 'Alt+F6', path: '/vouchers', state: { defaultType: 'Credit Note', viewMode: 'entry' } },
      { id: 'act_debit_note', title: 'Debit Note (Purchase Return)', category: 'Vouchers', hint: 'Alt+F5', path: '/vouchers', state: { defaultType: 'Debit Note', viewMode: 'entry' } },
      { id: 'act_stock_journal', title: 'Stock Journal / Manufacturing', category: 'Inventory', hint: 'F10', path: '/vouchers', state: { defaultType: 'Stock Journal', viewMode: 'entry' } },
      { id: 'act_cheques', title: 'Cheque Printing (SBI, HDFC, ICICI, Axis)', category: 'Banking', path: '/cheque-printing' },
      { id: 'act_cash_book', title: 'Cash Book', category: 'Reports', path: '/reports?type=CASH_BOOK' },
      { id: 'act_bank_book', title: 'Bank Book', category: 'Reports', path: '/reports?type=BANK_BOOK' },
      { id: 'act_sales_reg', title: 'Sales Register', category: 'Reports', path: '/reports?type=SALES_REGISTER' },
      { id: 'act_pur_reg', title: 'Purchase Register', category: 'Reports', path: '/reports?type=PURCHASE_REGISTER' },
      { id: 'act_stock_move', title: 'Stock Movement & Item Profitability', category: 'Reports', path: '/reports?type=STOCK_MOVEMENT' },
      { id: 'act_fund_flow', title: 'Fund Flow', category: 'Reports', path: '/reports?type=FUND_FLOW' },
      { id: 'act_cash_flow', title: 'Cash Flow', category: 'Reports', path: '/reports?type=CASH_FLOW' },
      { id: 'act_price_list', title: 'Price Lists', category: 'Masters', path: '/price-lists' },
      { id: 'act_godowns', title: 'Godowns / Warehouses', category: 'Inventory', path: '/godowns' },
      { id: 'act_units', title: 'Units of Measurement', category: 'Inventory', path: '/units' },
      { id: 'act_stock_groups', title: 'Stock Groups', category: 'Inventory', path: '/stock-groups' },
    ];

    const ledgerEntries: SearchResultEntry[] = ledgers
      .filter((l) => (l.name || '').toLowerCase().includes(q) || (l.group || '').toLowerCase().includes(q))
      .slice(0, 8)
      .map((l) => ({
        id: `ledger_${l.id}`,
        title: l.name,
        category: `Ledger · ${l.group}`,
        path: `/reports?type=LEDGER&ledgerId=${encodeURIComponent(l.id || '')}`,
      }));

    const productEntries: SearchResultEntry[] = products
      .filter((p) => (p.name || '').toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))
      .slice(0, 6)
      .map((p) => ({
        id: `item_${p.id}`,
        title: p.name,
        category: `Stock Item${p.sku ? ` · ${p.sku}` : ''}`,
        path: '/inventory',
      }));

    const matchedStatic = staticEntries.filter(
      (e) => e.title.toLowerCase().includes(q) || e.category.toLowerCase().includes(q)
    );

    return [...matchedStatic, ...ledgerEntries, ...productEntries].slice(0, 14);
  }, [searchQuery, topColumns, reportColumns, ledgers, products]);

  const executeItem = (item?: { action?: () => void; path?: string; state?: Record<string, unknown> }) => {
    if (!item) return;
    if (item.action) {
      item.action();
    } else if (item.path) {
      navigate(item.path, item.state ? { state: { ...item.state, ts: Date.now() } } : undefined);
    }
  };

  const executeSearchResult = (entry?: SearchResultEntry) => {
    if (!entry) return;
    setSearchQuery('');
    setSearchFocused(false);
    executeItem(entry);
  };

  // Focus container when mode or modals settle
  useEffect(() => {
    if (!searchFocused) {
      containerRef.current?.focus();
    }
  }, [menuMode, showQuitModal, searchFocused]);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
      if (!isInput && !target.closest('[data-gateway-search="true"]')) {
        setSearchFocused(false);
        containerRef.current?.focus();
      }
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  // Full 2D keyboard navigation + single-key hotkeys + '/' inline search focus
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      if (document.querySelector('[data-global-modal="true"]')) return;

      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      const inSearchInput = document.activeElement === searchInputRef.current;

      if (inSearchInput) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (searchQuery) {
            setSearchQuery('');
          } else {
            searchInputRef.current?.blur();
            setSearchFocused(false);
            containerRef.current?.focus();
          }
        } else if (e.key === 'ArrowDown' && searchResults.length > 0) {
          e.preventDefault();
          setSearchHighlightIdx((prev) => (prev + 1) % searchResults.length);
        } else if (e.key === 'ArrowUp' && searchResults.length > 0) {
          e.preventDefault();
          setSearchHighlightIdx((prev) => (prev - 1 + searchResults.length) % searchResults.length);
        } else if (e.key === 'Enter' && searchResults.length > 0) {
          e.preventDefault();
          executeSearchResult(searchResults[searchHighlightIdx] || searchResults[0]);
        }
        return;
      }

      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;

      // Quit modal navigation
      if (showQuitModal) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          setQuitSelectedIndex((prev) => (prev === 0 ? 1 : 0));
        } else if (e.key.toLowerCase() === 'y' || (e.key === 'Enter' && quitSelectedIndex === 0)) {
          e.preventDefault();
          auth.signOut();
        } else if (e.key.toLowerCase() === 'n' || e.key === 'Escape' || (e.key === 'Enter' && quitSelectedIndex === 1)) {
          e.preventDefault();
          setShowQuitModal(false);
        }
        return;
      }

      // Focus inline search bar with '/'
      if (e.key === '/') {
        e.preventDefault();
        setSearchFocused(true);
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
        return;
      }

      // Drill-down sub-menu mode
      if (menuMode !== 'main') {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSubSelectedIndex((prev) => (prev + 1) % selectableSubItems.length);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSubSelectedIndex((prev) => (prev - 1 + selectableSubItems.length) % selectableSubItems.length);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          executeItem(selectableSubItems[subSelectedIndex]);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setMenuMode('main');
          setSubSelectedIndex(0);
        } else {
          const upper = e.key.toUpperCase();
          const match = selectableSubItems.find((it) => it.shortcut.toUpperCase() === upper);
          if (match) {
            e.preventDefault();
            executeItem(match);
          }
        }
        return;
      }

      // Main Gateway 2D Grid Navigation
      const activeList = cursor.bottom ? reportColumns[cursor.col].items : topColumns[cursor.col].items;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (cursor.row + 1 < activeList.length) {
          setCursor({ ...cursor, row: cursor.row + 1 });
        } else if (!cursor.bottom) {
          setCursor({ col: cursor.col, bottom: true, row: 0 });
        } else {
          setCursor({ col: cursor.col, bottom: false, row: 0 });
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (cursor.row > 0) {
          setCursor({ ...cursor, row: cursor.row - 1 });
        } else if (cursor.bottom) {
          const topLen = topColumns[cursor.col].items.length;
          setCursor({ col: cursor.col, bottom: false, row: topLen - 1 });
        } else {
          const botLen = reportColumns[cursor.col].items.length;
          setCursor({ col: cursor.col, bottom: true, row: botLen - 1 });
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const nextCol = ((cursor.col + 1) % 3) as 0 | 1 | 2;
        const targetList = cursor.bottom ? reportColumns[nextCol].items : topColumns[nextCol].items;
        setCursor({
          col: nextCol,
          bottom: cursor.bottom,
          row: Math.min(cursor.row, targetList.length - 1),
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const prevCol = ((cursor.col + 2) % 3) as 0 | 1 | 2;
        const targetList = cursor.bottom ? reportColumns[prevCol].items : topColumns[prevCol].items;
        setCursor({
          col: prevCol,
          bottom: cursor.bottom,
          row: Math.min(cursor.row, targetList.length - 1),
        });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeItem(activeList[cursor.row]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setShowQuitModal(true);
      } else {
        // Underlined single-key jump (prioritize current section first to disambiguate B / L cleanly)
        const keyUpper = e.key.toUpperCase();
        const topFlat = topColumns.flatMap((c) => c.items);
        const botFlat = reportColumns.flatMap((c) => c.items);
        const primaryPool = cursor.bottom ? [...botFlat, ...topFlat] : [...topFlat, ...botFlat];
        const match = primaryPool.find((it) => it.hotkey.toUpperCase() === keyUpper);
        if (match) {
          e.preventDefault();
          executeItem(match);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cursor,
    menuMode,
    showQuitModal,
    quitSelectedIndex,
    selectableSubItems,
    subSelectedIndex,
    topColumns,
    reportColumns,
    searchQuery,
    searchResults,
    searchHighlightIdx,
  ]);

  const formattedDate = useMemo(() => {
    try {
      return format(new Date(`${workingDate}T00:00:00`), 'EEEE, dd-MM-yyyy');
    } catch {
      return workingDate;
    }
  }, [workingDate]);

  const periodLabel = useMemo(
    () => formatFinancialPeriod(activeCompany?.financialYear),
    [activeCompany?.financialYear]
  );

  const companyName = activeCompany?.name || 'Smart Accounting';
  const formatAmount = (val: number) => formatCurrencyUtil(val, currencySymbol);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className="h-full w-full flex flex-col bg-white dark:bg-slate-900 overflow-hidden outline-none select-none text-slate-800 dark:text-slate-100"
    >
      {/* 1. View Switcher & Company Meta Sub-Header */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Left: Segmented Switcher + Company Name + Counts */}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="inline-flex items-center border border-slate-300 dark:border-slate-600 rounded-[3px] p-[2px] bg-white dark:bg-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => setMenuMode('main')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-[#0c2038] text-white text-[11.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Menu size={12} />
              <span>Smart Desk</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <LayoutGrid size={12} className="text-slate-500 dark:text-slate-400" />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/company')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <Building2 size={12} className="text-slate-500 dark:text-slate-400" />
              <span>Company</span>
            </button>
          </div>

          <span className="hidden sm:inline-block h-4 w-px bg-slate-200 dark:bg-slate-700" />

          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[12.5px] font-bold text-[#0c2038] dark:text-white truncate max-w-[260px]">
              {companyName}
            </span>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {vouchers.length} vouchers · {ledgers.length} ledgers
            </span>
          </div>
        </div>

        {/* Right: Working Date, Financial Period, F11 Features, F12 Configure */}
        <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] shrink-0">
          <button
            type="button"
            onClick={openDateModal}
            title="Click or press F2 to change working date"
            className="hidden md:inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-[#0c2038] dark:hover:text-white cursor-pointer transition-colors whitespace-nowrap"
          >
            <span>Date:</span>
            <span className="font-semibold text-[#0c2038] dark:text-slate-100 font-mono tabular-nums">
              {formattedDate}
            </span>
          </button>

          <span className="hidden md:inline-block h-3.5 w-px bg-slate-200 dark:bg-slate-700" />

          <div className="hidden lg:inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>Period:</span>
            <span className="font-semibold text-[#0c2038] dark:text-slate-100 font-mono tabular-nums">
              {periodLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate('/settings?tab=features')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Company Features (F11)"
          >
            <SlidersHorizontal size={12} className="text-slate-500 dark:text-slate-400" />
            <span>F11 Features</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/settings?tab=configure')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0"
            title="Configure Settings (F12)"
          >
            <Settings size={12} className="text-slate-500 dark:text-slate-400" />
            <span>F12 Configure</span>
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-insights'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-teal-200 dark:border-teal-500/40 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-teal-800 dark:text-teal-300 text-[11.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            title="AI Financial Insights"
          >
            <Sparkles size={12} className="text-teal-700 dark:text-teal-400" />
            <span>AI Insight</span>
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-assistant'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-sky-800 dark:text-sky-300 text-[11.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            title="AI Accounting Assistant (Alt+A)"
          >
            <Bot size={12} className="text-sky-700 dark:text-sky-400" />
            <span>AI Assistant</span>
          </button>
        </div>
      </div>

      {/* 2. Crisp Cloud Gateway Header Strip */}
      <div className="bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 px-4 py-2 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[10.5px] font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/30 px-2 py-0.5 rounded-md tracking-wider uppercase shrink-0">
            Smart Desk
          </span>
          <h1 className="text-[13px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
            {menuMode === 'main'
              ? `Workspace — ${companyName}`
              : `${subMenuConfig.title} — ${companyName}`}
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {menuMode !== 'main' && (
            <button
              type="button"
              onClick={() => setMenuMode('main')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft size={11} />
              <span>Esc: Main Menu</span>
            </button>
          )}
          <span className="hidden sm:inline text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Press underlined key or <kbd className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-[10px]">/</kbd> to search
          </span>
        </div>
      </div>

      {/* 3. Inline Command Search Bar */}
      <div
        data-gateway-search="true"
        className="relative bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-3.5 py-1.5 flex items-center gap-2.5 shrink-0"
      >
        <Search size={14} className="text-slate-400 shrink-0" />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onFocus={() => setSearchFocused(true)}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchHighlightIdx(0);
            setSearchFocused(true);
          }}
          placeholder={`Go to any voucher, master, ledger, or report in ${companyName}...`}
          className="flex-1 bg-transparent text-[12.5px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              searchInputRef.current?.focus();
            }}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-0.5"
            title="Clear search"
          >
            <X size={13} />
          </button>
        )}
        <span className="text-[11px] font-mono text-slate-400 shrink-0">/ · Alt+Q</span>

        {/* Live Search Dropdown */}
        {searchFocused && searchQuery.trim().length > 0 && (
          <div className="absolute left-0 right-0 top-full z-30 bg-white dark:bg-slate-900 border-b border-x border-slate-300 dark:border-slate-700 shadow-lg max-h-72 overflow-y-auto custom-scrollbar">
            {searchResults.length === 0 ? (
              <div className="px-4 py-3 text-xs text-slate-500">
                No matching vouchers, masters, ledgers, or reports for &quot;{searchQuery}&quot;.
              </div>
            ) : (
              searchResults.map((res, idx) => {
                const isHl = idx === searchHighlightIdx;
                return (
                  <button
                    key={res.id}
                    type="button"
                    onMouseEnter={() => setSearchHighlightIdx(idx)}
                    onClick={() => executeSearchResult(res)}
                    className={`w-full px-4 py-2 text-left flex items-center justify-between border-b border-slate-100 dark:border-slate-800 last:border-b-0 cursor-pointer ${
                      isHl
                        ? 'bg-[#0c2038] text-white'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-[12.5px] font-medium truncate">{res.title}</span>
                      <span
                        className={`text-[10.5px] font-mono uppercase tracking-wide ${
                          isHl ? 'text-sky-200' : 'text-slate-400'
                        }`}
                      >
                        {res.category}
                      </span>
                    </div>
                    {res.hint && (
                      <span
                        className={`text-[10.5px] font-mono shrink-0 ${
                          isHl ? 'text-amber-300 font-bold' : 'text-slate-400'
                        }`}
                      >
                        {res.hint}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 4. Main Workspace Body */}
      {menuMode !== 'main' ? (
        /* Drill-Down Sub-Menu View */
        <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50/60 dark:bg-slate-950/40 p-4 flex items-start justify-center custom-scrollbar">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md overflow-hidden">
            <div className="bg-[#0c2038] text-white px-4 py-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                {subMenuConfig.title}
              </span>
              <button
                type="button"
                onClick={() => setMenuMode('main')}
                className="text-[10.5px] font-mono bg-white/10 hover:bg-white/20 px-2 py-0.5 rounded-[2px] text-white cursor-pointer"
              >
                Esc: Back
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {subMenuConfig.items.map((item) => {
                if (item.type === 'header') {
                  return (
                    <div
                      key={item.id}
                      className="px-4 py-1.5 bg-slate-50 dark:bg-slate-800/70 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      {item.label}
                    </div>
                  );
                }
                const sIdx = selectableSubItems.findIndex((x) => x.id === item.id);
                const isSelected = sIdx === subSelectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSubSelectedIndex(sIdx)}
                    onClick={() => executeItem(item)}
                    className={`w-full px-4 py-2 text-left text-[12.5px] flex items-center justify-between cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#0c2038] text-white font-semibold'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <span>{renderLabelWithHotkey(item.label, item.shortcut, isSelected)}</span>
                    {item.shortcut && (
                      <span
                        className={`text-[11px] font-mono ${
                          isSelected ? 'text-teal-300 font-bold' : 'text-slate-400'
                        }`}
                      >
                        {item.shortcut}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Classic 3-Column + Section 04 Gateway Grid */
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto custom-scrollbar">
          {/* Top 3 Columns: 01 Masters, 02 Transactions, 03 Banking/Company */}
          <div
            data-tour="smart-desk-grid"
            className="flex-1 grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-700 min-h-0"
          >
            {topColumns.map((col, colIdx) => (
              <div key={col.num} className="flex flex-col bg-white dark:bg-slate-900">
                {/* Column Section Header */}
                <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center gap-2 shrink-0">
                  <span className="text-[10.5px] font-mono font-bold text-slate-400">{col.num}</span>
                  {col.icon}
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                    {col.title}
                  </span>
                </div>

                {/* Column Items */}
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {col.items.map((item, rowIdx) => {
                    const isSelected = !cursor.bottom && cursor.col === colIdx && cursor.row === rowIdx;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setCursor({ col: colIdx as 0 | 1 | 2, bottom: false, row: rowIdx })}
                        onClick={() => {
                          setCursor({ col: colIdx as 0 | 1 | 2, bottom: false, row: rowIdx });
                          executeItem(item);
                        }}
                        className={`w-full px-3.5 py-2 text-left text-[12.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#0c2038] text-white font-semibold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-100 font-normal'
                        }`}
                      >
                        <span className="truncate">{renderLabelWithHotkey(item.label, item.hotkey, isSelected)}</span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {item.shortcutLabel && (
                            <span
                              className={`text-[11px] font-mono ${
                                isSelected ? 'text-slate-200 font-semibold' : 'text-slate-400'
                              }`}
                            >
                              {item.shortcutLabel}
                            </span>
                          )}
                          {item.hasSubmenu && (
                            <ChevronRight
                              size={13}
                              className={isSelected ? 'text-teal-300' : 'text-slate-400'}
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Section 04: Reports & Statutory Compliance */}
          <div className="border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0">
            <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-mono font-bold text-slate-400">04</span>
                <BarChart3 size={13} className="text-slate-400" />
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                  REPORTS &amp; STATUTORY COMPLIANCE
                </span>
              </div>
              <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-slate-400">
                Financial statements, books, GST &amp; analysis
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-700">
              {reportColumns.map((subCol, colIdx) => (
                <div key={subCol.subtitle} className="flex flex-col">
                  <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                    {subCol.subtitle}
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {subCol.items.map((item, rowIdx) => {
                      const isSelected = cursor.bottom && cursor.col === colIdx && cursor.row === rowIdx;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setCursor({ col: colIdx as 0 | 1 | 2, bottom: true, row: rowIdx })}
                          onClick={() => {
                            setCursor({ col: colIdx as 0 | 1 | 2, bottom: true, row: rowIdx });
                            executeItem(item);
                          }}
                          className={`w-full px-3.5 py-1.5 text-left text-[12.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#0c2038] text-white font-semibold'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-100 font-normal'
                          }`}
                        >
                          <span className="truncate">{renderLabelWithHotkey(item.label, item.hotkey, isSelected)}</span>
                          {item.hasSubmenu && (
                            <ChevronRight
                              size={13}
                              className={isSelected ? 'text-teal-300' : 'text-slate-400'}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 5. Keyboard Legend Strip */}
      <div className="border-t border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span>
            <strong className="text-slate-700 dark:text-slate-200">↑ ↓</strong> Move
          </span>
          <span className="text-slate-300 dark:text-slate-600">|</span>
          <span>
            <strong className="text-slate-700 dark:text-slate-200">← →</strong> Columns
          </span>
          <span className="text-slate-300 dark:text-slate-600">|</span>
          <span>Underlined letter jumps directly</span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span>
            <strong className="text-slate-700 dark:text-slate-200">↵</strong> Open
          </span>
          <span className="text-slate-300 dark:text-slate-600">|</span>
          <button
            type="button"
            onClick={() => {
              setSearchFocused(true);
              setTimeout(() => searchInputRef.current?.focus(), 0);
            }}
            className="hover:text-[#0c2038] dark:hover:text-white cursor-pointer"
          >
            <strong className="text-slate-700 dark:text-slate-200">/</strong> Search
          </button>
        </div>
      </div>

      {/* 6. Live 8-Metric Financial KPI Strip */}
      <div className="border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-700 shrink-0">
        {[
          {
            label: 'TOTAL SALES',
            value: formatAmount(kpiStats.totalSales),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=SALES_REGISTER',
          },
          {
            label: 'TOTAL PURCHASES',
            value: formatAmount(kpiStats.totalPurchases),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=PURCHASE_REGISTER',
          },
          {
            label: 'CASH & BANK',
            value: formatAmount(kpiStats.cashAndBank),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=BANK_BOOK',
          },
          {
            label: 'NET PROFIT',
            value: formatAmount(kpiStats.netProfit),
            color: kpiStats.netProfit >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400',
            path: '/reports?type=PL',
          },
          {
            label: 'RECEIVABLES',
            value: formatAmount(kpiStats.receivables),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=OUTSTANDING&sub=RECEIVABLES',
          },
          {
            label: 'PAYABLES',
            value: formatAmount(kpiStats.payables),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=OUTSTANDING&sub=PAYABLES',
          },
          {
            label: 'CLOSING STOCK',
            value: formatAmount(kpiStats.closingStock),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=STOCK',
          },
          {
            label: 'GST PAYABLE',
            value: formatAmount(kpiStats.gstPayable),
            color: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=GST',
          },
        ].map((metric) => (
          <button
            key={metric.label}
            type="button"
            onClick={() => navigate(metric.path)}
            className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 truncate">
              {metric.label}
            </div>
            <div className={`text-[12.5px] font-mono font-bold tabular-nums mt-0.5 truncate ${metric.color}`}>
              {metric.value}
            </div>
          </button>
        ))}
      </div>

      {/* 7. Bottom Shortcut & Session Status Line */}
      <div className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
        <div className="truncate">
          F11: Features (GST/Stock/Payroll) · F12: Configure (Settings) · Alt+K: Calculator · Ctrl+K: Search · Esc: Back
        </div>
        <div className="tabular-nums shrink-0 text-slate-600 dark:text-slate-300 font-medium">
          {companyName} · FY {periodLabel} ·{' '}
          {isDemoMode() ? 'Demo Mode · 1/2/31 Dates' : isOfflineMode ? 'Offline SQLite' : 'Cloud Live'} ·{' '}
          {vouchers.length} Vouchers
        </div>
      </div>

      {/* Confirm Exit Modal */}
      {showQuitModal && (
        <div
          data-global-modal="true"
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center z-50"
        >
          <div className="w-[340px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-hidden font-sans">
            <div className="bg-[#0c2038] text-white font-bold px-4 py-2.5 text-center text-xs uppercase tracking-wider">
              Confirm Exit
            </div>
            <div className="p-6 text-center">
              <div className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-6">
                Do you want to sign out of Smart Accounting?
              </div>
              <div className="flex justify-center gap-3 font-mono text-xs">
                  <button
                    type="button"
                    onClick={() => auth.signOut()}
                    className={`px-5 py-2 rounded-[2px] font-bold cursor-pointer border transition-colors ${
                      quitSelectedIndex === 0
                        ? 'bg-[#0c2038] text-white border-[#0c2038]'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    <span className="underline font-black">Y</span>es
                  </button>
                <button
                  type="button"
                  onClick={() => setShowQuitModal(false)}
                  className={`px-5 py-2 rounded font-bold cursor-pointer border transition-colors ${
                    quitSelectedIndex === 1
                      ? 'bg-[#0c2038] text-white border-[#0c2038]'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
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
