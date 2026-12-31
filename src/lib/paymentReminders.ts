import { Company, Ledger, Voucher } from '../types';
import { calculateLedgerBalances } from './voucherUtils';
import { formatCurrency } from './utils';

export type ReminderTone = 'POLITE' | 'FIRM' | 'URGENT' | 'HINGLISH';
export type ReminderChannel = 'WHATSAPP' | 'EMAIL' | 'COPY';
export type RiskLevel = 'CRITICAL' | 'HIGH' | 'DUE_SOON' | 'CURRENT';

export interface OverdueInvoiceDetail {
  voucherId?: string;
  voucherNumber: string;
  date: string;
  amount: number;
  pendingAmount: number;
  ageDays: number;
  overdueDays: number;
}

export interface PartyAgeingAlert {
  ledger: Ledger;
  balance: number; // positive pending amount
  creditPeriod: number;
  overdueAmount: number;
  maxAgeDays: number;
  maxOverdueDays: number;
  risk: RiskLevel;
  buckets: {
    d0_15: number;
    d16_30: number;
    d31_60: number;
    d60_plus: number;
  };
  pendingInvoices: OverdueInvoiceDetail[];
}

export interface ReminderLogEntry {
  id: string;
  ledgerId: string;
  ledgerName: string;
  channel: ReminderChannel;
  tone: ReminderTone;
  amount: number;
  overdueDays: number;
  sentAt: string;
}

export interface ReminderRules {
  defaultCreditDays: number;
  minOverdueAmount: number;
  defaultTone: ReminderTone;
  repeatCooldownDays: number;
}

const DEFAULT_RULES: ReminderRules = {
  defaultCreditDays: 30,
  minOverdueAmount: 1,
  defaultTone: 'POLITE',
  repeatCooldownDays: 3,
};

