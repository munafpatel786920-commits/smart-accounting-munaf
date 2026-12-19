import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  FileWarning,
  Search,
  Sparkles,
  Trash2
} from 'lucide-react';
import { toast } from 'sonner';
import { Ledger, Voucher } from '../types';
import {
  Gstr2bInvoice,
  ReconStatus,
  parseGstr2bFile,
  reconcileGstr2b,
  buildSampleGstr2bFromBooks
} from '../lib/gstrReturns';

interface Gstr2bReconciliationPanelProps {
  vouchers: Voucher[];
  ledgers: Ledger[];
  dateRange: { from: string; to: string };
  formatCurrency: (val: number) => string;
}

export default function Gstr2bReconciliationPanel({
  vouchers,
  ledgers,
  dateRange,
  formatCurrency
}: Gstr2bReconciliationPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [portalInvoices, setPortalInvoices] = useState<Gstr2bInvoice[]>([]);
  const [sourceName, setSourceName] = useState<string>('');
  const [tolerance, setTolerance] = useState<number>(2);
  const [filterStatus, setFilterStatus] = useState<'ALL' | ReconStatus>('ALL');
  const [search, setSearch] = useState('');

  const recon = useMemo(
    () => reconcileGstr2b({ vouchers, ledgers, dateRange, portalInvoices, tolerance }),
    [vouchers, ledgers, dateRange, portalInvoices, tolerance]
  );

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recon.rows.filter((r) => {
      if (filterStatus !== 'ALL' && r.status !== filterStatus) return false;
      if (!q) return true;
      return (
        r.supplierName.toLowerCase().includes(q) ||
        r.supplierGstin.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q)
      );
    });
  }, [recon.rows, filterStatus, search]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseGstr2bFile(file);
      if (parsed.length === 0) {
        toast.error('No invoices found in file. Upload a valid GSTR-2B JSON, Excel (.xlsx), or CSV.');
        return;
      }
      setPortalInvoices(parsed);
      setSourceName(`${file.name} (${parsed.length} invoices)`);
      toast.success(`Imported ${parsed.length} GSTR-2B invoices — auto-matching complete!`);
    } catch (err: any) {
      toast.error('Could not parse GSTR-2B file: ' + (err?.message || 'Invalid format'));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleLoadSample = () => {
    const sample = buildSampleGstr2bFromBooks(vouchers, ledgers, dateRange);
    setPortalInvoices(sample);
    setSourceName(`Sample GSTR-2B (${sample.length} invoices)`);
    toast.success('Sample GSTR-2B loaded from your Purchase bills (+ demo mismatch/missing rows).');
  };

  const handleExportExcel = () => {
    const data = visibleRows.map((r) => ({
      Status: r.status.replace(/_/g, ' '),
      Supplier: r.supplierName,
      GSTIN: r.supplierGstin,
      'Invoice No': r.invoiceNo,
      Date: r.invoiceDate,
      'Books Taxable': r.bookTaxable,
      'Books GST': r.bookTax,
      '2B Taxable': r.portalTaxable,
      '2B GST': r.portalTax,
      'Tax Diff (2B - Books)': r.taxDiff,
      Remarks: r.note
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'GSTR-2B Recon');
    XLSX.writeFile(wb, `GSTR2B_Reconciliation_${dateRange.from}_to_${dateRange.to}.xlsx`);
    toast.success('GSTR-2B reconciliation Excel exported!');
  };

  const statusBadge = (status: ReconStatus) => {
    switch (status) {
      case 'MATCHED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-extrabold uppercase">
            <CheckCircle2 size={11} /> Matched
          </span>
        );
      case 'MISMATCH':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-extrabold uppercase">
            <AlertTriangle size={11} /> Mismatch
          </span>
        );
      case 'MISSING_IN_BOOKS':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-extrabold uppercase">
            <FileWarning size={11} /> Missing in Books
          </span>
        );
      case 'MISSING_IN_2B':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-extrabold uppercase">
            <FileWarning size={11} /> Missing in 2B
          </span>
        );
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Top Upload & Controls Banner */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="space-y-1">
          <h4 className="text-sm font-extrabold text-[#0f2942]">
            GSTR-2B Auto-Reconciliation (Purchase Register vs Supplier Portal Data)
          </h4>
          <p className="text-xs text-slate-600">
            Upload your GST Portal <strong>GSTR-2B JSON</strong> (or Excel/CSV) to auto-match against Purchase bills.
            {sourceName && <span className="ml-2 font-bold text-emerald-700">Loaded: {sourceName}</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Upload size={14} /> Upload GSTR-2B (JSON / Excel)
          </button>
          <button
            type="button"
            onClick={handleLoadSample}
            className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Sparkles size={14} /> Load Sample 2B
          </button>
          {portalInvoices.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={13} /> Export Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  setPortalInvoices([]);
                  setSourceName('');
                }}
                className="px-2.5 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                title="Clear loaded GSTR-2B data"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Matched (Eligible ITC)</div>
          <div className="text-2xl font-extrabold font-mono text-emerald-900 mt-1">{recon.summary.matched}</div>
          <div className="text-[11px] text-emerald-700 mt-0.5 font-mono">
            ITC: {formatCurrency(recon.summary.eligibleItc)}
          </div>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase text-amber-800">Amount Mismatch</div>
          <div className="text-2xl font-extrabold font-mono text-amber-900 mt-1">{recon.summary.mismatch}</div>
          <div className="text-[11px] text-amber-700 mt-0.5">Tolerance: ±₹{tolerance}</div>
        </div>
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase text-blue-800">Missing in Books</div>
          <div className="text-2xl font-extrabold font-mono text-blue-900 mt-1">{recon.summary.missingInBooks}</div>
          <div className="text-[11px] text-blue-700 mt-0.5 font-mono">
            Unclaimed ITC: {formatCurrency(recon.summary.unclaimedItc)}
          </div>
        </div>
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase text-rose-700">Missing in 2B (At Risk)</div>
          <div className="text-2xl font-extrabold font-mono text-rose-900 mt-1">{recon.summary.missingIn2b}</div>
          <div className="text-[11px] text-rose-700 mt-0.5 font-mono">
            At Risk: {formatCurrency(recon.summary.atRiskItc)}
          </div>
        </div>
      </div>

      {/* Filters & Tolerance Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: 'ALL', label: `All (${recon.summary.total})` },
            { id: 'MATCHED', label: `Matched (${recon.summary.matched})` },
            { id: 'MISMATCH', label: `Mismatch (${recon.summary.mismatch})` },
            { id: 'MISSING_IN_BOOKS', label: `Missing in Books (${recon.summary.missingInBooks})` },
            { id: 'MISSING_IN_2B', label: `Missing in 2B (${recon.summary.missingIn2b})` }
          ] as { id: 'ALL' | ReconStatus; label: string }[]).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterStatus(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                filterStatus === t.id
                  ? 'bg-[#0f2942] text-amber-300'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <label className="text-[11px] font-bold text-slate-600">Tolerance:</label>
          <select
            value={tolerance}
            onChange={(e) => setTolerance(Number(e.target.value))}
            className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
          >
            <option value={0}>₹0 (Exact)</option>
            <option value={1}>±₹1</option>
            <option value={2}>±₹2</option>
            <option value={5}>±₹5</option>
            <option value={10}>±₹10</option>
          </select>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search supplier / GSTIN / bill"
              className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white outline-none focus:border-[#0f2942]"
            />
          </div>
        </div>
      </div>

      {/* Reconciliation Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs font-mono">
          <thead className="bg-[#0f2942] text-amber-300 uppercase text-[10px] font-bold">
            <tr>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5">Supplier / GSTIN</th>
              <th className="px-3.5 py-2.5">Invoice No.</th>
              <th className="px-3.5 py-2.5">Date</th>
              <th className="px-3.5 py-2.5 text-right">Books GST</th>
              <th className="px-3.5 py-2.5 text-right">2B GST</th>
              <th className="px-3.5 py-2.5 text-right">Diff (2B - Books)</th>
              <th className="px-3.5 py-2.5">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-400 font-sans">
                  {portalInvoices.length === 0
                    ? 'Upload a GSTR-2B JSON/Excel file (or click "Load Sample 2B") to start automatic reconciliation.'
                    : 'No matching rows for this filter.'}
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => (
                <tr key={row.id} className="even:bg-slate-50/70 hover:bg-blue-50/50">
                  <td className="px-3.5 py-2.5 whitespace-nowrap">{statusBadge(row.status)}</td>
                  <td className="px-3.5 py-2.5 font-sans">
                    <div className="font-bold text-[#0f2942]">{row.supplierName}</div>
                    <div className="text-[10px] font-mono text-slate-500">{row.supplierGstin || '-'}</div>
                  </td>
                  <td className="px-3.5 py-2.5 font-bold text-slate-900">{row.invoiceNo}</td>
                  <td className="px-3.5 py-2.5 text-slate-600">{row.invoiceDate}</td>
                  <td className="px-3.5 py-2.5 text-right font-bold">{formatCurrency(row.bookTax)}</td>
                  <td className="px-3.5 py-2.5 text-right font-bold">{formatCurrency(row.portalTax)}</td>
                  <td
                    className={`px-3.5 py-2.5 text-right font-extrabold ${
                      Math.abs(row.taxDiff) <= tolerance ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {row.taxDiff > 0 ? `+${formatCurrency(row.taxDiff)}` : formatCurrency(row.taxDiff)}
                  </td>
                  <td className="px-3.5 py-2.5 font-sans text-[11px] text-slate-600">{row.note}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
