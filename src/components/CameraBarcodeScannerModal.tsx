import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Camera,
  ScanLine,
  Keyboard,
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  RefreshCw,
  Upload,
  Link2,
  Plus,
  Search,
  Package,
  ShoppingBag,
  Sparkles,
  Flashlight,
  ExternalLink,
  ZoomIn,
} from 'lucide-react';
import { Product } from '../types';
import { formatCurrency } from '../lib/utils';
import {
  findProductByScan,
  getProductBarcode,
  normalizeScannedBarcode,
  playScanBeep,
} from '../lib/barcodeUtils';
import {
  createLiveDecodeBuffers,
  decodeImageFileMultiPass,
  decodeLiveVideoFrame,
} from '../lib/barcodeDecoder';

interface CameraBarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (code: string) => boolean; // returns true if matched a product
  products?: Product[];
  currencySymbol?: string;
  initialUnmatchedCode?: string | null;
  onLinkBarcode?: (product: Product, barcode: string) => Promise<void>;
  onCreateProductWithBarcode?: (input: {
    name: string;
    barcode: string;
    salesPrice: number;
    purchasePrice: number;
    gstRate: number;
    unit: string;
  }) => Promise<void>;
  title?: string;
}

interface ScannedBasketItem {
  id: string;
  name: string;
  code: string;
  price: number;
  unit: string;
  qty: number;
}

