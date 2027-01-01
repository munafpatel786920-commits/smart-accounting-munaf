import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  Briefcase,
  ShoppingBag,
  ShoppingCart,
  BookOpen,
  Landmark,
  Package,
  ReceiptText,
  Users,
  BarChart3,
  Settings as SettingsIcon,
  LogOut,
  Search,
  Calculator as CalcIcon,
  Building2,
  ChevronDown,
  ChevronRight,
  Check,
  Globe,
  ShieldCheck,
  Maximize2,
  Minimize2,
  Sun,
  Moon,
  Calendar,
  HelpCircle,
  ArrowRightToLine,
  Bot,
  X,
  Loader2,
  Sparkles,
  Plus,
  Bell,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  FilePlus2,
  ArrowDownLeft,
  ArrowUpRight,
  Repeat,
  FileMinus2,
  FilePlus,
  UserPlus,
  PackagePlus,
  AlertTriangle,
  PlayCircle,
  Compass,
  Keyboard,
} from 'lucide-react';
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import { getFinancialInsights } from '../services/geminiService';
import { calculateFinancialSummary } from '../lib/voucherUtils';
import { computePartyAgeingAlerts, loadReminderRules } from '../lib/paymentReminders';
import { dataService, authService, isDemoMode } from '../services/dataService';
import { Ledger, Product, Voucher, User } from '../types';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { useFullscreen } from '../lib/useFullscreen';
import { useTheme } from '../lib/useTheme';
import { useTallyGlobalKeyboard } from '../lib/useTallyGlobalKeyboard';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import GoToModal from './GoToModal';
import Calculator from './Calculator';
import ShortcutsHelp from './ShortcutsHelp';
import QuickTour from './QuickTour';
import DemoVideoModal from './DemoVideoModal';
import AiAssistantWidget from './AiAssistantWidget';
import PaymentRemindersModal from './PaymentRemindersModal';
import SmartAccountingLogo from './SmartAccountingLogo';

interface LayoutProps {
  user: User;
  onReturnToSuperAdmin?: () => void;
}

interface NavChild {
  label: string;
  to: string;
  state?: Record<string, any>;
  matchFn?: (pathname: string, search: string) => boolean;
}

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  to?: string;
  state?: Record<string, any>;
  matchFn?: (pathname: string, search: string) => boolean;
  children?: NavChild[];
}

const FY_OPTIONS = ['2023-24', '2024-25', '2025-26', '2026-27', '2027-28'];

function formatPeriodShort(financialYear?: string): string {
  const fy = (financialYear || '2026-27').trim();
  return `FY ${fy}`;
}

