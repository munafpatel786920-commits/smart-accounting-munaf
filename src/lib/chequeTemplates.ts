import { jsPDF } from 'jspdf';
import { amountToWords } from './printUtils';

export type SupportedBankId = 'SBI' | 'HDFC' | 'ICICI' | 'AXIS' | 'GENERIC';

export type FeedMode = 'cheque-leaf' | 'a4-top-center' | 'a4-top-left' | 'a4-center';

export interface FieldPosition {
  x: number; // mm from left edge of cheque
  y: number; // mm from top edge of cheque
}

export interface ChequeFieldLayout {
  date: FieldPosition & { digitGap: number; groupGap: number; fontSize: number };
  payee: FieldPosition & { maxWidth: number; fontSize: number };
  amountWordsLine1: FieldPosition & { maxWidth: number; fontSize: number; lineChars: number };
  amountWordsLine2: FieldPosition & { maxWidth: number; fontSize: number };
  amountFigures: FieldPosition & { maxWidth: number; fontSize: number };
  acPayee: FieldPosition & { width: number; fontSize: number };
  strikeBearer: FieldPosition & { width: number };
  notOver: FieldPosition & { fontSize: number };
  signatory: FieldPosition & { maxWidth: number; fontSize: number };
}

export interface ChequeBankTemplate {
  id: SupportedBankId;
  name: string;
  shortName: string;
  widthMm: number;
  heightMm: number;
  accentColor: string;
  accentLight: string;
  headerBg: string;
  micrSample: string;
  note: string;
  layout: ChequeFieldLayout;
}

export interface ChequeCalibration {
  offsetX: number; // mm tray horizontal offset
  offsetY: number; // mm tray vertical offset
  dateOffsetX: number;
  dateOffsetY: number;
  dateDigitGap: number;
  payeeOffsetX: number;
  payeeOffsetY: number;
  wordsOffsetX: number;
  wordsOffsetY: number;
  figuresOffsetX: number;
  figuresOffsetY: number;
  crossingOffsetX: number;
  crossingOffsetY: number;
  feedMode: FeedMode;
}

export interface ChequePrintData {
  bankId: SupportedBankId;
  date: string; // YYYY-MM-DD
  payeeName: string;
  amount: number;
  chequeNumber?: string;
  isAcPayee: boolean;
  strikeBearer: boolean;
  showNotOver: boolean;
  showSignatory: boolean;
  companyName?: string;
  signatoryLabel?: string;
  protectWords?: boolean;
  currencySymbol?: string;
  currencyCode?: string;
  customAmountWords?: string;
  voucherRef?: string;
  showAlignmentGuide?: boolean;
}

export interface ChequePrintLogEntry {
  id: string;
  printedAt: string;
  bankId: SupportedBankId;
  bankName: string;
  chequeNumber: string;
  date: string;
  payeeName: string;
  amount: number;
  isAcPayee: boolean;
  strikeBearer: boolean;
  voucherRef?: string;
}

/**
 * Standard Indian CTS-2010 Cheque dimensions are ~202mm x 92mm (some leaves 202x95mm / 203x93mm).
 * Coordinates below are tuned for standard Indian bank pre-printed cheque leaves.
 * Users can fine-tune X/Y tray offsets and individual fields in mm for their exact printer.
 */
