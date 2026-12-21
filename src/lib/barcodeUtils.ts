import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { BarcodeType, Product } from '../types';

export const BARCODE_TYPES: BarcodeType[] = ['Code 128', 'EAN-13', 'EAN-8', 'UPC-A', 'Code 39'];

type JsBarcodeFormat = 'CODE128' | 'EAN13' | 'EAN8' | 'UPC' | 'CODE39';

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

/** Compute EAN-8 check digit for a 7-digit numeric string */
const computeEan8CheckDigit = (digits7: string): string => {
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const n = Number(digits7[i]) || 0;
    sum += i % 2 === 0 ? n * 3 : n;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
};

/** Compute UPC-A check digit for an 11-digit numeric string */
const computeUpcACheckDigit = (digits11: string): string => {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const n = Number(digits11[i]) || 0;
    sum += i % 2 === 0 ? n * 3 : n;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
};

/** Check if a code is a valid 13-digit EAN-13 string */
export const isValidEan13 = (code: string): boolean => {
  if (!/^\d{13}$/.test(code)) return false;
  return computeEan13CheckDigit(code.slice(0, 12)) === code[12];
};

/** Check if a code is a valid 8-digit EAN-8 string */
export const isValidEan8 = (code: string): boolean => {
  if (!/^\d{8}$/.test(code)) return false;
  return computeEan8CheckDigit(code.slice(0, 7)) === code[7];
};

/** Check if a code is a valid 12-digit UPC-A string */
export const isValidUpcA = (code: string): boolean => {
  if (!/^\d{12}$/.test(code)) return false;
  return computeUpcACheckDigit(code.slice(0, 11)) === code[11];
};

/** Check if a code uses valid Code 39 characters */
export const isValidCode39 = (code: string): boolean => {
  return /^[0-9A-Z\-. $/+%]+$/i.test(code);
};

/** Return deduplicated primary + additional barcodes saved on a product */
export const getAllProductBarcodes = (product: Partial<Product>): string[] => {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (val: unknown) => {
    const clean = String(val ?? '').trim();
    if (!clean) return;
    const key = clean.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  };
  add(product.barcode);
  if (Array.isArray(product.additionalBarcodes)) {
    product.additionalBarcodes.forEach(add);
  }
  return result;
};

/** Generate a deterministic fallback barcode when a product has no custom barcode saved */
export const getProductBarcode = (product: Partial<Product>): string => {
  const custom = String(product.barcode ?? '').trim();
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

/** Collect all existing barcode strings (primary + additional) normalized to uppercase */
const collectUsedBarcodes = (existingProducts: Product[]): Set<string> => {
  const used = new Set<string>();
  existingProducts.forEach((p) => {
    getAllProductBarcodes(p).forEach((code) => used.add(code.toUpperCase()));
  });
  return used;
};

/** Generate a unique SKU avoiding collisions with existing stock items */
export const generateUniqueSku = (existingProducts: Product[], productName?: string): string => {
  const usedSkus = new Set<string>();
  existingProducts.forEach((p) => {
    const sku = String(p.sku ?? '').trim();
    if (sku) usedSkus.add(sku.toUpperCase());
  });

  const alphaOnly = String(productName || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const prefix = alphaOnly.length >= 3 ? alphaOnly.slice(0, 3) : 'SKU';

  // Find next sequential number for this prefix
  let maxNum = 0;
  usedSkus.forEach((sku) => {
    const match = sku.match(new RegExp(`^${prefix}-(\\d+)$`));
    if (match) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > maxNum) maxNum = num;
    }
  });

  for (let n = maxNum + 1; n < maxNum + 500; n++) {
    const candidate = `${prefix}-${String(n).padStart(4, '0')}`;
    if (!usedSkus.has(candidate)) return candidate;
  }

  return `${prefix}-${String(Date.now()).slice(-6)}`;
};

