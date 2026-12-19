import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ShieldCheck,
  Search,
  Download,
  ChevronDown,
  ChevronRight,
  PlusCircle,
  Pencil,
  Ban,
  Trash2,
  User,
  Clock,
  ArrowRight,
  Lock,
} from 'lucide-react';
import { toast } from 'sonner';
import { AuditLogEntry, Company } from '../types';
import { subscribeAuditLogs } from '../lib/auditLog';

interface AuditTrailPanelProps {
  company: Company | null;
  dateRange?: { from: string; to: string };
  filterVoucherId?: string;
  compact?: boolean;
}

export default function AuditTrailPanel({
  company,
  dateRange,
  filterVoucherId,
  compact = false,
}: AuditTrailPanelProps) {
  const companyId = company?.id || 'default';
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [actionFilter, setActionFilter] = useState<'ALL' | AuditLogEntry['action']>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    if (!companyId) return;
    return subscribeAuditLogs(companyId, setLogs);
  }, [companyId]);

  const scopedLogs = useMemo(() => {
    return logs.filter((entry) => {
      if (filterVoucherId && entry.entityId !== filterVoucherId) return false;
      if (dateRange?.from && !filterVoucherId && entry.timestamp.slice(0, 10) < dateRange.from) return false;
      if (dateRange?.to && !filterVoucherId && entry.timestamp.slice(0, 10) > dateRange.to) return false;
      return true;
    });
  }, [logs, filterVoucherId, dateRange?.from, dateRange?.to]);

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    scopedLogs.forEach((l) => {
      if (l.voucherType) set.add(l.voucherType);
    });
    return Array.from(set).sort();
  }, [scopedLogs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedLogs.filter((entry) => {
      if (actionFilter !== 'ALL' && entry.action !== actionFilter) return false;
      if (typeFilter !== 'ALL' && entry.voucherType !== typeFilter) return false;
      if (!q) return true;
      return (
        (entry.voucherNumber || '').toLowerCase().includes(q) ||
        (entry.voucherType || '').toLowerCase().includes(q) ||
        (entry.userName || '').toLowerCase().includes(q) ||
        (entry.userEmail || '').toLowerCase().includes(q) ||
        (entry.summary || '').toLowerCase().includes(q) ||
        entry.changes.some(
          (c) =>
            c.label.toLowerCase().includes(q) ||
            c.oldValue.toLowerCase().includes(q) ||
            c.newValue.toLowerCase().includes(q)
        )
      );
    });
  }, [scopedLogs, actionFilter, typeFilter, search]);

  const counts = useMemo(() => {
    const c = { total: scopedLogs.length, CREATE: 0, EDIT: 0, CANCEL: 0, DELETE: 0 };
    scopedLogs.forEach((l) => {
      c[l.action] = (c[l.action] || 0) + 1;
    });
    return c;
  }, [scopedLogs]);

  const actionMeta = (action: AuditLogEntry['action']) => {
    if (action === 'CREATE') return { icon: PlusCircle, label: 'Created', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    if (action === 'EDIT') return { icon: Pencil, label: 'Edited', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    if (action === 'CANCEL') return { icon: Ban, label: 'Cancelled', cls: 'bg-orange-50 text-orange-800 border-orange-200' };
    return { icon: Trash2, label: 'Deleted', cls: 'bg-rose-50 text-rose-800 border-rose-200' };
  };

  const handleExportExcel = () => {
    if (filteredLogs.length === 0) {
      toast.error('No audit log records to export');
      return;
    }
    const rows = filteredLogs.flatMap((entry) => {
      if (entry.changes.length === 0) {
        return [{
          Timestamp: new Date(entry.timestamp).toLocaleString(),
          Action: entry.action,
          'Voucher Type': entry.voucherType || '',
          'Voucher No.': entry.voucherNumber || '',
          User: entry.userName,
          Email: entry.userEmail || '',
          Field: '—',
          'Old Value': entry.oldSnapshot ? JSON.stringify(entry.oldSnapshot) : '—',
          'New Value': entry.newSnapshot ? JSON.stringify(entry.newSnapshot) : '—',
          Summary: entry.summary,
        }];
      }
      return entry.changes.map((c) => ({
        Timestamp: new Date(entry.timestamp).toLocaleString(),
        Action: entry.action,
        'Voucher Type': entry.voucherType || '',
        'Voucher No.': entry.voucherNumber || '',
        User: entry.userName,
        Email: entry.userEmail || '',
        Field: c.label,
        'Old Value': c.oldValue,
        'New Value': c.newValue,
        Summary: entry.summary,
      }));
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'MCA Audit Trail');
    XLSX.writeFile(wb, `Audit_Trail_Edit_Log_${(company?.name || 'Company').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`);
    toast.success('Audit Trail exported to Excel!');
  };

  return (
    <div className="space-y-4 font-sans">
      {/* Header Banner */}
      {!compact && (
        <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
              <ShieldCheck size={22} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-extrabold tracking-tight">Audit Trail / Edit Log (MCA Compliance)</h3>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                  <Lock size={10} /> Immutable Log
                </span>
              </div>
              <p className="text-[11px] text-sky-200 mt-0.5">
                Every voucher creation, edit, cancellation, and deletion is recorded permanently with user identity and old vs new values.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg text-xs font-extrabold cursor-pointer shrink-0 shadow-xs"
          >
            <Download size={14} />
            <span>Export Audit Excel</span>
          </button>
        </div>
      )}

      {/* KPI Strip */}
      {!compact && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[10px] font-bold uppercase text-slate-500">Total Events</p>
            <p className="text-lg font-extrabold text-[#0f2942] font-mono tabular-nums mt-0.5">{counts.total}</p>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <p className="text-[10px] font-bold uppercase text-emerald-700">Created</p>
            <p className="text-lg font-extrabold text-emerald-800 font-mono tabular-nums mt-0.5">{counts.CREATE}</p>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-[10px] font-bold uppercase text-amber-700">Edited</p>
            <p className="text-lg font-extrabold text-amber-800 font-mono tabular-nums mt-0.5">{counts.EDIT}</p>
          </div>
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
            <p className="text-[10px] font-bold uppercase text-rose-700">Cancelled / Deleted</p>
            <p className="text-lg font-extrabold text-rose-800 font-mono tabular-nums mt-0.5">{counts.CANCEL + counts.DELETE}</p>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search voucher #, user, party, or changed field..."
            className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium outline-none focus:border-blue-600"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {(['ALL', 'CREATE', 'EDIT', 'CANCEL', 'DELETE'] as const).map((act) => (
            <button
              key={act}
              type="button"
              onClick={() => setActionFilter(act)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                actionFilter === act
                  ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {act}
            </button>
          ))}
        </div>
        {availableTypes.length > 0 && (
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600"
          >
            <option value="ALL">All Types</option>
            {availableTypes.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        )}
      </div>

      {/* Audit Log Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        {filteredLogs.length === 0 ? (
          <div className="py-12 px-6 text-center text-slate-500">
            <ShieldCheck size={36} className="mx-auto text-slate-300 mb-2" />
            <p className="text-sm font-bold text-slate-700">No audit trail entries yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Create, edit, cancel, or delete any voucher — complete user & old/new value history will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0f2942] text-amber-300 uppercase text-[10px] tracking-wider font-bold">
                <tr>
                  <th className="py-2.5 px-3 w-8"></th>
                  <th className="py-2.5 px-3">Date & Time</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Voucher</th>
                  <th className="py-2.5 px-3">User</th>
                  <th className="py-2.5 px-3">Summary</th>
                  <th className="py-2.5 px-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredLogs.map((entry, idx) => {
                  const rowKey = entry.id || `${entry.entityId}-${entry.timestamp}-${idx}`;
                  const isOpen = expandedId === rowKey;
                  const meta = actionMeta(entry.action);
                  const Icon = meta.icon;

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        onClick={() => setExpandedId(isOpen ? null : rowKey)}
                        className="hover:bg-blue-50/60 transition-colors cursor-pointer even:bg-slate-50/50"
                      >
                        <td className="py-2.5 px-3 text-slate-400">
                          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <Clock size={11} className="text-slate-400" />
                            <span>{new Date(entry.timestamp).toLocaleString()}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-extrabold uppercase ${meta.cls}`}>
                            <Icon size={11} />
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-bold text-[#0f2942]">{entry.voucherType}</div>
                          <div className="text-[10px] font-mono text-slate-500">#{entry.voucherNumber}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1 font-bold text-slate-800">
                            <User size={11} className="text-slate-400" />
                            <span>{entry.userName}</span>
                          </div>
                          {entry.userEmail && <div className="text-[10px] text-slate-500">{entry.userEmail}</div>}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 max-w-xs truncate">{entry.summary}</td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-[#0f2942] border border-blue-200 text-[10px] font-bold">
                            {entry.changes.length > 0 ? `${entry.changes.length} field${entry.changes.length === 1 ? '' : 's'}` : 'Snapshot'}
                          </span>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-slate-50">
                          <td colSpan={7} className="p-4 border-t border-slate-200">
                            {entry.changes.length > 0 ? (
                              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                                <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 text-[10px] font-extrabold uppercase text-slate-600">
                                  Field-by-Field Changes (Old Value → New Value)
                                </div>
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-[10px] uppercase text-slate-500 border-b border-slate-200 bg-slate-50">
                                      <th className="py-1.5 px-3 text-left w-44">Field</th>
                                      <th className="py-1.5 px-3 text-left">Old Value</th>
                                      <th className="py-1.5 px-2 w-8"></th>
                                      <th className="py-1.5 px-3 text-left">New Value</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {entry.changes.map((c) => (
                                      <tr key={c.field}>
                                        <td className="py-2 px-3 font-bold text-slate-800">{c.label}</td>
                                        <td className="py-2 px-3 font-mono text-rose-700 bg-rose-50/60 line-through break-all">{c.oldValue}</td>
                                        <td className="py-2 px-2 text-center text-slate-400">
                                          <ArrowRight size={12} className="mx-auto" />
                                        </td>
                                        <td className="py-2 px-3 font-mono font-bold text-emerald-800 bg-emerald-50/60 break-all">{c.newValue}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {entry.oldSnapshot && (
                                  <div className="bg-rose-50/50 border border-rose-200 rounded-lg p-3">
                                    <div className="text-[10px] font-extrabold uppercase text-rose-800 mb-1.5">Previous Snapshot</div>
                                    <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                                      {Object.entries(entry.oldSnapshot).map(([k, v]) => (
                                        <React.Fragment key={k}>
                                          <dt className="text-slate-500 font-semibold capitalize">{k}</dt>
                                          <dd className="font-mono text-slate-800 break-all">{String(v ?? '—')}</dd>
                                        </React.Fragment>
                                      ))}
                                    </dl>
                                  </div>
                                )}
                                {entry.newSnapshot && (
                                  <div className="bg-emerald-50/50 border border-emerald-200 rounded-lg p-3">
                                    <div className="text-[10px] font-extrabold uppercase text-emerald-800 mb-1.5">Recorded Snapshot</div>
                                    <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                                      {Object.entries(entry.newSnapshot).map(([k, v]) => (
                                        <React.Fragment key={k}>
                                          <dt className="text-slate-500 font-semibold capitalize">{k}</dt>
                                          <dd className="font-mono text-slate-800 break-all">{String(v ?? '—')}</dd>
                                        </React.Fragment>
                                      ))}
                                    </dl>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
