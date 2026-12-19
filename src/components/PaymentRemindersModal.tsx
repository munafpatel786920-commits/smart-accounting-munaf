import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  X,
  Bell,
  MessageCircle,
  Mail,
  Copy,
  Check,
  Download,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Search,
  History,
  Settings2,
  Phone,
  Globe,
} from 'lucide-react';
import { toast } from 'sonner';
import { Company, Ledger, Voucher } from '../types';
import { formatCurrency } from '../lib/utils';
import {
  PartyAgeingAlert,
  ReminderLogEntry,
  ReminderRules,
  ReminderTone,
  appendReminderLog,
  buildMailtoLink,
  buildPaymentReminderMessage,
  buildWhatsAppLinks,
  computePartyAgeingAlerts,
  loadReminderLogs,
  loadReminderRules,
  saveReminderRules,
} from '../lib/paymentReminders';

interface PaymentRemindersModalProps {
  isOpen: boolean;
  onClose: () => void;
  company: Company | null;
  ledgers: Ledger[];
  vouchers: Voucher[];
  initialMode?: 'RECEIVABLES' | 'PAYABLES';
}

type FilterTab = 'ALL' | 'OVERDUE' | 'CRITICAL' | 'DUE_SOON' | 'FOLLOW_UP_DUE';

export default function PaymentRemindersModal({
  isOpen,
  onClose,
  company,
  ledgers,
  vouchers,
  initialMode = 'RECEIVABLES',
}: PaymentRemindersModalProps) {
  const companyId = company?.id || 'default';
  const currency = company?.currencySymbol || '₹';

  const [mode, setMode] = useState<'RECEIVABLES' | 'PAYABLES'>(initialMode);
  const [viewTab, setViewTab] = useState<'QUEUE' | 'HISTORY'>('QUEUE');
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [search, setSearch] = useState('');
  const [rules, setRules] = useState<ReminderRules>(() => loadReminderRules(companyId));
  const [logs, setLogs] = useState<ReminderLogEntry[]>(() => loadReminderLogs(companyId));
  const [showRules, setShowRules] = useState(false);

  const [selectedLedgerId, setSelectedLedgerId] = useState<string>('');
  const [tone, setTone] = useState<ReminderTone>('POLITE');
  const [phoneOverride, setPhoneOverride] = useState('');
  const [emailOverride, setEmailOverride] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [customBody, setCustomBody] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    const loadedRules = loadReminderRules(companyId);
    setRules(loadedRules);
    setTone(loadedRules.defaultTone);
    setLogs(loadReminderLogs(companyId));
  }, [isOpen, companyId, initialMode]);

  const alerts = useMemo(
    () =>
      computePartyAgeingAlerts({
        ledgers,
        vouchers,
        mode,
        defaultCreditDays: rules.defaultCreditDays,
      }),
    [ledgers, vouchers, mode, rules.defaultCreditDays]
  );

  const lastReminderByLedger = useMemo(() => {
    const map: Record<string, ReminderLogEntry> = {};
    for (const log of logs) {
      if (!map[log.ledgerId]) map[log.ledgerId] = log;
    }
    return map;
  }, [logs]);

  const needsFollowUp = (alert: PartyAgeingAlert): boolean => {
    if (alert.overdueAmount < rules.minOverdueAmount) return false;
    const last = alert.ledger.id ? lastReminderByLedger[alert.ledger.id] : undefined;
    if (!last) return true;
    const elapsedDays = (Date.now() - new Date(last.sentAt).getTime()) / (1000 * 60 * 60 * 24);
    return elapsedDays >= rules.repeatCooldownDays;
  };

  const kpis = useMemo(() => {
    const totalPending = alerts.reduce((s, a) => s + a.balance, 0);
    const totalOverdue = alerts.reduce((s, a) => s + a.overdueAmount, 0);
    const criticalAmt = alerts.reduce((s, a) => s + a.buckets.d60_plus, 0);
    const followUpCount = alerts.filter(needsFollowUp).length;
    return { totalPending, totalOverdue, criticalAmt, followUpCount };
  }, [alerts, lastReminderByLedger, rules]);

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (filterTab === 'OVERDUE' && a.overdueAmount <= 0) return false;
      if (filterTab === 'CRITICAL' && a.risk !== 'CRITICAL') return false;
      if (filterTab === 'DUE_SOON' && a.risk !== 'DUE_SOON') return false;
      if (filterTab === 'FOLLOW_UP_DUE' && !needsFollowUp(a)) return false;
      if (!q) return true;
      return (
        a.ledger.name.toLowerCase().includes(q) ||
        (a.ledger.phone || '').toLowerCase().includes(q) ||
        (a.ledger.email || '').toLowerCase().includes(q)
      );
    });
  }, [alerts, filterTab, search, lastReminderByLedger, rules]);

  useEffect(() => {
    if (!isOpen) return;
    if (!selectedLedgerId || !alerts.some((a) => a.ledger.id === selectedLedgerId)) {
      const next = filteredAlerts[0]?.ledger.id || alerts[0]?.ledger.id || '';
      setSelectedLedgerId(next);
    }
  }, [isOpen, alerts, filteredAlerts, selectedLedgerId]);

  const selectedAlert = useMemo(
    () => alerts.find((a) => a.ledger.id === selectedLedgerId) || null,
    [alerts, selectedLedgerId]
  );

  useEffect(() => {
    if (!selectedAlert) return;
    setPhoneOverride(selectedAlert.ledger.phone || '');
    setEmailOverride(selectedAlert.ledger.email || '');
    const draft = buildPaymentReminderMessage({
      alert: selectedAlert,
      company,
      tone,
      mode,
    });
    setCustomSubject(draft.subject);
    setCustomBody(draft.body);
  }, [selectedAlert?.ledger.id, selectedAlert?.balance, selectedAlert?.overdueAmount, tone, mode, company?.name]);

  const recordFollowUp = (channel: ReminderLogEntry['channel']) => {
    if (!selectedAlert?.ledger.id) return;
    const entry: ReminderLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ledgerId: selectedAlert.ledger.id,
      ledgerName: selectedAlert.ledger.name,
      channel,
      tone,
      amount: selectedAlert.balance,
      overdueDays: selectedAlert.maxOverdueDays,
      sentAt: new Date().toISOString(),
    };
    const next = appendReminderLog(companyId, entry);
    setLogs(next);
  };

  const handleRuleChange = (patch: Partial<ReminderRules>) => {
    const next = { ...rules, ...patch };
    setRules(next);
    saveReminderRules(companyId, next);
  };

  const handleExportExcel = () => {
    if (alerts.length === 0) {
      toast.error('No pending balances to export');
      return;
    }
    const rows = alerts.map((a) => {
      const last = a.ledger.id ? lastReminderByLedger[a.ledger.id] : undefined;
      return {
        'Party Name': a.ledger.name,
        Phone: a.ledger.phone || '',
        Email: a.ledger.email || '',
        'Credit Days': a.creditPeriod,
        'Total Pending': Number(a.balance.toFixed(2)),
        'Overdue Amount': Number(a.overdueAmount.toFixed(2)),
        '0-15 Days': Number(a.buckets.d0_15.toFixed(2)),
        '16-30 Days': Number(a.buckets.d16_30.toFixed(2)),
        '31-60 Days': Number(a.buckets.d31_60.toFixed(2)),
        '60+ Days': Number(a.buckets.d60_plus.toFixed(2)),
        'Max Overdue Days': a.maxOverdueDays,
        Risk: a.risk,
        'Last Reminded': last ? new Date(last.sentAt).toLocaleString() : 'Never',
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Ageing Alerts');
    XLSX.writeFile(wb, `Payment_Ageing_Alerts_${mode}.xlsx`);
    toast.success('Ageing Alerts exported to Excel');
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(customBody);
    setCopied(true);
    recordFollowUp('COPY');
    toast.success('Reminder message copied & logged!');
    window.setTimeout(() => setCopied(false), 2200);
  };

  if (!isOpen) return null;

  const wa = buildWhatsAppLinks(phoneOverride, customBody);
  const mailHref = buildMailtoLink(emailOverride, customSubject, customBody);

  const riskBadge = (risk: PartyAgeingAlert['risk']) => {
    if (risk === 'CRITICAL') return 'bg-rose-100 text-rose-800 border-rose-200';
    if (risk === 'HIGH') return 'bg-amber-100 text-amber-800 border-amber-200';
    if (risk === 'DUE_SOON') return 'bg-sky-100 text-sky-800 border-sky-200';
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/65 backdrop-blur-sm p-3 sm:p-5" data-global-modal="true">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden font-sans">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300">
              <Bell size={20} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight">Payment Reminders & Ageing Alerts</h2>
              <p className="text-[11px] text-sky-200 font-medium">
                {kpis.followUpCount} follow-up{kpis.followUpCount === 1 ? '' : 's'} due today · Credit term: {rules.defaultCreditDays} days
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-white/10 p-0.5 rounded-lg flex text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setMode('RECEIVABLES')}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${mode === 'RECEIVABLES' ? 'bg-amber-400 text-slate-950' : 'text-sky-100 hover:text-white'}`}
              >
                Receivables
              </button>
              <button
                type="button"
                onClick={() => setMode('PAYABLES')}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${mode === 'PAYABLES' ? 'bg-amber-400 text-slate-950' : 'text-sky-100 hover:text-white'}`}
              >
                Payables
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowRules((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-bold cursor-pointer"
            >
              <Settings2 size={13} />
              <span className="hidden sm:inline">Rules</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              <Download size={13} />
              <span className="hidden sm:inline">Excel</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-bold cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Optional Rules Bar */}
        {showRules && (
          <div className="bg-amber-50 border-b border-amber-200 px-5 py-2.5 flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5 font-bold text-slate-800">
              <span>Default Credit Days:</span>
              <input
                type="number"
                min={0}
                max={365}
                value={rules.defaultCreditDays}
                onChange={(e) => handleRuleChange({ defaultCreditDays: Math.max(0, Number(e.target.value) || 0) })}
                className="w-16 px-2 py-1 bg-white border border-amber-300 rounded font-mono font-bold"
              />
            </label>
            <label className="flex items-center gap-1.5 font-bold text-slate-800">
              <span>Repeat Follow-Up (days):</span>
              <input
                type="number"
                min={1}
                max={60}
                value={rules.repeatCooldownDays}
                onChange={(e) => handleRuleChange({ repeatCooldownDays: Math.max(1, Number(e.target.value) || 1) })}
                className="w-16 px-2 py-1 bg-white border border-amber-300 rounded font-mono font-bold"
              />
            </label>
            <label className="flex items-center gap-1.5 font-bold text-slate-800">
              <span>Default Tone:</span>
              <select
                value={rules.defaultTone}
                onChange={(e) => {
                  const t = e.target.value as ReminderTone;
                  handleRuleChange({ defaultTone: t });
                  setTone(t);
                }}
                className="px-2 py-1 bg-white border border-amber-300 rounded font-bold"
              >
                <option value="POLITE">Polite</option>
                <option value="FIRM">Firm</option>
                <option value="URGENT">Urgent</option>
                <option value="HINGLISH">Hinglish</option>
              </select>
            </label>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-5 py-3 bg-slate-50 border-b border-slate-200 shrink-0">
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Pending</p>
            <p className="text-base sm:text-lg font-extrabold text-[#0f2942] font-mono tabular-nums mt-0.5">{formatCurrency(kpis.totalPending, currency)}</p>
          </div>
          <div className="bg-white rounded-xl border border-amber-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Overdue Amount</p>
            <p className="text-base sm:text-lg font-extrabold text-amber-800 font-mono tabular-nums mt-0.5">{formatCurrency(kpis.totalOverdue, currency)}</p>
          </div>
          <div className="bg-white rounded-xl border border-rose-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-rose-700">60+ Days Critical</p>
            <p className="text-base sm:text-lg font-extrabold text-rose-700 font-mono tabular-nums mt-0.5">{formatCurrency(kpis.criticalAmt, currency)}</p>
          </div>
          <div className="bg-white rounded-xl border border-emerald-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Follow-Ups Due Today</p>
            <p className="text-base sm:text-lg font-extrabold text-emerald-700 font-mono tabular-nums mt-0.5">{kpis.followUpCount} Parties</p>
          </div>
        </div>

        {/* Sub-nav: Queue vs History */}
        <div className="px-5 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewTab('QUEUE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                viewTab === 'QUEUE' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <AlertTriangle size={13} />
              <span>Follow-Up Queue ({alerts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('HISTORY')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                viewTab === 'HISTORY' ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <History size={13} />
              <span>Sent Log ({logs.length})</span>
            </button>
          </div>
        </div>

        {/* Main Content */}
        {viewTab === 'HISTORY' ? (
          <div className="flex-1 overflow-y-auto p-5 bg-slate-50">
            {logs.length === 0 ? (
              <div className="text-center py-14 text-slate-500 text-sm">
                <Clock size={34} className="mx-auto text-slate-300 mb-2" />
                No reminders logged yet. Send or copy a reminder from the Follow-Up Queue!
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#0f2942] text-amber-300 uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-4">Date & Time</th>
                      <th className="py-2.5 px-4">Party</th>
                      <th className="py-2.5 px-4">Channel</th>
                      <th className="py-2.5 px-4">Tone</th>
                      <th className="py-2.5 px-4 text-right">Amount</th>
                      <th className="py-2.5 px-4 text-center">Max Overdue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {logs.map((log) => (
                      <tr key={log.id} className="even:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-slate-600">{new Date(log.sentAt).toLocaleString()}</td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">{log.ledgerName}</td>
                        <td className="py-2.5 px-4">
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-[#0f2942] border border-blue-200 font-bold text-[10px]">
                            {log.channel}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 font-semibold">{log.tone}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">{formatCurrency(log.amount, currency)}</td>
                        <td className="py-2.5 px-4 text-center font-mono text-rose-700 font-bold">{log.overdueDays > 0 ? `${log.overdueDays}d` : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
            {/* Left: Party Ageing Alert List */}
            <div className="w-full lg:w-[46%] border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col overflow-hidden bg-slate-50/50 max-h-[42vh] lg:max-h-none">
              <div className="p-3 bg-white border-b border-slate-200 space-y-2">
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search party, phone, or email..."
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-medium outline-none focus:border-blue-600 focus:bg-white"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {([
                    { id: 'ALL', label: 'All' },
                    { id: 'FOLLOW_UP_DUE', label: 'Due Today' },
                    { id: 'OVERDUE', label: 'Overdue' },
                    { id: 'CRITICAL', label: '60+ Critical' },
                    { id: 'DUE_SOON', label: 'Due Soon' },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterTab(tab.id)}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold border cursor-pointer ${
                        filterTab === tab.id
                          ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-200 bg-white">
                {filteredAlerts.map((alert) => {
                  const id = alert.ledger.id || '';
                  const isSelected = id === selectedLedgerId;
                  const last = id ? lastReminderByLedger[id] : undefined;
                  const total = alert.balance || 1;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedLedgerId(id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        isSelected ? 'bg-blue-50 border-l-4 border-[#0f2942]' : 'hover:bg-slate-50 border-l-4 border-transparent'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-slate-900 truncate">{alert.ledger.name}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className={`px-1.5 py-0.5 rounded border text-[9px] font-extrabold uppercase ${riskBadge(alert.risk)}`}>
                              {alert.risk === 'CRITICAL' ? '60+ / Critical' : alert.risk === 'HIGH' ? `${alert.maxOverdueDays}d Overdue` : alert.risk === 'DUE_SOON' ? 'Due Soon' : 'Current'}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {alert.pendingInvoices.length} bill{alert.pendingInvoices.length === 1 ? '' : 's'}
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-extrabold text-[#0f2942] font-mono tabular-nums">
                            {formatCurrency(alert.balance, currency)}
                          </p>
                          {alert.overdueAmount > 0 && (
                            <p className="text-[10px] font-bold text-rose-700 font-mono tabular-nums">
                              OD: {formatCurrency(alert.overdueAmount, currency)}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Mini ageing bar */}
                      <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
                        <div className="bg-blue-500" style={{ width: `${(alert.buckets.d0_15 / total) * 100}%` }} />
                        <div className="bg-emerald-500" style={{ width: `${(alert.buckets.d16_30 / total) * 100}%` }} />
                        <div className="bg-amber-500" style={{ width: `${(alert.buckets.d31_60 / total) * 100}%` }} />
                        <div className="bg-rose-600" style={{ width: `${(alert.buckets.d60_plus / total) * 100}%` }} />
                      </div>

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
                        <span>{alert.ledger.phone || alert.ledger.email || 'No phone/email saved'}</span>
                        <span className={last ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {last ? `Last: ${last.channel} (${new Date(last.sentAt).toLocaleDateString()})` : 'Not reminded yet'}
                        </span>
                      </div>
                    </button>
                  );
                })}
                {filteredAlerts.length === 0 && (
                  <div className="py-12 text-center text-xs text-slate-500">
                    <CheckCircle2 size={28} className="mx-auto text-emerald-400 mb-1.5" />
                    No parties match this filter.
                  </div>
                )}
              </div>
            </div>

            {/* Right: Message Composer & One-Click Follow-Up */}
            <div className="flex-1 flex flex-col overflow-y-auto p-4 sm:p-5 bg-white space-y-4">
              {!selectedAlert ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400 py-14">
                  <Bell size={34} className="mb-2 text-slate-300" />
                  <p className="text-sm font-bold text-slate-600">Select a party to prepare a follow-up reminder</p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200">
                    <div>
                      <h3 className="text-sm font-extrabold text-[#0f2942]">{selectedAlert.ledger.name}</h3>
                      <p className="text-[11px] text-slate-500">
                        Credit Term: {selectedAlert.creditPeriod}d · Oldest Bill: {selectedAlert.maxAgeDays}d · Pending: <strong className="text-slate-900">{formatCurrency(selectedAlert.balance, currency)}</strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(['POLITE', 'FIRM', 'URGENT', 'HINGLISH'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTone(t)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                            tone === t
                              ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Contact Inputs */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 flex items-center gap-1">
                        <Phone size={11} /> WhatsApp Phone
                      </label>
                      <input
                        type="text"
                        value={phoneOverride}
                        onChange={(e) => setPhoneOverride(e.target.value)}
                        placeholder="e.g. 9876543210"
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold outline-none focus:border-blue-600 focus:bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 flex items-center gap-1">
                        <Mail size={11} /> Email Address
                      </label>
                      <input
                        type="email"
                        value={emailOverride}
                        onChange={(e) => setEmailOverride(e.target.value)}
                        placeholder="party@example.com"
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:bg-white"
                      />
                    </div>
                  </div>

                  {/* Subject */}
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Email Subject</label>
                    <input
                      type="text"
                      value={customSubject}
                      onChange={(e) => setCustomSubject(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:bg-white"
                    />
                  </div>

                  {/* Message Body */}
                  <div className="flex-1 flex flex-col min-h-[160px]">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-bold uppercase text-slate-500">Reminder Message (Editable)</label>
                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                      >
                        {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        <span>{copied ? 'Copied!' : 'Copy & Log'}</span>
                      </button>
                    </div>
                    <textarea
                      rows={8}
                      value={customBody}
                      onChange={(e) => setCustomBody(e.target.value)}
                      className="w-full flex-1 p-3 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono text-slate-800 outline-none focus:border-[#0f2942] focus:bg-white leading-relaxed"
                    />
                  </div>

                  {/* Send Actions */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                    <a
                      href={mailHref}
                      onClick={() => {
                        recordFollowUp('EMAIL');
                        toast.success('Opening Email client & logged follow-up!');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-xl text-xs font-extrabold cursor-pointer shadow-xs"
                    >
                      <Mail size={14} />
                      <span>Send Email</span>
                    </a>
                    <a
                      href={wa.webUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        recordFollowUp('WHATSAPP');
                        toast.success('Opening WhatsApp Web & logged follow-up!');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      <Globe size={14} />
                      <span>WhatsApp Web</span>
                    </a>
                    <a
                      href={wa.appUrl}
                      onClick={() => {
                        recordFollowUp('WHATSAPP');
                        toast.success('Opening WhatsApp App & logged follow-up!');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold cursor-pointer shadow-sm"
                    >
                      <MessageCircle size={14} />
                      <span>WhatsApp App</span>
                    </a>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
