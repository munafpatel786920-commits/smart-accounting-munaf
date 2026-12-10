import React, { useState, useEffect } from 'react';
import { Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LayoutGrid,
  BookOpen,
  FileText,
  Package,
  BarChart3,
  Settings,
  LogOut,
  Search,
  Calculator as CalcIcon,
  Keyboard,
  Building2,
  ChevronDown,
  Check,
  Wifi,
  WifiOff,
  Globe,
  ShieldCheck,
  Plus,
  Receipt,
  ShoppingCart,
  ArrowDownLeft,
  ArrowUpRight,
  UserPlus,
  PackagePlus,
  Compass,
  Menu,
  X,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Layers,
  Warehouse,
  Scale,
  Ruler,
  Briefcase,
  PieChart,
  Landmark,
  FolderTree,
  Maximize2,
  Minimize2,
  Sun,
  Moon
} from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { User } from '../types';
import { authService } from '../services/dataService';
import { getCountryTaxInfo } from '../constants';
import { useFullscreen } from '../lib/useFullscreen';
import { useTheme } from '../lib/useTheme';
import GoToModal from './GoToModal';
import Calculator from './Calculator';
import ShortcutsHelp from './ShortcutsHelp';

interface LayoutProps {
  user: User;
  onReturnToSuperAdmin?: () => void;
}

