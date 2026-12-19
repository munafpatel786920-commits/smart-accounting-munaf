import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { X, Camera, ScanLine, Keyboard, AlertCircle, CheckCircle2, ImagePlus, RefreshCw } from 'lucide-react';
import { playScanBeep } from '../lib/barcodeUtils';

interface CameraBarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (code: string) => boolean; // returns true if matched a product
  title?: string;
}

const isInsideIframe = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [continuousMode, setContinuousMode] = useState(true);
  const [manualCode, setManualCode] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{ ok: boolean; code: string } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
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

  const stopScanner = async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
        instance.clear();
      } catch {
        // Ignore teardown errors
      }
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopScanner();
      setLastFeedback(null);
      setCameraError(null);
      setManualCode('');
      return;
    }

    let mounted = true;
    const handleDecoded = (decodedText: string) => {
      if (!mounted) return;
      const now = Date.now();
      const clean = decodedText.trim();
      if (!clean) return;
      if (lastScanRef.current.code === clean && now - lastScanRef.current.time < 1400) {
        return;
      }
      lastScanRef.current = { code: clean, time: now };

      const matched = onScanRef.current(clean);
      playScanBeep(matched);
      setLastFeedback({ ok: matched, code: clean });

      if (matched && !continuousRef.current) {
        onCloseRef.current();
      }
    };

    const startScanner = async () => {
      setCameraError(null);
      setCameraActive(false);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (mounted) {
          setCameraError(
            'Is browser ya HTTP preview mein live camera API available nahi hai. Neeche "Scan Photo" button ya USB/manual barcode box use karein.'
          );
        }
        return;
      }

      const config = {
        fps: 10,
        qrbox: { width: 240, height: 140 },
      };

      const html5Qr = new Html5Qrcode(readerId);
      scannerRef.current = html5Qr;

      try {
        let target: string | MediaTrackConstraints = selectedCameraId || { facingMode: 'environment' };

        if (!selectedCameraId) {
          try {
            const cams = await Html5Qrcode.getCameras();
            if (mounted && cams.length > 0) {
              setAvailableCameras(cams);
              const rearCam = cams.find((c) => /back|rear|environment/i.test(c.label));
              const chosen = rearCam || cams[0];
              target = chosen.id;
              setSelectedCameraId(chosen.id);
            }
          } catch {
            // Fall back to facingMode constraint
          }
        }

        try {
          await html5Qr.start(target, config, handleDecoded, () => {});
        } catch (firstErr) {
          // Retry with any available/front camera if rear facingMode failed
          if (typeof target !== 'string') {
            await html5Qr.start({ facingMode: 'user' }, config, handleDecoded, () => {});
          } else {
            throw firstErr;
          }
        }

        if (mounted) setCameraActive(true);
      } catch (err: any) {
        if (!mounted) return;
        const rawMsg = String(err?.message || err || '');
        const lower = rawMsg.toLowerCase();
        const inFrame = isInsideIframe();

        if (lower.includes('notallowed') || lower.includes('permission') || lower.includes('denied')) {
          setCameraError(
            inFrame
              ? 'Preview frame ne live camera block kiya hai. App ko naye tab mein kholein (ya page refresh karein), ya abhi turant "Scan Photo" button se camera/image scan karein.'
              : 'Camera permission blocked hai. Address bar ke lock icon se Camera Allow karke "Retry Camera" dabayein, ya "Scan Photo" use karein.'
          );
        } else if (lower.includes('notfound') || lower.includes('requested device not found')) {
          setCameraError('Device par koi camera nahi mila. USB scanner, "Scan Photo", ya neeche manual barcode box use karein.');
        } else if (lower.includes('notreadable') || lower.includes('in use') || lower.includes('could not start')) {
          setCameraError('Camera kisi aur app/tab mein chal raha hai. Usse band karke "Retry Camera" dabayein.');
        } else {
          setCameraError('Live camera start nahi ho saka. "Retry Camera" dabayein ya "Scan Photo" se barcode scan karein.');
        }
        setCameraActive(false);
      }
    };

    const timer = window.setTimeout(startScanner, 150);
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      stopScanner();
    };
  }, [isOpen, readerId, retryCount, selectedCameraId]);

  const handleFileScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    setScanningFile(true);
    try {
      const fileScanner = new Html5Qrcode(fileReaderId);
      const decoded = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      const clean = decoded.trim();
      if (clean) {
        const matched = onScanRef.current(clean);
        playScanBeep(matched);
        setLastFeedback({ ok: matched, code: clean });
        if (matched && !continuousRef.current) {
          onCloseRef.current();
        }
      }
    } catch {
      playScanBeep(false);
      setLastFeedback({ ok: false, code: 'Photo mein clear barcode/QR nahi mila' });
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
    setLastFeedback({ ok: matched, code: clean });
    if (matched) {
      setManualCode('');
      if (!continuousRef.current) onCloseRef.current();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4" data-global-modal="true">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden font-sans">
        {/* Hidden target for photo/file barcode scanning */}
        <div id={fileReaderId} className="hidden" />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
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
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-blue-600"
            >
              {availableCameras.map((cam, idx) => (
                <option key={cam.id} value={cam.id}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          {/* Camera viewport */}
          <div className="relative bg-slate-950 rounded-xl overflow-hidden min-h-[210px] flex items-center justify-center border border-slate-800">
            <div id={readerId} className="w-full" />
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
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRetryCount((c) => c + 1)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-lg text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    <span>Retry Camera</span>
                  </button>
                  <button
                    type="button"
                    disabled={scanningFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    <ImagePlus size={13} />
                    <span>{scanningFile ? 'Scanning...' : 'Scan Photo'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Scan Photo shortcut always available */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={scanningFile}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <ImagePlus size={14} />
              <span>{scanningFile ? 'Reading barcode...' : 'Capture / Upload Barcode Photo'}</span>
            </button>
          </div>

          {/* Last scan feedback */}
          {lastFeedback && (
            <div
              className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-2 ${
                lastFeedback.ok
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {lastFeedback.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              <span className="truncate">
                {lastFeedback.ok ? `Added: ${lastFeedback.code}` : lastFeedback.code}
              </span>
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
