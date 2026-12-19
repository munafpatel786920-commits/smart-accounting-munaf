import { addDoc, collection, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { AuditLogEntry, AuditLogFieldChange, Ledger, Voucher } from '../types';
import { authService, isDemoMode, isElectronEnvironment } from '../services/dataService';

const AUDIT_EVENT_NAME = 'smart-accounting-audit-log-updated';
const storageKey = (companyId: string) => `audit_logs_${companyId}`;

const fmt = (val: unknown): string => {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'number') return String(Math.round(val * 100) / 100);
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
};

const summarizeItems = (v?: Partial<Voucher> | null): string => {
  const items = v?.items || [];
  const valid = items.filter((i) => i.productId || i.ledgerId || i.productName || Number(i.amount) > 0);
  if (valid.length === 0) return '0 lines';
  return valid
    .slice(0, 5)
    .map((i) => {
      const label = i.productName || (i.productId ? 'Item' : i.type ? `${i.type} Entry` : 'Line');
      const qty = i.quantity !== undefined ? ` x${i.quantity}` : '';
      return `${label}${qty} (${Math.round((Number(i.amount) || 0) * 100) / 100})`;
    })
    .join('; ') + (valid.length > 5 ? ` (+${valid.length - 5} more)` : '');
};

const getPartyName = (v: Partial<Voucher> | null | undefined, ledgers: Ledger[]): string => {
  if (!v) return '';
  if (v.ledgerName) return v.ledgerName;
  if (!v.ledgerId) return '';
  return ledgers.find((l) => l.id === v.ledgerId)?.name || v.ledgerId;
};

/** Create a lightweight JSON-safe snapshot without large base64 payloads */
export const compactVoucherSnapshot = (
  v: Partial<Voucher> | null | undefined,
  ledgers: Ledger[]
): Record<string, any> | null => {
  if (!v) return null;
  return {
    date: v.date || '',
    voucherNumber: v.voucherNumber || '',
    type: v.type || '',
    mode: v.mode || '',
    status: v.status || 'Regular',
    party: getPartyName(v, ledgers),
    amount: Math.round((Number(v.amount) || 0) * 100) / 100,
    cgst: Math.round((Number(v.cgst) || 0) * 100) / 100,
    sgst: Math.round((Number(v.sgst) || 0) * 100) / 100,
    igst: Math.round((Number(v.igst) || 0) * 100) / 100,
    totalAmount: Math.round((Number(v.totalAmount) || 0) * 100) / 100,
    gstRate: Number(v.gstRate) || 0,
    narration: v.narration || '',
    posPaymentMode: v.posPaymentMode || '',
    itemsCount: (v.items || []).filter((i) => i.productId || i.ledgerId || Number(i.amount) > 0).length,
    itemsSummary: summarizeItems(v),
  };
};

/** Compute field-level diffs between old and new vouchers for MCA Edit Log */
export const diffVoucherFields = (
  oldV: Partial<Voucher> | null | undefined,
  newV: Partial<Voucher> | null | undefined,
  ledgers: Ledger[]
): AuditLogFieldChange[] => {
  const oldSnap = compactVoucherSnapshot(oldV, ledgers) || {};
  const newSnap = compactVoucherSnapshot(newV, ledgers) || {};

  const fields: { key: string; label: string }[] = [
    { key: 'date', label: 'Voucher Date' },
    { key: 'voucherNumber', label: 'Voucher No.' },
    { key: 'type', label: 'Voucher Type' },
    { key: 'mode', label: 'Entry Mode' },
    { key: 'status', label: 'Status' },
    { key: 'party', label: 'Party / Ledger' },
    { key: 'amount', label: 'Taxable Amount' },
    { key: 'gstRate', label: 'GST Rate (%)' },
    { key: 'cgst', label: 'CGST' },
    { key: 'sgst', label: 'SGST' },
    { key: 'igst', label: 'IGST' },
    { key: 'totalAmount', label: 'Total Amount' },
    { key: 'posPaymentMode', label: 'POS Payment Mode' },
    { key: 'itemsCount', label: 'Line Count' },
    { key: 'itemsSummary', label: 'Line Items' },
    { key: 'narration', label: 'Narration' },
  ];

  const changes: AuditLogFieldChange[] = [];
  for (const { key, label } of fields) {
    const o = fmt(oldSnap[key]);
    const n = fmt(newSnap[key]);
    if (o !== n) {
      changes.push({ field: key, label, oldValue: o, newValue: n });
    }
  }
  return changes;
};

const getCurrentActor = () => {
  const fbUser = auth.currentUser;
  const appUser = authService.getUser();
  const uid = fbUser?.uid || appUser?.uid || 'local-user';
  const email = fbUser?.email || appUser?.email || '';
  const name = fbUser?.displayName || appUser?.displayName || (email ? email.split('@')[0] : 'Admin User');
  return { userId: uid, userName: name, userEmail: email };
};

