import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import { initializeApp as initAdminApp, getApps as getAdminApps } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getCliPort(): number | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1]) {
      const p = Number(args[i + 1]);
      if (Number.isFinite(p) && p > 0) return p;
    } else if (args[i].startsWith("--port=")) {
      const p = Number(args[i].split("=")[1]);
      if (Number.isFinite(p) && p > 0) return p;
    }
  }
  return undefined;
}

function parseJsonSafe(rawText: string) {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

async function startServer() {
  const app = express();
  const hasDistBuild =
    fs.existsSync(path.join(process.cwd(), "dist", "index.html")) ||
    fs.existsSync(path.join(__dirname, "dist", "index.html"));
  const isDevEnv =
    process.env.NODE_ENV === "development" ||
    process.env.npm_lifecycle_event === "dev" ||
    process.argv.some((a) => a === "--port" || a.startsWith("--port=")) ||
    (process.env.K_SERVICE || "").startsWith("ais-dev-") ||
    (!hasDistBuild && process.env.NODE_ENV !== "production");
  const isProduction = process.env.NODE_ENV === "production" || !isDevEnv;
  const cliPort = getCliPort();
  const envPort = Number(process.env.PORT);
  const PORT = cliPort || (isProduction ? (envPort || 3000) : (envPort && envPort !== 8080 ? envPort : 3000));

  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ limit: '25mb', extended: true }));

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || "",
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });

  const generateWithFallback = async (params: {
    contents: any;
    models?: string[];
    config?: any;
    attemptsPerModel?: number;
    timeoutMs?: number;
  }) => {
    const candidateModels = params.models || [
      "gemini-3.5-flash-lite",
      "gemini-4-hydrogen",
      "gemini-2.5-flash"
    ];
    const timeoutMs = params.timeoutMs || 15000;
    let lastErr: any;
    for (const model of candidateModels) {
      const attempts = params.attemptsPerModel || 1;
      for (let i = 0; i < attempts; i++) {
        try {
          const response = await Promise.race([
            ai.models.generateContent({
              model,
              contents: params.contents,
              config: params.config
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms on ${model}`)), timeoutMs)
            )
          ]);
          if (response && response.text) {
            return response;
          }
        } catch (err: any) {
          lastErr = err;
          const status = err?.status || err?.code;
          console.warn(`Model ${model} attempt ${i + 1} failed: ${status || err?.message}`);
          if (i < attempts - 1) {
            await new Promise((r) => setTimeout(r, 600));
          }
        }
      }
    }
    throw lastErr;
  };

  const generateFallbackFinancialInsights = (financialData: any, companyName: string, reportType: string): string => {
    const comp = companyName || "Company";
    const rep = reportType || "FINANCIAL SUMMARY";
    const d = financialData || {};

    const sales = Number(d.salesTotal || 0);
    const purchase = Number(d.purchaseTotal || 0);
    const gp = Number(d.grossProfit || (sales - purchase));
    const np = Number(d.netProfit || d.currentNetProfit || gp);
    const closingStock = Number(d.closingStockValue || 0);
    const cashBal = Number(d.cashBalance || 0);
    const bankBal = Number(d.bankBalance || 0);

    const gpMargin = sales > 0 ? ((gp / sales) * 100).toFixed(1) : "0.0";
    const npMargin = sales > 0 ? ((np / sales) * 100).toFixed(1) : "0.0";

    const formatINR = (val: number) => `₹${Math.abs(val).toLocaleString('en-IN')}${val < 0 ? ' (Dr/Loss)' : ''}`;

    return `### Financial Analysis & Executive Insights: ${comp}
**Report Source:** ${rep} | **Generated:** Live Financial Analytics

---

#### 1. Executive Summary
- **Revenue & Turnover:** Current sales turnover stands at **${formatINR(sales)}** with total purchases of **${formatINR(purchase)}**.
- **Profitability:** Gross Profit is **${formatINR(gp)}** (${gpMargin}% gross margin), leading to a Net Profit of **${formatINR(np)}** (${npMargin}% net margin).
- **Liquidity & Stock:** Closing inventory on hand is valued at **${formatINR(closingStock)}**, supported by cash & bank balances of **${formatINR(cashBal + bankBal)}**.

#### 2. Key Operational Strengths
- **Positive Operational Spread:** The business demonstrates a healthy spread between product acquisition cost and realized sales volume.
- **Synchronized Ledgers:** Ledger postings remain in continuous double-entry balance across Daybook, Trial Balance, and Profit & Loss.
- **Working Capital Buffer:** Inventory on hand combined with current liquid assets provides adequate coverage for ongoing vendor obligations.

#### 3. Areas of Attention & Risk Management
- **Receivable Aging:** Ensure credit extended to Sundry Debtors is collected systematically within credit period terms to protect cash velocity.
- **Inventory Holding:** Monitor slow-moving stock lines to prevent holding depreciation and optimize warehouse storage space.
- **Tax Compliance Discipline:** Regularly reconcile GSTR-1 outward supplies with purchase tax credits in GSTR-2B before monthly GST filings.

#### 4. Actionable Strategic Recommendations
1. **Accelerate Debt Recovery:** Send automated WhatsApp payment reminders and party statements to top outstanding customer accounts.
2. **Vendor Terms Negotiation:** Seek early settlement cash discounts or extended payment cycles with primary raw material suppliers.
3. **Weekly Bank Reconciliation:** Run BRS matching against uploaded bank statements to detect uncredited cheques and bank charges promptly.`;
  };

  // API Routes
  app.post("/api/gemini/insights", async (req, res) => {
    const { financialData, companyName, reportType } = req.body || {};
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
      bankBalance: Number(d.bankBalance || 0)
    };

    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.json({ text: generateFallbackFinancialInsights(compactData, companyName, reportType) });
      }

      const prompt = `You are a professional financial analyst. 
Analyze the following financial data for the company "${companyName || 'Company'}" from their ${reportType || 'Financial'} report (currency: INR ₹).
Data: ${JSON.stringify(compactData)}

Please provide:
1. A brief executive summary with key financial indicators.
2. Key strengths or positive business trends.
3. Potential areas of concern, risk, or overhead costs.
4. Actionable recommendations to improve profitability and cash flow.

Keep the response professional, concise, and formatted in clean Markdown with clear headings and bullet points.`;

      const response = await generateWithFallback({
        contents: prompt,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        attemptsPerModel: 1,
        timeoutMs: 12000
      });

      res.json({ text: response.text });
    } catch (error: any) {
      console.warn("Gemini Insights API notice:", error?.message || error);
      const fallbackReport = generateFallbackFinancialInsights(compactData, companyName, reportType);
      res.json({ text: fallbackReport });
    }
  });

  app.post("/api/gemini/narration", async (req, res) => {
    try {
      const { type, ledgerName, amount, items } = req.body || {};
      
      const prompt = `Generate a professional accounting narration for the following ${type || 'Transaction'} voucher.
Party/Ledger: ${ledgerName || 'Party'}
Amount: ${amount || 0}
${items ? `Items: ${JSON.stringify(items)}` : ""}

Provide 3 variations:
1. Short and professional
2. Detailed with terms (e.g. Being...)
3. Modern and concise

Format the response as a JSON object: { "variations": ["...", "...", "..."] }`;

      const response = await generateWithFallback({
        contents: prompt,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        config: {
          responseMimeType: "application/json",
        }
      });

      res.json(JSON.parse(response.text));
    } catch (error: any) {
      console.warn("Gemini Narration notice:", error?.message || error);
      res.json({
        variations: [
          `Being amount paid/received towards ${req.body?.ledgerName || 'transaction'}`,
          `Being payment/receipt processed against bill reference for amount ₹${req.body?.amount || 0}`,
          `Being transaction recorded for ${req.body?.type || 'Voucher'}`
        ]
      });
    }
  });

  app.post("/api/gemini/parse-bank-statement", async (req, res) => {
    try {
      const { fileBase64, mimeType, textContent, fileName, bankName, ledgers } = req.body || {};

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "Server scanning service is not configured yet." });
      }

      if (!fileBase64 && (!textContent || String(textContent).trim().length === 0)) {
        return res.status(400).json({ error: "Please upload a PDF, scanned image, Excel, or CSV bank statement." });
      }

      const ledgerHints = Array.isArray(ledgers) && ledgers.length > 0
        ? ledgers
            .slice(0, 120)
            .map((l: any) => `${l.name} (${l.group})`)
            .join(", ")
        : "Cash, Bank Charges, Salary, Rent, Electricity Bill, Interest Received";

      const prompt = `You are a Chartered Accountant & bank statement OCR/data extractor.
Extract EVERY single bank transaction line from the provided bank statement (${fileName || "statement"}${bankName ? `, Target Bank Ledger: ${bankName}` : ""}).

STRICT EXTRACTION RULES:
1. Return ONLY real transaction rows from the statement. Ignore opening/closing/brought-forward summary balance rows unless they represent an actual transaction. Ignore headers, footers, page numbers, and disclaimers.
2. Normalize every transaction "date" strictly to YYYY-MM-DD format (if year is 2 digits like 26, convert to 2026; interpret DD/MM/YYYY or DD-MMM-YYYY accurately).
3. Put money paid out / debit / withdrawal in "withdrawal" (positive number, 0 if deposit). Put money received / credit / deposit in "deposit" (positive number, 0 if withdrawal). Never put both > 0 on the same row.
4. Preserve the full bank narration/particulars cleanly in "description", and extract any Cheque/UTR/IMPS/NEFT/UPI/Ref ID into "referenceNo" (or "" if none).
5. Classify "suggestedVoucherType":
   - Use "Contra" for ATM cash withdrawals, cash deposits into bank, or self/internal transfers between own bank/cash accounts.
   - Use "Payment" for all other withdrawals/debits (UPI/NEFT/RTGS/Cheque payments to vendors, expenses, bank charges, EMI, GST/TDS tax, salary, rent, etc.).
   - Use "Receipt" for all other deposits/credits (customer receipts, NEFT/IMPS/UPI inflows, interest credited, refunds).
6. For "suggestedCounterparty", infer the clean accounting party or ledger name. Match against these existing company ledgers whenever relevant: [${ledgerHints}]. If no match, extract a clean name (e.g. "Bank Charges", "Interest Received", "Cash", or the vendor/customer name extracted from UPI/NEFT narration).
7. Pick "suggestedGroup" from: "Indirect Expenses", "Indirect Incomes", "Sundry Creditors", "Sundry Debtors", "Cash-in-Hand", "Bank Accounts", "Duties & Taxes", or "Loans (Liability)".`;

      const contentsPayload: any = fileBase64 && mimeType
        ? [
            { inlineData: { data: fileBase64, mimeType } },
            { text: prompt }
          ]
        : `${prompt}\n\nBANK STATEMENT TEXT / ROWS:\n${String(textContent).slice(0, 150000)}`;

      const response = await generateWithFallback({
        contents: contentsPayload,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              bankName: { type: Type.STRING },
              accountNumberHint: { type: Type.STRING },
              transactions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: { type: Type.STRING },
                    description: { type: Type.STRING },
                    referenceNo: { type: Type.STRING },
                    withdrawal: { type: Type.NUMBER },
                    deposit: { type: Type.NUMBER },
                    suggestedVoucherType: { type: Type.STRING },
                    suggestedCounterparty: { type: Type.STRING },
                    suggestedGroup: { type: Type.STRING }
                  },
                  required: [
                    "date",
                    "description",
                    "withdrawal",
                    "deposit",
                    "suggestedVoucherType",
                    "suggestedCounterparty",
                    "suggestedGroup"
                  ]
                }
              }
            },
            required: ["transactions"]
          }
        }
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Could not read any transactions from this file. Please upload a clearer statement." });
      }

      const parsed = JSON.parse(rawText);
      const rows = Array.isArray(parsed?.transactions) ? parsed.transactions : [];

      const sanitized = rows
        .map((row: any) => {
          const w = Math.max(0, Number(row.withdrawal) || 0);
          const d = Math.max(0, Number(row.deposit) || 0);
          const vType = row.suggestedVoucherType === 'Contra'
            ? 'Contra'
            : w > 0
              ? 'Payment'
              : row.suggestedVoucherType === 'Receipt' || d > 0
                ? 'Receipt'
                : 'Payment';
          return {
            date: String(row.date || "").trim().slice(0, 10),
            description: String(row.description || "").trim(),
            referenceNo: String(row.referenceNo || "").trim(),
            withdrawal: Number(w.toFixed(2)),
            deposit: Number(d.toFixed(2)),
            suggestedVoucherType: vType as 'Payment' | 'Receipt' | 'Contra',
            suggestedCounterparty: String(row.suggestedCounterparty || "").trim() || (vType === 'Contra' ? 'Cash' : vType === 'Receipt' ? 'Customer Receipt' : 'Misc Expenses'),
            suggestedGroup: String(row.suggestedGroup || "").trim() || (vType === 'Receipt' ? 'Sundry Debtors' : 'Indirect Expenses')
          };
        })
        .filter((row: any) => (row.withdrawal > 0 || row.deposit > 0) && row.date);

      res.json({
        bankName: String(parsed?.bankName || ""),
        accountNumberHint: String(parsed?.accountNumberHint || ""),
        transactions: sanitized
      });
    } catch (error: any) {
      console.error("Bank Statement Scan Error:", error);
      const status = error?.status || 500;
      const msg = error?.message || "Failed to scan bank statement";
      if (status === 400 || /unsupported|mime|invalid/i.test(msg)) {
        return res.status(400).json({ error: "Unsupported or unreadable file format. Please upload a clear PDF, JPG, PNG, CSV, or Excel bank statement." });
      }
      if (status === 429) {
        return res.status(429).json({ error: "Scanning limit reached temporarily. Please wait a few seconds and try again." });
      }
      if (status === 403) {
        return res.status(403).json({ error: "Scanning service permission error. Please try again later." });
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/gemini/parse-purchase-bill", async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName, companyState, defaultTaxRate, ledgers, products } = req.body || {};

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "Server scanning service is not configured yet." });
      }

      if (!fileBase64 || !mimeType) {
        return res.status(400).json({ error: "Please upload a PDF or clear photo (JPG/PNG/WEBP) of the purchase bill or expense receipt." });
      }

      const supplierHints = Array.isArray(ledgers) && ledgers.length > 0
        ? ledgers
            .slice(0, 100)
            .map((l: any) => `${l.name}${l.gstNumber ? ` [GSTIN:${l.gstNumber}]` : ""} (${l.group})`)
            .join(", ")
        : "Cash, Sundry Creditors, Office Expenses";

      const productHints = Array.isArray(products) && products.length > 0
        ? products
            .slice(0, 100)
            .map((p: any) => `${p.name}${p.hsnCode ? ` [HSN:${p.hsnCode}]` : ""} (${p.unit || "Pcs"}, ${p.gstRate || 0}% GST)`)
            .join(", ")
        : "";

      const prompt = `You are an expert Chartered Accountant and OCR bill extractor.
Analyze the uploaded Supplier Purchase Invoice or Expense Receipt (${fileName || "bill"}${companyState ? `, Buyer Company State: ${companyState}` : ""}).

STRICT EXTRACTION RULES:
1. Classify "billCategory":
   - Use "PURCHASE_INVENTORY" if this is a goods/merchandise/raw-material/inventory tax invoice with product line items.
   - Use "EXPENSE_RECEIPT" if this is an expense bill or receipt (e.g., electricity/utility bill, fuel receipt, rent, courier, restaurant/travel, internet/phone bill, repair, stationery/office expense, professional fee).
2. Extract supplier/vendor details:
   - "supplierName": Clean vendor/shop/biller name. Match existing ledger name from [${supplierHints}] if the bill is clearly from that party or GSTIN.
   - "supplierGstin": 15-character GSTIN if present (else "").
   - "supplierState": State name from vendor address or GSTIN state code if recognizable (else "").
   - "invoiceNumber": Exact Bill/Invoice/Receipt number (else "").
   - "invoiceDate": Strictly normalized to YYYY-MM-DD (convert DD/MM/YYYY or DD-MMM-YY accurately; if missing return today's likely date or "").
3. Payment & Expense classification:
   - "paymentStatus": "PAID_CASH" if cash receipt/paid in cash, "PAID_BANK" if paid via UPI/Card/Bank/NEFT, or "CREDIT_UNPAID" for regular credit tax invoices.
   - "paymentModeHint": Short label like "Cash", "UPI", "Card", "Bank", or "Credit".
   - "suggestedExpenseLedger": For expense receipts, suggest a clean ledger name (match from [${supplierHints}] if relevant, e.g., "Electricity Expenses", "Fuel & Conveyance", "Printing & Stationery", "Repair & Maintenance", "Telephone & Internet", "Office Expenses"). For inventory purchase, set "Purchase A/c".
   - "suggestedExpenseGroup": One of "Indirect Expenses", "Direct Expenses", or "Fixed Assets".
4. Tax & Totals (all numeric values >= 0, use 0 if not charged):
   - "taxType": "INTER_STATE" if IGST is charged (or vendor state differs from ${companyState || "buyer state"}), "INTRA_STATE" if CGST/SGST is charged, or "NO_TAX" if tax-free/composition/receipt without GST breakup.
   - "taxableSubtotal": Pre-tax total amount. If bill only shows a single grand total without tax breakup, set taxableSubtotal = grandTotal and taxes = 0.
   - "cgstAmount", "sgstAmount", "igstAmount": Exact tax amounts printed on the bill.
   - "roundOff": Any round-off adjustment amount (positive number if added, else 0).
   - "grandTotal": Final Net Payable / Total bill amount.
5. Line Items ("items"):
   - Extract EVERY product/service item row cleanly (if expense receipt has no tabular items, include 1 summary item with quantity=1 and rate=taxableSubtotal).
   - Match "name" to [${productHints}] when the item is clearly the same product.
   - Normalize "unit" (e.g., "Pcs", "Nos", "Kg", "Ltr", "Box", "Mtr").
   - Default "gstRate" to line GST% or ${Number(defaultTaxRate) || 18} if taxable without per-item %.`;

      const response = await generateWithFallback({
        contents: [
          { inlineData: { data: fileBase64, mimeType } },
          { text: prompt }
        ],
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              billCategory: { type: Type.STRING },
              supplierName: { type: Type.STRING },
              supplierGstin: { type: Type.STRING },
              supplierState: { type: Type.STRING },
              invoiceNumber: { type: Type.STRING },
              invoiceDate: { type: Type.STRING },
              paymentStatus: { type: Type.STRING },
              paymentModeHint: { type: Type.STRING },
              suggestedExpenseLedger: { type: Type.STRING },
              suggestedExpenseGroup: { type: Type.STRING },
              taxType: { type: Type.STRING },
              taxableSubtotal: { type: Type.NUMBER },
              cgstAmount: { type: Type.NUMBER },
              sgstAmount: { type: Type.NUMBER },
              igstAmount: { type: Type.NUMBER },
              roundOff: { type: Type.NUMBER },
              grandTotal: { type: Type.NUMBER },
              narration: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    hsnCode: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    unit: { type: Type.STRING },
                    rate: { type: Type.NUMBER },
                    discountPercent: { type: Type.NUMBER },
                    taxableAmount: { type: Type.NUMBER },
                    gstRate: { type: Type.NUMBER }
                  },
                  required: ["name", "quantity", "unit", "rate", "taxableAmount"]
                }
              }
            },
            required: [
              "billCategory",
              "supplierName",
              "invoiceDate",
              "taxableSubtotal",
              "grandTotal",
              "items"
            ]
          }
        }
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Could not read bill details from this file. Please upload a clearer photo or PDF." });
      }

      const parsed = JSON.parse(rawText);
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const sanitizedItems = rawItems
        .map((it: any) => {
          const qty = Math.max(0.001, Number(it.quantity) || 1);
          const rate = Math.max(0, Number(it.rate) || 0);
          const disc = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
          const computedTaxable = Number((qty * rate * (1 - disc / 100)).toFixed(2));
          const taxable = Math.max(0, Number(it.taxableAmount) || computedTaxable);
          return {
            name: String(it.name || "").trim() || "Purchased Item",
            hsnCode: String(it.hsnCode || "").trim(),
            quantity: qty,
            unit: String(it.unit || "Pcs").trim() || "Pcs",
            rate: rate > 0 ? Number(rate.toFixed(2)) : Number((taxable / qty).toFixed(2)),
            discountPercent: Number(disc.toFixed(2)),
            taxableAmount: Number(taxable.toFixed(2)),
            gstRate: Math.max(0, Number(it.gstRate) || 0)
          };
        })
        .filter((it: any) => it.taxableAmount > 0 || it.rate > 0);

      const cgst = Math.max(0, Number(parsed?.cgstAmount) || 0);
      const sgst = Math.max(0, Number(parsed?.sgstAmount) || 0);
      const igst = Math.max(0, Number(parsed?.igstAmount) || 0);
      const itemsSum = sanitizedItems.reduce((s: number, it: any) => s + it.taxableAmount, 0);
      const taxableSubtotal = Math.max(0, Number(parsed?.taxableSubtotal) || itemsSum);
      const grandTotal = Math.max(0, Number(parsed?.grandTotal) || (taxableSubtotal + cgst + sgst + igst));

      res.json({
        billCategory: parsed?.billCategory === 'EXPENSE_RECEIPT' ? 'EXPENSE_RECEIPT' : 'PURCHASE_INVENTORY',
        supplierName: String(parsed?.supplierName || "").trim() || "Cash / Misc Vendor",
        supplierGstin: String(parsed?.supplierGstin || "").trim().toUpperCase(),
        supplierState: String(parsed?.supplierState || "").trim(),
        invoiceNumber: String(parsed?.invoiceNumber || "").trim(),
        invoiceDate: String(parsed?.invoiceDate || "").trim().slice(0, 10),
        paymentStatus: ['PAID_CASH', 'PAID_BANK', 'CREDIT_UNPAID'].includes(parsed?.paymentStatus)
          ? parsed.paymentStatus
          : 'CREDIT_UNPAID',
        paymentModeHint: String(parsed?.paymentModeHint || "").trim(),
        suggestedExpenseLedger: String(parsed?.suggestedExpenseLedger || "").trim() || "Office Expenses",
        suggestedExpenseGroup: ['Indirect Expenses', 'Direct Expenses', 'Fixed Assets'].includes(parsed?.suggestedExpenseGroup)
          ? parsed.suggestedExpenseGroup
          : 'Indirect Expenses',
        taxType: ['INTRA_STATE', 'INTER_STATE', 'NO_TAX'].includes(parsed?.taxType)
          ? parsed.taxType
          : igst > 0
            ? 'INTER_STATE'
            : (cgst > 0 || sgst > 0)
              ? 'INTRA_STATE'
              : 'NO_TAX',
        taxableSubtotal: Number(taxableSubtotal.toFixed(2)),
        cgstAmount: Number(cgst.toFixed(2)),
        sgstAmount: Number(sgst.toFixed(2)),
        igstAmount: Number(igst.toFixed(2)),
        roundOff: Number((Number(parsed?.roundOff) || 0).toFixed(2)),
        grandTotal: Number(grandTotal.toFixed(2)),
        narration: String(parsed?.narration || "").trim(),
        items: sanitizedItems
      });
    } catch (error: any) {
      console.error("Purchase Bill Scan Error:", error);
      const status = error?.status || 500;
      const msg = error?.message || "Failed to scan purchase bill or receipt";
      if (status === 400 || /unsupported|mime|invalid/i.test(msg)) {
        return res.status(400).json({ error: "Unsupported or unreadable file. Please upload a clear PDF or JPG/PNG bill photo." });
      }
      if (status === 429) {
        return res.status(429).json({ error: "Scanning limit reached temporarily. Please wait a few seconds and try again." });
      }
      if (status === 403) {
        return res.status(403).json({ error: "Scanning service permission error. Please try again later." });
      }
      res.status(500).json({ error: msg });
    }
  });

  const GST_STATE_CODES: Record<string, string> = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh"
  };

  app.post("/api/gemini/parse-party-card", async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName, existingLedgers } = req.body || {};

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "Server scanning service is not configured yet." });
      }

      if (!fileBase64 || !mimeType) {
        return res.status(400).json({ error: "Please upload a clear photo (JPG/PNG/WEBP) or PDF of a GST Certificate or Visiting Card." });
      }

      const ledgerHints = Array.isArray(existingLedgers) && existingLedgers.length > 0
        ? existingLedgers
            .slice(0, 80)
            .map((l: any) => `${l.name}${l.gstNumber ? ` [GSTIN:${l.gstNumber}]` : ""}`)
            .join(", ")
        : "";

      const prompt = `You are an expert Indian Chartered Accountant and OCR document parser.
Analyze the uploaded document (${fileName || "document"}), which is a GST Registration Certificate (e.g. Form GST REG-06) OR a Business / Visiting Card.

Existing Party Ledgers (for reference): [${ledgerHints}]

STRICT EXTRACTION RULES:
1. Classify "documentType":
   - "GST_CERTIFICATE" if it is a GST Registration Certificate / tax registration document.
   - "VISITING_CARD" if it is a business card / visiting card / letterhead.
   - "OTHER" otherwise.
2. Business / Party Name:
   - "partyName": Best clean display name for the ledger (on a GST certificate, prefer Trade Name if available, otherwise Legal Name; on a visiting card, extract the Company / Firm / Shop Name, or person's business name if no firm name).
   - "legalName": Legal Name / Proprietor Name if printed separately from Trade Name (else "").
   - "contactPerson": Individual / Proprietor / Partner / Contact Person name if shown (else "").
3. Account Group & Tax Classification:
   - "suggestedGroup": "Sundry Debtors" (Customer) by default, or "Sundry Creditors" (Supplier / Vendor) only if the document explicitly marks vendor/supplier.
   - "registrationType": "Composition" if clearly marked Composition Dealer; "Regular" if GSTIN (15-char) is present or Regular taxpayer; else "Unregistered".
4. Tax & Identity Numbers:
   - "gstNumber": Exact 15-character uppercase Indian GSTIN (no spaces), e.g., "24ABCDE1234F1Z5" (else "").
   - "panNumber": Exact 10-character uppercase PAN (no spaces), e.g., "ABCDE1234F". Note: In a 15-character GSTIN, characters 3 to 12 are the PAN; extract PAN even if not separately printed! Return "" only if neither PAN nor GSTIN is present.
5. Contact & Location Details:
   - "phone": Primary phone / mobile number cleanly formatted (digits/+ only or separated if two, e.g. "9876543210"; else "").
   - "email": Email address (lowercase; else "").
   - "address": Clean full Principal Place of Business / office / shop street address (building, road, area, city; else "").
   - "state": Full Indian State / UT name cleanly formatted (e.g., "Gujarat", "Maharashtra", "Delhi", "Karnataka", "Tamil Nadu", "Rajasthan", etc.; infer from GSTIN first 2 digits if not explicitly printed; else "").
   - "pincode": 6-digit PIN code if visible (else "").`;

      const response = await generateWithFallback({
        contents: [
          { inlineData: { data: fileBase64, mimeType } },
          { text: prompt }
        ],
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              documentType: { type: Type.STRING },
              partyName: { type: Type.STRING },
              legalName: { type: Type.STRING },
              contactPerson: { type: Type.STRING },
              suggestedGroup: { type: Type.STRING },
              registrationType: { type: Type.STRING },
              gstNumber: { type: Type.STRING },
              panNumber: { type: Type.STRING },
              phone: { type: Type.STRING },
              email: { type: Type.STRING },
              address: { type: Type.STRING },
              state: { type: Type.STRING },
              pincode: { type: Type.STRING }
            },
            required: ["documentType", "partyName", "registrationType"]
          }
        }
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Could not read party details from this file. Please upload a clearer photo or PDF." });
      }

      const parsed = JSON.parse(rawText);
      const gstNumber = String(parsed?.gstNumber || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 15);
      let panNumber = String(parsed?.panNumber || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10);
      if (!panNumber && gstNumber.length === 15) {
        panNumber = gstNumber.slice(2, 12);
      }

      let state = String(parsed?.state || "").trim();
      if (!state && gstNumber.length >= 2) {
        const code = gstNumber.slice(0, 2);
        if (GST_STATE_CODES[code]) {
          state = GST_STATE_CODES[code];
        }
      }

      const regType = ['Regular', 'Composition', 'Unregistered', 'Consumer'].includes(parsed?.registrationType)
        ? parsed.registrationType
        : gstNumber.length === 15
          ? 'Regular'
          : 'Unregistered';

      res.json({
        documentType: ['GST_CERTIFICATE', 'VISITING_CARD', 'OTHER'].includes(parsed?.documentType)
          ? parsed.documentType
          : gstNumber
            ? 'GST_CERTIFICATE'
            : 'VISITING_CARD',
        partyName: String(parsed?.partyName || "").trim() || "New Party",
        legalName: String(parsed?.legalName || "").trim(),
        contactPerson: String(parsed?.contactPerson || "").trim(),
        suggestedGroup: parsed?.suggestedGroup === 'Sundry Creditors' ? 'Sundry Creditors' : 'Sundry Debtors',
        registrationType: regType,
        gstNumber,
        panNumber,
        phone: String(parsed?.phone || "").trim(),
        email: String(parsed?.email || "").trim().toLowerCase(),
        address: String(parsed?.address || "").trim(),
        state,
        pincode: String(parsed?.pincode || "").replace(/\D/g, "").slice(0, 6)
      });
    } catch (error: any) {
      console.error("Party Card Scan Error:", error);
      const status = error?.status || 500;
      const msg = error?.message || "Failed to scan GST certificate or visiting card";
      if (status === 400 || /unsupported|mime|invalid/i.test(msg)) {
        return res.status(400).json({ error: "Unsupported or unreadable file. Please upload a clear JPG, PNG, WEBP, or PDF file." });
      }
      if (status === 429) {
        return res.status(429).json({ error: "Scanning limit reached temporarily. Please wait a few seconds and try again." });
      }
      if (status === 403) {
        return res.status(403).json({ error: "Scanning service permission error. Please try again later." });
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/gemini/parse-price-list", async (req, res) => {
    try {
      const {
        fileBase64,
        mimeType,
        textContent,
        fileName,
        defaultTaxRate,
        existingStockGroups,
        existingUnits,
        existingProducts
      } = req.body || {};

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "Server scanning service is not configured yet." });
      }

      if (!fileBase64 && (!textContent || String(textContent).trim().length === 0)) {
        return res.status(400).json({ error: "Please upload a PDF, photo, Excel, or CSV inventory sheet / price list." });
      }

      const groupHintStr = Array.isArray(existingStockGroups) && existingStockGroups.length > 0
        ? existingStockGroups.slice(0, 60).join(", ")
        : "Primary";
      const unitHintStr = Array.isArray(existingUnits) && existingUnits.length > 0
        ? existingUnits.slice(0, 40).join(", ")
        : "Pcs, Kg, Ltr, Mtr, Box, Nos";
      const productHintStr = Array.isArray(existingProducts) && existingProducts.length > 0
        ? existingProducts.slice(0, 120).join(", ")
        : "";

      const prompt = `You are an expert Inventory & Price List data extractor for accounting ERP software.
Extract EVERY stock item / product row from the uploaded Inventory Sheet, Supplier Price List, or Product Catalogue (${fileName || "catalogue"}).

STRICT EXTRACTION RULES:
1. Extract ONLY real product/item rows. Ignore title headers, company address lines, terms & conditions, page numbers, and total/summary footer rows.
2. "name": Clean, readable product/item name (if a product clearly matches one in [${productHintStr}], reuse that exact spelling).
3. "stockGroup": Product category or brand group (match from [${groupHintStr}] when appropriate, otherwise use the section heading or "Primary").
4. "hsnCode": HSN / SAC code if present on the sheet (else "").
5. "unit": Normalize measurement unit cleanly (prefer matching [${unitHintStr}] — e.g. "Pcs", "Nos", "Kg", "Ltr", "Mtr", "Box", "Set", "Pair"; default "Pcs").
6. "openingStock": Current/Opening quantity if listed as stock on hand (>= 0, else 0).
7. "purchasePrice": Cost / Dealer / Landing / Purchase Rate (>= 0, else 0).
8. "salesPrice": MRP / Selling / Retail / Sales Rate (>= 0, else 0). If only one rate column exists on a price list, put it in "salesPrice" (and leave "purchasePrice" as 0 unless labeled cost/purchase).
9. "gstRate": Tax/GST percentage (e.g., 0, 5, 12, 18, 28). Default to ${Number(defaultTaxRate) || 18} if unspecified.`;

      const contentsPayload: any = fileBase64 && mimeType
        ? [
            { inlineData: { data: fileBase64, mimeType } },
            { text: prompt }
          ]
        : `${prompt}\n\nINVENTORY / PRICE LIST TEXT:\n${String(textContent).slice(0, 150000)}`;

      const response = await generateWithFallback({
        contents: contentsPayload,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sourceTitle: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    stockGroup: { type: Type.STRING },
                    hsnCode: { type: Type.STRING },
                    unit: { type: Type.STRING },
                    openingStock: { type: Type.NUMBER },
                    purchasePrice: { type: Type.NUMBER },
                    salesPrice: { type: Type.NUMBER },
                    gstRate: { type: Type.NUMBER }
                  },
                  required: ["name", "unit", "purchasePrice", "salesPrice", "gstRate"]
                }
              }
            },
            required: ["items"]
          }
        }
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Could not read any stock items from this file. Please upload a clearer document." });
      }

      const parsed = JSON.parse(rawText);
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const sanitized = rawItems
        .map((it: any) => ({
          name: String(it.name || "").trim(),
          stockGroup: String(it.stockGroup || "").trim() || "Primary",
          hsnCode: String(it.hsnCode || "").trim(),
          unit: String(it.unit || "").trim() || "Pcs",
          openingStock: Math.max(0, Number(it.openingStock) || 0),
          purchasePrice: Number(Math.max(0, Number(it.purchasePrice) || 0).toFixed(2)),
          salesPrice: Number(Math.max(0, Number(it.salesPrice) || 0).toFixed(2)),
          gstRate: Math.min(100, Math.max(0, Number(it.gstRate) || 0))
        }))
        .filter((it: any) => it.name.length > 0);

      res.json({
        sourceTitle: String(parsed?.sourceTitle || ""),
        items: sanitized
      });
    } catch (error: any) {
      console.error("Price List Scan Error:", error);
      const status = error?.status || 500;
      const msg = error?.message || "Failed to scan price list or inventory sheet";
      if (status === 400 || /unsupported|mime|invalid/i.test(msg)) {
        return res.status(400).json({ error: "Unsupported or unreadable file. Please upload a clear PDF, photo, Excel, or CSV file." });
      }
      if (status === 429) {
        return res.status(429).json({ error: "Scanning limit reached temporarily. Please wait a few seconds and try again." });
      }
      if (status === 403) {
        return res.status(403).json({ error: "Scanning service permission error. Please try again later." });
      }
      res.status(500).json({ error: msg });
    }
  });

  const fallbackAssistantResponse = (resolvedText: string, ctx: any) => {
    const lower = String(resolvedText || "").toLowerCase().trim();
    const totals = ctx?.totals || {};
    const ledgers = Array.isArray(ctx?.ledgers) ? ctx.ledgers : [];
    const products = Array.isArray(ctx?.products) ? ctx.products : [];
    const currency = ctx?.currencySymbol || "₹";

    // 1. Navigation intents
    if (/daybook|day\s*book/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Daybook khola ja raha hai jahan aap aaj ki sabhi vouchers aur entries dekh sakte hain.",
        navigationTarget: { route: "/reports?type=DAYBOOK", label: "Daybook" }
      };
    }
    if (/profit|loss|p&l|p\s*and\s*l|p\s*\/?\s*l/i.test(lower) && /kholo|open|dikhao|show|report/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Profit & Loss Account report open kiya ja raha hai.",
        navigationTarget: { route: "/reports?type=PL", label: "Profit & Loss" }
      };
    }
    if (/balance\s*sheet|bs/i.test(lower) && /kholo|open|dikhao|show|report/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Balance Sheet report open ki ja rahi hai.",
        navigationTarget: { route: "/reports?type=BS", label: "Balance Sheet" }
      };
    }
    if (/trial\s*balance/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Trial Balance report open ho rahi hai.",
        navigationTarget: { route: "/reports?type=TRIAL", label: "Trial Balance" }
      };
    }
    if (/\bgst\b|gstr/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "GST Returns report (GSTR-1 / GSTR-3B) open ho raha hai.",
        navigationTarget: { route: "/reports?type=GST", label: "GST Reports" }
      };
    }
    if (/brs|bank\s*reconciliation/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Bank Reconciliation (BRS) page open ho raha hai.",
        navigationTarget: { route: "/reports?type=BRS", label: "Bank Reconciliation" }
      };
    }
    if (/inventory|stock\s*item|products|items/i.test(lower) && /kholo|open|dikhao|show|list/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Inventory & Stock Items page open ho raha hai.",
        navigationTarget: { route: "/inventory", label: "Inventory" }
      };
    }
    if (/ledger|khata|parties/i.test(lower) && /kholo|open|dikhao|show|list/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Ledgers & Parties master open ho raha hai.",
        navigationTarget: { route: "/ledgers", label: "Ledgers" }
      };
    }
    if (/voucher|entry/i.test(lower) && /kholo|open|dikhao|show|list/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "Vouchers entry page open kiya ja raha hai.",
        navigationTarget: { route: "/vouchers", label: "Vouchers" }
      };
    }
    if (/settings|setting|configuration/i.test(lower)) {
      return {
        actionType: "NAVIGATE",
        reply: "System Settings page open ho raha hai.",
        navigationTarget: { route: "/settings", label: "Settings" }
      };
    }

    // 2. Scanner intents
    if (/bank\s*statement|statement.*scan|passbook/i.test(lower)) {
      return {
        actionType: "OPEN_SCANNER",
        reply: "Bank Statement Scanner khola ja raha hai. Aap PDF, Excel ya photo upload karke transactions seedha import kar sakte hain.",
        scannerType: "BANK_SCANNER"
      };
    }
    if (/bill.*scan|invoice.*scan|receipt.*scan|parcha|kharcha.*scan|purchase.*scan/i.test(lower)) {
      return {
        actionType: "OPEN_SCANNER",
        reply: "Purchase Bill & Expense Receipt Scanner open kiya ja raha hai.",
        scannerType: "BILL_SCANNER"
      };
    }
    if (/visiting.*card|gst.*certificate|card.*scan|party.*scan/i.test(lower)) {
      return {
        actionType: "OPEN_SCANNER",
        reply: "Party / GST Certificate & Visiting Card Scanner open kiya ja raha hai.",
        scannerType: "PARTY_SCANNER"
      };
    }
    if (/price\s*list|catalogue|rate\s*list|inventory.*scan/i.test(lower)) {
      return {
        actionType: "OPEN_SCANNER",
        reply: "Price List & Inventory Scanner open kiya ja raha hai.",
        scannerType: "INVENTORY_SCANNER"
      };
    }

    // 3. Balance / Financial questions
    if (/cash.*balance|cash.*kitna|rokad/i.test(lower)) {
      const cash = totals.cashBalance ?? 0;
      return {
        actionType: "ANSWER",
        reply: `Aapka current Cash-in-Hand balance **${currency}${Number(cash).toLocaleString('en-IN')}** hai.`
      };
    }
    if (/bank.*balance|bank.*kitna/i.test(lower)) {
      const bank = totals.bankBalance ?? 0;
      return {
        actionType: "ANSWER",
        reply: `Aapka total Bank balance **${currency}${Number(bank).toLocaleString('en-IN')}** hai.`
      };
    }
    if (/sales.*kitn|bikri|total\s*sale/i.test(lower)) {
      const s = totals.salesTotal ?? 0;
      return {
        actionType: "ANSWER",
        reply: `Current financial year me total Sales turnover **${currency}${Number(s).toLocaleString('en-IN')}** hui hai.`
      };
    }
    if (/purchase.*kitn|kharidi|total\s*purchase/i.test(lower)) {
      const p = totals.purchaseTotal ?? 0;
      return {
        actionType: "ANSWER",
        reply: `Total Purchases **${currency}${Number(p).toLocaleString('en-IN')}** recorded hain.`
      };
    }
    if (/profit|munafa|fayda/i.test(lower)) {
      const np = totals.netProfit ?? 0;
      const gp = totals.grossProfit ?? 0;
      return {
        actionType: "ANSWER",
        reply: `Aapka Gross Profit **${currency}${Number(gp).toLocaleString('en-IN')}** aur Net Profit **${currency}${Number(np).toLocaleString('en-IN')}** hai.`
      };
    }

    // 4. Specific party ledger balance
    for (const l of ledgers) {
      if (l.name && lower.includes(l.name.toLowerCase())) {
        return {
          actionType: "ANSWER",
          reply: `**${l.name}** (${l.group}) ka current balance **${l.balanceLabel || (currency + l.balance)}** hai.`
        };
      }
    }

    // 5. Specific product stock query
    for (const p of products) {
      if (p.name && lower.includes(p.name.toLowerCase())) {
        return {
          actionType: "ANSWER",
          reply: `**${p.name}** ka available stock **${p.stockQty} ${p.unit || 'Pcs'}** hai (Sale Rate: ${currency}${p.salesPrice}, Cost: ${currency}${p.purchasePrice}).`
        };
      }
    }

    // 6. Voucher creation intent parsing
    const amtMatch = lower.match(/(?:rs\.?|inr|₹|\bamt\b|\bamount\b)?\s*(\d+(?:,\d+)*(?:\.\d+)?)/i);
    const detectedAmount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0;

    if (/\b(?:sale|sales)\b/i.test(lower) && detectedAmount > 0) {
      let party = "Cash";
      for (const l of ledgers) {
        if (l.name && lower.includes(l.name.toLowerCase())) {
          party = l.name;
          break;
        }
      }
      return {
        actionType: "CREATE_VOUCHER",
        reply: `Maine **${party}** ke liye **${currency}${detectedAmount.toLocaleString('en-IN')}** ki Sales entry ka draft taiyar kar diya hai. Kripya niche confirm kijiye:`,
        voucherDraft: {
          voucherType: "Sales",
          partyName: party,
          partyGroup: "Sundry Debtors",
          withTax: true,
          gstRate: ctx.defaultTaxRate || 18,
          amount: detectedAmount,
          date: ctx.todayDate || new Date().toISOString().split('T')[0],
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

    if (/\bpayment\b/i.test(lower) && detectedAmount > 0) {
      let party = "Expenses";
      for (const l of ledgers) {
        if (l.name && lower.includes(l.name.toLowerCase())) {
          party = l.name;
          break;
        }
      }
      return {
        actionType: "CREATE_VOUCHER",
        reply: `Maine **${party}** ke liye **${currency}${detectedAmount.toLocaleString('en-IN')}** ka Payment voucher draft taiyar kiya hai. Please review karke confirm kijiye:`,
        voucherDraft: {
          voucherType: "Payment",
          accountName: "Cash",
          counterpartyName: party,
          counterpartyGroup: "Indirect Expenses",
          amount: detectedAmount,
          date: ctx.todayDate || new Date().toISOString().split('T')[0],
          narration: `Being payment processed towards ${party}`
        }
      };
    }

    if (/\breceipt\b/i.test(lower) && detectedAmount > 0) {
      let party = "Customer Receipt";
      for (const l of ledgers) {
        if (l.name && lower.includes(l.name.toLowerCase())) {
          party = l.name;
          break;
        }
      }
      return {
        actionType: "CREATE_VOUCHER",
        reply: `Maine **${party}** se **${currency}${detectedAmount.toLocaleString('en-IN')}** ka Receipt voucher draft plan kiya hai. Confirm karne ke liye button click karein:`,
        voucherDraft: {
          voucherType: "Receipt",
          accountName: "Cash",
          counterpartyName: party,
          counterpartyGroup: "Sundry Debtors",
          amount: detectedAmount,
          date: ctx.todayDate || new Date().toISOString().split('T')[0],
          narration: `Being payment received from ${party}`
        }
      };
    }

    return {
      actionType: "ANSWER",
      reply: `Namaste! Main aapka Smart Accounting Assistant hoon. Aap mujhse kisi bhi ledger ka balance, turnover, ya report pooch sakte hain, jaise:
- *"Cash & Bank balance kitna hai?"*
- *"Sales Rs 10,000 Ramesh Traders ko banao"*
- *"Daybook ya Profit & Loss report kholo"*
- *"Bank statement ya Bill scan karo"*`
    };
  };

  app.post("/api/gemini/assistant", async (req, res) => {
    const { message, audioBase64, audioMimeType, history, context } = req.body || {};
    let resolvedText = String(message || "").trim();
    let transcript = "";
    const ctx = context || {};

    try {
      // Audio transcription if audio is provided
      if (audioBase64 && audioMimeType && process.env.GEMINI_API_KEY) {
        try {
          const transcribeRes = await ai.models.generateContent({
            model: "gemini-3.5-transcribe",
            contents: {
              parts: [
                { inlineData: { data: audioBase64, mimeType: audioMimeType } },
                { text: "Transcribe this spoken accounting instruction accurately, preserving numbers, amounts, GST rates, item names, party names, and the speaker's original language (Hindi, Hinglish, English, Gujarati, Marathi, etc.). Output only the transcribed text." }
              ]
            }
          });
          transcript = (transcribeRes.text || "").trim();
          if (!resolvedText) {
            resolvedText = transcript;
          }
        } catch (audioErr: any) {
          console.warn("Voice transcription fallback attempt:", audioErr?.message);
          try {
            const fallbackVoice = await ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: {
                parts: [
                  { inlineData: { data: audioBase64, mimeType: audioMimeType } },
                  { text: "Transcribe this audio instruction into plain text:" }
                ]
              }
            });
            transcript = (fallbackVoice.text || "").trim();
            if (!resolvedText) resolvedText = transcript;
          } catch (e) {
            console.warn("Voice transcription unavailable, proceeding with typed text or fallback");
          }
        }
      }

      if (!resolvedText) {
        if (transcript) {
          resolvedText = transcript;
        } else {
          return res.json({
            actionType: "ANSWER",
            reply: "Kripya apna accounting instruction boliye ya type kijiye (jaise: 'Cash balance kitna hai' ya 'Sales entry banao')."
          });
        }
      }

      // If no API key configured on this deployment, run smart built-in accounting engine
      if (!process.env.GEMINI_API_KEY) {
        const localPlan = fallbackAssistantResponse(resolvedText, ctx);
        return res.json({
          transcript: transcript || undefined,
          ...localPlan
        });
      }

      const ledgersSummary = Array.isArray(ctx.ledgers)
        ? ctx.ledgers.slice(0, 120).map((l: any) => `${l.name} (${l.group}, Bal:${l.balanceLabel || l.balance})`).join("; ")
        : "";
      const productsSummary = Array.isArray(ctx.products)
        ? ctx.products.slice(0, 120).map((p: any) => `${p.name} (Stock:${p.stockQty} ${p.unit}, Buy:${p.purchasePrice}, Sell:${p.salesPrice}, GST:${p.gstRate}%)`).join("; ")
        : "";
      const recentVouchersSummary = Array.isArray(ctx.recentVouchers)
        ? ctx.recentVouchers.slice(0, 60).map((v: any) => `[id:${v.id}] #${v.voucherNumber} ${v.type} ${v.date} ${v.partyName} Amt:${v.totalAmount}`).join("; ")
        : "";
      const historyStr = Array.isArray(history) && history.length > 0
        ? history.slice(-6).map((h: any) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`).join("\n")
        : "";

      const systemPrompt = `You are the built-in Multilingual Smart Accounting Assistant for this business ERP software.
Today's Date: ${ctx.todayDate || new Date().toISOString().split('T')[0]}
Company: "${ctx.companyName || 'Company'}" | State: ${ctx.companyState || 'India'} | Currency: ${ctx.currencySymbol || '₹'} | Default GST%: ${ctx.defaultTaxRate ?? 18}
Financial Totals: ${JSON.stringify(ctx.totals || {})}

EXISTING LEDGERS (with live balances):
${ledgersSummary || "None yet"}

EXISTING STOCK ITEMS (with live quantities):
${productsSummary || "None yet"}

RECENT VOUCHERS (newest first):
${recentVouchersSummary || "None yet"}

STRICT INSTRUCTIONS:
1. ALWAYS respond in "reply" using the EXACT SAME LANGUAGE & STYLE as the user (e.g., if user speaks/writes Hinglish, reply in natural Hinglish; if Hindi Devanagari, reply in Hindi; if Gujarati, reply in Gujarati; if English, reply in English).
2. Understand the user's intent and choose ONE "actionType":
   - "ANSWER": User asks a question about balances, profit/loss, sales, purchases, receivables/payables, stock levels, or needs accounting guidance. Give accurate numbers directly from the live context above!
   - "NAVIGATE": User wants to open/view a page or report. Pick exact "route":
     "/dashboard", "/vouchers", "/ledgers", "/groups", "/inventory", "/godowns", "/cost-centers", "/budgets", "/reports", "/reports?type=DAYBOOK", "/reports?type=PL", "/reports?type=BS", "/reports?type=TRIAL", "/reports?type=STOCK", "/reports?type=GST", "/reports?type=BRS", "/reports?type=LEDGER", "/reports?type=OUTSTANDING", "/settings", "/company", "/payroll".
     Optionally set "voucherType" if navigating to vouchers (e.g. "Sales", "Purchase", "Payment", "Receipt", "Contra", "Journal") and "viewMode" ("entry" or "list").
   - "OPEN_SCANNER": User wants to open a document scanner:
     "scannerType": "BILL_SCANNER" (Purchase Bill / Expense Receipt scan), "BANK_SCANNER" (Bank Statement scan), "INVENTORY_SCANNER" (Price List / Stock Sheet scan), or "PARTY_SCANNER" (GST Certificate / Visiting Card scan for Customer or Supplier ledger).
   - "CREATE_VOUCHER": User wants to create a Sales, Purchase, Payment, Receipt, Contra, Journal, Credit Note, or Debit Note entry.
     - For Sales / Purchase / Credit Note / Debit Note (Invoice mode): fill "partyName", "partyGroup" ("Sundry Debtors" for Sales/Credit Note, "Sundry Creditors" for Purchase/Debit Note), "withTax" (boolean — true if GST/tax mentioned or standard taxable invoice, false if cash/no-tax specified), "gstRate", "items" ([{ productName, quantity, rate, unit, gstRate, discountPercent }]), "date" (YYYY-MM-DD, default todayDate unless user says yesterday/kal/specific date), "narration". If user gives an amount for Sales/Purchase without specific items, put 1 service/goods item with rate=amount and qty=1 AND set "amount"=amount.
     - For Payment / Receipt / Contra (Normal mode): ALWAYS set positive numeric "amount" (> 0) and leave "items" empty. Fill "accountName" (e.g. "Cash" or matching Bank ledger name), "counterpartyName" (party/expense/income name), "counterpartyGroup" ("Indirect Expenses", "Indirect Incomes", "Sundry Creditors", "Sundry Debtors", "Cash-in-Hand", or "Bank Accounts"), "amount", "date", "narration". If the user did not specify any amount for Payment/Receipt/Contra, use actionType="ANSWER" to politely ask for the amount instead of setting amount=0. Note: In Contra, if withdrawing cash from bank, accountName="Cash" and counterpartyName=<Bank Name>; if depositing cash into bank, accountName=<Bank Name> and counterpartyName="Cash".
     - For Journal: fill "journalLines" ([{ ledgerName, side: "Dr" | "Cr", amount, group }]), "date", "narration".
   - "CREATE_LEDGER": User wants to add a new party, bank, cash, or expense/income ledger. Fill "ledgerDraft": { ledgerName, ledgerGroup, openingBalance, balanceType ("Dr"|"Cr"), gstNumber, phone, state }.
   - "CREATE_PRODUCT": User wants to add a new stock item. Fill "productDraft": { productName, stockGroup, unit, hsnCode, openingStock, purchasePrice, salesPrice, gstRate }.
   - "DELETE_VOUCHER": User explicitly instructs to delete/remove a specific existing voucher. Match it from RECENT VOUCHERS and fill "deleteTarget": { voucherId, voucherNumber, voucherType, partyName, date, totalAmount }. If no matching voucher is found, return actionType="ANSWER" explaining cleanly which recent vouchers exist.
3. Never invent fake database figures when answering "ANSWER" queries. If something is ambiguous (like deleting without specifying which voucher), use "ANSWER" to clarify cleanly.`;

      const userTurn = historyStr
        ? `RECENT CHAT:\n${historyStr}\n\nCURRENT INSTRUCTION:\n${resolvedText}`
        : `CURRENT INSTRUCTION:\n${resolvedText}`;

      const assistantSchema = {
        type: Type.OBJECT,
        properties: {
          actionType: { type: Type.STRING },
          reply: { type: Type.STRING },
          navigationTarget: {
            type: Type.OBJECT,
            properties: {
              route: { type: Type.STRING },
              label: { type: Type.STRING },
              voucherType: { type: Type.STRING },
              viewMode: { type: Type.STRING }
            }
          },
          scannerType: { type: Type.STRING },
          voucherDraft: {
            type: Type.OBJECT,
            properties: {
              voucherType: { type: Type.STRING },
              date: { type: Type.STRING },
              partyName: { type: Type.STRING },
              partyGroup: { type: Type.STRING },
              accountName: { type: Type.STRING },
              counterpartyName: { type: Type.STRING },
              counterpartyGroup: { type: Type.STRING },
              amount: { type: Type.NUMBER },
              withTax: { type: Type.BOOLEAN },
              isInterState: { type: Type.BOOLEAN },
              gstRate: { type: Type.NUMBER },
              narration: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    productName: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    rate: { type: Type.NUMBER },
                    unit: { type: Type.STRING },
                    gstRate: { type: Type.NUMBER },
                    discountPercent: { type: Type.NUMBER }
                  }
                }
              },
              journalLines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    ledgerName: { type: Type.STRING },
                    side: { type: Type.STRING },
                    amount: { type: Type.NUMBER },
                    group: { type: Type.STRING }
                  }
                }
              }
            }
          },
          ledgerDraft: {
            type: Type.OBJECT,
            properties: {
              ledgerName: { type: Type.STRING },
              ledgerGroup: { type: Type.STRING },
              openingBalance: { type: Type.NUMBER },
              balanceType: { type: Type.STRING },
              gstNumber: { type: Type.STRING },
              phone: { type: Type.STRING },
              state: { type: Type.STRING }
            }
          },
          productDraft: {
            type: Type.OBJECT,
            properties: {
              productName: { type: Type.STRING },
              stockGroup: { type: Type.STRING },
              unit: { type: Type.STRING },
              hsnCode: { type: Type.STRING },
              openingStock: { type: Type.NUMBER },
              purchasePrice: { type: Type.NUMBER },
              salesPrice: { type: Type.NUMBER },
              gstRate: { type: Type.NUMBER }
            }
          },
          deleteTarget: {
            type: Type.OBJECT,
            properties: {
              voucherId: { type: Type.STRING },
              voucherNumber: { type: Type.STRING },
              voucherType: { type: Type.STRING },
              partyName: { type: Type.STRING },
              date: { type: Type.STRING },
              totalAmount: { type: Type.NUMBER }
            }
          }
        },
        required: ["actionType", "reply"]
      };

      const response = await generateWithFallback({
        contents: userTurn,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash"],
        attemptsPerModel: 1,
        timeoutMs: 12000,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: assistantSchema
        }
      });

      const rawText = (response.text || "").trim();
      if (!rawText) {
        throw new Error("Empty assistant response");
      }

      const parsed = parseJsonSafe(rawText);
      res.json({
        transcript: transcript || undefined,
        actionType: String(parsed?.actionType || "ANSWER"),
        reply: String(parsed?.reply || ""),
        navigationTarget: parsed?.navigationTarget || null,
        scannerType: parsed?.scannerType || null,
        voucherDraft: parsed?.voucherDraft || null,
        ledgerDraft: parsed?.ledgerDraft || null,
        productDraft: parsed?.productDraft || null,
        deleteTarget: parsed?.deleteTarget || null
      });
    } catch (error: any) {
      console.warn("AI Assistant fallback notice:", error?.message || error);
      // Guarantee response via local accounting assistant engine
      const fallbackPlan = fallbackAssistantResponse(resolvedText, ctx);
      res.json({
        transcript: transcript || undefined,
        ...fallbackPlan
      });
    }
  });

  app.post("/api/admin/delete-user", async (req, res) => {
    try {
      const { uid, email } = req.body;
      if (!uid && !email) {
        return res.status(400).json({ error: "Missing user UID or email" });
      }

      // Initialize firebase-admin if not already initialized
      if (getAdminApps().length === 0) {
        initAdminApp({
          projectId: "apt-memento-485612-d6",
        });
      }

      const authAdmin = getAdminAuth();

      if (uid) {
        // Try deleting user by UID first
        try {
          await authAdmin.deleteUser(uid);
          console.log(`Successfully deleted user UID: ${uid} from Auth`);
        } catch (authError: any) {
          console.warn(`Auth delete failed for UID ${uid}, trying email:`, authError.message);
          if (email) {
            const userRecord = await authAdmin.getUserByEmail(email);
            await authAdmin.deleteUser(userRecord.uid);
            console.log(`Successfully deleted user with email: ${email} from Auth`);
          } else {
            throw authError;
          }
        }
      } else if (email) {
        // Delete by email directly
        const userRecord = await authAdmin.getUserByEmail(email);
        await authAdmin.deleteUser(userRecord.uid);
        console.log(`Successfully deleted user with email: ${email} after looking up UID: ${userRecord.uid}`);
      }

      res.json({ success: true, message: "User deleted from Firebase Auth successfully." });
    } catch (error: any) {
      console.error("Error in delete-user endpoint:", error);
      res.status(500).json({ error: error.message || "Failed to delete user from Auth" });
    }
  });

  // Static serving for production & Vite middleware for development
  const cwdDist = path.join(process.cwd(), 'dist');
  const localDist = path.join(__dirname, 'dist');
  const distPath = fs.existsSync(path.join(cwdDist, 'index.html'))
    ? cwdDist
    : fs.existsSync(path.join(localDist, 'index.html'))
      ? localDist
      : __dirname;

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        }
      }
    }));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
