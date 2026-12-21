import {
  AztecCodeReader,
  BarcodeFormat,
  BinaryBitmap,
  DataMatrixReader,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatOneDReader,
  PDF417Reader,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import zxingReaderWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

let wasmPrepared = false;
let wasmDisabled = false;

function ensureWasmConfigured() {
  if (wasmPrepared || wasmDisabled) return;
  wasmPrepared = true;
  try {
    prepareZXingModule({
      overrides: {
        locateFile: (filePath: string, prefix: string) =>
          filePath.endsWith('.wasm') ? zxingReaderWasmUrl : `${prefix}${filePath}`,
      },
    });
  } catch {
    wasmDisabled = true;
  }
}

const WASM_LIVE_OPTIONS: ReaderOptions = {
  formats: [],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  minLineCount: 1,
  maxNumberOfSymbols: 1,
};

const WASM_PHOTO_OPTIONS: ReaderOptions = {
  formats: [],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  minLineCount: 1,
  maxNumberOfSymbols: 1,
};

const ONE_D_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.UPC_EAN_EXTENSION,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.CODABAR,
  BarcodeFormat.ITF,
  BarcodeFormat.RSS_14,
];

const NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'codabar',
  'itf',
  'qr_code',
  'data_matrix',
  'pdf417',
  'aztec',
];

let cachedNativeDetector: any | null | undefined = undefined;

interface DecoderBundle {
  oneDHints: Map<DecodeHintType, unknown>;
  twoDHints: Map<DecodeHintType, unknown>;
  oneD: MultiFormatOneDReader;
  qr: QRCodeReader;
  dataMatrix: DataMatrixReader;
  pdf417: PDF417Reader;
  aztec: AztecCodeReader;
}

let sharedFastBundle: DecoderBundle | null = null;
let sharedHardBundle: DecoderBundle | null = null;

function createBundle(tryHarder: boolean): DecoderBundle {
  const oneDHints = new Map<DecodeHintType, unknown>();
  oneDHints.set(DecodeHintType.POSSIBLE_FORMATS, ONE_D_FORMATS);
  oneDHints.set(DecodeHintType.TRY_HARDER, tryHarder);

  const twoDHints = new Map<DecodeHintType, unknown>();
  twoDHints.set(DecodeHintType.TRY_HARDER, tryHarder);

  return {
    oneDHints,
    twoDHints,
    oneD: new MultiFormatOneDReader(oneDHints),
    qr: new QRCodeReader(),
    dataMatrix: new DataMatrixReader(),
    pdf417: new PDF417Reader(),
    aztec: new AztecCodeReader(),
  };
}

function getBundle(tryHarder: boolean): DecoderBundle {
  if (tryHarder) {
    if (!sharedHardBundle) sharedHardBundle = createBundle(true);
    return sharedHardBundle;
  }
  if (!sharedFastBundle) sharedFastBundle = createBundle(false);
  return sharedFastBundle;
}

export function getNativeBarcodeDetector(): any | null {
  if (cachedNativeDetector !== undefined) return cachedNativeDetector;
  const Detector = (window as any).BarcodeDetector;
  if (!Detector) {
    cachedNativeDetector = null;
    return null;
  }
  try {
    cachedNativeDetector = new Detector({ formats: NATIVE_FORMATS });
  } catch {
    try {
      cachedNativeDetector = new Detector();
    } catch {
      cachedNativeDetector = null;
    }
  }
  return cachedNativeDetector;
}

export async function tryNativeDetect(source: ImageBitmap | HTMLVideoElement | HTMLCanvasElement): Promise<string | null> {
  const detector = getNativeBarcodeDetector();
  if (!detector) return null;
  try {
    const hits = await detector.detect(source);
    if (Array.isArray(hits) && hits.length > 0) {
      const raw = hits[0]?.rawValue;
      return raw ? String(raw).trim() : null;
    }
  } catch {
    // Ignore native detector frame errors
  }
  return null;
}