const loadLocalAuditLogs = (companyId: string): AuditLogEntry[] => {
  try {
    const raw = localStorage.getItem(storageKey(companyId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const saveLocalAuditLogs = (companyId: string, logs: AuditLogEntry[]) => {
  try {
    localStorage.setItem(storageKey(companyId), JSON.stringify(logs.slice(0, 500)));
    window.dispatchEvent(new CustomEvent(AUDIT_EVENT_NAME, { detail: { companyId } }));
  } catch {
    // Ignore storage quota errors
  }
};

/** Record an immutable MCA-style audit trail entry for a voucher action */
export const recordVoucherAudit = async (params: {
  companyId?: string;
  action: AuditLogEntry['action'];
  voucherId: string;
  oldVoucher?: Partial<Voucher> | null;
  newVoucher?: Partial<Voucher> | null;
  ledgers: Ledger[];
}) => {
  const { companyId, action, voucherId, oldVoucher, newVoucher, ledgers } = params;
  if (!companyId || !voucherId) return;

  const actor = getCurrentActor();
  const refVoucher = newVoucher || oldVoucher;
  const voucherNumber = refVoucher?.voucherNumber || '—';
  const voucherType = refVoucher?.type || 'Voucher';
  const oldSnapshot = compactVoucherSnapshot(oldVoucher, ledgers);
  const newSnapshot = compactVoucherSnapshot(newVoucher, ledgers);
  const changes =
    action === 'EDIT' || action === 'CANCEL'
      ? diffVoucherFields(oldVoucher, newVoucher, ledgers)
      : [];

  if (action === 'EDIT' && changes.length === 0) {
    // Avoid noisy duplicate logs when user pressed Save with zero real changes
    return;
  }

  let summary = '';
  if (action === 'CREATE') {
    summary = `Created ${voucherType} #${voucherNumber} (${newSnapshot?.party || 'No Party'}) · Total ${fmt(newSnapshot?.totalAmount)}`;
  } else if (action === 'EDIT') {
    const topFields = changes.slice(0, 3).map((c) => c.label).join(', ');
    summary = `Edited ${voucherType} #${voucherNumber}: ${topFields}${changes.length > 3 ? ` (+${changes.length - 3} more)` : ''}`;
  } else if (action === 'CANCEL') {
    summary = `Cancelled ${voucherType} #${voucherNumber} (was Total ${fmt(oldSnapshot?.totalAmount)})`;
  } else {
    summary = `Deleted ${voucherType} #${voucherNumber} (${oldSnapshot?.party || 'No Party'}) · Was Total ${fmt(oldSnapshot?.totalAmount)}`;
  }

  const localId = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entry: AuditLogEntry = {
    id: localId,
    companyId,
    entityType: 'Voucher',
    entityId: voucherId,
    voucherNumber,
    voucherType,
    action,
    userId: actor.userId,
    userName: actor.userName,
    userEmail: actor.userEmail,
    timestamp: new Date().toISOString(),
    summary,
    changes,
    oldSnapshot,
    newSnapshot,
  };

  // Always cache locally for instant feedback & demo/Electron support
  const existing = loadLocalAuditLogs(companyId);
  saveLocalAuditLogs(companyId, [entry, ...existing]);

  // Persist to Firestore when running in cloud mode
  if (!isDemoMode() && !isElectronEnvironment()) {
    try {
      const { id: _ignore, ...firestorePayload } = entry;
      await addDoc(collection(db, 'auditLogs'), firestorePayload);
    } catch (err) {
      console.warn('Audit log Firestore write skipped:', err);
    }
  }
};

/** Subscribe to real-time audit logs (Firestore + local cache merged & de-duplicated) */
export const subscribeAuditLogs = (
  companyId: string,
  onChange: (logs: AuditLogEntry[]) => void
): (() => void) => {
  let remoteLogs: AuditLogEntry[] = [];

  const emitMerged = () => {
    const localLogs = loadLocalAuditLogs(companyId);
    const seen = new Set<string>();
    const merged: AuditLogEntry[] = [];

    for (const item of [...remoteLogs, ...localLogs]) {
      const dedupeKey = `${item.entityId}|${item.action}|${item.timestamp}|${item.userId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      merged.push(item);
    }

    merged.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    onChange(merged);
  };

  emitMerged();

  const onLocalUpdate = (e: Event) => {
    const ce = e as CustomEvent;
    if (!ce.detail?.companyId || ce.detail.companyId === companyId) {
      emitMerged();
    }
  };
  window.addEventListener(AUDIT_EVENT_NAME, onLocalUpdate);

  let unsubFirestore = () => {};
  if (!isDemoMode() && !isElectronEnvironment()) {
    try {
      const q = query(collection(db, 'auditLogs'), where('companyId', '==', companyId));
      unsubFirestore = onSnapshot(
        q,
        (snap) => {
          remoteLogs = snap.docs.map((d) => ({ ...(d.data() as AuditLogEntry), id: d.id }));
          emitMerged();
        },
        (err) => {
          console.warn('Audit log listener fallback to local cache:', err);
        }
      );
    } catch {
      // Ignore listener init errors
    }
  }

  return () => {
    window.removeEventListener(AUDIT_EVENT_NAME, onLocalUpdate);
    unsubFirestore();
  };
};
