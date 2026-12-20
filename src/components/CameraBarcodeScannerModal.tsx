import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, Camera, ScanLine, Keyboard, AlertCircle, CheckCircle2, ImagePlus, RefreshCw, Upload } from 'lucide-react';
import { playScanBeep } from '../lib/barcodeUtils';

interface CameraBarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (code: string) => boolean; // returns true if matched a product
  title?: string;
}

const SUPPORTED_FORMATS: Html5QrcodeSupportedFormats[] = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
  Html5QrcodeSupportedFormats.PDF_417,
];

const isInsideIframe = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** Try browser-native BarcodeDetector (hardware-accelerated) on an image file */
const tryNativeBarcodeDetect = async (file: File): Promise<string | null> => {
  const Detector = (window as any).BarcodeDetector;
  if (!Detector) return null;
  try {
    const detector = new Detector({
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'itf', 'qr_code', 'data_matrix'],
    });
    const bitmap = await createImageBitmap(file);
    const hits = await detector.detect(bitmap);
    bitmap.close?.();
    const raw = hits?.[0]?.rawValue;
    return raw ? String(raw).trim() : null;
  } catch {
    return null;
  }
};

/** Add a white quiet-zone border around an image to help 1D barcode decoders */
const createPaddedImageFile = async (file: File): Promise<File | null> => {
  try {
    const bitmap = await createImageBitmap(file);
    const pad = Math.max(40, Math.round(Math.max(bitmap.width, bitmap.height) * 0.1));
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w + pad * 2;
    canvas.height = h + pad * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return null;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, pad, pad, w, h);
    bitmap.close?.();

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return new File([blob], 'padded-barcode.png', { type: 'image/png' });
  } catch {
    return null;
  }
};