async function tryWasmReadImageData(imgData: ImageData, options: ReaderOptions = WASM_LIVE_OPTIONS): Promise<string | null> {
  if (wasmDisabled) return null;
  ensureWasmConfigured();
  try {
    const results = await readBarcodes(imgData, options);
    const hit = results?.find((r) => r.isValid && r.text?.trim()) || results?.[0];
    return hit?.text ? String(hit.text).trim() : null;
  } catch {
    return null;
  }
}

async function tryWasmReadBlob(file: Blob): Promise<string | null> {
  if (wasmDisabled) return null;
  ensureWasmConfigured();
  try {
    const results = await readBarcodes(file, WASM_PHOTO_OPTIONS);
    const hit = results?.find((r) => r.isValid && r.text?.trim()) || results?.[0];
    return hit?.text ? String(hit.text).trim() : null;
  } catch {
    return null;
  }
}

/** Convert RGBA ImageData into a white-composited 8-bit grayscale luminance buffer */
function extractLuminanceFromImageData(img: ImageData, contrastStretch = false): Uint8ClampedArray {
  const data = img.data;
  const len = img.width * img.height;
  const lum = new Uint8ClampedArray(len);

  let minVal = 255;
  let maxVal = 0;

  for (let i = 0, p = 0; i < len; i++, p += 4) {
    const a = data[p + 3];
    let y: number;
    if (a < 250) {
      const inv = 255 - a;
      const r = (data[p] * a + 255 * inv) / 255;
      const g = (data[p + 1] * a + 255 * inv) / 255;
      const b = (data[p + 2] * a + 255 * inv) / 255;
      y = (r * 306 + g * 601 + b * 117) >> 10;
    } else {
      y = (data[p] * 306 + data[p + 1] * 601 + data[p + 2] * 117) >> 10;
    }
    lum[i] = y;
    if (contrastStretch) {
      if (y < minVal) minVal = y;
      if (y > maxVal) maxVal = y;
    }
  }

  if (contrastStretch && maxVal - minVal > 18 && maxVal - minVal < 220) {
    const span = maxVal - minVal;
    for (let i = 0; i < len; i++) {
      lum[i] = Math.min(255, Math.max(0, Math.round(((lum[i] - minVal) * 255) / span)));
    }
  }

  return lum;
}

function tryReadersOnBitmap(bitmap: BinaryBitmap, bundle: DecoderBundle, oneDOnly: boolean): string | null {
  try {
    // Pass oneDHints explicitly so OneDReader enables TRY_HARDER + automatic 90deg rotation
    const res = bundle.oneD.decode(bitmap, bundle.oneDHints);
    const txt = res?.getText?.();
    if (txt) return String(txt).trim();
  } catch {
    // not 1D
  } finally {
    bundle.oneD.reset();
  }

  if (oneDOnly) return null;

  try {
    const res = bundle.qr.decode(bitmap, bundle.twoDHints);
    const txt = res?.getText?.();
    if (txt) return String(txt).trim();
  } catch {
    // not QR
  } finally {
    bundle.qr.reset();
  }

  try {
    const res = bundle.dataMatrix.decode(bitmap, bundle.twoDHints);
    const txt = res?.getText?.();
    if (txt) return String(txt).trim();
  } catch {
    // not DataMatrix
  } finally {
    bundle.dataMatrix.reset();
  }

  try {
    const res = bundle.pdf417.decode(bitmap, bundle.twoDHints);
    const txt = res?.getText?.();
    if (txt) return String(txt).trim();
  } catch {
    // not PDF417
  } finally {
    bundle.pdf417.reset();
  }

  try {
    const res = bundle.aztec.decode(bitmap, bundle.twoDHints);
    const txt = res?.getText?.();
    if (txt) return String(txt).trim();
  } catch {
    // not Aztec
  } finally {
    bundle.aztec.reset();
  }

  return null;
}