export const BANK_CHEQUE_TEMPLATES: Record<SupportedBankId, ChequeBankTemplate> = {
  SBI: {
    id: 'SBI',
    name: 'State Bank of India (SBI)',
    shortName: 'SBI',
    widthMm: 202,
    heightMm: 92,
    accentColor: '#1a4c8b',
    accentLight: '#e8f1fb',
    headerBg: '#eff6ff',
    micrSample: '⑈000123⑈ 400002014⑆ 000045⑈ 31',
    note: 'CTS-2010 multi-city / corporate leaf (202 × 92 mm)',
    layout: {
      date: { x: 151.5, y: 11.2, digitGap: 5.05, groupGap: 1.5, fontSize: 10.5 },
      payee: { x: 19, y: 25.5, maxWidth: 145, fontSize: 10.5 },
      amountWordsLine1: { x: 29, y: 34.8, maxWidth: 120, fontSize: 9.5, lineChars: 56 },
      amountWordsLine2: { x: 14, y: 42.8, maxWidth: 128, fontSize: 9.5 },
      amountFigures: { x: 150, y: 40.5, maxWidth: 44, fontSize: 11.5 },
      acPayee: { x: 8, y: 9.5, width: 34, fontSize: 7.5 },
      strikeBearer: { x: 170, y: 26.5, width: 22 },
      notOver: { x: 14, y: 51, fontSize: 8 },
      signatory: { x: 138, y: 63, maxWidth: 56, fontSize: 7.5 },
    },
  },
  HDFC: {
    id: 'HDFC',
    name: 'HDFC Bank',
    shortName: 'HDFC',
    widthMm: 202,
    heightMm: 92,
    accentColor: '#004c8f',
    accentLight: '#e6eff8',
    headerBg: '#f0f5fa',
    micrSample: '⑈000456⑈ 400240012⑆ 123456⑈ 29',
    note: 'CTS-2010 HDFC corporate & savings leaf (202 × 92 mm)',
    layout: {
      date: { x: 152.5, y: 10.6, digitGap: 5.1, groupGap: 1.3, fontSize: 10.5 },
      payee: { x: 18, y: 24.8, maxWidth: 148, fontSize: 10.5 },
      amountWordsLine1: { x: 28, y: 33.8, maxWidth: 122, fontSize: 9.5, lineChars: 58 },
      amountWordsLine2: { x: 13, y: 41.8, maxWidth: 130, fontSize: 9.5 },
      amountFigures: { x: 152, y: 39.8, maxWidth: 43, fontSize: 11.5 },
      acPayee: { x: 8, y: 9, width: 34, fontSize: 7.5 },
      strikeBearer: { x: 171, y: 25.5, width: 22 },
      notOver: { x: 13, y: 50, fontSize: 8 },
      signatory: { x: 138, y: 62.5, maxWidth: 56, fontSize: 7.5 },
    },
  },
  ICICI: {
    id: 'ICICI',
    name: 'ICICI Bank',
    shortName: 'ICICI',
    widthMm: 202,
    heightMm: 92,
    accentColor: '#b02a1d',
    accentLight: '#fbeae8',
    headerBg: '#fdf2f0',
    micrSample: '⑈000789⑈ 400229018⑆ 654321⑈ 29',
    note: 'CTS-2010 ICICI multi-city cheque leaf (202 × 92 mm)',
    layout: {
      date: { x: 150.5, y: 11.5, digitGap: 5.15, groupGap: 1.2, fontSize: 10.5 },
      payee: { x: 19, y: 25.2, maxWidth: 146, fontSize: 10.5 },
      amountWordsLine1: { x: 29, y: 34.4, maxWidth: 120, fontSize: 9.5, lineChars: 56 },
      amountWordsLine2: { x: 14, y: 42.4, maxWidth: 128, fontSize: 9.5 },
      amountFigures: { x: 151, y: 41, maxWidth: 44, fontSize: 11.5 },
      acPayee: { x: 8.5, y: 9.5, width: 34, fontSize: 7.5 },
      strikeBearer: { x: 169.5, y: 26, width: 23 },
      notOver: { x: 14, y: 50.5, fontSize: 8 },
      signatory: { x: 138, y: 63, maxWidth: 56, fontSize: 7.5 },
    },
  },
  AXIS: {
    id: 'AXIS',
    name: 'Axis Bank',
    shortName: 'Axis',
    widthMm: 202,
    heightMm: 92,
    accentColor: '#861f41',
    accentLight: '#f8e9ee',
    headerBg: '#faf0f3',
    micrSample: '⑈000321⑈ 400211024⑆ 987654⑈ 31',
    note: 'CTS-2010 Axis Bank cheque leaf (202 × 92 mm)',
    layout: {
      date: { x: 153, y: 10.8, digitGap: 5.05, groupGap: 1.1, fontSize: 10.5 },
      payee: { x: 18.5, y: 25.6, maxWidth: 146, fontSize: 10.5 },
      amountWordsLine1: { x: 28, y: 35, maxWidth: 121, fontSize: 9.5, lineChars: 57 },
      amountWordsLine2: { x: 14, y: 43, maxWidth: 128, fontSize: 9.5 },
      amountFigures: { x: 151.5, y: 40.8, maxWidth: 43, fontSize: 11.5 },
      acPayee: { x: 8, y: 9.5, width: 34, fontSize: 7.5 },
      strikeBearer: { x: 170.5, y: 26.2, width: 22 },
      notOver: { x: 14, y: 51, fontSize: 8 },
      signatory: { x: 138, y: 63.5, maxWidth: 56, fontSize: 7.5 },
    },
  },
  GENERIC: {
    id: 'GENERIC',
    name: 'Other Bank (CTS-2010)',
    shortName: 'CTS-2010',
    widthMm: 202,
    heightMm: 92,
    accentColor: '#0f2942',
    accentLight: '#e8eef5',
    headerBg: '#f1f5f9',
    micrSample: '⑈000001⑈ 400000001⑆ 000001⑈ 29',
    note: 'Standard Indian CTS-2010 layout — calibrate for any bank',
    layout: {
      date: { x: 152, y: 11, digitGap: 5.1, groupGap: 1.2, fontSize: 10.5 },
      payee: { x: 19, y: 25.5, maxWidth: 146, fontSize: 10.5 },
      amountWordsLine1: { x: 28, y: 34.5, maxWidth: 121, fontSize: 9.5, lineChars: 56 },
      amountWordsLine2: { x: 14, y: 42.5, maxWidth: 128, fontSize: 9.5 },
      amountFigures: { x: 151, y: 40.5, maxWidth: 43, fontSize: 11.5 },
      acPayee: { x: 8, y: 9.5, width: 34, fontSize: 7.5 },
      strikeBearer: { x: 170, y: 26, width: 22 },
      notOver: { x: 14, y: 50.5, fontSize: 8 },
      signatory: { x: 138, y: 63, maxWidth: 56, fontSize: 7.5 },
    },
  },
};

