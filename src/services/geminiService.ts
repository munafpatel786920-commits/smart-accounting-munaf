export async function getFinancialInsights(financialData: any, companyName: string, reportType: string) {
  try {
    const response = await fetch("/api/gemini/insights", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ financialData, companyName, reportType }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to generate insights");
    }

    const data = await response.json();
    return data.text;
  } catch (error) {
    console.error("Error fetching financial insights:", error);
    throw error;
  }
}

export async function getNarrationSuggestions(voucherData: { type: string; ledgerName: string; amount: number; items?: any[] }) {
  try {
    const response = await fetch("/api/gemini/narration", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(voucherData),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to generate narration");
    }

    const data = await response.json();
    return data.variations as string[];
  } catch (error) {
    console.error("Error fetching narration suggestions:", error);
    throw error;
  }
}

export interface ParsedBankTransaction {
  date: string;
  description: string;
  referenceNo: string;
  withdrawal: number;
  deposit: number;
  suggestedVoucherType: 'Payment' | 'Receipt' | 'Contra';
  suggestedCounterparty: string;
  suggestedGroup: string;
}

export interface ParseBankStatementResponse {
  bankName: string;
  accountNumberHint: string;
  transactions: ParsedBankTransaction[];
}

export async function parseBankStatement(payload: {
  fileBase64?: string;
  mimeType?: string;
  textContent?: string;
  fileName?: string;
  bankName?: string;
  ledgers?: { name: string; group: string }[];
}): Promise<ParseBankStatementResponse> {
  const response = await fetch("/api/gemini/parse-bank-statement", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || "Failed to scan bank statement");
  }
  return data as ParseBankStatementResponse;
}

export interface ParsedBillItem {
  name: string;
  hsnCode: string;
  quantity: number;
  unit: string;
  rate: number;
  discountPercent: number;
  taxableAmount: number;
  gstRate: number;
}

export interface ParsedPurchaseBillResponse {
  billCategory: 'PURCHASE_INVENTORY' | 'EXPENSE_RECEIPT';
  supplierName: string;
  supplierGstin: string;
  supplierState: string;
  invoiceNumber: string;
  invoiceDate: string;
  paymentStatus: 'PAID_CASH' | 'PAID_BANK' | 'CREDIT_UNPAID';
  paymentModeHint: string;
  suggestedExpenseLedger: string;
  suggestedExpenseGroup: 'Indirect Expenses' | 'Direct Expenses' | 'Fixed Assets';
  taxType: 'INTRA_STATE' | 'INTER_STATE' | 'NO_TAX';
  taxableSubtotal: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOff: number;
  grandTotal: number;
  narration: string;
  items: ParsedBillItem[];
}

export async function parsePurchaseBill(payload: {
  fileBase64: string;
  mimeType: string;
  fileName?: string;
  companyState?: string;
  defaultTaxRate?: number;
  ledgers?: { name: string; group: string; gstNumber?: string }[];
  products?: { name: string; hsnCode?: string; unit?: string; gstRate?: number }[];
}): Promise<ParsedPurchaseBillResponse> {
  const response = await fetch("/api/gemini/parse-purchase-bill", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || "Failed to scan purchase bill or receipt");
  }
  return data as ParsedPurchaseBillResponse;
}

export interface ParsedPriceListItem {
  name: string;
  stockGroup: string;
  hsnCode: string;
  unit: string;
  openingStock: number;
  purchasePrice: number;
  salesPrice: number;
  gstRate: number;
}

export interface ParsedPriceListResponse {
  sourceTitle: string;
  items: ParsedPriceListItem[];
}

export async function parsePriceList(payload: {
  fileBase64?: string;
  mimeType?: string;
  textContent?: string;
  fileName?: string;
  defaultTaxRate?: number;
  existingStockGroups?: string[];
  existingUnits?: string[];
  existingProducts?: string[];
}): Promise<ParsedPriceListResponse> {
  const response = await fetch("/api/gemini/parse-price-list", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || "Failed to scan price list or inventory sheet");
  }
  return data as ParsedPriceListResponse;
}