function decodeLuminanceWithBundle(
  lum: Uint8ClampedArray,
  w: number,
  h: number,
  bundle: DecoderBundle,
  includeInverted: boolean,
  oneDOnly: boolean
): string | null {
  const source = new RGBLuminanceSource(lum, w, h);

  const hitGlobal = tryReadersOnBitmap(new BinaryBitmap(new GlobalHistogramBinarizer(source)), bundle, oneDOnly);
  if (hitGlobal) return hitGlobal;

  const hitHybrid = tryReadersOnBitmap(new BinaryBitmap(new HybridBinarizer(source)), bundle, oneDOnly);
  if (hitHybrid) return hitHybrid;

  if (includeInverted) {
    const invSource = source.invert();
    const hitInvHybrid = tryReadersOnBitmap(new BinaryBitmap(new HybridBinarizer(invSource)), bundle, oneDOnly);
    if (hitInvHybrid) return hitInvHybrid;

    const hitInvGlobal = tryReadersOnBitmap(new BinaryBitmap(new GlobalHistogramBinarizer(invSource)), bundle, oneDOnly);
    if (hitInvGlobal) return hitInvGlobal;
  }

  return null;
}

/** Decode any canvas using C++ WASM + TRY_HARDER JS fallback */
export async function decodeCanvasMultiPass(
  canvas: HTMLCanvasElement,
  options?: { tryHarder?: boolean; includeInverted?: boolean; includeContrastStretch?: boolean; oneDOnly?: boolean }
): Promise<string | null> {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 8 || h < 8) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const imgData = ctx.getImageData(0, 0, w, h);

  // Primary: C++ ZXing WASM engine (decodes 1D/2D at arbitrary angle, dim light, screen glare)
  const wasmHit = await tryWasmReadImageData(imgData, WASM_LIVE_OPTIONS);
  if (wasmHit) return wasmHit;

  // Fallback: Pure-JS ZXing with explicit TRY_HARDER + GlobalHistogram + Hybrid + Contrast stretch
  const tryHarder = options?.tryHarder ?? true;
  const includeInverted = options?.includeInverted ?? true;
  const includeContrastStretch = options?.includeContrastStretch ?? true;
  const oneDOnly = options?.oneDOnly ?? false;
  const bundle = getBundle(tryHarder);

  const lum = extractLuminanceFromImageData(imgData, false);
  const hit = decodeLuminanceWithBundle(lum, w, h, bundle, includeInverted, oneDOnly);
  if (hit) return hit;

  if (includeContrastStretch) {
    const stretched = extractLuminanceFromImageData(imgData, true);
    const hitStretched = decodeLuminanceWithBundle(stretched, w, h, bundle, includeInverted, oneDOnly);
    if (hitStretched) return hitStretched;
  }

  return null;
}

export interface LiveDecodeBuffers {
  bandCanvas: HTMLCanvasElement;
  zoomCanvas: HTMLCanvasElement;
  fullCanvas: HTMLCanvasElement;
  frameCounter: number;
}

export function createLiveDecodeBuffers(): LiveDecodeBuffers {
  ensureWasmConfigured();
  return {
    bandCanvas: document.createElement('canvas'),
    zoomCanvas: document.createElement('canvas'),
    fullCanvas: document.createElement('canvas'),
    frameCounter: 0,
  };
}