export const BANK_TEMPLATE_LIST: ChequeBankTemplate[] = [
  BANK_CHEQUE_TEMPLATES.SBI,
  BANK_CHEQUE_TEMPLATES.HDFC,
  BANK_CHEQUE_TEMPLATES.ICICI,
  BANK_CHEQUE_TEMPLATES.AXIS,
  BANK_CHEQUE_TEMPLATES.GENERIC,
];

export function getDefaultCalibration(bankId: SupportedBankId): ChequeCalibration {
  const tpl = BANK_CHEQUE_TEMPLATES[bankId] || BANK_CHEQUE_TEMPLATES.SBI;
  return {
    offsetX: 0,
    offsetY: 0,
    dateOffsetX: 0,
    dateOffsetY: 0,
    dateDigitGap: tpl.layout.date.digitGap,
    payeeOffsetX: 0,
    payeeOffsetY: 0,
    wordsOffsetX: 0,
    wordsOffsetY: 0,
    figuresOffsetX: 0,
    figuresOffsetY: 0,
    crossingOffsetX: 0,
    crossingOffsetY: 0,
    feedMode: 'cheque-leaf',
  };
}

export function detectBankIdFromLedgerName(name?: string | null): SupportedBankId {
  const n = String(name || '').toLowerCase();
  if (/\bsbi\b|state\s*bank/.test(n)) return 'SBI';
  if (/\bhdfc\b/.test(n)) return 'HDFC';
  if (/\bicici\b/.test(n)) return 'ICICI';
  if (/\baxis\b|\buti\s*bank\b/.test(n)) return 'AXIS';
  return 'SBI';
}

