import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, differenceInCalendarDays, parseISO } from 'date-fns';
import {
  Building2,
  Banknote,
  Landmark,
  ArrowDownLeft,
  ArrowUpRight,
  TrendingUp,
  ShoppingCart,
  Wallet,
  FileWarning,
  Plus,
  Sparkles,
  Bot,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  Search,
  Printer,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { dataService } from '../services/dataService';
import { Ledger, Product, Voucher } from '../types';
import { calculateFinancialSummary, isNonPostingVoucher } from '../lib/voucherUtils';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { getGroupCategory } from '../constants';
import { computePartyAgeingAlerts, loadReminderRules } from '../lib/paymentReminders';
import PaymentRemindersModal from '../components/PaymentRemindersModal';
import VoucherPrint from '../components/VoucherPrint';

type TxTab = 'All' | 'Sales' | 'Purchase' | 'Receipt' | 'Payment';
type UpcomingTab = 'pay' | 'rec';

function parseStartYear(financialYear?: string): number {
  const fy = (financialYear || '').trim();
  const match = fy.match(/^(\d{4})/);
  if (match) return parseInt(match[1], 10);
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

function formatFinancialPeriod(financialYear?: string): string {
  const startYear = parseStartYear(financialYear);
  return `01 Apr ${startYear} – 31 Mar ${startYear + 1}`;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return format(parseISO(iso), 'dd MMM yy');
  } catch {
    return iso;
  }
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const { workingDate } = useWorkingDate();

  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);

  const [txTab, setTxTab] = useState<TxTab>('All');
  const [txSearch, setTxSearch] = useState('');
  const [upcomingTab, setUpcomingTab] = useState<UpcomingTab>('pay');
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState(false);
  const [previewVoucher, setPreviewVoucher] = useState<Voucher | null>(null);

  const currencySymbol =
    activeCompany?.currencySymbol ||
    (activeCompany?.country === 'India' ? '₹' : activeCompany?.country ? '' : '₹');

  const formatAmount = (amount: number) => formatCurrencyUtil(amount, currencySymbol);

  const startYear = useMemo(
    () => parseStartYear(activeCompany?.financialYear),
    [activeCompany?.financialYear]
  );

  // Live Firestore / SQLite / Demo data subscriptions (unchanged collections & filters)
  useEffect(() => {
    if (!activeCompany?.id) {
      setVouchers([]);
      setLedgers([]);
      setProducts([]);
      setGodowns([]);
      return;
    }

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (rows) => {
        const sorted = [...(rows || [])].sort((a, b) => {
          const da = (b.date || '').localeCompare(a.date || '');
          if (da !== 0) return da;
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        });
        setVouchers(sorted);
      },
      () => {}
    );

    const unsubL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (rows) => setLedgers(rows || []),
      () => {}
    );

    const unsubP = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (rows) => setProducts(rows || []),
      () => {}
    );

    const unsubG = dataService.onSnapshotCollection<any>(
      'godowns',
      conditions,
      (rows) => setGodowns(rows || []),
      () => {}
    );

    return () => {
      unsubV();
      unsubL();
      unsubP();
      unsubG();
    };
  }, [activeCompany?.id]);

  // Existing double-entry financial summary calculation (strictly preserved)
  const summary = useMemo(
    () => calculateFinancialSummary(ledgers, vouchers, products, godowns),
    [ledgers, vouchers, products, godowns]
  );

  const ledgerBalances = summary.ledgerBalances;
  const postingVouchers = useMemo(
    () => vouchers.filter((v) => !isNonPostingVoucher(v)),
    [vouchers]
  );

  const salesVouchers = useMemo(
    () => postingVouchers.filter((v) => v.type === 'Sales'),
    [postingVouchers]
  );
  const purchaseVouchers = useMemo(
    () => postingVouchers.filter((v) => v.type === 'Purchase'),
    [postingVouchers]
  );

  // Separate Total Cash Balance and Bank Balance
  const { cashBalance, cashCount, bankBalance, bankCount } = useMemo(() => {
    let cash = 0;
    let cCount = 0;
    let bank = 0;
    let bCount = 0;

    ledgers.forEach((l) => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      const bal = Number(ledgerBalances[l.id!]) || 0;

      if (g === 'cash-in-hand' || g === 'cash in hand' || n === 'cash' || n === 'cash a/c') {
        cash += bal;
        cCount += 1;
      } else if (
        g === 'bank accounts' ||
        g === 'bank account' ||
        g === 'bank od a/c' ||
        g === 'bank occ a/c'
      ) {
        bank += bal;
        bCount += 1;
      }
    });

    return { cashBalance: cash, cashCount: cCount, bankBalance: bank, bankCount: bCount };
  }, [ledgers, ledgerBalances]);

  // Outstandings (Sundry Debtors / Creditors with ageing)
  const buildOutstandingRows = (groupName: string, side: 'rec' | 'pay') => {
    const todayDate = (() => {
      try {
        return parseISO(workingDate);
      } catch {
        return new Date();
      }
    })();

    return ledgers
      .filter((l) => (l.group || '').trim().toLowerCase() === groupName.toLowerCase())
      .map((l) => {
        const rawBal = Number(ledgerBalances[l.id!]) || 0;
        const pending = side === 'rec' ? rawBal : rawBal < 0 ? Math.abs(rawBal) : 0;
        if (pending <= 0.009) return null;

        const partyVouchers = postingVouchers
          .filter((v) => v.ledgerId === l.id && (side === 'rec' ? v.type === 'Sales' : v.type === 'Purchase'))
          .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

        const refDate = partyVouchers[0]?.date || '';
        let ageDays = 0;
        if (refDate) {
          try {
            ageDays = Math.max(0, differenceInCalendarDays(todayDate, parseISO(refDate)));
          } catch {
            ageDays = 0;
          }
        }

        return {
          id: l.id || l.name,
          name: l.name,
          date: refDate,
          ageDays,
          pending,
          invoiceCount: partyVouchers.length,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => b.pending - a.pending);
  };

  const receivablesList = useMemo(
    () => buildOutstandingRows('Sundry Debtors', 'rec'),
    [ledgers, ledgerBalances, postingVouchers, workingDate]
  );
  const payablesList = useMemo(
    () => buildOutstandingRows('Sundry Creditors', 'pay'),
    [ledgers, ledgerBalances, postingVouchers, workingDate]
  );

  const totalReceivables = receivablesList.reduce((s, r) => s + r.pending, 0);
  const totalPayables = payablesList.reduce((s, r) => s + r.pending, 0);
  const outstandingPartiesCount = receivablesList.length + payablesList.length;

  // GST net tax payable computed from live vouchers
  const netGstPayable = useMemo(() => {
    let outTax = 0;
    let inTax = 0;
    postingVouchers.forEach((v) => {
      const sum = (Number(v.cgst) || 0) + (Number(v.sgst) || 0) + (Number(v.igst) || 0) + (Number(v.utgst) || 0);
      if (v.type === 'Sales') outTax += sum;
      else if (v.type === 'Credit Note' || v.type === 'Sales Return') outTax -= sum;
      else if (v.type === 'Purchase') inTax += sum;
      else if (v.type === 'Debit Note' || v.type === 'Purchase Return') inTax -= sum;
    });
    return outTax - inTax;
  }, [postingVouchers]);

  // Financial Ratios & Performance Summary
  const ratios = useMemo(() => {
    let currentAssets = summary.closingStockValue;
    let currentLiabilities = 0;
    let totalDebt = 0;
    let equity = 0;

    ledgers.forEach((l) => {
      const g = (l.group || '').trim().toLowerCase();
      const cat = getGroupCategory(l.group);
      const bal = Number(ledgerBalances[l.id!]) || 0;

      if (
        g === 'current assets' ||
        g === 'sundry debtors' ||
        g === 'cash-in-hand' ||
        g === 'cash in hand' ||
        g === 'bank accounts' ||
        g === 'bank account' ||
        g === 'loans & advances (asset)' ||
        g === 'deposits (asset)'
      ) {
        currentAssets += bal;
      } else if (
        g === 'current liabilities' ||
        g === 'sundry creditors' ||
        g === 'duties & taxes' ||
        g === 'provisions' ||
        g === 'bank od a/c' ||
        g === 'bank occ a/c'
      ) {
        currentLiabilities += Math.max(0, -bal);
      } else if (g === 'loans (liability)' || g === 'secured loans' || g === 'unsecured loans') {
        totalDebt += Math.max(0, -bal);
      } else if (g === 'capital account' || g === 'reserves & surplus') {
        equity += Math.max(0, -bal);
      } else if (cat === 'Assets' && !g.includes('fixed') && !g.includes('investment') && !g.includes('stock')) {
        currentAssets += Math.max(0, bal);
      }
    });

    equity += summary.netProfit;

    const workingCapital = currentAssets - currentLiabilities;
    const grossMargin = summary.salesTotal > 0 ? (summary.grossProfit / summary.salesTotal) * 100 : 0;
    const netMargin = summary.salesTotal > 0 ? (summary.netProfit / summary.salesTotal) * 100 : 0;
    const currentRatio = currentLiabilities > 0 ? currentAssets / currentLiabilities : 0;
    const quickAssets = Math.max(0, currentAssets - summary.closingStockValue);
    const quickRatio = currentLiabilities > 0 ? quickAssets / currentLiabilities : 0;
    const debtEquity = equity > 0 ? totalDebt / equity : 0;

    return { workingCapital, grossMargin, netMargin, currentRatio, quickRatio, debtEquity };
  }, [ledgers, ledgerBalances, summary]);

  // Books Balanced & Overdue Alerts
  const booksStatus = useMemo(() => {
    const tbSum = ledgers.reduce((acc, l) => acc + (Number(ledgerBalances[l.id!]) || 0), 0);
    const isBalanced = Math.abs(tbSum) < 1;
    let overdueCount = 0;
    try {
      const rules = loadReminderRules(activeCompany?.id || '');
      overdueCount = computePartyAgeingAlerts({
        ledgers,
        vouchers,
        mode: 'RECEIVABLES',
        asOfDate: workingDate,
        defaultCreditDays: rules.defaultCreditDays,
      }).filter((a) => a.maxOverdueDays > 0).length;
    } catch {
      overdueCount = 0;
    }
    return { isBalanced, tbDiff: Math.abs(tbSum), overdueCount };
  }, [ledgers, ledgerBalances, vouchers, activeCompany?.id, workingDate]);

  // Monthly FY Series for Income/Expenses & Cash Flow Charts
  const monthlySeries = useMemo(() => {
    const defs = [
      { label: 'Apr', key: `${startYear}-04` },
      { label: 'May', key: `${startYear}-05` },
      { label: 'Jun', key: `${startYear}-06` },
      { label: 'Jul', key: `${startYear}-07` },
      { label: 'Aug', key: `${startYear}-08` },
      { label: 'Sep', key: `${startYear}-09` },
      { label: 'Oct', key: `${startYear}-10` },
      { label: 'Nov', key: `${startYear}-11` },
      { label: 'Dec', key: `${startYear}-12` },
      { label: 'Jan', key: `${startYear + 1}-01` },
      { label: 'Feb', key: `${startYear + 1}-02` },
      { label: 'Mar', key: `${startYear + 1}-03` },
    ];

    const buckets = defs.map((d) => ({
      ...d,
      income: 0,
      expenses: 0,
      receipts: 0,
      payments: 0,
      netCash: 0,
    }));

    const byKey = new Map(buckets.map((b) => [b.key, b]));

    postingVouchers.forEach((v) => {
      const ym = (v.date || '').slice(0, 7);
      const b = byKey.get(ym);
      if (!b) return;
      const amt = Number(v.totalAmount || v.amount) || 0;
      if (v.type === 'Sales') {
        b.income += amt;
      } else if (v.type === 'Purchase') {
        b.expenses += amt;
      } else if (v.type === 'Receipt') {
        b.receipts += amt;
      } else if (v.type === 'Payment') {
        b.payments += amt;
      }
    });

    buckets.forEach((b) => {
      b.netCash = b.receipts - b.payments;
    });

    return buckets;
  }, [postingVouchers, startYear]);

  const filteredTransactions = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return postingVouchers
      .filter((v) => (txTab === 'All' ? true : v.type === txTab))
      .filter((v) => {
        if (!q) return true;
        const party = v.ledgerName || ledgers.find((l) => l.id === v.ledgerId)?.name || '';
        return (
          party.toLowerCase().includes(q) ||
          (v.voucherNumber || '').toLowerCase().includes(q) ||
          (v.type || '').toLowerCase().includes(q) ||
          (v.narration || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [postingVouchers, txTab, txSearch, ledgers]);

  const recentInvoices = useMemo(() => salesVouchers.slice(0, 8), [salesVouchers]);
  const upcomingRows = upcomingTab === 'pay' ? payablesList.slice(0, 8) : receivablesList.slice(0, 8);

  const periodLabel = useMemo(
    () => formatFinancialPeriod(activeCompany?.financialYear),
    [activeCompany?.financialYear]
  );

  const compactAxis = (v: number) => {
    const abs = Math.abs(v);
    if (abs >= 10000000) return `${currencySymbol}${(v / 10000000).toFixed(1)}Cr`;
    if (abs >= 100000) return `${currencySymbol}${(v / 100000).toFixed(1)}L`;
    if (abs >= 1000) return `${currencySymbol}${(v / 1000).toFixed(0)}k`;
    return `${currencySymbol}${v}`;
  };

  if (!activeCompany) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center bg-white dark:bg-[#0f1f33] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[#0c2038] dark:text-teal-400">
          <Building2 size={28} />
        </div>
        <div className="text-center max-w-sm">
          <h2 className="text-base font-bold text-[#0c2038] dark:text-white">No Active Company Selected</h2>
          <p className="text-xs text-slate-500 mt-1">
            Create or select a company to view your live cloud accounting dashboard.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/company')}
          className="px-4 py-2 rounded-lg bg-[#0c2038] hover:bg-[#163357] text-white text-xs font-semibold cursor-pointer"
        >
          Open Companies Hub
        </button>
      </div>
    );
  }

  const kpiCards = [
    {
      label: 'Total Cash Balance',
      value: formatAmount(cashBalance),
      sub: `${cashCount} cash ledger${cashCount === 1 ? '' : 's'}`,
      icon: Banknote,
      path: '/reports?type=CASH_BOOK',
      accent: 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
    {
      label: 'Bank Balance',
      value: formatAmount(bankBalance),
      sub: `${bankCount} bank account${bankCount === 1 ? '' : 's'}`,
      icon: Landmark,
      path: '/reports?type=BANK_BOOK',
      accent: 'text-[#0c2038] dark:text-sky-300 bg-slate-100 dark:bg-slate-800',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
    {
      label: 'Accounts Receivable',
      value: formatAmount(totalReceivables),
      sub: `${receivablesList.length} pending debtor${receivablesList.length === 1 ? '' : 's'}`,
      icon: ArrowDownLeft,
      path: '/reports?type=OUTSTANDING&sub=RECEIVABLES',
      accent: 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
    {
      label: 'Accounts Payable',
      value: formatAmount(totalPayables),
      sub: `${payablesList.length} pending creditor${payablesList.length === 1 ? '' : 's'}`,
      icon: ArrowUpRight,
      path: '/reports?type=OUTSTANDING&sub=PAYABLES',
      accent: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
    {
      label: 'Total Sales',
      value: formatAmount(summary.salesTotal),
      sub: `${salesVouchers.length} sales invoice${salesVouchers.length === 1 ? '' : 's'}`,
      icon: TrendingUp,
      path: '/reports?type=SALES_REGISTER',
      accent: 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
    {
      label: 'Total Purchases',
      value: formatAmount(summary.purchaseTotal),
      sub: `${purchaseVouchers.length} purchase bill${purchaseVouchers.length === 1 ? '' : 's'}`,
      icon: ShoppingCart,
      path: '/reports?type=PURCHASE_REGISTER',
      accent: 'text-[#0c2038] dark:text-slate-300 bg-slate-100 dark:bg-slate-800',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
    {
      label: 'Net Profit',
      value: formatAmount(summary.netProfit),
      sub: `Margin ${ratios.netMargin.toFixed(1)}%`,
      icon: Wallet,
      path: '/reports?type=PL',
      accent:
        summary.netProfit >= 0
          ? 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50'
          : 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50',
      valueClass: summary.netProfit >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400',
    },
    {
      label: 'Outstanding Invoices',
      value: `${outstandingPartiesCount}`,
      sub: `${formatAmount(totalReceivables + totalPayables)} open balance`,
      icon: FileWarning,
      path: '/reports?type=OUTSTANDING',
      accent: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50',
      valueClass: 'text-[#0c2038] dark:text-white',
    },
  ];

  return (
    <div className="max-w-[1440px] mx-auto space-y-6 pb-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#0c2038] dark:text-white truncate">
            {activeCompany.name}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
            <span>{periodLabel}</span>
            <span>·</span>
            <span>{postingVouchers.length} transactions</span>
            <span>·</span>
            <span>{ledgers.length} ledgers</span>
            <span>·</span>
            <button
              type="button"
              onClick={() =>
                booksStatus.overdueCount > 0
                  ? setIsRemindersModalOpen(true)
                  : navigate('/reports?type=TRIAL_BALANCE')
              }
              className={`inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline ${
                booksStatus.isBalanced && booksStatus.overdueCount === 0
                  ? 'text-teal-700 dark:text-teal-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {booksStatus.isBalanced && booksStatus.overdueCount === 0 ? (
                <CheckCircle2 size={13} />
              ) : (
                <AlertTriangle size={13} />
              )}
              <span>
                {booksStatus.isBalanced ? 'Books Balanced' : `TB Diff ${formatAmount(booksStatus.tbDiff)}`}
                {booksStatus.overdueCount > 0 ? ` · ${booksStatus.overdueCount} Overdue` : ''}
              </span>
            </button>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-insights'))}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#0f1f33] hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0c2038] dark:text-slate-100 cursor-pointer"
          >
            <Sparkles size={14} className="text-teal-600 dark:text-teal-400" />
            <span>AI Insight</span>
          </button>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-assistant'))}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#0f1f33] hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0c2038] dark:text-slate-100 cursor-pointer"
          >
            <Bot size={14} className="text-teal-600 dark:text-teal-400" />
            <span>AI Assistant</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry', ts: Date.now() } })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0c2038] hover:bg-[#163357] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus size={15} />
            <span>New Sales Invoice</span>
          </button>
        </div>
      </div>

      {/* 8 KPI Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => navigate(card.path)}
              className="group bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500/50 rounded-xl p-4 sm:p-5 text-left transition-all shadow-xs cursor-pointer flex flex-col justify-between"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {card.label}
                </span>
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${card.accent}`}>
                  <Icon size={16} />
                </span>
              </div>
              <div className="mt-3">
                <div className={`text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate ${card.valueClass}`}>
                  {card.value}
                </div>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                  {card.sub}
                </p>
              </div>
            </button>
          );
        })}
      </section>

      {/* Interactive Financial Charts Row */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Monthly Income & Expenses */}
        <div className="bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">
                Monthly Income &amp; Expenses
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sales vs Purchases across FY {activeCompany.financialYear || `${startYear}-${String(startYear + 1).slice(-2)}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/reports?type=PL')}
              className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
            >
              <span>P&amp;L Report</span>
              <ChevronRight size={13} />
            </button>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={compactAxis}
                  width={56}
                />
                <Tooltip
                  formatter={(value: any) => formatAmount(Number(value) || 0)}
                  contentStyle={{
                    borderRadius: 10,
                    borderColor: '#e2e8f0',
                    fontSize: 12,
                    boxShadow: '0 4px 16px rgba(15, 23, 42, 0.08)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                <Bar dataKey="income" name="Income (Sales)" fill="#0c2038" radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Bar dataKey="expenses" name="Expenses (Purchases)" fill="#0d9488" radius={[4, 4, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Cash Flow Chart */}
        <div className="bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">Cash Flow</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monthly cash inflows (receipts) and outflows (payments)
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/reports?type=CASH_FLOW')}
              className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
            >
              <span>Statement</span>
              <ChevronRight size={13} />
            </button>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="saInflowGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0d9488" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0d9488" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="saOutflowGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0c2038" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#0c2038" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={compactAxis}
                  width={56}
                />
                <Tooltip
                  formatter={(value: any) => formatAmount(Number(value) || 0)}
                  contentStyle={{
                    borderRadius: 10,
                    borderColor: '#e2e8f0',
                    fontSize: 12,
                    boxShadow: '0 4px 16px rgba(15, 23, 42, 0.08)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                <Area
                  type="monotone"
                  dataKey="receipts"
                  name="Cash In (Receipts)"
                  stroke="#0d9488"
                  strokeWidth={2}
                  fill="url(#saInflowGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="payments"
                  name="Cash Out (Payments)"
                  stroke="#0c2038"
                  strokeWidth={2}
                  fill="url(#saOutflowGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Financial Performance Summary */}
      <section className="bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">
            Financial Performance Summary
          </h2>
          <button
            type="button"
            onClick={() => navigate('/reports?type=RATIO_ANALYSIS')}
            className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
          >
            <span>Ratio Analysis</span>
            <ChevronRight size={13} />
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          {[
            { label: 'Gross Profit', value: formatAmount(summary.grossProfit), highlight: summary.grossProfit >= 0 },
            { label: 'Gross Margin', value: `${ratios.grossMargin.toFixed(1)}%` },
            { label: 'Working Capital', value: formatAmount(ratios.workingCapital) },
            { label: 'Current Ratio', value: `${ratios.currentRatio.toFixed(2)} : 1` },
            { label: 'Closing Stock', value: formatAmount(summary.closingStockValue) },
            { label: 'Net GST Position', value: formatAmount(netGstPayable) },
          ].map((metric) => (
            <div key={metric.label} className="space-y-1">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {metric.label}
              </p>
              <p
                className={`text-sm sm:text-base font-bold font-mono tabular-nums truncate ${
                  metric.highlight === true
                    ? 'text-teal-700 dark:text-teal-400'
                    : metric.highlight === false
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-[#0c2038] dark:text-white'
                }`}
              >
                {metric.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom Tables Grid: Recent Transactions + Side Column (Recent Invoices & Upcoming Payments) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Recent Transactions */}
        <div className="xl:col-span-7 bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-xs flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">Recent Transactions</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Click any row to view or print</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  placeholder="Filter party or no…"
                  className="pl-7 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg w-36 sm:w-44 outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => navigate('/reports?type=DAYBOOK')}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Day Book</span>
                <ChevronRight size={13} />
              </button>
            </div>
          </div>

          {/* Interactive filter tabs */}
          <div className="px-5 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
            {(['All', 'Sales', 'Purchase', 'Receipt', 'Payment'] as TxTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setTxTab(tab)}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  txTab === tab
                    ? 'bg-[#0c2038] text-white'
                    : 'text-slate-500 hover:text-[#0c2038] hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr>
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">No.</th>
                  <th className="px-3 py-2.5">Party / Particulars</th>
                  <th className="px-5 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-slate-400">
                      No matching transactions found.
                    </td>
                  </tr>
                ) : (
                  filteredTransactions.map((v) => {
                    const party =
                      v.ledgerName || ledgers.find((l) => l.id === v.ledgerId)?.name || v.narration || v.type;
                    return (
                      <tr
                        key={v.id || `${v.type}_${v.voucherNumber}_${v.date}`}
                        onClick={() => setPreviewVoucher(v)}
                        className="cursor-pointer transition-colors"
                      >
                        <td className="px-5 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {formatShortDate(v.date)}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-[#0c2038] dark:text-teal-300 whitespace-nowrap">
                          {v.type}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {v.voucherNumber || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200 max-w-[210px] truncate">
                          {party}
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#0c2038] dark:text-white whitespace-nowrap">
                          {formatAmount(Number(v.totalAmount || v.amount) || 0)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Stack: Recent Invoices + Upcoming Payments */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          {/* Recent Invoices */}
          <div className="bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">Recent Invoices</h2>
              <button
                type="button"
                onClick={() => navigate('/reports?type=SALES_REGISTER')}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>All Invoices</span>
                <ChevronRight size={13} />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[250px] overflow-y-auto custom-scrollbar">
              {recentInvoices.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-slate-400">
                  No sales invoices recorded yet.
                </div>
              ) : (
                recentInvoices.map((inv) => {
                  const customer =
                    inv.ledgerName || ledgers.find((l) => l.id === inv.ledgerId)?.name || 'Customer';
                  return (
                    <button
                      key={inv.id || inv.voucherNumber}
                      type="button"
                      onClick={() => setPreviewVoucher(inv)}
                      className="w-full px-5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-teal-50/60 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#0c2038] dark:text-slate-100 truncate">
                          {customer}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          #{inv.voucherNumber || 'INV'} · {formatShortDate(inv.date)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-xs font-mono font-bold text-[#0c2038] dark:text-white tabular-nums">
                          {formatAmount(Number(inv.totalAmount || inv.amount) || 0)}
                        </span>
                        <Printer size={13} className="text-slate-400" />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Upcoming Payments & Receivables */}
          <div className="bg-white dark:bg-[#0f1f33] border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden flex-1">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">Upcoming Payments</h2>
                <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 rounded-md p-0.5">
                  <button
                    type="button"
                    onClick={() => setUpcomingTab('pay')}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                      upcomingTab === 'pay'
                        ? 'bg-white dark:bg-[#0f1f33] text-[#0c2038] dark:text-white shadow-xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Payables
                  </button>
                  <button
                    type="button"
                    onClick={() => setUpcomingTab('rec')}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                      upcomingTab === 'rec'
                        ? 'bg-white dark:bg-[#0f1f33] text-[#0c2038] dark:text-white shadow-xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Receivables
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsRemindersModalOpen(true)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer shrink-0"
              >
                Reminders
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[250px] overflow-y-auto custom-scrollbar">
              {upcomingRows.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-slate-400">
                  {upcomingTab === 'pay' ? 'No pending supplier payments.' : 'No pending customer receivables.'}
                </div>
              ) : (
                upcomingRows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() =>
                      navigate(`/reports?type=LEDGER&ledgerId=${encodeURIComponent(row.id)}`)
                    }
                    className="w-full px-5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-teal-50/60 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0c2038] dark:text-slate-100 truncate">
                        {row.name}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                        {row.date ? `${row.ageDays}d ageing` : 'Opening balance'}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-mono font-bold tabular-nums shrink-0 ${
                        row.ageDays > 30
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-[#0c2038] dark:text-white'
                      }`}
                    >
                      {formatAmount(row.pending)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Payment Reminders Modal */}
      {isRemindersModalOpen && (
        <PaymentRemindersModal
          isOpen={isRemindersModalOpen}
          onClose={() => setIsRemindersModalOpen(false)}
          company={activeCompany}
          ledgers={ledgers}
          vouchers={vouchers}
          initialMode={upcomingTab === 'pay' ? 'PAYABLES' : 'RECEIVABLES'}
        />
      )}

      {/* Voucher Print Preview Modal */}
      {previewVoucher && (
        <div
          data-global-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0f1f33] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-[#0c2038] text-white px-5 py-3 flex items-center justify-between shrink-0">
              <span className="text-xs font-bold uppercase tracking-wider">
                {previewVoucher.type} · {previewVoucher.voucherNumber || 'Voucher'}
              </span>
              <button
                type="button"
                onClick={() => setPreviewVoucher(null)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 bg-slate-50 dark:bg-slate-950">
              <VoucherPrint
                voucher={previewVoucher}
                company={activeCompany}
                ledgers={ledgers}
                products={products}
                godowns={godowns}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
