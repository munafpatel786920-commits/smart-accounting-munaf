import React, { useState, useEffect, useCallback } from 'react';
import { Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LogOut,
  Search,
  Calculator as CalcIcon,
  Building2,
  ChevronDown,
  Check,
  Globe,
  ShieldCheck,
  Maximize2,
  Minimize2,
  Sun,
  Moon,
  Calendar,
  HelpCircle,
  ArrowLeft,
  ArrowRightToLine,
  Bot,
  X,
  Loader2,
  Sparkles,
} from 'lucide-react';
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import { getFinancialInsights } from '../services/geminiService';
import { calculateFinancialSummary } from '../lib/voucherUtils';
import { dataService } from '../services/dataService';
import { Ledger, Product, Voucher } from '../types';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkingDate } from '../contexts/WorkingDateContext';
import { User } from '../types';
import { authService, isDemoMode } from '../services/dataService';
import { getCountryTaxInfo } from '../constants';
import { useFullscreen } from '../lib/useFullscreen';
import { useTheme } from '../lib/useTheme';
import { useTallyGlobalKeyboard } from '../lib/useTallyGlobalKeyboard';
import GoToModal from './GoToModal';
import Calculator from './Calculator';
import ShortcutsHelp from './ShortcutsHelp';
import QuickTour from './QuickTour';
import DemoVideoModal from './DemoVideoModal';
import AiAssistantWidget from './AiAssistantWidget';

interface LayoutProps {
  user: User;
  onReturnToSuperAdmin?: () => void;
}

