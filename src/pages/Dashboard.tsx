import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, differenceInCalendarDays, parseISO } from 'date-fns';
import {
  Building2,
  Menu,
  LayoutGrid,
  Sliders,
  Settings as SettingsIcon,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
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

type DayBookTab = 'All' | 'Sales' | 'Purchase' | 'Receipt' | 'Payment';
type ChartTab = 'sp' | 'rp';
type OutstandingsTab = 'rec' | 'pay';

function parseStartYear(financialYear?: string): number {
  const fy = (financialYear || '').trim();
  const match = fy.match(/^(\d{4})/);
  if (match) return parseInt(match[1], 10);
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

function formatDmyDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return format(parseISO(iso), 'dd-MM-yyyy');
  } catch {
    return iso;
  }
}

function formatLongWorkingDate(iso?: string): string {
  if (!iso) return format(new Date(), 'EEEE, dd-MM-yyyy');
  try {
    return format(parseISO(iso), 'EEEE, dd-MM-yyyy');
  } catch {
    return iso;
  }
}

function extractYearMonth(dateStr?: string): string | null {
  const s = (dateStr || '').trim();
  if (!s) return null;
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}`;
  }
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}`;
  }
  return null;
}

function getFyStartYearFromYm(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  return m >= 4 ? y : y - 1;
}

const VOUCHER_TYPE_COLOR: Record<string, string> = {
  Sales: 'text-[#0c2038] dark:text-sky-300 font-bold',
  Purchase: 'text-[#0c2038] dark:text-indigo-300 font-bold',
  Payment: 'text-amber-700 dark:text-amber-400 font-semibold',
  Receipt: 'text-emerald-700 dark:text-emerald-400 font-semibold',
  Journal: 'text-teal-700 dark:text-teal-400 font-semibold',
  Contra: 'text-slate-600 dark:text-slate-300 font-semibold',
};

