import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Download,
  History,
  Landmark,
  Printer,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { useCompany } from '../contexts/CompanyContext';
import { dataService } from '../services/dataService';
import { Ledger, Voucher } from '../types';
import {
  BANK_CHEQUE_TEMPLATES,
  BANK_TEMPLATE_LIST,
  ChequeCalibration,
  ChequePrintData,
  ChequePrintLogEntry,
  FeedMode,
  SupportedBankId,
  computeChequeCoordinates,
  detectBankIdFromLedgerName,
  formatChequeAmountInWords,
  formatChequeFigures,
  generateChequePdf,
  getChequeCalibrationStorageKey,
  getChequeLogStorageKey,
  getDefaultCalibration,
  getPagePlacement,
} from '../lib/chequeTemplates';
import { formatCurrency as formatCurrencyUtil } from '../lib/utils';
import { triggerScopedPrint } from '../lib/printUtils';

function getTodayIso(): string {
  const tzoffset = new Date().getTimezoneOffset() * 60000;
  return new Date(Date.now() - tzoffset).toISOString().split('T')[0];
}

function suggestNextChequeNumber(logs: ChequePrintLogEntry[], bankId: SupportedBankId): string {
  const bankLogs = logs.filter((l) => l.bankId === bankId && /^\d+$/.test(l.chequeNumber.trim()));
  if (bankLogs.length === 0) return '';
  const latest = bankLogs[0].chequeNumber.trim();
  const next = String(Number(latest) + 1).padStart(latest.length, '0');
  return next;
}