export const loadReminderRules = (companyId: string): ReminderRules => {
  try {
    const raw = localStorage.getItem(`payment_reminder_rules_${companyId}`);
    if (!raw) return DEFAULT_RULES;
    return { ...DEFAULT_RULES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_RULES;
  }
};

export const saveReminderRules = (companyId: string, rules: ReminderRules) => {
  try {
    localStorage.setItem(`payment_reminder_rules_${companyId}`, JSON.stringify(rules));
  } catch {
    // Ignore storage quota errors
  }
};

export const loadReminderLogs = (companyId: string): ReminderLogEntry[] => {
  try {
    const raw = localStorage.getItem(`payment_reminders_log_${companyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const appendReminderLog = (companyId: string, entry: ReminderLogEntry): ReminderLogEntry[] => {
  const existing = loadReminderLogs(companyId);
  const next = [entry, ...existing].slice(0, 200);
  try {
    localStorage.setItem(`payment_reminders_log_${companyId}`, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
};

const daysBetween = (fromIso: string, toIso: string): number => {
  const d1 = new Date(fromIso.slice(0, 10));
  const d2 = new Date(toIso.slice(0, 10));
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 0;
  return Math.max(0, Math.floor((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)));
};

/** Compute party-wise ageing & overdue bill details using FIFO settlement against current balance */
export const computePartyAgeingAlerts = (params: {
  ledgers: Ledger[];
  vouchers: Voucher[];
  mode: 'RECEIVABLES' | 'PAYABLES';
  asOfDate?: string;
  defaultCreditDays?: number;
}): PartyAgeingAlert[] => {
  const {
    ledgers,
    vouchers,
    mode,
    asOfDate = new Date().toISOString().slice(0, 10),
    defaultCreditDays = 30,
  } = params;

  const targetGroup = mode === 'RECEIVABLES' ? 'Sundry Debtors' : 'Sundry Creditors';
  const relevantVouchers = vouchers.filter(
    (v) => v.status !== 'Cancelled' && v.date <= asOfDate
  );

  const liveBalances = calculateLedgerBalances(ledgers, relevantVouchers);
  const results: PartyAgeingAlert[] = [];

  for (const ledger of ledgers) {
    if (!ledger.id || ledger.group !== targetGroup) continue;
    const rawBal = liveBalances[ledger.id] ?? 0;

    // Debtors are positive Dr balances; Creditors are negative Cr balances
    const signedPending = mode === 'RECEIVABLES' ? rawBal : -rawBal;
    if (signedPending <= 0.5) continue;

    const creditPeriod =
      typeof ledger.creditPeriod === 'number' && ledger.creditPeriod >= 0
        ? ledger.creditPeriod
        : defaultCreditDays;

    const invoiceTypes = mode === 'RECEIVABLES' ? ['Sales', 'Debit Note', 'Purchase Return'] : ['Purchase', 'Credit Note', 'Sales Return'];
    const bills = relevantVouchers
      .filter((v) => v.ledgerId === ledger.id && invoiceTypes.includes(v.type))
      .sort((a, b) => b.date.localeCompare(a.date)); // newest first allocates pending balance

    let remaining = signedPending;
    const buckets = { d0_15: 0, d16_30: 0, d31_60: 0, d60_plus: 0 };
    const pendingInvoices: OverdueInvoiceDetail[] = [];

    for (const bill of bills) {
      if (remaining <= 0.01) break;
      const billAmt = Math.max(0, Number(bill.totalAmount || bill.amount || 0));
      if (billAmt <= 0) continue;

      const alloc = Math.min(remaining, billAmt);
      const ageDays = daysBetween(bill.date, asOfDate);
      const overdueDays = Math.max(0, ageDays - creditPeriod);

      if (ageDays <= 15) buckets.d0_15 += alloc;
      else if (ageDays <= 30) buckets.d16_30 += alloc;
      else if (ageDays <= 60) buckets.d31_60 += alloc;
      else buckets.d60_plus += alloc;

      pendingInvoices.push({
        voucherId: bill.id,
        voucherNumber: bill.voucherNumber || 'INV',
        date: bill.date,
        amount: billAmt,
        pendingAmount: alloc,
        ageDays,
        overdueDays,
      });

      remaining -= alloc;
    }

    // Any remaining amount comes from Opening Balance (treat as oldest bucket)
    if (remaining > 0.5) {
      buckets.d60_plus += remaining;
      pendingInvoices.push({
        voucherNumber: 'Opening Balance',
        date: asOfDate,
        amount: remaining,
        pendingAmount: remaining,
        ageDays: Math.max(61, creditPeriod + 30),
        overdueDays: Math.max(30, creditPeriod > 0 ? 30 : 61),
      });
    }

    pendingInvoices.sort((a, b) => b.overdueDays - a.overdueDays || b.ageDays - a.ageDays);

    const overdueAmount = pendingInvoices
      .filter((inv) => inv.overdueDays > 0)
      .reduce((sum, inv) => sum + inv.pendingAmount, 0);
    const maxAgeDays = pendingInvoices.reduce((max, inv) => Math.max(max, inv.ageDays), 0);
    const maxOverdueDays = pendingInvoices.reduce((max, inv) => Math.max(max, inv.overdueDays), 0);

    let risk: RiskLevel = 'CURRENT';
    if (maxOverdueDays >= 30 || buckets.d60_plus > 0) risk = 'CRITICAL';
    else if (maxOverdueDays > 0) risk = 'HIGH';
    else if (maxAgeDays >= Math.max(0, creditPeriod - 7) && creditPeriod > 0) risk = 'DUE_SOON';

    results.push({
      ledger,
      balance: signedPending,
      creditPeriod,
      overdueAmount,
      maxAgeDays,
      maxOverdueDays,
      risk,
      buckets,
      pendingInvoices,
    });
  }

  return results.sort((a, b) => b.maxOverdueDays - a.maxOverdueDays || b.balance - a.balance);
};

/** Generate WhatsApp or Email follow-up message with overdue invoice breakdown */
export const buildPaymentReminderMessage = (params: {
  alert: PartyAgeingAlert;
  company?: Company | null;
  tone: ReminderTone;
  mode: 'RECEIVABLES' | 'PAYABLES';
}): { subject: string; body: string } => {
  const { alert, company, tone, mode } = params;
  const currency = company?.currencySymbol || '₹';
  const companyName = company?.name || 'Smart Accounting';
  const amtText = formatCurrency(alert.balance, currency);
  const overdueText = formatCurrency(alert.overdueAmount, currency);

  const invoiceLines = alert.pendingInvoices
    .slice(0, 6)
    .map((inv) => {
      const tag = inv.overdueDays > 0 ? `${inv.overdueDays}d overdue` : `${inv.ageDays}d old`;
      return `• ${inv.voucherNumber} (${inv.date}) — ${formatCurrency(inv.pendingAmount, currency)} [${tag}]`;
    })
    .join('\n');

  const moreCount = Math.max(0, alert.pendingInvoices.length - 6);
  const extraLine = moreCount > 0 ? `\n• +${moreCount} more pending bill(s)` : '';

  if (mode === 'PAYABLES') {
    return {
      subject: `Payment Schedule Confirmation - ${companyName}`,
      body: `Hello ${alert.ledger.name},\n\nThis is a payment update from *${companyName}*. Our records show a pending payable balance of *${amtText}*.\n\nPending Bills:\n${invoiceLines}${extraLine}\n\nPlease confirm your bank details / latest invoice statement for settlement.\n\nRegards,\n*${companyName}*`,
    };
  }

  if (tone === 'HINGLISH') {
    return {
      subject: `Payment Reminder: ${amtText} Pending - ${companyName}`,
      body: `Namaste *${alert.ledger.name}*,\n\n*${companyName}* ki taraf se polite payment reminder hai. Aapke account mein total *${amtText}* pending hai${alert.overdueAmount > 0 ? ` (jismein *${overdueText}* overdue hai — max ${alert.maxOverdueDays} din)` : ''}.\n\nPending Bills:\n${invoiceLines}${extraLine}\n\nKripya jaldi se payment clear karke confirmation share karein. Agar payment ho chuka hai to is message ko ignore karein.\n\nDhanyavaad!\n*${companyName}*`,
    };
  }

  if (tone === 'URGENT') {
    return {
      subject: `URGENT: Overdue Payment Notice (${overdueText}) - ${companyName}`,
      body: `*URGENT PAYMENT REMINDER*\n\nDear *${alert.ledger.name}*,\n\nDespite our earlier reminders, your account with *${companyName}* has an overdue balance of *${overdueText}* (Total Pending: *${amtText}*, overdue up to *${alert.maxOverdueDays} days*).\n\nOverdue / Pending Bills:\n${invoiceLines}${extraLine}\n\nPlease clear this balance *immediately* and share the payment reference to avoid interruption of services/dispatch.\n\nRegards,\n*${companyName}*`,
    };
  }

  if (tone === 'FIRM') {
    return {
      subject: `Payment Overdue Reminder (${amtText}) - ${companyName}`,
      body: `*PAYMENT FOLLOW-UP*\n\nDear *${alert.ledger.name}*,\n\nThis is a reminder that *${amtText}* is currently outstanding in your account with *${companyName}*${alert.overdueAmount > 0 ? `, including *${overdueText}* past the ${alert.creditPeriod}-day credit term` : ''}.\n\nPending Invoices:\n${invoiceLines}${extraLine}\n\nKindly arrange remittance at the earliest and reply with the UTR/transaction details.\n\nThank you,\n*${companyName}*`,
    };
  }

  return {
    subject: `Gentle Payment Reminder - ${companyName}`,
    body: `*FRIENDLY PAYMENT REMINDER*\n\nDear *${alert.ledger.name}*,\n\nHope you are doing well! This is a gentle reminder from *${companyName}* regarding your pending balance of *${amtText}*${alert.overdueAmount > 0 ? ` (Overdue: *${overdueText}*)` : ''}.\n\nInvoice Details:\n${invoiceLines}${extraLine}\n\nKindly arrange payment at your convenience. Please ignore this message if payment has already been made.\n\nWarm regards,\n*${companyName}*`,
  };
};

export const buildWhatsAppLinks = (phoneRaw: string, text: string) => {
  const digits = (phoneRaw || '').replace(/\D/g, '');
  const formatted = digits.length === 10 ? `91${digits}` : digits;
  const enc = encodeURIComponent(text);
  return {
    formatted,
    webUrl: formatted
      ? `https://api.whatsapp.com/send?phone=${formatted}&text=${enc}`
      : `https://api.whatsapp.com/send?text=${enc}`,
    appUrl: formatted
      ? `whatsapp://send?phone=${formatted}&text=${enc}`
      : `whatsapp://send?text=${enc}`,
  };
};

export const buildMailtoLink = (email: string, subject: string, body: string) => {
  const cleanEmail = (email || '').trim();
  const cleanBody = body.replace(/\*/g, '');
  return `mailto:${encodeURIComponent(cleanEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(cleanBody)}`;
};
