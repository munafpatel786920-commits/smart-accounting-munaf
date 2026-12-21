import { jsPDF } from 'jspdf';
import { Company } from '../types';
import { getCountryCurrency, getCountryTaxInfo } from '../constants';

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (rem > 0) parts.push(twoDigitsToWords(rem));
  return parts.join(' ');
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  let n = Math.floor(Math.abs(num));

  const crores = Math.floor(n / 10000000);
  n %= 10000000;
  if (crores > 0) {
    parts.push(`${crores >= 100 ? integerToIndianWords(crores) : twoDigitsToWords(crores)} Crore`);
  }

  const lakhs = Math.floor(n / 100000);
  n %= 100000;
  if (lakhs > 0) {
    parts.push(`${twoDigitsToWords(lakhs)} Lakh`);
  }

  const thousands = Math.floor(n / 1000);
  n %= 1000;
  if (thousands > 0) {
    parts.push(`${twoDigitsToWords(thousands)} Thousand`);
  }

  if (n > 0) {
    parts.push(threeDigitsToWords(n));
  }

  return parts.join(' ').trim();
}

function integerToInternationalWords(num: number): string {
  if (num === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  const parts: string[] = [];
  let n = Math.floor(Math.abs(num));
  let scaleIdx = 0;

  while (n > 0 && scaleIdx < scales.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      const words = threeDigitsToWords(chunk);
      parts.unshift(scales[scaleIdx] ? `${words} ${scales[scaleIdx]}` : words);
    }
    n = Math.floor(n / 1000);
    scaleIdx++;
  }

  return parts.join(' ').trim();
}

export function amountToWords(
  amount: number,
  currencySymbol?: string,
  currencyCode?: string
): string {
  const abs = Math.abs(Number(amount) || 0);
  const rounded = Math.round(abs * 100) / 100;
  const whole = Math.floor(rounded);
  const fraction = Math.round((rounded - whole) * 100);

  const sym = (currencySymbol || '₹').trim();
  const code = (currencyCode || '').toUpperCase().trim();
  const isIndian = sym === '₹' || code === 'INR' || (!code && !['$', '€', '£', 'AED', 'SAR'].includes(sym));

  let majorUnit = 'Rupees';
  let minorUnit = 'Paise';
  if (!isIndian) {
    if (sym === '$' || code === 'USD') {
      majorUnit = 'Dollars';
      minorUnit = 'Cents';
    } else if (sym === '€' || code === 'EUR') {
      majorUnit = 'Euros';
      minorUnit = 'Cents';
    } else if (sym === '£' || code === 'GBP') {
      majorUnit = 'Pounds';
      minorUnit = 'Pence';
    } else if (code === 'AED' || sym.toUpperCase() === 'AED') {
      majorUnit = 'Dirhams';
      minorUnit = 'Fils';
    } else {
      majorUnit = code || sym;
      minorUnit = 'Subunits';
    }
  }

  const converter = isIndian ? integerToIndianWords : integerToInternationalWords;
  const wholeWords = converter(whole);

  if (fraction > 0) {
    const fracWords = converter(fraction);
    return `${majorUnit} ${wholeWords} and ${fracWords} ${minorUnit} Only`;
  }
  return `${majorUnit} ${wholeWords} Only`;
}

/**
 * Formats numbers for jsPDF Helvetica/Times fonts where Unicode '₹' does not render properly.
 */
