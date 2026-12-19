import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  QrCode,
  Truck,
  Download,
  CheckCircle2,
  Printer,
  Copy,
  RefreshCw,
  Trash2,
  AlertCircle
} from 'lucide-react';
import { toast } from 'sonner';
import { Company, Ledger, Product, Voucher, EInvoiceDetails, EWayBillDetails } from '../types';
import { dataService } from '../services/dataService';
import {
  deriveFyFromDate,
  getNicDocType,
  generateIrnHash,
  generateAckNo,
  generateEwbNo,
  computeEwbValidUntil,
  buildEInvoiceQr,
  buildNicEInvoiceJson,
  buildNicEWayBillJson,
  downloadJsonFile
} from '../lib/gstCompliance';

interface EInvoiceEwayModalProps {
  isOpen: boolean;
  onClose: () => void;
  voucher: Voucher | null;
  company?: Company;
  ledgers: Ledger[];
  products: Product[];
  initialTab?: 'einvoice' | 'eway';
  onSaved?: (updated: Voucher) => void;
}

export default function EInvoiceEwayModal({
  isOpen,
  onClose,
  voucher,
  company,
  ledgers,
  products,
  initialTab = 'einvoice',
  onSaved
}: EInvoiceEwayModalProps) {
  const [tab, setTab] = useState<'einvoice' | 'eway'>(initialTab);
  const [busy, setBusy] = useState(false);

  // e-Invoice draft state
  const [irn, setIrn] = useState('');
  const [ackNo, setAckNo] = useState('');
  const [ackDate, setAckDate] = useState('');
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState('');
  const [qrPayload, setQrPayload] = useState('');
  const [einvoiceStatus, setEinvoiceStatus] = useState<'DRAFT' | 'VERIFIED'>('DRAFT');

  // e-Way Bill draft state
  const [ewbNo, setEwbNo] = useState('');
  const [ewbDate, setEwbDate] = useState('');
  const [supplyType, setSupplyType] = useState<'Outward' | 'Inward'>('Outward');
  const [subType, setSubType] = useState('Supply');
  const [transportMode, setTransportMode] = useState<'Road' | 'Rail' | 'Air' | 'Ship'>('Road');
  const [transporterName, setTransporterName] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [vehicleType, setVehicleType] = useState<'Regular' | 'ODC'>('Regular');
  const [distanceKm, setDistanceKm] = useState<number>(100);
  const [transDocNo, setTransDocNo] = useState('');
  const [transDocDate, setTransDocDate] = useState('');
  const [ewbStatus, setEwbStatus] = useState<'DRAFT' | 'VERIFIED'>('DRAFT');

  const party = useMemo(
    () => (voucher ? ledgers.find((l) => l.id === voucher.ledgerId) : undefined),
    [voucher, ledgers]
  );

  useEffect(() => {
    if (!isOpen || !voucher) return;
    setTab(initialTab);
    const ei = voucher.eInvoice;
    setIrn(ei?.irn || '');
    setAckNo(ei?.ackNo || '');
    setAckDate(ei?.ackDate || `${voucher.date || new Date().toISOString().split('T')[0]} 10:00:00`);
    setQrCodeDataUrl(ei?.qrCodeDataUrl || '');
    setQrPayload(ei?.qrPayload || '');
    setEinvoiceStatus(ei?.status === 'VERIFIED' ? 'VERIFIED' : 'DRAFT');

    const ewb = voucher.eWayBill;
    setEwbNo(ewb?.ewbNo || '');
    setEwbDate(ewb?.ewbDate || voucher.date || new Date().toISOString().split('T')[0]);
    setSupplyType(
      ewb?.supplyType || (voucher.type === 'Purchase' || voucher.type === 'Receipt Note' ? 'Inward' : 'Outward')
    );
    setSubType(ewb?.subType || 'Supply');
    setTransportMode(ewb?.transportMode || 'Road');
    setTransporterName(ewb?.transporterName || '');
    setTransporterId(ewb?.transporterId || '');
    setVehicleNo(ewb?.vehicleNo || '');
    setVehicleType(ewb?.vehicleType || 'Regular');
    setDistanceKm(ewb?.distanceKm ?? 100);
    setTransDocNo(ewb?.transDocNo || '');
    setTransDocDate(ewb?.transDocDate || voucher.date || '');
    setEwbStatus(ewb?.status === 'VERIFIED' ? 'VERIFIED' : 'DRAFT');
  }, [isOpen, voucher, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose]);

  if (!isOpen || !voucher) return null;

  const validUntilPreview = computeEwbValidUntil(ewbDate || voucher.date, distanceKm, vehicleType);
  const needsEwayAlert = (voucher.totalAmount || 0) >= 50000;

  const handleGenerateIrn = async () => {
    setBusy(true);
    try {
      const sellerGstin = company?.gstNumber || '';
      const buyerGstin = party?.gstNumber || '';
      const fy = deriveFyFromDate(voucher.date);
      const docType = getNicDocType(voucher.type);
      const newIrn = await generateIrnHash(sellerGstin, fy, docType, voucher.voucherNumber);
      const newAckNo = generateAckNo();
      const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const { qrPayload: payload, qrCodeDataUrl: dataUrl } = await buildEInvoiceQr({
        supplierGstin: sellerGstin,
        buyerGstin,
        voucher,
        products,
        irn: newIrn,
        ackDate: nowStr
      });
      setIrn(newIrn);
      setAckNo(newAckNo);
      setAckDate(nowStr);
      setQrPayload(payload);
      setQrCodeDataUrl(dataUrl);
      setEinvoiceStatus('DRAFT');
      toast.success('IRP-Ready IRN & QR Code generated! Click "Save to Invoice" to keep it.');
    } catch (err: any) {
      toast.error('Could not generate QR/IRN: ' + (err?.message || 'Error'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEInvoice = async () => {
    if (!voucher.id) {
      toast.error('Please save the voucher first before attaching e-Invoice.');
      return;
    }
    if (!irn.trim()) {
      toast.error('Generate or enter an IRN first.');
      return;
    }
    setBusy(true);
    try {
      let finalQr = qrCodeDataUrl;
      let finalPayload = qrPayload;
      if (!finalQr) {
        const built = await buildEInvoiceQr({
          supplierGstin: company?.gstNumber || '',
          buyerGstin: party?.gstNumber || '',
          voucher,
          products,
          irn: irn.trim(),
          ackDate: ackDate || new Date().toISOString().slice(0, 19).replace('T', ' ')
        });
        finalQr = built.qrCodeDataUrl;
        finalPayload = built.qrPayload;
        setQrCodeDataUrl(finalQr);
        setQrPayload(finalPayload);
      }

      const payload: EInvoiceDetails = {
        irn: irn.trim(),
        ackNo: ackNo.trim() || generateAckNo(),
        ackDate: ackDate.trim() || new Date().toISOString().slice(0, 19).replace('T', ' '),
        qrCodeDataUrl: finalQr,
        qrPayload: finalPayload,
        status: einvoiceStatus,
        generatedAt: new Date().toISOString()
      };
      await dataService.updateDocument('vouchers', voucher.id, {
        eInvoice: payload,
        updatedAt: new Date().toISOString()
      });
      const updatedVoucher: Voucher = { ...voucher, eInvoice: payload };
      onSaved?.(updatedVoucher);
      toast.success('e-Invoice IRN & QR Code saved to invoice!');
    } catch (err: any) {
      toast.error('Failed to save e-Invoice: ' + (err?.message || 'Error'));
    } finally {
      setBusy(false);
    }
  };

  const handleClearEInvoice = async () => {
    if (!voucher.id) return;
    setBusy(true);
    try {
      await dataService.updateDocument('vouchers', voucher.id, {
        eInvoice: null,
        updatedAt: new Date().toISOString()
      });
      setIrn('');
      setAckNo('');
      setQrCodeDataUrl('');
      setQrPayload('');
      onSaved?.({ ...voucher, eInvoice: undefined });
      toast.success('e-Invoice removed from voucher.');
    } catch (err: any) {
      toast.error('Failed to clear e-Invoice: ' + (err?.message || 'Error'));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateEwb = () => {
    if (!ewbNo.trim()) {
      setEwbNo(generateEwbNo());
    }
    if (!ewbDate) {
      setEwbDate(voucher.date || new Date().toISOString().split('T')[0]);
    }
    setEwbStatus('DRAFT');
    toast.success('Draft e-Way Bill number generated. Click "Save e-Way Bill" to attach.');
  };

  const handleSaveEwb = async () => {
    if (!voucher.id) {
      toast.error('Please save the voucher first before attaching e-Way Bill.');
      return;
    }
    const finalNo = ewbNo.trim() || generateEwbNo();
    const finalDate = ewbDate || voucher.date || new Date().toISOString().split('T')[0];
    const details: EWayBillDetails = {
      ewbNo: finalNo,
      ewbDate: finalDate,
      validUntil: computeEwbValidUntil(finalDate, distanceKm, vehicleType),
      supplyType,
      subType,
      transportMode,
      transporterName: transporterName.trim(),
      transporterId: transporterId.trim().toUpperCase(),
      vehicleNo: vehicleNo.trim().toUpperCase(),
      vehicleType,
      distanceKm: Math.max(1, Number(distanceKm) || 1),
      transDocNo: transDocNo.trim(),
      transDocDate: transDocDate || finalDate,
      status: ewbStatus,
      generatedAt: new Date().toISOString()
    };
    setBusy(true);
    try {
      await dataService.updateDocument('vouchers', voucher.id, {
        eWayBill: details,
        updatedAt: new Date().toISOString()
      });
      setEwbNo(finalNo);
      onSaved?.({ ...voucher, eWayBill: details });
      toast.success(`e-Way Bill #${finalNo} saved to invoice!`);
    } catch (err: any) {
      toast.error('Failed to save e-Way Bill: ' + (err?.message || 'Error'));
    } finally {
      setBusy(false);
    }
  };

  const handleClearEwb = async () => {
    if (!voucher.id) return;
    setBusy(true);
    try {
      await dataService.updateDocument('vouchers', voucher.id, {
        eWayBill: null,
        updatedAt: new Date().toISOString()
      });
      setEwbNo('');
      onSaved?.({ ...voucher, eWayBill: undefined });
      toast.success('e-Way Bill removed from voucher.');
    } catch (err: any) {
      toast.error('Failed to remove e-Way Bill: ' + (err?.message || 'Error'));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadEInvoiceJson = () => {
    const json = buildNicEInvoiceJson(voucher, company, party, products);
    downloadJsonFile(`eInvoice_${voucher.voucherNumber.replace(/[^\w-]/g, '_')}.json`, json);
    toast.success('NIC e-Invoice JSON downloaded (ready for IRP portal upload).');
  };

  const handleDownloadEwbJson = () => {
    const ewb: EWayBillDetails = {
      ewbNo: ewbNo.trim() || 'DRAFT',
      ewbDate: ewbDate || voucher.date,
      validUntil: validUntilPreview,
      supplyType,
      subType,
      transportMode,
      transporterName,
      transporterId,
      vehicleNo,
      vehicleType,
      distanceKm,
      transDocNo,
      transDocDate,
      status: ewbStatus,
      generatedAt: new Date().toISOString()
    };
    const json = buildNicEWayBillJson(voucher, company, party, products, ewb);
    downloadJsonFile(`eWayBill_${voucher.voucherNumber.replace(/[^\w-]/g, '_')}.json`, json);
    toast.success('NIC e-Way Bill JSON downloaded (ready for EWB portal upload).');
  };

  const copyText = (value: string, label: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value);
    toast.success(`${label} copied`);
  };

  const handlePrintEwbSlip = () => {
    const slipHtml = `
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>e-Way Bill - ${voucher.voucherNumber}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #0f2942; }
            .box { border: 2px solid #0f2942; padding: 16px; border-radius: 8px; }
            h2 { margin: 0 0 8px 0; font-size: 18px; }
            table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
            th { background: #f1f5f9; }
          </style>
        </head>
        <body>
          <div class="box">
            <h2>e-Way Bill Slip (${ewbStatus === 'VERIFIED' ? 'VERIFIED' : 'IRP-READY DRAFT'})</h2>
            <table>
              <tr><th>e-Way Bill No.</th><td>${ewbNo || 'DRAFT'}</td><th>Date</th><td>${ewbDate || voucher.date}</td></tr>
              <tr><th>Valid Until</th><td>${validUntilPreview}</td><th>Distance</th><td>${distanceKm} KM (${vehicleType})</td></tr>
              <tr><th>From (Supplier)</th><td>${company?.name || ''}<br/>GSTIN: ${company?.gstNumber || 'URP'}</td><th>To (Buyer)</th><td>${party?.name || voucher.ledgerName || ''}<br/>GSTIN: ${party?.gstNumber || 'URP'}</td></tr>
              <tr><th>Doc No. / Date</th><td>${voucher.voucherNumber} (${voucher.date})</td><th>Invoice Value</th><td>₹${(voucher.totalAmount || 0).toFixed(2)}</td></tr>
              <tr><th>Transport Mode</th><td>${transportMode}</td><th>Vehicle No.</th><td>${vehicleNo || '-'}</td></tr>
              <tr><th>Transporter</th><td>${transporterName || '-'} (${transporterId || '-'})</td><th>LR / Doc No.</th><td>${transDocNo || '-'}</td></tr>
            </table>
          </div>
          <script>window.onload = function(){ window.print(); };</script>
        </body>
      </html>
    `;
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.appendChild(frame);
    frame.contentDocument?.open();
    frame.contentDocument?.write(slipHtml);
    frame.contentDocument?.close();
    setTimeout(() => frame.remove(), 2500);
  };

  return (
    <div
      className="fixed inset-0 z-[125] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="e-Invoice and e-Way Bill"
      data-global-modal="true"
    >
      <div className="w-full max-w-3xl bg-white text-slate-900 rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-[#0b1f35] via-[#0f2942] to-[#163d66] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider flex items-center gap-2">
              <QrCode size={16} />
              <span>e-Invoice (IRN / QR) &amp; e-Way Bill</span>
            </h2>
            <div className="text-[11px] text-sky-200 font-mono mt-0.5 truncate">
              {voucher.type} #{voucher.voucherNumber} · {voucher.date} · ₹{(voucher.totalAmount || 0).toLocaleString('en-IN')}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
            aria-label="Close e-Invoice modal"
          >
            <X size={16} />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('einvoice')}
              className={`px-3.5 py-2 rounded-t-lg text-xs font-extrabold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'einvoice'
                  ? 'bg-white border-[#0f2942] text-[#0f2942]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <QrCode size={14} />
              <span>e-Invoice (IRN &amp; QR)</span>
              {voucher.eInvoice?.irn && <CheckCircle2 size={12} className="text-emerald-600" />}
            </button>
            <button
              type="button"
              onClick={() => setTab('eway')}
              className={`px-3.5 py-2 rounded-t-lg text-xs font-extrabold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'eway'
                  ? 'bg-white border-[#0f2942] text-[#0f2942]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Truck size={14} />
              <span>e-Way Bill (Part A &amp; B)</span>
              {voucher.eWayBill?.ewbNo && <CheckCircle2 size={12} className="text-emerald-600" />}
            </button>
          </div>
          {needsEwayAlert && tab === 'eway' && !ewbNo && (
            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded mb-1 flex items-center gap-1">
              <AlertCircle size={11} /> Value ≥ ₹50,000
            </span>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Disclaimer */}
          <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-[11px] text-blue-900">
            <strong>Portal-Ready Mode:</strong> Generates authentic NIC v1.1 JSON, SHA-256 IRN, QR Code, and e-Way Bill validity locally. Download JSON to upload on the GST IRP/EWB portal, then paste your official Ack/EWB No. and mark as <strong>Verified</strong>.
          </div>

          {tab === 'einvoice' ? (
            <div className="space-y-4">
              {/* Party & Invoice Snapshot */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-0.5">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Supplier (Seller)</div>
                  <div className="font-bold text-[#0f2942]">{company?.name || 'Company'}</div>
                  <div className="font-mono text-[11px] text-slate-600">GSTIN: {company?.gstNumber || 'Not Set (URP)'}</div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-0.5">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Buyer (Recipient)</div>
                  <div className="font-bold text-[#0f2942]">{party?.name || voucher.ledgerName || 'Party'}</div>
                  <div className="font-mono text-[11px] text-slate-600">GSTIN: {party?.gstNumber || 'Not Set (B2C)'}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                <div className="md:col-span-8 space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold uppercase text-slate-700">IRN (64-char SHA-256 Hash)</label>
                      {irn && (
                        <button
                          type="button"
                          onClick={() => copyText(irn, 'IRN')}
                          className="text-[10px] font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <Copy size={11} /> Copy
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={irn}
                      onChange={(e) => setIrn(e.target.value)}
                      placeholder="Click 'Generate IRN & QR' or paste official IRN"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-[11px] outline-none focus:border-[#0f2942]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Ack No.</label>
                      <input
                        type="text"
                        value={ackNo}
                        onChange={(e) => setAckNo(e.target.value)}
                        placeholder="15-digit Ack No."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-[11px] outline-none focus:border-[#0f2942]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Ack Date &amp; Time</label>
                      <input
                        type="text"
                        value={ackDate}
                        onChange={(e) => setAckDate(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-[11px] outline-none focus:border-[#0f2942]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Status</label>
                    <select
                      value={einvoiceStatus}
                      onChange={(e) => setEinvoiceStatus(e.target.value as 'DRAFT' | 'VERIFIED')}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white"
                    >
                      <option value="DRAFT">Draft (IRP-Ready)</option>
                      <option value="VERIFIED">Verified (From GST Portal)</option>
                    </select>
                  </div>
                </div>

                {/* Live QR Preview */}
                <div className="md:col-span-4 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                  {qrCodeDataUrl ? (
                    <>
                      <img src={qrCodeDataUrl} alt="e-Invoice QR Code" className="w-32 h-32 rounded border border-slate-200 bg-white" />
                      <span className="text-[10px] font-bold text-emerald-700 mt-1.5 flex items-center gap-1">
                        <CheckCircle2 size={11} /> Scannable Signed QR
                      </span>
                    </>
                  ) : (
                    <div className="py-6 text-slate-400 flex flex-col items-center gap-1.5">
                      <QrCode size={42} className="opacity-30" />
                      <span className="text-[10px] font-semibold">QR appears after generate</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGenerateIrn}
                    className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw size={13} /> Generate IRN &amp; QR
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadEInvoiceJson}
                    className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download size={13} /> NIC JSON
                  </button>
                  {voucher.eInvoice?.irn && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleClearEInvoice}
                      className="px-3 py-2 rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 size={13} /> Clear
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveEInvoice}
                  className="px-4 py-2 rounded-lg bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 size={14} /> Save to Invoice
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">e-Way Bill No.</label>
                  <input
                    type="text"
                    value={ewbNo}
                    onChange={(e) => setEwbNo(e.target.value)}
                    placeholder="12-digit EWB No."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-xs font-bold outline-none focus:border-[#0f2942]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">EWB Date</label>
                  <input
                    type="date"
                    value={ewbDate}
                    onChange={(e) => setEwbDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none focus:border-[#0f2942]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Valid Until (Auto)</label>
                  <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-bold">
                    {validUntilPreview}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Supply Type</label>
                  <select
                    value={supplyType}
                    onChange={(e) => setSupplyType(e.target.value as 'Outward' | 'Inward')}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-xs font-semibold"
                  >
                    <option value="Outward">Outward</option>
                    <option value="Inward">Inward</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Sub-Type</label>
                  <select
                    value={subType}
                    onChange={(e) => setSubType(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-xs font-semibold"
                  >
                    <option value="Supply">Supply</option>
                    <option value="Export">Export</option>
                    <option value="Job Work">Job Work</option>
                    <option value="Sales Return">Sales Return</option>
                    <option value="Others">Others</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Mode</label>
                  <select
                    value={transportMode}
                    onChange={(e) => setTransportMode(e.target.value as 'Road' | 'Rail' | 'Air' | 'Ship')}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-xs font-semibold"
                  >
                    <option value="Road">Road</option>
                    <option value="Rail">Rail</option>
                    <option value="Air">Air</option>
                    <option value="Ship">Ship</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Distance (KM)</label>
                  <input
                    type="number"
                    min={1}
                    value={distanceKm}
                    onChange={(e) => setDistanceKm(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono text-xs font-bold outline-none focus:border-[#0f2942]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Transporter Name</label>
                  <input
                    type="text"
                    value={transporterName}
                    onChange={(e) => setTransporterName(e.target.value)}
                    placeholder="e.g. VRL Logistics"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs outline-none focus:border-[#0f2942]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Transporter ID / GSTIN</label>
                  <input
                    type="text"
                    value={transporterId}
                    onChange={(e) => setTransporterId(e.target.value.toUpperCase())}
                    placeholder="15-digit Transporter GSTIN"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-xs uppercase outline-none focus:border-[#0f2942]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Vehicle No.</label>
                  <input
                    type="text"
                    value={vehicleNo}
                    onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                    placeholder="e.g. GJ05AB1234"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-xs uppercase outline-none focus:border-[#0f2942]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">Vehicle Type</label>
                    <select
                      value={vehicleType}
                      onChange={(e) => setVehicleType(e.target.value as 'Regular' | 'ODC')}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-xs font-semibold"
                    >
                      <option value="Regular">Regular (200km/d)</option>
                      <option value="ODC">ODC (20km/d)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">LR / Doc No.</label>
                    <input
                      type="text"
                      value={transDocNo}
                      onChange={(e) => setTransDocNo(e.target.value)}
                      placeholder="LR-102"
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono text-xs outline-none focus:border-[#0f2942]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleGenerateEwb}
                    className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw size={13} /> Generate EWB Draft
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadEwbJson}
                    className="px-3 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download size={13} /> EWB JSON
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintEwbSlip}
                    className="px-3 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer size={13} /> Print Slip
                  </button>
                  {voucher.eWayBill?.ewbNo && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleClearEwb}
                      className="px-3 py-2 rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 size={13} /> Clear
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveEwb}
                  className="px-4 py-2 rounded-lg bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 size={14} /> Save e-Way Bill
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
