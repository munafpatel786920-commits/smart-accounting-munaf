import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { Product } from '../types';

/** Compute EAN-13 check digit for a 12-digit numeric string */
const computeEan13CheckDigit = (digits12: string): string => {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(digits12[i]) || 0;
    sum += i % 2 === 0 ? n : n * 3;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
};

/** Generate a deterministic fallback barcode/SKU when a product has no custom barcode saved */
export const getProductBarcode = (product: Partial<Product>): string => {
  const custom = (product.barcode || '').trim();
  if (custom) return custom;

  const seedSource = `${product.id || ''}${product.name || ''}${product.hsnCode || ''}`;
  let hash = 0;
  for (let i = 0; i < seedSource.length; i++) {
    hash = (hash * 31 + seedSource.charCodeAt(i)) >>> 0;
  }
  const body9 = String(hash).padStart(9, '0').slice(-9);
  const digits12 = `890${body9}`;
  return `${digits12}${computeEan13CheckDigit(digits12)}`;
};

/** Generate a unique EAN-13 barcode (890 prefix) avoiding collisions with existing products */
export const generateUniqueBarcode = (existingProducts: Product[]): string => {
  const used = new Set<string>();
  existingProducts.forEach((p) => {
    if (p.barcode?.trim()) used.add(p.barcode.trim().toUpperCase());
  });

  for (let attempt = 0; attempt < 50; attempt++) {
    const rand9 = String(Math.floor(100000000 + Math.random() * 900000000));
    const digits12 = `890${rand9}`;
    const code = `${digits12}${computeEan13CheckDigit(digits12)}`;
    if (!used.has(code)) return code;
  }

  const fallback9 = String(Date.now()).slice(-9);
  const d12 = `890${fallback9}`;
  return `${d12}${computeEan13CheckDigit(d12)}`;
};

/** Check if a code is a valid 13-digit EAN-13 string */
export const isValidEan13 = (code: string): boolean => {
  if (!/^\d{13}$/.test(code)) return false;
  return computeEan13CheckDigit(code.slice(0, 12)) === code[12];
};

/** Render a 1D barcode (CODE128 or EAN13) to a PNG data URL */
export const generateBarcodeDataUrl = (
  code: string,
  options?: {
    format?: 'CODE128' | 'EAN13';
    height?: number;
    width?: number;
    displayValue?: boolean;
    fontSize?: number;
    margin?: number;
  }
): string => {
  const cleanCode = (code || '000000000000').trim() || '000000000000';
  const requestedFormat = options?.format || (isValidEan13(cleanCode) ? 'EAN13' : 'CODE128');
  const format: 'CODE128' | 'EAN13' =
    requestedFormat === 'EAN13' && isValidEan13(cleanCode) ? 'EAN13' : 'CODE128';

  const canvas = document.createElement('canvas');
  try {
    JsBarcode(canvas, cleanCode, {
      format,
      width: options?.width ?? 2,
      height: options?.height ?? 56,
      displayValue: options?.displayValue ?? true,
      fontSize: options?.fontSize ?? 13,
      fontOptions: 'bold',
      margin: options?.margin ?? 6,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    JsBarcode(canvas, cleanCode, {
      format: 'CODE128',
      width: options?.width ?? 2,
      height: options?.height ?? 56,
      displayValue: options?.displayValue ?? true,
      fontSize: options?.fontSize ?? 13,
      fontOptions: 'bold',
      margin: options?.margin ?? 6,
      background: '#ffffff',
      lineColor: '#000000',
    });
  }
  return canvas.toDataURL('image/png');
};

/** Render a QR code to a PNG data URL */
export const generateQrDataUrl = async (code: string, size = 200): Promise<string> => {
  const cleanCode = (code || 'ITEM').trim() || 'ITEM';
  return QRCode.toDataURL(cleanCode, {
    width: size,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
};

/** Match a scanned barcode/QR payload or typed SKU back to a Product */
export const findProductByScan = (products: Product[], rawCode: string): Product | undefined => {
  const query = (rawCode || '').trim();
  if (!query) return undefined;

  // Support QR payloads formatted like JSON { barcode, id, name } or pipe/colon strings
  let candidate = query;
  if (query.startsWith('{') && query.endsWith('}')) {
    try {
      const parsed = JSON.parse(query);
      candidate = String(parsed.barcode || parsed.sku || parsed.id || parsed.name || query).trim();
    } catch {
      candidate = query;
    }
  } else if (query.startsWith('ITEM:')) {
    candidate = query.slice(5).trim();
  }

  const upper = candidate.toUpperCase();
  const compact = upper.replace(/[\s-]+/g, '');
  const noLeadingZeros = compact.replace(/^0+/, '');
  const lower = candidate.toLowerCase();

  const codeMatches = (value?: string) => {
    const clean = (value || '').trim().toUpperCase();
    if (!clean) return false;
    if (clean === upper) return true;
    const cleanCompact = clean.replace(/[\s-]+/g, '');
    if (cleanCompact === compact) return true;
    // Normalize UPC-A (12) vs EAN-13 (13) leading zero differences
    if (noLeadingZeros && cleanCompact.replace(/^0+/, '') === noLeadingZeros && noLeadingZeros.length >= 6) {
      return true;
    }
    return false;
  };

  // 1. Exact/normalized saved barcode match
  const bySavedBarcode = products.find((p) => codeMatches(p.barcode));
  if (bySavedBarcode) return bySavedBarcode;

  // 2. Exact/normalized generated fallback barcode match
  const byGeneratedBarcode = products.find((p) => codeMatches(getProductBarcode(p)));
  if (byGeneratedBarcode) return byGeneratedBarcode;

  // 3. Exact product ID match
  const byId = products.find((p) => p.id && p.id.toUpperCase() === upper);
  if (byId) return byId;

  // 4. Exact alias match
  const byAlias = products.find((p) => codeMatches(p.alias));
  if (byAlias) return byAlias;

  // 5. Exact name match (case-insensitive)
  const byExactName = products.find((p) => p.name.trim().toLowerCase() === lower);
  if (byExactName) return byExactName;

  // 6. Exact HSN match only if unique
  const byHsn = products.filter((p) => codeMatches(p.hsnCode));
  if (byHsn.length === 1) return byHsn[0];

  return undefined;
};

/** Play a brief confirmation or error beep using Web Audio API */
export const playScanBeep = (success = true) => {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = success ? 'sine' : 'square';
    osc.frequency.value = success ? 1046 : 260;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (success ? 0.1 : 0.18));
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + (success ? 0.11 : 0.19));
  } catch {
    // Ignore audio errors on restricted browsers
  }
};
