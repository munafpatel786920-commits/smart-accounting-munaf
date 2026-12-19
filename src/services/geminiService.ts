async function postGeminiJson<T>(url: string, payload: unknown, timeoutMs: number = 110000): Promise<T> {
  const startedAt = Date.now();
  const maxRetries = 1;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const elapsed = Date.now() - startedAt;
    const remaining = Math.max(5000, timeoutMs - elapsed);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), remaining);

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const canRetryTransient =
        (response.status === 502 || response.status === 503) &&
        attempt < maxRetries &&
        Date.now() - startedAt < timeoutMs * 0.45;

      if (!contentType.includes("application/json")) {
        if (response.status === 404) {
          throw new Error(
            "AI backend endpoint not found (404). Make sure the deployment includes the /api serverless routes or node server.ts."
          );
        }
        if (response.status === 413) {
          throw new Error(
            "Uploaded file is too large for the server (max ~3 MB PDF). Please upload a smaller PDF or compressed photo."
          );
        }
        if (canRetryTransient) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw new Error(
          `AI server returned an unexpected response (${response.status}). Please refresh or check GEMINI_API_KEY in Environment Variables.`
        );
      }

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (canRetryTransient) {
          await new Promise((r) => setTimeout(r, 1800));
          continue;
        }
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

  throw new Error("AI request failed. Please try again.");
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read selected file."));
    reader.readAsDataURL(blob);
  });
}

async function compressImageFile(file: File, maxDimension = 1800, quality = 0.84): Promise<{ dataUrl: string; mimeType: string } | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode image."));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);

    const outMime = "image/jpeg";
    const dataUrl = canvas.toDataURL(outMime, quality);
    return { dataUrl, mimeType: outMime };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareFileForAiUpload(
  file: File,
  fallbackMime: string
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  const lower = file.name.toLowerCase();
  const isImage = file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp)$/i.test(lower);

  if (isImage && file.size > 400 * 1024) {
    const compressed = await compressImageFile(file, 1800, 0.88);
    if (compressed) {
      const commaIdx = compressed.dataUrl.indexOf(",");
      const base64 = commaIdx >= 0 ? compressed.dataUrl.slice(commaIdx + 1) : compressed.dataUrl;
      if (base64.length <= 3.9 * 1024 * 1024) {
        return { dataUrl: compressed.dataUrl, base64, mimeType: compressed.mimeType };
      }
      const tighter = await compressImageFile(file, 1400, 0.72);
      if (tighter) {
        const idx2 = tighter.dataUrl.indexOf(",");
        return {
          dataUrl: tighter.dataUrl,
          base64: idx2 >= 0 ? tighter.dataUrl.slice(idx2 + 1) : tighter.dataUrl,
          mimeType: tighter.mimeType,
        };
      }
    }
  }

  const dataUrl = await readBlobAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return {
    dataUrl,
    base64,
    mimeType: file.type || fallbackMime,
  };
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
  return postGeminiJson<ParseBankStatementResponse>("/api/gemini/parse-bank-statement", payload, 110000);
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
  return postGeminiJson<ParsedPurchaseBillResponse>("/api/gemini/parse-purchase-bill", payload, 110000);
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
  return postGeminiJson<ParsedPriceListResponse>("/api/gemini/parse-price-list", payload, 110000);
}

export interface AssistantVoucherItemDraft {
  productName: string;
  quantity: number;
  rate: number;
  unit?: string;
  gstRate?: number;
  discountPercent?: number;
  batchNumber?: string;
  manufacturingDate?: string;
  expiryDate?: string;
  sourceGodown?: string;
  destinationGodown?: string;
}

export interface AssistantCostCenterAllocationDraft {
  costCenterName: string;
  categoryName?: string;
  amount: number;
}

export interface AssistantVoucherDraft {
  voucherType: string;
  date?: string;
  orderNumber?: string;
  referenceOrderNo?: string;
  skipStockUpdate?: boolean;
  partyName?: string;
  partyGroup?: string;
  accountName?: string;
  counterpartyName?: string;
  counterpartyGroup?: string;
  sourceGodown?: string;
  destinationGodown?: string;
  amount?: number;
  withTax?: boolean;
  isInterState?: boolean;
  gstRate?: number;
  useRateWiseLedgers?: boolean;
  narration?: string;
  items?: AssistantVoucherItemDraft[];
  costCenterAllocations?: AssistantCostCenterAllocationDraft[];
  journalLines?: {
    ledgerName: string;
    side: 'Dr' | 'Cr';
    amount: number;
    group?: string;
    costCenterAllocations?: AssistantCostCenterAllocationDraft[];
  }[];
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
  openingBatches?: {
    batchNumber: string;
    manufacturingDate?: string;
    expiryDate?: string;
    quantity: number;
    rate?: number;
  }[];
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
  return postGeminiJson<ParsedPartyCardResponse>("/api/gemini/parse-party-card", payload, 110000);
}

export interface AssistantGodownDraft {
  godownName: string;
  alias?: string;
  parentGodown?: string;
  address?: string;
}

export interface AssistantCostCenterDraft {
  costCenterName: string;
  categoryName?: string;
}