export default function Layout({ user, onReturnToSuperAdmin }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const { activeCompany, companies, setActiveCompany } = useCompany();
  const { workingDate, formattedWorkingDate, openDateModal } = useWorkingDate();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sa_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    sales: false,
    purchases: false,
    accounting: false,
    banking: false,
    inventory: false,
    taxation: false,
    settings: false,
  });

  const [isGoToOpen, setIsGoToOpen] = useState(false);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isShortcutsHelpOpen, setIsShortcutsHelpOpen] = useState(false);
  const [isQuickTourOpen, setIsQuickTourOpen] = useState(false);
  const [isDemoVideoOpen, setIsDemoVideoOpen] = useState(false);
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState(false);

  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [fyDropdownOpen, setFyDropdownOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [helpDropdownOpen, setHelpDropdownOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);

  const [isAiInsightModalOpen, setIsAiInsightModalOpen] = useState(false);
  const [aiInsightLoading, setAiInsightLoading] = useState(false);
  const [aiInsightError, setAiInsightError] = useState<string | null>(null);
  const [aiInsightText, setAiInsightText] = useState<string | null>(null);

  // Real notification alerts from active company books
  const [notifLedgers, setNotifLedgers] = useState<Ledger[]>([]);
  const [notifVouchers, setNotifVouchers] = useState<Voucher[]>([]);

  useEffect(() => {
    if (!activeCompany?.id) {
      setNotifLedgers([]);
      setNotifVouchers([]);
      return;
    }
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (rows) => setNotifLedgers(rows || []),
      () => {}
    );
    const unsubV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (rows) => setNotifVouchers(rows || []),
      () => {}
    );
    return () => {
      unsubL();
      unsubV();
    };
  }, [activeCompany?.id]);

  const overdueAlerts = useMemo(() => {
    if (!activeCompany?.id || notifLedgers.length === 0) return [];
    try {
      const rules = loadReminderRules(activeCompany.id);
      const rec = computePartyAgeingAlerts({
        ledgers: notifLedgers,
        vouchers: notifVouchers,
        mode: 'RECEIVABLES',
        asOfDate: workingDate,
        defaultCreditDays: rules.defaultCreditDays,
      }).filter((a) => a.maxOverdueDays > 0);
      return rec;
    } catch {
      return [];
    }
  }, [activeCompany?.id, notifLedgers, notifVouchers, workingDate]);

  const currencySymbol =
    activeCompany?.currencySymbol ||
    (activeCompany?.country === 'India' ? '₹' : activeCompany?.country ? '' : '₹');

  const closeAllDropdowns = useCallback(() => {
    setCompanyDropdownOpen(false);
    setFyDropdownOpen(false);
    setQuickCreateOpen(false);
    setNotificationsOpen(false);
    setHelpDropdownOpen(false);
    setProfileDropdownOpen(false);
  }, []);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sa_sidebar_collapsed', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleOpenAiInsights = useCallback(async () => {
    if (!activeCompany) {
      toast.error('Please select an active company first.');
      return;
    }
    setIsAiInsightModalOpen(true);
    setAiInsightLoading(true);
    setAiInsightError(null);
    setAiInsightText(null);
    try {
      const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
      const ledgers = await dataService.getDocuments<Ledger>('ledgers', conditions);
      const vouchers = await dataService.getDocuments<Voucher>('vouchers', conditions);
      const products = await dataService.getDocuments<Product>('products', conditions);
      const godowns = await dataService.getDocuments<any>('godowns', conditions);

      const financialSummary = calculateFinancialSummary(ledgers, vouchers, products, godowns);
      const cashBalance = ledgers
        .filter((l) => (l.group || '').trim().toLowerCase() === 'cash-in-hand' || ['cash', 'cash a/c'].includes((l.name || '').trim().toLowerCase()))
        .reduce((s, l) => s + (Number(financialSummary.ledgerBalances[l.id!]) || 0), 0);
      const bankBalance = ledgers
        .filter((l) => ['bank accounts', 'bank account', 'bank occ a/c', 'bank od a/c'].includes((l.group || '').trim().toLowerCase()))
        .reduce((s, l) => s + (Number(financialSummary.ledgerBalances[l.id!]) || 0), 0);

      const insights = await getFinancialInsights(
        {
          ...financialSummary,
          cashBalance,
          bankBalance,
        },
        activeCompany.name,
        'MIS_DASHBOARD'
      );
      setAiInsightText(insights);
    } catch (err: any) {
      setAiInsightError(err?.message || 'Failed to generate financial insights');
    } finally {
      setAiInsightLoading(false);
    }
  }, [activeCompany]);

  useEffect(() => {
    const handler = () => handleOpenAiInsights();
    window.addEventListener('open-ai-insights', handler);
    return () => window.removeEventListener('open-ai-insights', handler);
  }, [handleOpenAiInsights]);

  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const { isDark, toggleTheme } = useTheme();
  useTallyGlobalKeyboard(location.pathname);

  const isDashboardScreen = location.pathname === '/' || location.pathname === '/dashboard';
  const isGatewayScreen = location.pathname === '/gateway';
  const isVoucherScreen = location.pathname.startsWith('/vouchers');
  const isEdgeToEdgeScreen =
    isGatewayScreen ||
    isVoucherScreen ||
    location.pathname.startsWith('/masters') ||
    location.pathname.startsWith('/ledgers') ||
    location.pathname.startsWith('/inventory') ||
    location.pathname.startsWith('/price-lists') ||
    location.pathname.startsWith('/cheque-printing');

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  }, [navigate]);

  const openVoucherScreen = useCallback(
    (type: string) => {
      closeAllDropdowns();
      setMobileMenuOpen(false);
      if (location.pathname.startsWith('/vouchers')) {
        window.dispatchEvent(new CustomEvent('tally-switch-voucher', { detail: { type } }));
      } else {
        navigate('/vouchers', { state: { defaultType: type, viewMode: 'entry', ts: Date.now() } });
      }
    },
    [location.pathname, navigate, closeAllDropdowns]
  );

  const openOtherVouchersModal = useCallback(() => {
    if (location.pathname.startsWith('/vouchers')) {
      window.dispatchEvent(new CustomEvent('tally-open-other-vouchers'));
    } else {
      navigate('/vouchers', { state: { openOtherVouchers: true, viewMode: 'entry', ts: Date.now() } });
    }
  }, [location.pathname, navigate]);

  const triggerAltCreate = useCallback(() => {
    const evt = new CustomEvent('tally-alt-c', { cancelable: true });
    const notPrevented = window.dispatchEvent(evt);
    if (notPrevented) {
      navigate('/masters?mode=create');
    }
  }, [navigate]);

  const triggerSearchFocus = useCallback(() => {
    const candidates = Array.from(document.querySelectorAll<HTMLInputElement>('[data-global-search="true"]'));
    const visibleInput = candidates.find((el) => el.offsetParent !== null);
    if (visibleInput) {
      visibleInput.focus();
      visibleInput.select();
    } else {
      setIsGoToOpen(true);
    }
  }, []);

  const triggerCtrlSave = useCallback(() => {
    window.dispatchEvent(new CustomEvent('tally-ctrl-a', { cancelable: true }));
  }, []);

  // Preserve all global ERP keyboard shortcuts
  useEffect(() => {
    const hasBlockingModal = () =>
      Boolean(document.querySelector('[data-global-modal="true"], [data-easy-picker-dropdown="true"], .fixed.inset-0'));

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.altKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setIsGoToOpen(true);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        setIsGoToOpen((prev) => !prev);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsGoToOpen((prev) => !prev);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        navigate('/reports?type=BRS');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        triggerSearchFocus();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        triggerCtrlSave();
        return;
      }
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCalculatorOpen((prev) => !prev);
        return;
      }
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        triggerAltCreate();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setIsShortcutsHelpOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        navigate('/dashboard');
        return;
      }
      if (e.altKey && e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'F1') {
        e.preventDefault();
        setIsShortcutsHelpOpen((prev) => !prev);
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'F2') {
        e.preventDefault();
        openDateModal();
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'F3') {
        e.preventDefault();
        setCompanyDropdownOpen((prev) => !prev);
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && !hasBlockingModal()) {
        if (e.key === 'F5') {
          e.preventDefault();
          openVoucherScreen('Debit Note');
          return;
        }
        if (e.key === 'F6') {
          e.preventDefault();
          openVoucherScreen('Credit Note');
          return;
        }
      }

      if (!e.ctrlKey && !e.altKey && !e.metaKey && !hasBlockingModal()) {
        switch (e.key) {
          case 'F4':
            e.preventDefault();
            openVoucherScreen('Contra');
            return;
          case 'F5':
            e.preventDefault();
            openVoucherScreen('Payment');
            return;
          case 'F6':
            e.preventDefault();
            openVoucherScreen('Receipt');
            return;
          case 'F7':
            e.preventDefault();
            openVoucherScreen('Journal');
            return;
          case 'F8':
            e.preventDefault();
            openVoucherScreen('Sales');
            return;
          case 'F9':
            e.preventDefault();
            openVoucherScreen('Purchase');
            return;
          case 'F10':
            e.preventDefault();
            openOtherVouchersModal();
            return;
          case 'F11':
            e.preventDefault();
            navigate('/settings?tab=features');
            return;
          case 'F12':
            e.preventDefault();
            navigate('/settings?tab=configure');
            return;
        }
      }

      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
          return;
        }
        if (companyDropdownOpen || fyDropdownOpen || quickCreateOpen || notificationsOpen || helpDropdownOpen || profileDropdownOpen) {
          e.preventDefault();
          closeAllDropdowns();
          return;
        }
        if (mobileMenuOpen) {
          e.preventDefault();
          setMobileMenuOpen(false);
          return;
        }
        if (isAiInsightModalOpen) {
          e.preventDefault();
          setIsAiInsightModalOpen(false);
          return;
        }
        if (isGoToOpen || isCalculatorOpen || isShortcutsHelpOpen || isQuickTourOpen || isDemoVideoOpen || isRemindersModalOpen) {
          return;
        }
        if (isDashboardScreen || isGatewayScreen) {
          return;
        }
        if (hasBlockingModal()) {
          return;
        }
        e.preventDefault();
        goBack();
      }
    };

    const onOpenTour = () => setIsQuickTourOpen(true);
    const onOpenDemo = () => setIsDemoVideoOpen(true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('open-quick-tour', onOpenTour);
    window.addEventListener('open-demo-video', onOpenDemo);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('open-quick-tour', onOpenTour);
      window.removeEventListener('open-demo-video', onOpenDemo);
    };
  }, [
    navigate,
    toggleFullscreen,
    companyDropdownOpen,
    fyDropdownOpen,
    quickCreateOpen,
    notificationsOpen,
    helpDropdownOpen,
    profileDropdownOpen,
    mobileMenuOpen,
    isAiInsightModalOpen,
    isGoToOpen,
    isCalculatorOpen,
    isShortcutsHelpOpen,
    isQuickTourOpen,
    isDemoVideoOpen,
    isRemindersModalOpen,
    isDashboardScreen,
    isGatewayScreen,
    openDateModal,
    openVoucherScreen,
    openOtherVouchersModal,
    triggerAltCreate,
    triggerSearchFocus,
    triggerCtrlSave,
    closeAllDropdowns,
    goBack,
  ]);

  useEffect(() => {
    closeAllDropdowns();
    setMobileMenuOpen(false);
  }, [location.pathname, location.search, closeAllDropdowns]);

  const navItems: NavItem[] = useMemo(
    () => [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        to: '/dashboard',
        matchFn: (p) => p === '/' || p === '/dashboard',
      },
      {
        id: 'overview',
        label: 'Business Overview',
        icon: Briefcase,
        to: '/gateway',
        matchFn: (p) => p === '/gateway',
      },
      {
        id: 'sales',
        label: 'Sales',
        icon: ShoppingBag,
        children: [
          { label: 'Customers', to: '/ledgers?filter=parties', matchFn: (p, s) => p === '/ledgers' && s.includes('filter=parties') },
          { label: 'Quotations', to: '/vouchers', state: { defaultType: 'Sales Order', viewMode: 'entry', ts: Date.now() } },
          { label: 'Sales Invoices', to: '/vouchers', state: { defaultType: 'Sales', viewMode: 'entry', ts: Date.now() } },
          { label: 'Credit Notes', to: '/vouchers', state: { defaultType: 'Credit Note', viewMode: 'entry', ts: Date.now() } },
          { label: 'Customer Payments', to: '/vouchers', state: { defaultType: 'Receipt', viewMode: 'entry', ts: Date.now() } },
        ],
      },
      {
        id: 'purchases',
        label: 'Purchases',
        icon: ShoppingCart,
        children: [
          { label: 'Suppliers', to: '/ledgers?filter=parties', matchFn: (p, s) => p === '/ledgers' && s.includes('filter=parties') },
          { label: 'Purchase Orders', to: '/vouchers', state: { defaultType: 'Purchase Order', viewMode: 'entry', ts: Date.now() } },
          { label: 'Purchase Invoices', to: '/vouchers', state: { defaultType: 'Purchase', viewMode: 'entry', ts: Date.now() } },
          { label: 'Debit Notes', to: '/vouchers', state: { defaultType: 'Debit Note', viewMode: 'entry', ts: Date.now() } },
          { label: 'Supplier Payments', to: '/vouchers', state: { defaultType: 'Payment', viewMode: 'entry', ts: Date.now() } },
        ],
      },
      {
        id: 'accounting',
        label: 'Accounting',
        icon: BookOpen,
        children: [
          { label: 'Chart of Accounts', to: '/ledgers', matchFn: (p, s) => p === '/ledgers' && !s.includes('filter=') },
          { label: 'Manual Journals', to: '/vouchers', state: { defaultType: 'Journal', viewMode: 'entry', ts: Date.now() } },
          { label: 'General Ledger', to: '/reports?type=LEDGER', matchFn: (p, s) => p === '/reports' && s.includes('type=LEDGER') },
          { label: 'Trial Balance', to: '/reports?type=TRIAL_BALANCE', matchFn: (p, s) => p === '/reports' && s.includes('type=TRIAL_BALANCE') },
          { label: 'Profit & Loss', to: '/reports?type=PL', matchFn: (p, s) => p === '/reports' && s.includes('type=PL') },
          { label: 'Balance Sheet', to: '/reports?type=BS', matchFn: (p, s) => p === '/reports' && s.includes('type=BS') },
          { label: 'Cash Flow Statement', to: '/reports?type=CASH_FLOW', matchFn: (p, s) => p === '/reports' && s.includes('type=CASH_FLOW') },
        ],
      },
      {
        id: 'banking',
        label: 'Banking',
        icon: Landmark,
        children: [
          { label: 'Bank Accounts', to: '/ledgers?filter=bank', matchFn: (p, s) => p === '/ledgers' && s.includes('filter=bank') },
          { label: 'Bank Transactions', to: '/reports?type=BANK_BOOK', matchFn: (p, s) => p === '/reports' && s.includes('type=BANK_BOOK') },
          { label: 'Bank Reconciliation', to: '/reports?type=BRS', matchFn: (p, s) => p === '/reports' && s.includes('type=BRS') },
          { label: 'Cheque Printing', to: '/cheque-printing', matchFn: (p) => p === '/cheque-printing' },
        ],
      },
      {
        id: 'inventory',
        label: 'Inventory',
        icon: Package,
        children: [
          { label: 'Products', to: '/inventory', matchFn: (p) => p === '/inventory' },
          { label: 'Stock Groups', to: '/stock-groups', matchFn: (p) => p === '/stock-groups' },
          { label: 'Stock Summary', to: '/reports?type=STOCK', matchFn: (p, s) => p === '/reports' && s.includes('type=STOCK') && !s.includes('MOVEMENT') },
          { label: 'Stock Adjustments', to: '/vouchers', state: { defaultType: 'Physical Stock', viewMode: 'entry', ts: Date.now() } },
          { label: 'Units & Godowns', to: '/godowns', matchFn: (p) => p === '/godowns' || p === '/units' },
          { label: 'Price Lists', to: '/price-lists', matchFn: (p) => p === '/price-lists' },
        ],
      },
      {
        id: 'taxation',
        label: 'Taxation',
        icon: ReceiptText,
        children: [
          { label: 'GST', to: '/reports?type=GST', matchFn: (p, s) => p === '/reports' && s.includes('type=GST') },
          { label: 'VAT', to: '/reports?type=GST' },
          { label: 'TDS', to: '/ledgers?filter=tax', matchFn: (p, s) => p === '/ledgers' && s.includes('filter=tax') },
          { label: 'Tax Reports', to: '/reports?type=GST' },
        ],
      },
      {
        id: 'payroll',
        label: 'Payroll',
        icon: Users,
        to: '/payroll',
        matchFn: (p) => p === '/payroll',
      },
      {
        id: 'reports',
        label: 'Reports',
        icon: BarChart3,
        to: '/reports',
        matchFn: (p, s) => p === '/reports' && (!s || s.includes('type=DAYBOOK') || s.includes('type=RATIO_ANALYSIS') || s.includes('type=OUTSTANDING')),
      },
      {
        id: 'settings',
        label: 'Settings',
        icon: SettingsIcon,
        children: [
          { label: 'General Settings', to: '/settings?tab=configure', matchFn: (p, s) => p === '/settings' && !s.includes('tab=features') },
          { label: 'Company Features', to: '/settings?tab=features', matchFn: (p, s) => p === '/settings' && s.includes('tab=features') },
          { label: 'Companies Hub', to: '/company', matchFn: (p) => p === '/company' },
          { label: 'Budgets & Scenarios', to: '/budgets', matchFn: (p) => p === '/budgets' },
          { label: 'Cost Centers', to: '/cost-centers', matchFn: (p) => p === '/cost-centers' },
          { label: 'Voucher Types', to: '/voucher-types', matchFn: (p) => p === '/voucher-types' },
        ],
      },
    ],
    []
  );

  // Auto-expand the group containing the active route
  useEffect(() => {
    const matchedGroup = navItems.find((item) =>
      item.children?.some((c) => (c.matchFn ? c.matchFn(location.pathname, location.search) : false))
    );
    if (matchedGroup) {
      setOpenGroups((prev) => ({ ...prev, [matchedGroup.id]: true }));
    }
  }, [location.pathname, location.search, navItems]);

  const handleNavClick = (targetTo: string, state?: Record<string, any>) => {
    setMobileMenuOpen(false);
    if (state?.defaultType && location.pathname.startsWith('/vouchers')) {
      window.dispatchEvent(new CustomEvent('tally-switch-voucher', { detail: { type: state.defaultType } }));
      return;
    }
    if (state) {
      navigate(targetTo, { state: { ...state, ts: Date.now() } });
    } else {
      navigate(targetTo);
    }
  };

  const handleChangeFinancialYear = async (fy: string) => {
    setFyDropdownOpen(false);
    if (!activeCompany?.id || activeCompany.financialYear === fy) return;
    try {
      await dataService.updateDocument('companies', activeCompany.id, { financialYear: fy });
      setActiveCompany({ ...activeCompany, financialYear: fy });
      toast.success(`Financial year switched to FY ${fy}`);
    } catch {
      setActiveCompany({ ...activeCompany, financialYear: fy });
      toast.success(`Viewing FY ${fy}`);
    }
  };

  const handleLogout = async () => {
    await authService.signOut();
  };

  const changeLanguage = (lang: string) => {
    i18n.changeLanguage(lang);
  };

  const anyModalOpen = isGoToOpen || isCalculatorOpen || isShortcutsHelpOpen || isQuickTourOpen || isDemoVideoOpen || isRemindersModalOpen;
  const userInitial = (user?.displayName || user?.email || 'U').trim().charAt(0).toUpperCase();

  const renderSidebarContent = (isCollapsed: boolean) => (
    <div className="flex flex-col h-full bg-white dark:bg-[#0f1f33] text-slate-700 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800">
      {/* Brand Header */}
      <div className={`h-14 flex items-center shrink-0 border-b border-slate-200/80 dark:border-slate-800 ${isCollapsed ? 'justify-center px-2' : 'px-4 justify-between'}`}>
        <Link
          to="/dashboard"
          onClick={() => setMobileMenuOpen(false)}
          className="flex items-center min-w-0"
          title="Smart Accounting — Dashboard"
        >
          <SmartAccountingLogo
            variant={isDark ? 'dark' : 'light'}
            size="sm"
            showWordmark={!isCollapsed}
            showEdition={!isCollapsed}
          />
        </Link>
        {!isCollapsed && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden py-3 px-2.5 space-y-0.5 custom-scrollbar">
        {navItems.map((item) => {
          const Icon = item.icon;
          const hasChildren = Boolean(item.children && item.children.length > 0);
          const isGroupOpen = Boolean(openGroups[item.id]);
          const isActiveDirect = item.matchFn ? item.matchFn(location.pathname, location.search) : false;
          const isChildActive = item.children?.some((c) => (c.matchFn ? c.matchFn(location.pathname, location.search) : false));

          if (!hasChildren && item.to) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.to!, item.state)}
                title={isCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 rounded-lg transition-colors cursor-pointer ${
                  isCollapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2 text-[13px]'
                } ${
                  isActiveDirect
                    ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-800 dark:text-teal-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/6 hover:text-slate-900 dark:hover:text-white font-medium'
                }`}
              >
                <Icon size={17} className={`shrink-0 ${isActiveDirect ? 'text-teal-700 dark:text-teal-300' : 'text-slate-400 dark:text-slate-500'}`} />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          }

          return (
            <div key={item.id} className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  if (isCollapsed && item.children?.[0]) {
                    handleNavClick(item.children[0].to, item.children[0].state);
                    return;
                  }
                  setOpenGroups((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                }}
                title={isCollapsed ? item.label : undefined}
                className={`w-full flex items-center rounded-lg transition-colors cursor-pointer ${
                  isCollapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-3 py-2 text-[13px]'
                } ${
                  isChildActive
                    ? 'bg-slate-100 dark:bg-white/10 text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/6 hover:text-slate-900 dark:hover:text-white font-medium'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon size={17} className={`shrink-0 ${isChildActive ? 'text-teal-700 dark:text-teal-300' : 'text-slate-400 dark:text-slate-500'}`} />
                  {!isCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!isCollapsed && (
                  <ChevronRight
                    size={14}
                    className={`shrink-0 text-slate-400 transition-transform duration-150 ${isGroupOpen ? 'rotate-90 text-teal-700 dark:text-teal-300' : ''}`}
                  />
                )}
              </button>

              {!isCollapsed && isGroupOpen && item.children && (
                <div className="ml-4 pl-3 border-l border-slate-200 dark:border-slate-700 space-y-0.5 py-0.5">
                  {item.children.map((child) => {
                    const active = child.matchFn ? child.matchFn(location.pathname, location.search) : false;
                    return (
                      <button
                        key={child.label}
                        type="button"
                        onClick={() => handleNavClick(child.to, child.state)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-md text-[12.5px] transition-colors cursor-pointer truncate ${
                          active
                            ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-800 dark:text-teal-300 font-semibold'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-white/6 font-medium'
                        }`}
                      >
                        {child.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Sidebar Bottom Collapse Control (Desktop) */}
      <div className="hidden lg:flex items-center justify-between px-3 py-2.5 border-t border-slate-200/80 dark:border-slate-800 shrink-0">
        {!isCollapsed && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
            {activeCompany?.country || 'India'} · {currencySymbol || '₹'}
          </span>
        )}
        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          className={`p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer ${isCollapsed ? 'mx-auto' : ''}`}
          title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {isCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="classic-app-shell h-screen flex bg-[#f4f6f9] dark:bg-[#07111e] font-sans text-slate-900 dark:text-slate-100 antialiased overflow-hidden"
      data-global-modal={anyModalOpen ? 'true' : undefined}
    >
      <GoToModal isOpen={isGoToOpen} onClose={() => setIsGoToOpen(false)} />
      <Calculator isOpen={isCalculatorOpen} onClose={() => setIsCalculatorOpen(false)} />
      <ShortcutsHelp isOpen={isShortcutsHelpOpen} onClose={() => setIsShortcutsHelpOpen(false)} />
      <QuickTour
        isOpen={isQuickTourOpen}
        onClose={() => setIsQuickTourOpen(false)}
        onOpenGoTo={() => setIsGoToOpen(true)}
        onOpenCalculator={() => setIsCalculatorOpen(true)}
        onOpenShortcuts={() => setIsShortcutsHelpOpen(true)}
        onOpenQuickEntry={() => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry' } })}
      />
      <DemoVideoModal
        isOpen={isDemoVideoOpen}
        onClose={() => setIsDemoVideoOpen(false)}
        onStartQuickTour={() => setIsQuickTourOpen(true)}
      />

      {isRemindersModalOpen && activeCompany && (
        <PaymentRemindersModal
          isOpen={isRemindersModalOpen}
          onClose={() => setIsRemindersModalOpen(false)}
          company={activeCompany}
          ledgers={notifLedgers}
          vouchers={notifVouchers}
          initialMode="RECEIVABLES"
        />
      )}

      {/* Desktop Collapsible Left Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 transition-[width] duration-200 ease-out z-30 no-print ${
          sidebarCollapsed ? 'w-[68px]' : 'w-[252px]'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[264px] max-w-[82vw] h-full shadow-2xl">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Right Content Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Modern Cloud Top Navigation Bar (hidden on /vouchers which owns its full-screen entry header) */}
        {!isVoucherScreen && (
          <header className="h-14 bg-white dark:bg-[#0f1f33] border-b border-slate-200 dark:border-slate-800 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 shrink-0 z-20 no-print">
            {/* Left: Mobile Menu + Brand (mobile) + Company Selector + FY Selector */}
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label="Open navigation menu"
              >
                <Menu size={20} />
              </button>

              <Link to="/dashboard" className="lg:hidden flex items-center shrink-0">
                <SmartAccountingLogo variant={isDark ? 'dark' : 'light'} size="sm" showWordmark={false} />
              </Link>

              {/* Company Selector */}
              <div className="relative" data-tour="company-switcher">
                <button
                  type="button"
                  onClick={() => {
                    const next = !companyDropdownOpen;
                    closeAllDropdowns();
                    setCompanyDropdownOpen(next);
                  }}
                  className="flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer max-w-[165px] sm:max-w-[230px]"
                  title="Switch Active Company (F3)"
                >
                  <Building2 size={14} className="text-teal-700 dark:text-teal-400 shrink-0" />
                  <span className="text-[12.5px] font-semibold text-[#0c2038] dark:text-white truncate">
                    {activeCompany?.name || 'Select Company'}
                  </span>
                  <ChevronDown
                    size={13}
                    className={`text-slate-400 shrink-0 transition-transform ${companyDropdownOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {companyDropdownOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={closeAllDropdowns} />
                    <div className="absolute left-0 mt-1.5 w-72 sm:w-80 bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-slate-100 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-2 z-50">
                      <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[11px] font-bold text-slate-500 flex items-center justify-between uppercase tracking-wider">
                        <span>Companies ({companies.length})</span>
                        <span className="text-teal-700 dark:text-teal-400">Active</span>
                      </div>

                      <div className="max-h-64 overflow-y-auto py-1 px-1.5 space-y-0.5 custom-scrollbar">
                        {companies.length === 0 ? (
                          <div className="px-4 py-3 text-xs text-slate-500 text-center">No companies found.</div>
                        ) : (
                          companies.map((comp) => {
                            const isSelected = activeCompany?.id === comp.id;
                            return (
                              <button
                                key={comp.id}
                                type="button"
                                onClick={() => {
                                  setActiveCompany(comp);
                                  if (comp.id) {
                                    try {
                                      localStorage.setItem('activeCompanyId', comp.id);
                                    } catch {
                                      // Ignore storage errors
                                    }
                                  }
                                  closeAllDropdowns();
                                }}
                                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-teal-50 dark:bg-teal-950/40 text-[#0c2038] dark:text-teal-200 font-semibold border border-teal-200 dark:border-teal-800'
                                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 truncate">
                                  <div
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-[10.5px] shrink-0 ${
                                      isSelected
                                        ? 'bg-[#0c2038] text-teal-300'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {(comp.name || 'C').substring(0, 2).toUpperCase()}
                                  </div>
                                  <div className="flex flex-col truncate">
                                    <span className="font-semibold truncate">{comp.name}</span>
                                    <span className="text-[11px] text-slate-500 truncate tabular-nums">
                                      FY {comp.financialYear || '2026-27'} · {comp.state || comp.country || 'India'}
                                    </span>
                                  </div>
                                </div>
                                {isSelected && <Check size={15} className="text-teal-700 dark:text-teal-400 shrink-0 ml-2" />}
                              </button>
                            );
                          })
                        )}
                      </div>

                      <div className="pt-1.5 mt-1 border-t border-slate-100 dark:border-slate-800 px-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            closeAllDropdowns();
                            navigate('/company');
                          }}
                          className="w-full py-2 text-center text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30 rounded-lg transition-colors cursor-pointer"
                        >
                          + Manage &amp; Create Companies
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Financial Year Selector */}
              <div className="relative hidden md:block">
                <button
                  type="button"
                  onClick={() => {
                    const next = !fyDropdownOpen;
                    closeAllDropdowns();
                    setFyDropdownOpen(next);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[12px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap tabular-nums"
                  title={`Working Date: ${formattedWorkingDate} (F2 to change)`}
                >
                  <Calendar size={13} className="text-slate-500 shrink-0" />
                  <span>{formatPeriodShort(activeCompany?.financialYear)}</span>
                  <ChevronDown size={12} className="text-slate-400 shrink-0" />
                </button>

                {fyDropdownOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={closeAllDropdowns} />
                    <div className="absolute left-0 mt-1.5 w-52 bg-white dark:bg-[#0f1f33] rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-1.5 z-50">
                      <div className="px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                        Financial Year
                      </div>
                      {FY_OPTIONS.map((fy) => {
                        const selected = (activeCompany?.financialYear || '2026-27') === fy;
                        return (
                          <button
                            key={fy}
                            type="button"
                            onClick={() => handleChangeFinancialYear(fy)}
                            className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer tabular-nums ${
                              selected ? 'font-bold text-teal-700 dark:text-teal-400' : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <span>FY {fy}</span>
                            {selected && <Check size={13} />}
                          </button>
                        );
                      })}
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          openDateModal();
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer flex items-center justify-between"
                      >
                        <span>Working Date</span>
                        <span className="font-mono text-[11px] font-semibold text-[#0c2038] dark:text-white">{formattedWorkingDate}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Center: Global Search Trigger */}
            <button
              type="button"
              data-tour="goto-search"
              onClick={() => setIsGoToOpen(true)}
              className="hidden xl:flex items-center justify-between gap-4 w-72 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 text-xs transition-colors cursor-pointer shrink-0"
              title="Global Search (Ctrl+K or Alt+G)"
            >
              <span className="flex items-center gap-2 truncate">
                <Search size={14} className="text-slate-400 shrink-0" />
                <span>Search pages, ledgers, items…</span>
              </span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-400 shrink-0">
                Ctrl K
              </kbd>
            </button>

            {/* Right: Quick Create, Search (mobile/tablet), AI Insight, AI Assistant, Notifications, Help, Theme, Profile */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsGoToOpen(true)}
                className="xl:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="Search (Ctrl+K)"
              >
                <Search size={18} />
              </button>

              {/* Quick Create (+) Button */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !quickCreateOpen;
                    closeAllDropdowns();
                    setQuickCreateOpen(next);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  data-keep-color="true"
                  title="Quick Create"
                >
                  <Plus size={15} strokeWidth={2.5} />
                  <span className="hidden sm:inline">New</span>
                </button>

                {quickCreateOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={closeAllDropdowns} />
                    <div className="absolute right-0 mt-1.5 w-60 bg-white dark:bg-[#0f1f33] rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-1.5 z-50">
                      <div className="px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                        Quick Create
                      </div>
                      {[
                        { label: 'Sales Invoice', key: 'F8', icon: FilePlus2, action: () => openVoucherScreen('Sales') },
                        { label: 'Purchase Invoice', key: 'F9', icon: ShoppingCart, action: () => openVoucherScreen('Purchase') },
                        { label: 'Receipt Voucher', key: 'F6', icon: ArrowDownLeft, action: () => openVoucherScreen('Receipt') },
                        { label: 'Payment Voucher', key: 'F5', icon: ArrowUpRight, action: () => openVoucherScreen('Payment') },
                        { label: 'Journal Voucher', key: 'F7', icon: BookOpen, action: () => openVoucherScreen('Journal') },
                        { label: 'Contra Voucher', key: 'F4', icon: Repeat, action: () => openVoucherScreen('Contra') },
                        { label: 'Credit Note', key: 'Alt+F6', icon: FilePlus, action: () => openVoucherScreen('Credit Note') },
                        { label: 'Debit Note', key: 'Alt+F5', icon: FileMinus2, action: () => openVoucherScreen('Debit Note') },
                      ].map((entry) => {
                        const EntryIcon = entry.icon;
                        return (
                          <button
                            key={entry.label}
                            type="button"
                            onClick={entry.action}
                            className="w-full px-3 py-1.5 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center justify-between cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5">
                              <EntryIcon size={14} className="text-teal-700 dark:text-teal-400" />
                              <span className="font-medium">{entry.label}</span>
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">{entry.key}</span>
                          </button>
                        );
                      })}
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          navigate('/ledgers?action=create');
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                      >
                        <UserPlus size={14} className="text-[#0c2038] dark:text-slate-300" />
                        <span className="font-medium">New Customer / Ledger</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          navigate('/inventory?action=create');
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                      >
                        <PackagePlus size={14} className="text-[#0c2038] dark:text-slate-300" />
                        <span className="font-medium">New Product / Item</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* AI Insight & Assistant quick buttons */}
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('open-ai-insights'))}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                title="AI Financial Insights"
              >
                <Sparkles size={13} className="text-teal-700 dark:text-teal-400" />
                <span className="hidden xl:inline">AI Insight</span>
              </button>

              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('open-ai-assistant'))}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#0c2038] dark:text-slate-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                title="AI Assistant (Alt+A)"
              >
                <Bot size={14} className="text-teal-700 dark:text-teal-400" />
                <span className="hidden xl:inline">AI Assistant</span>
              </button>

              {/* Notifications Bell */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !notificationsOpen;
                    closeAllDropdowns();
                    setNotificationsOpen(next);
                  }}
                  className="relative p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="Notifications & Payment Reminders"
                >
                  <Bell size={18} />
                  {overdueAlerts.length > 0 && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#0f1f33]" />
                  )}
                </button>

                {notificationsOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={closeAllDropdowns} />
                    <div className="absolute right-0 mt-1.5 w-80 bg-white dark:bg-[#0f1f33] rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 overflow-hidden z-50">
                      <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                        <span className="text-xs font-bold text-[#0c2038] dark:text-white">
                          Notifications ({overdueAlerts.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            closeAllDropdowns();
                            setIsRemindersModalOpen(true);
                          }}
                          className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                        >
                          Manage Reminders
                        </button>
                      </div>
                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {overdueAlerts.length === 0 ? (
                          <div className="px-4 py-6 text-center text-xs text-slate-500">
                            No overdue payment alerts.
                          </div>
                        ) : (
                          overdueAlerts.slice(0, 6).map((alert) => {
                            const lid = alert.ledger.id || alert.ledger.name;
                            return (
                              <button
                                key={lid}
                                type="button"
                                onClick={() => {
                                  closeAllDropdowns();
                                  navigate(`/reports?type=LEDGER&ledgerId=${encodeURIComponent(lid)}`);
                                }}
                                className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-start gap-2.5 cursor-pointer"
                              >
                                <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                    {alert.ledger.name}
                                  </p>
                                  <p className="text-[11px] text-slate-500 tabular-nums">
                                    {formatCurrencyUtil(alert.balance, currencySymbol)} · {alert.maxOverdueDays}d overdue
                                  </p>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Help Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !helpDropdownOpen;
                    closeAllDropdowns();
                    setHelpDropdownOpen(next);
                  }}
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="Help, Tools & Preferences"
                >
                  <HelpCircle size={18} />
                </button>

                {helpDropdownOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={closeAllDropdowns} />
                    <div className="absolute right-0 mt-1.5 w-56 bg-white dark:bg-[#0f1f33] rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-1.5 z-50">
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          setIsShortcutsHelpOpen(true);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
                      >
                        <span className="flex items-center gap-2"><Keyboard size={14} /> Keyboard Shortcuts</span>
                        <span className="font-mono text-[10px] text-slate-400">F1</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          setIsCalculatorOpen(true);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
                      >
                        <span className="flex items-center gap-2"><CalcIcon size={14} /> Calculator</span>
                        <span className="font-mono text-[10px] text-slate-400">Alt+K</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          setIsQuickTourOpen(true);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                      >
                        <Compass size={14} /> Quick Tour
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          setIsDemoVideoOpen(true);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                      >
                        <PlayCircle size={14} /> Walkthrough Guide
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeAllDropdowns();
                          toggleFullscreen();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                      >
                        {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                        <span>{isFullscreen ? 'Exit Full Screen' : 'Full Screen'}</span>
                      </button>
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                      <div className="px-3.5 py-1.5 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                        <span className="flex items-center gap-2"><Globe size={14} /> Language</span>
                        <select
                          value={i18n.language || 'en'}
                          onChange={(e) => changeLanguage(e.target.value)}
                          className="text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 outline-none cursor-pointer"
                        >
                          <option value="en">EN</option>
                          <option value="hi">हिंदी</option>
                          <option value="gu">ગુજ</option>
                        </select>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Full Screen App Toggle */}
              <button
                type="button"
                onClick={toggleFullscreen}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  isFullscreen
                    ? 'bg-teal-50 dark:bg-teal-500/15 border-teal-200 dark:border-teal-500/40 text-teal-800 dark:text-teal-300'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white'
                }`}
                title={isFullscreen ? 'Exit Full Screen App (Esc / Alt+F11)' : 'Open App in Full Screen (Alt+F11)'}
                aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen App'}
              >
                {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                <span className="hidden xl:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
              </button>

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                {isDark ? <Sun size={18} /> : <Moon size={18} />}
              </button>

              {/* User Profile Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !profileDropdownOpen;
                    closeAllDropdowns();
                    setProfileDropdownOpen(next);
                  }}
                  className="flex items-center gap-2 pl-1 pr-1.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  title={user?.displayName || user?.email || 'Account'}
                >
                  <div className="w-8 h-8 rounded-lg bg-teal-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {userInitial}
                  </div>
                  <ChevronDown size={13} className="hidden sm:block text-slate-400" />
                </button>

                {profileDropdownOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={closeAllDropdowns} />
                    <div className="absolute right-0 mt-1.5 w-60 bg-white dark:bg-[#0f1f33] rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 overflow-hidden z-50">
                      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                        <p className="text-xs font-bold text-[#0c2038] dark:text-white truncate">
                          {user?.displayName || 'Smart Accounting User'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">{user?.email}</p>
                        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400 mt-1">
                          {isDemoMode() ? 'Demo Preview' : user?.role || 'Member'}
                        </p>
                      </div>
                      <div className="py-1.5">
                        {isDemoMode() && (
                          <button
                            type="button"
                            onClick={handleLogout}
                            className="w-full px-4 py-2 text-left text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                          >
                            <ArrowRightToLine size={14} /> Activate / Sign In
                          </button>
                        )}
                        {onReturnToSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              closeAllDropdowns();
                              onReturnToSuperAdmin();
                            }}
                            className="w-full px-4 py-2 text-left text-xs font-semibold text-[#0c2038] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                          >
                            <ShieldCheck size={14} className="text-teal-700 dark:text-teal-400" /> Return to Super Admin
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            closeAllDropdowns();
                            navigate('/settings?tab=configure');
                          }}
                          className="w-full px-4 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                        >
                          <SettingsIcon size={14} /> Settings &amp; Preferences
                        </button>
                        <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                        <button
                          type="button"
                          onClick={handleLogout}
                          className="w-full px-4 py-2 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2.5 cursor-pointer"
                        >
                          <LogOut size={14} /> {t('logout', 'Sign Out')}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>
        )}

        {/* Main Workspace Canvas */}
        <main
          className={`flex-1 min-w-0 min-h-0 ${
            isEdgeToEdgeScreen
              ? 'overflow-hidden bg-white dark:bg-slate-900 p-0'
              : 'overflow-y-auto bg-[#f4f6f9] dark:bg-[#07111e] p-4 sm:p-6 custom-scrollbar'
          } print:p-0 print:overflow-visible print:bg-white`}
        >
          <Outlet />
        </main>
      </div>

      {/* AI Financial Insights Modal */}
      {isAiInsightModalOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 no-print">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[82vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
            <div className="px-5 py-4 bg-white dark:bg-[#0f1f33] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-teal-50 dark:bg-teal-500/15 border border-teal-200 dark:border-teal-500/30 rounded-xl text-teal-700 dark:text-teal-300">
                  <Sparkles size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">AI Financial Insights</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Automated Statement Review &amp; Health Analysis</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAiInsightModalOpen(false)}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 prose prose-sm max-w-none bg-slate-50 dark:bg-slate-950/50 text-slate-800 dark:text-slate-100">
              {aiInsightError ? (
                <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 p-5 rounded-xl space-y-3">
                  <div className="font-bold text-sm">Could not generate AI Financial Insights</div>
                  <p className="text-xs leading-relaxed">{aiInsightError}</p>
                  <button
                    type="button"
                    onClick={handleOpenAiInsights}
                    className="px-4 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : aiInsightText ? (
                <div className="markdown-body bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
                  <Markdown>{aiInsightText}</Markdown>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-4">
                  <Loader2 size={36} className="animate-spin text-teal-600 dark:text-teal-400" />
                  <p className="font-semibold text-[#0c2038] dark:text-slate-200 text-sm">
                    Analyzing your financial statements...
                  </p>
                </div>
              )}
            </div>
            <div className="px-5 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setIsAiInsightModalOpen(false)}
                className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-semibold text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <AiAssistantWidget />
    </div>
  );
}