export default function Dashboard() {
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const { workingDate } = useWorkingDate();

  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [godowns, setGodowns] = useState<any[]>([]);

  const [chartTab, setChartTab] = useState<ChartTab>('sp');
  const [dayBookTab, setDayBookTab] = useState<DayBookTab>('All');
  const [outTab, setOutTab] = useState<OutstandingsTab>('rec');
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

  const fyStartStr = `01-04-${startYear}`;
  const fyEndStr = `31-03-${startYear + 1}`;

  // Live Firestore / SQLite / Demo data subscriptions (strictly preserved)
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

  // Core double-entry financial summary (strictly preserved)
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

  const latestVoucherDate = postingVouchers[0]?.date ? formatDmyDate(postingVouchers[0].date) : formatDmyDate(workingDate);

  // Cash & Bank Ledgers + Totals
  const { cashCount, bankCount, cashBalance, bankBalance, cashBankLedgers } = useMemo(() => {
    let cash = 0;
    let cCount = 0;
    let bank = 0;
    let bCount = 0;
    const rows: { id: string; name: string; groupLabel: string; balance: number }[] = [];

    ledgers.forEach((l) => {
      const g = (l.group || '').trim().toLowerCase();
      const n = (l.name || '').trim().toLowerCase();
      const bal = Number(ledgerBalances[l.id!]) || 0;

      if (g === 'cash-in-hand' || g === 'cash in hand' || n === 'cash' || n === 'cash a/c') {
        cash += bal;
        cCount += 1;
        rows.push({
          id: l.id || l.name,
          name: l.name,
          groupLabel: l.group || 'Cash-in-Hand',
          balance: bal,
        });
      } else if (
        g === 'bank accounts' ||
        g === 'bank account' ||
        g === 'bank od a/c' ||
        g === 'bank occ a/c'
      ) {
        bank += bal;
        bCount += 1;
        rows.push({
          id: l.id || l.name,
          name: l.name,
          groupLabel: l.group || 'Bank Accounts',
          balance: bal,
        });
      }
    });

    return {
      cashCount: cCount,
      bankCount: bCount,
      cashBalance: cash,
      bankBalance: bank,
      cashBankLedgers: rows,
    };
  }, [ledgers, ledgerBalances]);

  const totalCashAndBank = cashBalance + bankBalance;

  // Receivables & Payables with Ageing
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

  // GST Tax Matrix (GSTR-3B)
  const gstMatrix = useMemo(() => {
    let cgstOut = 0;
    let cgstIn = 0;
    let sgstOut = 0;
    let sgstIn = 0;
    let igstOut = 0;
    let igstIn = 0;
    let b2bCount = 0;
    let b2cCount = 0;

    postingVouchers.forEach((v) => {
      const c = Number(v.cgst) || 0;
      const s = (Number(v.sgst) || 0) + (Number(v.utgst) || 0);
      const i = Number(v.igst) || 0;
      if (v.type === 'Sales') {
        cgstOut += c;
        sgstOut += s;
        igstOut += i;
        const party = ledgers.find((l) => l.id === v.ledgerId);
        if ((party?.gstNumber || '').trim()) b2bCount += 1;
        else b2cCount += 1;
      } else if (v.type === 'Credit Note' || v.type === 'Sales Return') {
        cgstOut -= c;
        sgstOut -= s;
        igstOut -= i;
      } else if (v.type === 'Purchase') {
        cgstIn += c;
        sgstIn += s;
        igstIn += i;
      } else if (v.type === 'Debit Note' || v.type === 'Purchase Return') {
        cgstIn -= c;
        sgstIn -= s;
        igstIn -= i;
      }
    });

    const rows = [
      { head: 'CGST', output: cgstOut, input: cgstIn, net: cgstOut - cgstIn },
      { head: 'SGST', output: sgstOut, input: sgstIn, net: sgstOut - sgstIn },
      { head: 'IGST', output: igstOut, input: igstIn, net: igstOut - igstIn },
    ];
    const netTotal = rows.reduce((acc, r) => acc + r.net, 0);
    return { rows, netTotal, b2bCount, b2cCount };
  }, [postingVouchers, ledgers]);

  // Financial Ratios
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

  // Stock Valuation Top Items
  const topStockItems = useMemo(() => {
    return products
      .map((p) => {
        const qty = p.id && summary.productStocks[p.id] !== undefined ? summary.productStocks[p.id] : p.stockQuantity || 0;
        const value = qty * (Number(p.purchasePrice) || 0);
        return {
          id: p.id || p.name,
          name: p.name,
          qty,
          value,
        };
      })
      .filter((item) => item.value > 0 || item.qty > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 4);
  }, [products, summary.productStocks]);

  // Books Balanced & Overdue Count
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

  // Monthly Analysis Chart Series (Sales/Purchase + Receipt/Payment, auto-FY fallback)
  const { monthlySeries, activeMonthSummary, hasSpData, hasRpData } = useMemo(() => {
    const buildBuckets = (fyStart: number) => {
      const y2 = String(fyStart).slice(-2);
      const y2Next = String(fyStart + 1).slice(-2);
      const defs = [
        { label: `Apr ${y2}`, key: `${fyStart}-04` },
        { label: `May ${y2}`, key: `${fyStart}-05` },
        { label: `Jun ${y2}`, key: `${fyStart}-06` },
        { label: `Jul ${y2}`, key: `${fyStart}-07` },
        { label: `Aug ${y2}`, key: `${fyStart}-08` },
        { label: `Sep ${y2}`, key: `${fyStart}-09` },
        { label: `Oct ${y2}`, key: `${fyStart}-10` },
        { label: `Nov ${y2}`, key: `${fyStart}-11` },
        { label: `Dec ${y2}`, key: `${fyStart}-12` },
        { label: `Jan ${y2Next}`, key: `${fyStart + 1}-01` },
        { label: `Feb ${y2Next}`, key: `${fyStart + 1}-02` },
        { label: `Mar ${y2Next}`, key: `${fyStart + 1}-03` },
      ];

      const buckets = defs.map((d) => ({
        ...d,
        sales: 0,
        salesCount: 0,
        purchases: 0,
        purchaseCount: 0,
        receipts: 0,
        receiptCount: 0,
        payments: 0,
        paymentCount: 0,
      }));

      const byKey = new Map(buckets.map((b) => [b.key, b]));

      postingVouchers.forEach((v) => {
        const ym = extractYearMonth(v.date);
        if (!ym) return;
        const b = byKey.get(ym);
        if (!b) return;
        const amt = Math.abs(Number(v.totalAmount || v.amount) || 0);
        if (v.type === 'Sales') {
          b.sales += amt;
          b.salesCount += 1;
        } else if (v.type === 'Credit Note' || v.type === 'Sales Return') {
          b.sales = Math.max(0, b.sales - amt);
        } else if (v.type === 'Purchase') {
          b.purchases += amt;
          b.purchaseCount += 1;
        } else if (v.type === 'Debit Note' || v.type === 'Purchase Return') {
          b.purchases = Math.max(0, b.purchases - amt);
        } else if (v.type === 'Receipt') {
          b.receipts += amt;
          b.receiptCount += 1;
        } else if (v.type === 'Payment') {
          b.payments += amt;
          b.paymentCount += 1;
        }
      });

      return buckets;
    };

    const hasAny = (rows: ReturnType<typeof buildBuckets>) =>
      rows.some((r) => r.sales > 0 || r.purchases > 0 || r.receipts > 0 || r.payments > 0);

    let buckets = buildBuckets(startYear);
    if (!hasAny(buckets) && postingVouchers.length > 0) {
      const years = new Set<number>();
      postingVouchers.forEach((v) => {
        const ym = extractYearMonth(v.date);
        if (ym) years.add(getFyStartYearFromYm(ym));
      });
      const sortedYears = Array.from(years).sort((a, b) => b - a);
      for (const y of sortedYears) {
        const candidate = buildBuckets(y);
        if (hasAny(candidate)) {
          buckets = candidate;
          break;
        }
      }
    }

    const activeRow =
      [...buckets].reverse().find((b) =>
        chartTab === 'sp' ? b.sales > 0 || b.purchases > 0 : b.receipts > 0 || b.payments > 0
      ) || buckets[buckets.length - 1];

    return {
      monthlySeries: buckets,
      activeMonthSummary: activeRow,
      hasSpData: buckets.some((b) => b.sales > 0 || b.purchases > 0),
      hasRpData: buckets.some((b) => b.receipts > 0 || b.payments > 0),
    };
  }, [postingVouchers, startYear, chartTab]);

  // Day Book Filtered Rows
  const dayBookRows = useMemo(() => {
    return postingVouchers
      .filter((v) => (dayBookTab === 'All' ? true : v.type === dayBookTab))
      .slice(0, 10);
  }, [postingVouchers, dayBookTab]);

  // Trading / Flow Head rows
  const tradingBase = Math.max(summary.salesTotal, summary.purchaseTotal, 1);
  const tradingRows = [
    { label: 'Sales Accounts', amount: summary.salesTotal, share: Math.round((summary.salesTotal / tradingBase) * 100), cls: 'text-slate-900 dark:text-white' },
    { label: 'Purchase Accounts', amount: summary.purchaseTotal, share: Math.round((summary.purchaseTotal / tradingBase) * 100), cls: 'text-slate-900 dark:text-white' },
    {
      label: 'Gross Profit (c/f)',
      amount: summary.grossProfit,
      share: Math.round((Math.abs(summary.grossProfit) / tradingBase) * 100),
      cls: summary.grossProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold',
    },
    {
      label: 'Net Profit',
      amount: summary.netProfit,
      share: Math.round((Math.abs(summary.netProfit) / tradingBase) * 100),
      cls: summary.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold',
    },
  ];

  const compactAxis = (v: number) => {
    const abs = Math.abs(v);
    if (abs >= 10000000) return `${currencySymbol}${(v / 10000000).toFixed(0)}Cr`;
    if (abs >= 100000) return `${currencySymbol}${(v / 100000).toFixed(0)}L`;
    if (abs >= 1000) return `${currencySymbol}${(v / 1000).toFixed(0)}k`;
    return `${currencySymbol}${v}`;
  };

  if (!activeCompany) {
    return (
      <div className="min-h-[60vh] m-6 flex flex-col items-center justify-center bg-white dark:bg-[#0f1f33] border border-slate-200 dark:border-slate-800 rounded-lg p-8 space-y-4">
        <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[#0c2038] dark:text-teal-400">
          <Building2 size={24} />
        </div>
        <div className="text-center max-w-sm">
          <h2 className="text-sm font-bold text-[#0c2038] dark:text-white">No Active Company Selected</h2>
          <p className="text-xs text-slate-500 mt-1">
            Create or select a company to open the MIS Financial Dashboard.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/company')}
          className="px-4 py-2 rounded bg-[#0c2038] hover:bg-[#163357] text-white text-xs font-semibold cursor-pointer"
        >
          Open Companies Hub
        </button>
      </div>
    );
  }

  const activeOutRows = outTab === 'rec' ? receivablesList : payablesList;
  const activeOutTotal = outTab === 'rec' ? totalReceivables : totalPayables;
  const hasChartData = chartTab === 'sp' ? hasSpData : hasRpData;

  return (
    <div className="min-h-full flex flex-col bg-[#f1f5f9] dark:bg-[#07111e] text-slate-900 dark:text-slate-100 text-[12px] select-none sm:select-auto">
      {/* 1. Classic Sub-Toolbar: Smart Desk / Dashboard / Company + Company Summary + Period + F11/F12 */}
      <div className="bg-white dark:bg-[#0f1f33] border-b border-slate-300 dark:border-slate-800 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => navigate('/gateway')}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white dark:bg-[#0f1f33] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold cursor-pointer border-r border-slate-300 dark:border-slate-700"
            >
              <Menu size={11} />
              <span>Smart Desk</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#0c2038] text-white text-[11px] font-bold cursor-pointer border-r border-slate-300 dark:border-slate-700"
            >
              <LayoutGrid size={11} />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/company')}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white dark:bg-[#0f1f33] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
            >
              <Building2 size={11} />
              <span>Company</span>
            </button>
          </div>

          <div className="flex items-center gap-2 min-w-0 truncate">
            <span className="font-bold text-[12.5px] text-[#0c2038] dark:text-white truncate">
              {activeCompany.name}
            </span>
            <span className="hidden md:inline text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {postingVouchers.length} vouchers · {ledgers.length} ledgers · Last: {latestVoucherDate}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 text-[11px]">
          <span className="hidden lg:inline text-slate-500 dark:text-slate-400">
            Date: <strong className="text-[#0c2038] dark:text-white">{formatLongWorkingDate(workingDate)}</strong>
            <span className="mx-2 text-slate-300 dark:text-slate-700">|</span>
            Period: <strong className="font-mono text-[#0c2038] dark:text-white">{fyStartStr} – {fyEndStr}</strong>
          </span>
          <button
            type="button"
            onClick={() => navigate('/settings?tab=features')}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-200 font-semibold cursor-pointer"
          >
            <Sliders size={11} />
            <span>F11 Features</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/settings?tab=configure')}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-200 font-semibold cursor-pointer"
          >
            <SettingsIcon size={11} />
            <span>F12 Configure</span>
          </button>
        </div>
      </div>

      {/* 2. Dark Navy MIS Header Strip */}
      <div className="bg-[#0c2038] text-white px-3.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 min-w-0 font-bold tracking-wide truncate">
          <span className="text-amber-400 font-extrabold">MIS</span>
          <span className="text-slate-400">|</span>
          <span className="truncate uppercase">FINANCIAL DASHBOARD — {activeCompany.name}</span>
        </div>
        <span className="font-mono text-sky-200 shrink-0 hidden sm:inline">
          {fyStartStr} to {fyEndStr}
        </span>
      </div>

      {/* 3. Quick Entry Strip + Audit Watch Alert */}
      <div className="bg-white dark:bg-[#0f1f33] border-b border-slate-300 dark:border-slate-800 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            QUICK ENTRY
          </span>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry', ts: Date.now() } })}
            className="px-2.5 py-1 rounded bg-[#0c2038] hover:bg-[#163357] text-white text-[11px] font-bold cursor-pointer"
          >
            F8 Sales
          </button>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Purchase', viewMode: 'entry', ts: Date.now() } })}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
          >
            F9 Purchase
          </button>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Receipt', viewMode: 'entry', ts: Date.now() } })}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
          >
            F6 Receipt
          </button>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Payment', viewMode: 'entry', ts: Date.now() } })}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
          >
            F5 Payment
          </button>
          <button
            type="button"
            onClick={() => navigate('/vouchers', { state: { defaultType: 'Journal', viewMode: 'entry', ts: Date.now() } })}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
          >
            F7 Journal
          </button>
          <button
            type="button"
            onClick={() => navigate('/ledgers?action=create')}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
          >
            Alt+M Multi-Ledger
          </button>
        </div>

        <button
          type="button"
          onClick={() =>
            booksStatus.overdueCount > 0
              ? setIsRemindersModalOpen(true)
              : navigate('/reports?type=TRIAL_BALANCE')
          }
          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer ${
            booksStatus.overdueCount > 0
              ? 'text-amber-700 dark:text-amber-400 hover:underline'
              : booksStatus.isBalanced
              ? 'text-emerald-700 dark:text-emerald-400 hover:underline'
              : 'text-rose-600 dark:text-rose-400 hover:underline'
          }`}
        >
          {booksStatus.overdueCount > 0 ? (
            <>
              <AlertTriangle size={13} className="text-amber-600" />
              <span>Audit Watch:</span>
              <strong className="text-rose-600 dark:text-rose-400">
                {booksStatus.overdueCount} overdue receivable{booksStatus.overdueCount > 1 ? 's' : ''} (&gt;30d)
              </strong>
            </>
          ) : !booksStatus.isBalanced ? (
            <>
              <AlertTriangle size={13} />
              <span>TB Difference: {formatAmount(booksStatus.tbDiff)}</span>
            </>
          ) : (
            <>
              <CheckCircle2 size={13} />
              <span>Audit Watch: Books Balanced</span>
            </>
          )}
        </button>
      </div>

      {/* 4. 8-Column Horizontal KPI Summary Strip */}
      <div className="bg-white dark:bg-[#0f1f33] border-b border-slate-300 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 divide-x divide-y xl:divide-y-0 divide-slate-200 dark:divide-slate-800">
        <button
          type="button"
          onClick={() => navigate('/reports?type=SALES_REGISTER')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">TOTAL SALES</div>
          <div className="text-[14px] font-extrabold font-mono tabular-nums text-[#0c2038] dark:text-white mt-0.5">
            {formatAmount(summary.salesTotal)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">{salesVouchers.length} invoices</div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=PURCHASE_REGISTER')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">TOTAL PURCHASES</div>
          <div className="text-[14px] font-extrabold font-mono tabular-nums text-[#0c2038] dark:text-white mt-0.5">
            {formatAmount(summary.purchaseTotal)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">{purchaseVouchers.length} bills</div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=CASH_BOOK')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">CASH &amp; BANK</div>
          <div className="text-[14px] font-extrabold font-mono tabular-nums text-[#0c2038] dark:text-teal-300 mt-0.5">
            {formatAmount(Math.abs(totalCashAndBank))} {totalCashAndBank >= 0 ? 'Dr' : 'Cr'}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">
            {cashCount} cash · {bankCount} bank
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=PL')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">NET PROFIT</div>
          <div
            className={`text-[14px] font-extrabold font-mono tabular-nums mt-0.5 ${
              summary.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatAmount(summary.netProfit)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">Margin {ratios.netMargin.toFixed(1)}%</div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=OUTSTANDING&sub=RECEIVABLES')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">RECEIVABLES</div>
          <div
            className={`text-[14px] font-extrabold font-mono tabular-nums mt-0.5 ${
              totalReceivables > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-[#0c2038] dark:text-white'
            }`}
          >
            {formatAmount(totalReceivables)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">
            {booksStatus.overdueCount > 0 ? `${booksStatus.overdueCount} overdue >30d` : `${receivablesList.length} pending`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=OUTSTANDING&sub=PAYABLES')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">PAYABLES</div>
          <div className="text-[14px] font-extrabold font-mono tabular-nums text-[#0c2038] dark:text-white mt-0.5">
            {formatAmount(totalPayables)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">{payablesList.length} pending</div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=STOCK')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">CLOSING STOCK</div>
          <div className="text-[14px] font-extrabold font-mono tabular-nums text-[#0c2038] dark:text-white mt-0.5">
            {formatAmount(summary.closingStockValue)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">{products.length} items</div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/reports?type=GST')}
          className="px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {gstMatrix.netTotal <= 0 ? 'EXCESS GST ITC' : 'NET GST PAYABLE'}
          </div>
          <div className="text-[14px] font-extrabold font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
            {formatAmount(Math.abs(gstMatrix.netTotal))}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-0.5">Net tax position</div>
        </button>
      </div>

      {/* 5. Main 3-Column Sharp MIS Matrix */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-[#0f1f33] border-b border-slate-300 dark:border-slate-800">
        {/* LEFT COLUMN: MONTHLY ANALYSIS + TRADING / FLOW HEAD + DAY BOOK */}
        <div className="lg:col-span-5 lg:border-r border-slate-300 dark:border-slate-800 flex flex-col min-w-0">
          {/* Monthly Analysis Section */}
          <div className="border-b border-slate-300 dark:border-slate-800">
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                  MONTHLY ANALYSIS
                </span>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setChartTab('sp')}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-bold cursor-pointer ${
                      chartTab === 'sp'
                        ? 'bg-[#0c2038] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    Sales / Purchase
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartTab('rp')}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-bold cursor-pointer ${
                      chartTab === 'rp'
                        ? 'bg-[#0c2038] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    Receipt / Payment
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 bg-[#0c2038] dark:bg-sky-400 inline-block" />
                  {chartTab === 'sp' ? 'Sales' : 'Receipts'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 bg-[#0f766e] dark:bg-teal-400 inline-block" />
                  {chartTab === 'sp' ? 'Purchases' : 'Payments'}
                </span>
              </div>
            </div>

            <div className="px-2.5 pt-2 pb-1 h-[126px] w-full min-w-0">
              <ResponsiveContainer width="100%" height={116} minWidth={0} initialDimension={{ width: 460, height: 116 }}>
                <BarChart data={monthlySeries} margin={{ top: 6, right: 6, left: -8, bottom: 0 }} barGap={1}>
                  <CartesianGrid strokeDasharray="2 2" vertical={false} stroke="#cbd5e1" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 9.5, fill: '#64748b' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={false}
                    interval={0}
                  />
                  <YAxis
                    tick={{ fontSize: 9.5, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={compactAxis}
                    width={44}
                    domain={hasChartData ? [0, 'auto'] : [0, 1000]}
                  />
                  <Tooltip
                    formatter={(value: any) => formatAmount(Number(value) || 0)}
                    contentStyle={{
                      borderRadius: 4,
                      borderColor: '#cbd5e1',
                      fontSize: 11,
                      padding: '6px 8px',
                    }}
                  />
                  <Bar
                    dataKey={chartTab === 'sp' ? 'sales' : 'receipts'}
                    name={chartTab === 'sp' ? 'Sales' : 'Receipts'}
                    fill="#0c2038"
                    maxBarSize={12}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey={chartTab === 'sp' ? 'purchases' : 'payments'}
                    name={chartTab === 'sp' ? 'Purchases' : 'Payments'}
                    fill="#0f766e"
                    maxBarSize={12}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] bg-white dark:bg-[#0f1f33]">
              <div className="truncate font-mono">
                <strong className="font-sans text-[#0c2038] dark:text-white">{activeMonthSummary.label}:</strong>{' '}
                {chartTab === 'sp' ? (
                  <>
                    <span className="text-slate-600 dark:text-slate-300">Sales</span>{' '}
                    <strong className="text-[#0c2038] dark:text-white">{formatAmount(activeMonthSummary.sales)}</strong>{' '}
                    <span className="text-slate-400">({activeMonthSummary.salesCount})</span>
                    <span className="mx-1.5 text-slate-300">|</span>
                    <span className="text-slate-600 dark:text-slate-300">Purchases</span>{' '}
                    <strong className="text-[#0c2038] dark:text-white">{formatAmount(activeMonthSummary.purchases)}</strong>{' '}
                    <span className="text-slate-400">({activeMonthSummary.purchaseCount})</span>
                  </>
                ) : (
                  <>
                    <span className="text-slate-600 dark:text-slate-300">Receipts</span>{' '}
                    <strong className="text-emerald-700 dark:text-emerald-400">{formatAmount(activeMonthSummary.receipts)}</strong>{' '}
                    <span className="text-slate-400">({activeMonthSummary.receiptCount})</span>
                    <span className="mx-1.5 text-slate-300">|</span>
                    <span className="text-slate-600 dark:text-slate-300">Payments</span>{' '}
                    <strong className="text-amber-700 dark:text-amber-400">{formatAmount(activeMonthSummary.payments)}</strong>{' '}
                    <span className="text-slate-400">({activeMonthSummary.paymentCount})</span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => navigate(chartTab === 'sp' ? '/reports?type=SALES_REGISTER' : '/reports?type=DAYBOOK')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer shrink-0"
              >
                {chartTab === 'sp' ? 'Sales Register ›' : 'Day Book ›'}
              </button>
            </div>
          </div>

          {/* Trading / Flow Head Table */}
          <div className="border-b border-slate-300 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-[11.5px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="px-3 py-1.5">TRADING / FLOW HEAD</th>
                  <th className="px-3 py-1.5 text-right">AMOUNT ({currencySymbol || '₹'})</th>
                  <th className="px-3 py-1.5 text-right w-16">SHARE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {tradingRows.map((row) => (
                  <tr
                    key={row.label}
                    onClick={() => navigate('/reports?type=PL')}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <td className="px-3 py-1.5 font-medium text-slate-800 dark:text-slate-200">{row.label}</td>
                    <td className={`px-3 py-1.5 text-right font-mono tabular-nums font-bold ${row.cls}`}>
                      {formatAmount(row.amount)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-500">
                      {row.share}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Day Book Section */}
          <div className="flex-1 flex flex-col min-h-[200px]">
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                  DAY BOOK ({postingVouchers.length})
                </span>
                <div className="inline-flex items-center gap-0.5 text-[10.5px]">
                  {(
                    [
                      { key: 'All', label: 'All' },
                      { key: 'Sales', label: 'Sales' },
                      { key: 'Purchase', label: 'Pur' },
                      { key: 'Receipt', label: 'Rec' },
                      { key: 'Payment', label: 'Pay' },
                    ] as { key: DayBookTab; label: string }[]
                  ).map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setDayBookTab(t.key)}
                      className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                        dayBookTab === t.key
                          ? 'bg-[#0c2038] text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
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
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Open Register ›
              </button>
            </div>

            <div className="flex-1 overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11.5px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-3 py-1.5">DATE</th>
                    <th className="px-2 py-1.5">TYPE</th>
                    <th className="px-2 py-1.5">NO.</th>
                    <th className="px-2 py-1.5">PARTICULARS</th>
                    <th className="px-3 py-1.5 text-right">AMOUNT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dayBookRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-8 text-center text-slate-400">
                        No voucher entries in this filter.
                      </td>
                    </tr>
                  ) : (
                    dayBookRows.map((v) => {
                      const party =
                        v.ledgerName || ledgers.find((l) => l.id === v.ledgerId)?.name || v.narration || v.type;
                      return (
                        <tr
                          key={v.id || `${v.type}_${v.voucherNumber}_${v.date}`}
                          onClick={() => setPreviewVoucher(v)}
                          className="hover:bg-amber-50/60 dark:hover:bg-slate-800/60 cursor-pointer"
                        >
                          <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatDmyDate(v.date)}
                          </td>
                          <td className={`px-2 py-1.5 whitespace-nowrap ${VOUCHER_TYPE_COLOR[v.type] || 'font-semibold text-slate-700'}`}>
                            {v.type}
                          </td>
                          <td className="px-2 py-1.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {v.voucherNumber || '—'}
                          </td>
                          <td className="px-2 py-1.5 text-slate-800 dark:text-slate-200 max-w-[140px] truncate">
                            {party}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-[#0c2038] dark:text-white whitespace-nowrap">
                            {formatAmount(Number(v.totalAmount || v.amount) || 0)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-[11px]">
              <span className="text-slate-500">{postingVouchers.length} posting entries in period</span>
              <button
                type="button"
                onClick={() => navigate('/vouchers')}
                className="font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                View All Vouchers ›
              </button>
            </div>
          </div>
        </div>

        {/* MIDDLE COLUMN: OUTSTANDINGS + CASH & BANK BALANCES + GST TAX MATRIX */}
        <div className="lg:col-span-4 lg:border-r border-slate-300 dark:border-slate-800 flex flex-col min-w-0 border-t lg:border-t-0">
          {/* Outstandings Section */}
          <div className="flex-1 flex flex-col border-b border-slate-300 dark:border-slate-800 min-h-[220px]">
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                  OUTSTANDINGS
                </span>
                <div className="inline-flex items-center gap-1 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setOutTab('rec')}
                    className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                      outTab === 'rec'
                        ? 'bg-[#0c2038] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    Rec ({receivablesList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutTab('pay')}
                    className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                      outTab === 'pay'
                        ? 'bg-[#0c2038] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    Pay ({payablesList.length})
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/reports?type=OUTSTANDING')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Ageing ›
              </button>
            </div>

            <div className="flex-1 overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11.5px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-3 py-1.5">DATE</th>
                    <th className="px-2 py-1.5">PARTY</th>
                    <th className="px-2 py-1.5 text-right">AGE</th>
                    <th className="px-3 py-1.5 text-right">PENDING</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeOutRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-8 text-center text-slate-400">
                        {outTab === 'rec' ? 'No pending receivables.' : 'No pending payables.'}
                      </td>
                    </tr>
                  ) : (
                    activeOutRows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => navigate(`/reports?type=LEDGER&ledgerId=${encodeURIComponent(row.id)}`)}
                        className="hover:bg-amber-50/60 dark:hover:bg-slate-800/60 cursor-pointer"
                      >
                        <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {row.date ? formatDmyDate(row.date) : 'Opening'}
                        </td>
                        <td className="px-2 py-1.5 font-medium text-slate-800 dark:text-slate-200 max-w-[130px] truncate">
                          {row.name}
                        </td>
                        <td
                          className={`px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap ${
                            row.ageDays > 30
                              ? 'text-rose-600 dark:text-rose-400'
                              : row.ageDays > 15
                              ? 'text-amber-600'
                              : 'text-slate-500'
                          }`}
                        >
                          {row.date ? `${row.ageDays}d${row.ageDays > 30 ? '!' : ''}` : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-[#0c2038] dark:text-white whitespace-nowrap">
                          {formatAmount(row.pending)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-[11.5px] font-bold">
              <span className="text-[#0c2038] dark:text-slate-200">
                Total {outTab === 'rec' ? 'Receivable' : 'Payable'} ({activeOutRows.length})
              </span>
              <span className="font-mono tabular-nums text-[#0c2038] dark:text-white">
                {formatAmount(activeOutTotal)}
              </span>
            </div>
          </div>

          {/* Cash & Bank Balances Section */}
          <div className="border-b border-slate-300 dark:border-slate-800">
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                CASH &amp; BANK BALANCES
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=CASH_BOOK')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Cash/Bank Book ›
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {cashBankLedgers.length === 0 ? (
                <div className="px-3 py-3 text-slate-400 text-center">No cash or bank ledgers created.</div>
              ) : (
                cashBankLedgers.slice(0, 6).map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => navigate(`/reports?type=LEDGER&ledgerId=${encodeURIComponent(row.id)}`)}
                    className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{row.name}</span>
                    <div className="flex items-center gap-4 shrink-0">
                      <span className="text-[10.5px] text-slate-400 hidden sm:inline">{row.groupLabel}</span>
                      <span className="font-mono font-bold tabular-nums text-[#0c2038] dark:text-white">
                        {formatAmount(Math.abs(row.balance))} {row.balance >= 0 ? 'Dr' : 'Cr'}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
            <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-[11.5px] font-bold">
              <span className="text-[#0c2038] dark:text-slate-200">
                Total Liquidity ({cashBankLedgers.length} a/c)
              </span>
              <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatAmount(Math.abs(totalCashAndBank))} {totalCashAndBank >= 0 ? 'Dr' : 'Cr'}
              </span>
            </div>
          </div>

          {/* GST Tax Matrix (GSTR-3B) Section */}
          <div>
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                GST TAX MATRIX (GSTR-3B)
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=GST')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Open GST ›
              </button>
            </div>
            <table className="w-full text-left border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="px-3 py-1.5">HEAD</th>
                  <th className="px-2 py-1.5 text-right">OUTPUT</th>
                  <th className="px-2 py-1.5 text-right">INPUT ITC</th>
                  <th className="px-3 py-1.5 text-right">NET</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {gstMatrix.rows.map((r) => (
                  <tr key={r.head} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-200">{r.head}</td>
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatAmount(r.output)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums text-teal-700 dark:text-teal-400">
                      {formatAmount(r.input)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-[#0c2038] dark:text-white">
                      {formatAmount(r.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between text-[11.5px]">
              <span className="font-bold text-[#0c2038] dark:text-slate-200">
                {gstMatrix.netTotal <= 0 ? 'Excess ITC Credit' : 'Net GST Payable'}{' '}
                <span className="font-normal text-slate-500">
                  ({gstMatrix.b2bCount} B2B · {gstMatrix.b2cCount} B2C)
                </span>
              </span>
              <span className="font-mono font-bold tabular-nums text-teal-700 dark:text-teal-400">
                {formatAmount(Math.abs(gstMatrix.netTotal))}
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: FINANCIAL RATIOS + STOCK VALUATION + STATEMENTS & STATUTORY */}
        <div className="lg:col-span-3 flex flex-col min-w-0 border-t lg:border-t-0">
          {/* Financial Ratios */}
          <div className="border-b border-slate-300 dark:border-slate-800">
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                FINANCIAL RATIOS
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=RATIO_ANALYSIS')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Ratio Sheet ›
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {[
                {
                  label: gstMatrix.netTotal <= 0 ? 'Excess GST ITC' : 'Net GST Payable',
                  value: formatAmount(Math.abs(gstMatrix.netTotal)),
                  cls: 'text-teal-700 dark:text-teal-400 font-bold',
                },
                { label: 'Closing Stock Value', value: formatAmount(summary.closingStockValue), cls: 'text-[#0c2038] dark:text-white font-bold' },
                { label: 'Working Capital', value: formatAmount(ratios.workingCapital), cls: 'text-[#0c2038] dark:text-white font-bold' },
                { label: 'Gross Profit Margin', value: `${ratios.grossMargin.toFixed(1)}%`, cls: 'text-[#0c2038] dark:text-white font-bold' },
                { label: 'Net Profit Margin', value: `${ratios.netMargin.toFixed(1)}%`, cls: 'text-emerald-700 dark:text-emerald-400 font-bold' },
                { label: 'Current Ratio', value: `${ratios.currentRatio.toFixed(2)} : 1`, cls: 'text-[#0c2038] dark:text-white font-bold' },
                { label: 'Quick Ratio', value: `${ratios.quickRatio.toFixed(2)} : 1`, cls: 'text-[#0c2038] dark:text-white font-bold' },
                { label: 'Debt / Equity', value: `${ratios.debtEquity.toFixed(2)} : 1`, cls: 'text-[#0c2038] dark:text-white font-bold' },
              ].map((item) => (
                <div key={item.label} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-slate-700 dark:text-slate-300 truncate">{item.label}</span>
                  <span className={`font-mono tabular-nums shrink-0 ${item.cls}`}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Stock Valuation */}
          <div className="border-b border-slate-300 dark:border-slate-800">
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                STOCK VALUATION
              </span>
              <button
                type="button"
                onClick={() => navigate('/reports?type=STOCK')}
                className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Summary ›
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {topStockItems.length === 0 ? (
                <div className="px-3 py-3 text-center text-slate-400">No stock valuation items.</div>
              ) : (
                topStockItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate('/reports?type=STOCK')}
                    className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-[11.5px]"
                  >
                    <span className="text-slate-800 dark:text-slate-200 truncate">{item.name}</span>
                    <span className="font-mono font-bold tabular-nums text-[#0c2038] dark:text-white shrink-0">
                      {formatAmount(item.value)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Statements & Statutory */}
          <div className="flex-1 flex flex-col justify-between">
            <div>
              <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#0c2038] dark:text-slate-200">
                  STATEMENTS &amp; STATUTORY
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/reports')}
                  className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  All Reports ›
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {[
                  { label: 'Outstanding Receivables', path: '/reports?type=OUTSTANDING&sub=RECEIVABLES' },
                  { label: 'Payment Register', path: '/reports?type=DAYBOOK' },
                  { label: 'Balance Sheet', path: '/reports?type=BS' },
                  { label: 'Ledger Account Statement', path: '/reports?type=LEDGER' },
                  { label: 'Profit & Loss Statement', path: '/reports?type=PL' },
                  { label: 'GST Statutory Reports', path: '/reports?type=GST' },
                  { label: 'Stock Summary', path: '/reports?type=STOCK' },
                ].map((rep) => (
                  <button
                    key={rep.label}
                    type="button"
                    onClick={() => navigate(rep.path)}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-[11.5px]"
                  >
                    <span className="text-slate-800 dark:text-slate-200 truncate">{rep.label}</span>
                    <span className="font-bold text-teal-700 dark:text-teal-400 shrink-0">Open ›</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Bottom 2x2 Quick Statutory Grid */}
            <div className="grid grid-cols-2 border-t border-slate-300 dark:border-slate-800 divide-x divide-y divide-slate-200 dark:divide-slate-800 text-[11px] font-bold text-[#0c2038] dark:text-slate-200 bg-slate-50/70 dark:bg-slate-900/50">
              <button
                type="button"
                onClick={() => navigate('/reports?type=GST')}
                className="px-3 py-2 text-left hover:bg-white dark:hover:bg-slate-800 cursor-pointer truncate"
              >
                GST &amp; E-Invoice
              </button>
              <button
                type="button"
                onClick={() => navigate('/ledgers?filter=tax')}
                className="px-3 py-2 text-left hover:bg-white dark:hover:bg-slate-800 cursor-pointer truncate"
              >
                GSTR-9 / TDS / PF
              </button>
              <button
                type="button"
                onClick={() => navigate('/reports?type=STOCK')}
                className="px-3 py-2 text-left hover:bg-white dark:hover:bg-slate-800 cursor-pointer truncate"
              >
                Stock Ageing / SO-PO
              </button>
              <button
                type="button"
                onClick={() => navigate('/budgets')}
                className="px-3 py-2 text-left hover:bg-white dark:hover:bg-slate-800 cursor-pointer truncate"
              >
                Scenario / Group Co.
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 6. Classic Bottom Keyboard Shortcut & Company Status Strip */}
      <div className="bg-white dark:bg-[#0f1f33] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400">
        <span className="truncate">
          F11: Features (GST/Stock/Payroll) · F12: Configure (Settings) · Alt+K: Calculator · Alt+Q: Menu · Ctrl+K: Search · F1: Help
        </span>
        <span className="font-mono shrink-0">
          {activeCompany.name} · FY {fyStartStr} – {fyEndStr} · {isDemoMode() ? 'Demo Mode' : 'Live Cloud'} · {postingVouchers.length} Vouchers
        </span>
      </div>

      {/* Payment Reminders Modal */}
      {isRemindersModalOpen && (
        <PaymentRemindersModal
          isOpen={isRemindersModalOpen}
          onClose={() => setIsRemindersModalOpen(false)}
          company={activeCompany}
          ledgers={ledgers}
          vouchers={vouchers}
          initialMode={outTab === 'pay' ? 'PAYABLES' : 'RECEIVABLES'}
        />
      )}

      {/* Voucher Print Preview Modal */}
      {previewVoucher && (
        <div
          data-global-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0f1f33] rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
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