export interface AssistantBudgetAllocationDraft {
  targetName: string;
  type?: 'Closing Balance' | 'On Nett Transactions';
  amount: number;
}

export interface AssistantBudgetDraft {
  budgetName: string;
  periodFrom?: string;
  periodTo?: string;
  notes?: string;
  groupAllocations?: AssistantBudgetAllocationDraft[];
  ledgerAllocations?: AssistantBudgetAllocationDraft[];
  costCenterAllocations?: AssistantBudgetAllocationDraft[];
}

export interface AssistantScenarioDraft {
  scenarioName: string;
  includeActuals?: boolean;
  includeVoucherTypes?: string[];
  excludeVoucherTypes?: string[];
  notes?: string;
}

export interface AssistantCompanyDraft {
  companyName: string;
  country?: string;
  state?: string;
  financialYear?: string;
  gstNumber?: string;
  phone?: string;
  email?: string;
  address?: string;
  defaultTaxRate?: number;
  enableGst?: boolean;
  enableGodowns?: boolean;
  enableBatches?: boolean;
  enableCostCenters?: boolean;
  switchToCompany?: boolean;
}

export interface AssistantBatchActionItem {
  actionType: 'CREATE_COMPANY' | 'CREATE_BUDGET' | 'CREATE_SCENARIO' | 'CREATE_VOUCHER' | 'CREATE_LEDGER' | 'CREATE_PRODUCT' | 'CREATE_GODOWN' | 'CREATE_COST_CENTER';
  summary?: string;
  companyDraft?: AssistantCompanyDraft | null;
  budgetDraft?: AssistantBudgetDraft | null;
  scenarioDraft?: AssistantScenarioDraft | null;
  voucherDraft?: AssistantVoucherDraft | null;
  ledgerDraft?: AssistantLedgerDraft | null;
  productDraft?: AssistantProductDraft | null;
  godownDraft?: AssistantGodownDraft | null;
  costCenterDraft?: AssistantCostCenterDraft | null;
}

export interface AssistantActionPlan {
  transcript?: string;
  actionType:
    | 'ANSWER'
    | 'NAVIGATE'
    | 'OPEN_SCANNER'
    | 'CREATE_COMPANY'
    | 'CREATE_BUDGET'
    | 'CREATE_SCENARIO'
    | 'CREATE_VOUCHER'
    | 'CREATE_LEDGER'
    | 'CREATE_PRODUCT'
    | 'CREATE_GODOWN'
    | 'CREATE_COST_CENTER'
    | 'BATCH_ACTIONS'
    | 'DELETE_VOUCHER';
  autoExecute?: boolean;
  reply: string;
  navigationTarget?: {
    route: string;
    label?: string;
    voucherType?: string;
    viewMode?: 'entry' | 'list';
  } | null;
  scannerType?: 'BILL_SCANNER' | 'BANK_SCANNER' | 'INVENTORY_SCANNER' | 'PARTY_SCANNER' | null;
  companyDraft?: AssistantCompanyDraft | null;
  budgetDraft?: AssistantBudgetDraft | null;
  scenarioDraft?: AssistantScenarioDraft | null;
  voucherDraft?: AssistantVoucherDraft | null;
  ledgerDraft?: AssistantLedgerDraft | null;
  productDraft?: AssistantProductDraft | null;
  godownDraft?: AssistantGodownDraft | null;
  costCenterDraft?: AssistantCostCenterDraft | null;
  batchActions?: AssistantBatchActionItem[] | null;
  deleteTarget?: {
    voucherId: string;
    voucherNumber?: string;
    voucherType?: string;
    partyName?: string;
    date?: string;
    totalAmount?: number;
  } | null;
}

export interface AssistantFileAttachment {
  fileName: string;
  mimeType: string;
  fileBase64?: string;
  textContent?: string;
}

export async function askAccountingAssistant(payload: {
  message?: string;
  audioBase64?: string;
  audioMimeType?: string;
  attachment?: AssistantFileAttachment;
  history?: { role: 'user' | 'assistant'; text: string }[];
  context: {
    todayDate: string;
    companyName: string;
    companyState?: string;
    financialYear?: string;
    existingCompanies?: string[];
    existingBudgets?: string[];
    existingScenarios?: string[];
    currencySymbol: string;
    defaultTaxRate?: number;
    totals?: Record<string, number>;
    ledgers: { name: string; group: string; balance: number; balanceLabel: string }[];
    products: { name: string; stockQty: number; unit: string; purchasePrice: number; salesPrice: number; gstRate: number }[];
    godowns?: { name: string; alias?: string; parentGodown?: string; address?: string }[];
    costCenters?: { name: string; categoryName?: string }[];
    recentVouchers: { id: string; voucherNumber: string; type: string; date: string; partyName: string; totalAmount: number }[];
  };
}): Promise<AssistantActionPlan> {
  const timeoutMs = payload.attachment ? 180000 : 110000;
  const data = await postGeminiJson<AssistantActionPlan>("/api/gemini/assistant", payload, timeoutMs);
  if (!data?.reply) {
    throw new Error("Empty response received from AI Assistant.");
  }
  return data;
}