/** Generate a unique barcode in the requested symbology avoiding collisions across all products */
export const generateUniqueBarcode = (
  existingProducts: Product[],
  type: BarcodeType = 'Code 128'
): string => {
  const used = collectUsedBarcodes(existingProducts);

  const buildCandidate = (): string => {
    switch (type) {
      case 'EAN-13': {
        const rand9 = String(Math.floor(100000000 + Math.random() * 900000000));
        const d12 = `890${rand9}`;
        return `${d12}${computeEan13CheckDigit(d12)}`;
      }
      case 'EAN-8': {
        const rand5 = String(Math.floor(10000 + Math.random() * 90000));
        const d7 = `89${rand5}`;
        return `${d7}${computeEan8CheckDigit(d7)}`;
      }
      case 'UPC-A': {
        const rand10 = String(Math.floor(1000000000 + Math.random() * 9000000000));
        const d11 = `0${rand10}`;
        return `${d11}${computeUpcACheckDigit(d11)}`;
      }
      case 'Code 39': {
        const rand6 = String(Math.floor(100000 + Math.random() * 900000));
        return `ITM${rand6}`;
      }
      case 'Code 128':
      default: {
        const rand8 = String(Math.floor(10000000 + Math.random() * 90000000));
        return `SA${rand8}`;
      }
    }
  };

  for (let attempt = 0; attempt < 80; attempt++) {
    const code = buildCandidate();
    if (!used.has(code.toUpperCase())) return code;
  }

  const ts = String(Date.now());
  if (type === 'EAN-13') {
    const d12 = `890${ts.slice(-9)}`;
    return `${d12}${computeEan13CheckDigit(d12)}`;
  }
  if (type === 'EAN-8') {
    const d7 = `89${ts.slice(-5)}`;
    return `${d7}${computeEan8CheckDigit(d7)}`;
  }
  if (type === 'UPC-A') {
    const d11 = `0${ts.slice(-10)}`;
    return `${d11}${computeUpcACheckDigit(d11)}`;
  }
  if (type === 'Code 39') return `ITM${ts.slice(-6)}`;
  return `SA${ts.slice(-8)}`;
};

/** Normalize user-friendly BarcodeType to JsBarcode format identifier */
export const mapBarcodeTypeToJsBarcodeFormat = (
  format?: BarcodeType | JsBarcodeFormat | string
): JsBarcodeFormat => {
  switch (String(format || '').toUpperCase().replace(/[\s_-]+/g, '')) {
    case 'EAN13':
      return 'EAN13';
    case 'EAN8':
      return 'EAN8';
    case 'UPCA':
    case 'UPC':
      return 'UPC';
    case 'CODE39':
      return 'CODE39';
    case 'CODE128':
    default:
      return 'CODE128';
  }
};

/** Resolve safe JsBarcode format for a given code string */
export const resolveRenderableFormat = (
  code: string,
  requested?: BarcodeType | JsBarcodeFormat | string
): JsBarcodeFormat => {
  const mapped = requested
    ? mapBarcodeTypeToJsBarcodeFormat(requested)
    : isValidEan13(code)
    ? 'EAN13'
    : 'CODE128';

  if (mapped === 'EAN13' && !isValidEan13(code)) return 'CODE128';
  if (mapped === 'EAN8' && !isValidEan8(code)) return 'CODE128';
  if (mapped === 'UPC' && !isValidUpcA(code)) return 'CODE128';
  if (mapped === 'CODE39' && !isValidCode39(code)) return 'CODE128';
  return mapped;
};

