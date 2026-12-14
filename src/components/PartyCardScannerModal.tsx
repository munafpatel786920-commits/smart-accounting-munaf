import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Ledger } from '../types';
import { TALLY_GROUPS, getGroupCategory } from '../constants';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { parsePartyCard, ParsedPartyCardResponse } from '../services/geminiService';
import { toast } from 'sonner';
import {
  X,
  Upload,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Image as ImageIcon,
  Check,
  Building2,
  CreditCard
} from 'lucide-react';

interface PartyCardScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currencySymbol: string;
  ledgers: Ledger[];
  onApplyToForm?: (draft: Partial<Ledger>) => void;
  onSaved?: (ledger: Ledger) => void;
}

const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh'
};

const cleanUndefined = (obj: any): any => {
  if (obj === null || obj === undefined) return undefined;
  if (Array.isArray(obj)) {
    return obj.map(item => cleanUndefined(item)).filter(item => item !== undefined);
  }
  if (typeof obj === 'object') {
    const cleaned: any = {};
    for (const key of Object.keys(obj)) {
      const val = cleanUndefined(obj[key]);
      if (val !== undefined) {
        cleaned[key] = val;
      }
    }
    return cleaned;
  }
  return obj;
};

export default function PartyCardScannerModal({
  isOpen,
  onClose,
  companyId,
  currencySymbol,
  ledgers,
  onApplyToForm,
  onSaved
}: PartyCardScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [uploadedFileName, setUploadedFileName] = useState('');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewIsPdf, setPreviewIsPdf] = useState(false);
  const [hasScannedData, setHasScannedData] = useState(false);

  const [documentType, setDocumentType] = useState<'GST_CERTIFICATE' | 'VISITING_CARD' | 'OTHER'>('GST_CERTIFICATE');
  const [legalNameHint, setLegalNameHint] = useState('');
  const [contactPersonHint, setContactPersonHint] = useState('');

  // Extracted editable ledger fields
  const [partyName, setPartyName] = useState('');
  const [group, setGroup] = useState('Sundry Debtors');
  const [registrationType, setRegistrationType] = useState<'Regular' | 'Composition' | 'Unregistered' | 'Consumer'>('Regular');
  const [gstNumber, setGstNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [state, setState] = useState('');
  const [pincode, setPincode] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState(0);
  const [balanceType, setBalanceType] = useState<'Dr' | 'Cr'>('Dr');
  const [updateExistingId, setUpdateExistingId] = useState<string>('');

  const matchingExistingLedger = useMemo(() => {
    const cleanGstin = gstNumber.trim().toUpperCase();
    const cleanName = partyName.trim().toLowerCase();
    if (cleanGstin.length >= 10) {
      const byGst = ledgers.find(l => (l.gstNumber || '').trim().toUpperCase() === cleanGstin);
      if (byGst) return byGst;
    }
    if (cleanName) {
      return ledgers.find(l => l.name.trim().toLowerCase() === cleanName);
    }
    return undefined;
  }, [ledgers, gstNumber, partyName]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isScanning && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isScanning, isSaving, onClose]);

  const resetAll = () => {
    setScanError(null);
    setUploadedFileName('');
    setPreviewDataUrl(null);
    setPreviewIsPdf(false);
    setHasScannedData(false);
    setPartyName('');
    setGroup('Sundry Debtors');
    setRegistrationType('Regular');
    setGstNumber('');
    setPanNumber('');
    setState('');
    setPincode('');
    setPhone('');
    setEmail('');
    setAddress('');
    setOpeningBalance(0);
    setBalanceType('Dr');
    setLegalNameHint('');
    setContactPersonHint('');
    setUpdateExistingId('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const applyParsedResult = (res: ParsedPartyCardResponse) => {
    setDocumentType(res.documentType || 'GST_CERTIFICATE');
    setLegalNameHint(res.legalName || '');
    setContactPersonHint(res.contactPerson || '');

    setPartyName(res.partyName || '');
    const nextGroup = res.suggestedGroup === 'Sundry Creditors' ? 'Sundry Creditors' : 'Sundry Debtors';
    setGroup(nextGroup);
    setBalanceType(nextGroup === 'Sundry Creditors' ? 'Cr' : 'Dr');
    setRegistrationType(res.registrationType || (res.gstNumber ? 'Regular' : 'Unregistered'));
    setGstNumber((res.gstNumber || '').toUpperCase());
    setPanNumber((res.panNumber || '').toUpperCase());
    setState(res.state || '');
    setPincode(res.pincode || '');
    setPhone(res.phone || '');
    setEmail(res.email || '');
    setAddress(res.address || '');

    // Auto-select existing match if found
    const cleanGstin = (res.gstNumber || '').trim().toUpperCase();
    const cleanName = (res.partyName || '').trim().toLowerCase();
    const matched =
      (cleanGstin.length >= 10 ? ledgers.find(l => (l.gstNumber || '').trim().toUpperCase() === cleanGstin) : undefined) ||
      (cleanName ? ledgers.find(l => l.name.trim().toLowerCase() === cleanName) : undefined);
    setUpdateExistingId(matched?.id || '');
    setHasScannedData(true);
  };

  const handleFileSelected = async (file: File) => {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(file.name);

    if (!isPdf && !isImage) {
      toast.error('Please upload a JPG, PNG, WEBP photo or PDF of the GST Certificate / Visiting Card.');
      return;
    }

    if (file.size > 12 * 1024 * 1024) {
      toast.error('File is too large. Please upload a file under 12 MB.');
      return;
    }

    setScanError(null);
    setIsScanning(true);
    setUploadedFileName(file.name);
    setPreviewIsPdf(isPdf);

    try {
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

      setPreviewDataUrl(dataUrl);
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const mimeType = isPdf ? 'application/pdf' : (file.type || 'image/jpeg');

      const parsed = await parsePartyCard({
        fileBase64: base64,
        mimeType,
        fileName: file.name,
        existingLedgers: ledgers.map(l => ({ name: l.name, gstNumber: l.gstNumber }))
      });

      applyParsedResult(parsed);
      toast.success('Party details extracted! Review and click Save Ledger.');
    } catch (err: any) {
      const msg = err?.message || 'Could not extract details from this file.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setIsScanning(false);
    }
  };

  const handleGstinChange = (rawVal: string) => {
    const val = rawVal.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 15);
    setGstNumber(val);
    if (val.length >= 12 && !panNumber) {
      setPanNumber(val.slice(2, 12));
    } else if (val.length === 15) {
      setPanNumber(val.slice(2, 12));
      if (registrationType === 'Unregistered') {
        setRegistrationType('Regular');
      }
    }
    if (val.length >= 2 && GST_STATE_CODES[val.slice(0, 2)]) {
      setState(GST_STATE_CODES[val.slice(0, 2)]);
    }
  };

  const buildLedgerDraft = (): Partial<Ledger> => {
    const cleanName = partyName.trim();
    const cat = getGroupCategory(group);
    const resolvedBalType: 'Dr' | 'Cr' = balanceType || (cat === 'Liabilities' || cat === 'Income' ? 'Cr' : 'Dr');
    const cleanAddress = address.trim();
    const fullAddress =
      pincode.trim() && cleanAddress && !cleanAddress.includes(pincode.trim())
        ? `${cleanAddress} - ${pincode.trim()}`
        : cleanAddress;

    return cleanUndefined({
      name: cleanName,
      group,
      openingBalance: Math.abs(Number(openingBalance) || 0),
      balanceType: resolvedBalType,
      registrationType,
      gstNumber: gstNumber.trim().toUpperCase(),
      panNumber: panNumber.trim().toUpperCase(),
      state: state.trim(),
      pincode: pincode.trim(),
      phone: phone.trim(),
      email: email.trim().toLowerCase(),
      address: fullAddress
    });
  };

  const handleApplyToFormClick = () => {
    if (!partyName.trim()) {
      toast.error('Please enter Party / Ledger Name');
      return;
    }
    if (onApplyToForm) {
      onApplyToForm(buildLedgerDraft());
      toast.success('Scanned details filled into Ledger form!');
      onClose();
    }
  };

  const handleSaveLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = partyName.trim();
    if (!cleanName) {
      toast.error('Party / Ledger Name is required');
      return;
    }

    const uid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!uid || !companyId) {
      toast.error('Please login and select a company first.');
      return;
    }

    const duplicate = ledgers.find(
      l => l.name.trim().toLowerCase() === cleanName.toLowerCase() && l.id !== updateExistingId
    );
    if (duplicate && !updateExistingId) {
      toast.error(`Ledger "${cleanName}" already exists. Switch mode to Update Existing or rename.`);
      return;
    }

    setIsSaving(true);
    try {
      const draft = buildLedgerDraft();
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      const openingMag = Math.abs(Number(draft.openingBalance) || 0);

      if (updateExistingId) {
        const existing = ledgers.find(l => l.id === updateExistingId);
        const openingDiff = openingMag - (existing?.openingBalance || 0);
        const updatePayload = cleanUndefined({
          ...draft,
          currentBalance: (existing?.currentBalance || 0) + openingDiff
        });
        if (useLocalStore) {
          await dataService.updateDocument('ledgers', updateExistingId, updatePayload);
        } else {
          await updateDoc(doc(db, 'ledgers', updateExistingId), updatePayload);
        }
        toast.success(`Ledger "${cleanName}" updated from scan!`);
        onSaved?.({ ...(existing || {}), ...updatePayload, id: updateExistingId } as Ledger);
      } else {
        const createPayload = cleanUndefined({
          ...draft,
          currentBalance: openingMag,
          companyId,
          createdBy: uid,
          createdAt: new Date().toISOString()
        });
        const created = useLocalStore
          ? await dataService.addDocument('ledgers', createPayload)
          : await addDoc(collection(db, 'ledgers'), createPayload);
        toast.success(`Party Ledger "${cleanName}" saved!`);
        onSaved?.({ ...createPayload, id: created.id } as Ledger);
      }

      resetAll();
      onClose();
    } catch (err: any) {
      console.error('Failed to save scanned party:', err);
      toast.error('Failed to save ledger: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      data-global-modal="true"
      className="fixed inset-0 z-[105] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-400 text-[#0f2942] shrink-0">
              <CreditCard size={18} />
            </div>
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-2">
                <span>Scan GST Certificate / Visiting Card</span>
              </h3>
              <p className="text-[11px] text-sky-200">
                Auto-extract Party Name, GSTIN, PAN, Phone, Email, Address &amp; State
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isScanning || isSaving}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-bold text-white cursor-pointer"
          >
            <span>Esc</span>
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 bg-slate-50/70 space-y-4">
          {!hasScannedData && !isScanning && (
            <div
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleFileSelected(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all ${
                isDragging
                  ? 'border-[#0f2942] bg-blue-50/70'
                  : 'border-slate-300 bg-white hover:border-[#0f2942] hover:bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileSelected(f);
                }}
                className="hidden"
              />
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0f2942] text-amber-300 flex items-center justify-center mb-3 shadow-sm">
                <Upload size={26} />
              </div>
              <h4 className="text-sm font-extrabold text-[#0f2942]">
                Upload GST Certificate (PDF/Photo) or Visiting Card Photo
              </h4>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Drag &amp; drop here or click to select a clear JPG, PNG, WEBP photo or GST REG-06 PDF
              </p>
              <div className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 text-[#0f2942] text-xs font-extrabold shadow-xs">
                <Sparkles size={14} />
                <span>Choose Photo / PDF</span>
              </div>
            </div>
          )}

          {isScanning && (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
              <Loader2 size={36} className="animate-spin text-[#0f2942] mx-auto" />
              <div className="text-sm font-extrabold text-[#0f2942]">
                Scanning {uploadedFileName}...
              </div>
              <p className="text-xs text-slate-500">
                Reading Party Name, GSTIN, PAN, Phone, Address &amp; State
              </p>
            </div>
          )}

          {scanError && !isScanning && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-start gap-3 text-rose-800 text-xs">
              <AlertTriangle size={18} className="shrink-0 mt-0.5 text-rose-600" />
              <div className="flex-1">
                <div className="font-bold">Scan Failed</div>
                <div className="mt-0.5">{scanError}</div>
              </div>
              <button
                type="button"
                onClick={resetAll}
                className="px-3 py-1 bg-white border border-rose-300 rounded-lg font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                Try Again
              </button>
            </div>
          )}

          {hasScannedData && !isScanning && (
            <form id="party-scan-form" onSubmit={handleSaveLedger} className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left Preview Column */}
              <div className="lg:col-span-4 space-y-3">
                <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0f2942]">
                      {previewIsPdf ? <FileText size={13} /> : <ImageIcon size={13} />}
                      <span className="truncate max-w-[160px]">{uploadedFileName}</span>
                    </span>
                    <button
                      type="button"
                      onClick={resetAll}
                      className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                    >
                      Re-scan
                    </button>
                  </div>

                  {previewDataUrl && !previewIsPdf ? (
                    <img
                      src={previewDataUrl}
                      alt="Scanned document preview"
                      className="w-full max-h-60 object-contain rounded-lg border border-slate-200 bg-slate-50"
                    />
                  ) : (
                    <div className="h-44 rounded-lg border border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-500 gap-2">
                      <FileText size={32} className="text-[#0f2942]" />
                      <span className="text-xs font-bold">PDF Document Ready</span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                      {documentType === 'GST_CERTIFICATE'
                        ? 'GST Certificate Detected'
                        : documentType === 'VISITING_CARD'
                          ? 'Visiting Card Detected'
                          : 'Document Scanned'}
                    </span>
                    {legalNameHint && legalNameHint.toLowerCase() !== partyName.trim().toLowerCase() && (
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-semibold">
                        Legal Name: {legalNameHint}
                      </span>
                    )}
                    {contactPersonHint && (
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-semibold">
                        Contact: {contactPersonHint}
                      </span>
                    )}
                  </div>
                </div>

                {matchingExistingLedger && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2 text-xs">
                    <div className="font-bold text-amber-900 flex items-center gap-1.5">
                      <Building2 size={14} />
                      <span>Matching Ledger Found</span>
                    </div>
                    <p className="text-[11px] text-amber-800">
                      <strong>{matchingExistingLedger.name}</strong> already exists
                      {matchingExistingLedger.gstNumber ? ` (${matchingExistingLedger.gstNumber})` : ''}.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setUpdateExistingId(matchingExistingLedger.id || '')}
                        className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          updateExistingId
                            ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                            : 'bg-white text-slate-700 border-amber-300'
                        }`}
                      >
                        Update Existing
                      </button>
                      <button
                        type="button"
                        onClick={() => setUpdateExistingId('')}
                        className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          !updateExistingId
                            ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                            : 'bg-white text-slate-700 border-amber-300'
                        }`}
                      >
                        Save as New
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right Extracted Form Fields */}
              <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                {/* Party Role Quick Toggle */}
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <span className="font-bold text-[#0f2942]">Party Type:</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => { setGroup('Sundry Debtors'); setBalanceType('Dr'); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                        group === 'Sundry Debtors'
                          ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      Customer (Sundry Debtors)
                    </button>
                    <button
                      type="button"
                      onClick={() => { setGroup('Sundry Creditors'); setBalanceType('Cr'); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                        group === 'Sundry Creditors'
                          ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      Supplier (Sundry Creditors)
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Party / Ledger Name *</label>
                  <input
                    type="text"
                    required
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder="e.g. Shree Ganesh Traders"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-bold text-[#0f2942] outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Account Group</label>
                  <select
                    value={group}
                    onChange={(e) => {
                      const next = e.target.value;
                      const cat = getGroupCategory(next);
                      setGroup(next);
                      setBalanceType(cat === 'Liabilities' || cat === 'Income' ? 'Cr' : 'Dr');
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                  >
                    {TALLY_GROUPS.map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">GSTIN (15 Digits)</label>
                  <input
                    type="text"
                    value={gstNumber}
                    onChange={(e) => handleGstinChange(e.target.value)}
                    maxLength={15}
                    placeholder="e.g. 24ABCDE1234F1Z5"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold uppercase text-slate-900 outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">PAN Number</label>
                  <input
                    type="text"
                    value={panNumber}
                    onChange={(e) => setPanNumber(e.target.value.toUpperCase().slice(0, 10))}
                    maxLength={10}
                    placeholder="ABCDE1234F"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold uppercase text-slate-900 outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">GST Registration Type</label>
                  <select
                    value={registrationType}
                    onChange={(e) => setRegistrationType(e.target.value as any)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                  >
                    <option value="Regular">Regular</option>
                    <option value="Composition">Composition</option>
                    <option value="Unregistered">Unregistered</option>
                    <option value="Consumer">Consumer</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">State</label>
                  <input
                    type="text"
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder="e.g. Gujarat, Maharashtra"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Phone / Mobile</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="party@company.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">PIN Code</label>
                  <input
                    type="text"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    maxLength={6}
                    placeholder="e.g. 380001"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Opening Balance ({currencySymbol})</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={openingBalance}
                      onChange={(e) => setOpeningBalance(Math.max(0, Number(e.target.value) || 0))}
                      className="flex-1 px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold text-slate-800 outline-none focus:border-[#0f2942]"
                    />
                    <select
                      value={balanceType}
                      onChange={(e) => setBalanceType(e.target.value as 'Dr' | 'Cr')}
                      className="w-16 px-2 py-2 border border-slate-300 rounded-lg font-bold bg-slate-50 outline-none"
                    >
                      <option value="Dr">Dr</option>
                      <option value="Cr">Cr</option>
                    </select>
                  </div>
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="font-bold text-slate-700">Full Address</label>
                  <textarea
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    rows={2}
                    placeholder="Shop / Office number, Street, City..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-medium text-slate-800 outline-none focus:border-[#0f2942]"
                  />
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="bg-[#0f2942] px-5 py-3 border-t border-slate-700 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-sky-200">
            <CheckCircle2 size={14} className="text-amber-300 shrink-0" />
            <span>Supports GST REG-06 PDFs &amp; Visiting Card Photos</span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isScanning || isSaving}
              className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer"
            >
              Cancel
            </button>
            {hasScannedData && onApplyToForm && !updateExistingId && (
              <button
                type="button"
                onClick={handleApplyToFormClick}
                disabled={isSaving}
                className="px-4 py-2 rounded-lg bg-white text-[#0f2942] hover:bg-blue-50 text-xs font-extrabold cursor-pointer"
              >
                Fill in Ledger Form
              </button>
            )}
            {hasScannedData && (
              <button
                type="submit"
                form="party-scan-form"
                disabled={isSaving || isScanning}
                className="px-5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0f2942] text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
              >
                {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                <span>{isSaving ? 'Saving...' : updateExistingId ? 'Update Existing Ledger' : 'Confirm & Save Ledger'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
