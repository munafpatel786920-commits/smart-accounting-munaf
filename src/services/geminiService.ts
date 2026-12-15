async function postGeminiJson<T>(url: string, payload: unknown, timeoutMs: number = 60000): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("application/json")) {
      if (response.status === 404) {
        throw new Error("AI backend endpoint not found (404). Make sure the full-stack server is deployed with node server.ts.");
      }
      throw new Error(
        `AI server returned an unexpected response (${response.status}). Please refresh the page or check Settings > Secrets.`
      );
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || `AI request failed (${response.status})`);
    }
    return data as T;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new Error("AI request timed out. Please try again.");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getFinancialInsights(financialData: any, companyName: string, reportType: string): Promise<string> {
  const d = financialData || {};
  const compactData = {
    openingStockValue: Number(d.openingStockValue || 0),
    closingStockValue: Number(d.closingStockValue || 0),
    purchaseTotal: Number(d.purchaseTotal || 0),
    directExpTotal: Number(d.directExpTotal || 0),
    salesTotal: Number(d.salesTotal || 0),
    directIncTotal: Number(d.directIncTotal || 0),
    grossProfit: Number(d.grossProfit || 0),
    indirectExpTotal: Number(d.indirectExpTotal || 0),
    indirectIncTotal: Number(d.indirectIncTotal || 0),
    currentNetProfit: Number(d.currentNetProfit || 0),
    netProfit: Number(d.netProfit || 0),
    totalIncome: Number(d.totalIncome || 0),
    totalExpenses: Number(d.totalExpenses || 0),
    cashBalance: Number(d.cashBalance || 0),
    bankBalance: Number(d.bankBalance || 0),
  };

  const data = await postGeminiJson<{ text?: string }>("/api/gemini/insights", {
    financialData: compactData,
    companyName,
    reportType,
  });

  if (!data?.text) {
    throw new Error("Empty insights response received from AI server.");
  }
  return data.text;
}

export async function getNarrationSuggestions(voucherData: { type: string; ledgerName: string; amount: number; items?: any[] }) {
  const data = await postGeminiJson<{ variations?: string[] }>("/api/gemini/narration", voucherData);
  return data.variations as string[];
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
  return postGeminiJson<ParseBankStatementResponse>("/api/gemini/parse-bank-statement", payload, 60000);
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
  return postGeminiJson<ParsedPurchaseBillResponse>("/api/gemini/parse-purchase-bill", payload, 60000);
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
  return postGeminiJson<ParsedPriceListResponse>("/api/gemini/parse-price-list", payload, 60000);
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
  return postGeminiJson<ParsedPartyCardResponse>("/api/gemini/parse-party-card", payload, 60000);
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
  const data = await postGeminiJson<AssistantActionPlan>("/api/gemini/assistant", payload);
  if (!data?.reply) {
    throw new Error("Empty response received from AI Assistant.");
  }
  return data;
}
