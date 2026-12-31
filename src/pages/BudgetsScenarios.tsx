import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Target,
  GitBranch,
  Plus,
  Edit2,
  Trash2,
  X,
  FileDown,
  BarChart3,
  Check,
  AlertTriangle,
  ArrowRight,
  Search,
  ArrowLeft
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { toast } from 'sonner';
import { auth } from '../firebase';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService } from '../services/dataService';
import { TALLY_GROUPS, getCountryCurrency, getGroupCategory } from '../constants';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import {
  calculateBudgetVarianceRows,
  calculateLedgerBalances,
  calculateScenarioLedgerBalances,
  getScenarioEffectiveVouchers,
  isNonPostingVoucher
} from '../lib/voucherUtils';
import {
  Budget,
  BudgetAllocation,
  Scenario,
  Ledger,
  Voucher,
  CostCenter,
  GroupMaster
} from '../types';

const PROVISIONAL_INCLUDE_OPTIONS = [
  { key: 'Optional', label: 'Optional Vouchers' },
  { key: 'Post-Dated', label: 'Post-Dated Vouchers' },
  { key: 'Memorandum', label: 'Memorandum Vouchers' },
  { key: 'Reversing Journal', label: 'Reversing Journals' },
  { key: 'Sales Order', label: 'Sales Orders (Forecast)' },
  { key: 'Purchase Order', label: 'Purchase Orders (Forecast)' },
];

const STANDARD_VOUCHER_TYPES = [
  'Sales',
  'Purchase',
  'Payment',
  'Receipt',
  'Journal',
  'Contra',
  'Credit Note',
  'Debit Note',
  'Sales Return',
  'Purchase Return',
];

function getDefaultFyDates(fy?: string) {
  const startYear = parseInt((fy || '2025-26').split('-')[0], 10) || new Date().getFullYear();
  return {
    from: `${startYear}-04-01`,
    to: `${startYear + 1}-03-31`,
  };
}