export function formatChequeDateDigits(isoDate?: string): string[] {
  const clean = String(isoDate || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dd = m ? m[3] : '01';
  const mm = m ? m[2] : '01';
  const yyyy = m ? m[1] : String(new Date().getFullYear());
  return `${dd}${mm}${yyyy}`.split('');
}

export function formatChequeFigures(amount: number): string {
  const abs = Math.abs(Number(amount) || 0);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return `${formatted}/-`;
}

export function formatChequeAmountInWords(
  amount: number,
  currencySymbol?: string,
  currencyCode?: string,
  protectWords = true
): string {
  const raw = amountToWords(amount, currencySymbol, currencyCode).trim();
  return protectWords ? `** ${raw} **` : raw;
}

export function wrapAmountWords(text: string, firstLineMaxChars = 56): [string, string] {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= firstLineMaxChars) return [clean, ''];
  const words = clean.split(' ');
  let line1 = '';
  let idx = 0;
  while (idx < words.length) {
    const candidate = line1 ? `${line1} ${words[idx]}` : words[idx];
    if (candidate.length > firstLineMaxChars && line1.length > 0) break;
    line1 = candidate;
    idx += 1;
  }
  const line2 = words.slice(idx).join(' ');
  return [line1, line2];
}

export interface ComputedChequeCoords {
  dateDigits: { char: string; x: number; y: number }[];
  payee: { x: number; y: number; maxWidth: number; fontSize: number };
  words1: { x: number; y: number; maxWidth: number; fontSize: number; text: string };
  words2: { x: number; y: number; maxWidth: number; fontSize: number; text: string };
  figures: { x: number; y: number; maxWidth: number; fontSize: number; text: string };
  acPayee: { x: number; y: number; width: number; fontSize: number };
  strikeBearer: { x: number; y: number; width: number };
  notOver: { x: number; y: number; fontSize: number; text: string };
  signatory: { x: number; y: number; maxWidth: number; fontSize: number };
}

export function computeChequeCoordinates(
  template: ChequeBankTemplate,
  calibration: ChequeCalibration,
  data: ChequePrintData
): ComputedChequeCoords {
  const L = template.layout;
  const ox = Number(calibration.offsetX) || 0;
  const oy = Number(calibration.offsetY) || 0;
  const digitGap = Number(calibration.dateDigitGap) || L.date.digitGap;

  const digits = formatChequeDateDigits(data.date);
  const dateDigits = digits.map((char, idx) => {
    const extraGroupGap =
      idx >= 4 ? L.date.groupGap * 2 : idx >= 2 ? L.date.groupGap : 0;
    return {
      char,
      x: L.date.x + ox + (Number(calibration.dateOffsetX) || 0) + idx * digitGap + extraGroupGap,
      y: L.date.y + oy + (Number(calibration.dateOffsetY) || 0),
    };
  });

  const rawWords =
    data.customAmountWords?.trim() ||
    formatChequeAmountInWords(
      data.amount,
      data.currencySymbol,
      data.currencyCode,
      data.protectWords !== false
    );
  const [w1, w2] = wrapAmountWords(rawWords, L.amountWordsLine1.lineChars);

  const notOverText = `NOT OVER ${formatChequeFigures(Math.ceil(Math.abs(Number(data.amount) || 0)))}`;

  return {
    dateDigits,
    payee: {
      x: L.payee.x + ox + (Number(calibration.payeeOffsetX) || 0),
      y: L.payee.y + oy + (Number(calibration.payeeOffsetY) || 0),
      maxWidth: L.payee.maxWidth,
      fontSize: L.payee.fontSize,
    },
    words1: {
      x: L.amountWordsLine1.x + ox + (Number(calibration.wordsOffsetX) || 0),
      y: L.amountWordsLine1.y + oy + (Number(calibration.wordsOffsetY) || 0),
      maxWidth: L.amountWordsLine1.maxWidth,
      fontSize: L.amountWordsLine1.fontSize,
      text: w1,
    },
    words2: {
      x: L.amountWordsLine2.x + ox + (Number(calibration.wordsOffsetX) || 0),
      y: L.amountWordsLine2.y + oy + (Number(calibration.wordsOffsetY) || 0),
      maxWidth: L.amountWordsLine2.maxWidth,
      fontSize: L.amountWordsLine2.fontSize,
      text: w2,
    },
    figures: {
      x: L.amountFigures.x + ox + (Number(calibration.figuresOffsetX) || 0),
      y: L.amountFigures.y + oy + (Number(calibration.figuresOffsetY) || 0),
      maxWidth: L.amountFigures.maxWidth,
      fontSize: L.amountFigures.fontSize,
      text: `** ${formatChequeFigures(data.amount)}`,
    },
    acPayee: {
      x: L.acPayee.x + ox + (Number(calibration.crossingOffsetX) || 0),
      y: L.acPayee.y + oy + (Number(calibration.crossingOffsetY) || 0),
      width: L.acPayee.width,
      fontSize: L.acPayee.fontSize,
    },
    strikeBearer: {
      x: L.strikeBearer.x + ox,
      y: L.strikeBearer.y + oy,
      width: L.strikeBearer.width,
    },
    notOver: {
      x: L.notOver.x + ox,
      y: L.notOver.y + oy,
      fontSize: L.notOver.fontSize,
      text: notOverText,
    },
    signatory: {
      x: L.signatory.x + ox,
      y: L.signatory.y + oy,
      maxWidth: L.signatory.maxWidth,
      fontSize: L.signatory.fontSize,
    },
  };
}