/** Validate SKU and all barcodes (primary + additional) for duplicates across existing products */
export const findDuplicateSkuOrBarcode = (
  existingProducts: Product[],
  candidate: {
    sku?: string;
    barcode?: string;
    additionalBarcodes?: string[];
    excludeId?: string | null;
  }
): { field: 'sku' | 'barcode'; value: string; productName: string; message: string } | null => {
  const targetSku = String(candidate.sku ?? '').trim();
  const targetSkuUpper = targetSku.toUpperCase();

  const targetBarcodes = getAllProductBarcodes({
    barcode: candidate.barcode,
    additionalBarcodes: candidate.additionalBarcodes,
  });

  // Check self-duplicates within primary + additional barcodes
  const rawList = [
    String(candidate.barcode ?? '').trim(),
    ...(Array.isArray(candidate.additionalBarcodes) ? candidate.additionalBarcodes.map((b) => String(b ?? '').trim()) : []),
  ].filter(Boolean);
  const selfSeen = new Set<string>();
  for (const code of rawList) {
    const key = code.toUpperCase();
    if (selfSeen.has(key)) {
      return {
        field: 'barcode',
        value: code,
        productName: 'this item',
        message: `Duplicate barcode "${code}" entered more than once on this item.`,
      };
    }
    selfSeen.add(key);
  }

  for (const prod of existingProducts) {
    if (candidate.excludeId && prod.id === candidate.excludeId) continue;

    if (targetSkuUpper) {
      const prodSku = String(prod.sku ?? '').trim().toUpperCase();
      if (prodSku && prodSku === targetSkuUpper) {
        return {
          field: 'sku',
          value: targetSku,
          productName: prod.name,
          message: `SKU "${targetSku}" is already assigned to "${prod.name}".`,
        };
      }
    }

    if (targetBarcodes.length > 0) {
      const prodBarcodes = getAllProductBarcodes(prod).map((b) => b.toUpperCase());
      for (const code of targetBarcodes) {
        if (prodBarcodes.includes(code.toUpperCase())) {
          return {
            field: 'barcode',
            value: code,
            productName: prod.name,
            message: `Barcode "${code}" is already assigned to "${prod.name}".`,
          };
        }
      }
    }
  }

  return null;
};

/** Unified search matcher: Item Name, SKU Code, Barcode, Additional Barcodes, Alias, HSN, Stock Group */
export const matchesProductSearch = (
  product: Partial<Product>,
  rawQuery: string,
  extraFields?: string[]
): boolean => {
  const q = String(rawQuery ?? '').trim().toLowerCase();
  if (!q) return true;

  if (String(product.name ?? '').toLowerCase().includes(q)) return true;
  if (String(product.alias ?? '').toLowerCase().includes(q)) return true;
  if (String(product.sku ?? '').toLowerCase().includes(q)) return true;
  if (String(product.hsnCode ?? '').toLowerCase().includes(q)) return true;
  if (String(product.stockGroup ?? '').toLowerCase().includes(q)) return true;
  if (String(product.barcode ?? '').toLowerCase().includes(q)) return true;
  if (getProductBarcode(product).toLowerCase().includes(q)) return true;
  if (Array.isArray(product.additionalBarcodes)) {
    if (product.additionalBarcodes.some((bc) => String(bc ?? '').toLowerCase().includes(q))) {
      return true;
    }
  }
  if (extraFields && extraFields.some((f) => String(f ?? '').toLowerCase().includes(q))) {
    return true;
  }
  return false;
};