/** Fast multi-engine decoder for live HTMLVideoElement frames at full camera resolution */
export async function decodeLiveVideoFrame(
  video: HTMLVideoElement,
  buffers: LiveDecodeBuffers,
  digitalZoom = false
): Promise<string | null> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return null;

  buffers.frameCounter += 1;
  const cycle = buffers.frameCounter;

  // 1. Hardware BarcodeDetector directly on video stream (zero-copy when supported)
  const nativeHit = await tryNativeDetect(video);
  if (nativeHit) return nativeHit;

  // 2. Center zoom or full-width laser zone with C++ ZXing-WASM + JS fallback
  const maxWidth = 1440;
  if (digitalZoom || cycle % 2 === 1) {
    const cropFracW = digitalZoom ? 0.56 : 0.86;
    const cropFracH = digitalZoom ? 0.44 : 0.58;
    const sx = Math.floor(vw * ((1 - cropFracW) / 2));
    const sy = Math.floor(vh * ((1 - cropFracH) / 2));
    const sw = Math.max(80, Math.floor(vw * cropFracW));
    const sh = Math.max(60, Math.floor(vh * cropFracH));
    const targetW = digitalZoom ? Math.min(1200, Math.round(sw * 1.6)) : Math.min(maxWidth, sw);
    const targetH = Math.round((sh / sw) * targetW);

    const bandCanvas = buffers.bandCanvas;
    if (bandCanvas.width !== targetW || bandCanvas.height !== targetH) {
      bandCanvas.width = targetW;
      bandCanvas.height = targetH;
    }
    const bCtx = bandCanvas.getContext('2d', { willReadFrequently: true });
    if (bCtx) {
      bCtx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
      const hit = await decodeCanvasMultiPass(bandCanvas, {
        tryHarder: true,
        includeInverted: cycle % 3 === 0,
        includeContrastStretch: true,
      });
      if (hit) return hit;
    }
  }

  // 3. Alternating full-frame scan (catches barcodes & QR held anywhere in frame)
  if (cycle % 2 === 0 || !digitalZoom) {
    const scale = Math.min(1, maxWidth / vw);
    const fw = Math.round(vw * scale);
    const fh = Math.round(vh * scale);
    const fullCanvas = buffers.fullCanvas;
    if (fullCanvas.width !== fw || fullCanvas.height !== fh) {
      fullCanvas.width = fw;
      fullCanvas.height = fh;
    }
    const fCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
    if (fCtx) {
      fCtx.drawImage(video, 0, 0, fw, fh);
      const fullHit = await decodeCanvasMultiPass(fullCanvas, {
        tryHarder: true,
        includeInverted: true,
        includeContrastStretch: true,
      });
      if (fullHit) return fullHit;
    }
  }

  return null;
}

/** Robust multi-engine photo / uploaded image barcode & QR decoder */
export async function decodeImageFileMultiPass(file: File): Promise<string | null> {
  // 1. Direct C++ ZXing WASM decode on raw uploaded file (handles EXIF orientation & full resolution)
  const rawWasmHit = await tryWasmReadBlob(file);
  if (rawWasmHit) return rawWasmHit;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }

  try {
    // 2. Native BarcodeDetector on raw bitmap
    const rawNative = await tryNativeDetect(bitmap);
    if (rawNative) return rawNative;

    const renderVariant = (maxDim: number, rotateDeg: 0 | 90, centerCropRatio?: number): HTMLCanvasElement | null => {
      if (!bitmap) return null;
      const srcX = centerCropRatio ? Math.floor(bitmap.width * ((1 - centerCropRatio) / 2)) : 0;
      const srcY = centerCropRatio ? Math.floor(bitmap.height * ((1 - centerCropRatio) / 2)) : 0;
      const srcW = centerCropRatio ? Math.max(32, Math.floor(bitmap.width * centerCropRatio)) : bitmap.width;
      const srcH = centerCropRatio ? Math.max(32, Math.floor(bitmap.height * centerCropRatio)) : bitmap.height;

      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const w = Math.max(16, Math.round(srcW * scale));
      const h = Math.max(16, Math.round(srcH * scale));
      const pad = Math.max(36, Math.round(Math.max(w, h) * 0.08));

      const canvas = document.createElement('canvas');
      if (rotateDeg === 90) {
        canvas.width = h + pad * 2;
        canvas.height = w + pad * 2;
      } else {
        canvas.width = w + pad * 2;
        canvas.height = h + pad * 2;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (rotateDeg === 90) {
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(bitmap, srcX, srcY, srcW, srcH, -w / 2, -h / 2, w, h);
        ctx.restore();
      } else {
        ctx.drawImage(bitmap, srcX, srcY, srcW, srcH, pad, pad, w, h);
      }
      return canvas;
    };

    const variants: Array<() => HTMLCanvasElement | null> = [
      () => renderVariant(1600, 0),
      () => renderVariant(1400, 0, 0.55),
      () => renderVariant(1600, 90),
      () => renderVariant(1200, 90, 0.55),
      () => renderVariant(900, 0),
    ];

    for (const makeCanvas of variants) {
      const c = makeCanvas();
      if (!c) continue;
      const nativeHit = await tryNativeDetect(c);
      if (nativeHit) return nativeHit;
      const decoded = await decodeCanvasMultiPass(c, {
        tryHarder: true,
        includeInverted: true,
        includeContrastStretch: true,
      });
      if (decoded) return decoded;
    }

    return null;
  } finally {
    bitmap.close?.();
  }
}