export function getPagePlacement(
  template: ChequeBankTemplate,
  feedMode: FeedMode
): { pageWidth: number; pageHeight: number; originX: number; originY: number } {
  if (feedMode === 'cheque-leaf') {
    return {
      pageWidth: template.widthMm,
      pageHeight: template.heightMm,
      originX: 0,
      originY: 0,
    };
  }
  const pageWidth = 210; // A4 portrait width (or feed edge)
  const pageHeight = 297;
  if (feedMode === 'a4-top-left') {
    return { pageWidth, pageHeight, originX: 4, originY: 10 };
  }
  if (feedMode === 'a4-center') {
    return {
      pageWidth,
      pageHeight,
      originX: (pageWidth - template.widthMm) / 2,
      originY: (pageHeight - template.heightMm) / 2,
    };
  }
  // a4-top-center (default for plain A4 test / manual tray center guide)
  return {
    pageWidth,
    pageHeight,
    originX: (pageWidth - template.widthMm) / 2,
    originY: 10,
  };
}

/**
 * Generates an exact 1:1 millimeter print-ready PDF for direct printing on a pre-printed cheque leaf
 * or alignment testing on A4 paper.
 */
export function generateChequePdf(
  template: ChequeBankTemplate,
  calibration: ChequeCalibration,
  data: ChequePrintData
): jsPDF {
  const placement = getPagePlacement(template, calibration.feedMode);
  const isChequeLeaf = calibration.feedMode === 'cheque-leaf';
  const doc = new jsPDF({
    orientation: isChequeLeaf ? 'l' : 'p',
    unit: 'mm',
    format: [placement.pageWidth, placement.pageHeight],
  });

  const ox = placement.originX;
  const oy = placement.originY;
  const c = computeChequeCoordinates(template, calibration, data);

  // Optional alignment guide (for plain paper test print only)
  if (data.showAlignmentGuide) {
    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([2, 2], 0);
    doc.setLineWidth(0.25);
    doc.rect(ox, oy, template.widthMm, template.heightMm);
    // Faint 10mm ruler ticks along top and left edges
    doc.setFontSize(5.5);
    doc.setTextColor(148, 163, 184);
    for (let x = 10; x < template.widthMm; x += 10) {
      doc.line(ox + x, oy, ox + x, oy + 2.5);
      if (x % 20 === 0) doc.text(`${x}`, ox + x - 1.5, oy + 5);
    }
    for (let y = 10; y < template.heightMm; y += 10) {
      doc.line(ox, oy + y, ox + 2.5, oy + y);
    }
    doc.setLineDashPattern([], 0);
    doc.setFontSize(6.5);
    doc.text(`${template.name} — Alignment Guide (1:1 scale, ${template.widthMm}×${template.heightMm}mm)`, ox + 4, oy + template.heightMm - 3);
  }

  doc.setTextColor(0, 0, 0);

  // A/C Payee Only Crossing
  if (data.isAcPayee) {
    const x = ox + c.acPayee.x;
    const y = oy + c.acPayee.y;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.4);
    // Rotated parallel bars in top-left corner
    doc.line(x - 2, y + 6, x + 22, y - 6);
    doc.line(x, y + 11, x + 26, y - 2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(c.acPayee.fontSize);
    doc.text('A/C PAYEE ONLY', x + 1.5, y + 5.6, { angle: 26 });
  }

  // Date Digits (DDMMYYYY)
  doc.setFont('courier', 'bold');
  doc.setFontSize(template.layout.date.fontSize);
  c.dateDigits.forEach((d) => {
    doc.text(d.char, ox + d.x, oy + d.y);
  });

  // Payee Name
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(c.payee.fontSize);
  const payeeText = (data.payeeName || '').trim().toUpperCase();
  doc.text(payeeText, ox + c.payee.x, oy + c.payee.y, { maxWidth: c.payee.maxWidth });

  // Strike "OR BEARER"
  if (data.strikeBearer) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.45);
    doc.line(
      ox + c.strikeBearer.x,
      oy + c.strikeBearer.y - 1.2,
      ox + c.strikeBearer.x + c.strikeBearer.width,
      oy + c.strikeBearer.y - 1.2
    );
    doc.line(
      ox + c.strikeBearer.x,
      oy + c.strikeBearer.y + 0.1,
      ox + c.strikeBearer.x + c.strikeBearer.width,
      oy + c.strikeBearer.y + 0.1
    );
  }

  // Amount in Words (Lines 1 & 2)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(c.words1.fontSize);
  if (c.words1.text) {
    doc.text(c.words1.text, ox + c.words1.x, oy + c.words1.y, { maxWidth: c.words1.maxWidth });
  }
  if (c.words2.text) {
    doc.text(c.words2.text, ox + c.words2.x, oy + c.words2.y, { maxWidth: c.words2.maxWidth });
  }

  // Amount in Figures
  doc.setFont('courier', 'bold');
  doc.setFontSize(c.figures.fontSize);
  doc.text(c.figures.text, ox + c.figures.x, oy + c.figures.y, { maxWidth: c.figures.maxWidth });

  // Optional "NOT OVER" protection stamp
  if (data.showNotOver && data.amount > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(c.notOver.fontSize);
    doc.text(c.notOver.text, ox + c.notOver.x, oy + c.notOver.y);
  }

  // Optional Company / Signatory Stamp
  if (data.showSignatory && (data.companyName || data.signatoryLabel)) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(c.signatory.fontSize);
    if (data.companyName) {
      doc.text(`For ${data.companyName.toUpperCase()}`, ox + c.signatory.x + c.signatory.maxWidth / 2, oy + c.signatory.y, {
        align: 'center',
        maxWidth: c.signatory.maxWidth,
      });
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(c.signatory.fontSize - 0.5);
    doc.text(
      data.signatoryLabel || 'Authorised Signatory',
      ox + c.signatory.x + c.signatory.maxWidth / 2,
      oy + c.signatory.y + 13,
      { align: 'center' }
    );
  }

  return doc;
}

export function getChequeCalibrationStorageKey(companyId?: string): string {
  return `smart_accounting_cheque_cal_${companyId || 'default'}`;
}

export function getChequeLogStorageKey(companyId?: string): string {
  return `smart_accounting_cheque_log_${companyId || 'default'}`;
}