export default function Layout({ user, onReturnToSuperAdmin }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const { activeCompany, companies, setActiveCompany, isOfflineMode } = useCompany();
  const location = useLocation();
  const navigate = useNavigate();

  const [isGoToOpen, setIsGoToOpen] = useState(false);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isShortcutsHelpOpen, setIsShortcutsHelpOpen] = useState(false);
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const { isDark, toggleTheme } = useTheme();
  const [layoutMode, setLayoutMode] = useState<'classic' | 'sidebar'>(() => {
    try {
      const saved = localStorage.getItem('smartAccounting_layoutMode');
      return saved === 'sidebar' ? 'sidebar' : 'classic';
    } catch {
      return 'classic';
    }
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smartAccounting_sidebarCollapsed') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('smartAccounting_layoutMode', layoutMode);
    } catch {
      // Ignore storage errors
    }
  }, [layoutMode]);

  useEffect(() => {
    try {
      localStorage.setItem('smartAccounting_sidebarCollapsed', String(sidebarCollapsed));
    } catch {
      // Ignore storage errors
    }
  }, [sidebarCollapsed]);

  const goBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.altKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setIsGoToOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsGoToOpen(prev => !prev);
      }
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setIsCalculatorOpen(prev => !prev);
      }
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setIsShortcutsHelpOpen(prev => !prev);
      }
      if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        navigate('/');
      }
      if (e.altKey && e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
          return;
        }
        if (companyDropdownOpen) {
          e.preventDefault();
          setCompanyDropdownOpen(false);
          return;
        }
        if (quickCreateOpen) {
          e.preventDefault();
          setQuickCreateOpen(false);
          return;
        }
        if (mobileNavOpen) {
          e.preventDefault();
          setMobileNavOpen(false);
          return;
        }
        if (isGoToOpen || isCalculatorOpen || isShortcutsHelpOpen) {
          return;
        }
        if (location.pathname === '/' || location.pathname === '/gateway') {
          return;
        }
        if (document.querySelector('[data-global-modal="true"], [data-easy-picker-dropdown="true"], .fixed.inset-0')) {
          return;
        }
        e.preventDefault();
        goBack();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, toggleFullscreen, companyDropdownOpen, quickCreateOpen, mobileNavOpen, isGoToOpen, isCalculatorOpen, isShortcutsHelpOpen, location.pathname]);

  useEffect(() => {
    setQuickCreateOpen(false);
    setCompanyDropdownOpen(false);
    setMobileNavOpen(false);
  }, [location.pathname, location.search]);

  const handleLogout = async () => {
    await authService.signOut();
  };

  const changeLanguage = (lang: string) => {
    i18n.changeLanguage(lang);
  };

  const isActiveRoute = (path: string) => {
    if (path === '/') {
      return location.pathname === '/' || location.pathname === '/gateway';
    }
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const topNavLinks = [
    { path: '/', label: 'Classic Menu', icon: Compass },
    { path: '/vouchers', label: t('vouchers', 'Vouchers'), icon: FileText },
    { path: '/ledgers', label: t('ledgers', 'Ledgers'), icon: BookOpen },
    { path: '/inventory', label: t('inventory', 'Inventory'), icon: Package },
    { path: '/reports', label: t('reports', 'Reports'), icon: BarChart3 },
    { path: '/dashboard', label: t('dashboard', 'Dashboard'), icon: LayoutGrid },
  ];

  const sidebarSections: {
    title: string;
    items: { path: string; label: string; icon: React.ComponentType<{ size?: number; className?: string }>; exactReports?: boolean }[];
  }[] = [
    {
      title: 'Overview',
      items: [
        { path: '/dashboard', label: t('dashboard', 'Dashboard'), icon: LayoutGrid },
        { path: '/', label: 'Classic Menu', icon: Compass },
      ]
    },
    {
      title: 'Transactions',
      items: [
        { path: '/vouchers', label: t('vouchers', 'Vouchers'), icon: FileText },
        { path: '/reports?type=DAYBOOK', label: t('day_book', 'Day Book'), icon: BookOpen },
      ]
    },
    {
      title: 'Masters & Stock',
      items: [
        { path: '/ledgers', label: t('ledgers', 'Ledgers'), icon: BookOpen },
        { path: '/groups', label: 'Account Groups', icon: FolderTree },
        { path: '/inventory', label: t('inventory', 'Stock Items'), icon: Package },
        { path: '/stock-groups', label: 'Stock Groups', icon: Layers },
        { path: '/units', label: t('unit', 'Units'), icon: Ruler },
        { path: '/godowns', label: 'Godowns', icon: Warehouse },
        ...(activeCompany?.enableCostCenters !== false
          ? [{ path: '/cost-centers', label: t('cost_centers', 'Cost Centres'), icon: Briefcase }]
          : []),
        ...(activeCompany?.enableBudgetsAndScenarios !== false
          ? [{ path: '/budgets', label: 'Budgets & Scenarios', icon: Scale }]
          : []),
      ]
    },
    {
      title: 'Reports & Finance',
      items: [
        { path: '/reports', label: t('reports', 'All Reports'), icon: BarChart3, exactReports: true },
        { path: '/reports?type=BS', label: t('balance_sheet', 'Balance Sheet'), icon: PieChart },
        { path: '/reports?type=PL', label: t('profit_and_loss', 'Profit & Loss'), icon: BarChart3 },
        { path: '/reports?type=GST', label: 'GST Reports', icon: Receipt },
        { path: '/reports?type=BRS', label: 'Banking (BRS)', icon: Landmark },
        ...(activeCompany?.enablePayroll
          ? [{ path: '/payroll', label: 'Payroll', icon: Briefcase }]
          : []),
      ]
    },
    {
      title: 'System',
      items: [
        { path: '/company', label: 'Companies', icon: Building2 },
        { path: '/settings', label: t('settings', 'Settings'), icon: Settings },
      ]
    }
  ];

  const isSidebarItemActive = (item: { path: string; exactReports?: boolean }) => {
    if (item.path.includes('?')) {
      return `${location.pathname}${location.search}` === item.path;
    }
    if (item.exactReports) {
      return location.pathname === '/reports' && !location.search;
    }
    return isActiveRoute(item.path);
  };

  const quickActions = [
    {
      label: 'New Sale Bill (Invoice)',
      hint: 'Customer invoice',
      icon: Receipt,
      color: 'text-blue-600 bg-blue-50',
      onClick: () => navigate('/vouchers', { state: { defaultType: 'Sales', viewMode: 'entry' } })
    },
    {
      label: 'Record Purchase Bill',
      hint: 'Supplier bill',
      icon: ShoppingCart,
      color: 'text-amber-600 bg-amber-50',
      onClick: () => navigate('/vouchers', { state: { defaultType: 'Purchase', viewMode: 'entry' } })
    },
    {
      label: 'Receive Money (Receipt)',
      hint: 'From customer',
      icon: ArrowDownLeft,
      color: 'text-emerald-600 bg-emerald-50',
      onClick: () => navigate('/vouchers', { state: { defaultType: 'Receipt', viewMode: 'entry' } })
    },
    {
      label: 'Pay Money (Payment)',
      hint: 'To supplier / expense',
      icon: ArrowUpRight,
      color: 'text-rose-600 bg-rose-50',
      onClick: () => navigate('/vouchers', { state: { defaultType: 'Payment', viewMode: 'entry' } })
    },
    {
      label: 'Add Customer / Party',
      hint: 'New ledger account',
      icon: UserPlus,
      color: 'text-indigo-600 bg-indigo-50',
      onClick: () => navigate('/ledgers?action=create')
    },
    {
      label: 'Add Stock Item',
      hint: 'New product',
      icon: PackagePlus,
      color: 'text-teal-600 bg-teal-50',
      onClick: () => navigate('/inventory?action=create')
    }
  ];

  const anyModalOpen = isGoToOpen || isCalculatorOpen || isShortcutsHelpOpen;

  return (
    <div
      className="h-screen flex flex-col bg-[#e8eef5] font-sans text-slate-900 antialiased overflow-hidden select-none"
      data-global-modal={anyModalOpen ? 'true' : undefined}
    >
      <GoToModal isOpen={isGoToOpen} onClose={() => setIsGoToOpen(false)} />
      <Calculator isOpen={isCalculatorOpen} onClose={() => setIsCalculatorOpen(false)} />
      <ShortcutsHelp isOpen={isShortcutsHelpOpen} onClose={() => setIsShortcutsHelpOpen(false)} />

      {/* Top Classic Executive Navy Bar */}
      <header className="bg-gradient-to-r from-[#0b1f35] via-[#0f2942] to-[#163d66] text-white border-b border-amber-400/25 px-3 sm:px-5 h-12 flex items-center justify-between gap-3 shrink-0 shadow-sm z-30 no-print">
        {/* Zone 1: Brand + Company Switcher */}
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          <Link
            to="/"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 group"
            title="Go to Gateway of Smart Accounting (Alt+M)"
          >
            <img
              src="/assets/aistudio/global_software_square.png"
              alt="Global Software Logo"
              data-keep-light="true"
              className="w-8 h-8 rounded-lg object-contain bg-white border border-white/30 p-0.5 shrink-0 shadow-xs group-hover:ring-2 group-hover:ring-amber-300/60 transition-all"
            />
            <span className="hidden sm:inline text-sm font-bold tracking-tight text-white group-hover:text-amber-300 transition-colors whitespace-nowrap">
              Smart Accounting
            </span>
          </Link>

          <div className="h-5 w-px bg-white/15 hidden sm:block shrink-0" />

          {/* Active Company Switcher Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setCompanyDropdownOpen(prev => !prev)}
              className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 transition-colors text-left cursor-pointer group"
              title="Click to switch company"
            >
              <Building2 size={14} className="text-amber-300 shrink-0" />
              <div className="flex flex-col truncate max-w-[130px] sm:max-w-[210px]">
                <span className="font-bold text-white text-xs leading-tight truncate flex items-center gap-1">
                  {activeCompany?.name || 'Select Company'}
                  <ChevronDown size={12} className={`text-sky-200 transition-transform shrink-0 ${companyDropdownOpen ? 'rotate-180' : ''}`} />
                </span>
                <span className="text-[10px] text-sky-200 font-medium truncate tabular-nums">
                  {activeCompany?.financialYear ? `FY ${activeCompany.financialYear}` : 'Switch Company'}
                  {activeCompany?.gstNumber ? ` · ${activeCompany.taxLabel || (activeCompany.country ? getCountryTaxInfo(activeCompany.country).taxLabel : 'Tax')}` : ''}
                </span>
              </div>
            </button>

            {companyDropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setCompanyDropdownOpen(false)}
                />
                <div className="absolute left-0 mt-2 w-72 sm:w-80 bg-white text-slate-900 rounded-xl shadow-xl border border-slate-200 py-2 z-50">
                  <div className="px-3.5 py-2 border-b border-slate-100 text-[11px] font-bold text-slate-500 flex items-center justify-between">
                    <span>Companies ({companies.length})</span>
                    <span className="text-blue-600">Select Active</span>
                  </div>

                  <div className="max-h-64 overflow-y-auto py-1 px-1.5 space-y-0.5 custom-scrollbar">
                    {companies.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-slate-500 text-center">
                        No companies found.
                      </div>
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
                                localStorage.setItem('activeCompanyId', comp.id);
                              }
                              setCompanyDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-blue-50 text-[#0f2942] font-bold border border-blue-200'
                                : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 truncate">
                              <div className={`w-6 h-6 rounded-md flex items-center justify-center font-bold text-[10px] shrink-0 ${
                                isSelected ? 'bg-[#0f2942] text-amber-300' : 'bg-slate-100 text-slate-600'
                              }`}>
                                {(comp.name || 'C').substring(0, 2).toUpperCase()}
                              </div>
                              <div className="flex flex-col truncate">
                                <span className="font-semibold truncate">
                                  {comp.name} · {comp.currencySymbol || (comp.country === 'India' ? '₹' : (comp.country === 'United States' ? '$' : '¤'))}
                                </span>
                                <span className="text-[11px] text-slate-500 truncate tabular-nums">
                                  {comp.financialYear || 'Active FY'} · {comp.state || comp.country || 'India'}
                                </span>
                              </div>
                            </div>
                            {isSelected && (
                              <Check size={14} className="text-[#0f2942] shrink-0 ml-2" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="pt-1.5 mt-1 border-t border-slate-100 px-3">
                    <button
                      type="button"
                      onClick={() => {
                        setCompanyDropdownOpen(false);
                        navigate('/company');
                      }}
                      className="w-full py-1.5 text-center text-xs font-bold text-blue-700 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                    >
                      + Manage &amp; Create Companies
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Zone 2: Classic Single-Line Top Navigation Links (Classic Mode on Desktop) */}
        {layoutMode === 'classic' ? (
          <nav className="hidden lg:flex items-center gap-1 min-w-0">
            {topNavLinks.map((item) => {
              const active = isActiveRoute(item.path);
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => navigate(item.path)}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 border-b-2 ${
                    active
                      ? 'text-amber-300 border-amber-300'
                      : 'text-sky-100 border-transparent hover:text-white hover:border-white/40'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        ) : (
          <div className="hidden lg:flex items-center">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(prev => !prev)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-300 border border-white/15 transition-colors cursor-pointer"
              title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </div>
        )}

        {/* Zone 3: Layout Switcher, Quick Entry, Go To Search, Utilities & Logout */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Classic Menu vs Sidebar Mode Toggle */}
          <div
            className="hidden sm:flex items-center bg-white/10 border border-white/15 rounded-lg p-0.5 shrink-0"
            title="Switch between Classic Menu and Sidebar style"
          >
            <button
              type="button"
              onClick={() => setLayoutMode('classic')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                layoutMode === 'classic'
                  ? 'bg-amber-400 text-slate-950 shadow-2xs'
                  : 'text-sky-100 hover:text-white'
              }`}
            >
              <Compass size={12} />
              <span className="hidden md:inline">Classic</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('sidebar')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                layoutMode === 'sidebar'
                  ? 'bg-amber-400 text-slate-950 shadow-2xs'
                  : 'text-sky-100 hover:text-white'
              }`}
            >
              <PanelLeft size={12} />
              <span className="hidden md:inline">Sidebar</span>
            </button>
          </div>

          {/* 1-Click Quick Entry Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setQuickCreateOpen(prev => !prev)}
              className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Quickly create Bill, Payment, Party or Item"
            >
              <Plus size={14} />
              <span className="hidden sm:inline">Quick Entry</span>
              <ChevronDown size={12} className={`transition-transform ${quickCreateOpen ? 'rotate-180' : ''}`} />
            </button>

            {quickCreateOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setQuickCreateOpen(false)} />
                <div className="absolute right-0 mt-2 w-64 bg-white text-slate-900 rounded-xl shadow-xl border border-slate-200 py-2 z-50">
                  <div className="px-3.5 py-1.5 border-b border-slate-100 text-[11px] font-bold text-slate-500">
                    1-Click Fast Entry
                  </div>
                  <div className="p-1.5 space-y-0.5">
                    {quickActions.map((act) => {
                      const Icon = act.icon;
                      return (
                        <button
                          key={act.label}
                          type="button"
                          onClick={() => {
                            setQuickCreateOpen(false);
                            act.onClick();
                          }}
                          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${act.color}`}>
                            <Icon size={14} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-800 truncate">{act.label}</div>
                            <div className="text-[11px] text-slate-500 truncate">{act.hint}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Universal Search / Go To (Ctrl+K / Alt+G) */}
          <button
            type="button"
            onClick={() => setIsGoToOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Search pages, parties, items (Ctrl+K or Alt+G)"
          >
            <Search size={14} className="text-amber-300" />
            <span className="hidden xl:inline">Go To</span>
            <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] bg-white/15 text-amber-200 rounded font-mono font-semibold">
              Ctrl+K
            </kbd>
          </button>

          {/* Calculator (Alt+C) */}
          <button
            type="button"
            onClick={() => setIsCalculatorOpen(!isCalculatorOpen)}
            className="hidden sm:flex p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-300 transition-colors cursor-pointer border border-white/15"
            title="Calculator (Alt+C)"
          >
            <CalcIcon size={15} />
          </button>

          {/* Shortcuts Guide (Alt+H) */}
          <button
            type="button"
            onClick={() => setIsShortcutsHelpOpen(!isShortcutsHelpOpen)}
            className="hidden sm:flex p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-sky-200 transition-colors cursor-pointer border border-white/15"
            title="Shortcuts Help (Alt+H)"
          >
            <Keyboard size={15} />
          </button>

          {/* Settings */}
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className={`hidden sm:flex p-1.5 rounded-lg transition-colors cursor-pointer border ${
              isActiveRoute('/settings')
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-white/10 hover:bg-white/20 text-slate-200 border-white/15'
            }`}
            title={t('settings', 'Settings')}
          >
            <Settings size={15} />
          </button>

          {/* Light / Dark Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className={`flex p-1.5 rounded-lg transition-colors cursor-pointer border ${
              isDark
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-white/10 hover:bg-white/20 text-amber-300 border-white/15'
            }`}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {isDark ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          {/* Full Screen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className={`flex p-1.5 rounded-lg transition-colors cursor-pointer border ${
              isFullscreen
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-white/10 hover:bg-white/20 text-amber-300 border-white/15'
            }`}
            title={isFullscreen ? 'Exit Full Screen (Esc / Alt+F11)' : 'Full Screen (Alt+F11 / F11)'}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>

          {/* Language Selector */}
          <div className="relative hidden md:flex items-center">
            <Globe size={13} className="absolute left-2 text-amber-300 pointer-events-none" />
            <select
              value={i18n.language || 'en'}
              onChange={(e) => changeLanguage(e.target.value)}
              className="pl-6 pr-1.5 py-1.5 text-xs font-semibold bg-white/10 hover:bg-white/15 border border-white/15 rounded-lg text-white outline-none cursor-pointer [&>option]:text-slate-900"
            >
              <option value="en">EN</option>
              <option value="hi">हिंदी</option>
              <option value="gu">ગુજ</option>
            </select>
          </div>

          {onReturnToSuperAdmin && (
            <button
              type="button"
              onClick={onReturnToSuperAdmin}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-300 text-xs font-bold border border-amber-400/30 transition-all cursor-pointer whitespace-nowrap shrink-0"
              title="Return to Super Admin Control Center"
            >
              <ShieldCheck size={14} />
              <span className="hidden xl:inline">Super Admin</span>
            </button>
          )}

          {/* Logout */}
          <button
            type="button"
            onClick={handleLogout}
            title={`${t('logout', 'Logout')} (${user?.displayName || user?.email})`}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500/30 text-slate-200 hover:text-rose-200 border border-white/15 transition-colors cursor-pointer shrink-0"
          >
            <LogOut size={15} />
          </button>

          {/* Mobile Menu Toggle (< lg) */}
          <button
            type="button"
            onClick={() => setMobileNavOpen(prev => !prev)}
            className="lg:hidden p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer"
            title="Menu"
          >
            {mobileNavOpen ? <X size={17} /> : <Menu size={17} />}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer / Dropdown (< lg) */}
      {mobileNavOpen && (
        layoutMode === 'sidebar' ? (
          <div className="lg:hidden fixed inset-0 z-50 flex no-print">
            <div
              className="fixed inset-0 bg-slate-900/50 backdrop-blur-2xs"
              onClick={() => setMobileNavOpen(false)}
            />
            <aside className="relative w-68 max-w-[85vw] h-full bg-gradient-to-b from-[#0b1f35] via-[#0f2942] to-[#0a1c2e] text-white border-r border-amber-400/20 flex flex-col shadow-2xl z-10">
              <div className="px-4 h-14 border-b border-white/10 flex items-center justify-between shrink-0">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Navigation Menu
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="px-3 py-2 border-b border-white/10 flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setLayoutMode('classic');
                    setMobileNavOpen(false);
                  }}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-sky-100 hover:bg-white/20 cursor-pointer"
                >
                  <Compass size={13} />
                  <span>Classic</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('sidebar')}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold bg-amber-400 text-slate-950 cursor-pointer"
                >
                  <PanelLeft size={13} />
                  <span>Sidebar</span>
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-3 custom-scrollbar">
                {sidebarSections.map((section) => (
                  <div key={section.title}>
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-amber-300/80">
                      {section.title}
                    </div>
                    <div className="space-y-0.5 mt-0.5">
                      {section.items.map((item) => {
                        const active = isSidebarItemActive(item);
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.path}
                            type="button"
                            onClick={() => {
                              navigate(item.path);
                              setMobileNavOpen(false);
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-amber-400 text-slate-950 font-bold shadow-xs'
                                : 'text-sky-100 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <Icon size={15} className="shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </aside>
          </div>
        ) : (
          <div className="lg:hidden bg-[#0f2942] text-white border-b border-white/15 px-3 py-2.5 space-y-2 z-20 no-print">
            <div className="flex items-center gap-1.5 pb-1 border-b border-white/10">
              <button
                type="button"
                onClick={() => setLayoutMode('classic')}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold bg-amber-400 text-slate-950 cursor-pointer"
              >
                <Compass size={13} />
                <span>Classic Menu</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('sidebar')}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-sky-100 hover:bg-white/20 cursor-pointer"
              >
                <PanelLeft size={13} />
                <span>Sidebar View</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {topNavLinks.map((item) => {
                const active = isActiveRoute(item.path);
                const Icon = item.icon;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => navigate(item.path)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                      active ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-sky-100 hover:bg-white/15'
                    }`}
                  >
                    <Icon size={14} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => navigate('/company')}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 text-sky-100 hover:bg-white/15 cursor-pointer"
              >
                <Building2 size={14} />
                <span>Company</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/settings')}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 text-sky-100 hover:bg-white/15 cursor-pointer"
              >
                <Settings size={14} />
                <span>Settings</span>
              </button>
            </div>
          </div>
        )
      )}

      {/* Workspace Shell (Sidebar + Main Canvas) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {layoutMode === 'sidebar' && (
          <aside
            className={`hidden lg:flex flex-col shrink-0 bg-gradient-to-b from-[#0b1f35] via-[#0f2942] to-[#091a2d] text-white border-r border-amber-400/20 transition-all duration-200 no-print ${
              sidebarCollapsed ? 'w-16' : 'w-60'
            }`}
          >
            <nav className="flex-1 min-h-0 overflow-y-auto px-2 py-3 space-y-3 custom-scrollbar">
              {sidebarSections.map((section) => (
                <div key={section.title}>
                  {!sidebarCollapsed ? (
                    <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-widest text-amber-300/80">
                      {section.title}
                    </div>
                  ) : (
                    <div className="mx-2 my-1 border-t border-white/10" />
                  )}
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const active = isSidebarItemActive(item);
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => navigate(item.path)}
                          title={sidebarCollapsed ? item.label : undefined}
                          className={`w-full flex items-center ${
                            sidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2'
                          } rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-400 text-slate-950 font-bold shadow-xs'
                              : 'text-sky-100/90 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <Icon size={15} className="shrink-0" />
                          {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            {/* Bottom Sidebar Toggle & Classic Quick Link */}
            <div className="p-2 border-t border-white/10 shrink-0 space-y-1">
              {!sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setLayoutMode('classic')}
                  className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-amber-200 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Compass size={13} />
                    <span>Switch to Classic</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSidebarCollapsed(prev => !prev)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-sky-200 text-[11px] font-semibold transition-colors cursor-pointer"
                title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              >
                {sidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
                {!sidebarCollapsed && <span>Collapse</span>}
              </button>
            </div>
          </aside>
        )}

        {/* Main Workspace Canvas */}
        <main className={`flex-1 min-w-0 min-h-0 overflow-y-auto bg-[#e8eef5] ${isActiveRoute('/') ? 'p-3 sm:p-4' : 'p-4 sm:p-5'} print:p-0 print:overflow-visible print:bg-white`}>
          <Outlet />
        </main>
      </div>

      {/* Classic Menu Bottom Quick Function Bar */}
      <footer className="bg-[#0f2942] text-white py-1.5 px-3 sm:px-5 flex items-center justify-between gap-3 text-[11px] font-mono no-print border-t border-slate-700/60 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {!isActiveRoute('/') && (
            <button
              type="button"
              onClick={goBack}
              className="px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 bg-white/15 hover:bg-rose-600 text-amber-200 hover:text-white font-bold"
              title="Go Back (Esc)"
            >
              Esc: Back
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/') ? 'bg-amber-400 text-slate-950 font-bold' : 'bg-white/10 hover:bg-blue-600 text-white'
            }`}
          >
            Alt+M: Classic Menu
          </button>
          <button
            type="button"
            onClick={() => navigate('/company')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/company') ? 'bg-blue-600 text-white font-bold' : 'bg-white/10 hover:bg-blue-600 text-white'
            }`}
          >
            Company
          </button>
          <button
            type="button"
            onClick={() => navigate('/vouchers')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/vouchers') ? 'bg-blue-600 text-white font-bold' : 'bg-white/10 hover:bg-blue-600 text-white'
            }`}
          >
            Vouchers
          </button>
          <button
            type="button"
            onClick={() => navigate('/ledgers')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/ledgers') ? 'bg-blue-600 text-white font-bold' : 'bg-white/10 hover:bg-blue-600 text-white'
            }`}
          >
            Ledgers
          </button>
          <button
            type="button"
            onClick={() => navigate('/inventory')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/inventory') ? 'bg-blue-600 text-white font-bold' : 'bg-white/10 hover:bg-blue-600 text-white'
            }`}
          >
            Stock
          </button>
          <button
            type="button"
            onClick={() => navigate('/reports')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/reports') ? 'bg-blue-600 text-white font-bold' : 'bg-white/10 hover:bg-blue-600 text-white'
            }`}
          >
            Reports
          </button>
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className={`px-2.5 py-1 rounded cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              isActiveRoute('/dashboard') ? 'bg-amber-400 text-slate-950 font-bold' : 'bg-amber-400/20 hover:bg-amber-400 hover:text-slate-950 text-amber-300 font-semibold'
            }`}
          >
            Dashboard
          </button>
        </div>

        <div className="hidden md:flex items-center gap-3 text-[11px] shrink-0">
          <span className="text-sky-200 truncate max-w-[160px]">
            {user?.displayName || user?.email?.split('@')[0]}
          </span>
          <span className="text-white/30">·</span>
          <span className={`inline-flex items-center gap-1 font-semibold ${isOfflineMode ? 'text-amber-300' : 'text-emerald-300'}`}>
            {isOfflineMode ? <WifiOff size={12} /> : <Wifi size={12} />}
            <span>{isOfflineMode ? 'Offline' : 'Cloud'}</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
