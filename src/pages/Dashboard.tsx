import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, differenceInCalendarDays, parseISO } from 'date-fns';
import {
  Building2,
  LayoutGrid,
  Menu,
  SlidersHorizontal,
  Settings,
  CheckCircle2,
  AlertTriangle,
  ChevronRight,
  X,
  Sparkles,
  Bot,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { dataService, isDemoMode } from '../services/dataService';
import { Ledger, Product, Voucher } from '../types';
import { calculateFinancialSummary, isNonPostingVoucher } from '../lib/voucherUtils';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { getGroupCategory } from '../constants';
import { computePartyAgeingAlerts, loadReminderRules } from '../lib/paymentReminders';
import PaymentRemindersModal from '../components/PaymentRemindersModal';
import VoucherPrint from '../components/VoucherPrint';

type AnalysisTab = 'sales_purchase' | 'receipt_payment';
type DayBookTab = 'All' | 'Sales' | 'Purchase' | 'Receipt' | 'Payment';
type OutstandingTab = 'rec' | 'pay';

function parseStartYear(financialYear?: string): number {
  const fy = (financialYear || '').trim();
  const match = fy.match(/^(\d{4})/);
  if (match) return parseInt(match[1], 10);
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

function formatFinancialPeriod(financialYear?: string, sep = ' – '): string {
  const startYear = parseStartYear(financialYear);
  return `01-04-${startYear}${sep}31-03-${startYear + 1}`;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return format(parseISO(iso), 'dd-MM-yy');
  } catch {
    return iso;
  }
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { activeCompany, isOfflineMode } = useCompany();
  const { workingDate, openDateModal } = useWorkingDate();

  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);

  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('sales_purchase');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('');
  const [dayBookTab, setDayBookTab] = useState<DayBookTab>('All');
  const [outstandingTab, setOutstandingTab] = useState<OutstandingTab>('rec');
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

  // Subscribe to live Firestore / SQLite / Demo data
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
      (err: any) => {
        const s = String(err?.message || err || '');
        if (
          err?.code === 'permission-denied' ||
          s.includes('insufficient permissions') ||
          s.includes('INTERNAL ASSERTION FAILED')
        ) {
          return;
        }
      }
    );

    const unsubL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (rows) => setLedgers(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubP = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (rows) => setProducts(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubG = dataService.onSnapshotCollection<any>(
      'godowns',
      conditions,
      (rows) => setGodowns(rows || []),
      (err: any) => {
        if (err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions')) return;
      }
    );

    return () => {
      unsubV();
      unsubL();
      unsubP();
      unsubG();
    };
  }, [activeCompany?.id]);

  // Core double-entry financial summary
  const summary = useMemo(
    () => calculateFinancialSummary(ledgers, vouchers, products, godowns),
    [ledgers, vouchers, products, godowns]
  );

  const ledgerBalances = summary.ledgerBalances;
  const productStocks = summary.productStocks;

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

  // Cash & Bank accounts breakdown
  const cashAndBankAccounts = useMemo(() => {
    return ledgers
      .filter((l) => {
        const g = (l.group || '').trim().toLowerCase();
        const n = (l.name || '').trim().toLowerCase();
        return (
          g === 'cash-in-hand' ||
          g === 'cash in hand' ||
          g === 'bank accounts' ||
          g === 'bank account' ||
          g === 'bank od a/c' ||
          g === 'bank occ a/c' ||
          n === 'cash' ||
          n === 'cash a/c'
        );
      })
      .map((l) => ({
        id: l.id || l.name,
        name: l.name,
        group: l.group,
        isCash:
          (l.group || '').toLowerCase().includes('cash') ||
          (l.name || '').toLowerCase() === 'cash' ||
          (l.name || '').toLowerCase() === 'cash a/c',
        balance: Number(ledgerBalances[l.id!]) || 0,
      }))
      .sort((a, b) => Number(b.isCash) - Number(a.isCash) || Math.abs(b.balance) - Math.abs(a.balance));
  }, [ledgers, ledgerBalances]);

  const cashCount = cashAndBankAccounts.filter((a) => a.isCash).length;
  const bankCount = cashAndBankAccounts.filter((a) => !a.isCash).length;
  const cashBankTotal = cashAndBankAccounts.reduce((s, a) => s + a.balance, 0);

  // Outstandings (Sundry Debtors / Creditors with age)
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

  // GST Tax Matrix (GSTR-3B) computed directly from vouchers
  const gstMatrix = useMemo(() => {
    let outCgst = 0;
    let outSgst = 0;
    let outIgst = 0;
    let outUtgst = 0;
    let inCgst = 0;
    let inSgst = 0;
    let inIgst = 0;
    let inUtgst = 0;
    let b2bCount = 0;
    let b2cCount = 0;

    postingVouchers.forEach((v) => {
      const c = Number(v.cgst) || 0;
      const s = Number(v.sgst) || 0;
      const i = Number(v.igst) || 0;
      const u = Number(v.utgst) || 0;

      if (v.type === 'Sales') {
        outCgst += c;
        outSgst += s;
        outIgst += i;
        outUtgst += u;
        const party = ledgers.find((l) => l.id === v.ledgerId);
        if (party?.gstNumber && party.gstNumber.trim().length >= 5) {
          b2bCount += 1;
        } else {
          b2cCount += 1;
        }
      } else if (v.type === 'Credit Note' || v.type === 'Sales Return') {
        outCgst -= c;
        outSgst -= s;
        outIgst -= i;
        outUtgst -= u;
      } else if (v.type === 'Purchase') {
        inCgst += c;
        inSgst += s;
        inIgst += i;
        inUtgst += u;
      } else if (v.type === 'Debit Note' || v.type === 'Purchase Return') {
        inCgst -= c;
        inSgst -= s;
        inIgst -= i;
        inUtgst -= u;
      }
    });

    const rows = [
      { head: 'CGST', output: outCgst, input: inCgst, net: outCgst - inCgst },
      { head: 'SGST', output: outSgst, input: inSgst, net: outSgst - inSgst },
      { head: 'IGST', output: outIgst, input: inIgst, net: outIgst - inIgst },
    ];
    if (Math.abs(outUtgst) > 0.005 || Math.abs(inUtgst) > 0.005) {
      rows.push({ head: 'UTGST', output: outUtgst, input: inUtgst, net: outUtgst - inUtgst });
    }

    const netPayable = rows.reduce((sum, r) => sum + r.net, 0);
    return { rows, netPayable, b2bCount, b2cCount };
  }, [postingVouchers, ledgers]);

  // Financial Ratios (Current Assets, Current Liabilities, Equity, Debt)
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
      } else if (
        g === 'loans (liability)' ||
        g === 'secured loans' ||
        g === 'unsecured loans'
      ) {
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

    return {
      workingCapital,
      grossMargin,
      netMargin,
      currentRatio,
      quickRatio,
      debtEquity,
    };
  }, [ledgers, ledgerBalances, summary]);

  // Stock Valuation items sorted by value desc
  const stockValuationItems = useMemo(() => {
    return products
      .map((p) => {
        const qty = p.id && productStocks[p.id] !== undefined ? productStocks[p.id] : p.stockQuantity || 0;
        const value = qty * (Number(p.purchasePrice) || 0);
        return {
          id: p.id || p.name,
          name: p.name,
          qty,
          value,
        };
      })
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [products, productStocks]);

  // Books Balanced & Overdue Alerts indicator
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

  // Monthly FY series (Apr YYYY .. Mar YYYY+1)
  const monthlySeries = useMemo(() => {
    const defs = [
      { idx: 3, label: `Apr ${String(startYear).slice(-2)}`, key: `${startYear}-04` },
      { idx: 4, label: `May ${String(startYear).slice(-2)}`, key: `${startYear}-05` },
      { idx: 5, label: `Jun ${String(startYear).slice(-2)}`, key: `${startYear}-06` },
      { idx: 6, label: `Jul ${String(startYear).slice(-2)}`, key: `${startYear}-07` },
      { idx: 7, label: `Aug ${String(startYear).slice(-2)}`, key: `${startYear}-08` },
      { idx: 8, label: `Sep ${String(startYear).slice(-2)}`, key: `${startYear}-09` },
      { idx: 9, label: `Oct ${String(startYear).slice(-2)}`, key: `${startYear}-10` },
      { idx: 10, label: `Nov ${String(startYear).slice(-2)}`, key: `${startYear}-11` },
      { idx: 11, label: `Dec ${String(startYear).slice(-2)}`, key: `${startYear}-12` },
      { idx: 0, label: `Jan ${String(startYear + 1).slice(-2)}`, key: `${startYear + 1}-01` },
      { idx: 1, label: `Feb ${String(startYear + 1).slice(-2)}`, key: `${startYear + 1}-02` },
      { idx: 2, label: `Mar ${String(startYear + 1).slice(-2)}`, key: `${startYear + 1}-03` },
    ];

    const buckets = defs.map((d) => ({
      ...d,
      sales: 0,
      salesCount: 0,
      purchases: 0,
      purchasesCount: 0,
      receipts: 0,
      receiptsCount: 0,
      payments: 0,
      paymentsCount: 0,
    }));

    const byKey = new Map(buckets.map((b) => [b.key, b]));

    postingVouchers.forEach((v) => {
      const ym = (v.date || '').slice(0, 7);
      const b = byKey.get(ym);
      if (!b) return;
      const amt = Number(v.totalAmount || v.amount) || 0;
      if (v.type === 'Sales') {
        b.sales += amt;
        b.salesCount += 1;
      } else if (v.type === 'Purchase') {
        b.purchases += amt;
        b.purchasesCount += 1;
      } else if (v.type === 'Receipt') {
        b.receipts += amt;
        b.receiptsCount += 1;
      } else if (v.type === 'Payment') {
        b.payments += amt;
        b.paymentsCount += 1;
      }
    });

    return buckets;
  }, [postingVouchers, startYear]);

  const activeMonth = useMemo(() => {
    if (selectedMonthKey) {
      const found = monthlySeries.find((m) => m.key === selectedMonthKey);
      if (found) return found;
    }
    const withData = [...monthlySeries]
      .reverse()
      .find((m) => m.sales > 0 || m.purchases > 0 || m.receipts > 0 || m.payments > 0);
    return withData || monthlySeries[monthlySeries.length - 1];
  }, [monthlySeries, selectedMonthKey]);

  const filteredDayBook = useMemo(() => {
    if (dayBookTab === 'All') return postingVouchers;
    return postingVouchers.filter((v) => v.type === dayBookTab);
  }, [postingVouchers, dayBookTab]);

  const formattedDate = useMemo(() => {
    try {
      return format(new Date(`${workingDate}T00:00:00`), 'EEEE, dd-MM-yyyy');
    } catch {
      return workingDate;
    }
  }, [workingDate]);

  const periodLabel = useMemo(
    () => formatFinancialPeriod(activeCompany?.financialYear, ' – '),
    [activeCompany?.financialYear]
  );

  const periodText = useMemo(
    () => formatFinancialPeriod(activeCompany?.financialYear, ' to '),
    [activeCompany?.financialYear]
  );

  const totalReceipts = postingVouchers
    .filter((v) => v.type === 'Receipt')
    .reduce((s, v) => s + (Number(v.totalAmount || v.amount) || 0), 0);
  const totalPayments = postingVouchers
    .filter((v) => v.type === 'Payment')
    .reduce((s, v) => s + (Number(v.totalAmount || v.amount) || 0), 0);

  if (!activeCompany) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center bg-white dark:bg-slate-900 p-6 space-y-4">
        <Building2 size={40} className="text-[#0c2038]/40 dark:text-slate-500" />
        <div className="text-center">
          <h2 className="text-base font-bold text-[#0c2038] dark:text-white">No Active Company</h2>
          <p className="text-xs text-slate-500 mt-1">Select or create a company to view the Financial Dashboard.</p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/company')}
          className="px-4 py-2 rounded-[3px] bg-[#0c2038] hover:bg-[#163357] text-white text-xs font-semibold cursor-pointer"
        >
          Open Company Hub
        </button>
      </div>
    );
  }

  const companyName = activeCompany.name || 'Smart Accounting';
  const tradingRows =
    analysisTab === 'sales_purchase'
      ? [
          {
            head: 'Sales Accounts',
            amount: summary.salesTotal,
            share: summary.salesTotal > 0 ? 100 : 0,
            color: 'text-[#0c2038] dark:text-white',
          },
          {
            head: 'Purchase Accounts',
            amount: summary.purchaseTotal,
            share: summary.salesTotal > 0 ? Math.round((summary.purchaseTotal / summary.salesTotal) * 100) : 0,
            color: 'text-[#0c2038] dark:text-white',
          },
          {
            head: 'Gross Profit (c/f)',
            amount: summary.grossProfit,
            share: summary.salesTotal > 0 ? Math.round((summary.grossProfit / summary.salesTotal) * 100) : 0,
            color: summary.grossProfit >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400',
          },
          {
            head: 'Net Profit',
            amount: summary.netProfit,
            share: summary.salesTotal > 0 ? Math.round((summary.netProfit / summary.salesTotal) * 100) : 0,
            color: summary.netProfit >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400',
          },
        ]
      : [
          {
            head: 'Total Receipts',
            amount: totalReceipts,
            share: totalReceipts > 0 ? 100 : 0,
            color: 'text-[#0c2038] dark:text-white',
          },
          {
            head: 'Total Payments',
            amount: totalPayments,
            share: totalReceipts > 0 ? Math.round((totalPayments / totalReceipts) * 100) : 0,
            color: 'text-[#0c2038] dark:text-white',
          },
          {
            head: 'Net Cash Flow',
            amount: totalReceipts - totalPayments,
            share: totalReceipts > 0 ? Math.round(((totalReceipts - totalPayments) / totalReceipts) * 100) : 0,
            color:
              totalReceipts - totalPayments >= 0
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-rose-600 dark:text-rose-400',
          },
          {
            head: 'Cash & Bank Balance',
            amount: cashBankTotal,
            share: 0,
            color: 'text-teal-700 dark:text-teal-400',
          },
        ];

  const activeOutstandings = outstandingTab === 'rec' ? receivablesList : payablesList;
  const activeOutstandingTotal = outstandingTab === 'rec' ? totalReceivables : totalPayables;

  return (
    <div className="h-full w-full flex flex-col bg-white dark:bg-slate-900 overflow-hidden select-none text-slate-800 dark:text-slate-100">
      {/* 1. View Switcher & Company Meta Sub-Header */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="inline-flex items-center border border-slate-300 dark:border-slate-600 rounded-[3px] p-[2px] bg-white dark:bg-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/gateway')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <Menu size={12} className="text-slate-500 dark:text-slate-400" />
              <span>Smart Desk</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-[#0c2038] text-white text-[11.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <LayoutGrid size={12} />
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

        <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] shrink-0">
          <button
            type="button"
            onClick={openDateModal}
            title="Click or press F2 to change working date"
            className="hidden md:inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-[#0c2038] dark:hover:text-white cursor-pointer whitespace-nowrap"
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
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal size={12} className="text-slate-500 dark:text-slate-400" />
            <span>F11 Features</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/settings?tab=configure')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Settings size={12} className="text-slate-500 dark:text-slate-400" />
            <span>F12 Configure</span>
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-insights'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-amber-300/60 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-300 text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
            title="AI Financial Insights"
          >
            <Sparkles size={12} className="text-amber-600 dark:text-amber-400" />
            <span>AI Insight</span>
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-assistant'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] border border-sky-300/60 dark:border-sky-500/50 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-sky-900 dark:text-sky-300 text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
            title="AI Accounting Assistant (Alt+A)"
          >
            <Bot size={12} className="text-sky-600 dark:text-sky-400" />
            <span>AI Assistant</span>
          </button>
        </div>
      </div>

      {/* 2. Dark Navy MIS Banner */}
      <div className="bg-[#0c2038] text-white px-3.5 py-1.5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-mono font-bold text-teal-300 tracking-wider uppercase shrink-0">
            MIS
          </span>
          <span className="text-white/25 shrink-0">|</span>
          <h1 className="text-[12px] font-bold tracking-wider uppercase truncate">
            FINANCIAL DASHBOARD — {companyName.toUpperCase()}
          </h1>
        </div>
        <span className="hidden sm:inline text-[11px] font-mono text-slate-300 tabular-nums shrink-0">
          {periodText}
        </span>
      </div>

      {/* 3. Quick Entry Strip + Books Status */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            QUICK ENTRY
          </span>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry', ts: Date.now() } })}
            className="px-2.5 py-1 rounded-[2px] bg-[#0c2038] text-white text-[11px] font-semibold cursor-pointer hover:bg-[#163357] transition-colors whitespace-nowrap"
          >
            <span className="font-mono text-teal-300 mr-1">F8</span>Sales
          </button>
          {[
            { key: 'F9', label: 'Purchase', type: 'Purchase' },
            { key: 'F6', label: 'Receipt', type: 'Receipt' },
            { key: 'F5', label: 'Payment', type: 'Payment' },
            { key: 'F7', label: 'Journal', type: 'Journal' },
          ].map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() =>
                navigate('/vouchers', { state: { defaultType: btn.type, viewMode: 'entry', ts: Date.now() } })
              }
              className="px-2.5 py-1 rounded-[2px] border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-100 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
            >
              <span className="font-mono text-slate-500 dark:text-slate-400 mr-1">{btn.key}</span>
              {btn.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => navigate('/ledgers?action=create')}
            className="px-2.5 py-1 rounded-[2px] border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-100 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
          >
            <span className="font-mono text-slate-500 dark:text-slate-400 mr-1">Alt+C</span>Multi-Ledger
          </button>
        </div>

        <button
          type="button"
          onClick={() =>
            booksStatus.overdueCount > 0
              ? setIsRemindersModalOpen(true)
              : navigate('/reports?type=TRIAL_BALANCE')
          }
          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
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
            {booksStatus.isBalanced ? 'Books Balanced' : `TB Diff ${formatAmount(booksStatus.tbDiff)}`} ·{' '}
            {booksStatus.overdueCount === 0
              ? 'No Overdue Alerts'
              : `${booksStatus.overdueCount} Overdue Alert${booksStatus.overdueCount === 1 ? '' : 's'}`}
          </span>
        </button>
      </div>

      {/* 4. 8-Metric Live KPI Strip */}
      <div className="border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-700 shrink-0">
        {[
          {
            label: 'TOTAL SALES',
            value: formatAmount(summary.salesTotal),
            sub: `${salesVouchers.length} invoice${salesVouchers.length === 1 ? '' : 's'}`,
            valClass: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=SALES_REGISTER',
          },
          {
            label: 'TOTAL PURCHASES',
            value: formatAmount(summary.purchaseTotal),
            sub: `${purchaseVouchers.length} bill${purchaseVouchers.length === 1 ? '' : 's'}`,
            valClass: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=PURCHASE_REGISTER',
          },
          {
            label: 'CASH & BANK',
            value: formatAmount(cashBankTotal),
            sub: `${cashCount} cash · ${bankCount} bank`,
            valClass: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=BANK_BOOK',
          },
          {
            label: 'NET PROFIT',
            value: formatAmount(summary.netProfit),
            sub: `Margin ${ratios.netMargin.toFixed(1)}%`,
            valClass:
              summary.netProfit >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400',
            path: '/reports?type=PL',
          },
          {
            label: 'RECEIVABLES',
            value: formatAmount(totalReceivables),
            sub: `${receivablesList.length} pending`,
            valClass: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=OUTSTANDING&sub=RECEIVABLES',
          },
          {
            label: 'PAYABLES',
            value: formatAmount(totalPayables),
            sub: `${payablesList.length} pending`,
            valClass: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=OUTSTANDING&sub=PAYABLES',
          },
          {
            label: 'CLOSING STOCK',
            value: formatAmount(summary.closingStockValue),
            sub: `${stockValuationItems.length} item${stockValuationItems.length === 1 ? '' : 's'}`,
            valClass: 'text-[#0c2038] dark:text-white',
            path: '/reports?type=STOCK',
          },
          {
            label: 'GST PAYABLE',
            value: formatAmount(gstMatrix.netPayable),
            sub: 'Net tax position',
            valClass:
              gstMatrix.netPayable >= 0
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-[#0c2038] dark:text-white',
            path: '/reports?type=GST',
          },
        ].map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => navigate(kpi.path)}
            className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 truncate">
              {kpi.label}
            </div>
            <div className={`text-[13px] font-mono font-bold tabular-nums mt-0.5 truncate ${kpi.valClass}`}>
              {kpi.value}
            </div>
            <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5">{kpi.sub}</div>
          </button>
        ))}
      </div>

      {/* 5. Main 3-Column Dense MIS Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto xl:overflow-hidden grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200 dark:divide-slate-700">
        {/* LEFT COLUMN (5/12): Monthly Analysis + Trading Head + Day Book */}
        <div className="xl:col-span-5 flex flex-col min-h-0 bg-white dark:bg-slate-900">
          {/* Monthly Analysis Header */}
          <div className="px-3.5 py-1.5 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 shrink-0 bg-slate-50/60 dark:bg-slate-800/40">
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200 shrink-0">
                MONTHLY ANALYSIS
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setAnalysisTab('sales_purchase')}
                  className={`pb-0.5 cursor-pointer font-semibold transition-colors whitespace-nowrap ${
                    analysisTab === 'sales_purchase'
                      ? 'text-[#0c2038] dark:text-white border-b-2 border-[#0c2038] dark:border-teal-400'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Sales / Purchase
                </button>
                <button
                  type="button"
                  onClick={() => setAnalysisTab('receipt_payment')}
                  className={`pb-0.5 cursor-pointer font-semibold transition-colors whitespace-nowrap ${
                    analysisTab === 'receipt_payment'
                      ? 'text-[#0c2038] dark:text-white border-b-2 border-[#0c2038] dark:border-teal-400'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Receipt / Payment
                </button>
              </div>
            </div>
            <div className="hidden sm:flex items-center gap-2.5 text-[10px] font-medium text-slate-500 shrink-0">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 bg-[#0c2038] dark:bg-sky-400 inline-block" />
                {analysisTab === 'sales_purchase' ? 'Sales' : 'Receipts'}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 bg-teal-600 dark:bg-teal-400 inline-block" />
                {analysisTab === 'sales_purchase' ? 'Purchases' : 'Payments'}
              </span>
            </div>
          </div>

          {/* Monthly Chart */}
          <div className="px-2 pt-2 pb-1 h-[126px] shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={monthlySeries}
                margin={{ top: 4, right: 6, left: -16, bottom: 0 }}
                onClick={(state: any) => {
                  const payloadKey = state?.activePayload?.[0]?.payload?.key;
                  if (payloadKey) setSelectedMonthKey(payloadKey);
                }}
              >
                <CartesianGrid strokeDasharray="2 2" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 9, fill: '#64748b' }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${currencySymbol}${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(12,32,56,0.06)' }}
                  formatter={(val: any) => formatAmount(Number(val) || 0)}
                  contentStyle={{ fontSize: 11, borderRadius: 4, borderColor: '#cbd5e1' }}
                />
                <Bar
                  dataKey={analysisTab === 'sales_purchase' ? 'sales' : 'receipts'}
                  name={analysisTab === 'sales_purchase' ? 'Sales' : 'Receipts'}
                  radius={[1, 1, 0, 0]}
                  barSize={10}
                >
                  {monthlySeries.map((entry) => (
                    <Cell
                      key={`s_${entry.key}`}
                      fill={entry.key === activeMonth?.key ? '#0c2038' : '#334e68'}
                    />
                  ))}
                </Bar>
                <Bar
                  dataKey={analysisTab === 'sales_purchase' ? 'purchases' : 'payments'}
                  name={analysisTab === 'sales_purchase' ? 'Purchases' : 'Payments'}
                  radius={[1, 1, 0, 0]}
                  barSize={10}
                >
                  {monthlySeries.map((entry) => (
                    <Cell
                      key={`p_${entry.key}`}
                      fill={entry.key === activeMonth?.key ? '#0f766e' : '#14b8a6'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Selected Month Summary Strip */}
          <div className="px-3.5 py-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] shrink-0">
            <div className="font-mono text-slate-600 dark:text-slate-300 truncate tabular-nums">
              <strong className="text-[#0c2038] dark:text-white">{activeMonth?.label}:</strong>{' '}
              {analysisTab === 'sales_purchase' ? (
                <>
                  Sales <strong className="text-[#0c2038] dark:text-white">{formatAmount(activeMonth?.sales || 0)}</strong> ({activeMonth?.salesCount || 0})
                  <span className="mx-1.5 text-slate-300">|</span>
                  Purchases <strong className="text-[#0c2038] dark:text-white">{formatAmount(activeMonth?.purchases || 0)}</strong> ({activeMonth?.purchasesCount || 0})
                </>
              ) : (
                <>
                  Receipts <strong className="text-[#0c2038] dark:text-white">{formatAmount(activeMonth?.receipts || 0)}</strong> ({activeMonth?.receiptsCount || 0})
                  <span className="mx-1.5 text-slate-300">|</span>
                  Payments <strong className="text-[#0c2038] dark:text-white">{formatAmount(activeMonth?.payments || 0)}</strong> ({activeMonth?.paymentsCount || 0})
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                navigate(
                  analysisTab === 'sales_purchase' ? '/reports?type=SALES_REGISTER' : '/reports?type=CASH_BOOK'
                )
              }
              className="text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
            >
              <span>{analysisTab === 'sales_purchase' ? 'Sales Register' : 'Cash Book'}</span>
              <ChevronRight size={11} />
            </button>
          </div>

          {/* Trading / Flow Head Table */}
          <div className="border-t border-slate-200 dark:border-slate-700 shrink-0">
            <div className="grid grid-cols-12 px-3.5 py-1 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
              <span className="col-span-6">TRADING / FLOW HEAD</span>
              <span className="col-span-4 text-right">AMOUNT ({currencySymbol || 'AMT'})</span>
              <span className="col-span-2 text-right">SHARE</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-[11.5px]">
              {tradingRows.map((row) => (
                <div key={row.head} className="grid grid-cols-12 px-3.5 py-1.5 items-center">
                  <span className="col-span-6 font-medium text-slate-700 dark:text-slate-200 truncate">
                    {row.head}
                  </span>
                  <span className={`col-span-4 text-right font-mono font-semibold tabular-nums ${row.color}`}>
                    {formatAmount(row.amount)}
                  </span>
                  <span className="col-span-2 text-right font-mono text-[10.5px] text-slate-500 tabular-nums">
                    {row.share}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Day Book Section */}
          <div className="flex-1 min-h-0 flex flex-col border-t border-slate-200 dark:border-slate-700">
            <div className="px-3.5 py-1.5 bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200 shrink-0">
                  DAY BOOK ({filteredDayBook.length})
                </span>
                <div className="flex items-center gap-1.5 text-[10.5px]">
                  {(
                    [
                      { id: 'All', label: 'All' },
                      { id: 'Sales', label: 'Sales' },
                      { id: 'Purchase', label: 'Pur' },
                      { id: 'Receipt', label: 'Rec' },
                      { id: 'Payment', label: 'Pay' },
                    ] as { id: DayBookTab; label: string }[]
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDayBookTab(t.id)}
                      className={`px-1 py-0.5 cursor-pointer font-semibold transition-colors ${
                        dayBookTab === t.id
                          ? 'text-[#0c2038] dark:text-white underline underline-offset-4'
                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/reports?type=DAYBOOK')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
              >
                <span>Open Register</span>
                <ChevronRight size={11} />
              </button>
            </div>

            <div className="grid grid-cols-12 px-3.5 py-1 bg-slate-50 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-700 text-[9.5px] font-bold uppercase tracking-wider text-slate-500 shrink-0">
              <span className="col-span-2">DATE</span>
              <span className="col-span-2">TYPE</span>
              <span className="col-span-2">NO.</span>
              <span className="col-span-4">PARTICULARS</span>
              <span className="col-span-2 text-right">AMOUNT</span>
            </div>

            <div className="flex-1 min-h-[120px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
              {filteredDayBook.length === 0 ? (
                <div className="h-full min-h-[110px] flex items-center justify-center text-[11.5px] text-slate-400">
                  No vouchers recorded yet.
                </div>
              ) : (
                filteredDayBook.slice(0, 40).map((v) => {
                  const partyName =
                    v.ledgerName || ledgers.find((l) => l.id === v.ledgerId)?.name || v.narration || v.type;
                  return (
                    <button
                      key={v.id || `${v.type}_${v.voucherNumber}_${v.date}`}
                      type="button"
                      onClick={() => setPreviewVoucher(v)}
                      className="w-full grid grid-cols-12 px-3.5 py-1.5 text-left text-[11.5px] hover:bg-slate-50 dark:hover:bg-slate-800/60 items-center cursor-pointer"
                    >
                      <span className="col-span-2 font-mono text-[10.5px] text-slate-500 tabular-nums truncate">
                        {formatShortDate(v.date)}
                      </span>
                      <span className="col-span-2 font-semibold text-[#0c2038] dark:text-sky-300 truncate text-[10.5px]">
                        {v.type}
                      </span>
                      <span className="col-span-2 font-mono text-[10.5px] text-slate-500 truncate">
                        {v.voucherNumber || '—'}
                      </span>
                      <span className="col-span-4 text-slate-700 dark:text-slate-200 truncate pr-2">
                        {partyName}
                      </span>
                      <span className="col-span-2 text-right font-mono font-semibold text-[#0c2038] dark:text-white tabular-nums truncate">
                        {formatAmount(Number(v.totalAmount || v.amount) || 0)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-3.5 py-1.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between text-[11px] shrink-0">
              <span className="text-slate-500 font-mono tabular-nums">
                {postingVouchers.length} posting entr{postingVouchers.length === 1 ? 'y' : 'ies'} in period
              </span>
              <button
                type="button"
                onClick={() => navigate('/vouchers')}
                className="text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>View All Vouchers</span>
                <ChevronRight size={11} />
              </button>
            </div>
          </div>
        </div>

        {/* CENTER COLUMN (4/12): Outstandings + Cash & Bank + GST Tax Matrix */}
        <div className="xl:col-span-4 flex flex-col min-h-0 bg-white dark:bg-slate-900">
          {/* Outstandings */}
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-3.5 py-1.5 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                  OUTSTANDINGS
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setOutstandingTab('rec')}
                    className={`pb-0.5 cursor-pointer font-semibold transition-colors whitespace-nowrap ${
                      outstandingTab === 'rec'
                        ? 'text-[#0c2038] dark:text-white border-b-2 border-[#0c2038] dark:border-teal-400'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    Rec ({receivablesList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutstandingTab('pay')}
                    className={`pb-0.5 cursor-pointer font-semibold transition-colors whitespace-nowrap ${
                      outstandingTab === 'pay'
                        ? 'text-[#0c2038] dark:text-white border-b-2 border-[#0c2038] dark:border-teal-400'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    Pay ({payablesList.length})
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/reports?type=OUTSTANDING')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
              >
                <span>Ageing</span>
                <ChevronRight size={11} />
              </button>
            </div>

            <div className="grid grid-cols-12 px-3.5 py-1 bg-slate-50 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-700 text-[9.5px] font-bold uppercase tracking-wider text-slate-500 shrink-0">
              <span className="col-span-2">DATE</span>
              <span className="col-span-5">PARTY</span>
              <span className="col-span-2 text-right">AGE</span>
              <span className="col-span-3 text-right">PENDING</span>
            </div>

            <div className="flex-1 min-h-[120px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
              {activeOutstandings.length === 0 ? (
                <div className="h-full min-h-[120px] flex items-center justify-center text-[11.5px] text-slate-400">
                  {outstandingTab === 'rec' ? 'No pending receivables.' : 'No pending payables.'}
                </div>
              ) : (
                activeOutstandings.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() =>
                      navigate(`/reports?type=LEDGER&ledgerId=${encodeURIComponent(row.id)}`)
                    }
                    className="w-full grid grid-cols-12 px-3.5 py-1.5 text-left text-[11.5px] hover:bg-slate-50 dark:hover:bg-slate-800/60 items-center cursor-pointer"
                  >
                    <span className="col-span-2 font-mono text-[10.5px] text-slate-500 tabular-nums truncate">
                      {formatShortDate(row.date)}
                    </span>
                    <span className="col-span-5 font-medium text-slate-800 dark:text-slate-100 truncate pr-2">
                      {row.name}
                    </span>
                    <span className="col-span-2 text-right font-mono text-[10.5px] text-slate-500 tabular-nums">
                      {row.date ? `${row.ageDays}d` : 'OB'}
                    </span>
                    <span className="col-span-3 text-right font-mono font-semibold text-[#0c2038] dark:text-white tabular-nums">
                      {formatAmount(row.pending)}
                    </span>
                  </button>
                ))
              )}
            </div>

            <div className="px-3.5 py-1.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between text-[11.5px] font-bold shrink-0">
              <span className="text-[#0c2038] dark:text-slate-100">
                Total {outstandingTab === 'rec' ? 'Receivable' : 'Payable'} ({activeOutstandings.length})
              </span>
              <span className="font-mono tabular-nums text-[#0c2038] dark:text-white">
                {formatAmount(activeOutstandingTotal)}
              </span>
            </div>
          </div>

          {/* Cash & Bank Balances */}
          <div className="border-t border-slate-200 dark:border-slate-700 shrink-0">
            <div className="px-3.5 py-1.5 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                CASH &amp; BANK BALANCES
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=BANK_BOOK')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Cash/Bank Book</span>
                <ChevronRight size={11} />
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[116px] overflow-y-auto custom-scrollbar">
              {cashAndBankAccounts.length === 0 ? (
                <div className="px-3.5 py-3 text-[11.5px] text-slate-400 text-center">
                  No cash or bank ledgers configured.
                </div>
              ) : (
                cashAndBankAccounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() =>
                      navigate(`/reports?type=LEDGER&ledgerId=${encodeURIComponent(acc.id)}`)
                    }
                    className="w-full px-3.5 py-1.5 flex items-center justify-between text-[11.5px] hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-100 truncate pr-2">
                      {acc.name}
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-[10.5px] text-slate-400 hidden sm:inline">{acc.group}</span>
                      <span className="font-mono font-semibold text-[#0c2038] dark:text-white tabular-nums min-w-[78px] text-right">
                        {formatAmount(acc.balance)}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="px-3.5 py-1.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between text-[11.5px] font-bold">
              <span className="text-[#0c2038] dark:text-slate-100">
                Total Liquidity ({cashAndBankAccounts.length} a/c)
              </span>
              <span className="font-mono tabular-nums text-[#0c2038] dark:text-white">
                {formatAmount(cashBankTotal)}
              </span>
            </div>
          </div>

          {/* GST Tax Matrix (GSTR-3B) */}
          <div className="border-t border-slate-200 dark:border-slate-700 shrink-0">
            <div className="px-3.5 py-1.5 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                GST TAX MATRIX (GSTR-3B)
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=GST')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Open GST</span>
                <ChevronRight size={11} />
              </button>
            </div>

            <div className="grid grid-cols-12 px-3.5 py-1 bg-slate-50 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-700 text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
              <span className="col-span-3">HEAD</span>
              <span className="col-span-3 text-right">OUTPUT</span>
              <span className="col-span-3 text-right">INPUT ITC</span>
              <span className="col-span-3 text-right">NET</span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-[11.5px]">
              {gstMatrix.rows.map((row) => (
                <div key={row.head} className="grid grid-cols-12 px-3.5 py-1.5 items-center">
                  <span className="col-span-3 font-semibold text-[#0c2038] dark:text-slate-200">{row.head}</span>
                  <span className="col-span-3 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    {formatAmount(row.output)}
                  </span>
                  <span className="col-span-3 text-right font-mono text-teal-700 dark:text-teal-400 tabular-nums">
                    {formatAmount(row.input)}
                  </span>
                  <span className="col-span-3 text-right font-mono font-semibold text-[#0c2038] dark:text-white tabular-nums">
                    {formatAmount(row.net)}
                  </span>
                </div>
              ))}
            </div>

            <div className="px-3.5 py-1.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between text-[11.5px] font-bold">
              <span className="text-[#0c2038] dark:text-slate-100">
                Net GST Payable{' '}
                <span className="font-mono font-normal text-slate-500 text-[10.5px]">
                  ({gstMatrix.b2bCount} B2B · {gstMatrix.b2cCount} B2C)
                </span>
              </span>
              <span
                className={`font-mono tabular-nums ${
                  gstMatrix.netPayable >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-[#0c2038] dark:text-white'
                }`}
              >
                {formatAmount(gstMatrix.netPayable)}
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (3/12): Ratios + Stock Valuation + Statements + Quick Links */}
        <div className="xl:col-span-3 flex flex-col min-h-0 bg-white dark:bg-slate-900">
          {/* Financial Ratios */}
          <div className="shrink-0">
            <div className="px-3.5 py-1.5 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                FINANCIAL RATIOS
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=RATIO_ANALYSIS')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Ratio Sheet</span>
                <ChevronRight size={11} />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-[11.5px]">
              {[
                { label: 'Net GST Payable', value: formatAmount(gstMatrix.netPayable), highlight: false },
                { label: 'Closing Stock Value', value: formatAmount(summary.closingStockValue), highlight: false },
                { label: 'Working Capital', value: formatAmount(ratios.workingCapital), highlight: false },
                { label: 'Gross Profit Margin', value: `${ratios.grossMargin.toFixed(1)}%`, highlight: false },
                { label: 'Net Profit Margin', value: `${ratios.netMargin.toFixed(1)}%`, highlight: true },
                { label: 'Current Ratio', value: `${ratios.currentRatio.toFixed(2)} : 1`, highlight: false },
                { label: 'Quick Ratio', value: `${ratios.quickRatio.toFixed(2)} : 1`, highlight: false },
                { label: 'Debt / Equity', value: `${ratios.debtEquity.toFixed(2)} : 1`, highlight: false },
              ].map((r) => (
                <div key={r.label} className="px-3.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300 truncate">{r.label}</span>
                  <span
                    className={`font-mono font-bold tabular-nums shrink-0 ${
                      r.highlight
                        ? 'text-teal-700 dark:text-teal-400'
                        : 'text-[#0c2038] dark:text-white'
                    }`}
                  >
                    {r.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Stock Valuation */}
          <div className="border-t border-slate-200 dark:border-slate-700 shrink-0">
            <div className="px-3.5 py-1.5 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                STOCK VALUATION
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=STOCK')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Summary</span>
                <ChevronRight size={11} />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[88px] overflow-y-auto custom-scrollbar text-[11.5px]">
              {stockValuationItems.length === 0 ? (
                <div className="px-3.5 py-3 text-slate-400 text-center">No valued stock items.</div>
              ) : (
                stockValuationItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate('/inventory')}
                    className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer text-left"
                  >
                    <span className="text-slate-700 dark:text-slate-200 truncate">{item.name}</span>
                    <span className="font-mono font-bold text-[#0c2038] dark:text-white tabular-nums shrink-0">
                      {formatAmount(item.value)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Statements & Statutory */}
          <div className="flex-1 min-h-0 flex flex-col border-t border-slate-200 dark:border-slate-700">
            <div className="px-3.5 py-1.5 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between shrink-0">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                STATEMENTS &amp; STATUTORY
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports')}
                className="text-[10.5px] text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>All Reports</span>
                <ChevronRight size={11} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-[11.5px] custom-scrollbar">
              {[
                { label: 'Trial Balance', path: '/reports?type=TRIAL_BALANCE' },
                { label: 'Profit & Loss Statement', path: '/reports?type=PL' },
                { label: 'Balance Sheet', path: '/reports?type=BS' },
                { label: 'Transaction Day Book', path: '/reports?type=DAYBOOK' },
                { label: 'GSTR-3B / GSTR-1 Summary', path: '/reports?type=GST' },
                { label: 'Outstanding Ageing', path: '/reports?type=OUTSTANDING' },
                { label: 'Stock Summary', path: '/reports?type=STOCK' },
              ].map((st) => (
                <button
                  key={st.label}
                  type="button"
                  onClick={() => navigate(st.path)}
                  className="w-full px-3.5 py-1.5 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer text-left"
                >
                  <span className="text-slate-700 dark:text-slate-200 truncate">{st.label}</span>
                  <span className="text-[10.5px] font-semibold text-teal-700 dark:text-teal-400 inline-flex items-center gap-0.5 shrink-0">
                    Open <ChevronRight size={11} />
                  </span>
                </button>
              ))}
            </div>

            {/* Bottom 2x2 Quick Links Grid */}
            <div className="grid grid-cols-2 border-t border-slate-200 dark:border-slate-700 divide-x divide-slate-200 dark:divide-slate-700 shrink-0 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => navigate('/reports?type=GST')}
                className="px-3 py-1.5 text-left text-[#0c2038] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-200 dark:border-slate-700 cursor-pointer truncate"
              >
                GST &amp; E-Invoice
              </button>
              <button
                type="button"
                onClick={() => navigate('/payroll')}
                className="px-3 py-1.5 text-left text-[#0c2038] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-200 dark:border-slate-700 cursor-pointer truncate"
              >
                Payroll / TDS / PF
              </button>
              <button
                type="button"
                onClick={() => navigate('/reports?type=STOCK_MOVEMENT')}
                className="px-3 py-1.5 text-left text-[#0c2038] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer truncate"
              >
                Stock Ageing / SO-PO
              </button>
              <button
                type="button"
                onClick={() => navigate('/budgets')}
                className="px-3 py-1.5 text-left text-[#0c2038] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer truncate"
              >
                Scenario / Group Co.
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 6. Bottom Session & Hotkey Status Bar */}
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

      {/* Payment Reminders Modal */}
      {isRemindersModalOpen && (
        <PaymentRemindersModal
          isOpen={isRemindersModalOpen}
          onClose={() => setIsRemindersModalOpen(false)}
          company={activeCompany}
          ledgers={ledgers}
          vouchers={vouchers}
          initialMode="RECEIVABLES"
        />
      )}

      {/* Voucher Print Preview Modal */}
      {previewVoucher && (
        <div
          data-global-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-md shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-[#0c2038] text-white px-4 py-2 flex items-center justify-between shrink-0">
              <span className="text-xs font-bold uppercase tracking-wider">
                {previewVoucher.type} · {previewVoucher.voucherNumber || 'Voucher'}
              </span>
              <button
                type="button"
                onClick={() => setPreviewVoucher(null)}
                className="p-1 rounded hover:bg-white/15 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 bg-slate-50">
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