export default function CameraBarcodeScannerModal({
  isOpen,
  onClose,
  onScan,
  title = 'Scan Barcode / QR to Add Item',
}: CameraBarcodeScannerModalProps) {
  const uniqueId = useId().replace(/:/g, '');
  const readerId = `barcode-reader-${uniqueId}`;
  const fileReaderId = `barcode-file-reader-${uniqueId}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const requestedCameraIdRef = useRef<string>('');

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [continuousMode, setContinuousMode] = useState(true);
  const [manualCode, setManualCode] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{ ok: boolean; code: string; msg: string } | null>(null);
  const [sessionNonce, setSessionNonce] = useState(0);
  const [scanningFile, setScanningFile] = useState(false);
  const [availableCameras, setAvailableCameras] = useState<{ id: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');

  const onScanRef = useRef(onScan);
  const continuousRef = useRef(continuousMode);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    continuousRef.current = continuousMode;
  }, [continuousMode]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const stopInstance = async (instance: Html5Qrcode | null) => {
    if (!instance) return;
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
    } catch {
      // Ignore stop errors if already stopped
    }
    try {
      instance.clear();
    } catch {
      // Ignore clear errors
    }
  };

  useEffect(() => {
    if (!isOpen) {
      const prev = scannerRef.current;
      scannerRef.current = null;
      stopInstance(prev);
      setCameraActive(false);
      setLastFeedback(null);
      setCameraError(null);
      setManualCode('');
      requestedCameraIdRef.current = '';
      return;
    }

    let cancelled = false;
    let localInstance: Html5Qrcode | null = null;

    const handleDecoded = (decodedText: string) => {
      if (cancelled) return;
      const now = Date.now();
      const clean = decodedText.trim();
      if (!clean) return;
      if (lastScanRef.current.code === clean && now - lastScanRef.current.time < 1500) {
        return;
      }
      lastScanRef.current = { code: clean, time: now };

      const matched = onScanRef.current(clean);
      playScanBeep(matched);
      setLastFeedback({
        ok: matched,
        code: clean,
        msg: matched
          ? `Added: ${clean}`
          : `Scanned "${clean}" — kisi stock item se match nahi hua. Inventory mein yeh Barcode save karein.`,
      });

      if (matched && !continuousRef.current) {
        onCloseRef.current();
      }
    };

    const startScanner = async () => {
      setCameraError(null);
      setCameraActive(false);

      // Ensure previous scanner fully released before starting a new stream
      if (scannerRef.current) {
        const old = scannerRef.current;
        scannerRef.current = null;
        await stopInstance(old);
      }

      if (cancelled) return;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            'Is browser ya HTTP preview mein live camera API available nahi hai. Neeche "Take Photo" ya "Upload Image" use karein.'
          );
        }
        return;
      }

      const scanConfig: any = {
        fps: 12,
        aspectRatio: 1.5,
        qrbox: (vw: number, vh: number) => ({
          width: Math.max(180, Math.floor(vw * 0.88)),
          height: Math.max(100, Math.floor(Math.min(vh * 0.65, vw * 0.45))),
        }),
        disableFlip: false,
      };

      localInstance = new Html5Qrcode(readerId, {
        formatsToSupport: SUPPORTED_FORMATS,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });
      scannerRef.current = localInstance;

      try {
        let cameraTarget: string | MediaTrackConstraints = requestedCameraIdRef.current;

        if (!cameraTarget) {
          try {
            const cams = await Html5Qrcode.getCameras();
            if (cancelled) {
              await stopInstance(localInstance);
              return;
            }
            if (cams.length > 0) {
              setAvailableCameras(cams);
              const rearCam = cams.find((c) => /back|rear|environment/i.test(c.label));
              const chosen = rearCam || cams[0];
              cameraTarget = chosen.id;
              // Update dropdown label ONLY — do NOT put selectedCameraId in effect deps (prevents double-start kill bug!)
              setSelectedCameraId(chosen.id);
            } else {
              cameraTarget = { facingMode: 'environment' };
            }
          } catch {
            cameraTarget = { facingMode: 'environment' };
          }
        }

        if (cancelled) {
          await stopInstance(localInstance);
          return;
        }

        try {
          await localInstance.start(cameraTarget, scanConfig, handleDecoded, () => {});
        } catch (firstErr) {
          if (cancelled) {
            await stopInstance(localInstance);
            return;
          }
          // Fallback to generic front/default camera if rear/deviceId failed
          if (typeof cameraTarget !== 'string') {
            await localInstance.start({ facingMode: 'user' }, scanConfig, handleDecoded, () => {});
          } else {
            await localInstance.start({ facingMode: 'environment' }, scanConfig, handleDecoded, () => {}).catch(async () => {
              throw firstErr;
            });
          }
        }

        if (cancelled) {
          await stopInstance(localInstance);
          return;
        }
        setCameraActive(true);
      } catch (err: any) {
        if (cancelled) return;
        await stopInstance(localInstance);
        scannerRef.current = null;

        const rawMsg = String(err?.message || err || '');
        const lower = rawMsg.toLowerCase();
        const inFrame = isInsideIframe();

        if (lower.includes('notallowed') || lower.includes('permission') || lower.includes('denied')) {
          setCameraError(
            inFrame
              ? 'Preview frame ne live camera block kiya hai. App ko naye tab mein kholein, ya neeche "Take Photo" / "Upload Image" button se turant barcode scan karein.'
              : 'Camera permission blocked hai. Address bar ke lock icon se Camera Allow karke "Retry Camera" dabayein.'
          );
        } else if (lower.includes('notfound') || lower.includes('requested device not found')) {
          setCameraError('Device par koi camera nahi mila. USB scanner, "Upload Image", ya manual box use karein.');
        } else if (lower.includes('notreadable') || lower.includes('in use') || lower.includes('could not start')) {
          setCameraError('Camera kisi aur app/tab mein chal raha hai. Usse band karke "Retry Camera" dabayein.');
        } else {
          setCameraError('Live camera start nahi ho saka. "Retry Camera" dabayein ya "Take Photo" / "Upload Image" use karein.');
        }
        setCameraActive(false);
      }
    };

    const timer = window.setTimeout(startScanner, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      const inst = scannerRef.current || localInstance;
      scannerRef.current = null;
      stopInstance(inst);
    };
  }, [isOpen, readerId, sessionNonce]);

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
      let decodedText = await tryNativeBarcodeDetect(file);

      if (!decodedText) {
        const padded = await createPaddedImageFile(file);
        if (padded) decodedText = await tryNativeBarcodeDetect(padded);

        if (!decodedText) {
          const fileScanner = new Html5Qrcode(fileReaderId, {
            formatsToSupport: SUPPORTED_FORMATS,
            experimentalFeatures: { useBarCodeDetectorIfSupported: true },
            verbose: false,
          });
          try {
            decodedText = await fileScanner.scanFile(padded || file, false);
          } catch {
            if (padded) {
              decodedText = await fileScanner.scanFile(file, false);
            }
          } finally {
            try {
              fileScanner.clear();
            } catch {
              // ignore
            }
          }
        }
      }

      const clean = (decodedText || '').trim();
      if (clean) {
        const matched = onScanRef.current(clean);
        playScanBeep(matched);
        setLastFeedback({
          ok: matched,
          code: clean,
          msg: matched
            ? `Added: ${clean}`
            : `Scanned "${clean}" — kisi stock item se match nahi hua. Inventory mein yeh Barcode save karein.`,
        });
        if (matched && !continuousRef.current) {
          onCloseRef.current();
        }
      } else {
        playScanBeep(false);
        setLastFeedback({
          ok: false,
          code: '',
          msg: 'Photo mein clear barcode/QR nahi mila. Seedhi roshni mein barcode ko close & sharp capture karein.',
        });
      }
    } catch {
      playScanBeep(false);
      setLastFeedback({
        ok: false,
        code: '',
        msg: 'Photo mein clear barcode/QR nahi mila. Seedhi roshni mein barcode ko close & sharp capture karein.',
      });
    } finally {
      setScanningFile(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualCode.trim();
    if (!clean) return;
    const matched = onScanRef.current(clean);
    playScanBeep(matched);
    setLastFeedback({
      ok: matched,
      code: clean,
      msg: matched
        ? `Added: ${clean}`
        : `Code "${clean}" — kisi stock item se match nahi hua.`,
    });
    if (matched) {
      setManualCode('');
      if (!continuousRef.current) onCloseRef.current();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4" data-global-modal="true">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden font-sans">
        {/* Offscreen (not display:none) target for photo/file barcode scanning */}
        <div id={fileReaderId} className="fixed -left-[9999px] top-0 w-px h-px overflow-hidden pointer-events-none" />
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
        <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ScanLine size={18} className="text-amber-300" />
            <h3 className="text-sm font-extrabold">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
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

          {/* Live Camera viewport */}
          <div className="relative bg-slate-950 rounded-xl overflow-hidden min-h-[220px] flex items-center justify-center border border-slate-800">
            <div
              id={readerId}
              className="w-full [&_video]:w-full [&_video]:h-auto [&_video]:max-h-[300px] [&_video]:object-cover"
            />
            {!cameraActive && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-sky-200 text-xs gap-2">
                <Camera size={28} className="animate-pulse text-amber-300" />
                <span>Starting camera scanner...</span>
              </div>
            )}
            {cameraError && (
              <div className="absolute inset-0 bg-slate-900/95 p-4 flex flex-col items-center justify-center text-center gap-3 text-slate-200">
                <AlertCircle size={28} className="text-amber-400 shrink-0" />
                <p className="text-xs font-medium leading-relaxed">{cameraError}</p>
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
              </div>
            )}
          </div>

          {cameraActive && (
            <p className="text-[11px] text-center text-slate-500 font-medium">
              Barcode ko seedha &amp; 10–15 cm door rakhein (EAN-13, Code 128, UPC, QR supported)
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

          {/* Last scan feedback */}
          {lastFeedback && (
            <div
              className={`px-3 py-2 rounded-lg text-xs font-bold flex items-start gap-2 ${
                lastFeedback.ok
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {lastFeedback.ok ? (
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
              )}
              <span className="leading-snug break-words">{lastFeedback.msg}</span>
            </div>
          )}

          {/* Continuous Mode Toggle */}
          <label className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer">
            <span>Continuous Scan (multi-item billing)</span>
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
                autoFocus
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