const isInsideIframe = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** Optional non-blocking online retail barcode name lookup for brand-new EAN/UPC packets */
const lookupRetailProductName = async (code: string): Promise<string | null> => {
  const digits = code.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 14) return null;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(digits)}.json?fields=product_name,brands,quantity`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.status === 1 && data?.product?.product_name) {
      const parts = [
        data.product.brands ? String(data.product.brands).split(',')[0].trim() : '',
        String(data.product.product_name).trim(),
        data.product.quantity ? String(data.product.quantity).trim() : '',
      ].filter(Boolean);
      return parts.join(' ').slice(0, 80);
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
};

export default function CameraBarcodeScannerModal({
  isOpen,
  onClose,
  onScan,
  products = [],
  currencySymbol = '₹',
  initialUnmatchedCode = null,
  onLinkBarcode,
  onCreateProductWithBarcode,
  title = 'POS Barcode / QR Scanner',
}: CameraBarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const requestedCameraIdRef = useRef<string>('');

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  // Default false ("Instant Show" mode): scan -> beep -> closes & highlights item straight in bill!
  const [continuousMode, setContinuousMode] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{ ok: boolean; code: string; msg: string; sub?: string } | null>(null);
  const [scannedBasket, setScannedBasket] = useState<ScannedBasketItem[]>([]);
  const [sessionNonce, setSessionNonce] = useState(0);
  const [scanningFile, setScanningFile] = useState(false);
  const [availableCameras, setAvailableCameras] = useState<{ id: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [digitalZoom, setDigitalZoom] = useState(false);
  const [showStockBrowse, setShowStockBrowse] = useState(false);
  const digitalZoomRef = useRef(false);
  useEffect(() => {
    digitalZoomRef.current = digitalZoom;
  }, [digitalZoom]);

  // Quick-assign / Quick-create state when scanned barcode isn't linked to any stock item yet
  const [unmatchedCode, setUnmatchedCode] = useState<string | null>(null);
  const [detectedOnlineName, setDetectedOnlineName] = useState<string | null>(null);
  const [assignTab, setAssignTab] = useState<'LINK' | 'CREATE'>('LINK');
  const [linkSearch, setLinkSearch] = useState('');
  const [savingAction, setSavingAction] = useState(false);
  const [quickItem, setQuickItem] = useState({
    name: '',
    salesPrice: '',
    gstRate: '18',
    unit: 'Pcs',
  });

  const onScanRef = useRef(onScan);
  const continuousRef = useRef(continuousMode);
  const onCloseRef = useRef(onClose);
  const productsRef = useRef<Product[]>(products);
  const unmatchedCodeRef = useRef<string | null>(unmatchedCode);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    continuousRef.current = continuousMode;
  }, [continuousMode]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  useEffect(() => {
    unmatchedCodeRef.current = unmatchedCode;
  }, [unmatchedCode]);

  const stopMediaStream = (stream: MediaStream | null) => {
    if (!stream) return;
    try {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
    } catch {
      // ignore
    }
    if (videoRef.current && videoRef.current.srcObject === stream) {
      videoRef.current.srcObject = null;
    }
  };

  const triggerRetailLookup = (cleanCode: string) => {
    setDetectedOnlineName(null);
    lookupRetailProductName(cleanCode).then((foundName) => {
      if (!foundName) return;
      if (unmatchedCodeRef.current !== cleanCode) return;
      setDetectedOnlineName(foundName);
      setQuickItem((prev) => (prev.name.trim() ? prev : { ...prev, name: foundName }));
    });
  };

  useEffect(() => {
    if (isOpen && initialUnmatchedCode) {
      const clean = normalizeScannedBarcode(initialUnmatchedCode);
      if (clean) {
        setUnmatchedCode(clean);
        setAssignTab(productsRef.current.length > 0 ? 'LINK' : 'CREATE');
        setLinkSearch('');
        setLastFeedback({
          ok: false,
          code: clean,
          msg: `Barcode "${clean}" is not linked to any stock item yet`,
          sub: 'Select a stock item below to link it in 1 click, or create a new item.',
        });
        triggerRetailLookup(clean);
      }
    }
  }, [isOpen, initialUnmatchedCode]);

  const handleScanOutcome = (rawText: string) => {
    const clean = normalizeScannedBarcode(rawText) || rawText.trim();
    if (!clean) return false;

    const liveProducts = productsRef.current || [];
    const previewMatched = findProductByScan(liveProducts, clean);
    const matched = onScanRef.current(clean);
    playScanBeep(matched);
    try {
      navigator.vibrate?.(matched ? 60 : [40, 40, 40]);
    } catch {
      // ignore vibration errors
    }

    if (matched) {
      setUnmatchedCode(null);
      setDetectedOnlineName(null);
      setShowStockBrowse(false);
      const itemName = previewMatched?.name || clean;
      const itemPrice = Number(previewMatched?.salesPrice) || 0;
      const itemUnit = previewMatched?.unit || 'Pcs';
      const itemId = previewMatched?.id || clean;

      setScannedBasket((prev) => {
        const idx = prev.findIndex((i) => i.id === itemId);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], qty: updated[idx].qty + 1 };
          return updated;
        }
        return [{ id: itemId, name: itemName, code: clean, price: itemPrice, unit: itemUnit, qty: 1 }, ...prev];
      });

      setLastFeedback({
        ok: true,
        code: clean,
        msg: `${itemName} — Added to bill!`,
        sub: `Code: ${clean} · ${formatCurrency(itemPrice, currencySymbol)} / ${itemUnit}`,
      });

      if (!continuousRef.current) {
        window.setTimeout(() => {
          onCloseRef.current();
        }, 240);
      }
    } else {
      setUnmatchedCode(clean);
      setAssignTab(liveProducts.length > 0 ? 'LINK' : 'CREATE');
      setLinkSearch('');
      setLastFeedback({
        ok: false,
        code: clean,
        msg: `Barcode "${clean}" is not linked to any stock item yet`,
        sub:
          liveProducts.length > 0
            ? `Choose from ${liveProducts.length} stock items below and tap "Link & Add" — future scans will add it automatically.`
            : 'No stock items saved yet — use "New Item" to add one right away.',
      });
      triggerRetailLookup(clean);
    }
    return matched;
  };

  useEffect(() => {
    if (!isOpen) {
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      setCameraActive(false);
      setLastFeedback(null);
      setCameraError(null);
      setManualCode('');
      setUnmatchedCode(null);
      setDetectedOnlineName(null);
      setLinkSearch('');
      setScannedBasket([]);
      setShowStockBrowse(false);
      setTorchSupported(false);
      setTorchOn(false);
      requestedCameraIdRef.current = '';
      return;
    }

    let cancelled = false;
    let decodeTimer: number | null = null;
    let activeStream: MediaStream | null = null;
    const decodeBuffers = createLiveDecodeBuffers();

    const handleDecoded = (decodedText: string) => {
      if (cancelled) return;
      const now = Date.now();
      const clean = normalizeScannedBarcode(decodedText) || decodedText.trim();
      if (!clean) return;

      if (unmatchedCodeRef.current && unmatchedCodeRef.current === clean) {
        return;
      }

      if (lastScanRef.current.code === clean && now - lastScanRef.current.time < 1600) {
        return;
      }
      lastScanRef.current = { code: clean, time: now };
      handleScanOutcome(clean);
    };

    const scheduleNextDecode = () => {
      if (cancelled) return;
      decodeTimer = window.setTimeout(runDecodeCycle, 110);
    };

    const runDecodeCycle = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && !video.paused) {
        try {
          const decoded = await decodeLiveVideoFrame(video, decodeBuffers, digitalZoomRef.current);
          if (decoded && !cancelled) {
            handleDecoded(decoded);
          }
        } catch {
          // Ignore single frame errors
        }
      }
      scheduleNextDecode();
    };

    const startDirectCamera = async () => {
      setCameraError(null);
      setCameraActive(false);
      setTorchSupported(false);
      setTorchOn(false);

      if (streamRef.current) {
        stopMediaStream(streamRef.current);
        streamRef.current = null;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            'Live camera API is not available in this browser or HTTP preview. Use "Take Photo" or "Upload Image" below.'
          );
        }
        return;
      }

      const openStreamWithFallback = async (): Promise<MediaStream> => {
        const chosenId = requestedCameraIdRef.current;
        if (chosenId) {
          try {
            return await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: chosenId },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
              },
              audio: false,
            });
          } catch {
            // Fall through to generic constraints
          }
        }

        try {
          return await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch (err: any) {
          const msg = String(err?.name || err?.message || '').toLowerCase();
          if (msg.includes('notallowed') || msg.includes('permission') || msg.includes('denied')) {
            throw err;
          }
          // Fallback without resolution or facingMode constraints
          return await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
      };

      try {
        activeStream = await openStreamWithFallback();
        if (cancelled) {
          stopMediaStream(activeStream);
          return;
        }
        streamRef.current = activeStream;

        const video = videoRef.current;
        if (video) {
          video.srcObject = activeStream;
          await video.play().catch(() => {});
        }

        const track = activeStream.getVideoTracks()[0];
        if (track) {
          const settings = track.getSettings?.();
          if (settings?.deviceId) {
            setSelectedCameraId(settings.deviceId);
          }
          const caps = (track.getCapabilities?.() || {}) as Record<string, any>;
          if (caps.torch) {
            setTorchSupported(true);
          }
          // Request continuous autofocus when hardware supports it (crucial for close-up barcodes)
          try {
            if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
              await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] });
            }
          } catch {
            // Ignore unsupported focus constraints
          }
        }

        // Populate camera dropdown safely WITHOUT triggering a second getUserMedia lock
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          if (!cancelled) {
            const videoInputs = devices
              .filter((d) => d.kind === 'videoinput')
              .map((d, idx) => ({ id: d.deviceId, label: d.label || `Camera ${idx + 1}` }));
            setAvailableCameras(videoInputs);
          }
        } catch {
          // Ignore enumerate errors
        }

        if (!cancelled) {
          setCameraActive(true);
          scheduleNextDecode();
        }
      } catch (err: any) {
        if (cancelled) return;
        stopMediaStream(activeStream);
        streamRef.current = null;
        setCameraActive(false);

        const rawMsg = String(err?.name || err?.message || err || '');
        const lower = rawMsg.toLowerCase();
        const inFrame = isInsideIframe();

        if (lower.includes('notallowed') || lower.includes('permission') || lower.includes('denied')) {
          setCameraError(
            inFrame
              ? 'Live camera is blocked in the preview frame. Use "Open Full Tab" below to open in a new tab, or scan using "Take Photo" / "Upload Image".'
              : 'Camera permission is blocked. Allow Camera access from the address bar lock icon and tap "Retry Camera".'
          );
        } else if (lower.includes('notfound') || lower.includes('devicesnotfound')) {
          setCameraError('No camera was found on this device. Use a USB scanner, "Upload Image", or manual entry.');
        } else if (lower.includes('notreadable') || lower.includes('in use') || lower.includes('trackstart')) {
          setCameraError('The camera is in use by another app or tab. Close it and tap "Retry Camera".');
        } else {
          setCameraError('Could not start the live camera. Tap "Retry Camera" or use "Take Photo" / "Upload Image".');
        }
      }
    };

    const bootTimer = window.setTimeout(startDirectCamera, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
      if (decodeTimer !== null) window.clearTimeout(decodeTimer);
      stopMediaStream(streamRef.current || activeStream);
      streamRef.current = null;
    };
  }, [isOpen, sessionNonce]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleCameraSwitch = (camId: string) => {
    setSelectedCameraId(camId);
    requestedCameraIdRef.current = camId;
    setSessionNonce((n) => n + 1);
  };

  const handleFileScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
    if (!file) return;

    setScanningFile(true);
    try {
      const decodedText = await decodeImageFileMultiPass(file);
      const clean = normalizeScannedBarcode(decodedText || '') || (decodedText || '').trim();
      if (clean) {
        handleScanOutcome(clean);
      } else {
        playScanBeep(false);
        setLastFeedback({
          ok: false,
          code: '',
          msg: 'No clear barcode/QR code found in the photo. Capture the barcode close-up and sharply in good light.',
        });
      }
    } catch {
      playScanBeep(false);
      setLastFeedback({
        ok: false,
        code: '',
        msg: 'No clear barcode/QR code found in the photo. Capture the barcode close-up and sharply in good light.',
      });
    } finally {
      setScanningFile(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeScannedBarcode(manualCode) || manualCode.trim();
    if (!clean) return;
    const matched = handleScanOutcome(clean);
    if (matched) setManualCode('');
  };

  const filteredLinkProducts = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    const list = q
      ? products.filter((p) => {
          const autoBc = getProductBarcode(p).toLowerCase();
          return (
            p.name.toLowerCase().includes(q) ||
            String(p.hsnCode || '').toLowerCase().includes(q) ||
            String(p.barcode || '').toLowerCase().includes(q) ||
            autoBc.includes(q)
          );
        })
      : products;
    return list.slice(0, 40);
  }, [products, linkSearch]);

  const handleAssignToExisting = async (product: Product) => {
    if (!unmatchedCode || !onLinkBarcode) return;
    setSavingAction(true);
    try {
      await onLinkBarcode(product, unmatchedCode);
      setScannedBasket((prev) => {
        const idx = prev.findIndex((i) => i.id === (product.id || unmatchedCode));
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], qty: updated[idx].qty + 1 };
          return updated;
        }
        return [
          {
            id: product.id || unmatchedCode,
            name: product.name,
            code: unmatchedCode,
            price: Number(product.salesPrice) || 0,
            unit: product.unit || 'Pcs',
            qty: 1,
          },
          ...prev,
        ];
      });
      setLastFeedback({
        ok: true,
        code: unmatchedCode,
        msg: `Linked "${unmatchedCode}" → ${product.name}`,
        sub: 'Added to bill — future scans of this barcode will add it automatically.',
      });
      setUnmatchedCode(null);
      setDetectedOnlineName(null);
      if (!continuousRef.current) onCloseRef.current();
    } finally {
      setSavingAction(false);
    }
  };

  const handleCreateQuickItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unmatchedCode || !onCreateProductWithBarcode || !quickItem.name.trim()) return;
    setSavingAction(true);
    try {
      const price = Number(quickItem.salesPrice) || 0;
      const itemName = quickItem.name.trim();
      await onCreateProductWithBarcode({
        name: itemName,
        barcode: unmatchedCode,
        salesPrice: price,
        purchasePrice: price,
        gstRate: Number(quickItem.gstRate) || 0,
        unit: quickItem.unit || 'Pcs',
      });
      setScannedBasket((prev) => [
        { id: unmatchedCode, name: itemName, code: unmatchedCode, price, unit: quickItem.unit || 'Pcs', qty: 1 },
        ...prev,
      ]);
      setLastFeedback({
        ok: true,
        code: unmatchedCode,
        msg: `Created "${itemName}" (${unmatchedCode}) & added to bill!`,
      });
      setQuickItem({ name: '', salesPrice: '', gstRate: '18', unit: 'Pcs' });
      setUnmatchedCode(null);
      setDetectedOnlineName(null);
      if (!continuousRef.current) onCloseRef.current();
    } finally {
      setSavingAction(false);
    }
  };

  if (!isOpen) return null;

  const isLinkingMode = Boolean(unmatchedCode && (onLinkBarcode || onCreateProductWithBarcode));
  const basketTotal = scannedBasket.reduce((s, item) => s + item.price * item.qty, 0);
  const basketQtyCount = scannedBasket.reduce((s, item) => s + item.qty, 0);
  const inFrame = isInsideIframe();

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-3 sm:p-4" data-global-modal="true">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden font-sans">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileScan}
          className="hidden"
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileScan}
          className="hidden"
        />

        {/* Header */}
        <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-4 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ScanLine size={18} className="text-amber-300 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold truncate">{title}</h3>
              <p className="text-[10px] text-sky-200 font-medium">
                {products.length} stock items ready {basketQtyCount > 0 ? `· ${basketQtyCount} scanned (${formatCurrency(basketTotal, currencySymbol)})` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {products.length > 0 && !isLinkingMode && (
              <button
                type="button"
                onClick={() => setShowStockBrowse((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                  showStockBrowse
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/15 hover:bg-white/25 text-white border-white/20'
                }`}
              >
                <Package size={12} />
                <span>Stock ({products.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          {/* Last scan feedback banner */}
          {lastFeedback && (
            <div
              className={`px-3 py-2.5 rounded-xl text-xs flex items-start gap-2 ${
                lastFeedback.ok
                  ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                  : 'bg-amber-50 text-amber-950 border border-amber-300'
              }`}
            >
              {lastFeedback.ok ? (
                <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertCircle size={16} className="shrink-0 mt-0.5 text-amber-600" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-extrabold leading-snug break-words">{lastFeedback.msg}</div>
                {lastFeedback.sub && (
                  <div className="text-[11px] font-medium opacity-90 mt-0.5 leading-snug">{lastFeedback.sub}</div>
                )}
              </div>
              {unmatchedCode && (
                <button
                  type="button"
                  onClick={() => {
                    setUnmatchedCode(null);
                    setDetectedOnlineName(null);
                    setLastFeedback(null);
                  }}
                  className="text-[10px] font-bold px-2 py-0.5 rounded bg-white/80 border border-amber-300 text-amber-900 hover:bg-white shrink-0 cursor-pointer"
                >
                  Scan Next
                </button>
              )}
            </div>
          )}

          {/* Unmatched Barcode Instant Link / Create Panel */}
          {isLinkingMode && unmatchedCode && (
            <div className="bg-slate-50 border-2 border-amber-400 rounded-xl p-3 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[#0f2942] truncate">
                  Scanned Code: <span className="font-mono text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">{unmatchedCode}</span>
                </div>
                <div className="flex gap-1 shrink-0">
                  {onLinkBarcode && (
                    <button
                      type="button"
                      onClick={() => setAssignTab('LINK')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        assignTab === 'LINK' ? 'bg-[#0f2942] text-amber-300' : 'bg-white text-slate-700 border border-slate-200'
                      }`}
                    >
                      <Link2 size={11} /> Link Item ({products.length})
                    </button>
                  )}
                  {onCreateProductWithBarcode && (
                    <button
                      type="button"
                      onClick={() => setAssignTab('CREATE')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        assignTab === 'CREATE' ? 'bg-[#0f2942] text-amber-300' : 'bg-white text-slate-700 border border-slate-200'
                      }`}
                    >
                      <Plus size={11} /> New Item
                    </button>
                  )}
                </div>
              </div>

              {detectedOnlineName && (
                <div className="px-2.5 py-1.5 bg-sky-50 border border-sky-200 rounded-lg flex items-center justify-between gap-2 text-[11px] text-sky-900">
                  <span className="flex items-center gap-1.5 font-semibold truncate">
                    <Sparkles size={12} className="text-sky-600 shrink-0" />
                    <span className="truncate">Pack detected: <strong>{detectedOnlineName}</strong></span>
                  </span>
                  {assignTab !== 'CREATE' && onCreateProductWithBarcode && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickItem((q) => ({ ...q, name: detectedOnlineName }));
                        setAssignTab('CREATE');
                      }}
                      className="px-2 py-0.5 bg-[#0f2942] text-amber-300 rounded font-bold text-[10px] shrink-0 cursor-pointer"
                    >
                      Use &amp; Add
                    </button>
                  )}
                </div>
              )}

              {assignTab === 'LINK' && onLinkBarcode && (
                <div className="space-y-2">
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={linkSearch}
                      onChange={(e) => setLinkSearch(e.target.value)}
                      placeholder="Search stock item (name, HSN, barcode)..."
                      className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg">
                    {filteredLinkProducts.map((p) => {
                      const effBarcode = p.barcode?.trim() || getProductBarcode(p);
                      const isCustomBarcode = Boolean(p.barcode?.trim());
                      return (
                        <button
                          key={p.id || p.name}
                          type="button"
                          disabled={savingAction}
                          onClick={() => handleAssignToExisting(p)}
                          className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">{p.name}</div>
                            <div className="text-[10px] text-slate-500 font-mono truncate">
                              {isCustomBarcode ? `Code: ${effBarcode}` : `Auto: ${effBarcode}`} · {formatCurrency(p.salesPrice || 0, currencySymbol)}
                            </div>
                          </div>
                          <span className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md text-[10px] font-bold shrink-0">
                            Link &amp; Add
                          </span>
                        </button>
                      );
                    })}
                    {filteredLinkProducts.length === 0 && (
                      <div className="py-4 px-3 text-center space-y-2">
                        <div className="text-[11px] text-slate-500">
                          {products.length === 0
                            ? 'No stock items exist in your company yet.'
                            : `No stock item found matching "${linkSearch}".`}
                        </div>
                        {onCreateProductWithBarcode && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuickItem((q) => ({ ...q, name: linkSearch.trim() || detectedOnlineName || '' }));
                              setAssignTab('CREATE');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 bg-[#0f2942] text-amber-300 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            <Plus size={12} /> Create New Stock Item
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {assignTab === 'CREATE' && onCreateProductWithBarcode && (
                <form onSubmit={handleCreateQuickItem} className="space-y-2">
                  <input
                    type="text"
                    required
                    value={quickItem.name}
                    onChange={(e) => setQuickItem((q) => ({ ...q, name: e.target.value }))}
                    placeholder="Stock Item Name * (e.g. Parle-G 100g)"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      step="any"
                      required
                      value={quickItem.salesPrice}
                      onChange={(e) => setQuickItem((q) => ({ ...q, salesPrice: e.target.value }))}
                      placeholder="Rate *"
                      className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono outline-none focus:border-blue-600"
                    />
                    <input
                      type="number"
                      step="any"
                      value={quickItem.gstRate}
                      onChange={(e) => setQuickItem((q) => ({ ...q, gstRate: e.target.value }))}
                      placeholder="GST %"
                      className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono outline-none focus:border-blue-600"
                    />
                    <input
                      type="text"
                      value={quickItem.unit}
                      onChange={(e) => setQuickItem((q) => ({ ...q, unit: e.target.value }))}
                      placeholder="Unit"
                      className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingAction}
                    className="w-full py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {savingAction ? 'Saving...' : 'Save Item with Barcode & Add to Bill'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Optional Direct Stock Browser */}
          {showStockBrowse && !isLinkingMode && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={linkSearch}
                  onChange={(e) => setLinkSearch(e.target.value)}
                  placeholder="Search stock item or barcode..."
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium outline-none focus:border-blue-600"
                />
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg">
                {filteredLinkProducts.map((p) => {
                  const effCode = getProductBarcode(p);
                  return (
                    <button
                      key={p.id || p.name}
                      type="button"
                      onClick={() => handleScanOutcome(effCode)}
                      className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{p.name}</div>
                        <div className="text-[10px] text-slate-500 font-mono truncate">
                          {p.barcode ? `Barcode: ${effCode}` : `Auto: ${effCode}`} · {formatCurrency(p.salesPrice || 0, currencySymbol)}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 bg-[#0f2942] text-amber-300 rounded-md text-[10px] font-bold shrink-0">
                        + Add
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live Mall Basket (visible in Multi-Item mode once items are scanned) */}
          {scannedBasket.length > 0 && !isLinkingMode && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-extrabold text-emerald-950">
                <span className="flex items-center gap-1.5">
                  <ShoppingBag size={14} className="text-emerald-700" />
                  Scanned Basket ({basketQtyCount} {basketQtyCount === 1 ? 'unit' : 'units'})
                </span>
                <span className="font-mono">{formatCurrency(basketTotal, currencySymbol)}</span>
              </div>
              <div className="max-h-28 overflow-y-auto divide-y divide-emerald-200/70 bg-white rounded-lg border border-emerald-200/80">
                {scannedBasket.map((item) => (
                  <div key={item.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{item.name}</div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {item.qty} × {formatCurrency(item.price, currencySymbol)}
                      </div>
                    </div>
                    <div className="font-mono font-extrabold text-emerald-800 shrink-0">
                      {formatCurrency(item.qty * item.price, currencySymbol)}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-extrabold cursor-pointer"
              >
                Done · View Bill ({basketQtyCount} Items)
              </button>
            </div>
          )}

          {/* Camera selector when multiple cameras exist */}
          {availableCameras.length > 1 && (
            <select
              value={selectedCameraId}
              onChange={(e) => handleCameraSwitch(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-blue-600"
            >
              {availableCameras.map((cam, idx) => (
                <option key={cam.id} value={cam.id}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          {/* Direct HD Camera Viewport with Mall Laser Guide */}
          <div
            className={`relative bg-slate-950 rounded-xl overflow-hidden flex items-center justify-center border border-slate-800 transition-all ${
              isLinkingMode ? 'h-[140px]' : 'h-[235px] sm:h-[255px]'
            }`}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover transition-transform duration-200 ${
                digitalZoom ? 'scale-[1.65]' : 'scale-100'
              }`}
            />

            {/* Mall Aim Frame & Laser Line Overlay (visual only; decoder reads full HD videoWidth x videoHeight) */}
            {cameraActive && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-[82%] max-w-[340px] h-[56%] relative border-2 border-emerald-400/80 rounded-lg shadow-[0_0_0_9999px_rgba(2,6,23,0.32)]">
                  <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-[2px] bg-rose-500/90 shadow-[0_0_8px_rgba(244,63,94,0.95)] animate-pulse" />
                </div>
              </div>
            )}

            {/* 1x / 2x Zoom toggle for small / distant barcodes */}
            {cameraActive && !cameraError && (
              <button
                type="button"
                onClick={() => setDigitalZoom((z) => !z)}
                className={`absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                  digitalZoom
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-slate-900/75 text-white border-white/25 hover:bg-slate-900'
                }`}
              >
                <ZoomIn size={12} />
                <span>{digitalZoom ? '2x Zoom' : '1x Zoom'}</span>
              </button>
            )}

            {/* Torch / Flash toggle when rear mobile camera supports it */}
            {cameraActive && torchSupported && (
              <button
                type="button"
                onClick={handleToggleTorch}
                className={`absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                  torchOn
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-slate-900/75 text-white border-white/25 hover:bg-slate-900'
                }`}
              >
                <Flashlight size={12} />
                <span>{torchOn ? 'Flash On' : 'Flash'}</span>
              </button>
            )}

            {!cameraActive && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-sky-200 text-xs gap-2 bg-slate-950">
                <Camera size={26} className="animate-pulse text-amber-300" />
                <span>Starting HD barcode scanner...</span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 bg-slate-900/95 p-4 flex flex-col items-center justify-center text-center gap-2.5 text-slate-200">
                <AlertCircle size={24} className="text-amber-400 shrink-0" />
                <p className="text-xs font-medium leading-relaxed">{cameraError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      requestedCameraIdRef.current = '';
                      setSessionNonce((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-lg text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    <span>Retry Camera</span>
                  </button>
                  {inFrame && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-[#0f2942] rounded-lg text-xs font-extrabold cursor-pointer"
                    >
                      <ExternalLink size={13} />
                      <span>Open Full Tab</span>
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>

          {cameraActive && !isLinkingMode && (
            <p className="text-[11px] text-center text-slate-500 font-medium">
              {continuousMode
                ? 'Continuous Multi-Scan ON — scan items one after another'
                : 'Align the barcode / QR with the red line — scanned items are added to the bill instantly'}
            </p>
          )}

          {/* Photo / Image scan buttons */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={scanningFile}
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <ImagePlus size={14} />
              <span>{scanningFile ? 'Scanning...' : 'Take Photo'}</span>
            </button>
            <button
              type="button"
              disabled={scanningFile}
              onClick={() => galleryInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-50 hover:bg-blue-100 text-[#0f2942] border border-blue-200 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Upload size={14} />
              <span>{scanningFile ? 'Scanning...' : 'Upload Image'}</span>
            </button>
          </div>

          {/* Continuous Mode Toggle */}
          <label className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer">
            <span>Continuous Multi-Scan (scan multiple items in a row)</span>
            <input
              type="checkbox"
              checked={continuousMode}
              onChange={(e) => setContinuousMode(e.target.checked)}
              className="rounded accent-[#0f2942]"
            />
          </label>

          {/* Manual / USB Scanner Input */}
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Keyboard size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Type / USB scan barcode + Enter..."
                className="w-full pl-8 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-xs font-extrabold rounded-lg cursor-pointer shrink-0"
            >
              Add
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
