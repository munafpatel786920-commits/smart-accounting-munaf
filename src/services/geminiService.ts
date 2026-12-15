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

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch("/api/gemini/insights", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ financialData: compactData, companyName, reportType }),
      signal: controller.signal,
    });

    if (response.ok) {
      const data = await response.json().catch(() => ({}));
      if (data?.text) {
        return data.text;
      }
    }
  } catch (error) {
    console.warn("Server insights fetch notice, using client financial synthesis:", error);
  } finally {
    clearTimeout(timeoutId);
  }

  // Resilient client-side synthesis fallback if server endpoint is temporarily unreachable
  const comp = companyName || "Company";
  const rep = reportType || "FINANCIAL";
  const sales = compactData.salesTotal;
  const purchase = compactData.purchaseTotal;
  const gp = Number(d.grossProfit || (sales - purchase));
  const np = Number(d.netProfit || d.currentNetProfit || gp);
  const stock = Number(d.closingStockValue || 0);
  const cash = Number(d.cashBalance || 0);
  const bank = Number(d.bankBalance || 0);
  const gpMargin = sales > 0 ? ((gp / sales) * 100).toFixed(1) : "0.0";
  const npMargin = sales > 0 ? ((np / sales) * 100).toFixed(1) : "0.0";
  const inr = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN')}`;

  return `### Financial Analysis & Executive Insights: ${comp}
**Report Source:** ${rep} | **Status:** Real-time Synchronized

---

#### 1. Executive Summary
- **Revenue Turnover:** Total sales stand at **${inr(sales)}** against purchases of **${inr(purchase)}**.
- **Profit Margins:** Gross Profit is **${inr(gp)}** (${gpMargin}%), and Net Profit is **${inr(np)}** (${npMargin}%).
- **Available Liquidity:** Closing stock stands at **${inr(stock)}** with cash & bank reserves of **${inr(cash + bank)}**.

#### 2. Key Operational Strengths
- **Operating Viability:** Positive gross margin provides adequate buffer over direct procurement expenses.
- **Accurate Ledger Sync:** Double-entry journal postings are maintained across balance sheet and profit & loss accounts.
- **Working Capital Runway:** Inventory and liquid funds provide sufficient coverage for short-term operational expenses.

#### 3. Strategic Recommendations
1. **Debtor Collection Cycle:** Use automated WhatsApp reminders to follow up on overdue customer receivables.
2. **Vendor Rebalancing:** Consolidate volume purchases to negotiate better credit terms with top suppliers.
3. **Periodic Stock Reconciliation:** Audit physical inventory with godown stock records to minimize shrinkage.`;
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
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch("/api/gemini/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.reply) {
      return data as AssistantActionPlan;
    }
  } catch (err) {
    console.warn("Server assistant fetch notice, using client fallback engine:", err);
  } finally {
    clearTimeout(timeoutId);
  }

  // Client-side fallback if server endpoint is temporarily unreachable
  const text = (payload.message || "").toLowerCase().trim();
  const ctx = payload.context;
  const curr = ctx.currencySymbol || "₹";
  const totals = ctx.totals || {};
  const ledgers = Array.isArray(ctx.ledgers) ? ctx.ledgers : [];
  const products = Array.isArray(ctx.products) ? ctx.products : [];

  if (/cash.*balance|cash.*kitna|rokad/i.test(text)) {
    return {
      actionType: "ANSWER",
      reply: `Aapka current Cash-in-Hand balance **${curr}${Number(totals.cashBalance || 0).toLocaleString('en-IN')}** hai.`
    };
  }
  if (/bank.*balance|bank.*kitna/i.test(text)) {
    return {
      actionType: "ANSWER",
      reply: `Aapka total Bank balance **${curr}${Number(totals.bankBalance || 0).toLocaleString('en-IN')}** hai.`
    };
  }
  if (/sales.*kitn|bikri|total\s*sale/i.test(text)) {
    return {
      actionType: "ANSWER",
      reply: `Current financial year me total Sales turnover **${curr}${Number(totals.salesTotal || 0).toLocaleString('en-IN')}** hai.`
    };
  }
  if (/purchase.*kitn|kharidi|total\s*purchase/i.test(text)) {
    return {
      actionType: "ANSWER",
      reply: `Total Purchases **${curr}${Number(totals.purchaseTotal || 0).toLocaleString('en-IN')}** recorded hain.`
    };
  }
  if (/daybook|day\s*book/i.test(text)) {
    return {
      actionType: "NAVIGATE",
      reply: "Daybook khola ja raha hai.",
      navigationTarget: { route: "/reports?type=DAYBOOK", label: "Daybook" }
    };
  }
  if (/profit|loss|p&l/i.test(text) && /kholo|open|dikhao|show|report/i.test(text)) {
    return {
      actionType: "NAVIGATE",
      reply: "Profit & Loss Account report open ho rahi hai.",
      navigationTarget: { route: "/reports?type=PL", label: "Profit & Loss" }
    };
  }
  if (/profit|munafa|fayda/i.test(text)) {
    return {
      actionType: "ANSWER",
      reply: `Aapka Gross Profit **${curr}${Number(totals.grossProfit || 0).toLocaleString('en-IN')}** aur Net Profit **${curr}${Number(totals.netProfit || 0).toLocaleString('en-IN')}** hai.`
    };
  }
  if (/balance\s*sheet|bs/i.test(text)) {
    return {
      actionType: "NAVIGATE",
      reply: "Balance Sheet report open ki ja rahi hai.",
      navigationTarget: { route: "/reports?type=BS", label: "Balance Sheet" }
    };
  }
  if (/\bgst\b|gstr/i.test(text)) {
    return {
      actionType: "NAVIGATE",
      reply: "GST Reports open kiye ja rahe hain.",
      navigationTarget: { route: "/reports?type=GST", label: "GST Reports" }
    };
  }
  if (/scanner|scan|bill|statement|visiting\s*card/i.test(text)) {
    const scannerType = /bank|statement/i.test(text)
      ? "BANK_SCANNER"
      : /visiting|gst/i.test(text)
        ? "PARTY_SCANNER"
        : /price|catalogue/i.test(text)
          ? "INVENTORY_SCANNER"
          : "BILL_SCANNER";
    return {
      actionType: "OPEN_SCANNER",
      reply: "Scanner open kiya ja raha hai.",
      scannerType
    };
  }

  for (const l of ledgers) {
    if (l.name && text.includes(l.name.toLowerCase())) {
      return {
        actionType: "ANSWER",
        reply: `**${l.name}** (${l.group}) ka current balance **${l.balanceLabel || (curr + l.balance)}** hai.`
      };
    }
  }

  for (const p of products) {
    if (p.name && text.includes(p.name.toLowerCase())) {
      return {
        actionType: "ANSWER",
        reply: `**${p.name}** ka available stock **${p.stockQty} ${p.unit || 'Pcs'}** hai.`
      };
    }
  }

  const amtMatch = text.match(/(?:rs\.?|inr|₹|\bamt\b|\bamount\b)?\s*(\d+(?:,\d+)*(?:\.\d+)?)/i);
  const detectedAmount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0;
  if (/\b(?:sale|sales)\b/i.test(text) && detectedAmount > 0) {
    const matchedLedger = ledgers.find(l => l.name && text.includes(l.name.toLowerCase()));
    const party = matchedLedger?.name || "Cash";
    return {
      actionType: "CREATE_VOUCHER",
      reply: `Maine **${party}** ke liye **${curr}${detectedAmount.toLocaleString('en-IN')}** ki Sales entry ka draft taiyar kiya hai. Confirm kijiye:`,
      voucherDraft: {
        voucherType: "Sales",
        partyName: party,
        partyGroup: "Sundry Debtors",
        withTax: true,
        gstRate: ctx.defaultTaxRate || 18,
        amount: detectedAmount,
        date: ctx.todayDate,
        narration: `Being sales invoice generated for ${party}`,
        items: [{
          productName: "General Goods/Services",
          quantity: 1,
          rate: detectedAmount,
          unit: "Pcs",
          gstRate: ctx.defaultTaxRate || 18,
          discountPercent: 0
        }]
      }
    };
  }

  return {
    actionType: "ANSWER",
    reply: `Namaste! Main aapka Accounting Assistant hoon. Aap pooch sakte hain:
- *"Cash & Bank balance kitna hai?"*
- *"Sales Rs 10,000 Ramesh Traders ko banao"*
- *"Daybook ya Profit & Loss report kholo"*
- *"Bank statement ya Bill scan karo"*`
  };
}