function formatPeriodBadge(financialYear?: string): string {
  const fy = (financialYear || '2026-27').trim();
  const match = fy.match(/^(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  return `01-04-${startYear} – 31-03-${startYear + 1}`;
}

export default function Layout({ user, onReturnToSuperAdmin }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const { activeCompany, companies, setActiveCompany } = useCompany();
  const { workingDate, formattedWorkingDate, openDateModal } = useWorkingDate();
  const location = useLocation();
  const navigate = useNavigate();

  const [isGoToOpen, setIsGoToOpen] = useState(false);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isShortcutsHelpOpen, setIsShortcutsHelpOpen] = useState(false);
  const [isQuickTourOpen, setIsQuickTourOpen] = useState(false);
  const [isDemoVideoOpen, setIsDemoVideoOpen] = useState(false);
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [isAiInsightModalOpen, setIsAiInsightModalOpen] = useState(false);
  const [aiInsightLoading, setAiInsightLoading] = useState(false);
  const [aiInsightError, setAiInsightError] = useState<string | null>(null);
  const [aiInsightText, setAiInsightText] = useState<string | null>(null);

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
        .filter(l => (l.group || '').trim().toLowerCase() === 'cash-in-hand' || ['cash', 'cash a/c'].includes((l.name || '').trim().toLowerCase()))
        .reduce((s, l) => s + (Number(financialSummary.ledgerBalances[l.id!]) || 0), 0);
      const bankBalance = ledgers
        .filter(l => ['bank accounts', 'bank account', 'bank occ a/c', 'bank od a/c'].includes((l.group || '').trim().toLowerCase()))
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
      const msg = err?.message || 'Failed to generate financial insights';
      setAiInsightError(msg);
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

  const isGatewayScreen = location.pathname === '/' || location.pathname === '/gateway';
  const isVoucherScreen = location.pathname.startsWith('/vouchers');
  const isEdgeToEdgeScreen =
    isGatewayScreen ||
    location.pathname === '/dashboard' ||
    isVoucherScreen ||
    location.pathname.startsWith('/masters') ||
    location.pathname.startsWith('/ledgers') ||
    location.pathname.startsWith('/inventory') ||
    location.pathname.startsWith('/price-lists') ||
    location.pathname.startsWith('/cheques');

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  }, [navigate]);

  const openVoucherScreen = useCallback(
    (type: string) => {
      if (location.pathname.startsWith('/vouchers')) {
        window.dispatchEvent(new CustomEvent('tally-switch-voucher', { detail: { type } }));
      } else {
        navigate('/vouchers', { state: { defaultType: type, viewMode: 'entry', ts: Date.now() } });
      }
    },
    [location.pathname, navigate]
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

  // Keep global ERP keyboard navigation active without visual shortcut sidebars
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
        if (companyDropdownOpen) {
          e.preventDefault();
          setCompanyDropdownOpen(false);
          return;
        }
        if (isGoToOpen || isCalculatorOpen || isShortcutsHelpOpen || isQuickTourOpen || isDemoVideoOpen) {
          return;
        }
        if (location.pathname === '/' || location.pathname === '/gateway' || location.pathname === '/dashboard') {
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
    isGoToOpen,
    isCalculatorOpen,
    isShortcutsHelpOpen,
    isQuickTourOpen,
    isDemoVideoOpen,
    location.pathname,
    openDateModal,
    openVoucherScreen,
    openOtherVouchersModal,
    triggerAltCreate,
    triggerSearchFocus,
    triggerCtrlSave,
    goBack,
  ]);

  useEffect(() => {
    setCompanyDropdownOpen(false);
  }, [location.pathname, location.search]);

  const handleLogout = async () => {
    await authService.signOut();
  };

  const changeLanguage = (lang: string) => {
    i18n.changeLanguage(lang);
  };

  const anyModalOpen = isGoToOpen || isCalculatorOpen || isShortcutsHelpOpen || isQuickTourOpen || isDemoVideoOpen;
  const userInitial = (user?.displayName || user?.email || 'U').trim().charAt(0).toUpperCase();

  return (
    <div
      className="classic-app-shell h-screen flex flex-col bg-[#f4f6f9] dark:bg-slate-950 font-sans text-slate-900 antialiased overflow-hidden select-none"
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

      {/* Slim Classic Top Shell Header (hidden on /vouchers which owns its full-screen navy header) */}
      {!isVoucherScreen && (
      <header className="bg-[#0c2038] text-white border-b border-white/10 px-3 sm:px-4 h-11 flex items-center justify-between gap-2 shrink-0 z-30 no-print">
        {/* Left: Brand + Optional Back to Smart Desk */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <Link
            to="/gateway"
            className="flex items-center gap-2 whitespace-nowrap shrink-0 group"
            title="Smart Desk (Gateway)"
          >
            <img
              src="/assets/aistudio/global_software_square.png"
              alt="Smart Accounting Logo"
              data-keep-light="true"
              className="w-6.5 h-6.5 rounded object-contain bg-white border border-white/25 p-0.5 shrink-0"
            />
            <span className="text-[13px] font-bold tracking-tight text-white group-hover:text-slate-200 transition-colors whitespace-nowrap">
              Smart Accounting <span className="hidden sm:inline font-medium text-slate-300">(AI Edition)</span>
            </span>
          </Link>

          {!isGatewayScreen && (
            <button
              type="button"
              onClick={() => navigate('/gateway')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold border border-white/20 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              title="Back to Smart Desk (Esc)"
            >
              <ArrowLeft size={12} />
              <span>Smart Desk</span>
            </button>
          )}
        </div>

        {/* Right: Company Dropdown, Date/Period, License, Calc, Go To, Fullscreen, Help, Theme, Logout */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
          {/* Active Company Selector */}
          <div className="relative" data-tour="company-switcher">
            <button
              type="button"
              onClick={() => setCompanyDropdownOpen((prev) => !prev)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-white/10 hover:bg-white/15 border border-white/20 transition-colors text-left cursor-pointer max-w-[160px] sm:max-w-[230px]"
              title="Switch Active Company (F3)"
            >
              <Building2 size={12} className="text-slate-300 shrink-0" />
              <span className="font-semibold text-white text-[11.5px] truncate">
                {activeCompany?.name || 'Select Company'}
              </span>
              <ChevronDown
                size={11}
                className={`text-slate-300 transition-transform shrink-0 ${companyDropdownOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {companyDropdownOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setCompanyDropdownOpen(false)} />
                <div className="absolute right-0 mt-1.5 w-72 sm:w-80 bg-white text-slate-900 rounded-md shadow-xl border border-slate-200 py-2 z-50">
                  <div className="px-3.5 py-1.5 border-b border-slate-100 text-[11px] font-bold text-slate-500 flex items-center justify-between">
                    <span>Companies ({companies.length})</span>
                    <span className="text-[#0c2038]">Select Active</span>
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
                              setCompanyDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded text-left text-xs transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-blue-50 text-[#0c2038] font-bold border border-blue-200'
                                : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 truncate">
                              <div
                                className={`w-6 h-6 rounded flex items-center justify-center font-bold text-[10px] shrink-0 ${
                                  isSelected ? 'bg-[#0c2038] text-amber-300' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {(comp.name || 'C').substring(0, 2).toUpperCase()}
                              </div>
                              <div className="flex flex-col truncate">
                                <span className="font-semibold truncate">
                                  {comp.name} ·{' '}
                                  {comp.currencySymbol ||
                                    (comp.country === 'India' ? '₹' : comp.country === 'United States' ? '$' : '¤')}
                                </span>
                                <span className="text-[11px] text-slate-500 truncate tabular-nums">
                                  {comp.financialYear || 'Active FY'} · {comp.state || comp.country || 'India'}
                                </span>
                              </div>
                            </div>
                            {isSelected && <Check size={14} className="text-[#0c2038] shrink-0 ml-2" />}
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
                      className="w-full py-1.5 text-center text-xs font-bold text-[#0c2038] hover:bg-slate-100 rounded transition-colors cursor-pointer"
                    >
                      + Manage &amp; Create Companies
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Financial Period + Working Date (F2) */}
          <button
            type="button"
            onClick={openDateModal}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-white/10 hover:bg-white/15 border border-white/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title={`Working Date: ${formattedWorkingDate} (Press F2 to change)`}
          >
            <Calendar size={12} className="text-slate-300 shrink-0" />
            <span className="text-[11px] font-mono font-semibold text-white tabular-nums">
              {formatPeriodBadge(activeCompany?.financialYear)}
            </span>
          </button>

          {/* Activate / Login in Demo Mode */}
          {isDemoMode() && (
            <button
              type="button"
              onClick={handleLogout}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-white text-[#0c2038] hover:bg-slate-200 border border-slate-300 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Activate or sign in with your company license"
            >
              <ArrowRightToLine size={12} />
              <span>Activate / Login</span>
            </button>
          )}

          {/* Calculator (Alt+K) */}
          <button
            type="button"
            onClick={() => setIsCalculatorOpen(!isCalculatorOpen)}
            className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-[2px] bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium border border-white/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Calculator (Alt+K)"
          >
            <CalcIcon size={12} className="text-slate-300" />
            <span className="hidden xl:inline">Calc</span>
          </button>

          {/* Go To (Ctrl+K) */}
          <button
            type="button"
            data-tour="goto-search"
            onClick={() => setIsGoToOpen(true)}
            className="flex items-center gap-1 px-2 py-1 rounded-[2px] bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium border border-white/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Go To Search (Ctrl+K or Alt+G)"
          >
            <Search size={12} className="text-slate-300" />
            <span className="hidden xl:inline">Go To</span>
          </button>

          {/* Full Screen Toggle (Alt+F11) */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-[2px] bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium border border-white/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title={isFullscreen ? 'Exit Full Screen (Alt+F11)' : 'Full Screen (Alt+F11)'}
          >
            {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            <span className="hidden xl:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          {/* Help / Shortcuts (F1 / Alt+H) */}
          <button
            type="button"
            onClick={() => setIsShortcutsHelpOpen(!isShortcutsHelpOpen)}
            className="hidden sm:flex p-1.5 rounded-[2px] bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer border border-white/20"
            title="Keyboard Shortcuts (F1 or Alt+H)"
          >
            <HelpCircle size={13} />
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className={`flex p-1.5 rounded-[2px] transition-colors cursor-pointer border ${
              isDark
                ? 'bg-slate-200 text-[#0c2038] border-slate-300'
                : 'bg-white/10 hover:bg-white/20 text-slate-200 border-white/20'
            }`}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {isDark ? <Sun size={13} /> : <Moon size={13} />}
          </button>

          {/* Language Selector */}
          <div className="relative hidden xl:flex items-center">
            <Globe size={11} className="absolute left-1.5 text-slate-300 pointer-events-none" />
            <select
              value={i18n.language || 'en'}
              onChange={(e) => changeLanguage(e.target.value)}
              className="pl-4.5 pr-1 py-1 text-[10.5px] font-semibold bg-white/10 hover:bg-white/15 border border-white/20 rounded-[2px] text-white outline-none cursor-pointer [&>option]:text-slate-900"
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
              className="flex items-center gap-1 px-2 py-1 rounded-[2px] bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold border border-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Return to Super Admin Control Center"
            >
              <ShieldCheck size={12} />
              <span className="hidden xl:inline">Super Admin</span>
            </button>
          )}

          {/* User Badge + Sign Out */}
          <div className="flex items-center gap-1 shrink-0">
            <div
              className="hidden sm:flex w-6.5 h-6.5 rounded-[2px] bg-white/15 text-white text-[11px] font-bold items-center justify-center border border-white/25"
              title={`${user?.displayName || user?.email || 'User'}${activeCompany?.taxLabel ? ` · ${getCountryTaxInfo(activeCompany.country || 'India').taxLabel}` : ''}`}
            >
              {userInitial}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title={`${t('logout', 'Sign Out')} (${user?.displayName || user?.email})`}
              className="p-1.5 rounded-[2px] bg-white/10 hover:bg-white/20 text-slate-200 border border-white/20 transition-colors cursor-pointer shrink-0"
            >
              <LogOut size={13} />
            </button>
          </div>
        </div>
      </header>
      )}

      {/* Full-Screen Main Canvas */}
      <main
        className={`flex-1 min-w-0 min-h-0 ${
          isEdgeToEdgeScreen
            ? 'overflow-hidden bg-white dark:bg-slate-900 p-0'
            : 'overflow-y-auto bg-[#f4f6f9] dark:bg-slate-950 p-2.5 sm:p-3.5'
        } print:p-0 print:overflow-visible print:bg-white`}
      >
        <Outlet />
      </main>

      {/* Authentic Tally Prime Slim Bottom Function-Key Bar (Mouse + Keyboard) */}
      {!isVoucherScreen && (
        <footer className="bg-[#e9edf2] dark:bg-[#0d1c2e] border-t border-slate-300 dark:border-slate-700 px-2 h-7 flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-print">
          <div className="flex items-center gap-0.5 shrink-0">
            {[
              { key: 'F1', label: 'Help', onClick: () => setIsShortcutsHelpOpen(true) },
              { key: 'F2', label: 'Date', onClick: () => openDateModal() },
              { key: 'F3', label: 'Company', onClick: () => setCompanyDropdownOpen((p) => !p) },
              { key: 'F4', label: 'Contra', onClick: () => openVoucherScreen('Contra') },
              { key: 'F5', label: 'Pay', onClick: () => openVoucherScreen('Payment') },
              { key: 'F6', label: 'Rcpt', onClick: () => openVoucherScreen('Receipt') },
              { key: 'F7', label: 'Jrnl', onClick: () => openVoucherScreen('Journal') },
              { key: 'F8', label: 'Sales', onClick: () => openVoucherScreen('Sales') },
              { key: 'F9', label: 'Pur', onClick: () => openVoucherScreen('Purchase') },
              { key: 'F10', label: 'Other', onClick: () => openOtherVouchersModal() },
              { key: 'F11', label: 'Feat', onClick: () => navigate('/settings?tab=features') },
              { key: 'F12', label: 'Config', onClick: () => navigate('/settings?tab=configure') },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] text-[10.5px] font-mono bg-white dark:bg-slate-800 hover:bg-[#fef9c3] dark:hover:bg-[#293818] text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer whitespace-nowrap transition-colors"
                title={`${item.label} (${item.key})`}
              >
                <span className="font-bold text-[#0c2038] dark:text-slate-100">{item.key}</span>
                <span className="text-slate-600 dark:text-slate-300 hidden md:inline">{item.label}</span>
              </button>
            ))}
          </div>
          <div className="hidden lg:flex items-center gap-1 shrink-0 font-mono text-[10.5px]">
            <button
              type="button"
              onClick={triggerAltCreate}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-white dark:bg-slate-800 hover:bg-[#fef9c3] border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <strong className="text-[#0c2038] dark:text-slate-100">Alt+C</strong> Create
            </button>
            <button
              type="button"
              onClick={() => setIsGoToOpen(true)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-white dark:bg-slate-800 hover:bg-[#fef9c3] border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <strong className="text-[#0c2038] dark:text-slate-100">Alt+G</strong> Go To
            </button>
            <button
              type="button"
              onClick={() => setIsCalculatorOpen((p) => !p)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-white dark:bg-slate-800 hover:bg-[#fef9c3] border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <strong className="text-[#0c2038] dark:text-slate-100">Alt+K</strong> Calc
            </button>
            <button
              type="button"
              onClick={triggerCtrlSave}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-white dark:bg-slate-800 hover:bg-[#fef9c3] border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <strong className="text-[#0c2038] dark:text-slate-100">Ctrl+A</strong> Accept
            </button>
            {!isGatewayScreen && (
              <button
                type="button"
                onClick={goBack}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-white dark:bg-slate-800 hover:bg-[#fef9c3] border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <strong className="text-[#0c2038] dark:text-slate-100">Esc</strong> Back
              </button>
            )}
          </div>
        </footer>
      )}

      {/* AI Financial Insights Modal */}
      {isAiInsightModalOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 no-print">
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl max-w-2xl w-full max-h-[82vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
            <div className="px-5 py-4 bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/15 border border-white/20 rounded-lg text-amber-300">
                  <Bot size={22} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold uppercase tracking-wider text-amber-300">AI Financial Insights</h3>
                  <p className="text-xs text-sky-200">Automated Statement Review &amp; Health Analysis</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsAiInsightModalOpen(false)}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-white/15 hover:bg-white/25 border border-white/20 rounded-lg text-xs font-bold text-white transition-colors cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 prose prose-sm max-w-none bg-slate-50 dark:bg-slate-950/50 text-slate-800 dark:text-slate-100">
              {aiInsightError ? (
                <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 p-5 rounded-xl space-y-3">
                  <div className="font-extrabold text-sm">Could not generate AI Financial Insights</div>
                  <p className="text-xs leading-relaxed">{aiInsightError}</p>
                  <button
                    type="button"
                    onClick={handleOpenAiInsights}
                    className="px-4 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold cursor-pointer"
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
                  <Loader2 size={40} className="animate-spin text-[#0f2942] dark:text-sky-400" />
                  <p className="font-bold text-[#0f2942] dark:text-slate-200">Generating financial insights with Gemini AI...</p>
                </div>
              )}
            </div>
            <div className="px-5 py-3 bg-[#0f2942] border-t border-slate-700 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setIsAiInsightModalOpen(false)}
                className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg font-extrabold text-xs uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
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
