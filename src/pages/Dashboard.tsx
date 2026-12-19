import React, { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { collection, query, onSnapshot, orderBy, where } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Voucher, Product, Ledger } from '../types';
import { formatCurrency as formatCurrencyUtil, formatBalance as formatBalanceUtil } from '../lib/utils';
import { getGroupCategory } from '../constants';
import { 
  TrendingUp, 
  TrendingDown, 
  Wallet, 
  ArrowUpRight, 
  ArrowDownRight,
  Package,
  Building2,
  FileText,
  Plus,
  Calculator,
  Zap,
  Users,
  MapPin,
  Calendar,
  Printer,
  X,
  Eye,
  LayoutGrid,
  Landmark,
  Percent,
  BookOpen,
  Database,
  ShoppingBag,
  ShoppingCart,
  PieChart as PieChartIcon,
  Award,
  UserCheck,
  ShieldCheck,
  Bell,
  BookMarked,
  Shield,
  HardDrive,
  Settings,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Layers,
  FileSpreadsheet,
  Sparkles,
  Receipt,
  UserPlus,
  PackagePlus,
  CheckCircle2,
  ArrowRight,
  Bot,
  Loader2,
  QrCode
} from 'lucide-react';
import * as XLSX from 'xlsx';
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import { getFinancialInsights } from '../services/geminiService';
import { 
  LineChart,
  Line,
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend
} from 'recharts';
import { useCompany } from '../contexts/CompanyContext';
import { calculateFinancialSummary, isNonPostingVoucher } from '../lib/voucherUtils';
import { dataService } from '../services/dataService';
import ProductSummaryModal from '../components/ProductSummaryModal';
import VoucherPrint from '../components/VoucherPrint';
import EInvoiceEwayModal from '../components/EInvoiceEwayModal';
import PaymentRemindersModal from '../components/PaymentRemindersModal';
import { computePartyAgeingAlerts, loadReminderRules } from '../lib/paymentReminders';
import { triggerScopedPrint } from '../lib/printUtils';