export default function BudgetsScenarios() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeCompany } = useCompany();

  const initialTab = searchParams.get('tab') === 'scenarios' ? 'scenarios' : 'budgets';
  const [activeTab, setActiveTab] = useState<'budgets' | 'scenarios'>(initialTab);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'scenarios' || tabParam === 'budgets') {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  const currencySymbol = activeCompany?.currencySymbol || getCountryCurrency(activeCompany?.country).symbol;
  const formatCurrency = (val: number) => formatCurrencyUtil(val, currencySymbol);

  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [customGroups, setCustomGroups] = useState<GroupMaster[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedBudgetId, setSelectedBudgetId] = useState<string>('');
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');

  // Budget Modal State
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);
  const defaultFy = getDefaultFyDates(activeCompany?.financialYear);
  const [budgetForm, setBudgetForm] = useState<{
    name: string;
    periodFrom: string;
    periodTo: string;
    notes: string;
    groupAllocations: BudgetAllocation[];
    ledgerAllocations: BudgetAllocation[];
    costCenterAllocations: BudgetAllocation[];
  }>({
    name: '',
    periodFrom: defaultFy.from,
    periodTo: defaultFy.to,
    notes: '',
    groupAllocations: [],
    ledgerAllocations: [],
    costCenterAllocations: [],
  });

  // Scenario Modal State
  const [isScenarioModalOpen, setIsScenarioModalOpen] = useState(false);
  const [editingScenarioId, setEditingScenarioId] = useState<string | null>(null);
  const [savingScenario, setSavingScenario] = useState(false);
  const [scenarioForm, setScenarioForm] = useState<{
    name: string;
    includeActuals: boolean;
    includeVoucherTypes: string[];
    excludeVoucherTypes: string[];
    notes: string;
  }>({
    name: '',
    includeActuals: true,
    includeVoucherTypes: ['Optional', 'Memorandum', 'Reversing Journal'],
    excludeVoucherTypes: [],
    notes: '',
  });

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'budget' | 'scenario'; id: string; name: string } | null>(null);

  useEffect(() => {
    if (!activeCompany?.id) return;
    setLoading(true);
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubB = dataService.onSnapshotCollection<Budget>(
      'budgets',
      conditions,
      (data) => {
        setBudgets(data || []);
        setLoading(false);
      },
      () => setLoading(false)
    );

    const unsubS = dataService.onSnapshotCollection<Scenario>(
      'scenarios',
      conditions,
      (data) => setScenarios(data || []),
      () => {}
    );

    const unsubL = dataService.onSnapshotCollection<Ledger>(
      'ledgers',
      conditions,
      (data) => setLedgers(data || []),
      () => {}
    );

    const unsubV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (data) => setVouchers(data || []),
      () => {}
    );

    const unsubCC = dataService.onSnapshotCollection<CostCenter>(
      'costCenters',
      conditions,
      (data) => setCostCenters(data || []),
      () => {}
    );

    const unsubG = dataService.onSnapshotCollection<GroupMaster>(
      'groups',
      conditions,
      (data) => setCustomGroups(data || []),
      () => {}
    );

    return () => {
      unsubB();
      unsubS();
      unsubL();
      unsubV();
      unsubCC();
      unsubG();
    };
  }, [activeCompany?.id]);

  // Open modal automatically if ?action=create
  useEffect(() => {
    if (searchParams.get('action') === 'create') {
      if (activeTab === 'scenarios') {
        openCreateScenarioModal();
      } else {
        openCreateBudgetModal();
      }
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, activeTab]);

  // Auto-select first budget / scenario when data arrives
  useEffect(() => {
    if (budgets.length > 0 && !budgets.some(b => b.id === selectedBudgetId)) {
      setSelectedBudgetId(budgets[0].id || '');
    } else if (budgets.length === 0) {
      setSelectedBudgetId('');
    }
  }, [budgets, selectedBudgetId]);

  useEffect(() => {
    if (scenarios.length > 0 && !scenarios.some(s => s.id === selectedScenarioId)) {
      setSelectedScenarioId(scenarios[0].id || '');
    } else if (scenarios.length === 0) {
      setSelectedScenarioId('');
    }
  }, [scenarios, selectedScenarioId]);

  const allGroupNames = useMemo(() => {
    const names = new Set<string>(TALLY_GROUPS);
    customGroups.forEach(g => {
      if (g.name?.trim()) names.add(g.name.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [customGroups]);

  const selectedBudget = useMemo(
    () => budgets.find(b => b.id === selectedBudgetId) || null,
    [budgets, selectedBudgetId]
  );

  const selectedScenario = useMemo(
    () => scenarios.find(s => s.id === selectedScenarioId) || null,
    [scenarios, selectedScenarioId]
  );

  const budgetVarianceRows = useMemo(() => {
    if (!selectedBudget) return [];
    return calculateBudgetVarianceRows(selectedBudget, ledgers, vouchers, costCenters, customGroups);
  }, [selectedBudget, ledgers, vouchers, costCenters, customGroups]);

  const budgetTotals = useMemo(() => {
    const totalBudget = budgetVarianceRows.reduce((s, r) => s + r.budgetAmount, 0);
    const totalActual = budgetVarianceRows.reduce((s, r) => s + r.actualAmount, 0);
    const totalVariance = totalBudget - totalActual;
    const utilization = totalBudget > 0 ? (totalActual / totalBudget) * 100 : 0;
    return { totalBudget, totalActual, totalVariance, utilization };
  }, [budgetVarianceRows]);

  const scenarioComparison = useMemo(() => {
    if (!selectedScenario) return null;
    const actualBalances = calculateLedgerBalances(ledgers, vouchers);
    const scenarioBalances = calculateScenarioLedgerBalances(ledgers, vouchers, selectedScenario);
    const effectiveVouchers = getScenarioEffectiveVouchers(vouchers, selectedScenario);
    const provisionalCount = vouchers.filter(v => {
      if (!isNonPostingVoucher(v) && v.type !== 'Sales Order' && v.type !== 'Purchase Order') return false;
      return effectiveVouchers.some(ev => ev.id === v.id);
    }).length;

    const summarize = (balMap: Record<string, number>) => {
      let income = 0;
      let expenses = 0;
      let assets = 0;
      let liabilities = 0;
      ledgers.forEach(l => {
        if (!l.id) return;
        const val = balMap[l.id] || 0;
        const cat = getGroupCategory(l.group);
        if (cat === 'Income') income += -val;
        else if (cat === 'Expenses') expenses += val;
        else if (cat === 'Assets') assets += val;
        else if (cat === 'Liabilities') liabilities += -val;
      });
      return {
        income,
        expenses,
        netProfit: income - expenses,
        assets,
        liabilities,
      };
    };

    const actualSummary = summarize(actualBalances);
    const projectedSummary = summarize(scenarioBalances);

    const ledgerImpacts = ledgers
      .map(l => {
        const actual = l.id ? (actualBalances[l.id] || 0) : 0;
        const projected = l.id ? (scenarioBalances[l.id] || 0) : 0;
        const delta = projected - actual;
        return {
          ledger: l,
          actual,
          projected,
          delta,
          category: getGroupCategory(l.group),
        };
      })
      .filter(row => Math.abs(row.delta) > 0.001 || Math.abs(row.projected) > 0.001)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
      actualSummary,
      projectedSummary,
      ledgerImpacts,
      provisionalCount,
      totalEffectiveVouchers: effectiveVouchers.length,
    };
  }, [selectedScenario, ledgers, vouchers]);

  // Handlers
  const openCreateBudgetModal = () => {
    const fy = getDefaultFyDates(activeCompany?.financialYear);
    setEditingBudgetId(null);
    setBudgetForm({
      name: '',
      periodFrom: fy.from,
      periodTo: fy.to,
      notes: '',
      groupAllocations: [{ targetName: 'Indirect Expenses', type: 'On Nett Transactions', amount: 0 }],
      ledgerAllocations: [],
      costCenterAllocations: [],
    });
    setIsBudgetModalOpen(true);
  };

  const openEditBudgetModal = (b: Budget) => {
    setEditingBudgetId(b.id || null);
    setBudgetForm({
      name: b.name || '',
      periodFrom: b.periodFrom || defaultFy.from,
      periodTo: b.periodTo || defaultFy.to,
      notes: b.notes || '',
      groupAllocations: (b.groupAllocations || []).map(a => ({ ...a })),
      ledgerAllocations: (b.ledgerAllocations || []).map(a => ({ ...a })),
      costCenterAllocations: (b.costCenterAllocations || []).map(a => ({ ...a })),
    });
    setIsBudgetModalOpen(true);
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany?.id) return;
    const name = budgetForm.name.trim();
    if (!name) {
      toast.error('Please enter a budget name');
      return;
    }

    const cleanGroupAllocs = budgetForm.groupAllocations
      .filter(a => a.targetName && Number(a.amount) >= 0)
      .map(a => ({ ...a, amount: Number(a.amount) || 0 }));
    const cleanLedgerAllocs = budgetForm.ledgerAllocations
      .filter(a => a.targetName && Number(a.amount) >= 0)
      .map(a => ({ ...a, amount: Number(a.amount) || 0 }));
    const cleanCcAllocs = budgetForm.costCenterAllocations
      .filter(a => a.targetName && Number(a.amount) >= 0)
      .map(a => ({ ...a, amount: Number(a.amount) || 0 }));

    if (cleanGroupAllocs.length === 0 && cleanLedgerAllocs.length === 0 && cleanCcAllocs.length === 0) {
      toast.error('Add at least one Group, Ledger, or Cost Centre budget allocation');
      return;
    }

    setSavingBudget(true);
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
      const payload: Omit<Budget, 'id'> = {
        name,
        periodFrom: budgetForm.periodFrom,
        periodTo: budgetForm.periodTo,
        groupAllocations: cleanGroupAllocs,
        ledgerAllocations: cleanLedgerAllocs,
        costCenterAllocations: cleanCcAllocs,
        notes: budgetForm.notes.trim(),
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (editingBudgetId) {
        await dataService.updateDocument('budgets', editingBudgetId, {
          name: payload.name,
          periodFrom: payload.periodFrom,
          periodTo: payload.periodTo,
          groupAllocations: payload.groupAllocations,
          ledgerAllocations: payload.ledgerAllocations,
          costCenterAllocations: payload.costCenterAllocations,
          notes: payload.notes,
          updatedAt: new Date().toISOString(),
        });
        toast.success('Budget updated');
      } else {
        const res = await dataService.addDocument('budgets', payload);
        setSelectedBudgetId(res.id);
        toast.success('Budget created');
      }
      setIsBudgetModalOpen(false);
      setEditingBudgetId(null);
    } catch (err: any) {
      console.error('Error saving budget:', err);
      toast.error('Failed to save budget');
    } finally {
      setSavingBudget(false);
    }
  };

  const openCreateScenarioModal = () => {
    setEditingScenarioId(null);
    setScenarioForm({
      name: '',
      includeActuals: true,
      includeVoucherTypes: ['Optional', 'Memorandum', 'Reversing Journal'],
      excludeVoucherTypes: [],
      notes: '',
    });
    setIsScenarioModalOpen(true);
  };

  const openEditScenarioModal = (s: Scenario) => {
    setEditingScenarioId(s.id || null);
    setScenarioForm({
      name: s.name || '',
      includeActuals: s.includeActuals !== false,
      includeVoucherTypes: [...(s.includeVoucherTypes || [])],
      excludeVoucherTypes: [...(s.excludeVoucherTypes || [])],
      notes: s.notes || '',
    });
    setIsScenarioModalOpen(true);
  };

  const handleSaveScenario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany?.id) return;
    const name = scenarioForm.name.trim();
    if (!name) {
      toast.error('Please enter a scenario name');
      return;
    }

    setSavingScenario(true);
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
      const payload: Omit<Scenario, 'id'> = {
        name,
        includeActuals: scenarioForm.includeActuals,
        includeVoucherTypes: scenarioForm.includeVoucherTypes,
        excludeVoucherTypes: scenarioForm.excludeVoucherTypes,
        notes: scenarioForm.notes.trim(),
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (editingScenarioId) {
        await dataService.updateDocument('scenarios', editingScenarioId, {
          name: payload.name,
          includeActuals: payload.includeActuals,
          includeVoucherTypes: payload.includeVoucherTypes,
          excludeVoucherTypes: payload.excludeVoucherTypes,
          notes: payload.notes,
          updatedAt: new Date().toISOString(),
        });
        toast.success('Scenario updated');
      } else {
        const res = await dataService.addDocument('scenarios', payload);
        setSelectedScenarioId(res.id);
        toast.success('Scenario created');
      }
      setIsScenarioModalOpen(false);
      setEditingScenarioId(null);
    } catch (err: any) {
      console.error('Error saving scenario:', err);
      toast.error('Failed to save scenario');
    } finally {
      setSavingScenario(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const col = deleteTarget.kind === 'budget' ? 'budgets' : 'scenarios';
      await dataService.deleteDocument(col, deleteTarget.id);
      toast.success(`${deleteTarget.kind === 'budget' ? 'Budget' : 'Scenario'} deleted`);
      setDeleteTarget(null);
    } catch (err: any) {
      console.error('Delete error:', err);
      toast.error('Failed to delete');
    }
  };

  const exportBudgetExcel = () => {
    if (!selectedBudget) return;
    const data = budgetVarianceRows.map(r => ({
      Scope: r.scope,
      Particulars: r.targetName,
      Basis: r.allocationType,
      Budget: r.budgetAmount,
      Actual: r.actualAmount,
      Variance: r.varianceAmount,
      'Utilization %': Number(r.utilizationPercent.toFixed(1)),
      Status: r.statusLabel,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Budget Variance');
    XLSX.writeFile(wb, `${selectedBudget.name.replace(/\s+/g, '_')}_Variance.xlsx`);
  };

  const exportScenarioExcel = () => {
    if (!selectedScenario || !scenarioComparison) return;
    const data = scenarioComparison.ledgerImpacts.map(item => ({
      Ledger: item.ledger.name,
      Group: item.ledger.group,
      Category: item.category,
      Actual: item.actual,
      'Scenario Impact': item.delta,
      Projected: item.projected,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Scenario Impact');
    XLSX.writeFile(wb, `${selectedScenario.name.replace(/\s+/g, '_')}_Scenario.xlsx`);
  };

  const filteredBudgets = budgets.filter(b =>
    b.name.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredScenarios = scenarios.filter(s =>
    s.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-3 font-sans text-slate-800">
      {/* Classic Header Bar */}
      <div className="bg-[#0c2038] text-white px-3.5 py-2 rounded-[3px] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold rounded-[3px] transition-colors cursor-pointer shrink-0"
            title="Back (Esc)"
          >
            <ArrowLeft size={13} />
            <span>Esc</span>
          </button>
          <div className="flex items-center gap-2">
            <h1 className="px-2 py-0.5 bg-[#0f766e] text-white rounded-[3px] text-xs font-bold uppercase tracking-wide flex items-center gap-1.5">
              {activeTab === 'budgets' ? <Target size={13} /> : <GitBranch size={13} />}
              <span>Budgets &amp; Scenarios</span>
            </h1>
            <p className="text-[11px] text-slate-300 hidden md:block">
              Spending targets and what-if financial scenarios
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Tab Switcher */}
          <div className="flex items-center gap-0.5 p-0.5 bg-[#091b2e] border border-white/20 rounded-[3px]">
            <button
              type="button"
              onClick={() => {
                setActiveTab('budgets');
                setSearchParams({ tab: 'budgets' }, { replace: true });
              }}
              className={`px-3 py-1 text-[11px] uppercase font-bold rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'budgets'
                  ? 'bg-[#0f766e] text-white'
                  : 'text-slate-200 hover:text-white hover:bg-white/10'
              }`}
            >
              Budgets ({budgets.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('scenarios');
                setSearchParams({ tab: 'scenarios' }, { replace: true });
              }}
              className={`px-3 py-1 text-[11px] uppercase font-bold rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'scenarios'
                  ? 'bg-[#0f766e] text-white'
                  : 'text-slate-200 hover:text-white hover:bg-white/10'
              }`}
            >
              Scenarios ({scenarios.length})
            </button>
          </div>

          <button
            type="button"
            onClick={activeTab === 'budgets' ? openCreateBudgetModal : openCreateScenarioModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0f766e] hover:bg-[#0d625c] text-white text-xs font-bold rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} />
            <span>{activeTab === 'budgets' ? 'Create Budget' : 'Create Scenario'}</span>
          </button>
        </div>
      </div>

      {/* Workspace Body */}
      {activeTab === 'budgets' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Panel: Budgets List */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#0f2942] px-4 py-2.5 flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300">Budgets Directory</span>
              <span className="text-[11px] text-sky-200 font-mono">{filteredBudgets.length}</span>
            </div>
            <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search budgets..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-[#0f2942]"
                />
              </div>
            </div>

            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading budgets...</div>
            ) : filteredBudgets.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 text-[#0f2942] flex items-center justify-center mx-auto">
                  <Target size={20} />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-800">No budgets created yet</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Define spending limits or revenue targets by Group, Ledger, or Cost Centre.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateBudgetModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-xs font-extrabold rounded-lg cursor-pointer"
                >
                  <Plus size={14} />
                  <span>Create First Budget</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
                {filteredBudgets.map(b => {
                  const isSelected = b.id === selectedBudgetId;
                  const allocCount =
                    (b.groupAllocations?.length || 0) +
                    (b.ledgerAllocations?.length || 0) +
                    (b.costCenterAllocations?.length || 0);
                  const totalBudgetAmt =
                    (b.groupAllocations || []).reduce((s, a) => s + (Number(a.amount) || 0), 0) +
                    (b.ledgerAllocations || []).reduce((s, a) => s + (Number(a.amount) || 0), 0) +
                    (b.costCenterAllocations || []).reduce((s, a) => s + (Number(a.amount) || 0), 0);

                  return (
                    <div
                      key={b.id}
                      onClick={() => setSelectedBudgetId(b.id || '')}
                      className={`p-4 cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">{b.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {b.periodFrom} to {b.periodTo} · {allocCount} {allocCount === 1 ? 'head' : 'heads'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => openEditBudgetModal(b)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-100/60 rounded-md cursor-pointer"
                            title="Edit budget"
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ kind: 'budget', id: b.id!, name: b.name })}
                            className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-100/60 rounded-md cursor-pointer"
                            title="Delete budget"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="text-slate-500">Allocated Total</span>
                        <span className="font-mono font-bold text-[#0f2942] tabular-nums">
                          {formatCurrency(totalBudgetAmt)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel: Live Budget Variance */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            {selectedBudget ? (
              <div>
                <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{selectedBudget.name}</h2>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                      Period: {selectedBudget.periodFrom} to {selectedBudget.periodTo}
                      {selectedBudget.notes ? ` · ${selectedBudget.notes}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={exportBudgetExcel}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileDown size={14} />
                      <span>Export Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/reports?type=BUDGET_VARIANCE&budgetId=${selectedBudget.id}`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#0f2942] hover:bg-[#163d66] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <BarChart3 size={14} />
                      <span>Open in Reports</span>
                    </button>
                  </div>
                </div>

                {/* 4-column Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Total Budgeted</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {formatCurrency(budgetTotals.totalBudget)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Actual Recorded</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-blue-700 mt-1">
                      {formatCurrency(budgetTotals.totalActual)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Net Variance</div>
                    <div
                      className={`text-lg font-bold font-mono tabular-nums mt-1 ${
                        budgetTotals.totalVariance >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatCurrency(budgetTotals.totalVariance)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Utilization</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {budgetTotals.utilization.toFixed(1)}%
                    </div>
                  </div>
                </div>

                {/* Variance Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0f2942] text-amber-300 font-bold uppercase tracking-wider">
                        <th className="py-2.5 px-4">Particulars</th>
                        <th className="py-2.5 px-3">Scope</th>
                        <th className="py-2.5 px-3">Basis</th>
                        <th className="py-2.5 px-3 text-right">Budget</th>
                        <th className="py-2.5 px-3 text-right">Actual</th>
                        <th className="py-2.5 px-3 text-right">Variance</th>
                        <th className="py-2.5 px-3 text-right">Used %</th>
                        <th className="py-2.5 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {budgetVarianceRows.map((row, idx) => (
                        <tr key={`${row.scope}-${row.targetName}-${idx}`} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-4 font-semibold text-slate-900">{row.targetName}</td>
                          <td className="py-2.5 px-3 text-slate-500">{row.scope}</td>
                          <td className="py-2.5 px-3 text-slate-500">{row.allocationType}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-800">
                            {formatCurrency(row.budgetAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-blue-700">
                            {formatCurrency(row.actualAmount)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                              row.varianceAmount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatCurrency(row.varianceAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {row.utilizationPercent.toFixed(1)}%
                          </td>
                          <td className="py-2.5 px-4 text-right font-semibold whitespace-nowrap">
                            {row.statusLabel === 'Over Budget' || row.statusLabel === 'Shortfall' ? (
                              <span className="inline-flex items-center gap-1 text-rose-700">
                                <AlertTriangle size={12} />
                                {row.statusLabel}
                              </span>
                            ) : row.statusLabel === 'Near Limit' ? (
                              <span className="inline-flex items-center gap-1 text-amber-700">
                                <AlertTriangle size={12} />
                                {row.statusLabel}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <Check size={12} />
                                {row.statusLabel}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="p-12 text-center text-slate-500 text-xs">
                Select a budget on the left or create a new budget to view live variance vs actual figures.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Panel: Scenarios List */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#0f2942] px-4 py-2.5 flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300">Scenarios Directory</span>
              <span className="text-[11px] text-sky-200 font-mono">{filteredScenarios.length}</span>
            </div>
            <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search scenarios..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-[#0f2942]"
                />
              </div>
            </div>

            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading scenarios...</div>
            ) : filteredScenarios.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 text-[#0f2942] flex items-center justify-center mx-auto">
                  <GitBranch size={20} />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-800">No scenarios created yet</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Build provisional forecasts by including Optional, Memorandum, Post-Dated, or Reversing Journal vouchers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateScenarioModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-xs font-extrabold rounded-lg cursor-pointer"
                >
                  <Plus size={14} />
                  <span>Create First Scenario</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
                {filteredScenarios.map(s => {
                  const isSelected = s.id === selectedScenarioId;
                  return (
                    <div
                      key={s.id}
                      onClick={() => setSelectedScenarioId(s.id || '')}
                      className={`p-4 cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">{s.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            Actuals: {s.includeActuals ? 'Included' : 'Excluded'} · Includes{' '}
                            {s.includeVoucherTypes?.length ? s.includeVoucherTypes.join(', ') : 'None'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => openEditScenarioModal(s)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-100/60 rounded-md cursor-pointer"
                            title="Edit scenario"
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ kind: 'scenario', id: s.id!, name: s.name })}
                            className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-100/60 rounded-md cursor-pointer"
                            title="Delete scenario"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel: Live Scenario Projection */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            {selectedScenario && scenarioComparison ? (
              <div>
                <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{selectedScenario.name}</h2>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Actuals: {selectedScenario.includeActuals ? 'Included' : 'Excluded'} · Provisional included:{' '}
                      {scenarioComparison.provisionalCount} {scenarioComparison.provisionalCount === 1 ? 'voucher' : 'vouchers'}
                      {selectedScenario.notes ? ` · ${selectedScenario.notes}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={exportScenarioExcel}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileDown size={14} />
                      <span>Export Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/reports?type=SCENARIO_REPORT&scenarioId=${selectedScenario.id}`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#0f2942] hover:bg-[#163d66] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <BarChart3 size={14} />
                      <span>Open in Reports</span>
                    </button>
                  </div>
                </div>

                {/* Comparison Summary Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 border-b border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Projected Income</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
                      {formatCurrency(scenarioComparison.projectedSummary.income)}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      Actual: {formatCurrency(scenarioComparison.actualSummary.income)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Projected Expenses</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-rose-700 mt-1">
                      {formatCurrency(scenarioComparison.projectedSummary.expenses)}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      Actual: {formatCurrency(scenarioComparison.actualSummary.expenses)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 font-medium">Projected Net Profit</div>
                    <div
                      className={`text-lg font-bold font-mono tabular-nums mt-1 ${
                        scenarioComparison.projectedSummary.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatCurrency(scenarioComparison.projectedSummary.netProfit)}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      Actual: {formatCurrency(scenarioComparison.actualSummary.netProfit)}
                    </div>
                  </div>
                </div>

                {scenarioComparison.provisionalCount === 0 && (
                  <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                    <span>
                      No matching provisional vouchers ({selectedScenario.includeVoucherTypes?.join(', ') || 'Optional / Memorandum'}) found yet. Create an Optional, Memorandum, Post-Dated, or Reversing Journal voucher to test what-if impact.
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate('/vouchers')}
                      className="inline-flex items-center gap-1 px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Create Voucher</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                )}

                {/* Ledger Impact Table */}
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0f2942] text-amber-300 font-bold uppercase tracking-wider sticky top-0">
                        <th className="py-2.5 px-4">Ledger</th>
                        <th className="py-2.5 px-3">Group</th>
                        <th className="py-2.5 px-3 text-right">Actual Balance</th>
                        <th className="py-2.5 px-3 text-right">Scenario Impact</th>
                        <th className="py-2.5 px-4 text-right">Projected Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {scenarioComparison.ledgerImpacts.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-500">
                            No ledger balances or scenario changes recorded yet.
                          </td>
                        </tr>
                      ) : (
                        scenarioComparison.ledgerImpacts.map(row => (
                          <tr key={row.ledger.id} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-4 font-semibold text-slate-900">{row.ledger.name}</td>
                            <td className="py-2.5 px-3 text-slate-500">{row.ledger.group}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {formatCurrency(Math.abs(row.actual))} {row.actual >= 0 ? 'Dr' : 'Cr'}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                Math.abs(row.delta) > 0.001 ? 'text-blue-700' : 'text-slate-400'
                              }`}
                            >
                              {Math.abs(row.delta) > 0.001
                                ? `${row.delta > 0 ? '+' : '-'}${formatCurrency(Math.abs(row.delta))}`
                                : '0.00'}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                              {formatCurrency(Math.abs(row.projected))} {row.projected >= 0 ? 'Dr' : 'Cr'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="p-12 text-center text-slate-500 text-xs">
                Select a scenario on the left or create a new scenario to compare Actual vs What-If forecasts.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Budget Modal */}
      {isBudgetModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white flex items-center justify-between shrink-0">
              <h3 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">{editingBudgetId ? 'Alter Budget' : 'Create Budget'}</h3>
              <button
                type="button"
                onClick={() => setIsBudgetModalOpen(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleSaveBudget} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">Budget Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. FY 2025-26 Operating Budget"
                    value={budgetForm.name}
                    onChange={(e) => setBudgetForm(prev => ({ ...prev, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Period From *</label>
                  <input
                    type="date"
                    required
                    value={budgetForm.periodFrom}
                    onChange={(e) => setBudgetForm(prev => ({ ...prev, periodFrom: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Period To *</label>
                  <input
                    type="date"
                    required
                    value={budgetForm.periodTo}
                    onChange={(e) => setBudgetForm(prev => ({ ...prev, periodTo: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Group Allocations */}
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 text-sm">Group Budgets</span>
                  <button
                    type="button"
                    onClick={() =>
                      setBudgetForm(prev => ({
                        ...prev,
                        groupAllocations: [
                          ...prev.groupAllocations,
                          { targetName: allGroupNames[0] || 'Indirect Expenses', type: 'On Nett Transactions', amount: 0 },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-md cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Add Group</span>
                  </button>
                </div>
                {budgetForm.groupAllocations.map((alloc, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={alloc.targetName}
                      onChange={(e) => {
                        const updated = [...budgetForm.groupAllocations];
                        updated[idx] = { ...updated[idx], targetName: e.target.value };
                        setBudgetForm(prev => ({ ...prev, groupAllocations: updated }));
                      }}
                      className="col-span-5 px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium outline-none focus:border-blue-600"
                    >
                      {allGroupNames.map(g => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                    <select
                      value={alloc.type}
                      onChange={(e) => {
                        const updated = [...budgetForm.groupAllocations];
                        updated[idx] = { ...updated[idx], type: e.target.value as any };
                        setBudgetForm(prev => ({ ...prev, groupAllocations: updated }));
                      }}
                      className="col-span-3 px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium outline-none focus:border-blue-600"
                    >
                      <option value="On Nett Transactions">On Nett Transactions</option>
                      <option value="Closing Balance">Closing Balance</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Amount"
                      value={alloc.amount || ''}
                      onChange={(e) => {
                        const updated = [...budgetForm.groupAllocations];
                        updated[idx] = { ...updated[idx], amount: Number(e.target.value) || 0 };
                        setBudgetForm(prev => ({ ...prev, groupAllocations: updated }));
                      }}
                      className="col-span-3 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-right outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setBudgetForm(prev => ({
                          ...prev,
                          groupAllocations: prev.groupAllocations.filter((_, i) => i !== idx),
                        }))
                      }
                      className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-md flex justify-center cursor-pointer"
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </div>

              {/* Ledger Allocations */}
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 text-sm">Ledger Budgets</span>
                  <button
                    type="button"
                    onClick={() => {
                      const first = ledgers[0];
                      if (!first) {
                        toast.error('Create at least one ledger first');
                        return;
                      }
                      setBudgetForm(prev => ({
                        ...prev,
                        ledgerAllocations: [
                          ...prev.ledgerAllocations,
                          { targetId: first.id, targetName: first.name, type: 'On Nett Transactions', amount: 0 },
                        ],
                      }));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-md cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Add Ledger</span>
                  </button>
                </div>
                {budgetForm.ledgerAllocations.map((alloc, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={alloc.targetId || ''}
                      onChange={(e) => {
                        const selected = ledgers.find(l => l.id === e.target.value);
                        const updated = [...budgetForm.ledgerAllocations];
                        updated[idx] = {
                          ...updated[idx],
                          targetId: selected?.id || '',
                          targetName: selected?.name || '',
                        };
                        setBudgetForm(prev => ({ ...prev, ledgerAllocations: updated }));
                      }}
                      className="col-span-5 px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium outline-none focus:border-blue-600"
                    >
                      {ledgers.map(l => (
                        <option key={l.id} value={l.id}>{l.name} ({l.group})</option>
                      ))}
                    </select>
                    <select
                      value={alloc.type}
                      onChange={(e) => {
                        const updated = [...budgetForm.ledgerAllocations];
                        updated[idx] = { ...updated[idx], type: e.target.value as any };
                        setBudgetForm(prev => ({ ...prev, ledgerAllocations: updated }));
                      }}
                      className="col-span-3 px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium outline-none focus:border-blue-600"
                    >
                      <option value="On Nett Transactions">On Nett Transactions</option>
                      <option value="Closing Balance">Closing Balance</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Amount"
                      value={alloc.amount || ''}
                      onChange={(e) => {
                        const updated = [...budgetForm.ledgerAllocations];
                        updated[idx] = { ...updated[idx], amount: Number(e.target.value) || 0 };
                        setBudgetForm(prev => ({ ...prev, ledgerAllocations: updated }));
                      }}
                      className="col-span-3 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-right outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setBudgetForm(prev => ({
                          ...prev,
                          ledgerAllocations: prev.ledgerAllocations.filter((_, i) => i !== idx),
                        }))
                      }
                      className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-md flex justify-center cursor-pointer"
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </div>

              {/* Cost Centre Allocations */}
              {activeCompany?.enableCostCenters !== false && costCenters.length > 0 && (
                <div className="space-y-2 border-t border-slate-200 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800 text-sm">Cost Centre Budgets</span>
                    <button
                      type="button"
                      onClick={() => {
                        const first = costCenters[0];
                        setBudgetForm(prev => ({
                          ...prev,
                          costCenterAllocations: [
                            ...prev.costCenterAllocations,
                            { targetId: first.id, targetName: first.name, type: 'On Nett Transactions', amount: 0 },
                          ],
                        }));
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-md cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>Add Cost Centre</span>
                    </button>
                  </div>
                  {budgetForm.costCenterAllocations.map((alloc, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={alloc.targetId || ''}
                        onChange={(e) => {
                          const selected = costCenters.find(c => c.id === e.target.value);
                          const updated = [...budgetForm.costCenterAllocations];
                          updated[idx] = {
                            ...updated[idx],
                            targetId: selected?.id || '',
                            targetName: selected?.name || '',
                          };
                          setBudgetForm(prev => ({ ...prev, costCenterAllocations: updated }));
                        }}
                        className="col-span-5 px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium outline-none focus:border-blue-600"
                      >
                        {costCenters.map(c => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                      <select
                        value={alloc.type}
                        onChange={(e) => {
                          const updated = [...budgetForm.costCenterAllocations];
                          updated[idx] = { ...updated[idx], type: e.target.value as any };
                          setBudgetForm(prev => ({ ...prev, costCenterAllocations: updated }));
                        }}
                        className="col-span-3 px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium outline-none focus:border-blue-600"
                      >
                        <option value="On Nett Transactions">On Nett Transactions</option>
                        <option value="Closing Balance">Closing Balance</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="Amount"
                        value={alloc.amount || ''}
                        onChange={(e) => {
                          const updated = [...budgetForm.costCenterAllocations];
                          updated[idx] = { ...updated[idx], amount: Number(e.target.value) || 0 };
                          setBudgetForm(prev => ({ ...prev, costCenterAllocations: updated }));
                        }}
                        className="col-span-3 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-right outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setBudgetForm(prev => ({
                            ...prev,
                            costCenterAllocations: prev.costCenterAllocations.filter((_, i) => i !== idx),
                          }))
                        }
                        className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-md flex justify-center cursor-pointer"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  placeholder="Optional description or department remarks"
                  value={budgetForm.notes}
                  onChange={(e) => setBudgetForm(prev => ({ ...prev, notes: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsBudgetModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg font-extrabold disabled:opacity-50 cursor-pointer"
                >
                  {savingBudget ? 'Saving...' : editingBudgetId ? 'Update Budget' : 'Save Budget'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Scenario Modal */}
      {isScenarioModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white flex items-center justify-between shrink-0">
              <h3 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">{editingScenarioId ? 'Alter Scenario' : 'Create Scenario'}</h3>
              <button
                type="button"
                onClick={() => setIsScenarioModalOpen(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleSaveScenario} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Scenario Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Provisional Forecast with Optional & Orders"
                  value={scenarioForm.name}
                  onChange={(e) => setScenarioForm(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold outline-none focus:border-blue-600"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={scenarioForm.includeActuals}
                  onChange={(e) => setScenarioForm(prev => ({ ...prev, includeActuals: e.target.checked }))}
                  className="h-4 w-4 text-blue-600 border-slate-300 rounded"
                />
                <div>
                  <div className="font-bold text-slate-800">Include Actuals</div>
                  <div className="text-[11px] text-slate-500">
                    Start from actual posted regular vouchers before applying provisional adjustments.
                  </div>
                </div>
              </label>

              <div className="space-y-2">
                <div className="font-bold text-slate-800">Include Provisional / Non-Accounting Vouchers</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PROVISIONAL_INCLUDE_OPTIONS.map(opt => {
                    const checked = scenarioForm.includeVoucherTypes.includes(opt.key);
                    return (
                      <label
                        key={opt.key}
                        className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setScenarioForm(prev => ({
                              ...prev,
                              includeVoucherTypes: e.target.checked
                                ? [...prev.includeVoucherTypes, opt.key]
                                : prev.includeVoucherTypes.filter(k => k !== opt.key),
                            }));
                          }}
                          className="h-4 w-4 text-emerald-600 border-slate-300 rounded"
                        />
                        <span className="font-medium text-slate-700">{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-slate-800">Exclude Voucher Types (Optional)</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {STANDARD_VOUCHER_TYPES.map(vType => {
                    const checked = scenarioForm.excludeVoucherTypes.includes(vType);
                    return (
                      <label
                        key={vType}
                        className="flex items-center gap-2 px-2.5 py-1.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setScenarioForm(prev => ({
                              ...prev,
                              excludeVoucherTypes: e.target.checked
                                ? [...prev.excludeVoucherTypes, vType]
                                : prev.excludeVoucherTypes.filter(k => k !== vType),
                            }));
                          }}
                          className="h-3.5 w-3.5 text-rose-600 border-slate-300 rounded"
                        />
                        <span className="font-medium text-slate-700">{vType}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  placeholder="Optional scenario assumptions"
                  value={scenarioForm.notes}
                  onChange={(e) => setScenarioForm(prev => ({ ...prev, notes: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsScenarioModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingScenario}
                  className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg font-extrabold disabled:opacity-50 cursor-pointer"
                >
                  {savingScenario ? 'Saving...' : editingScenarioId ? 'Update Scenario' : 'Save Scenario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-sm overflow-hidden">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-300" />
                <span>Delete {deleteTarget.kind === 'budget' ? 'Budget' : 'Scenario'}?</span>
              </h3>
              <button type="button" onClick={() => setDeleteTarget(null)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-600">
                Are you sure you want to delete <span className="font-bold text-slate-900">{deleteTarget.name}</span>? This cannot be undone.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 border border-slate-300 bg-slate-100 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-extrabold cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
