import React, { useState, useEffect } from 'react';
import { Ledger, Voucher, Company } from '../types';
import { MessageCircle, Download, Copy, Check, X, FileText, ExternalLink, Phone, Globe } from 'lucide-react';
import { toast } from 'sonner';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency as formatCurrencyUtil, formatBalance as formatBalanceUtil } from '../lib/utils';
import { getGroupCategory } from '../constants';
import { drawPdfLetterhead, applyPdfPageFooters, formatPdfCurrency, formatPdfBalance, getCompanySafeCurrencySymbol } from '../lib/printUtils';

interface WhatsAppStatementModalProps {
  isOpen: boolean;
  onClose: () => void;
  ledger: Ledger | null;
  vouchers: Voucher[];
  ledgers: Ledger[];
  company: Company | null;
  dateRange: { from: string; to: string };
}

export default function WhatsAppStatementModal({
  isOpen,
  onClose,
  ledger,
  vouchers,
  company,
  dateRange,
}: WhatsAppStatementModalProps) {
  const [copied, setCopied] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [message, setMessage] = useState('');
  const [phoneInput, setPhoneInput] = useState('');

  const currencySymbol = getCompanySafeCurrencySymbol(company);
  const formatCurrency = (amt: number) => formatCurrencyUtil(amt, currencySymbol);
  const formatBalance = (amt: number) => formatBalanceUtil(amt, currencySymbol);

  // Compute balance and transactions for this ledger
  const getVoucherLedgerChange = (v: Voucher, ledgerId: string) => {
    let ledgerChange = 0;
    if (v.type === 'Sales Order' || v.type === 'Purchase Order') return 0;
    if (v.mode === 'Double Entry') {
      v.items?.forEach(item => {
        if (item.ledgerId === ledgerId) {
          ledgerChange += (item.type === 'Dr' ? item.amount : -item.amount);
        }
      });
    } else if (v.mode === 'Normal') {
      if (v.ledgerId === ledgerId) {
        if (v.type === 'Payment') ledgerChange -= v.totalAmount;
        else if (v.type === 'Receipt' || v.type === 'Contra') ledgerChange += v.totalAmount;
        else if (v.type === 'Journal') ledgerChange -= v.totalAmount;
      }
      v.items?.forEach(item => {
        if (item.ledgerId === ledgerId) {
          if (v.type === 'Payment') ledgerChange += item.amount;
          else if (v.type === 'Receipt' || v.type === 'Contra') ledgerChange -= item.amount;
          else if (v.type === 'Journal') ledgerChange += item.amount;
        }
      });
    } else if (v.mode === 'Invoice') {
      if (v.ledgerId === ledgerId) {
        if (['Sales', 'Debit Note'].includes(v.type)) ledgerChange += v.totalAmount;
        else if (['Purchase', 'Credit Note'].includes(v.type)) ledgerChange -= v.totalAmount;
        else if (v.type === 'Payment') ledgerChange -= v.totalAmount;
        else if (v.type === 'Receipt') ledgerChange += v.totalAmount;
      }
      const isMatched = v.salesPurchaseLedgerId === ledgerId ||
        (['Sales', 'Debit Note'].includes(v.type) && ledger?.group === 'Sales Accounts') ||
        (['Purchase', 'Credit Note'].includes(v.type) && ledger?.group === 'Purchase Accounts');
      if (isMatched) {
        const amt = v.amount ?? v.totalAmount;
        if (['Sales', 'Debit Note'].includes(v.type)) ledgerChange -= amt;
        else if (['Purchase', 'Credit Note'].includes(v.type)) ledgerChange += amt;
      }
    }
    return ledgerChange;
  };

  const priorVouchers = ledger ? vouchers.filter(v =>
    (v.ledgerId === ledger.id || v.salesPurchaseLedgerId === ledger.id || v.items?.some(i => i.ledgerId === ledger.id)) &&
    v.date < dateRange.from
  ) : [];

  let openingBal = ledger?.openingBalance || 0;
  const cat = ledger ? getGroupCategory(ledger.group) : 'Assets';
  if (cat === 'Liabilities' || cat === 'Income') openingBal = -openingBal;
  if (ledger?.id) {
    priorVouchers.forEach(v => {
      openingBal += getVoucherLedgerChange(v, ledger.id!);
    });
  }

  const periodVouchers = ledger ? vouchers
    .filter(v => (v.ledgerId === ledger.id || v.salesPurchaseLedgerId === ledger.id || v.items?.some(i => i.ledgerId === ledger.id)) && v.date >= dateRange.from && v.date <= dateRange.to)
    .sort((a, b) => a.date.localeCompare(b.date)) : [];

  let closingBal = openingBal;
  let periodDebit = 0;
  let periodCredit = 0;
  if (ledger?.id) {
    periodVouchers.forEach(v => {
      const chg = getVoucherLedgerChange(v, ledger.id!);
      if (chg > 0) periodDebit += chg;
      else if (chg < 0) periodCredit += -chg;
      closingBal += chg;
    });
  }

  const absClosing = Math.abs(closingBal);
  const drCrStr = closingBal > 0 ? 'Dr' : closingBal < 0 ? 'Cr' : '';

  useEffect(() => {
    setPhoneInput(ledger?.phone || '');
  }, [ledger?.id, ledger?.phone, isOpen]);

  useEffect(() => {
    if (!ledger) return;
    const defaultMsg = `*STATEMENT OF ACCOUNTS REMINDER*
Company: *${company?.name || 'Smart Accounting'}*
To: *${ledger.name}*
Period: ${dateRange.from} to ${dateRange.to}

---------------------------------
Opening Balance: ${formatBalance(openingBal)}
Total Debits: ${formatCurrency(periodDebit)}
Total Credits: ${formatCurrency(periodCredit)}
*Net Outstanding Balance: ${formatCurrency(absClosing)} (${drCrStr})*
---------------------------------

Dear ${ledger.name}, your account statement shows an outstanding balance of *${formatCurrency(absClosing)} (${drCrStr})*. Please find the PDF statement attached and arrange payment at your earliest convenience. Please ignore if already paid.

Thank you!
*${company?.name || ''}*`;
    setMessage(defaultMsg);
  }, [ledger?.id, dateRange.from, dateRange.to, closingBal]);

  if (!isOpen || !ledger) return null;

  const rawDigits = phoneInput.replace(/\D/g, '');
  const formattedPhone = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
  const encodedText = encodeURIComponent(message);

  // Works both with a phone number AND without a phone number (opens Windows WhatsApp contact picker)
  const windowsWhatsAppUrl = formattedPhone
    ? `whatsapp://send?phone=${formattedPhone}&text=${encodedText}`
    : `whatsapp://send?text=${encodedText}`;

  const webWhatsAppUrl = formattedPhone
    ? `https://api.whatsapp.com/send?phone=${formattedPhone}&text=${encodedText}`
    : `https://api.whatsapp.com/send?text=${encodedText}`;

  const generateStatementPDF = () => {
    setGeneratingPdf(true);
    try {
      const doc = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4',
      });

      const startY = drawPdfLetterhead(doc, {
        company,
        reportTitle: 'Statement of Accounts',
        subtitle: `Ledger: ${ledger.name} (${ledger.group})`,
        periodText: `Period: ${dateRange.from} to ${dateRange.to}`,
        orientation: 'p',
      });

      const head = [['Date', 'Particulars / Voucher', 'Debit', 'Credit', 'Balance']];
      let runBal = openingBal;
      const body: any[][] = [
        [
          dateRange.from,
          { content: 'Opening Balance', styles: { fontStyle: 'bold', textColor: [15, 41, 66] } },
          openingBal > 0 ? formatPdfCurrency(openingBal, currencySymbol) : '-',
          openingBal < 0 ? formatPdfCurrency(Math.abs(openingBal), currencySymbol) : '-',
          { content: formatPdfBalance(openingBal, currencySymbol), styles: { fontStyle: 'bold' } }
        ]
      ];

      periodVouchers.forEach(v => {
        const chg = getVoucherLedgerChange(v, ledger.id!);
        if (Math.abs(chg) < 0.001) return;
        const dr = chg > 0 ? chg : 0;
        const cr = chg < 0 ? -chg : 0;
        runBal += (dr - cr);
        body.push([
          v.date,
          `${v.type} #${v.voucherNumber}${v.narration ? ` - ${v.narration}` : ''}`,
          dr > 0 ? formatPdfCurrency(dr, currencySymbol) : '-',
          cr > 0 ? formatPdfCurrency(cr, currencySymbol) : '-',
          formatPdfBalance(runBal, currencySymbol)
        ]);
      });

      body.push([
        { content: 'Closing Balance (Net Outstanding)', colSpan: 2, styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66] } },
        { content: formatPdfCurrency(periodDebit, currencySymbol), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        { content: formatPdfCurrency(periodCredit, currencySymbol), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], halign: 'right' } },
        { content: formatPdfBalance(closingBal, currencySymbol), styles: { fontStyle: 'bold', fillColor: [238, 243, 248], textColor: [15, 41, 66], halign: 'right' } }
      ]);

      autoTable(doc, {
        head,
        body,
        startY,
        margin: { left: 12, right: 12, bottom: 18 },
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.2 },
        headStyles: { fillColor: [15, 41, 66], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { cellWidth: 22 },
          1: { cellWidth: 72 },
          2: { halign: 'right', cellWidth: 28 },
          3: { halign: 'right', cellWidth: 28 },
          4: { halign: 'right', cellWidth: 36, fontStyle: 'bold' },
        },
      });

      applyPdfPageFooters(doc, company?.name);
      doc.save(`Statement_${ledger.name.replace(/[^a-zA-Z0-9]/g, '_')}_${dateRange.from}_to_${dateRange.to}.pdf`);
      toast.success('Ledger Statement PDF downloaded successfully! You can now attach it to WhatsApp.');
    } catch (err: any) {
      console.error('Error generating PDF:', err);
      toast.error('Failed to generate statement PDF.');
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleCopyMessage = () => {
    navigator.clipboard.writeText(message);
    setCopied(true);
    toast.success('WhatsApp message copied to clipboard!');
    setTimeout(() => setCopied(false), 3000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-fadeIn">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-[#0f2942] px-6 py-4 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-sm">
              <MessageCircle size={22} />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-amber-300">WhatsApp Statement Reminder</h3>
              <p className="text-xs text-sky-200">Send complete ledger statement & PDF to <span className="font-bold text-white">{ledger.name}</span></p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/25 flex items-center justify-center text-white transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
          {/* Summary Box */}
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <p className="text-[10px] uppercase font-bold text-slate-400">Ledger Group</p>
              <p className="text-xs font-bold text-slate-800 mt-0.5 truncate">{ledger.group}</p>
            </div>
            <div className="md:col-span-1">
              <label className="text-[10px] uppercase font-bold text-slate-400 flex items-center gap-1">
                <Phone size={10} /> WhatsApp Number
              </label>
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Optional (pick in app)"
                className="mt-0.5 w-full px-2 py-1 text-xs font-bold font-mono text-emerald-800 bg-white border border-slate-300 rounded-lg outline-none focus:border-[#0f2942]"
              />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-slate-400">Period Total</p>
              <p className="text-xs font-bold font-mono text-slate-800 mt-1">{periodVouchers.length} Vouchers</p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-slate-400">Net Outstanding</p>
              <p className={`text-xs font-extrabold font-mono mt-1 ${closingBal > 0 ? 'text-blue-800' : closingBal < 0 ? 'text-emerald-700' : 'text-slate-600'}`}>
                {formatBalance(closingBal)}
              </p>
            </div>
          </div>

          {/* Step Instructions */}
          <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5 text-amber-900 text-[11px] leading-relaxed flex items-start gap-2.5">
            <FileText className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold mb-0.5">How to send PDF statement via Windows WhatsApp:</p>
              <ol className="list-decimal list-inside space-y-0.5 text-amber-800 font-medium">
                <li>Click <span className="font-bold">"Download Statement PDF"</span> below to save the A4 statement PDF.</li>
                <li>Click <span className="font-bold">"Open WhatsApp"</span> (works even without a saved phone number — just select the contact inside Windows WhatsApp).</li>
                <li>Attach the downloaded PDF file in that WhatsApp chat and send!</li>
              </ol>
            </div>
          </div>

          {/* Message Editor */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#0f2942] uppercase">Editable WhatsApp Message</label>
              <button
                type="button"
                onClick={handleCopyMessage}
                className="text-xs font-bold text-blue-700 hover:underline flex items-center gap-1 cursor-pointer"
              >
                {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                <span>{copied ? 'Copied!' : 'Copy Text'}</span>
              </button>
            </div>
            <textarea
              rows={8}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full p-3 font-mono text-xs bg-slate-50 border border-slate-300 rounded-xl text-slate-800 outline-none focus:border-[#0f2942] focus:bg-white transition-all leading-relaxed"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="bg-slate-100 px-6 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={generateStatementPDF}
            disabled={generatingPdf}
            className="px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-xl text-xs font-bold flex items-center gap-2 border border-[#0f2942] transition-all cursor-pointer disabled:opacity-50 shadow-sm"
          >
            {generatingPdf ? (
              <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-amber-300"></div>
            ) : (
              <Download size={14} />
            )}
            <span>Download Statement PDF</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-300 transition-all cursor-pointer"
            >
              Cancel
            </button>
            <a
              href={webWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => toast.info('Opening WhatsApp Web with statement text...')}
              className="px-3.5 py-2 bg-white hover:bg-emerald-50 text-emerald-700 rounded-xl text-xs font-bold border border-emerald-300 flex items-center gap-1.5 transition-all cursor-pointer"
              title="Open via WhatsApp Web in browser"
            >
              <Globe size={14} />
              <span>WhatsApp Web</span>
            </a>
            <a
              href={windowsWhatsAppUrl}
              onClick={() =>
                toast.success(
                  formattedPhone
                    ? 'Launching Windows WhatsApp for this number...'
                    : 'Launching Windows WhatsApp — select any contact inside the app!'
                )
              }
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 transition-all cursor-pointer shadow-sm"
              title={formattedPhone ? `Open Windows WhatsApp (${phoneInput})` : 'Open Windows WhatsApp (select contact inside app)'}
            >
              <MessageCircle size={15} />
              <span>{rawDigits ? `Open WhatsApp (${phoneInput})` : 'Open Windows WhatsApp'}</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