/** Render a 1D barcode (Code 128, EAN-13, EAN-8, UPC-A, Code 39) to a PNG data URL */
export const generateBarcodeDataUrl = (
  code: string,
  options?: {
    format?: BarcodeType | JsBarcodeFormat | string;
    height?: number;
    width?: number;
    displayValue?: boolean;
    fontSize?: number;
    margin?: number;
  }
): string => {
  const cleanCode = String(code || '000000000000').trim() || '000000000000';
  const format = resolveRenderableFormat(cleanCode, options?.format);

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
  const cleanCode = String(code || 'ITEM').trim() || 'ITEM';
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

/** Strip scanner control chars, whitespace & extract barcode from QR/URL payloads */
export const normalizeScannedBarcode = (rawCode: string): string => {
  let query = String(rawCode ?? '')
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .trim();
  if (!query) return '';

  if (query.startsWith('{') && query.endsWith('}')) {
    try {
      const parsed = JSON.parse(query);
      const extracted = parsed.barcode || parsed.sku || parsed.ean || parsed.upc || parsed.code || parsed.id || parsed.name;
      if (extracted) return String(extracted).trim();
    } catch {
      // fall through
    }
  }

  const prefixMatch = query.match(/^(?:ITEM|BARCODE|SKU|CODE)\s*[:=]\s*([^\s|;]+)/i);
  if (prefixMatch?.[1]) {
    return prefixMatch[1].trim();
  }

  if (/^https?:\/\//i.test(query)) {
    try {
      const u = new URL(query);
      const paramCode =
        u.searchParams.get('barcode') ||
        u.searchParams.get('sku') ||
        u.searchParams.get('code') ||
        u.searchParams.get('ean') ||
        u.searchParams.get('upc') ||
        u.searchParams.get('id');
      if (paramCode) return paramCode.trim();
      const segs = u.pathname.split('/').filter(Boolean);
      const lastSeg = segs[segs.length - 1];
      if (lastSeg && lastSeg.length >= 3) return lastSeg.trim();
    } catch {
      // fall through
    }
  }

  const firstLine = query.split(/\s{2,}|\r?\n/)[0]?.trim();
  return firstLine || query;
};

/** Match a scanned barcode/QR payload or typed SKU back to a Product */
export const findProductByScan = (products: Product[], rawCode: string): Product | undefined => {
  const candidate = normalizeScannedBarcode(rawCode);
  if (!candidate) return undefined;

  const upper = candidate.toUpperCase();
  const compact = upper.replace(/[\s-]+/g, '');
  const digitsOnly = compact.replace(/\D/g, '');
  const noLeadingZeros = compact.replace(/^0+/, '');
  const lower = candidate.toLowerCase();

  const codeMatches = (value: unknown) => {
    const clean = String(value ?? '').replace(/[\x00-\x1F\x7F]+/g, '').trim().toUpperCase();
    if (!clean) return false;
    if (clean === upper) return true;
    const cleanCompact = clean.replace(/[\s-]+/g, '');
    if (cleanCompact === compact) return true;
    if (noLeadingZeros && cleanCompact.replace(/^0+/, '') === noLeadingZeros && noLeadingZeros.length >= 5) {
      return true;
    }
    if (
      /^\d{12}$/.test(compact) &&
      /^\d{13}$/.test(cleanCompact) &&
      cleanCompact.slice(0, 12) === compact
    ) {
      return true;
    }
    if (
      /^\d{13}$/.test(compact) &&
      /^\d{12}$/.test(cleanCompact) &&
      compact.slice(0, 12) === cleanCompact
    ) {
      return true;
    }
    if (
      /^\d{11}$/.test(compact) &&
      /^\d{12}$/.test(cleanCompact) &&
      cleanCompact.slice(0, 11) === compact
    ) {
      return true;
    }
    if (digitsOnly.length >= 8 && /^\d{8,14}$/.test(cleanCompact) && digitsOnly.includes(cleanCompact)) {
      return true;
    }
    return false;
  };

  // 1. Exact/normalized saved primary barcode match
  const bySavedBarcode = products.find((p) => codeMatches(p.barcode));
  if (bySavedBarcode) return bySavedBarcode;

  // 2. Additional barcodes assigned to the product
  const byAdditionalBarcode = products.find(
    (p) => Array.isArray(p.additionalBarcodes) && p.additionalBarcodes.some((bc) => codeMatches(bc))
  );
  if (byAdditionalBarcode) return byAdditionalBarcode;

  // 3. SKU code match
  const bySku = products.find((p) => codeMatches(p.sku));
  if (bySku) return bySku;

  // 4. Deterministic generated fallback barcode match
  const byGeneratedBarcode = products.find((p) => codeMatches(getProductBarcode(p)));
  if (byGeneratedBarcode) return byGeneratedBarcode;

  // 5. Exact product ID match
  const byId = products.find((p) => p.id && String(p.id).toUpperCase() === upper);
  if (byId) return byId;

  // 6. Exact alias match
  const byAlias = products.find((p) => codeMatches(p.alias));
  if (byAlias) return byAlias;

  // 7. Exact name match (case-insensitive)
  const byExactName = products.find((p) => String(p.name ?? '').trim().toLowerCase() === lower);
  if (byExactName) return byExactName;

  // 8. Exact HSN match only if unique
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