export function formatPdfCurrency(amount: number, currencySymbol?: string): string {
  const num = Number(amount) || 0;
  const formatted = new Intl.NumberFormat('en-IN', {
    style: 'decimal',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(num));

  const rawSym = (currencySymbol || '₹').trim();
  const safeSym = rawSym === '₹' ? 'Rs. ' : rawSym === '€' ? 'EUR ' : rawSym === '£' ? 'GBP ' : `${rawSym} `;
  const sign = num < 0 ? '-' : '';
  return `${sign}${safeSym}${formatted}`;
}

export function formatPdfBalance(amount: number, currencySymbol?: string): string {
  const formatted = formatPdfCurrency(Math.abs(Number(amount) || 0), currencySymbol);
  if (Math.abs(Number(amount) || 0) < 0.005) return formatted;
  return `${formatted} ${amount > 0 ? 'Dr' : 'Cr'}`;
}

/**
 * Triggers native browser print scoped exclusively to a chosen target container,
 * avoiding popup blockers (window.open) inside iFrames.
 */
export function triggerScopedPrint(target: 'voucher' | 'report' | 'payslip' | 'cheque') {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  document.body.setAttribute('data-print-target', target);

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    document.body.removeAttribute('data-print-target');
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  setTimeout(cleanup, 60000);

  // Allow React/layout frame to paint print scope attribute before print snapshot
  requestAnimationFrame(() => {
    window.print();
  });
}

export interface PdfLetterheadOptions {
  company?: Company | null;
  reportTitle: string;
  subtitle?: string;
  periodText?: string;
  orientation?: 'p' | 'l';
}

export function drawPdfLetterhead(doc: jsPDF, opts: PdfLetterheadOptions): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const { company, reportTitle, subtitle, periodText } = opts;
  const taxLabel =
    company?.taxLabel || (company?.country ? getCountryTaxInfo(company.country).taxLabel : 'GSTIN');

  // Deep Navy top accent bar
  doc.setFillColor(15, 41, 66);
  doc.rect(0, 0, pageWidth, 4, 'F');

  // Company Name
  doc.setTextColor(15, 41, 66);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text((company?.name || 'Smart Accounting').toUpperCase(), margin, 14);

  // Company Contact & Tax Details
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);

  const addrParts = [company?.address, company?.state, company?.country].filter(Boolean);
  let y = 19.5;
  if (addrParts.length > 0) {
    doc.text(addrParts.join(', '), margin, y);
    y += 4.2;
  }

  const taxAndContact: string[] = [];
  if (company?.gstNumber) taxAndContact.push(`${taxLabel}: ${company.gstNumber}`);
  if (company?.phone) taxAndContact.push(`Ph: ${company.phone}`);
  if (company?.email) taxAndContact.push(`Email: ${company.email}`);
  if (company?.financialYear) taxAndContact.push(`FY: ${company.financialYear}`);
  if (taxAndContact.length > 0) {
    doc.text(taxAndContact.join('  |  '), margin, y);
    y += 4.2;
  }

  // Right-aligned Report Title & Period box
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 41, 66);
  doc.text(reportTitle.toUpperCase(), pageWidth - margin, 14, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  if (periodText) {
    doc.text(periodText, pageWidth - margin, 19.5, { align: 'right' });
  }
  if (subtitle) {
    doc.text(subtitle, pageWidth - margin, 23.7, { align: 'right' });
  }

  const ruleY = Math.max(y + 1.5, 27);
  doc.setDrawColor(15, 41, 66);
  doc.setLineWidth(0.5);
  doc.line(margin, ruleY, pageWidth - margin, ruleY);

  doc.setDrawColor(217, 119, 6);
  doc.setLineWidth(0.35);
  doc.line(margin, ruleY + 1.2, pageWidth - margin, ruleY + 1.2);

  return ruleY + 6;
}

export function applyPdfPageFooters(doc: jsPDF, companyName?: string) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const printedAt = new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 11, pageWidth - margin, pageHeight - 11);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${companyName || 'Financial Statement'}  ·  Printed: ${printedAt}`,
      margin,
      pageHeight - 6.5
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 6.5, {
      align: 'right',
    });
  }
}

export function getCompanySafeCurrencySymbol(company?: Company | null): string {
  return (
    company?.currencySymbol ||
    (company?.country ? getCountryCurrency(company.country).symbol : '₹')
  );
}