export default function Dashboard() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { activeCompany } = useCompany();
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [selectedSummaryProduct, setSelectedSummaryProduct] = useState<Product | null>(null);
  const [selectedSummaryVoucher, setSelectedSummaryVoucher] = useState<Voucher | null>(null);
  const [einvoiceVoucher, setEinvoiceVoucher] = useState<Voucher | null>(null);
  const [activeDetailModal, setActiveDetailModal] = useState<'income' | 'expenses' | 'profit_loss' | 'cash_bank' | 'receivables' | 'payables' | 'stock_value' | 'gross_profit' | 'cash_in_hand' | 'bank_balance' | null>(null);
  const [modalSearchTerm, setModalSearchTerm] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiInsights, setAiInsights] = useState<string | null>(null);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState(false);
  
  const [stats, setStats] = useState({
    income: 0,
    expenses: 0,
    profit: 0,
    grossProfit: 0,
    stockValue: 0,
    receivables: 0,
    payables: 0,
    totalSales: 0,
    totalPurchases: 0,
    cashInHand: 0,
    bankBalance: 0,
    cashBankBalance: 0
  });

  const currencySymbol = activeCompany?.currencySymbol || (activeCompany?.country === 'India' ? '₹' : (activeCompany?.country ? '' : '₹'));

  const formatCurrency = (amount: number) => {
    return formatCurrencyUtil(amount, currencySymbol);
  };

  const formatBalance = (amount: number) => {
    return formatBalanceUtil(amount, currencySymbol);
  };

  const [monthlyData, setMonthlyData] = useState<any[]>([]);
  const [productSalesData, setProductSalesData] = useState<any[]>([]);
  const [topCustomersData, setTopCustomersData] = useState<any[]>([]);
  const [expenseBreakdownData, setExpenseBreakdownData] = useState<any[]>([]);
  const [cashFlowTrendData, setCashFlowTrendData] = useState<any[]>([]);

  const COLORS = ['#2563eb', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0d9488'];

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isAiModalOpen) {
        e.preventDefault();
        setIsAiModalOpen(false);
      } else if (selectedSummaryVoucher) {
        e.preventDefault();
        setSelectedSummaryVoucher(null);
      } else if (selectedSummaryProduct) {
        e.preventDefault();
        setSelectedSummaryProduct(null);
      } else if (activeDetailModal) {
        e.preventDefault();
        setActiveDetailModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isAiModalOpen, selectedSummaryVoucher, selectedSummaryProduct, activeDetailModal]);

  const financialSummary = React.useMemo(() => {
    return calculateFinancialSummary(ledgers, vouchers, products, godowns);
  }, [ledgers, vouchers, products, godowns]);

  const handleDashboardExportExcel = () => {
    if (!activeCompany) return;
    try {
      const wb = XLSX.utils.book_new();
      const summaryRows = [
        { Metric: 'Company', Value: activeCompany.name },
        { Metric: 'Financial Year', Value: activeCompany.financialYear || '2026-27' },
        { Metric: 'Total Income', Value: stats.income },
        { Metric: 'Total Expenses', Value: stats.expenses },
        { Metric: 'Gross Profit / Loss', Value: stats.grossProfit },
        { Metric: 'Net Profit / Loss', Value: stats.profit },
        { Metric: 'Receivables (Debtors)', Value: stats.receivables },
        { Metric: 'Payables (Creditors)', Value: stats.payables },
        { Metric: 'Cash in Hand', Value: stats.cashInHand },
        { Metric: 'Bank Accounts', Value: stats.bankBalance },
        { Metric: 'Closing Stock Value', Value: stats.stockValue }
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

      const ledgerRows = ledgers.map(l => ({
        Name: l.name,
        Group: l.group,
        OpeningBalance: l.openingBalance || 0,
        CurrentBalance: Number(ledgerBalances[l.id!]) || 0
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledgerRows), 'Ledgers');

      const voucherRows = vouchers.map(v => ({
        Date: v.date,
        Type: v.type,
        Number: v.voucherNumber,
        Party: ledgers.find(l => l.id === v.ledgerId)?.name || '',
        Amount: v.totalAmount || v.amount || 0,
        Narration: v.narration || ''
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(voucherRows), 'Vouchers');

      XLSX.writeFile(wb, `${activeCompany.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_Dashboard_Summary.xlsx`);
      toast.success('Excel exported!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to export Excel');
    }
  };

  const [aiError, setAiError] = useState<string | null>(null);

  const handleDashboardAiInsights = async () => {
    if (!activeCompany) return;
    setIsAiLoading(true);
    setAiError(null);
    setAiInsights(null);
    setIsAiModalOpen(true);
    try {
      const insights = await getFinancialInsights(
        {
          ...financialSummary,
          cashBalance: stats.cashInHand,
          bankBalance: stats.bankBalance,
        },
        activeCompany.name,
        'DASHBOARD'
      );
      setAiInsights(insights);
    } catch (err: any) {
      const msg = err?.message || 'Unknown error';
      setAiError(msg);
      toast.error('Failed to generate AI insights: ' + msg);
    } finally {
      setIsAiLoading(false);
    }
  };

  const ledgerBalances = financialSummary.ledgerBalances;
  const productStocks = financialSummary.productStocks;

  const sundryDebtors = React.useMemo(() => {
    return ledgers
      .filter(l => l.group === 'Sundry Debtors')
      .map(l => ({ ...l, balance: Number(ledgerBalances[l.id!]) || 0 }))
      .sort((a, b) => b.balance - a.balance);
  }, [ledgers, ledgerBalances]);

  const sundryCreditors = React.useMemo(() => {
    return ledgers
      .filter(l => l.group === 'Sundry Creditors')
      .map(l => ({ ...l, balance: Number(ledgerBalances[l.id!]) || 0 }))
      .sort((a, b) => b.balance - a.balance);
  }, [ledgers, ledgerBalances]);

  useEffect(() => {
    if (!ledgers.length && !vouchers.length) return;

    const getGroupCurrentBalance = (groupNames: string[], includeCashByName: boolean = false) => {
      return ledgers
        .filter(l => 
          groupNames.some(g => l.group?.trim().toLowerCase() === g.toLowerCase()) || 
          (includeCashByName && (l.name.toLowerCase() === 'cash' || l.name.toLowerCase() === 'cash a/c'))
        )
        .reduce((sum, l) => sum + (Number(ledgerBalances[l.id!]) || 0), 0);
    };

    const receivables = getGroupCurrentBalance(['Sundry Debtors']);
    const payables = Math.abs(getGroupCurrentBalance(['Sundry Creditors']));
    const cashInHand = getGroupCurrentBalance(['Cash-in-Hand', 'Cash in Hand'], true);
    const bankBalance = getGroupCurrentBalance(['Bank Accounts', 'Bank Account']);
    const cashBankBalance = cashInHand + bankBalance;

    setStats({
      income: financialSummary.totalIncome,
      expenses: financialSummary.totalExpenses,
      profit: financialSummary.netProfit,
      grossProfit: financialSummary.grossProfit,
      receivables,
      payables,
      stockValue: financialSummary.closingStockValue,
      totalSales: financialSummary.salesTotal,
      totalPurchases: financialSummary.purchaseTotal,
      cashInHand,
      bankBalance,
      cashBankBalance
    });
  }, [vouchers, ledgers, products, financialSummary, ledgerBalances]);

  const lowStockProducts = products
    .map(p => ({ ...p, stock: productStocks[p.id!] || 0 }))
    .filter(p => p.stock < (p.minStockLevel || 10))
    .sort((a, b) => a.stock - b.stock);

  const topDebtors = ledgers
    .filter(l => l.group === 'Sundry Debtors')
    .map(l => ({ ...l, balance: Number(ledgerBalances[l.id!]) || 0 }))
    .filter(l => l.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 5);

  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribeV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (voucherData) => {
        const sorted = [...voucherData].sort((a, b) => new Date(b.createdAt || b.date || 0).getTime() - new Date(a.createdAt || a.date || 0).getTime());
        setVouchers(sorted);
        setError(null);
      },
      (error: any) => {
        const errStr = String(error?.message || error || '');
        if (
          error?.code === 'permission-denied' ||
          errStr.includes('insufficient permissions') ||
          errStr.includes('INTERNAL ASSERTION FAILED') ||
          errStr.includes('ca9') ||
          errStr.includes('b815')
        ) {
          return;
        }
        console.error('Dashboard: Error fetching vouchers:', error);
        setError(error.message);
      }
    );

    const unsubscribeL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (ledgerData) => {
        setLedgers(ledgerData);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) {
          return;
        }
        console.error('Dashboard: Error fetching ledgers:', error);
      }
    );

    const unsubscribeP = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (productData) => {
        setProducts(productData);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) {
          return;
        }
        console.error('Dashboard: Error fetching products:', error);
      }
    );

    const unsubscribeG = dataService.onSnapshotCollection<any>(
      'godowns',
      conditions,
      (godownData) => {
        setGodowns(godownData);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) {
          console.warn('Dashboard: Godowns query deferred until session verification.');
          return;
        }
        console.error('Dashboard: Error fetching godowns:', error);
      }
    );

    return () => {
      unsubscribeV();
      unsubscribeL();
      unsubscribeP();
      unsubscribeG();
    };
  }, [activeCompany?.id]);

  useEffect(() => {
    if (!vouchers.length) return;

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const data = months.map(month => ({ name: month, income: 0, expenses: 0 }));
    
    const productSales: Record<string, number> = {};
    const customerSales: Record<string, number> = {};

    vouchers.forEach(v => {
      if (isNonPostingVoucher(v)) return;
      const date = new Date(v.date);
      const monthIdx = date.getMonth();
      if (v.type === 'Sales' || v.type === 'Receipt') data[monthIdx].income += (v.amount || v.totalAmount);
      if (v.type === 'Purchase' || v.type === 'Payment') data[monthIdx].expenses += (v.amount || v.totalAmount);

      if (v.type === 'Sales') {
        // Product Sales
        if (v.items) {
          v.items.forEach(item => {
            if (item.productId) {
              const product = products.find(p => p.id === item.productId);
              const name = product?.name || 'Unknown';
              productSales[name] = (productSales[name] || 0) + (item.amount || (item.quantity * item.rate));
            }
          });
        }

        // Customer Sales
        if (v.ledgerId) {
          const ledger = ledgers.find(l => l.id === v.ledgerId);
          if (ledger && ledger.group === 'Sundry Debtors') {
            customerSales[ledger.name] = (customerSales[ledger.name] || 0) + v.totalAmount;
          }
        }
      }
    });

    setMonthlyData(data);

    const sortedProductSales = Object.entries(productSales)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
    setProductSalesData(sortedProductSales);

    const sortedCustomerSales = Object.entries(customerSales)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
    setTopCustomersData(sortedCustomerSales);

    // Expense Breakdown
    const expenseBreakdown: Record<string, number> = {};
    vouchers.forEach(v => {
      if (isNonPostingVoucher(v)) return;
      if (v.type === 'Payment' || v.type === 'Purchase') {
        const ledger = ledgers.find(l => l.id === v.ledgerId);
        if (ledger) {
          const group = ledger.group;
          expenseBreakdown[group] = (expenseBreakdown[group] || 0) + v.totalAmount;
        }
      }
    });
    setExpenseBreakdownData(Object.entries(expenseBreakdown).map(([name, value]) => ({ name, value })));

    // Cash Flow Trend
    const cashFlowTrend = months.map((month, idx) => {
      const monthVouchers = vouchers.filter(v => !isNonPostingVoucher(v) && new Date(v.date).getMonth() === idx);
      const inflows = monthVouchers.filter(v => v.type === 'Receipt' || v.type === 'Sales').reduce((sum, v) => sum + v.totalAmount, 0);
      const outflows = monthVouchers.filter(v => v.type === 'Payment' || v.type === 'Purchase').reduce((sum, v) => sum + v.totalAmount, 0);
      return { name: month, balance: inflows - outflows };
    });
    setCashFlowTrendData(cashFlowTrend);
  }, [vouchers, products, ledgers]);

  const StatCard = ({ title, value, icon: Icon, trend, trendValue, onClick }: any) => (
    <div 
      onClick={onClick}
      className={`bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col font-sans text-xs overflow-hidden transition-all duration-200 ${
        onClick ? 'cursor-pointer hover:border-[#0f2942] hover:shadow-md' : ''
      }`}
    >
      <div className="bg-[#0f2942] text-amber-300 px-3.5 py-2 font-bold text-xs flex justify-between items-center">
        <span>{title}</span>
        <Icon size={14} className="text-sky-200" />
      </div>
      <div className="p-4 flex flex-col justify-between flex-1">
        <div className="text-xl font-bold text-slate-900 tracking-tight font-mono tabular-nums">{value}</div>
        {trend && (
          <div className={`mt-2 flex items-center gap-1 font-bold ${trend === 'up' ? 'text-emerald-600' : 'text-rose-600'}`}>
            <span className="text-[10px]">{trendValue}</span>
            {trend === 'up' ? <SmallTrendingUp size={10} /> : <SmallTrendingDown size={10} />}
          </div>
        )}
      </div>
    </div>
  );

  const InsightsSection = ({ debtors }: { debtors: any[] }) => {
    if (debtors.length === 0) return null;

    return (
      <div className="grid grid-cols-1 gap-4">
        {debtors.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs shadow-xs">
            <div className="bg-[#0f2942] text-amber-300 font-bold text-xs px-4 py-2.5 flex items-center gap-2">
              <TrendingUp size={14} />
              <span>Top Pending Receivables</span>
            </div>
            <div className="p-3 space-y-2">
              {debtors.map(d => (
                <div key={d.id} className="flex items-center justify-between bg-slate-50 p-2.5 border border-slate-200 rounded-lg">
                  <span className="font-bold text-slate-800">{d.name}</span>
                  <span className="text-[#0f2942] font-extrabold font-mono tabular-nums">{formatBalance(d.balance)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const SmallTrendingUp = ({ size }: { size: number }) => <TrendingUp size={size} />;
  const SmallTrendingDown = ({ size }: { size: number }) => <TrendingDown size={size} />;

  if (!activeCompany) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-200px)] space-y-4 font-sans no-print">
        <div className="w-20 h-20 bg-white rounded-full flex items-center justify-center border border-slate-300 shadow-xs">
          <Building2 size={38} className="text-[#0f2942]/50" />
        </div>
        <div className="text-center">
          <h2 className="text-lg font-bold text-[#0f2942] tracking-tight">No Active Company</h2>
          <p className="text-xs text-slate-500 mt-1">Please select or create a company to view the dashboard.</p>
        </div>
        <button
          onClick={() => navigate('/company')}
          className="bg-[#0f2942] hover:bg-[#163d66] text-amber-300 px-6 py-2.5 rounded-xl font-extrabold text-xs transition-all shadow-sm flex items-center gap-2 cursor-pointer"
        >
          <Building2 size={14} />
          Go to Company Hub
        </button>
      </div>
    );
  }

  return (
    <div className="w-full space-y-5 font-sans">
      {/* ==================== 1. EXECUTIVE HERO BANNER & QUICK ACTIONS ==================== */}
      <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f5c63] text-white rounded-2xl border border-[#1f4d7a] p-5 sm:p-6 shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center space-x-4 w-full md:w-auto">
          {activeCompany?.logoUrl ? (
            <div className="w-14 h-14 rounded-xl bg-white border border-white/25 p-1 shadow-md flex items-center justify-center shrink-0 overflow-hidden">
              <img
                src={activeCompany.logoUrl}
                alt={activeCompany.name}
                className="w-full h-full object-contain rounded-lg"
                referrerPolicy="no-referrer"
              />
            </div>
          ) : (
            <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-slate-950 flex items-center justify-center shadow-md shrink-0 font-black text-xl">
              <LayoutGrid size={26} />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs text-amber-300 font-semibold tracking-wide">
              Financial Overview · {activeCompany.country || 'India'} · Real-time Ledger &amp; Inventory
            </p>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight truncate mt-0.5">
              {activeCompany.name}
            </h2>
            <p className="text-xs text-sky-100/85 font-medium mt-0.5 tabular-nums">
              {activeCompany.financialYear ? `Financial Year ${activeCompany.financialYear}` : 'Financial Year 2026-27'}
              {activeCompany.currencyCode ? ` · Currency: ${activeCompany.currencySymbol || ''} ${activeCompany.currencyCode}` : ''}
            </p>
          </div>
        </div>

        {/* Right Financial Year & Quick Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-start md:justify-end">
          <div className="bg-white/10 border border-white/20 rounded-xl py-2 px-3.5 flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-amber-400/20 text-amber-300 flex items-center justify-center shrink-0">
              <Calendar size={16} />
            </div>
            <div>
              <p className="text-[10px] font-semibold tracking-wide text-sky-200">
                Active Period
              </p>
              <p className="text-xs font-bold text-white font-mono tabular-nums">
                {activeCompany.financialYear ? `FY ${activeCompany.financialYear}` : 'FY 2026-27'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDashboardExportExcel}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet size={15} />
            <span>Export Excel</span>
          </button>

          <button
            onClick={() => navigate('/vouchers', { state: { viewMode: 'entry' } })}
            className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus size={15} />
            <span>New Voucher</span>
          </button>

          <button
            onClick={() => navigate('/reports')}
            className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 border border-white/25 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <BarChart3 size={15} />
            <span>All Reports</span>
          </button>

          <button
            type="button"
            onClick={handleDashboardAiInsights}
            disabled={isAiLoading}
            className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-70 disabled:cursor-wait cursor-pointer whitespace-nowrap shrink-0"
          >
            {isAiLoading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            <span>AI Insights</span>
          </button>

          <button
            type="button"
            data-tour="ai-assistant"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-assistant'))}
            className="px-4 py-2.5 rounded-xl bg-[#0b1f33] hover:bg-[#163d66] text-amber-300 border border-amber-400/40 text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
            title="Open AI Assistant (Alt+A)"
          >
            <Bot size={15} />
            <span>AI Assistant</span>
          </button>
        </div>
      </div>

      {/* ==================== 1B. 1-CLICK QUICK TASKS BAR ==================== */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="bg-[#0f2942] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-amber-300">Quick Tasks — 1-Click Start</h3>
            <p className="text-[11px] text-sky-200 hidden sm:block">Jump straight into daily billing, payments, or adding accounts</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Purchase', viewMode: 'entry', openBillScanner: true } })}
            className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0f2942] text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Sparkles size={13} />
            <span>Scan Bill / Receipt</span>
          </button>
        </div>
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry' } })}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50/70 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-[#0f2942] text-amber-300 flex items-center justify-center shrink-0">
              <Receipt size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Sale Bill</div>
              <div className="text-[11px] text-slate-500 truncate">Customer invoice</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Purchase', viewMode: 'entry' } })}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50/70 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
              <ShoppingCart size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Purchase Bill</div>
              <div className="text-[11px] text-slate-500 truncate">Supplier entry</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Receipt', viewMode: 'entry' } })}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50/70 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <ArrowDownRight size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Receive Money</div>
              <div className="text-[11px] text-slate-500 truncate">Payment in</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Payment', viewMode: 'entry' } })}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50/70 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
              <ArrowUpRight size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Pay Money</div>
              <div className="text-[11px] text-slate-500 truncate">Expense / Vendor</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/ledgers?action=create')}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50/70 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
              <UserPlus size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Add Party</div>
              <div className="text-[11px] text-slate-500 truncate">Customer / Vendor</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/inventory?action=create')}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50/70 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left transition-colors cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-lg bg-[#0f4c5c] text-amber-300 flex items-center justify-center shrink-0">
              <PackagePlus size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Add Product</div>
              <div className="text-[11px] text-slate-500 truncate">Stock item &amp; rate</div>
            </div>
          </button>
        </div>
      </div>

      {/* ==================== 1C. EASY SETUP GUIDE (SHOWN UNTIL FIRST VOUCHER) ==================== */}
      {vouchers.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          <div className="bg-[#0f2942] px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-amber-300">Getting Started — 3 Simple Steps</h3>
              <p className="text-[11px] text-sky-200">Complete these quick steps to start billing and tracking stock</p>
            </div>
            <span className="text-xs font-bold text-amber-300 tabular-nums">
              {[
                Boolean(activeCompany?.name),
                sundryDebtors.length + sundryCreditors.length > 0 || products.length > 0,
                vouchers.length > 0
              ].filter(Boolean).length}{' '}
              of 3 completed
            </span>
          </div>

          <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-bold text-slate-900">1. Company &amp; GST Ready</div>
                  <p className="text-[11px] text-slate-500 mt-0.5">{activeCompany?.name} ({activeCompany?.financialYear || 'Active FY'})</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/company')}
                className="text-xs font-bold text-[#0f2942] hover:underline text-left cursor-pointer"
              >
                Edit Company Details &rarr;
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  size={18}
                  className={sundryDebtors.length + sundryCreditors.length > 0 || products.length > 0 ? 'text-emerald-600 shrink-0 mt-0.5' : 'text-slate-300 shrink-0 mt-0.5'}
                />
                <div>
                  <div className="text-xs font-bold text-slate-900">2. Add Parties &amp; Stock Items</div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {sundryDebtors.length + sundryCreditors.length} Parties · {products.length} Products added
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/ledgers?action=create')}
                  className="text-xs font-bold text-[#0f2942] hover:underline cursor-pointer"
                >
                  + Add Party
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/inventory?action=create')}
                  className="text-xs font-bold text-[#0f2942] hover:underline cursor-pointer"
                >
                  + Add Item
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 size={18} className="text-slate-300 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-bold text-slate-900">3. Create First Voucher / Bill</div>
                  <p className="text-[11px] text-slate-500 mt-0.5">Sales, Purchase, Receipt or Payment</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry' } })}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0f2942] hover:underline text-left cursor-pointer"
              >
                <span>+ Create First Sale Bill</span>
                <ArrowRight size={13} />
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-start gap-3 no-print">
          <Zap className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-bold mb-1">Database Error</p>
            {error.includes('https://console.firebase.google.com') ? (
              <p className="text-sm">
                This page requires a composite index to display data. 
                <a 
                  href={error.match(/https:\/\/console\.firebase\.google\.com[^\s]*/)?.[0]} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="block mt-2 font-bold underline hover:text-rose-800"
                >
                  Click here to create the required index in Firebase Console
                </a>
              </p>
            ) : (
              <p className="text-sm">{error}</p>
            )}
          </div>
        </div>
      )}

      {/* ==================== 2. PRIMARY EXECUTIVE KPI METRIC CARDS ==================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div 
          onClick={() => { setActiveDetailModal('income'); setModalSearchTerm(''); }}
          className="bg-white border border-slate-200 hover:border-[#0f2942] rounded-xl overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="bg-[#0f2942] px-4 py-2 flex items-center justify-between">
            <span className="text-xs font-bold text-amber-300 tracking-wide">Total Income</span>
            <TrendingUp size={15} className="text-emerald-400" />
          </div>
          <div className="p-4">
            <div className="text-2xl font-extrabold text-slate-900 tracking-tight tabular-nums font-mono">
              {formatCurrency(stats.income)}
            </div>
            <div className="mt-1.5 flex items-center gap-1 text-xs text-emerald-700 font-semibold">
              <ArrowUpRight size={14} />
              <span>Active Turnover · Audit Trail</span>
            </div>
          </div>
        </div>

        <div 
          onClick={() => { setActiveDetailModal('expenses'); setModalSearchTerm(''); }}
          className="bg-white border border-slate-200 hover:border-[#0f2942] rounded-xl overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="bg-[#0f2942] px-4 py-2 flex items-center justify-between">
            <span className="text-xs font-bold text-amber-300 tracking-wide">Total Expenses</span>
            <TrendingDown size={15} className="text-rose-400" />
          </div>
          <div className="p-4">
            <div className="text-2xl font-extrabold text-slate-900 tracking-tight tabular-nums font-mono">
              {formatCurrency(stats.expenses)}
            </div>
            <div className="mt-1.5 flex items-center gap-1 text-xs text-rose-700 font-semibold">
              <ArrowDownRight size={14} />
              <span>Direct &amp; Indirect · Audit Trail</span>
            </div>
          </div>
        </div>

        <div 
          onClick={() => { setActiveDetailModal('profit_loss'); setModalSearchTerm(''); }}
          className="bg-white border border-slate-200 hover:border-[#0f2942] rounded-xl overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="bg-[#0f2942] px-4 py-2 flex items-center justify-between">
            <span className="text-xs font-bold text-amber-300 tracking-wide">Net Profit / Loss</span>
            <Wallet size={15} className={stats.profit >= 0 ? 'text-emerald-400' : 'text-amber-300'} />
          </div>
          <div className="p-4">
            <div className={`text-2xl font-extrabold tracking-tight tabular-nums font-mono flex items-baseline gap-2 flex-wrap ${
              stats.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}>
              <span>{formatCurrency(Math.abs(stats.profit))}</span>
              <span className="text-xs font-bold uppercase tracking-wide">
                {stats.profit >= 0 ? 'Net Profit' : 'Net Loss'}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-1 text-xs text-slate-600 font-semibold">
              <span>{stats.profit >= 0 ? 'Net Profit Margin' : 'Net Loss (Operating Deficit)'} · Audit Trail</span>
            </div>
          </div>
        </div>

        <div 
          onClick={() => { setActiveDetailModal('cash_bank'); setModalSearchTerm(''); }}
          className="bg-white border border-slate-200 hover:border-[#0f2942] rounded-xl overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="bg-[#0f2942] px-4 py-2 flex items-center justify-between">
            <span className="text-xs font-bold text-amber-300 tracking-wide">Cash &amp; Bank Balance</span>
            <Building2 size={15} className="text-sky-300" />
          </div>
          <div className="p-4">
            <div className="text-2xl font-extrabold text-slate-900 tracking-tight tabular-nums font-mono">
              {formatBalance(stats.cashBankBalance)}
            </div>
            <div className="mt-1.5 flex items-center gap-1 text-xs text-[#0f2942] font-semibold">
              <span>Liquid Assets · Audit Trail</span>
            </div>
          </div>
        </div>
      </div>

      {/* ==================== 3. FINANCIAL HEALTH METRIC TILE BAR ==================== */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="bg-[#0f2942] border-b border-[#1c3d61] px-5 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <Calculator size={15} className="text-amber-300" />
            <span className="text-xs font-bold text-amber-300 tracking-wide">Financial Health &amp; Position Breakdown</span>
          </div>
          <span className="text-[11px] text-sky-200 font-medium hidden sm:inline">Click any tile to view detailed ledgers</span>
        </div>
        <div className="p-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 bg-slate-50/50">
          <div 
            onClick={() => { setActiveDetailModal('receivables'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">Receivables</div>
            <div className="text-sm font-extrabold text-slate-900 tabular-nums font-mono">{formatBalance(stats.receivables)}</div>
          </div>
          <div 
            onClick={() => { setActiveDetailModal('payables'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">Payables</div>
            <div className="text-sm font-extrabold text-rose-700 tabular-nums font-mono">{formatBalance(stats.payables)}</div>
          </div>
          <div 
            onClick={() => { setActiveDetailModal('stock_value'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">Closing Stock</div>
            <div className="text-sm font-extrabold text-slate-900 tabular-nums font-mono">{formatCurrency(stats.stockValue)}</div>
          </div>
          <div 
            onClick={() => { setActiveDetailModal('gross_profit'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">{stats.grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss'}</div>
            <div className={`text-sm font-extrabold tabular-nums font-mono ${stats.grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{formatCurrency(Math.abs(stats.grossProfit))}</div>
          </div>
          <div 
            onClick={() => { setActiveDetailModal('profit_loss'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">{stats.profit >= 0 ? 'Net Profit' : 'Net Loss'}</div>
            <div className={`text-sm font-extrabold tabular-nums font-mono ${stats.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{formatCurrency(Math.abs(stats.profit))}</div>
          </div>
          <div 
            onClick={() => { setActiveDetailModal('cash_in_hand'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">Cash in Hand</div>
            <div className="text-sm font-extrabold text-slate-900 tabular-nums font-mono">{formatBalance(stats.cashInHand)}</div>
          </div>
          <div 
            onClick={() => { setActiveDetailModal('bank_balance'); setModalSearchTerm(''); }}
            className="bg-white p-3 rounded-lg border border-slate-200 hover:border-[#0f2942] hover:bg-blue-50/50 cursor-pointer transition-all"
          >
            <div className="text-[11px] text-slate-600 font-semibold mb-1">Bank Accounts</div>
            <div className="text-sm font-extrabold text-slate-900 tabular-nums font-mono">{formatBalance(stats.bankBalance)}</div>
          </div>
        </div>
      </div>

      {/* ==================== 4. INTERACTIVE FINANCIAL CHARTS SECTION ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Monthly Income vs Expenses Chart */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-3 bg-[#0f2942] text-white">
            <div>
              <h3 className="text-xs font-bold text-amber-300">Monthly Revenue vs Expenses</h3>
              <p className="text-[11px] text-sky-200 mt-0.5">Annual comparison across accounting vouchers</p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400"></span> Income
              </span>
              <span className="flex items-center gap-1.5 font-semibold text-rose-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-400"></span> Expenses
              </span>
            </div>
          </div>
          <div className="h-64 p-5 pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${currencySymbol}${v >= 1000 ? `${(v/1000).toFixed(0)}k` : v}`} />
                <Tooltip 
                  formatter={(value: any) => [formatCurrency(Number(value)), '']}
                  contentStyle={{ backgroundColor: '#ffffff', borderRadius: '10px', border: '1px solid #cbd5e1', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)', fontSize: '12px' }}
                />
                <Bar dataKey="income" fill="#059669" radius={[4, 4, 0, 0]} name="Income" />
                <Bar dataKey="expenses" fill="#e11d48" radius={[4, 4, 0, 0]} name="Expenses" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Cash Flow Trend Chart */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-3 bg-[#0f2942] text-white">
            <div>
              <h3 className="text-xs font-bold text-amber-300">Net Cash Flow Trend</h3>
              <p className="text-[11px] text-sky-200 mt-0.5">Monthly net liquidity (Inflows minus Outflows)</p>
            </div>
            <span className="text-xs font-semibold text-sky-200">
              Liquidity Curve
            </span>
          </div>
          <div className="h-64 p-5 pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={cashFlowTrendData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${currencySymbol}${Math.abs(v) >= 1000 ? `${(v/1000).toFixed(0)}k` : v}`} />
                <Tooltip 
                  formatter={(value: any) => [formatCurrency(Number(value)), 'Net Flow']}
                  contentStyle={{ backgroundColor: '#ffffff', borderRadius: '10px', border: '1px solid #cbd5e1', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)', fontSize: '12px' }}
                />
                <Line type="monotone" dataKey="balance" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3.5, fill: '#2563eb' }} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* ==================== 5. EXPENSE BREAKDOWN & TOP PRODUCTS SECTION ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Expense Category Breakdown */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-3 bg-[#0f2942] text-white">
            <div>
              <h3 className="text-xs font-bold text-amber-300">Expense Breakdown by Group</h3>
              <p className="text-[11px] text-sky-200 mt-0.5">Distribution of operational &amp; purchase costs</p>
            </div>
            <span className="text-xs font-semibold text-sky-200">
              Cost Split
            </span>
          </div>
          <div className="p-5 pt-2 h-60 flex flex-col sm:flex-row items-center justify-center">
            {expenseBreakdownData.length > 0 ? (
              <>
                <div className="w-full sm:w-1/2 h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={expenseBreakdownData}
                        innerRadius={50}
                        outerRadius={75}
                        paddingAngle={3}
                        dataKey="value"
                      >
                        {expenseBreakdownData.map((_, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: any) => formatCurrency(Number(v))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="w-full sm:w-1/2 space-y-1.5 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
                  {expenseBreakdownData.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0">
                      <div className="flex items-center gap-2 truncate">
                        <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: COLORS[idx % COLORS.length] }}></span>
                        <span className="text-slate-700 font-medium truncate">{item.name}</span>
                      </div>
                      <span className="font-bold text-slate-900 shrink-0 ml-2 tabular-nums font-mono">{formatCurrency(item.value)}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-center py-12 text-slate-400 text-xs">
                No expense vouchers recorded yet.
              </div>
            )}
          </div>
        </div>

        {/* Top Selling Products */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-3 bg-[#0f2942] text-white">
            <div>
              <h3 className="text-xs font-bold text-amber-300">Top Selling Products</h3>
              <p className="text-[11px] text-sky-200 mt-0.5">Highest grossing inventory items</p>
            </div>
            <button
              onClick={() => navigate('/inventory')}
              className="text-xs font-bold text-amber-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              View Inventory &rarr;
            </button>
          </div>
          <div className="p-5 pt-3.5 space-y-2.5">
            {productSalesData.length > 0 ? (
              productSalesData.map((prod, idx) => (
                <div key={idx} className="flex items-center justify-between p-2.5 bg-slate-50 hover:bg-blue-50/70 rounded-lg border border-slate-200 transition-colors">
                  <div className="flex items-center gap-3">
                    <span className="w-6 h-6 rounded-md bg-[#0f2942] text-amber-300 text-xs font-bold flex items-center justify-center tabular-nums font-mono">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-bold text-slate-800">{prod.name}</span>
                  </div>
                  <span className="text-xs font-extrabold text-[#0f2942] tabular-nums font-mono">
                    {formatCurrency(prod.value)}
                  </span>
                </div>
              ))
            ) : (
              <div className="text-center py-12 text-slate-400 text-xs">
                No product sales vouchers recorded yet.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================== 6. OPERATIONAL ALERTS & ACTION LISTS ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Top Pending Receivables (Sundry Debtors) */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-3 bg-[#0f2942] text-white">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
                <TrendingUp size={16} />
              </div>
              <div>
                <h3 className="text-xs font-bold text-amber-300">Top Pending Receivables</h3>
                <p className="text-[11px] text-sky-200">Debtors with highest outstanding balances</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsRemindersModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
              >
                <Bell size={12} />
                <span>Reminders</span>
                {(() => {
                  const rules = loadReminderRules(activeCompany?.id || 'default');
                  const odCount = computePartyAgeingAlerts({
                    ledgers,
                    vouchers,
                    mode: 'RECEIVABLES',
                    defaultCreditDays: rules.defaultCreditDays,
                  }).filter((a) => a.overdueAmount > 0).length;
                  return odCount > 0 ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[9px] font-black leading-none">
                      {odCount}
                    </span>
                  ) : null;
                })()}
              </button>
              <button
                onClick={() => { setActiveDetailModal('receivables'); setModalSearchTerm(''); }}
                className="text-xs font-bold text-amber-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                Audit All
              </button>
            </div>
          </div>
          <div className="p-5 pt-3.5 space-y-2">
            {topDebtors.length > 0 ? (
              topDebtors.map(debtor => (
                <div 
                  key={debtor.id} 
                  onClick={() => navigate('/ledgers')}
                  className="flex items-center justify-between p-2.5 bg-slate-50 hover:bg-blue-50/70 rounded-lg border border-slate-200 cursor-pointer transition-colors"
                >
                  <span className="text-xs font-bold text-slate-800">{debtor.name}</span>
                  <span className="text-xs font-extrabold text-[#0f2942] tabular-nums font-mono">{formatBalance(debtor.balance)}</span>
                </div>
              ))
            ) : (
              <div className="text-center py-8 text-slate-400 text-xs">
                No outstanding debtor receivables.
              </div>
            )}
          </div>
        </div>

        {/* Low Stock & Critical Inventory Alerts */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-3 bg-[#0f2942] text-white">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-rose-500 text-white flex items-center justify-center shrink-0">
                <Package size={16} />
              </div>
              <div>
                <h3 className="text-xs font-bold text-amber-300">Critical Low Stock Alerts</h3>
                <p className="text-[11px] text-sky-200">Inventory items below minimum reorder level</p>
              </div>
            </div>
            <button
              onClick={() => navigate('/inventory')}
              className="text-xs font-bold text-amber-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              Manage Stock
            </button>
          </div>
          <div className="p-5 pt-3.5 space-y-2">
            {lowStockProducts.length > 0 ? (
              lowStockProducts.slice(0, 5).map(prod => (
                <div 
                  key={prod.id} 
                  onClick={() => setSelectedSummaryProduct(prod)}
                  className="flex items-center justify-between p-2.5 bg-rose-50/40 hover:bg-rose-50 rounded-lg border border-rose-200/80 cursor-pointer transition-colors"
                >
                  <div>
                    <span className="text-xs font-bold text-slate-800">{prod.name}</span>
                    <span className="text-[11px] text-slate-500 ml-2 tabular-nums">Min: {prod.minStockLevel || 10}</span>
                  </div>
                  <span className="text-xs font-extrabold text-rose-700 tabular-nums font-mono">
                    {prod.stock} in stock
                  </span>
                </div>
              ))
            ) : (
              <div className="text-center py-8 text-emerald-800 text-xs font-semibold bg-emerald-50/60 rounded-lg border border-emerald-200">
                All inventory levels are healthy. No reorder alerts.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================== 7. RECENT TRANSACTIONS ACTIVITY LOG ==================== */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#0f2942] text-white">
          <div>
            <h3 className="text-sm font-bold text-amber-300">Recent Transactions</h3>
            <p className="text-xs text-sky-200 mt-0.5">Latest accounting vouchers across all registers</p>
          </div>
          <button
            onClick={() => navigate('/vouchers')}
            className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            View All Vouchers &rarr;
          </button>
        </div>

        <div className="overflow-x-auto">
          {vouchers.length > 0 ? (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-100 text-[#0f2942] border-b border-slate-200 text-[11px] font-bold">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Voucher #</th>
                  <th className="py-2.5 px-4">Party / Ledger</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80">
                {vouchers.slice(0, 8).map(voucher => {
                  const party = ledgers.find(l => l.id === voucher.ledgerId)?.name || 'Direct / Cash';
                  return (
                    <tr 
                      key={voucher.id} 
                      className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors"
                    >
                      <td className="py-3 px-4 font-medium text-slate-700 whitespace-nowrap tabular-nums">{voucher.date}</td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                          voucher.type === 'Sales' ? 'bg-blue-50 text-blue-800 border-blue-200' :
                          voucher.type === 'Purchase' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                          voucher.type === 'Receipt' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
                          voucher.type === 'Payment' ? 'bg-rose-50 text-rose-800 border-rose-200' :
                          voucher.type === 'Contra' ? 'bg-indigo-50 text-indigo-800 border-indigo-200' :
                          'bg-slate-100 text-slate-800 border-slate-200'
                        }`}>
                          {voucher.type}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-800 tabular-nums">#{voucher.voucherNumber}</td>
                      <td className="py-3 px-4 font-semibold text-slate-800">{party}</td>
                      <td className="py-3 px-4 text-right font-extrabold text-slate-900 font-mono tabular-nums">{formatCurrency(voucher.totalAmount || voucher.amount)}</td>
                      <td className="py-3 px-4 text-center">
                        <button
                          onClick={() => setSelectedSummaryVoucher(voucher)}
                          className="px-2.5 py-1 text-[11px] font-bold bg-blue-50 hover:bg-[#0f2942] hover:text-amber-300 text-[#0f2942] border border-blue-200 rounded-md transition-colors cursor-pointer"
                        >
                          View / Print
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="text-center py-12 px-4 flex flex-col items-center gap-3">
              <p className="text-slate-500 text-xs">
                No transactions recorded yet. Create your first bill or payment entry in seconds.
              </p>
              <button
                type="button"
                onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry' } })}
                className="px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} />
                <span>Create First Sale Bill</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ==================== ACTIVE DRILL DOWN AUDIT SHEET ==================== */}
      {activeDetailModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto no-print">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col my-8 overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] px-6 py-4 border-b border-white/15 flex items-center justify-between text-white flex-shrink-0">
              <div>
                <h3 className="font-bold text-base text-amber-300 flex items-center gap-2">
                  <Eye size={18} className="text-amber-300" />
                  {activeDetailModal === 'income' && "Total Income Audit Trail"}
                  {activeDetailModal === 'expenses' && "Total Expenses Audit Trail"}
                  {activeDetailModal === 'profit_loss' && "Profit & Loss Account - Year to Date"}
                  {activeDetailModal === 'cash_bank' && "Cash & Bank Balances"}
                  {activeDetailModal === 'receivables' && "Sundry Debtors Outstanding (Receivables)"}
                  {activeDetailModal === 'payables' && "Sundry Creditors Outstanding (Payables)"}
                  {activeDetailModal === 'stock_value' && "Detailed Closing Inventory Stocks"}
                  {activeDetailModal === 'gross_profit' && "Trading Account (Gross Profit Computation)"}
                  {activeDetailModal === 'cash_in_hand' && "Cash-in-Hand Petty Details"}
                  {activeDetailModal === 'bank_balance' && "Bank Account Ledger Balances"}
                </h3>
                <p className="text-[11px] text-sky-200 tracking-wide mt-0.5 font-medium">
                  {activeCompany?.name} &bull; {activeCompany?.financialYear}
                </p>
              </div>
              <button
                onClick={() => { setActiveDetailModal(null); setModalSearchTerm(''); }}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 transition-colors cursor-pointer text-white flex items-center gap-1 text-xs font-bold"
              >
                <span className="text-[10px] text-amber-300 font-mono">Esc</span>
                <X size={16} />
              </button>
            </div>

            {/* Filter Search Bar */}
            {['income', 'expenses', 'receivables', 'payables', 'stock_value', 'cash_bank', 'cash_in_hand', 'bank_balance'].includes(activeDetailModal) && (
              <div className="bg-slate-50 border-b border-slate-200 p-4 flex items-center gap-2 flex-shrink-0">
                <input
                  type="text"
                  placeholder="Search by name, voucher type/number, date, state or amount..."
                  value={modalSearchTerm}
                  onChange={(e) => setModalSearchTerm(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 focus:outline-none focus:border-[#0f2942] rounded-lg text-sm text-slate-800"
                  autoFocus
                />
                {modalSearchTerm && (
                  <button 
                    onClick={() => setModalSearchTerm('')} 
                    className="px-3 py-2 text-xs text-slate-600 hover:text-slate-800 border border-slate-300 bg-white rounded-lg hover:bg-slate-100 cursor-pointer font-bold"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            {/* Modal Body Container with customized content layout */}
            <div className="p-6 overflow-y-auto bg-slate-50 flex-1">
              {/* === 1 & 2: Income / Expenses (vouchers list) === */}
              {['income', 'expenses'].includes(activeDetailModal) && (() => {
                const targetTypes = activeDetailModal === 'income' ? ['Sales', 'Receipt'] : ['Purchase', 'Payment'];
                const filteredVouchers = vouchers
                  .filter(v => targetTypes.includes(v.type))
                  .filter(v => {
                    const party = ledgers.find(l => l.id === v.ledgerId)?.name || 'Cash/Bank';
                    const term = modalSearchTerm.toLowerCase();
                    return (
                      v.voucherNumber?.toString().includes(term) ||
                      v.date?.includes(term) ||
                      v.type?.toLowerCase().includes(term) ||
                      party.toLowerCase().includes(term) ||
                      v.totalAmount?.toString().includes(term)
                    );
                  });

                const totalSum = filteredVouchers.reduce((sum, v) => sum + v.totalAmount, 0);

                return (
                  <div className="space-y-4">
                    <div className="flex justify-between items-center bg-white p-3 border border-slate-200 rounded shadow-sm font-sans">
                      <span className="text-slate-500 text-xs uppercase font-bold">Total Highlighted Amount</span>
                      <span className={activeDetailModal === 'income' ? "text-xl font-bold text-emerald-700" : "text-xl font-bold text-rose-700" }>
                        {formatCurrency(totalSum)}
                      </span>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden text-xs">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#0f2942] text-amber-300 text-[11px]">
                            <th className="py-2.5 px-3 font-bold uppercase">Date</th>
                            <th className="py-2.5 px-3 font-bold uppercase">Voucher Typ/No</th>
                            <th className="py-2.5 px-3 font-bold uppercase">Party Ledger</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-right">Amount</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-center">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {filteredVouchers.map(v => {
                            const party = ledgers.find(l => l.id === v.ledgerId)?.name || 'Cash/Bank';
                            return (
                              <tr 
                                key={v.id} 
                                onClick={() => setSelectedSummaryVoucher(v)}
                                className="even:bg-slate-50/70 hover:bg-blue-50/60 cursor-pointer transition-colors"
                              >
                                <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">{v.date}</td>
                                <td className="py-2.5 px-3">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase mr-1.5 ${
                                    v.type === 'Sales' ? 'bg-amber-100 text-amber-800' :
                                    v.type === 'Purchase' ? 'bg-blue-100 text-blue-800' :
                                    v.type === 'Payment' ? 'bg-rose-100 text-rose-800' :
                                    'bg-emerald-100 text-emerald-800'
                                  }`}>
                                    {v.type}
                                  </span>
                                  <span className="font-bold text-slate-800">#{v.voucherNumber}</span>
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-slate-700">{party}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-slate-800 font-mono tabular-nums">{formatCurrency(v.totalAmount)}</td>
                                <td className="py-2.5 px-3 text-center">
                                  <button onClick={(e) => { e.stopPropagation(); setSelectedSummaryVoucher(v); }} className="text-[#0f2942] hover:underline font-bold text-[11px] cursor-pointer">
                                    Print Bill
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                          {filteredVouchers.length === 0 && (
                            <tr>
                              <td colSpan={5} className="py-10 text-center text-slate-400 italic">No vouchers match the search filters.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* === 3: Profit & Loss Sheet === */}
              {activeDetailModal === 'profit_loss' && (() => {
                const {
                  grossProfit,
                  indirectExpenses,
                  indirectIncomes,
                  indirectExpTotal,
                  indirectIncTotal,
                  netProfit
                } = {
                  grossProfit: financialSummary.grossProfit,
                  indirectExpenses: financialSummary.indirectExpLedgers,
                  indirectIncomes: financialSummary.indirectIncLedgers,
                  indirectExpTotal: financialSummary.indirectExpTotal,
                  indirectIncTotal: financialSummary.indirectIncTotal,
                  netProfit: financialSummary.netProfit
                };

                return (
                  <div className="space-y-6">
                    <div className="flex justify-between items-center bg-white p-4 border border-slate-200 rounded-xl shadow-xs">
                      <div>
                        <div className="text-xs text-slate-500 font-bold uppercase">{netProfit >= 0 ? 'Net Profit' : 'Net Loss'}</div>
                        <div className={`text-2xl font-extrabold mt-1 font-mono tabular-nums ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {formatCurrency(Math.abs(netProfit))}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-500 font-bold uppercase">{grossProfit >= 0 ? 'Trading Gross Profit' : 'Trading Gross Loss'}</div>
                        <div className={`text-lg font-bold mt-1 font-mono tabular-nums ${grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {formatCurrency(Math.abs(grossProfit))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Expenses Left */}
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden font-sans text-xs shadow-xs">
                        <div className="bg-[#0f2942] px-3.5 py-2 font-bold uppercase text-amber-300 flex justify-between">
                          <span>Operating &amp; Indirect Expenses</span>
                          <span>Dr Balance</span>
                        </div>
                        <div className="p-3 space-y-2">
                          {grossProfit < 0 && (
                            <div className="flex justify-between border-b border-slate-100 py-1 bg-rose-50/60 px-1.5 rounded">
                              <span className="text-rose-900 font-bold">Gross Loss b/f (from trading)</span>
                              <span className="font-bold text-rose-800 font-mono tabular-nums">{formatCurrency(Math.abs(grossProfit))}</span>
                            </div>
                          )}
                          {indirectExpenses.map(l => {
                            const bal = Number(ledgerBalances[l.id!]) || 0;
                            if (bal === 0) return null;
                            return (
                              <div key={l.id} className="flex justify-between border-b border-slate-100 py-1">
                                <span className="text-slate-700 font-medium">{l.name}</span>
                                <span className="font-bold text-slate-900 font-mono tabular-nums">{formatCurrency(bal)}</span>
                              </div>
                            );
                          })}
                          {indirectExpenses.every(l => (Number(ledgerBalances[l.id!]) || 0) === 0) && grossProfit >= 0 && (
                            <div className="text-slate-400 italic py-2">No indirect expense ledger records found.</div>
                          )}
                        </div>
                        <div className="bg-rose-50/70 p-2.5 border-t border-slate-200 flex justify-between font-extrabold text-rose-800">
                          <span>Total Debit (Expenses)</span>
                          <span className="font-mono tabular-nums">{formatCurrency(indirectExpTotal + (grossProfit < 0 ? Math.abs(grossProfit) : 0))}</span>
                        </div>
                      </div>

                      {/* Incomes Right */}
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden font-sans text-xs shadow-xs">
                        <div className="bg-[#0f2942] px-3.5 py-2 font-bold uppercase text-amber-300 flex justify-between">
                          <span>Operating &amp; Indirect Incomes</span>
                          <span>Cr Balance</span>
                        </div>
                        <div className="p-3 space-y-2">
                          {grossProfit >= 0 && (
                            <div className="flex justify-between border-b border-slate-100 py-1 bg-emerald-50/50 px-1.5 rounded">
                              <span className="text-emerald-900 font-bold">Gross Profit b/f (from trading)</span>
                              <span className="font-bold text-emerald-800 font-mono tabular-nums">{formatCurrency(grossProfit)}</span>
                            </div>
                          )}
                          {indirectIncomes.map(l => {
                            const bal = -(Number(ledgerBalances[l.id!]) || 0);
                            if (bal === 0) return null;
                            return (
                              <div key={l.id} className="flex justify-between border-b border-slate-100 py-1">
                                <span className="text-slate-700 font-medium">{l.name}</span>
                                <span className="font-bold text-slate-900 font-mono tabular-nums">{formatCurrency(bal)}</span>
                              </div>
                            );
                          })}
                          {indirectIncomes.every(l => (Number(ledgerBalances[l.id!]) || 0) === 0) && grossProfit < 0 && (
                            <div className="text-slate-400 italic py-2">No indirect income ledger records found.</div>
                          )}
                        </div>
                        <div className="bg-emerald-50/70 p-2.5 border-t border-slate-200 flex justify-between font-extrabold text-emerald-800">
                          <span>Total Credit (Incomes)</span>
                          <span className="font-mono tabular-nums">{formatCurrency(indirectIncTotal + (grossProfit > 0 ? grossProfit : 0))}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* === 4 & 9 & 10: Cash / Bank Balances === */}
              {['cash_bank', 'cash_in_hand', 'bank_balance'].includes(activeDetailModal) && (() => {
                const groups = activeDetailModal === 'cash_in_hand' ? ['Cash-in-Hand'] :
                               activeDetailModal === 'bank_balance' ? ['Bank Accounts'] :
                               ['Cash-in-Hand', 'Bank Accounts'];

                const accountsList = ledgers
                  .filter(l => groups.includes(l.group))
                  .map(l => ({ ...l, balance: Number(ledgerBalances[l.id!]) || 0 }))
                  .filter(l => {
                    const term = modalSearchTerm.toLowerCase();
                    return l.name?.toLowerCase().includes(term) || l.group?.toLowerCase().includes(term);
                  });

                const totalAgg = accountsList.reduce((sum, item) => sum + item.balance, 0);

                return (
                  <div className="space-y-4">
                    <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-xs flex justify-between items-center">
                      <span className="text-xs uppercase font-bold text-slate-500">Total Ledger Cash/Bank Worth</span>
                      <span className="text-xl font-extrabold text-[#0f2942] font-mono tabular-nums">{formatBalance(totalAgg)}</span>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden text-xs">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#0f2942] text-amber-300 text-[11px]">
                            <th className="py-2.5 px-3 font-bold uppercase">Ledger Name</th>
                            <th className="py-2.5 px-3 font-bold uppercase">Group Category</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-right">Current Ledger Balance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {accountsList.map(l => (
                            <tr key={l.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                              <td className="py-2.5 px-3 font-bold text-[#0f2942]">{l.name}</td>
                              <td className="py-2.5 px-3 text-slate-600 font-semibold">{l.group}</td>
                              <td className={`py-2.5 px-3 text-right font-extrabold font-mono tabular-nums ${l.balance >= 0 ? "text-slate-800" : "text-rose-600"}`}>
                                {formatBalance(l.balance)}
                              </td>
                            </tr>
                          ))}
                          {accountsList.length === 0 && (
                            <tr>
                              <td colSpan={3} className="py-8 text-center text-slate-400 italic">No cash/bank accounts matched this criteria.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* === 5 & 6: Receivables / Payables (Sundry Debtors / Creditors) === */}
              {['receivables', 'payables'].includes(activeDetailModal) && (() => {
                const rawList = activeDetailModal === 'receivables' ? sundryDebtors : sundryCreditors;
                const filteredList = rawList.filter(item => {
                  const term = modalSearchTerm.toLowerCase();
                  return item.name?.toLowerCase().includes(term) || (item as any).state?.toLowerCase().includes(term);
                });

                const totalOutstanding = filteredList.reduce((sum, item) => sum + Math.abs(item.balance), 0);

                return (
                  <div className="space-y-4">
                    <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-xs flex justify-between items-center font-sans text-xs">
                      <span className="uppercase font-bold text-slate-500">Cumulative Outstanding Balance</span>
                      <span className="text-xl font-bold text-[#0f2942] font-mono tabular-nums">{formatBalance(totalOutstanding)}</span>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden text-xs">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#0f2942] text-amber-300 text-[11px]">
                            <th className="py-2.5 px-3 font-bold uppercase">Party Account Name</th>
                            <th className="py-2.5 px-3 font-bold uppercase">State Location</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-right">Outstanding Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {filteredList.map(item => (
                            <tr key={item.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                              <td className="py-2.5 px-3 font-bold text-slate-800">{item.name}</td>
                              <td className="py-2.5 px-3 text-slate-500 font-semibold">{(item as any).state || 'Local Zone'}</td>
                              <td className="py-2.5 px-3 text-right font-extrabold text-[#0f2942] font-mono tabular-nums">
                                {formatBalance(Math.abs(item.balance))}
                              </td>
                            </tr>
                          ))}
                          {filteredList.length === 0 && (
                            <tr>
                              <td colSpan={3} className="py-10 text-center text-slate-400 italic">No outstanding ledger balances matching criteria.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* === 7: stock_value (Inventory Closing) === */}
              {activeDetailModal === 'stock_value' && (() => {
                const stockList = products
                  .map(p => {
                    const stock = productStocks[p.id!] || 0;
                    return { ...p, stock, valValue: stock * p.purchasePrice };
                  })
                  .filter(p => {
                    const term = modalSearchTerm.toLowerCase();
                    return p.name?.toLowerCase().includes(term) || p.unit?.toLowerCase().includes(term) || (p.stockGroup || 'Primary').toLowerCase().includes(term);
                  })
                  .sort((a, b) => b.valValue - a.valValue);

                const totalValuation = stockList.reduce((sum, item) => sum + item.valValue, 0);

                return (
                  <div className="space-y-4">
                    <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-xs flex justify-between items-center">
                      <span className="text-xs uppercase font-bold text-slate-500">Valuation at Cost (YTD)</span>
                      <span className="text-xl font-extrabold text-emerald-700 font-mono tabular-nums">{formatCurrency(totalValuation)}</span>
                    </div>

                    <div className="bg-white shadow-xs rounded-xl border border-slate-200 overflow-hidden text-xs">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#0f2942] text-amber-300 text-[11px]">
                            <th className="py-2.5 px-3 font-bold uppercase">Product Details</th>
                            <th className="py-2.5 px-3 font-bold uppercase">Stock Group</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-right">Inward Rate</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-right">In-Stock Qty</th>
                            <th className="py-2.5 px-3 font-bold uppercase text-right">Cumulative Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {stockList.map(p => (
                            <tr 
                              key={p.id} 
                              onClick={() => setSelectedSummaryProduct(p)}
                              className="even:bg-slate-50/70 hover:bg-blue-50/60 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-3 font-bold text-[#0f2942]">{p.name}</td>
                              <td className="py-2.5 px-3">
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-blue-50 text-[#0f2942] border border-blue-200/80 text-[10px] font-bold">
                                  {p.stockGroup || 'Primary'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right text-slate-600 font-semibold font-mono tabular-nums">{formatCurrency(p.purchasePrice)}</td>
                              <td className="py-2.5 px-3 text-right font-bold text-[#0f2942] font-mono tabular-nums">{p.stock} <span className="text-[10px] text-slate-400 font-normal">{p.unit}</span></td>
                              <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700 font-mono tabular-nums">{formatCurrency(p.valValue)}</td>
                            </tr>
                          ))}
                          {stockList.length === 0 && (
                            <tr>
                              <td colSpan={5} className="py-10 text-center text-slate-400 italic">No inventory products matching filters found.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* === 8: gross_profit (Trading Calculation Account) === */}
              {activeDetailModal === 'gross_profit' && (() => {
                const {
                  openingStockValue,
                  purchaseTotal: purchasesTotalValue,
                  directExpLedgers,
                  directExpTotal: totalDirExpExPurch,
                  salesTotal,
                  directIncLedgers,
                  directIncTotal: totalDirIncExSales,
                  closingStockValue,
                  grossProfit
                } = financialSummary;

                const totalLeftDebitTrading = openingStockValue + purchasesTotalValue + totalDirExpExPurch;
                const totalRightCreditTrading = salesTotal + totalDirIncExSales + closingStockValue;

                return (
                  <div className="space-y-6">
                    <div className="bg-white p-4 border border-slate-200 rounded-xl shadow-xs flex justify-between items-center text-xs">
                      <div>
                        <div className="text-slate-500 font-bold uppercase">{grossProfit >= 0 ? 'Calculated Gross Profit' : 'Calculated Gross Loss'}</div>
                        <div className={`text-2xl font-extrabold mt-1 font-mono tabular-nums ${grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{formatCurrency(Math.abs(grossProfit))}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-slate-500 font-bold uppercase">Margin Profitability %</div>
                        <div className="text-lg font-bold text-[#0f2942] mt-1 font-mono tabular-nums">
                          {salesTotal > 0 ? `${((grossProfit / salesTotal) * 100).toFixed(2)}%` : "0.00%"}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-sans">
                      {/* Debit Column (Trading Expenses) */}
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                        <div className="bg-[#0f2942] px-3.5 py-2 font-bold uppercase text-amber-300 flex justify-between">
                          <span>Debit - Cost Elements</span>
                          <span>Value</span>
                        </div>
                        <div className="p-3 space-y-2.5">
                          <div className="flex justify-between border-b border-slate-100 pb-1">
                            <span className="text-slate-600">Opening Inventory Value</span>
                            <span className="font-semibold text-slate-800 font-mono tabular-nums">{formatCurrency(openingStockValue)}</span>
                          </div>
                          <div className="flex justify-between border-b border-slate-100 pb-1">
                            <span className="text-slate-600">Purchase Accounts</span>
                            <span className="font-semibold text-slate-800 font-mono tabular-nums">{formatCurrency(purchasesTotalValue)}</span>
                          </div>
                          {directExpLedgers.map(l => (
                            <div key={l.id} className="flex justify-between border-b border-slate-100 pb-1">
                              <span className="text-slate-600 pl-2">{l.name} (Direct Exp)</span>
                              <span className="font-semibold text-slate-800 font-mono tabular-nums">{formatCurrency(Number(ledgerBalances[l.id!]) || 0)}</span>
                            </div>
                          ))}
                          {directExpLedgers.length === 0 && <div className="text-slate-400 italic pl-2">No other direct expenses.</div>}
                        </div>
                        <div className="bg-slate-100 p-2.5 border-t border-slate-200 flex justify-between font-bold text-slate-800">
                          <span>Total Costs</span>
                          <span className="font-mono tabular-nums">{formatCurrency(totalLeftDebitTrading)}</span>
                        </div>
                      </div>

                      {/* Credit Column (Trading Incomes) */}
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                        <div className="bg-[#0f2942] px-3.5 py-2 font-bold uppercase text-amber-300 flex justify-between">
                          <span>Credit - Revenue Elements</span>
                          <span>Value</span>
                        </div>
                        <div className="p-3 space-y-2.5">
                          <div className="flex justify-between border-b border-slate-100 pb-1">
                            <span className="text-slate-600">Sales Accounts Turnover</span>
                            <span className="font-extrabold text-[#0f2942] font-mono tabular-nums">{formatCurrency(salesTotal)}</span>
                          </div>
                          {directIncLedgers.map(l => (
                            <div key={l.id} className="flex justify-between border-b border-slate-100 pb-1">
                              <span className="text-slate-600 pl-2">{l.name} (Direct Inc)</span>
                              <span className="font-semibold text-slate-800 font-mono tabular-nums">{formatCurrency(-(Number(ledgerBalances[l.id!]) || 0))}</span>
                            </div>
                          ))}
                          {directIncLedgers.length === 0 && <div className="text-slate-400 italic pl-2">No other direct incomes.</div>}
                          <div className="flex justify-between border-b border-slate-100 pb-1">
                            <span className="text-slate-600">Valued Closing Stock</span>
                            <span className="font-extrabold text-slate-800 font-mono tabular-nums">{formatCurrency(closingStockValue)}</span>
                          </div>
                        </div>
                        <div className="bg-slate-100 p-2.5 border-t border-slate-200 flex justify-between font-bold text-slate-800">
                          <span>Total Revenues</span>
                          <span className="font-mono tabular-nums">{formatCurrency(totalRightCreditTrading)}</span>
                        </div>
                      </div>
                    </div>

                    <div className={`p-3 border rounded-xl text-center font-bold ${grossProfit >= 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}`}>
                      Revenues ({formatCurrency(totalRightCreditTrading)}) - Cost Elements ({formatCurrency(totalLeftDebitTrading)}) = {formatCurrency(Math.abs(grossProfit))} {grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss'}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Close Footer Button */}
            <div className="bg-[#0f2942] px-6 py-3 flex items-center justify-between flex-shrink-0 text-sky-200">
              <span className="text-[11px] font-medium">Press Esc to close audit sheet</span>
              <button
                type="button"
                onClick={() => { setActiveDetailModal(null); setModalSearchTerm(''); }}
                className="px-4 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg font-extrabold transition-all text-xs cursor-pointer"
              >
                Close Audit Sheet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== VOUCHER PRINT PREVIEW OVERLAY ==================== */}
      {selectedSummaryVoucher && (
        <div className="voucher-print-modal-backdrop fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="voucher-print-modal-card bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[95vh] flex flex-col my-4 overflow-hidden">
            <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] px-6 py-3.5 border-b border-white/15 flex items-center justify-between flex-shrink-0 text-white no-print">
              <h3 className="font-bold text-amber-300 text-sm flex items-center gap-2">
                <FileText className="text-amber-300" size={18} />
                Voucher Summary &amp; Bill Invoice: {selectedSummaryVoucher.type} #{selectedSummaryVoucher.voucherNumber}
              </h3>
              <div className="flex flex-wrap items-center gap-2 animate-fade-in">
                {['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Delivery Note', 'Receipt Note', 'Sales Order', 'Purchase Order'].includes(
                  selectedSummaryVoucher.type
                ) && (
                  <button
                    type="button"
                    onClick={() => setEinvoiceVoucher(selectedSummaryVoucher)}
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold rounded-lg flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap"
                  >
                    <QrCode size={13} /> e-Invoice / EWB
                  </button>
                )}
                <button
                  onClick={() => triggerScopedPrint('voucher')}
                  className="px-3.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold rounded-lg flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                >
                  <Printer size={13} /> Print
                </button>
                <button
                  onClick={() => setSelectedSummaryVoucher(null)}
                  className="px-2 py-1 text-white hover:bg-white/15 border border-white/20 rounded-lg transition-colors cursor-pointer flex items-center gap-1 text-xs font-bold"
                >
                  <span className="text-[10px] text-amber-300 font-mono">Esc</span>
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="voucher-print-modal-scroll p-6 overflow-y-auto bg-[#e8eef5] flex-1">
              <div id="voucher-print-area" className="bg-white shadow-md border border-slate-200 rounded-xl p-3 max-w-3xl mx-auto">
                <VoucherPrint 
                  voucher={selectedSummaryVoucher}
                  ledgers={ledgers}
                  products={products}
                  godowns={godowns}
                  company={activeCompany!}
                />
              </div>
            </div>
            <div className="bg-[#0f2942] px-6 py-3 flex justify-end flex-shrink-0 no-print">
              <button
                type="button"
                onClick={() => setSelectedSummaryVoucher(null)}
                className="px-4 py-1.5 bg-white/15 hover:bg-white/25 text-white border border-white/20 rounded-lg font-bold transition-colors text-xs cursor-pointer"
              >
                Close Bill Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== PRODUCT AUDIT TRAIL POPUP ==================== */}
      {selectedSummaryProduct && activeCompany?.id && (
        <ProductSummaryModal 
          product={selectedSummaryProduct}
          companyId={activeCompany.id}
          onClose={() => setSelectedSummaryProduct(null)}
        />
      )}

      {/* ==================== AI FINANCIAL INSIGHTS POPUP ==================== */}
      {isAiModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[82vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="px-5 py-4 bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/15 border border-white/20 rounded-lg text-amber-300">
                  <Bot size={22} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold uppercase tracking-wider text-amber-300">AI Financial Insights</h3>
                  <p className="text-xs text-sky-200">Automated Business &amp; Financial Review</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAiModalOpen(false)}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-white/15 hover:bg-white/25 border border-white/20 rounded-lg text-xs font-bold text-white transition-colors cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 prose prose-sm max-w-none bg-slate-50">
              {aiError ? (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 p-5 rounded-xl space-y-3">
                  <div className="font-extrabold text-sm">Could not generate AI Financial Insights</div>
                  <p className="text-xs leading-relaxed">{aiError}</p>
                  <button
                    type="button"
                    onClick={handleDashboardAiInsights}
                    className="px-4 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : aiInsights ? (
                <div className="markdown-body bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
                  <Markdown>{aiInsights}</Markdown>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-4">
                  <Loader2 size={40} className="animate-spin text-[#0f2942]" />
                  <p className="font-bold text-[#0f2942]">Generating financial insights...</p>
                </div>
              )}
            </div>
            <div className="px-5 py-3 bg-[#0f2942] border-t border-slate-700 flex justify-end">
              <button
                type="button"
                onClick={() => setIsAiModalOpen(false)}
                className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg font-extrabold text-xs uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      <EInvoiceEwayModal
        isOpen={Boolean(einvoiceVoucher)}
        onClose={() => setEinvoiceVoucher(null)}
        voucher={einvoiceVoucher}
        company={activeCompany}
        ledgers={ledgers}
        products={products}
        onSaved={(updated) => {
          setVouchers((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
          setEinvoiceVoucher(updated);
          if (selectedSummaryVoucher?.id === updated.id) {
            setSelectedSummaryVoucher(updated);
          }
        }}
      />
      <PaymentRemindersModal
        isOpen={isRemindersModalOpen}
        onClose={() => setIsRemindersModalOpen(false)}
        company={activeCompany}
        ledgers={ledgers}
        vouchers={vouchers}
        initialMode="RECEIVABLES"
      />
    </div>
  );
}
