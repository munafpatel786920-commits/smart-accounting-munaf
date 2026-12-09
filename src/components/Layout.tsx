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
  Users,
  HardDrive,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  Layers,
  Menu,
  X,
  Wifi,
  WifiOff,
  Globe,
  ShieldCheck,
  Target
} from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { User } from '../types';
import { authService } from '../services/dataService';
import { getCountryTaxInfo } from '../constants';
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.altKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setIsGoToOpen(true);
      }
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setIsCalculatorOpen(prev => !prev);
      }
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setIsShortcutsHelpOpen(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const navItems = [
    { 
      path: '/', 
      icon: LayoutGrid, 
      label: t('dashboard', 'Dashboard'),
      badge: null,
      iconColor: 'text-sky-400',
      activeBg: 'bg-sky-500/20 border-sky-400/40'
    },
    { 
      path: '/vouchers', 
      icon: FileText, 
      label: t('vouchers', 'Vouchers'),
      badge: 'V',
      iconColor: 'text-emerald-400',
      activeBg: 'bg-emerald-500/20 border-emerald-400/40'
    },
    { 
      path: '/ledgers', 
      icon: BookOpen, 
      label: t('ledgers', 'Ledgers'),
      badge: null,
      iconColor: 'text-blue-400',
      activeBg: 'bg-blue-500/20 border-blue-400/40'
    },
    { 
      path: '/groups', 
      icon: Layers, 
      label: t('groups', 'Groups'),
      badge: null,
      iconColor: 'text-indigo-400',
      activeBg: 'bg-indigo-500/20 border-indigo-400/40'
    },
    { 
      path: '/inventory', 
      icon: Package, 
      label: t('inventory', 'Inventory'),
      badge: null,
      iconColor: 'text-amber-400',
      activeBg: 'bg-amber-500/20 border-amber-400/40'
    },
    { 
      path: '/godowns', 
      icon: HardDrive, 
      label: t('godowns', 'Godowns'),
      badge: null,
      iconColor: 'text-teal-400',
      activeBg: 'bg-teal-500/20 border-teal-400/40'
    },
    ...(activeCompany?.enableCostCenters !== false ? [{ 
      path: '/cost-centers', 
      icon: Users, 
      label: t('cost_centers', 'Cost Centres'),
      badge: null,
      iconColor: 'text-cyan-400',
      activeBg: 'bg-cyan-500/20 border-cyan-400/40'
    }] : []),
    ...(activeCompany?.enablePayroll ? [{ 
      path: '/payroll', 
      icon: Users, 
      label: t('payroll', 'Payroll'),
      badge: null,
      iconColor: 'text-rose-400',
      activeBg: 'bg-rose-500/20 border-rose-400/40'
    }] : []),
    ...(activeCompany?.enableBudgetsAndScenarios !== false ? [{
      path: '/budgets',
      icon: Target,
      label: t('budgets_and_scenarios', 'Budgets & Scenarios'),
      badge: null,
      iconColor: 'text-pink-400',
      activeBg: 'bg-pink-500/20 border-pink-400/40'
    }] : []),
    { 
      path: '/reports', 
      icon: BarChart3, 
      label: t('reports', 'Reports'),
      badge: null,
      iconColor: 'text-orange-400',
      activeBg: 'bg-orange-500/20 border-orange-400/40'
    },
    { 
      path: '/company', 
      icon: Building2, 
      label: t('company', 'Company'),
      badge: null,
      iconColor: 'text-emerald-300',
      activeBg: 'bg-emerald-500/20 border-emerald-400/40'
    },
    { 
      path: '/settings', 
      icon: Settings, 
      label: t('settings', 'Settings'),
      badge: null,
      iconColor: 'text-slate-300',
      activeBg: 'bg-slate-500/25 border-slate-400/40'
    },
  ];

  const handleLogout = async () => {
    await authService.signOut();
  };

  const changeLanguage = (lang: string) => {
    i18n.changeLanguage(lang);
  };

  const isActiveRoute = (path: string) => {
    if (path === '/') {
      return location.pathname === '/' || location.pathname === '/dashboard';
    }
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  return (
    <div className="h-screen flex bg-[#e8eef5] font-sans text-slate-900 antialiased overflow-hidden select-none">
      <GoToModal isOpen={isGoToOpen} onClose={() => setIsGoToOpen(false)} />
      <Calculator isOpen={isCalculatorOpen} onClose={() => setIsCalculatorOpen(false)} />
      <ShortcutsHelp isOpen={isShortcutsHelpOpen} onClose={() => setIsShortcutsHelpOpen(false)} />

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs z-40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar - Executive Midnight Navy Accounting Shell */}
      <aside 
        className={`fixed lg:static top-0 bottom-0 left-0 z-50 flex flex-col bg-gradient-to-b from-[#0b1c36] via-[#0f2544] to-[#09182e] text-slate-200 transition-all duration-300 ease-in-out border-r border-[#1c3860] shadow-xl lg:shadow-none ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        } ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Sidebar Header / Brand */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-white/10 bg-[#081529] shrink-0">
          <Link to="/" className="flex items-center gap-3 overflow-hidden">
            {activeCompany?.logoUrl ? (
              <img 
                src={activeCompany.logoUrl} 
                alt="Logo" 
                className="w-9 h-9 rounded-lg object-contain bg-white border border-white/25 p-0.5 shrink-0 shadow-sm"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-emerald-400 via-teal-500 to-blue-600 text-white flex items-center justify-center font-extrabold text-sm shadow-md shadow-teal-950/50 shrink-0">
                SA
              </div>
            )}
            {!sidebarCollapsed && (
              <div className="flex flex-col truncate">
                <span className="text-sm font-bold text-white tracking-tight truncate leading-tight">
                  {activeCompany?.name || 'Smart Accounting'}
                </span>
                <span className="text-[11px] text-amber-300 font-semibold tracking-wide truncate tabular-nums">
                  {activeCompany?.financialYear ? `FY ${activeCompany.financialYear}` : 'Enterprise Suite'}
                </span>
              </div>
            )}
          </Link>

          {/* Toggle Collapse Button (Desktop) */}
          <button 
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
          </button>

          {/* Close Button (Mobile) */}
          <button 
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X size={19} />
          </button>
        </div>

        {/* Sidebar Navigation Links */}
        <div className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1 custom-scrollbar">
          {navItems.map((item) => {
            const active = isActiveRoute(item.path);
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                onClick={() => {
                  navigate(item.path);
                  setMobileMenuOpen(false);
                }}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all group cursor-pointer border ${
                  active 
                    ? `${item.activeBg} text-white font-semibold shadow-sm` 
                    : 'text-slate-300 border-transparent hover:bg-white/8 hover:text-white'
                } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <Icon 
                  size={18} 
                  className={`shrink-0 transition-transform group-hover:scale-105 ${
                    active ? item.iconColor : `${item.iconColor} opacity-80 group-hover:opacity-100`
                  }`} 
                />
                {!sidebarCollapsed && (
                  <span className="truncate flex-1 text-left tracking-wide">
                    {item.label}
                  </span>
                )}
                {!sidebarCollapsed && item.badge && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold ${
                    active ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-slate-200'
                  }`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Sidebar Footer: User profile & logout */}
        <div className="p-3 border-t border-white/10 bg-[#081529] shrink-0">
          {!sidebarCollapsed ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-teal-400 to-blue-600 text-white flex items-center justify-center font-bold text-xs uppercase shrink-0 shadow-xs">
                  {user?.displayName ? user.displayName.charAt(0) : user?.email?.charAt(0) || 'U'}
                </div>
                <div className="truncate">
                  <p className="text-xs font-semibold text-white truncate leading-tight">
                    {user?.displayName || user?.email?.split('@')[0]}
                  </p>
                  <p className="text-[11px] text-sky-300 truncate capitalize font-medium">
                    {user?.role || 'Staff'}
                  </p>
                </div>
              </div>
              <button 
                onClick={handleLogout}
                title={t('logout', 'Logout')}
                className="p-1.5 rounded-lg text-slate-300 hover:text-rose-300 hover:bg-rose-500/20 transition-colors cursor-pointer"
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <button 
                onClick={handleLogout}
                title={t('logout', 'Logout')}
                className="p-2 rounded-lg text-slate-300 hover:text-rose-300 hover:bg-rose-500/20 transition-colors cursor-pointer"
              >
                <LogOut size={18} />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Body Canvas */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Vibrant Top Accent Strip */}
        <div className="h-1 w-full bg-gradient-to-r from-blue-600 via-teal-500 to-amber-500 shrink-0 no-print" />

        {/* Top Navbar */}
        <header className="h-15 bg-white border-b border-slate-200/90 px-4 sm:px-6 flex items-center justify-between shrink-0 shadow-2xs z-30 no-print">
          {/* Left: Mobile trigger & Company Title */}
          <div className="flex items-center gap-3 min-w-0">
            <button 
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <Menu size={20} />
            </button>

            {/* Company Switcher Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCompanyDropdownOpen(prev => !prev)}
                className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-blue-50/70 border border-slate-200/90 hover:border-blue-300 transition-colors text-left cursor-pointer group"
                title="Click to switch company"
              >
                <div className="w-7 h-7 rounded-md bg-gradient-to-br from-blue-600 to-teal-600 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-xs">
                  <Building2 size={15} />
                </div>
                <div className="flex flex-col truncate max-w-[190px] sm:max-w-[280px]">
                  <span className="font-bold text-slate-900 text-sm leading-tight truncate flex items-center gap-1.5">
                    {activeCompany?.name || 'Select Company'}
                    <ChevronDown size={13} className={`text-slate-400 group-hover:text-blue-700 transition-transform ${companyDropdownOpen ? 'rotate-180' : ''}`} />
                  </span>
                  <span className="text-[11px] text-teal-700 font-semibold tracking-wide truncate tabular-nums">
                    {activeCompany?.financialYear ? `FY ${activeCompany.financialYear}` : 'Switch Company'}
                    {activeCompany?.gstNumber ? ` · ${activeCompany.taxLabel || (activeCompany.country ? getCountryTaxInfo(activeCompany.country).taxLabel : 'Tax')}: ${activeCompany.gstNumber}` : ''}
                  </span>
                </div>
              </button>

              {/* Dropdown Menu */}
              {companyDropdownOpen && (
                <>
                  <div 
                    className="fixed inset-0 z-40" 
                    onClick={() => setCompanyDropdownOpen(false)} 
                  />
                  <div className="absolute left-0 mt-2 w-72 sm:w-80 bg-white rounded-xl shadow-xl border border-slate-200 py-2 z-50">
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
                                  ? 'bg-teal-50 text-teal-950 font-bold border border-teal-200' 
                                  : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 truncate">
                                <div className={`w-6 h-6 rounded-md flex items-center justify-center font-bold text-[10px] shrink-0 ${
                                  isSelected ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-600'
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
                                <Check size={14} className="text-teal-600 shrink-0 ml-2" />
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

          {/* Right: Quick Tools, Search, Language, Shortcuts, Status */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Quick Search / Go To (Alt+G) */}
            <button
              onClick={() => setIsGoToOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold border border-indigo-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Go To (Alt+G)"
            >
              <Search size={14} className="text-indigo-600" />
              <span className="hidden sm:inline">Go To</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] bg-indigo-600 text-white rounded font-mono font-semibold">
                Alt+G
              </kbd>
            </button>

            {/* Calculator (Alt+C) */}
            <button
              onClick={() => setIsCalculatorOpen(!isCalculatorOpen)}
              className="p-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 transition-colors cursor-pointer border border-amber-200"
              title="Calculator (Alt+C)"
            >
              <CalcIcon size={16} />
            </button>

            {/* Shortcuts Guide (Alt+H) */}
            <button
              onClick={() => setIsShortcutsHelpOpen(!isShortcutsHelpOpen)}
              className="p-2 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-700 transition-colors cursor-pointer border border-teal-200"
              title="Shortcuts Help (Alt+H)"
            >
              <Keyboard size={16} />
            </button>

            {/* Language Selector */}
            <div className="relative flex items-center">
              <Globe size={14} className="absolute left-2.5 text-blue-600 pointer-events-none" />
              <select
                value={i18n.language || 'en'}
                onChange={(e) => changeLanguage(e.target.value)}
                className="pl-7 pr-2 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
              >
                <option value="en">English</option>
                <option value="hi">हिंदी</option>
                <option value="gu">ગુજરાતી</option>
              </select>
            </div>

            {onReturnToSuperAdmin && (
              <button
                onClick={onReturnToSuperAdmin}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#0f2942] to-[#1e3a8a] hover:from-[#163859] hover:to-[#2549a8] text-amber-300 text-xs font-bold border border-blue-900/50 shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
                title="Return to Super Admin Control Center"
              >
                <ShieldCheck size={14} />
                <span className="hidden sm:inline">Super Admin</span>
              </button>
            )}

            {/* Network / Offline Status */}
            <div 
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 ${
                isOfflineMode 
                  ? 'bg-amber-50 text-amber-800 border-amber-200' 
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
              title={isOfflineMode ? 'Running in Offline Mode' : 'Connected to Cloud'}
            >
              {isOfflineMode ? <WifiOff size={13} /> : <Wifi size={13} />}
              <span className="hidden md:inline">{isOfflineMode ? 'Offline' : 'Cloud'}</span>
            </div>
          </div>
        </header>

        {/* Workspace Main Outlet - Soft Cool Slate Canvas */}
        <main className="flex-1 min-h-0 overflow-y-auto bg-[#e8eef5] p-4 sm:p-6 print:p-0 print:overflow-visible print:bg-white">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