export default function ChequePrinting() {
  const navigate = useNavigate();
  const location = useLocation();
  const { activeCompany } = useCompany();
  const currencySymbol =
    activeCompany?.currencySymbol ||
    (activeCompany?.country === 'India' ? '₹' : activeCompany?.country ? '' : '₹');
  const currencyCode = activeCompany?.currencyCode || 'INR';
  const formatCurrency = (n: number) => formatCurrencyUtil(n, currencySymbol);

  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);

  const [bankId, setBankId] = useState<SupportedBankId>('SBI');
  const [selectedVoucherId, setSelectedVoucherId] = useState<string>('');
  const [date, setDate] = useState<string>(getTodayIso());
  const [payeeName, setPayeeName] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [chequeNumber, setChequeNumber] = useState<string>('');
  const [customAmountWords, setCustomAmountWords] = useState<string>('');
  const [isAcPayee, setIsAcPayee] = useState<boolean>(true);
  const [strikeBearer, setStrikeBearer] = useState<boolean>(true);
  const [showNotOver, setShowNotOver] = useState<boolean>(false);
  const [showSignatory, setShowSignatory] = useState<boolean>(false);
  const [protectWords, setProtectWords] = useState<boolean>(true);
  const [printTestGuide, setPrintTestGuide] = useState<boolean>(false);
  const [printFullDesign, setPrintFullDesign] = useState<boolean>(true);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
  const [showCalibration, setShowCalibration] = useState<boolean>(false);
  const [showRegister, setShowRegister] = useState<boolean>(false);

  const [calibrations, setCalibrations] = useState<Record<string, ChequeCalibration>>({});
  const [logs, setLogs] = useState<ChequePrintLogEntry[]>([]);
  const prefilledVoucherRef = useRef<string | null>(null);
  const previewSheetRef = useRef<HTMLDivElement>(null);

  // Load saved calibrations & print log per company
  useEffect(() => {
    try {
      const rawCal = localStorage.getItem(getChequeCalibrationStorageKey(activeCompany?.id));
      if (rawCal) setCalibrations(JSON.parse(rawCal));
      else setCalibrations({});
    } catch {
      setCalibrations({});
    }
    try {
      const rawLog = localStorage.getItem(getChequeLogStorageKey(activeCompany?.id));
      if (rawLog) setLogs(JSON.parse(rawLog));
      else setLogs([]);
    } catch {
      setLogs([]);
    }
  }, [activeCompany?.id]);

  // Load vouchers & ledgers for quick-fill
  useEffect(() => {
    if (!activeCompany?.id) return;
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubV = dataService.onSnapshotCollection<Voucher>('vouchers', conditions, (v) => setVouchers(v || []), () => {});
    const unsubL = dataService.onSnapshotCollection<Ledger>('ledgers', conditions, (l) => setLedgers(l || []), () => {});
    return () => {
      unsubV();
      unsubL();
    };
  }, [activeCompany?.id]);

  const template = BANK_CHEQUE_TEMPLATES[bankId];
  const calibration: ChequeCalibration = useMemo(
    () => calibrations[bankId] || getDefaultCalibration(bankId),
    [calibrations, bankId]
  );

  const updateCalibration = (patch: Partial<ChequeCalibration>) => {
    setCalibrations((prev) => ({
      ...prev,
      [bankId]: {
        ...(prev[bankId] || getDefaultCalibration(bankId)),
        ...patch,
      },
    }));
  };

  const saveCalibration = () => {
    try {
      localStorage.setItem(getChequeCalibrationStorageKey(activeCompany?.id), JSON.stringify(calibrations));
      toast.success(`${template.shortName} cheque alignment saved`);
    } catch {
      toast.error('Failed to save alignment settings');
    }
  };

  const resetCalibration = () => {
    setCalibrations((prev) => {
      const next = { ...prev, [bankId]: getDefaultCalibration(bankId) };
      try {
        localStorage.setItem(getChequeCalibrationStorageKey(activeCompany?.id), JSON.stringify(next));
      } catch {
        // ignore storage error
      }
      return next;
    });
    toast.info(`Reset ${template.shortName} alignment to factory CTS-2010 defaults`);
  };

  // Bank/payment vouchers eligible for cheque printing
  const paymentVouchers = useMemo(() => {
    return vouchers
      .filter((v) => v.type === 'Payment' || v.type === 'Contra')
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [vouchers]);

  const applyVoucherToCheque = (v: Voucher) => {
    setSelectedVoucherId(v.id || '');
    const primaryLedger = ledgers.find((l) => l.id === v.ledgerId || l.id === v.creditLedgerId);
    const detectedBank = detectBankIdFromLedgerName(primaryLedger?.name || v.ledgerName || '');
    setBankId(detectedBank);

    // Find payee ledger name
    let resolvedPayee = '';
    if (v.mode === 'Double Entry' && v.items?.length) {
      const drItem = v.items.find((it) => it.type === 'Dr' && it.ledgerId);
      resolvedPayee = ledgers.find((l) => l.id === drItem?.ledgerId)?.name || '';
    } else if (v.items?.length && v.items[0]?.ledgerId) {
      resolvedPayee = ledgers.find((l) => l.id === v.items![0].ledgerId)?.name || '';
    } else if (v.debitLedgerId) {
      resolvedPayee = ledgers.find((l) => l.id === v.debitLedgerId)?.name || '';
    }
    setPayeeName(resolvedPayee || v.ledgerName || '');
    setDate(v.date || getTodayIso());
    setAmount(String(Number(v.totalAmount || v.amount || 0).toFixed(2)));
    setCustomAmountWords('');

    const suggested = suggestNextChequeNumber(logs, detectedBank);
    if (suggested) setChequeNumber(suggested);
  };

  // Handle pre-loaded voucher navigated from Vouchers page
  useEffect(() => {
    const state = location.state as { voucherId?: string; voucherData?: Voucher } | null;
    if (!state) return;
    const key = state.voucherId || state.voucherData?.id || '';
    if (!key || prefilledVoucherRef.current === key) return;

    const found = state.voucherData || vouchers.find((v) => v.id === state.voucherId);
    if (found && ledgers.length > 0) {
      prefilledVoucherRef.current = key;
      applyVoucherToCheque(found);
      toast.success(`Loaded ${found.type} #${found.voucherNumber} for cheque printing`);
    }
  }, [location.state, vouchers, ledgers]);

  const numericAmount = Math.max(0, Number(amount) || 0);
  const voucherObj = selectedVoucherId ? vouchers.find((v) => v.id === selectedVoucherId) : undefined;

  const chequeData: ChequePrintData = useMemo(
    () => ({
      bankId,
      date,
      payeeName,
      amount: numericAmount,
      chequeNumber,
      isAcPayee,
      strikeBearer,
      showNotOver,
      showSignatory,
      companyName: activeCompany?.name || '',
      signatoryLabel: 'Authorised Signatory',
      protectWords,
      currencySymbol,
      currencyCode,
      customAmountWords,
      voucherRef: voucherObj ? `${voucherObj.type} #${voucherObj.voucherNumber}` : undefined,
      showAlignmentGuide: printTestGuide,
    }),
    [
      bankId,
      date,
      payeeName,
      numericAmount,
      chequeNumber,
      isAcPayee,
      strikeBearer,
      showNotOver,
      showSignatory,
      activeCompany?.name,
      protectWords,
      currencySymbol,
      currencyCode,
      customAmountWords,
      voucherObj,
      printTestGuide,
    ]
  );

  const coords = useMemo(
    () => computeChequeCoordinates(template, calibration, chequeData),
    [template, calibration, chequeData]
  );

  const placement = useMemo(
    () => getPagePlacement(template, calibration.feedMode),
    [template, calibration.feedMode]
  );

  const autoWords = useMemo(
    () => formatChequeAmountInWords(numericAmount, currencySymbol, currencyCode, protectWords),
    [numericAmount, currencySymbol, currencyCode, protectWords]
  );

  // Inject dynamic @page rule matching exact feed mode (Cheque Leaf 202x92mm or A4 portrait)
  useEffect(() => {
    const styleId = 'dynamic-cheque-page-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    const isLeaf = calibration.feedMode === 'cheque-leaf';
    styleEl.textContent = isLeaf
      ? `@media print { @page { size: ${template.widthMm}mm ${template.heightMm}mm; margin: 0; } }`
      : `@media print { @page { size: A4 portrait; margin: 0; } }`;
    return () => {
      if (styleEl && styleEl.parentNode) {
        styleEl.parentNode.removeChild(styleEl);
      }
    };
  }, [calibration.feedMode, template.widthMm, template.heightMm]);

  const recordPrintLog = () => {
    const entry: ChequePrintLogEntry = {
      id: `${Date.now()}`,
      printedAt: new Date().toISOString(),
      bankId,
      bankName: template.name,
      chequeNumber: chequeNumber.trim() || '-',
      date,
      payeeName: payeeName.trim(),
      amount: numericAmount,
      isAcPayee,
      strikeBearer,
      voucherRef: chequeData.voucherRef,
    };
    const next = [entry, ...logs].slice(0, 100);
    setLogs(next);
    try {
      localStorage.setItem(getChequeLogStorageKey(activeCompany?.id), JSON.stringify(next));
    } catch {
      // ignore storage error
    }
  };

  const validateReady = (): boolean => {
    if (!payeeName.trim()) {
      toast.error('Please enter Payee Name first.');
      return false;
    }
    if (numericAmount <= 0) {
      toast.error('Please enter a valid Amount greater than 0.');
      return false;
    }
    return true;
  };

  const handleDirectPrint = (withGuide: boolean) => {
    if (!validateReady()) return;
    setPrintTestGuide(withGuide);
    if (!withGuide) {
      recordPrintLog();
    }
    window.setTimeout(() => {
      triggerScopedPrint('cheque');
      window.setTimeout(() => setPrintTestGuide(false), 1200);
    }, 60);
  };

  const handleDownloadPdf = async () => {
    if (!validateReady()) return;
    setDownloadingPdf(true);
    try {
      const safePayee = (payeeName || 'Cheque').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 24);
      const fileName = `${template.shortName}_Cheque_${chequeNumber || safePayee}_${date}.pdf`;

      if (printFullDesign && previewSheetRef.current) {
        const isChequeLeaf = calibration.feedMode === 'cheque-leaf';
        const dataUrl = await toPng(previewSheetRef.current, {
          pixelRatio: 3,
          cacheBust: true,
          skipFonts: true,
          backgroundColor: '#ffffff',
          width: previewSheetRef.current.offsetWidth,
          height: previewSheetRef.current.offsetHeight,
        });
        const pdf = new jsPDF({
          orientation: isChequeLeaf ? 'l' : 'p',
          unit: 'mm',
          format: [placement.pageWidth, placement.pageHeight],
        });
        pdf.addImage(
          dataUrl,
          'PNG',
          placement.originX,
          placement.originY,
          template.widthMm,
          template.heightMm,
          undefined,
          'FAST'
        );
        pdf.save(fileName);
        if (!printTestGuide) recordPrintLog();
        toast.success(`Exact preview PDF saved for ${template.shortName} cheque`);
      } else {
        const pdf = generateChequePdf(template, calibration, {
          ...chequeData,
          showAlignmentGuide: printTestGuide,
        });
        pdf.save(fileName);
        if (!printTestGuide) recordPrintLog();
        toast.success(`1:1 ink-only PDF saved for ${template.shortName} cheque`);
      }
    } catch (err: any) {
      console.error('Cheque PDF error:', err);
      toast.error('Failed to generate cheque PDF');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleReprint = (entry: ChequePrintLogEntry) => {
    setBankId(entry.bankId);
    setPayeeName(entry.payeeName);
    setAmount(String(entry.amount.toFixed(2)));
    setDate(entry.date);
    setChequeNumber(entry.chequeNumber === '-' ? '' : entry.chequeNumber);
    setIsAcPayee(entry.isAcPayee);
    setStrikeBearer(entry.strikeBearer);
    setCustomAmountWords('');
    toast.info(`Loaded cheque for ${entry.payeeName}`);
  };

  const handleDeleteLog = (id: string) => {
    const next = logs.filter((l) => l.id !== id);
    setLogs(next);
    try {
      localStorage.setItem(getChequeLogStorageKey(activeCompany?.id), JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const payeeLedgerSuggestions = useMemo(() => {
    return Array.from(new Set(ledgers.map((l) => l.name).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [ledgers]);

  const NudgeControl = ({
    label,
    value,
    onChange,
    step = 0.5,
  }: {
    label: string;
    value: number;
    onChange: (v: number) => void;
    step?: number;
  }) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px] font-bold text-slate-600 uppercase">
        <span>{label}</span>
        <span className="font-mono text-[#0f2942]">{value >= 0 ? `+${value}` : value} mm</span>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(Number((value - step).toFixed(2)))}
          className="px-2 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-xs font-bold cursor-pointer"
        >
          -
        </button>
        <input
          type="number"
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value) || 0)}
          className="w-full px-1.5 py-1 text-xs font-mono text-center bg-white border border-slate-300 rounded outline-none focus:border-blue-600"
        />
        <button
          type="button"
          onClick={() => onChange(Number((value + step).toFixed(2)))}
          className="px-2 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-xs font-bold cursor-pointer"
        >
          +
        </button>
      </div>
    </div>
  );

  // Reusable ink overlay rendered both inside the scaled screen preview AND at exact 1:1 mm for print
  const renderInkOverlay = (forPrint = false) => (
    <div
      style={{
        position: 'absolute',
        left: forPrint ? `${placement.originX}mm` : 0,
        top: forPrint ? `${placement.originY}mm` : 0,
        width: `${template.widthMm}mm`,
        height: `${template.heightMm}mm`,
        color: '#000000',
        fontFamily: 'Helvetica, Arial, sans-serif',
        pointerEvents: 'none',
        ...(forPrint && printTestGuide
          ? {
              border: '0.3mm dashed #64748b',
              boxSizing: 'border-box',
            }
          : {}),
      }}
    >
      {/* Faint alignment ticks for Test Print only */}
      {forPrint && printTestGuide && (
        <>
          {[20, 40, 60, 80, 100, 120, 140, 160, 180].map((mm) => (
            <div
              key={mm}
              style={{
                position: 'absolute',
                left: `${mm}mm`,
                top: 0,
                borderLeft: '0.2mm solid #94a3b8',
                height: '3.5mm',
                fontSize: '6pt',
                color: '#64748b',
                paddingLeft: '0.5mm',
              }}
            >
              {mm}
            </div>
          ))}
          <div
            style={{
              position: 'absolute',
              left: '4mm',
              bottom: '2.5mm',
              fontSize: '6.5pt',
              color: '#64748b',
            }}
          >
            {template.name} — 1:1 Alignment Guide ({template.widthMm} × {template.heightMm} mm)
          </div>
        </>
      )}

      {/* A/C Payee Only Crossing */}
      {isAcPayee && (
        <div
          style={{
            position: 'absolute',
            left: `${coords.acPayee.x - 1}mm`,
            top: `${coords.acPayee.y}mm`,
            width: `${coords.acPayee.width}mm`,
            transform: 'rotate(-26deg)',
            transformOrigin: 'left center',
            borderTop: '0.45mm solid #000',
            borderBottom: '0.45mm solid #000',
            padding: '0.8mm 0',
            textAlign: 'center',
            fontWeight: 800,
            fontSize: `${coords.acPayee.fontSize}pt`,
            letterSpacing: '0.3mm',
            lineHeight: 1,
          }}
        >
          A/C PAYEE ONLY
        </div>
      )}

      {/* Date digits (D D M M Y Y Y Y) */}
      {coords.dateDigits.map((d, idx) => (
        <span
          key={idx}
          style={{
            position: 'absolute',
            left: `${d.x}mm`,
            top: `${d.y - 3.3}mm`,
            fontFamily: '"Courier New", Courier, monospace',
            fontWeight: 800,
            fontSize: `${template.layout.date.fontSize}pt`,
            lineHeight: 1,
          }}
        >
          {d.char}
        </span>
      ))}

      {/* Payee Name */}
      <div
        style={{
          position: 'absolute',
          left: `${coords.payee.x}mm`,
          top: `${coords.payee.y - 3.5}mm`,
          width: `${coords.payee.maxWidth}mm`,
          fontWeight: 800,
          fontSize: `${coords.payee.fontSize}pt`,
          textTransform: 'uppercase',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          lineHeight: 1.1,
        }}
      >
        {payeeName.trim() || (forPrint ? '' : 'PAYEE NAME')}
      </div>

      {/* Strike "OR BEARER" */}
      {strikeBearer && (
        <div
          style={{
            position: 'absolute',
            left: `${coords.strikeBearer.x}mm`,
            top: `${coords.strikeBearer.y - 1.2}mm`,
            width: `${coords.strikeBearer.width}mm`,
            borderTop: '0.45mm solid #000',
            borderBottom: '0.45mm solid #000',
            height: '1.3mm',
          }}
        />
      )}

      {/* Amount in Words Line 1 */}
      <div
        style={{
          position: 'absolute',
          left: `${coords.words1.x}mm`,
          top: `${coords.words1.y - 3.2}mm`,
          width: `${coords.words1.maxWidth}mm`,
          fontWeight: 700,
          fontSize: `${coords.words1.fontSize}pt`,
          lineHeight: 1.15,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
        }}
      >
        {coords.words1.text}
      </div>

      {/* Amount in Words Line 2 */}
      {coords.words2.text && (
        <div
          style={{
            position: 'absolute',
            left: `${coords.words2.x}mm`,
            top: `${coords.words2.y - 3.2}mm`,
            width: `${coords.words2.maxWidth}mm`,
            fontWeight: 700,
            fontSize: `${coords.words2.fontSize}pt`,
            lineHeight: 1.15,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          {coords.words2.text}
        </div>
      )}

      {/* Amount in Figures */}
      <div
        style={{
          position: 'absolute',
          left: `${coords.figures.x}mm`,
          top: `${coords.figures.y - 3.8}mm`,
          width: `${coords.figures.maxWidth}mm`,
          fontFamily: '"Courier New", Courier, monospace',
          fontWeight: 800,
          fontSize: `${coords.figures.fontSize}pt`,
          whiteSpace: 'nowrap',
          lineHeight: 1,
        }}
      >
        {numericAmount > 0 ? coords.figures.text : forPrint ? '' : '** 0.00/-'}
      </div>

      {/* Optional NOT OVER line */}
      {showNotOver && numericAmount > 0 && (
        <div
          style={{
            position: 'absolute',
            left: `${coords.notOver.x}mm`,
            top: `${coords.notOver.y - 2.6}mm`,
            fontWeight: 800,
            fontSize: `${coords.notOver.fontSize}pt`,
            letterSpacing: '0.2mm',
          }}
        >
          {coords.notOver.text}
        </div>
      )}

      {/* Optional Company & Signatory */}
      {showSignatory && (
        <div
          style={{
            position: 'absolute',
            left: `${coords.signatory.x}mm`,
            top: `${coords.signatory.y - 2.8}mm`,
            width: `${coords.signatory.maxWidth}mm`,
            textAlign: 'center',
            fontSize: `${coords.signatory.fontSize}pt`,
          }}
        >
          <div style={{ fontWeight: 800, textTransform: 'uppercase' }}>
            For {activeCompany?.name || 'COMPANY'}
          </div>
          <div style={{ marginTop: '10.5mm', fontWeight: 600, fontSize: `${coords.signatory.fontSize - 0.5}pt` }}>
            Authorised Signatory
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="h-full flex flex-col bg-[#e8eef5] text-slate-800 font-sans overflow-hidden">
      {/* Top Executive Header */}
      <div className="cheque-screen-only bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white h-12 px-4 flex items-center justify-between shrink-0 shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="hover:bg-white/15 px-2.5 py-1.5 rounded-lg text-white text-xs flex items-center gap-1.5 border border-white/20 cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">Back</span>
          </button>
          <div className="flex items-center gap-2">
            <Landmark size={18} className="text-amber-300" />
            <div>
              <h1 className="text-sm font-bold tracking-wide text-amber-300 leading-tight">
                Cheque Printing (CTS-2010)
              </h1>
              <p className="text-[10px] text-sky-200 leading-tight hidden sm:block">
                Ready millimeter formats for SBI, HDFC, ICICI &amp; Axis Bank direct cheque print
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRegister((s) => !s)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              showRegister
                ? 'bg-amber-400 text-[#0f2942] border-amber-300'
                : 'bg-white/10 hover:bg-white/20 text-white border-white/20'
            }`}
          >
            <History size={13} />
            <span className="hidden md:inline">Register ({logs.length})</span>
          </button>
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => handleDownloadPdf()}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={13} />
            <span className="hidden sm:inline">{downloadingPdf ? 'Creating PDF...' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleDirectPrint(false)}
            className="bg-amber-400 hover:bg-amber-300 text-[#0f2942] px-3.5 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Printer size={13} />
            <span>Print Cheque</span>
          </button>
        </div>
      </div>

      {/* Bank Selector Strip */}
      <div className="cheque-screen-only bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto shrink-0">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 shrink-0 mr-1">
          Bank Format:
        </span>
        {BANK_TEMPLATE_LIST.map((tpl) => {
          const active = bankId === tpl.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                setBankId(tpl.id);
                const nextNo = suggestNextChequeNumber(logs, tpl.id);
                if (!chequeNumber && nextNo) setChequeNumber(nextNo);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-all whitespace-nowrap cursor-pointer ${
                active
                  ? 'text-white border-transparent shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100'
              }`}
              style={active ? { backgroundColor: tpl.accentColor } : undefined}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: active ? '#fde047' : tpl.accentColor }}
              />
              <span>{tpl.shortName}</span>
              {active && <Check size={12} />}
            </button>
          );
        })}
        <span className="ml-auto text-[10.5px] font-mono text-slate-500 hidden xl:inline shrink-0">
          {template.note}
        </span>
      </div>

      {/* Main Content */}
      <div className="cheque-screen-only flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 overflow-y-auto lg:overflow-hidden">
        {/* Left Form Column */}
        <aside className="w-full lg:w-[340px] shrink-0 bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3.5 overflow-y-auto">
          {/* Quick load from Payment/Contra voucher */}
          <div className="space-y-1">
            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
              Load from Payment / Contra Voucher
            </label>
            <select
              value={selectedVoucherId}
              onChange={(e) => {
                const v = paymentVouchers.find((pv) => pv.id === e.target.value);
                if (v) applyVoucherToCheque(v);
                else setSelectedVoucherId('');
              }}
              className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:bg-white"
            >
              <option value="">— Manual Cheque Entry —</option>
              {paymentVouchers.slice(0, 50).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.type} #{v.voucherNumber} · {v.date} · {formatCurrency(Number(v.totalAmount || v.amount || 0))}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
              Payee Name (PAY) *
            </label>
            <input
              type="text"
              list="cheque-payee-suggestions"
              value={payeeName}
              onChange={(e) => setPayeeName(e.target.value)}
              placeholder="e.g. Reliance Industries Ltd."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold uppercase outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
            />
            <datalist id="cheque-payee-suggestions">
              {payeeLedgerSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
                Cheque Date *
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold outline-none focus:border-blue-600"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
                Cheque No.
              </label>
              <input
                type="text"
                value={chequeNumber}
                onChange={(e) => setChequeNumber(e.target.value)}
                placeholder="e.g. 000124"
                maxLength={12}
                className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
              Amount ({currencySymbol}) *
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 25000.00"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono font-extrabold text-[#0f2942] outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
              Amount in Words (Auto / Editable)
            </label>
            <textarea
              rows={2}
              value={customAmountWords}
              onChange={(e) => setCustomAmountWords(e.target.value)}
              placeholder={autoWords}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-semibold outline-none focus:bg-white focus:border-blue-600"
            />
          </div>

          {/* Protection Options */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="text-[10.5px] font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-emerald-600" />
              Cheque Options &amp; Crossing
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-xs font-semibold text-slate-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={isAcPayee} onChange={(e) => setIsAcPayee(e.target.checked)} className="rounded text-blue-600" />
                <span>A/C PAYEE ONLY Crossing</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={strikeBearer} onChange={(e) => setStrikeBearer(e.target.checked)} className="rounded text-blue-600" />
                <span>Strike out &ldquo;OR BEARER&rdquo;</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={protectWords} onChange={(e) => setProtectWords(e.target.checked)} className="rounded text-blue-600" />
                <span>Add ** security stars in words</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={showNotOver} onChange={(e) => setShowNotOver(e.target.checked)} className="rounded text-blue-600" />
                <span>Print &ldquo;NOT OVER ₹...&rdquo; stamp</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={showSignatory} onChange={(e) => setShowSignatory(e.target.checked)} className="rounded text-blue-600" />
                <span>Print &ldquo;For Company / Signatory&rdquo;</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer pt-1.5 mt-1 border-t border-slate-200 text-[#0f2942]">
                <input type="checkbox" checked={printFullDesign} onChange={(e) => setPrintFullDesign(e.target.checked)} className="rounded text-emerald-600" />
                <span>Print &amp; PDF Full Cheque (Same as Preview)</span>
              </label>
            </div>
          </div>

          {/* Paper Feed Mode */}
          <div className="space-y-1">
            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
              Printer Paper Feed
            </label>
            <select
              value={calibration.feedMode}
              onChange={(e) => updateCalibration({ feedMode: e.target.value as FeedMode })}
              className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold outline-none focus:border-blue-600"
            >
              <option value="cheque-leaf">Direct Cheque Leaf (202 × 92 mm)</option>
              <option value="a4-top-center">A4 Paper — Top Center (Test / Manual Tray)</option>
              <option value="a4-top-left">A4 Paper — Top Left</option>
              <option value="a4-center">A4 Paper — Centered</option>
            </select>
          </div>

          <div className="pt-1 flex gap-2">
            <button
              type="button"
              onClick={() => handleDirectPrint(true)}
              className="flex-1 px-2.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 rounded-lg text-xs font-bold cursor-pointer"
              title="Print alignment guide on plain paper to verify against your real cheque leaf"
            >
              Test Alignment
            </button>
            <button
              type="button"
              onClick={() => setShowCalibration((s) => !s)}
              className={`flex-1 px-2.5 py-2 border rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                showCalibration
                  ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                  : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
              }`}
            >
              <Sliders size={13} />
              <span>Calibrate</span>
            </button>
          </div>
        </aside>

        {/* Right Live Preview & Calibration Area */}
        <main className="flex-1 min-w-0 flex flex-col gap-3 overflow-y-auto">
          {/* Live Cheque Preview Card */}
          <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <span>Live Preview — {template.name}</span>
                </h2>
                <p className="text-[11px] text-slate-500">
                  {printFullDesign ? (
                    <>
                      <strong>Exact Preview Mode:</strong> Both Print and PDF will output the exact <strong>full cheque</strong> ({template.widthMm} × {template.heightMm} mm) with the same design.
                    </>
                  ) : (
                    <>
                      <strong>Ink-Only Mode:</strong> Prints/exports only <strong>black ink text</strong> for real pre-printed bank cheques.
                    </>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex bg-slate-100 border border-slate-200 p-0.5 rounded-lg text-[10.5px] font-bold">
                  <button
                    type="button"
                    onClick={() => setPrintFullDesign(true)}
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      printFullDesign ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Same as Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintFullDesign(false)}
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      !printFullDesign ? 'bg-[#0f2942] text-amber-300' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Ink Only
                  </button>
                </div>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600">
                  X:{calibration.offsetX} Y:{calibration.offsetY}mm
                </span>
              </div>
            </div>

            {/* Scaled exact 202mm x 92mm visual sheet (shared identically with Print & PDF) */}
            <div className="w-full overflow-x-auto pb-2">
              <div
                ref={previewSheetRef}
                data-keep-light="true"
                className="relative mx-auto overflow-hidden select-none"
                style={{
                  width: `${template.widthMm}mm`,
                  height: `${template.heightMm}mm`,
                  minWidth: `${template.widthMm}mm`,
                  borderRadius: '1.5mm',
                  border: '0.3mm solid #cbd5e1',
                  boxShadow: '0 4px 12px rgba(15, 23, 42, 0.12)',
                  background: `linear-gradient(135deg, ${template.headerBg} 0%, #ffffff 55%, ${template.accentLight} 100%)`,
                  color: '#0f172a',
                  boxSizing: 'border-box',
                }}
              >
                {/* Bank Leaf Artwork */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 0,
                    height: '1.8mm',
                    backgroundColor: template.accentColor,
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: '42mm',
                    top: '4.5mm',
                    fontWeight: 800,
                    fontSize: '11pt',
                    letterSpacing: '0.4px',
                    opacity: 0.85,
                    color: template.accentColor,
                  }}
                >
                  {template.name.toUpperCase()}
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: '42mm',
                    top: '10.5mm',
                    fontSize: '5.5pt',
                    fontFamily: '"Courier New", Courier, monospace',
                    color: '#64748b',
                    textTransform: 'uppercase',
                    letterSpacing: '0.35mm',
                  }}
                >
                  VALID FOR 3 MONTHS ONLY · CTS-2010
                </div>

                {/* Date Boxes */}
                <div
                  style={{
                    position: 'absolute',
                    display: 'flex',
                    left: `${template.layout.date.x - 1.2}mm`,
                    top: `${template.layout.date.y - 5.2}mm`,
                  }}
                >
                  {['D', 'D', 'M', 'M', 'Y', 'Y', 'Y', 'Y'].map((lbl, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-end',
                        justifyContent: 'center',
                        border: '0.25mm solid rgba(100,116,139,0.75)',
                        backgroundColor: 'rgba(255,255,255,0.75)',
                        fontSize: '4.5pt',
                        color: '#cbd5e1',
                        fontFamily: '"Courier New", Courier, monospace',
                        width: `${calibration.dateDigitGap}mm`,
                        height: '6.2mm',
                        marginLeft: i === 2 || i === 4 ? `${template.layout.date.groupGap}mm` : 0,
                        boxSizing: 'border-box',
                        paddingBottom: '0.2mm',
                      }}
                    >
                      {lbl}
                    </div>
                  ))}
                </div>

                {/* PAY line */}
                <div
                  style={{
                    position: 'absolute',
                    left: '6mm',
                    top: `${template.layout.payee.y - 2.6}mm`,
                    fontSize: '7pt',
                    fontWeight: 700,
                    color: '#475569',
                  }}
                >
                  PAY
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: '17mm',
                    right: '6mm',
                    top: `${template.layout.payee.y + 1.2}mm`,
                    borderBottom: '0.25mm solid rgba(100,116,139,0.6)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: `${template.layout.strikeBearer.x}mm`,
                    top: `${template.layout.strikeBearer.y - 2.5}mm`,
                    fontSize: '6pt',
                    fontWeight: 700,
                    color: '#475569',
                  }}
                >
                  OR BEARER
                </div>

                {/* RUPEES lines */}
                <div
                  style={{
                    position: 'absolute',
                    left: '6mm',
                    top: `${template.layout.amountWordsLine1.y - 2.6}mm`,
                    fontSize: '6.5pt',
                    fontWeight: 700,
                    color: '#475569',
                  }}
                >
                  RUPEES
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: '25mm',
                    right: '55mm',
                    top: `${template.layout.amountWordsLine1.y + 1.2}mm`,
                    borderBottom: '0.25mm solid rgba(100,116,139,0.6)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: '6mm',
                    right: '55mm',
                    top: `${template.layout.amountWordsLine2.y + 1.2}mm`,
                    borderBottom: '0.25mm solid rgba(100,116,139,0.6)',
                  }}
                />

                {/* ₹ Figures Box */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${template.layout.amountFigures.x - 7}mm`,
                    top: `${template.layout.amountFigures.y - 5.5}mm`,
                    width: '51mm',
                    height: '8.2mm',
                    border: '0.3mm solid rgba(71,85,105,0.75)',
                    backgroundColor: 'rgba(255,255,255,0.85)',
                    display: 'flex',
                    alignItems: 'center',
                    paddingLeft: '1.5mm',
                    fontSize: '10pt',
                    fontWeight: 700,
                    color: '#475569',
                    boxSizing: 'border-box',
                  }}
                >
                  ₹
                </div>

                {/* Account Number Box */}
                <div
                  style={{
                    position: 'absolute',
                    left: '10mm',
                    top: '56mm',
                    width: '64mm',
                    height: '7mm',
                    border: '0.25mm solid rgba(100,116,139,0.6)',
                    backgroundColor: 'rgba(255,255,255,0.65)',
                    padding: '1.2mm 2mm',
                    fontSize: '6.5pt',
                    fontFamily: '"Courier New", Courier, monospace',
                    color: '#475569',
                    boxSizing: 'border-box',
                  }}
                >
                  A/c No. •••••• 4321
                </div>

                {/* MICR Band */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: '12mm',
                    backgroundColor: 'rgba(255,255,255,0.96)',
                    borderTop: '0.25mm solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: '"Courier New", Courier, monospace',
                    fontSize: '9pt',
                    letterSpacing: '1.2mm',
                    color: '#475569',
                  }}
                >
                  {template.micrSample}
                </div>

                {/* Ink Overlay */}
                {renderInkOverlay(false)}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-600">
              <span>
                {printFullDesign
                  ? 'Print and Download PDF will both generate the full cheque exactly as shown in this live preview.'
                  : 'Before printing on a real pre-printed cheque, verify alignment on plain A4 paper using Test Alignment.'}
              </span>
              <span className="font-mono font-bold text-[#0f2942]">
                {formatCurrency(numericAmount)} · {formatChequeFigures(numericAmount)}
              </span>
            </div>
          </section>

          {/* Calibration Panel */}
          {showCalibration && (
            <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <Sliders size={15} className="text-blue-600" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Printer Alignment Calibration — {template.shortName}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetCalibration}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw size={11} /> Reset
                  </button>
                  <button
                    type="button"
                    onClick={saveCalibration}
                    className="px-3 py-1 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Save size={11} /> Save Alignment
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <NudgeControl label="Tray X Offset" value={calibration.offsetX} onChange={(v) => updateCalibration({ offsetX: v })} />
                <NudgeControl label="Tray Y Offset" value={calibration.offsetY} onChange={(v) => updateCalibration({ offsetY: v })} />
                <NudgeControl label="Date X" value={calibration.dateOffsetX} onChange={(v) => updateCalibration({ dateOffsetX: v })} />
                <NudgeControl label="Date Y" value={calibration.dateOffsetY} onChange={(v) => updateCalibration({ dateOffsetY: v })} />
                <NudgeControl label="Date Digit Gap" value={calibration.dateDigitGap} step={0.1} onChange={(v) => updateCalibration({ dateDigitGap: Math.max(3, v) })} />

                <NudgeControl label="Payee X" value={calibration.payeeOffsetX} onChange={(v) => updateCalibration({ payeeOffsetX: v })} />
                <NudgeControl label="Payee Y" value={calibration.payeeOffsetY} onChange={(v) => updateCalibration({ payeeOffsetY: v })} />
                <NudgeControl label="Words X" value={calibration.wordsOffsetX} onChange={(v) => updateCalibration({ wordsOffsetX: v })} />
                <NudgeControl label="Words Y" value={calibration.wordsOffsetY} onChange={(v) => updateCalibration({ wordsOffsetY: v })} />
                <NudgeControl label="Figures X" value={calibration.figuresOffsetX} onChange={(v) => updateCalibration({ figuresOffsetX: v })} />

                <NudgeControl label="Figures Y" value={calibration.figuresOffsetY} onChange={(v) => updateCalibration({ figuresOffsetY: v })} />
                <NudgeControl label="Crossing X" value={calibration.crossingOffsetX} onChange={(v) => updateCalibration({ crossingOffsetX: v })} />
                <NudgeControl label="Crossing Y" value={calibration.crossingOffsetY} onChange={(v) => updateCalibration({ crossingOffsetY: v })} />
              </div>
            </section>
          )}

          {/* Printed Cheque Register */}
          {showRegister && (
            <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <History size={13} className="text-blue-600" />
                  Printed Cheque Register
                </h3>
                <span className="text-[11px] font-mono text-slate-500">{logs.length} records</span>
              </div>
              {logs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">No cheques printed yet.</div>
              ) : (
                <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase tracking-wider sticky top-0">
                      <tr>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Bank</th>
                        <th className="py-2 px-3">Cheque No.</th>
                        <th className="py-2 px-3">Payee</th>
                        <th className="py-2 px-3 text-right">Amount</th>
                        <th className="py-2 px-3">Voucher</th>
                        <th className="py-2 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {logs.map((entry) => (
                        <tr key={entry.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono">{entry.date}</td>
                          <td className="py-2 px-3 font-bold">{entry.bankName.split('(')[0].trim()}</td>
                          <td className="py-2 px-3 font-mono">{entry.chequeNumber}</td>
                          <td className="py-2 px-3 font-semibold">{entry.payeeName}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-[#0f2942]">
                            {formatCurrency(entry.amount)}
                          </td>
                          <td className="py-2 px-3 text-slate-500 font-mono text-[10.5px]">
                            {entry.voucherRef || '-'}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() => handleReprint(entry)}
                              className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded text-[10.5px] font-bold cursor-pointer"
                            >
                              Load
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteLog(entry.id)}
                              className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer align-middle"
                              title="Remove log"
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* Exact 1:1 Millimeter Print-Only Container */}
      <div
        id="cheque-print-area"
        className="hidden print:block"
        style={{
          position: 'fixed',
          left: 0,
          top: 0,
          width: `${placement.pageWidth}mm`,
          height: `${placement.pageHeight}mm`,
          background: '#ffffff',
        }}
      >
        {printFullDesign && !printTestGuide ? (
          <div
            data-keep-light="true"
            style={{
              position: 'absolute',
              left: `${placement.originX}mm`,
              top: `${placement.originY}mm`,
              width: `${template.widthMm}mm`,
              height: `${template.heightMm}mm`,
              overflow: 'hidden',
              borderRadius: '1.5mm',
              border: '0.3mm solid #cbd5e1',
              background: `linear-gradient(135deg, ${template.headerBg} 0%, #ffffff 55%, ${template.accentLight} 100%)`,
              color: '#0f172a',
              boxSizing: 'border-box',
              WebkitPrintColorAdjust: 'exact',
              printColorAdjust: 'exact',
            }}
          >
            {/* Bank Leaf Artwork (Exact match with Live Preview) */}
            <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '1.8mm', backgroundColor: template.accentColor }} />
            <div style={{ position: 'absolute', left: '42mm', top: '4.5mm', fontWeight: 800, fontSize: '11pt', letterSpacing: '0.4px', opacity: 0.85, color: template.accentColor }}>
              {template.name.toUpperCase()}
            </div>
            <div style={{ position: 'absolute', left: '42mm', top: '10.5mm', fontSize: '5.5pt', fontFamily: '"Courier New", Courier, monospace', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.35mm' }}>
              VALID FOR 3 MONTHS ONLY · CTS-2010
            </div>
            <div style={{ position: 'absolute', display: 'flex', left: `${template.layout.date.x - 1.2}mm`, top: `${template.layout.date.y - 5.2}mm` }}>
              {['D', 'D', 'M', 'M', 'Y', 'Y', 'Y', 'Y'].map((lbl, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                    border: '0.25mm solid rgba(100,116,139,0.75)',
                    backgroundColor: 'rgba(255,255,255,0.75)',
                    fontSize: '4.5pt',
                    color: '#cbd5e1',
                    fontFamily: '"Courier New", Courier, monospace',
                    width: `${calibration.dateDigitGap}mm`,
                    height: '6.2mm',
                    marginLeft: i === 2 || i === 4 ? `${template.layout.date.groupGap}mm` : 0,
                    boxSizing: 'border-box',
                    paddingBottom: '0.2mm',
                  }}
                >
                  {lbl}
                </div>
              ))}
            </div>
            <div style={{ position: 'absolute', left: '6mm', top: `${template.layout.payee.y - 2.6}mm`, fontSize: '7pt', fontWeight: 700, color: '#475569' }}>PAY</div>
            <div style={{ position: 'absolute', left: '17mm', right: '6mm', top: `${template.layout.payee.y + 1.2}mm`, borderBottom: '0.25mm solid rgba(100,116,139,0.6)' }} />
            <div style={{ position: 'absolute', left: `${template.layout.strikeBearer.x}mm`, top: `${template.layout.strikeBearer.y - 2.5}mm`, fontSize: '6pt', fontWeight: 700, color: '#475569' }}>OR BEARER</div>
            <div style={{ position: 'absolute', left: '6mm', top: `${template.layout.amountWordsLine1.y - 2.6}mm`, fontSize: '6.5pt', fontWeight: 700, color: '#475569' }}>RUPEES</div>
            <div style={{ position: 'absolute', left: '25mm', right: '55mm', top: `${template.layout.amountWordsLine1.y + 1.2}mm`, borderBottom: '0.25mm solid rgba(100,116,139,0.6)' }} />
            <div style={{ position: 'absolute', left: '6mm', right: '55mm', top: `${template.layout.amountWordsLine2.y + 1.2}mm`, borderBottom: '0.25mm solid rgba(100,116,139,0.6)' }} />
            <div style={{ position: 'absolute', left: `${template.layout.amountFigures.x - 7}mm`, top: `${template.layout.amountFigures.y - 5.5}mm`, width: '51mm', height: '8.2mm', border: '0.3mm solid rgba(71,85,105,0.75)', backgroundColor: 'rgba(255,255,255,0.85)', display: 'flex', alignItems: 'center', paddingLeft: '1.5mm', fontSize: '10pt', fontWeight: 700, color: '#475569', boxSizing: 'border-box' }}>₹</div>
            <div style={{ position: 'absolute', left: '10mm', top: '56mm', width: '64mm', height: '7mm', border: '0.25mm solid rgba(100,116,139,0.6)', backgroundColor: 'rgba(255,255,255,0.65)', padding: '1.2mm 2mm', fontSize: '6.5pt', fontFamily: '"Courier New", Courier, monospace', color: '#475569', boxSizing: 'border-box' }}>A/c No. •••••• 4321</div>
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '12mm', backgroundColor: 'rgba(255,255,255,0.96)', borderTop: '0.25mm solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '"Courier New", Courier, monospace', fontSize: '9pt', letterSpacing: '1.2mm', color: '#475569' }}>{template.micrSample}</div>
            {renderInkOverlay(false)}
          </div>
        ) : (
          renderInkOverlay(true)
        )}
      </div>
    </div>
  );
}