export interface AssistantVoucherItemDraft {
  productName: string;
  quantity: number;
  rate: number;
  unit?: string;
  gstRate?: number;
  discountPercent?: number;
}

export interface AssistantVoucherDraft {
  voucherType: string;
  date?: string;
  partyName?: string;
  partyGroup?: string;
  accountName?: string;
  counterpartyName?: string;
  counterpartyGroup?: string;
  amount?: number;
  withTax?: boolean;
  isInterState?: boolean;
  gstRate?: number;
  narration?: string;
  items?: AssistantVoucherItemDraft[];
  journalLines?: { ledgerName: string; side: 'Dr' | 'Cr'; amount: number; group?: string }[];
}

export interface AssistantLedgerDraft {
  ledgerName: string;
  ledgerGroup: string;
  openingBalance?: number;
  balanceType?: 'Dr' | 'Cr';
  gstNumber?: string;
  phone?: string;
  state?: string;
}

export interface AssistantProductDraft {
  productName: string;
  stockGroup?: string;
  unit?: string;
  hsnCode?: string;
  openingStock?: number;
  purchasePrice?: number;
  salesPrice?: number;
  gstRate?: number;
}

export interface ParsedPartyCardResponse {
  documentType: 'GST_CERTIFICATE' | 'VISITING_CARD' | 'OTHER';
  partyName: string;
  legalName: string;
  contactPerson: string;
  suggestedGroup: 'Sundry Debtors' | 'Sundry Creditors';
  registrationType: 'Regular' | 'Composition' | 'Unregistered' | 'Consumer';
  gstNumber: string;
  panNumber: string;
  phone: string;
  email: string;
  address: string;
  state: string;
  pincode: string;
}

export async function parsePartyCard(payload: {
  fileBase64: string;
  mimeType: string;
  fileName?: string;
  existingLedgers?: { name: string; gstNumber?: string }[];
}): Promise<ParsedPartyCardResponse> {
  const response = await fetch("/api/gemini/parse-party-card", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || "Failed to scan GST certificate or visiting card");
  }
  return data as ParsedPartyCardResponse;
}

export interface AssistantActionPlan {
  transcript?: string;
  actionType: 'ANSWER' | 'NAVIGATE' | 'OPEN_SCANNER' | 'CREATE_VOUCHER' | 'CREATE_LEDGER' | 'CREATE_PRODUCT' | 'DELETE_VOUCHER';
  reply: string;
  navigationTarget?: {
    route: string;
    label?: string;
    voucherType?: string;
    viewMode?: 'entry' | 'list';
  } | null;
  scannerType?: 'BILL_SCANNER' | 'BANK_SCANNER' | 'INVENTORY_SCANNER' | 'PARTY_SCANNER' | null;
  voucherDraft?: AssistantVoucherDraft | null;
  ledgerDraft?: AssistantLedgerDraft | null;
  productDraft?: AssistantProductDraft | null;
  deleteTarget?: {
    voucherId: string;
    voucherNumber?: string;
    voucherType?: string;
    partyName?: string;
    date?: string;
    totalAmount?: number;
  } | null;
}

export async function askAccountingAssistant(payload: {
  message?: string;
  audioBase64?: string;
  audioMimeType?: string;
  history?: { role: 'user' | 'assistant'; text: string }[];
  context: {
    todayDate: string;
    companyName: string;
    companyState?: string;
    currencySymbol: string;
    defaultTaxRate?: number;
    totals?: Record<string, number>;
    ledgers: { name: string; group: string; balance: number; balanceLabel: string }[];
    products: { name: string; stockQty: number; unit: string; purchasePrice: number; salesPrice: number; gstRate: number }[];
    recentVouchers: { id: string; voucherNumber: string; type: string; date: string; partyName: string; totalAmount: number }[];
  };
}): Promise<AssistantActionPlan> {
  const response = await fetch("/api/gemini/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || "Failed to process assistant instruction");
  }
  return data as AssistantActionPlan;
}
