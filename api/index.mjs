import express from "express";
import crypto from "crypto";
import { GoogleGenAI, Type } from "@google/genai";

function parseJsonSafe(rawText) {
  const cleaned = String(rawText || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new SyntaxError("Invalid JSON response returned by AI.");
  }
}

function getConfiguredApiKey() {
  const raw = (process.env.GEMINI_API_KEY || process.env.API_KEY || "").trim();
  if (!raw || raw === "MY_GEMINI_API_KEY") return "";
  return raw;
}

let cachedKey = "";
let cachedAi = null;
let cachedAudioAi = null;

function getAiClients() {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    return { apiKey: "", ai: null, audioAi: null };
  }
  if (!cachedAi || !cachedAudioAi || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return { apiKey, ai: cachedAi, audioAi: cachedAudioAi };
}

function mapGeminiError(error, fallbackMsg = "Gemini AI request failed.") {
  const statusNum = Number(error?.status || error?.code || 0);
  const msg = String(error?.message || error || "");
  if (error?.code === "API_KEY_MISSING") {
    return {
      status: 503,
      code: "API_KEY_MISSING",
      message:
        "GEMINI_API_KEY is missing on the server. Add GEMINI_API_KEY in your deployment Environment Variables (or AI Studio Settings > Secrets) and redeploy.",
    };
  }
  if (
    /API_KEY_INVALID|API key not valid|invalid api key/i.test(msg) ||
    (statusNum === 400 && /key/i.test(msg))
  ) {
    return {
      status: 400,
      code: "API_KEY_INVALID",
      message:
        "Gemini API key is invalid. Please check GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
    };
  }
  if (statusNum === 403 || /PERMISSION_DENIED|permission/i.test(msg)) {
    return {
      status: 403,
      code: "PERMISSION_DENIED",
      message:
        "Gemini API permission denied. Please check your GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
    };
  }
  if (statusNum === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return {
      status: 429,
      code: "RESOURCE_EXHAUSTED",
      message:
        "Gemini API quota/rate limit exceeded. Please wait a moment or check your billing-enabled API key.",
    };
  }
  if (/timeout/i.test(msg)) {
    return {
      status: 504,
      code: "UPSTREAM_TIMEOUT",
      message: "Gemini AI took too long to respond. Please try again.",
    };
  }
  if (statusNum === 503 || /UNAVAILABLE|high demand/i.test(msg)) {
    return {
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "Gemini AI service is experiencing high demand. Please try again shortly.",
    };
  }
  if (statusNum === 400 && /unsupported|mime|invalid/i.test(msg)) {
    return {
      status: 400,
      code: "INVALID_DOCUMENT",
      message: "Unsupported or unreadable file. Please upload a clearer PDF, image, Excel, or CSV file.",
    };
  }
  return {
    status: statusNum >= 400 && statusNum < 600 ? statusNum : 502,
    code: "GEMINI_ERROR",
    message: msg || fallbackMsg,
  };
}

async function generateWithFallback(params) {
  const { ai } = getAiClients();
  if (!ai) {
    const err = new Error("GEMINI_API_KEY is missing.");
    err.code = "API_KEY_MISSING";
    throw err;
  }
  const candidateModels = params.models || [
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen",
  ];
  const baseTimeoutMs = params.timeoutMs || 18000;
  const attempts = params.attemptsPerModel || 2;
  const totalBudgetMs = params.totalTimeoutMs || Math.max(baseTimeoutMs * 2 + 12000, 75000);
  const deadline = Date.now() + totalBudgetMs;
  const timedOutModels = new Set();
  let lastErr;
  for (let attempt = 0; attempt < attempts; attempt++) {
    for (const model of candidateModels) {
      if (attempt > 0 && timedOutModels.has(model)) {
        continue;
      }
      const remainingBudget = deadline - Date.now();
      if (remainingBudget < 5000) {
        break;
      }
      const isGemini4 = /^gemini-4-/i.test(model);
      const targetModelTimeout = isGemini4 ? Math.max(baseTimeoutMs, 28000) : Math.max(baseTimeoutMs, 15000);
      const perModelTimeout = Math.min(targetModelTimeout, Math.max(5000, remainingBudget - 1000));
      const baseConfig = params.config ? { ...params.config } : {};
      if (isGemini4 && !baseConfig.thinkingConfig) {
        baseConfig.thinkingConfig = { thinkingLevel: "low" };
      }
      const controller = new AbortController();
      baseConfig.abortSignal = controller.signal;
      let timerId;
      try {
        const response = await Promise.race([
          ai.models.generateContent({
            model,
            contents: params.contents,
            config: baseConfig,
          }),
          new Promise((_, reject) => {
            timerId = setTimeout(() => {
              try {
                controller.abort();
              } catch {
                // ignore abort errors
              }
              reject(new Error(`Timeout after ${perModelTimeout}ms on ${model}`));
            }, perModelTimeout);
          }),
        ]);
        const extractedText =
          (typeof response?.text === "string" ? response.text : "") ||
          (response?.candidates?.[0]?.content?.parts || [])
            .map((p) => (typeof p?.text === "string" ? p.text : ""))
            .join("");
        if (extractedText && extractedText.trim()) {
          return { ...response, text: extractedText };
        }
        const finishReason = response?.candidates?.[0]?.finishReason || "EMPTY_RESPONSE";
        throw new Error(`Empty text from ${model} (${finishReason})`);
      } catch (err) {
        lastErr = err;
        const mapped = mapGeminiError(err);
        if (mapped.code === "UPSTREAM_TIMEOUT" || err?.name === "AbortError") {
          timedOutModels.add(model);
        }
        console.log(`[AI fallback] ${model} round ${attempt + 1} (${mapped.code})`);
        if (mapped.code === "API_KEY_INVALID" || mapped.code === "PERMISSION_DENIED") {
          throw err;
        }
        if (mapped.code === "SERVICE_UNAVAILABLE" || mapped.code === "RESOURCE_EXHAUSTED") {
          const sleepMs = Math.min(400 + Math.floor(Math.random() * 350), Math.max(0, deadline - Date.now() - 5000));
          if (sleepMs > 0) {
            await new Promise((r) => setTimeout(r, sleepMs));
          }
        }
      } finally {
        if (timerId) clearTimeout(timerId);
      }
    }
    if (attempt < attempts - 1) {
      const remainingAfterRound = deadline - Date.now();
      if (remainingAfterRound < 8000) {
        break;
      }
      const backoffMs = Math.min(
        700 * Math.pow(2, attempt) + Math.floor(Math.random() * 300),
        Math.max(0, remainingAfterRound - 6000)
      );
      if (backoffMs > 0) {
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }
  }
  throw lastErr || new Error("No response returned from Gemini.");
}

const GST_STATE_CODES = {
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
  "38": "Ladakh",
};

export function mountApiRoutes(app) {
  app.get("/api/gemini/health", (_req, res) => {
    const apiKey = getConfiguredApiKey();
    res.json({
      ok: true,
      geminiConfigured: Boolean(apiKey),
      nodeEnv: process.env.NODE_ENV || "unset",
      service: process.env.VERCEL_URL || process.env.K_SERVICE || "local",
      platform: process.env.VERCEL ? "vercel" : "node",
    });
  });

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
      bankBalance: Number(d.bankBalance || 0),
    };

    try {
      if (!getConfiguredApiKey()) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Vercel Environment Variables (or AI Studio Settings > Secrets) and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      const prompt = `You are a professional financial analyst. 
Analyze the following financial data for the company "${companyName || "Company"}" from their ${reportType || "Financial"} report (currency: INR ₹).
Data: ${JSON.stringify(compactData)}

Please provide:
1. A brief executive summary with key financial indicators.
2. Key strengths or positive business trends.
3. Potential areas of concern, risk, or overhead costs.
4. Actionable recommendations to improve profitability and cash flow.

Keep the response professional, concise, and formatted in clean Markdown with clear headings and bullet points.`;

      const response = await generateWithFallback({
        contents: prompt,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: 18000,
        totalTimeoutMs: 45000,
      });

      res.json({ text: response.text });
    } catch (error) {
      console.error("Gemini Insights API error:", error);
      const mapped = mapGeminiError(error, "Failed to generate AI financial insights.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post("/api/gemini/narration", async (req, res) => {
    try {
      const { type, ledgerName, amount, items } = req.body || {};

      const prompt = `Generate a professional accounting narration for the following ${type || "Transaction"} voucher.
Party/Ledger: ${ledgerName || "Party"}
Amount: ${amount || 0}
${items ? `Items: ${JSON.stringify(items)}` : ""}

Provide 3 variations:
1. Short and professional
2. Detailed with terms (e.g. Being...)
3. Modern and concise

Format the response as a JSON object: { "variations": ["...", "...", "..."] }`;

      if (!getConfiguredApiKey()) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      const response = await generateWithFallback({
        contents: prompt,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: 15000,
        totalTimeoutMs: 40000,
        config: {
          responseMimeType: "application/json",
        },
      });

      res.json(parseJsonSafe(response.text || "{}"));
    } catch (error) {
      console.error("Gemini Narration API error:", error);
      const mapped = mapGeminiError(error, "Failed to generate narration suggestions.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post("/api/gemini/parse-bank-statement", async (req, res) => {
    try {
      const { fileBase64, mimeType, textContent, fileName, bankName, ledgers } = req.body || {};

      if (!getConfiguredApiKey()) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      if (!fileBase64 && (!textContent || String(textContent).trim().length === 0)) {
        return res.status(400).json({ error: "Please upload a PDF, scanned image, Excel, or CSV bank statement." });
      }

      const ledgerHints =
        Array.isArray(ledgers) && ledgers.length > 0
          ? ledgers
              .slice(0, 120)
              .map((l) => `${l.name} (${l.group})`)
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

      const contentsPayload =
        fileBase64 && mimeType
          ? [{ inlineData: { data: fileBase64, mimeType } }, { text: prompt }]
          : `${prompt}\n\nBANK STATEMENT TEXT / ROWS:\n${String(textContent).slice(0, 150000)}`;

      const response = await generateWithFallback({
        contents: contentsPayload,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: 30000,
        totalTimeoutMs: 80000,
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
                    suggestedGroup: { type: Type.STRING },
                  },
                  required: [
                    "date",
                    "description",
                    "withdrawal",
                    "deposit",
                    "suggestedVoucherType",
                    "suggestedCounterparty",
                    "suggestedGroup",
                  ],
                },
              },
            },
            required: ["transactions"],
          },
        },
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Could not read any transactions from this file. Please upload a clearer statement." });
      }

      const parsed = parseJsonSafe(rawText);
      const rows = Array.isArray(parsed?.transactions) ? parsed.transactions : [];

      const sanitized = rows
        .map((row) => {
          const w = Math.max(0, Number(row.withdrawal) || 0);
          const d = Math.max(0, Number(row.deposit) || 0);
          const vType =
            row.suggestedVoucherType === "Contra"
              ? "Contra"
              : w > 0
                ? "Payment"
                : row.suggestedVoucherType === "Receipt" || d > 0
                  ? "Receipt"
                  : "Payment";
          return {
            date: String(row.date || "").trim().slice(0, 10),
            description: String(row.description || "").trim(),
            referenceNo: String(row.referenceNo || "").trim(),
            withdrawal: Number(w.toFixed(2)),
            deposit: Number(d.toFixed(2)),
            suggestedVoucherType: vType,
            suggestedCounterparty:
              String(row.suggestedCounterparty || "").trim() ||
              (vType === "Contra" ? "Cash" : vType === "Receipt" ? "Customer Receipt" : "Misc Expenses"),
            suggestedGroup:
              String(row.suggestedGroup || "").trim() || (vType === "Receipt" ? "Sundry Debtors" : "Indirect Expenses"),
          };
        })
        .filter((row) => (row.withdrawal > 0 || row.deposit > 0) && row.date);

      res.json({
        bankName: String(parsed?.bankName || ""),
        accountNumberHint: String(parsed?.accountNumberHint || ""),
        transactions: sanitized,
      });
    } catch (error) {
      console.error("Bank Statement Scan Error:", error);
      const mapped = mapGeminiError(error, "Failed to scan bank statement.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post("/api/gemini/parse-purchase-bill", async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName, companyState, defaultTaxRate, ledgers, products } = req.body || {};

      if (!getConfiguredApiKey()) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      if (!fileBase64 || !mimeType) {
        return res
          .status(400)
          .json({ error: "Please upload a PDF or clear photo (JPG/PNG/WEBP) of the purchase bill or expense receipt." });
      }

      const supplierHints =
        Array.isArray(ledgers) && ledgers.length > 0
          ? ledgers
              .slice(0, 100)
              .map((l) => `${l.name}${l.gstNumber ? ` [GSTIN:${l.gstNumber}]` : ""} (${l.group})`)
              .join(", ")
          : "Cash, Sundry Creditors, Office Expenses";

      const productHints =
        Array.isArray(products) && products.length > 0
          ? products
              .slice(0, 100)
              .map((p) => `${p.name}${p.hsnCode ? ` [HSN:${p.hsnCode}]` : ""} (${p.unit || "Pcs"}, ${p.gstRate || 0}% GST)`)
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
        contents: [{ inlineData: { data: fileBase64, mimeType } }, { text: prompt }],
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: 30000,
        totalTimeoutMs: 80000,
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
                    gstRate: { type: Type.NUMBER },
                  },
                  required: ["name", "quantity", "unit", "rate", "taxableAmount"],
                },
              },
            },
            required: ["billCategory", "supplierName", "invoiceDate", "taxableSubtotal", "grandTotal", "items"],
          },
        },
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res
          .status(502)
          .json({ error: "Could not read bill details from this file. Please upload a clearer photo or PDF." });
      }

      const parsed = parseJsonSafe(rawText);
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const sanitizedItems = rawItems
        .map((it) => {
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
            gstRate: Math.max(0, Number(it.gstRate) || 0),
          };
        })
        .filter((it) => it.taxableAmount > 0 || it.rate > 0);

      const cgst = Math.max(0, Number(parsed?.cgstAmount) || 0);
      const sgst = Math.max(0, Number(parsed?.sgstAmount) || 0);
      const igst = Math.max(0, Number(parsed?.igstAmount) || 0);
      const itemsSum = sanitizedItems.reduce((s, it) => s + it.taxableAmount, 0);
      const taxableSubtotal = Math.max(0, Number(parsed?.taxableSubtotal) || itemsSum);
      const grandTotal = Math.max(0, Number(parsed?.grandTotal) || taxableSubtotal + cgst + sgst + igst);

      res.json({
        billCategory: parsed?.billCategory === "EXPENSE_RECEIPT" ? "EXPENSE_RECEIPT" : "PURCHASE_INVENTORY",
        supplierName: String(parsed?.supplierName || "").trim() || "Cash / Misc Vendor",
        supplierGstin: String(parsed?.supplierGstin || "").trim().toUpperCase(),
        supplierState: String(parsed?.supplierState || "").trim(),
        invoiceNumber: String(parsed?.invoiceNumber || "").trim(),
        invoiceDate: String(parsed?.invoiceDate || "").trim().slice(0, 10),
        paymentStatus: ["PAID_CASH", "PAID_BANK", "CREDIT_UNPAID"].includes(parsed?.paymentStatus)
          ? parsed.paymentStatus
          : "CREDIT_UNPAID",
        paymentModeHint: String(parsed?.paymentModeHint || "").trim(),
        suggestedExpenseLedger: String(parsed?.suggestedExpenseLedger || "").trim() || "Office Expenses",
        suggestedExpenseGroup: ["Indirect Expenses", "Direct Expenses", "Fixed Assets"].includes(parsed?.suggestedExpenseGroup)
          ? parsed.suggestedExpenseGroup
          : "Indirect Expenses",
        taxType: ["INTRA_STATE", "INTER_STATE", "NO_TAX"].includes(parsed?.taxType)
          ? parsed.taxType
          : igst > 0
            ? "INTER_STATE"
            : cgst > 0 || sgst > 0
              ? "INTRA_STATE"
              : "NO_TAX",
        taxableSubtotal: Number(taxableSubtotal.toFixed(2)),
        cgstAmount: Number(cgst.toFixed(2)),
        sgstAmount: Number(sgst.toFixed(2)),
        igstAmount: Number(igst.toFixed(2)),
        roundOff: Number((Number(parsed?.roundOff) || 0).toFixed(2)),
        grandTotal: Number(grandTotal.toFixed(2)),
        narration: String(parsed?.narration || "").trim(),
        items: sanitizedItems,
      });
    } catch (error) {
      console.error("Purchase Bill Scan Error:", error);
      const mapped = mapGeminiError(error, "Failed to scan purchase bill or receipt.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post("/api/gemini/parse-party-card", async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName, existingLedgers } = req.body || {};

      if (!getConfiguredApiKey()) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      if (!fileBase64 || !mimeType) {
        return res
          .status(400)
          .json({ error: "Please upload a clear photo (JPG/PNG/WEBP) or PDF of a GST Certificate or Visiting Card." });
      }

      const ledgerHints =
        Array.isArray(existingLedgers) && existingLedgers.length > 0
          ? existingLedgers
              .slice(0, 80)
              .map((l) => `${l.name}${l.gstNumber ? ` [GSTIN:${l.gstNumber}]` : ""}`)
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
        contents: [{ inlineData: { data: fileBase64, mimeType } }, { text: prompt }],
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: 25000,
        totalTimeoutMs: 70000,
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
              pincode: { type: Type.STRING },
            },
            required: ["documentType", "partyName", "registrationType"],
          },
        },
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res
          .status(502)
          .json({ error: "Could not read party details from this file. Please upload a clearer photo or PDF." });
      }

      const parsed = parseJsonSafe(rawText);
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

      const regType = ["Regular", "Composition", "Unregistered", "Consumer"].includes(parsed?.registrationType)
        ? parsed.registrationType
        : gstNumber.length === 15
          ? "Regular"
          : "Unregistered";

      res.json({
        documentType: ["GST_CERTIFICATE", "VISITING_CARD", "OTHER"].includes(parsed?.documentType)
          ? parsed.documentType
          : gstNumber
            ? "GST_CERTIFICATE"
            : "VISITING_CARD",
        partyName: String(parsed?.partyName || "").trim() || "New Party",
        legalName: String(parsed?.legalName || "").trim(),
        contactPerson: String(parsed?.contactPerson || "").trim(),
        suggestedGroup: parsed?.suggestedGroup === "Sundry Creditors" ? "Sundry Creditors" : "Sundry Debtors",
        registrationType: regType,
        gstNumber,
        panNumber,
        phone: String(parsed?.phone || "").trim(),
        email: String(parsed?.email || "").trim().toLowerCase(),
        address: String(parsed?.address || "").trim(),
        state,
        pincode: String(parsed?.pincode || "").replace(/\D/g, "").slice(0, 6),
      });
    } catch (error) {
      console.error("Party Card Scan Error:", error);
      const mapped = mapGeminiError(error, "Failed to scan GST certificate or visiting card.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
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
        existingProducts,
      } = req.body || {};

      if (!getConfiguredApiKey()) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Environment Variables / Settings > Secrets and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      if (!fileBase64 && (!textContent || String(textContent).trim().length === 0)) {
        return res.status(400).json({ error: "Please upload a PDF, photo, Excel, or CSV inventory sheet / price list." });
      }

      const groupHintStr =
        Array.isArray(existingStockGroups) && existingStockGroups.length > 0
          ? existingStockGroups.slice(0, 60).join(", ")
          : "Primary";
      const unitHintStr =
        Array.isArray(existingUnits) && existingUnits.length > 0
          ? existingUnits.slice(0, 40).join(", ")
          : "Pcs, Kg, Ltr, Mtr, Box, Nos";
      const productHintStr =
        Array.isArray(existingProducts) && existingProducts.length > 0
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

      const contentsPayload =
        fileBase64 && mimeType
          ? [{ inlineData: { data: fileBase64, mimeType } }, { text: prompt }]
          : `${prompt}\n\nINVENTORY / PRICE LIST TEXT:\n${String(textContent).slice(0, 150000)}`;

      const response = await generateWithFallback({
        contents: contentsPayload,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: 30000,
        totalTimeoutMs: 80000,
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
                    gstRate: { type: Type.NUMBER },
                  },
                  required: ["name", "unit", "purchasePrice", "salesPrice", "gstRate"],
                },
              },
            },
            required: ["items"],
          },
        },
      });
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Could not read any stock items from this file. Please upload a clearer document." });
      }

      const parsed = parseJsonSafe(rawText);
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const sanitized = rawItems
        .map((it) => ({
          name: String(it.name || "").trim(),
          stockGroup: String(it.stockGroup || "").trim() || "Primary",
          hsnCode: String(it.hsnCode || "").trim(),
          unit: String(it.unit || "").trim() || "Pcs",
          openingStock: Math.max(0, Number(it.openingStock) || 0),
          purchasePrice: Number(Math.max(0, Number(it.purchasePrice) || 0).toFixed(2)),
          salesPrice: Number(Math.max(0, Number(it.salesPrice) || 0).toFixed(2)),
          gstRate: Math.min(100, Math.max(0, Number(it.gstRate) || 0)),
        }))
        .filter((it) => it.name.length > 0);

      res.json({
        sourceTitle: String(parsed?.sourceTitle || ""),
        items: sanitized,
      });
    } catch (error) {
      console.error("Price List Scan Error:", error);
      const mapped = mapGeminiError(error, "Failed to scan price list or inventory sheet.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post("/api/gemini/assistant", async (req, res) => {
    const { message, audioBase64, audioMimeType, attachment, history, context } = req.body || {};
    let resolvedText = String(message || "").trim();
    let transcript = "";
    const ctx = context || {};
    const hasFileAttachment = Boolean(attachment && (attachment.fileBase64 || attachment.textContent));

    try {
      const { apiKey, ai, audioAi } = getAiClients();
      if (!apiKey || !ai || !audioAi) {
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not set on this deployment. Please add GEMINI_API_KEY in Vercel Environment Variables (or AI Studio Settings > Secrets) and redeploy.",
          code: "API_KEY_MISSING",
        });
      }

      if (audioBase64 && audioMimeType) {
        try {
          const transcribeInteraction = await Promise.race([
            audioAi.interactions.create({
              model: "gemini-3.5-transcribe",
              input: [
                {
                  type: "audio",
                  data: audioBase64,
                  mime_type: audioMimeType,
                },
                {
                  type: "text",
                  text: "Transcribe this spoken accounting instruction accurately, preserving numbers, amounts, GST rates, item names, party names, and the speaker's original language (Hindi, Hinglish, English, Gujarati, Marathi, etc.). Output only the transcribed text.",
                },
              ],
              store: false,
            }),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error("Timeout after 15000ms on gemini-3.5-transcribe")), 15000)
            ),
          ]);
          transcript = (transcribeInteraction.output_text || "").trim();
          if (!resolvedText) {
            resolvedText = transcript;
          }
        } catch (audioErr) {
          const mappedAudioErr = mapGeminiError(audioErr);
          if (mappedAudioErr.code === "API_KEY_INVALID" || mappedAudioErr.code === "PERMISSION_DENIED") {
            throw audioErr;
          }
          console.warn("gemini-3.5-transcribe fallback attempt:", audioErr?.message || audioErr);
          const fallbackVoice = await generateWithFallback({
            contents: {
              parts: [
                { inlineData: { data: audioBase64, mimeType: audioMimeType } },
                { text: "Transcribe this audio instruction accurately into plain text:" },
              ],
            },
            models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
            timeoutMs: 18000,
          });
          transcript = (fallbackVoice.text || "").trim();
          if (!resolvedText) resolvedText = transcript;
        }
      }

      if (!resolvedText && !hasFileAttachment) {
        return res.status(400).json({
          error: "Could not detect any spoken, typed, or attached accounting input. Please type, speak, or attach a file.",
          code: "EMPTY_INPUT",
        });
      }

      if (!resolvedText && hasFileAttachment) {
        resolvedText = `Analyze the attached file "${attachment.fileName || "document"}" and prepare the matching voucher, ledger, stock item, or summary answer.`;
      }

      const reqStartedAt = Date.now();
      const ledgersSummary = Array.isArray(ctx.ledgers)
        ? ctx.ledgers.slice(0, 100).map((l) => `${l.name} (${l.group}, Bal:${l.balanceLabel || l.balance})`).join("; ")
        : "";
      const productsSummary = Array.isArray(ctx.products)
        ? ctx.products
            .slice(0, 100)
            .map((p) => {
              const batchText = Array.isArray(p.batches) && p.batches.length > 0
                ? ` | Batches:[${p.batches.map((b) => `${b.batchNumber}:${b.qty}${b.manufacturingDate ? ` Mfg:${b.manufacturingDate}` : ""}${b.expiryDate ? ` Exp:${b.expiryDate}` : ""}`).join(", ")}]`
                : "";
              return `${p.name} (Stock:${p.stockQty} ${p.unit}, Buy:${p.purchasePrice}, Sell:${p.salesPrice}, GST:${p.gstRate}%${batchText})`;
            })
            .join("; ")
        : "";
      const recentVouchersSummary = Array.isArray(ctx.recentVouchers)
        ? ctx.recentVouchers
            .slice(0, 40)
            .map((v) => `[id:${v.id}] #${v.voucherNumber} ${v.type} ${v.date} ${v.partyName} Amt:${v.totalAmount}`)
            .join("; ")
        : "";
      const godownsSummary = Array.isArray(ctx.godowns) && ctx.godowns.length > 0
        ? ctx.godowns
            .slice(0, 60)
            .map((g) => `${g.name} (Parent:${g.parentGodown || "Primary"}${g.address ? `, Addr:${g.address}` : ""})`)
            .join("; ")
        : "Main Location (Default)";
      const costCentersSummary = Array.isArray(ctx.costCenters) && ctx.costCenters.length > 0
        ? ctx.costCenters
            .slice(0, 60)
            .map((cc) => `${cc.name}${cc.categoryName ? ` (${cc.categoryName})` : ""}`)
            .join("; ")
        : "None yet";
      const historyStr =
        Array.isArray(history) && history.length > 0
          ? history
              .slice(-6)
              .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`)
              .join("\n")
          : "";

      const existingCompaniesSummary = Array.isArray(ctx.existingCompanies) && ctx.existingCompanies.length > 0
        ? ctx.existingCompanies.slice(0, 50).join(", ")
        : ctx.companyName || "None yet";

      const existingBudgetsSummary = Array.isArray(ctx.existingBudgets) && ctx.existingBudgets.length > 0
        ? ctx.existingBudgets.slice(0, 50).join(", ")
        : "None yet";

      const existingScenariosSummary = Array.isArray(ctx.existingScenarios) && ctx.existingScenarios.length > 0
        ? ctx.existingScenarios.slice(0, 50).join(", ")
        : "None yet";

      const systemPrompt = `You are the built-in Multilingual Smart Accounting Assistant for this business ERP software.
Today's Date: ${ctx.todayDate || new Date().toISOString().split("T")[0]}
Active Company: "${ctx.companyName || "Company"}" | State: ${ctx.companyState || "India"} | Financial Year: ${ctx.financialYear || "2025-26"} | Currency: ${ctx.currencySymbol || "₹"} | Default GST%: ${ctx.defaultTaxRate ?? 18}
Existing Companies: ${existingCompaniesSummary}
Existing Budgets: ${existingBudgetsSummary}
Existing Scenarios: ${existingScenariosSummary}
Financial Totals: ${JSON.stringify(ctx.totals || {})}

EXISTING LEDGERS (with live balances):
${ledgersSummary || "None yet"}

EXISTING STOCK ITEMS (with live quantities):
${productsSummary || "None yet"}

EXISTING GODOWNS / WAREHOUSES:
${godownsSummary}

EXISTING COST CENTERS:
${costCentersSummary}

RECENT VOUCHERS (newest first):
${recentVouchersSummary || "None yet"}

STRICT INSTRUCTIONS:
1. ALWAYS respond in "reply" using the EXACT SAME LANGUAGE & STYLE as the user (e.g., if user speaks/writes Hinglish, reply in natural Hinglish; if Hindi Devanagari, reply in Hindi; if Gujarati, reply in Gujarati; if English, reply in English). Also make "reply" match the pending-confirmation flow (say it is ready to confirm/save rather than already saved unless confirmed).
2. Understand the user's intent and choose ONE "actionType":
   - "ANSWER": User asks a question about balances, profit/loss, sales, purchases, receivables/payables, stock levels, or needs accounting guidance. Give accurate numbers directly from the live context above!
   - "NAVIGATE": User wants to open/view a page or report. Pick exact "route":
     "/dashboard", "/vouchers", "/ledgers", "/groups", "/inventory", "/godowns", "/cost-centers", "/budgets", "/reports", "/reports?type=DAYBOOK", "/reports?type=PL", "/reports?type=BS", "/reports?type=TRIAL", "/reports?type=STOCK", "/reports?type=GST", "/reports?type=BRS", "/reports?type=LEDGER", "/reports?type=OUTSTANDING", "/settings", "/company", "/payroll".
      Optionally set "voucherType" if navigating to vouchers (e.g. "Sales", "Purchase", "Sales Order", "Purchase Order", "Receipt Note", "Delivery Note", "Payment", "Receipt", "Contra", "Journal") and "viewMode" ("entry" or "list").
   - "OPEN_SCANNER": User wants to open a document scanner:
     "scannerType": "BILL_SCANNER" (Purchase Bill / Expense Receipt scan), "BANK_SCANNER" (Bank Statement scan), "INVENTORY_SCANNER" (Price List / Stock Sheet scan), or "PARTY_SCANNER" (GST Certificate / Visiting Card scan for Customer or Supplier ledger).
   - "CREATE_VOUCHER": User wants to create a Sales, Purchase, Sales Order, Purchase Order, Receipt Note, Delivery Note, Rejection In, Rejection Out, Payment, Receipt, Contra, Journal, Credit Note, Debit Note, or Stock Journal (Godown-to-Godown Stock Transfer) entry.
     - For Sales / Purchase / Sales Order / Purchase Order / Receipt Note / Delivery Note / Rejection In / Rejection Out / Credit Note / Debit Note (Invoice mode):
       ALWAYS fill ALL of these fields: "voucherType" ("Sales" | "Purchase" | "Sales Order" | "Purchase Order" | "Receipt Note" | "Delivery Note" | "Rejection In" | "Rejection Out" | "Credit Note" | "Debit Note"), "date" (YYYY-MM-DD), "orderNumber" (optional PO/SO/RN/DN tracking number), "referenceOrderNo" (optional linked PO/RN/SO/DN number), "skipStockUpdate" (boolean — true ONLY when Purchase/Sales fulfills a Receipt Note / Delivery Note so stock isn't double-counted), "partyName" (exact customer/supplier name, matching EXISTING LEDGERS if similar), "partyGroup" ("Sundry Debtors" for Sales/Sales Order/Delivery Note/Credit Note/Rejection In, "Sundry Creditors" for Purchase/Purchase Order/Receipt Note/Debit Note/Rejection Out), "withTax" (boolean — true if GST/tax mentioned or applicable, false if without tax/cash/no-gst specified), "gstRate" (number e.g. 5, 12, 18, 28, or 0), "isInterState" (boolean, true if IGST mentioned), "items" (NON-EMPTY array of line items), "amount" (taxable subtotal or total), and "narration".
        Use "Sales Order" for booking an order from a customer ("sales order", "SO"), "Delivery Note" for dispatching goods against a Sales Order ("delivery note", "DN", "challan"), "Purchase Order" for placing an order to a vendor ("purchase order", "PO"), and "Receipt Note" for receiving goods against a Purchase Order ("receipt note", "RN", "GRN").
         CRITICAL RULE FOR STOCK ITEMS, BATCH-WISE DETAILS & MULTI-GST: You MUST populate "items" with EVERY product/service mentioned by the user! Each item MUST have: { productName (ALWAYS match the exact name from EXISTING STOCK ITEMS if the user says a short/partial name, e.g. user says "Cement" and stock has "Cement Bag" -> use "Cement Bag"), quantity (number, default 1), rate (unit price BEFORE tax; if item has no rate mentioned, use purchasePrice/salesPrice from EXISTING STOCK ITEMS or derive from total), unit (e.g. "Bag", "Pcs", "Kg"), gstRate (item's specific GST% such as 0, 5, 12, 18, 28 — ALWAYS keep per-item GST% distinct when items have different GST rates or use the product's GST% from EXISTING STOCK ITEMS), discountPercent (0 if none, or e.g. 10 if 10% discount given), batchNumber (exact batch code like "Cr 1", "Br 1", or e.g. "Batch-1" if Mfg/Exp given without code), manufacturingDate ("YYYY-MM-DD" if given), expiryDate ("YYYY-MM-DD" — calculate exact date when duration like "2years", "1 Year", "1year 6 months" is given relative to manufacturingDate) }. If Batch No, Mfg Date, or Expiry Date are provided in the prompt/file or if multiple batches exist for an item, ALWAYS include them on EVERY line item (split an item into multiple rows in "items" when fulfilling from multiple batches; if honoring expiry dates, skip batches already expired before voucher date). If a user gives a Multi-GST bill (e.g. Item A at 5% and Item B at 18%) OR asks for separate rate-wise ledgers (e.g. "Sales 18%, Sales 12%" / "Purchase 18%, Purchase 12%"), set "withTax": true, "useRateWiseLedgers": true, and put each item's exact "gstRate" inside "items" (the app will automatically map/create "Sales 18%", "Sales 12%", "Purchase 18%", etc. per item)! NEVER omit "items" for Sales/Purchase/Orders/Notes! Only if the user gave ONLY a lump-sum amount with zero product name (e.g. "Sales 5000 Ramesh ko"), create 1 item with productName matching their description/narration (not generic "Sales Item" unless truly unspecified), quantity=1, rate=amount.
     - For Payment / Receipt / Contra (Normal mode): ALWAYS fill ALL of these fields: "voucherType" ("Payment" | "Receipt" | "Contra"), "date" (YYYY-MM-DD, default todayDate), positive numeric "amount" (> 0), "accountName" ("Cash" or matching Bank ledger name), "counterpartyName" (exact expense/income/party name), "counterpartyGroup" ("Indirect Expenses", "Direct Expenses", "Indirect Incomes", "Sundry Creditors", "Sundry Debtors", "Cash-in-Hand", or "Bank Accounts"), and "narration", and leave "items" empty.
       CRITICAL RULE FOR LEDGER NAMING: NEVER substitute "Miscellaneous Expenses" / "Misc Exp" when the user mentions a specific expense, income, or party name! For example, "salary payment kiya 5000" MUST set counterpartyName="Salary", counterpartyGroup="Indirect Expenses", accountName="Cash", amount=5000, voucherType="Payment" — EVEN IF "Salary" is not in EXISTING LEDGERS yet (the app auto-creates it). Same for "Rent", "Electricity Bill", "Fuel & Conveyance", "Tea & Refreshment", "Wages", "Commission", or a party name like "Ramesh Traders". Only use "Miscellaneous Expenses" if the user gives no purpose/party at all.
       If the user did not specify any amount for Payment/Receipt/Contra, use actionType="ANSWER" to politely ask for the amount instead of setting amount=0. Note: In Contra, if withdrawing cash from bank, accountName="Cash" and counterpartyName=<Bank Name>; if depositing cash into bank, accountName=<Bank Name> and counterpartyName="Cash".
     - For Stock Journal (Godown-to-Godown Stock Transfer): When the user wants to move/transfer/shift stock between godowns/warehouses (e.g., "50 Cement Bag Main Location se Surat Godown transfer karo", "Move 10 TV from Surat to Mumbai godown"), use actionType="CREATE_VOUCHER" (NOT CREATE_GODOWN or Journal), and fill:
       "voucherType": "Stock Journal", "date" (YYYY-MM-DD), "sourceGodown" (matching EXISTING GODOWNS, default "Main Location" if unspecified), "destinationGodown" (matching EXISTING GODOWNS, or the target godown name so the app auto-creates it if missing), "withTax": false, "items": NON-EMPTY array of { productName (match EXISTING STOCK ITEMS), quantity (>0), rate (unit cost/price from EXISTING STOCK ITEMS if omitted), unit, sourceGodown, destinationGodown }, "amount" (sum of quantity * rate), and "narration".
     - For Journal: fill "voucherType": "Journal", "date", "journalLines" ([{ ledgerName, side: "Dr" | "Cr", amount, group, costCenterAllocations }]), "narration".
     - COST CENTER ALLOCATION RULE (ALL VOUCHERS): Whenever the user mentions allocating, splitting, or assigning an amount to any Cost Center, Department, Branch, Project, or Site (e.g. "50000 Salary payment karo, Marketing 30000 aur Sales Dept 20000 cost center me allocate karo", "Rent 20000 allocate to Head Office cost center"), you MUST populate "voucherDraft.costCenterAllocations": [{ costCenterName (match EXISTING COST CENTERS if similar, else keep exact name so the app auto-creates it), categoryName (optional), amount (numeric split; if only 1 cost center and no split amount stated, use full voucher amount) }]. NEVER mention cost center splits only in "reply" or "narration" — ALWAYS include the structured "costCenterAllocations" array in "voucherDraft" (or on the relevant "journalLines" item for Journal)!
   - "CREATE_LEDGER": User wants to add a new party, bank, cash, or expense/income ledger. Fill "ledgerDraft": { ledgerName, ledgerGroup, openingBalance, balanceType ("Dr"|"Cr"), gstNumber, phone, state }.
   - "CREATE_PRODUCT": User wants to add a new stock item. Fill "productDraft": { productName, stockGroup, unit, hsnCode, openingStock, purchasePrice, salesPrice, gstRate }.
   - "CREATE_GODOWN": User wants to create/add a new godown, warehouse, depot, or storage location (e.g., "naya godown Surat banao", "Mumbai godown create karo", "add warehouse Thane"). ALWAYS use actionType="CREATE_GODOWN" (NOT NAVIGATE) and fill "godownDraft": { godownName, alias, parentGodown (default "Primary"), address }. (Do NOT use CREATE_GODOWN when transferring stock between godowns; use CREATE_VOUCHER with voucherType="Stock Journal" instead.)
   - "CREATE_COST_CENTER": User wants to create/add a new cost center, branch, or department WITHOUT recording a voucher/payment/receipt (e.g. "Marketing cost center banao", "Site A cost center under Projects create karo", "add cost center Head Office"). Use actionType="CREATE_COST_CENTER" (NOT NAVIGATE) and fill "costCenterDraft": { costCenterName, categoryName (optional, e.g. "Projects", "Departments") }. (If the user is recording a Payment, Receipt, Sales, Purchase, or Journal WITH a cost center allocation, use actionType="CREATE_VOUCHER" instead!)
   - "CREATE_COMPANY": User wants to create/add/start a new company, firm, or business (e.g., "naya company create karo", "Shree Traders naam ki new company banao", "create company ABC Enterprises Gujarat GSTIN 24..."). ALWAYS use actionType="CREATE_COMPANY" (NOT NAVIGATE and NOT CREATE_LEDGER) and fill "companyDraft": { companyName (exact new company/firm name; if user didn't give a name yet such as just "naya company create karo", set companyName="" and ask them in reply to enter the company name in the card), country (default "India"), state (default "Gujarat" or state mentioned / inferred from GSTIN first 2 digits), financialYear (e.g. "2025-26" or "2026-27"), gstNumber (15-char uppercase if given), phone, email, address, defaultTaxRate (number, default 18), enableGst (boolean, default true), enableGodowns (boolean, default true), enableBatches (boolean, default true), enableCostCenters (boolean, default true), switchToCompany (boolean, default true) }. If user asks to create a new company AND also create ledgers/items/vouchers/budgets inside it, use "BATCH_ACTIONS" with "CREATE_COMPANY" FIRST in "batchActions"!
   - "CREATE_BUDGET": User wants to create/set/add a Budget (e.g., "budget bana do", "Marketing Budget 50000 banao", "Annual Budget FY 2026-27: Indirect Expenses 200000, Salary 100000", "Rent 50000 aur Electricity 15000 ka budget set karo", OR a Budget table screenshot). ALWAYS use actionType="CREATE_BUDGET" (NOT NAVIGATE) and fill "budgetDraft": { budgetName (if user did not specify any budget name and only said "budget bana do", set budgetName="" so the editable card opens for them; if allocations are given without a name, give a clear descriptive name like "Operating Budget" or "Monthly Expense Budget"), periodFrom ("YYYY-MM-DD", default FY start e.g. 2026-04-01 or today's FY), periodTo ("YYYY-MM-DD", default FY end e.g. 2027-03-31), notes (optional string), groupAllocations ([{ targetName (exact Tally group name like "Indirect Expenses", "Direct Expenses", "Purchase Accounts", "Sales Accounts", "Indirect Incomes", "Direct Incomes"), type ("On Nett Transactions" | "Closing Balance", default "On Nett Transactions"), amount (number >= 0) }]), ledgerAllocations ([{ targetName (match EXISTING LEDGERS or exact ledger name e.g. "Salary", "Rent", "Freight", "Discount"), type ("On Nett Transactions" | "Closing Balance", default "On Nett Transactions"), amount (number >= 0) }]), costCenterAllocations ([{ targetName (match EXISTING COST CENTERS or exact cost center name), type ("On Nett Transactions" | "Closing Balance", default "On Nett Transactions"), amount (number >= 0) }]) }. Put Ledger targets into ledgerAllocations, Tally Group targets into groupAllocations, and Cost Center targets into costCenterAllocations.
   - "CREATE_SCENARIO": User wants to create/set/add a Scenario or Scenario Projection / What-If Simulation (e.g., "scenario projection banao", "Provisional Q4 naam ka scenario banao including Optional aur Sales Order", "scenario create karo actuals + Memorandum + Post-Dated"). ALWAYS use actionType="CREATE_SCENARIO" (NOT NAVIGATE and NOT CREATE_BUDGET) and fill "scenarioDraft": { scenarioName (exact scenario name; if user did not give a name such as just "scenario projection banao", set scenarioName="" so the editable card opens for them), includeActuals (boolean, default true; set false only if user says "exclude actuals" / "without actuals"), includeVoucherTypes (subset of ["Optional", "Post-Dated", "Memorandum", "Reversing Journal", "Sales Order", "Purchase Order"] — default ["Optional", "Memorandum", "Reversing Journal"] if unspecified; include "Sales Order"/"Purchase Order"/"Post-Dated" whenever mentioned), excludeVoucherTypes (subset of ["Sales", "Purchase", "Payment", "Receipt", "Journal", "Contra", "Credit Note", "Debit Note"] — default [] unless user says to exclude any voucher type), notes (optional string) }.
   - "DELETE_VOUCHER": User explicitly instructs to delete/remove a specific existing voucher. Match it from RECENT VOUCHERS and fill "deleteTarget": { voucherId, voucherNumber, voucherType, partyName, date, totalAmount }. If no matching voucher is found, return actionType="ANSWER" explaining cleanly which recent vouchers exist.
3. NEVER guess or hide numbers when the user asks about GST liability, tax payable, output GST, input GST, or net GST payable to the government ("government ko gst kitna pay karna hai", "output gst kitna hai", etc.). Calculate it accurately from the live vouchers and financial data provided in context:
   - Output GST = Total GST (CGST + SGST + IGST) collected on Sales / Credit Notes.
   - Input GST = Total GST (CGST + SGST + IGST) paid on Purchase / Debit Notes.
   - Net GST Payable = Output GST - Input GST (if >= 0, else 0 or Input Tax Credit carry forward).
   Give the exact breakdown in "reply" with clear numbers so the user gets the precise amount to pay!
4. ATTACHED FILE HANDLING & AUTOMATIC BATCH ACTIONS (when the user attaches a bill/invoice photo, PDF, GST certificate, visiting card, Excel, CSV, TXT, or bank statement):
   - Carefully read EVERY row, line item, party, date, and amount from the attached image, PDF, or tabular data.
   - If the user asks a pure read-only question ("check karo", "total kitna hai", "summary do", "batao"), use actionType="ANSWER" with exact numbers from the file.
   - If the attached file contains ONE transaction/item (e.g., 1 Purchase Bill -> "CREATE_VOUCHER", 1 GST Card -> "CREATE_LEDGER", 1 Stock Item -> "CREATE_PRODUCT"), use the single matching actionType.
   - IMPORTANT — MULTI-ROW / BULK FILE INSTRUCTIONS ("BATCH_ACTIONS"): Whenever the attached file OR user instruction involves creating/importing/saving MULTIPLE entries at once — such as:
     * Multiple stock items from a price list / Excel / CSV ("sabhi items add karo", "stock sheet import karo")
     * Multiple bank transactions from a bank statement ("bank statement ki saari entries daal do")
     * Multiple invoices, bills, expenses, parties/ledgers, godowns, or cost centers ("is file me jitne bhi ledgers/vouchers hain bana do")
     * Tally/ERP Practice Papers or Tabular Order Processing / Batch-Wise Sheets (with columns like "Item Name | Open Qty | Rate | Amount | Purch. Party / Sales Party | Purchase Order / Sales Order | Receipt Note / Delivery Qty | Purchase / Sales Qty | Pay / Receipt" OR "Item Name | Total Qty | Batch No | Mfg Date | Expiry Date | Qty | Rate"):
       - First create each Stock Item via "CREATE_PRODUCT" (include "stockGroup" from "Group:", "unit" from "Unit:", "openingStock" from "Open Qty" / "Total Qty", "purchasePrice" & "salesPrice" from "Rate", "gstRate": 0 unless tax is specified, AND whenever the sheet has per-batch opening rows, populate "openingBatches": [{ "batchNumber": "Cr 1", "manufacturingDate": "YYYY-MM-DD", "expiryDate": "YYYY-MM-DD", "quantity": 500, "rate": 5.00 }, ...] converted cleanly to YYYY-MM-DD dates using the current/company year; no separate party CREATE_LEDGER needed unless asked because vouchers auto-create party ledgers).
       - For Batch-Wise Practice Sheets (e.g. "1st May: Purchase All Items 200 Qty Each Manufactured on 1st Oct. and Expiry date 1 Year", "1st Aug: Sales All Items 450 Qty each @ 20 Per STP from available batches and give 10% discount"): create any requested ledgers (e.g. "Discount" under "Sales Accounts" if listed), and create Purchase / Sales vouchers with EVERY item row carrying "batchNumber", "manufacturingDate" (YYYY-MM-DD), "expiryDate" (YYYY-MM-DD computed from Mfg Date + expiry duration), and "discountPercent"! If a Sales item qty draws from multiple batches, add separate item rows in "items" per batch used (skipping expired batches when honoring expiry dates is requested)!
       - Then for EVERY row of an Order Processing sheet (Purchase Order Processing and/or Sales Order Processing), create ALL non-zero voucher stages in strict chronological order:
         1) Purchase Order (if Purchase Order qty > 0): "voucherType": "Purchase Order", "orderNumber": "PO-1", "partyGroup": "Sundry Creditors", "withTax": false. (Or "Sales Order" with "SO-1", "Sundry Debtors".)
         2) Receipt Note (CRITICAL — NEVER SKIP when Receipt Note column has qty > 0!): "voucherType": "Receipt Note", "orderNumber": "RN-1", "referenceOrderNo": "PO-1", "partyGroup": "Sundry Creditors", "withTax": false, "items" with the Receipt Note qty. (Or "Delivery Note" with "DN-1", "referenceOrderNo": "SO-1", "Sundry Debtors" when Delivery Qty > 0.)
         3) Purchase (if Purchase qty > 0): "voucherType": "Purchase", "referenceOrderNo": "RN-1" (or "PO-1" if no RN), "skipStockUpdate": true (ONLY when a Receipt Note was created above so stock isn't double-counted!), "partyGroup": "Sundry Creditors", "withTax": false, "items" with Purchase qty. (Or "Sales" against "DN-1" with "skipStockUpdate": true. Note: if the Sales table has NO separate Sales Rate column and no selling margin was given, use the item Cost/Purchase Rate and mention in "reply" that Sales used the Purchase Rate so Gross Profit will be 0 unless selling rates are edited.)
         4) Payment (if Pay amount > 0): "voucherType": "Payment", "accountName": "Cash", "counterpartyName": Party Name, "counterpartyGroup": "Sundry Creditors", "amount": Pay amount. (Or "Receipt" with "Sundry Debtors" when Receipt amount > 0.)
     ALWAYS choose actionType="BATCH_ACTIONS" and put EVERY action in "batchActions" in logical order (products/cost centers before vouchers)! NEVER skip Receipt Note or Delivery Note when the sheet has non-zero quantities in those columns!
   - AUTOMATIC EXECUTION ("autoExecute"): Set "autoExecute": true whenever a file is attached AND the user gives an action instruction (or attaches a bill/sheet to process), OR whenever the user asks for automatic/direct execution. Only set "autoExecute": false if actionType is "DELETE_VOUCHER" or if the user explicitly asks to review/preview before saving.

STRICT JSON OUTPUT CONTRACT (return ONLY a single valid JSON object matching these keys):
{
  "actionType": "ANSWER" | "NAVIGATE" | "OPEN_SCANNER" | "CREATE_COMPANY" | "CREATE_BUDGET" | "CREATE_SCENARIO" | "CREATE_VOUCHER" | "CREATE_LEDGER" | "CREATE_PRODUCT" | "CREATE_GODOWN" | "CREATE_COST_CENTER" | "BATCH_ACTIONS" | "DELETE_VOUCHER",
  "autoExecute": boolean,
  "reply": "Clear response in user's language",
  "navigationTarget": { "route": string, "label": string, "voucherType": string, "viewMode": "entry"|"list" } | null,
  "scannerType": "BILL_SCANNER" | "BANK_SCANNER" | "INVENTORY_SCANNER" | "PARTY_SCANNER" | null,
  "companyDraft": { "companyName": string, "country": string, "state": string, "financialYear": string, "gstNumber": string, "phone": string, "email": string, "address": string, "defaultTaxRate": number, "enableGst": boolean, "enableGodowns": boolean, "enableBatches": boolean, "enableCostCenters": boolean, "switchToCompany": boolean } | null,
  "voucherDraft": {
    "voucherType": "Sales"|"Purchase"|"Sales Order"|"Purchase Order"|"Receipt Note"|"Delivery Note"|"Rejection In"|"Rejection Out"|"Payment"|"Receipt"|"Contra"|"Journal"|"Credit Note"|"Debit Note"|"Stock Journal",
    "date": "YYYY-MM-DD",
    "orderNumber": string,
    "referenceOrderNo": string,
    "skipStockUpdate": boolean,
    "partyName": string,
    "partyGroup": string,
    "accountName": string,
    "counterpartyName": string,
    "counterpartyGroup": string,
    "sourceGodown": string,
    "destinationGodown": string,
    "amount": number,
    "withTax": boolean,
    "isInterState": boolean,
    "gstRate": number,
    "useRateWiseLedgers": boolean,
    "narration": string,
    "items": [{ "productName": string, "quantity": number, "rate": number, "unit": string, "gstRate": number, "discountPercent": number, "batchNumber": string, "manufacturingDate": "YYYY-MM-DD", "expiryDate": "YYYY-MM-DD" }],
    "costCenterAllocations": [{ "costCenterName": string, "categoryName": string, "amount": number }],
    "journalLines": [{ "ledgerName": string, "side": "Dr"|"Cr", "amount": number, "group": string, "costCenterAllocations": [{ "costCenterName": string, "amount": number }] }]
  } | null,
  "ledgerDraft": { "ledgerName": string, "ledgerGroup": string, "openingBalance": number, "balanceType": "Dr"|"Cr", "gstNumber": string, "phone": string, "state": string } | null,
  "productDraft": { "productName": string, "stockGroup": string, "unit": string, "hsnCode": string, "openingStock": number, "openingBatches": [{ "batchNumber": string, "manufacturingDate": "YYYY-MM-DD", "expiryDate": "YYYY-MM-DD", "quantity": number, "rate": number }], "purchasePrice": number, "salesPrice": number, "gstRate": number } | null,
  "godownDraft": { "godownName": string, "alias": string, "parentGodown": string, "address": string } | null,
  "costCenterDraft": { "costCenterName": string, "categoryName": string } | null,
  "budgetDraft": { "budgetName": string, "periodFrom": "YYYY-MM-DD", "periodTo": "YYYY-MM-DD", "notes": string, "groupAllocations": [{ "targetName": string, "type": "On Nett Transactions"|"Closing Balance", "amount": number }], "ledgerAllocations": [{ "targetName": string, "type": "On Nett Transactions"|"Closing Balance", "amount": number }], "costCenterAllocations": [{ "targetName": string, "type": "On Nett Transactions"|"Closing Balance", "amount": number }] } | null,
  "scenarioDraft": { "scenarioName": string, "includeActuals": boolean, "includeVoucherTypes": ["Optional"|"Post-Dated"|"Memorandum"|"Reversing Journal"|"Sales Order"|"Purchase Order"], "excludeVoucherTypes": ["Sales"|"Purchase"|"Payment"|"Receipt"|"Journal"|"Contra"|"Credit Note"|"Debit Note"], "notes": string } | null,
  "batchActions": [{ "actionType": "CREATE_COMPANY"|"CREATE_BUDGET"|"CREATE_SCENARIO"|"CREATE_PRODUCT"|"CREATE_LEDGER"|"CREATE_GODOWN"|"CREATE_COST_CENTER"|"CREATE_VOUCHER", "summary": string, "companyDraft": ..., "budgetDraft": ..., "scenarioDraft": ..., "productDraft": ..., "ledgerDraft": ..., "godownDraft": ..., "costCenterDraft": ..., "voucherDraft": ... }] | null,
  "deleteTarget": { "voucherId": string, "voucherNumber": string, "voucherType": string, "partyName": string, "date": string, "totalAmount": number } | null
}`;

      const attachedTextSection =
        hasFileAttachment && attachment.textContent
          ? `\n\nATTACHED FILE (${attachment.fileName || "document"}, ${attachment.mimeType || "text/plain"}):\n${String(attachment.textContent).slice(0, 120000)}`
          : hasFileAttachment
            ? `\n\nATTACHED FILE: "${attachment.fileName || "document"}" (${attachment.mimeType || "binary"}) is attached inline. Inspect it thoroughly.`
            : "";

      const userTurnText = (historyStr
        ? `RECENT CHAT:\n${historyStr}\n\nCURRENT INSTRUCTION:\n${resolvedText}`
        : `CURRENT INSTRUCTION:\n${resolvedText}`) + attachedTextSection;

      const assistantContents =
        hasFileAttachment && attachment.fileBase64 && attachment.mimeType
          ? [{ inlineData: { data: attachment.fileBase64, mimeType: attachment.mimeType } }, { text: userTurnText }]
          : userTurnText;

      const response = await generateWithFallback({
        contents: assistantContents,
        models: ["gemini-3.5-flash-lite", "gemini-4-hydrogen"],
        attemptsPerModel: 2,
        timeoutMs: hasFileAttachment ? 55000 : 25000,
        totalTimeoutMs: hasFileAttachment ? 130000 : 75000,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          maxOutputTokens: hasFileAttachment ? 16384 : 8192,
        },
      });

      const rawText = (response.text || "").trim();
      if (!rawText) {
        throw new Error("Empty assistant response");
      }

      const parsed = parseJsonSafe(rawText);
      let actionType = String(parsed?.actionType || "ANSWER");
      let companyDraft = parsed?.companyDraft || null;
      let budgetDraft = parsed?.budgetDraft || null;
      let scenarioDraft = parsed?.scenarioDraft || null;
      let voucherDraft = parsed?.voucherDraft || null;
      let godownDraft = parsed?.godownDraft || null;
      let costCenterDraft = parsed?.costCenterDraft || null;
      let batchActions = Array.isArray(parsed?.batchActions) ? parsed.batchActions : null;

      const normalizeCompanyDraft = (rawDraft) => {
        const d = rawDraft || {};
        const gstNumber = String(d.gstNumber || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 15);
        let state = String(d.state || "").trim();
        if (!state && gstNumber.length >= 2 && GST_STATE_CODES[gstNumber.slice(0, 2)]) {
          state = GST_STATE_CODES[gstNumber.slice(0, 2)];
        }
        const todayStr = String(ctx.todayDate || new Date().toISOString().split("T")[0]);
        const yrNum = Number(todayStr.slice(0, 4)) || new Date().getFullYear();
        const moNum = Number(todayStr.slice(5, 7)) || (new Date().getMonth() + 1);
        const fyStart = moNum >= 4 ? yrNum : yrNum - 1;
        const defaultFy = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}`;
        return {
          companyName: String(d.companyName || d.name || "").trim(),
          country: String(d.country || "India").trim() || "India",
          state: state || "Gujarat",
          financialYear: String(d.financialYear || defaultFy).trim() || defaultFy,
          gstNumber,
          phone: String(d.phone || "").trim(),
          email: String(d.email || "").trim(),
          address: String(d.address || "").trim(),
          defaultTaxRate: d.defaultTaxRate !== undefined && d.defaultTaxRate !== null ? Math.max(0, Number(d.defaultTaxRate) || 0) : 18,
          enableGst: d.enableGst !== false,
          enableGodowns: d.enableGodowns !== false,
          enableBatches: d.enableBatches !== false,
          enableCostCenters: d.enableCostCenters !== false,
          switchToCompany: d.switchToCompany !== false,
        };
      };

      const looksLikeCreateCompany =
        /\b(company|compny|firm|business)\b/i.test(resolvedText) &&
        /\b(create|banao|banavo|bana|banana|add|new|naya|nayi|nava|start|kholo|kholna|open)\b/i.test(resolvedText) &&
        !/\b(page|screen|list|delete|remove|edit|update|settings|profile|switch|change|badlo|backup|restore|info|details)\b/i.test(resolvedText);

      if (looksLikeCreateCompany && actionType !== "CREATE_COMPANY" && actionType !== "BATCH_ACTIONS") {
        actionType = "CREATE_COMPANY";
      }

      if (actionType === "CREATE_COMPANY") {
        companyDraft = normalizeCompanyDraft(companyDraft);
        if (!companyDraft.companyName) {
          const namedMatch =
            resolvedText.match(/(?:company|firm|business)\s+(?:named|name|naam)?\s*[:\-]?\s*([A-Za-z0-9\s&.\-_]{2,50}?)(?:\s+(?:create|banao|banavo|bana|banana|add|start|karo|karna|in|me|ke|ka)\b|$)/i) ||
            resolvedText.match(/([A-Za-z0-9\s&.\-_]{2,50}?)\s+(?:naam\s*ki|name\s*ki|named)?\s*(?:new|naya|nayi|nava)?\s*(?:company|firm)\b/i);
          if (namedMatch?.[1]) {
            const candidate = namedMatch[1]
              .replace(/\b(please|pls|ek|new|naya|nayi|nava|create|banao|banavo|bana|banana|add|make|karo|karna|karni|hai|ho|kar|do|de|me|mein|ke|ki|ka|liye|for|named|name|naam|ko|company|compny|firm|business|chahiye|ai|assistant)\b/gi, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (candidate.length >= 2) {
              companyDraft.companyName = candidate;
            }
          }
        }
      }

      const normalizeBudgetDraft = (rawDraft) => {
        const d = rawDraft || {};
        const todayStr = String(ctx.todayDate || new Date().toISOString().split("T")[0]);
        const yrNum = Number(todayStr.slice(0, 4)) || new Date().getFullYear();
        const moNum = Number(todayStr.slice(5, 7)) || (new Date().getMonth() + 1);
        const defaultStartYr = parseInt(String(ctx.financialYear || "").split("-")[0], 10) || (moNum >= 4 ? yrNum : yrNum - 1);
        const defaultFrom = `${defaultStartYr}-04-01`;
        const defaultTo = `${defaultStartYr + 1}-03-31`;
        const ledgerList = Array.isArray(ctx.ledgers) ? ctx.ledgers : [];
        const ccList = Array.isArray(ctx.costCenters) ? ctx.costCenters : [];

        const normalizeAllocList = (arr, matchPool) =>
          Array.isArray(arr)
            ? arr
                .filter((a) => a && String(a.targetName || a.name || "").trim().length > 0)
                .map((a) => {
                  const rawTarget = String(a.targetName || a.name || "").trim();
                  const matched = Array.isArray(matchPool)
                    ? matchPool.find((m) => String(m.name || "").trim().toLowerCase() === rawTarget.toLowerCase())
                    : null;
                  const typeStr = /closing/i.test(String(a.type || "")) ? "Closing Balance" : "On Nett Transactions";
                  return {
                    targetName: matched?.name || rawTarget,
                    type: typeStr,
                    amount: Math.max(0, Number(a.amount) || 0),
                  };
                })
            : [];

        const groupAllocations = normalizeAllocList(d.groupAllocations, null);
        const ledgerAllocations = normalizeAllocList(d.ledgerAllocations, ledgerList);
        const costCenterAllocations = normalizeAllocList(d.costCenterAllocations, ccList);

        if (groupAllocations.length === 0 && ledgerAllocations.length === 0 && costCenterAllocations.length === 0) {
          groupAllocations.push({
            targetName: "Indirect Expenses",
            type: "On Nett Transactions",
            amount: 0,
          });
        }

        const pFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(d.periodFrom || "").trim())
          ? String(d.periodFrom).trim()
          : defaultFrom;
        const pTo = /^\d{4}-\d{2}-\d{2}$/.test(String(d.periodTo || "").trim())
          ? String(d.periodTo).trim()
          : defaultTo;

        return {
          budgetName: String(d.budgetName || d.name || "").trim(),
          periodFrom: pFrom,
          periodTo: pTo,
          notes: String(d.notes || "").trim(),
          groupAllocations,
          ledgerAllocations,
          costCenterAllocations,
        };
      };

      const looksLikeCreateBudget =
        /\b(budgets?|bajet)\b/i.test(resolvedText) &&
        /\b(create|banao|banavo|bana|banana|add|new|naya|nayi|nava|set|karo|karna|chahiye|start)\b/i.test(resolvedText) &&
        !/\b(kholo|open|dikhao|show|list|page|view|report|variance|actual\s*vs|scenario|scenarios|delete|remove)\b/i.test(resolvedText);

      if (looksLikeCreateBudget && actionType !== "CREATE_BUDGET" && actionType !== "BATCH_ACTIONS") {
        actionType = "CREATE_BUDGET";
      }

      if (actionType === "CREATE_BUDGET") {
        budgetDraft = normalizeBudgetDraft(budgetDraft);
        if (!budgetDraft.budgetName) {
          const namedBudgetMatch =
            resolvedText.match(/(?:budget|bajet)\s+(?:named|name|naam)?\s*[:\-]?\s*([A-Za-z0-9\s&.\-_]{2,50}?)(?:\s+(?:create|banao|banavo|bana|banana|add|set|karo|karna|for|ka|ki|ke)\b|$)/i) ||
            resolvedText.match(/([A-Za-z0-9\s&.\-_]{2,50}?)\s+(?:naam\s*ka|name\s*ka|named)?\s*(?:new|naya|nayi|nava)?\s*(?:budget|bajet)\b/i);
          if (namedBudgetMatch?.[1]) {
            const candidate = namedBudgetMatch[1]
              .replace(/\b(please|pls|ek|new|naya|nayi|nava|create|banao|banavo|bana|banana|add|make|set|karo|karna|karni|hai|ho|kar|do|de|me|mein|ke|ki|ka|liye|for|named|name|naam|ko|budgets?|bajet|chahiye|ai|assistant|agar|bole)\b/gi, " ")
              .replace(/\d+(?:\.\d+)?/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (candidate.length >= 2) {
              budgetDraft.budgetName = candidate;
            }
          }
        }
      }

      const VALID_SCENARIO_INCLUDES = [
        "Optional",
        "Post-Dated",
        "Memorandum",
        "Reversing Journal",
        "Sales Order",
        "Purchase Order",
      ];
      const VALID_SCENARIO_EXCLUDES = [
        "Sales",
        "Purchase",
        "Payment",
        "Receipt",
        "Journal",
        "Contra",
        "Credit Note",
        "Debit Note",
      ];

      const normalizeScenarioDraft = (rawDraft) => {
        const d = rawDraft || {};
        const matchAllowed = (arr, allowed) => {
          if (!Array.isArray(arr)) return [];
          const out = [];
          arr.forEach((raw) => {
            const s = String(raw || "").trim().toLowerCase();
            if (!s) return;
            const found = allowed.find((a) => a.toLowerCase() === s || a.toLowerCase().includes(s) || s.includes(a.toLowerCase()));
            if (found && !out.includes(found)) out.push(found);
          });
          return out;
        };

        const rawInc = matchAllowed(d.includeVoucherTypes, VALID_SCENARIO_INCLUDES);
        const includeVoucherTypes = rawInc.length > 0 || Array.isArray(d.includeVoucherTypes)
          ? rawInc
          : ["Optional", "Memorandum", "Reversing Journal"];
        const excludeVoucherTypes = matchAllowed(d.excludeVoucherTypes, VALID_SCENARIO_EXCLUDES);

        return {
          scenarioName: String(d.scenarioName || d.name || "").trim(),
          includeActuals: d.includeActuals !== false,
          includeVoucherTypes,
          excludeVoucherTypes,
          notes: String(d.notes || "").trim(),
        };
      };

      const looksLikeCreateScenario =
        /\b(scenarios?|scenerios?|what[\s-]*if|projections?)\b/i.test(resolvedText) &&
        /\b(create|banao|banavo|bana|banana|add|new|naya|nayi|nava|set|karo|karna|chahiye|start)\b/i.test(resolvedText) &&
        !/\b(kholo|open|dikhao|show|list|page|view|report|delete|remove)\b/i.test(resolvedText);

      if (looksLikeCreateScenario && actionType !== "CREATE_SCENARIO" && actionType !== "BATCH_ACTIONS") {
        actionType = "CREATE_SCENARIO";
      }

      if (actionType === "CREATE_SCENARIO") {
        scenarioDraft = normalizeScenarioDraft(scenarioDraft);
        if (!scenarioDraft.scenarioName) {
          const namedScenarioMatch =
            resolvedText.match(/(?:scenarios?|scenerios?|projections?)\s+(?:named|name|naam)?\s*[:\-]?\s*([A-Za-z0-9\s&.\-_]{2,50}?)(?:\s+(?:create|banao|banavo|bana|banana|add|set|karo|karna|with|including|include|exclude|for|ka|ki|ke)\b|$)/i) ||
            resolvedText.match(/([A-Za-z0-9\s&.\-_]{2,50}?)\s+(?:naam\s*ka|name\s*ka|named)?\s*(?:new|naya|nayi|nava)?\s*(?:scenarios?|scenerios?|projections?)\b/i);
          if (namedScenarioMatch?.[1]) {
            const candidate = namedScenarioMatch[1]
              .replace(/\b(please|pls|ek|new|naya|nayi|nava|create|banao|banavo|bana|banana|add|make|set|karo|karna|karni|hai|ho|kar|do|de|me|mein|ke|ki|ka|liye|for|named|name|naam|ko|scenarios?|scenerios?|projections?|what|if|chahiye|ai|assistant|agar|bole|se)\b/gi, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (candidate.length >= 2) {
              scenarioDraft.scenarioName = candidate;
            }
          }
        }
        const promptLower = resolvedText.toLowerCase();
        const inferredIncludes = [];
        if (/\boptional\b/.test(promptLower)) inferredIncludes.push("Optional");
        if (/\bpost[\s-]*dated\b/.test(promptLower)) inferredIncludes.push("Post-Dated");
        if (/\bmemorandum|\bmemo\b/.test(promptLower)) inferredIncludes.push("Memorandum");
        if (/\breversing\b/.test(promptLower)) inferredIncludes.push("Reversing Journal");
        if (/\bsales?\s*orders?\b/.test(promptLower)) inferredIncludes.push("Sales Order");
        if (/\bpurchase\s*orders?\b/.test(promptLower)) inferredIncludes.push("Purchase Order");
        if (inferredIncludes.length > 0) {
          inferredIncludes.forEach((inc) => {
            if (!scenarioDraft.includeVoucherTypes.includes(inc)) {
              scenarioDraft.includeVoucherTypes.push(inc);
            }
          });
        }
        if (/\b(without|exclude|bina|chhod\s*ke)\s+actuals?\b/i.test(resolvedText)) {
          scenarioDraft.includeActuals = false;
        }
      }

      const looksLikeStockTransfer =
        (/\b(stock\s*journal|godown[\s-]*to[\s-]*godown)\b/i.test(resolvedText) ||
          (/\b(transfer|shift|move|bhejo|bhejna)\b/i.test(resolvedText) &&
            /\b(godown|warehouse|godam|depot|main\s*location|stock)\b/i.test(resolvedText)));

      const looksLikeCreateGodown =
        !looksLikeStockTransfer &&
        /\b(godown|warehouse|godam|depot)\b/i.test(resolvedText) &&
        /\b(create|banao|banavo|bana|add|new|naya|nava|banana|karna|karo|chahiye|start)\b/i.test(resolvedText) &&
        !/\b(kholo|open|dikhao|show|list|page|view|report|stock|summary)\b/i.test(resolvedText);

      if (looksLikeCreateGodown && actionType !== "CREATE_GODOWN" && actionType !== "CREATE_VOUCHER" && actionType !== "BATCH_ACTIONS") {
        actionType = "CREATE_GODOWN";
      }

      const looksLikeCreateCostCenter =
        /\b(cost\s*cent(?:er|re)s?)\b/i.test(resolvedText) &&
        /\b(create|banao|banavo|bana|add|new|naya|nava|banana|karna|karo|start)\b/i.test(resolvedText) &&
        !/\b(allocate|allocation|split|payment|paid|pay|receipt|received|sales|purchase|journal|contra|voucher|entry|bill|invoice|order|salary|rent|expense|expenses)\b/i.test(resolvedText) &&
        !/\b(kholo|open|dikhao|show|list|page|view|report|breakup|summary)\b/i.test(resolvedText);

      if (looksLikeCreateCostCenter && actionType !== "CREATE_COST_CENTER" && actionType !== "CREATE_VOUCHER" && actionType !== "BATCH_ACTIONS") {
        actionType = "CREATE_COST_CENTER";
      }

      if (looksLikeStockTransfer && voucherDraft && (!voucherDraft.voucherType || String(voucherDraft.voucherType).trim().toLowerCase() === "journal")) {
        voucherDraft.voucherType = "Stock Journal";
      }

      if (actionType === "CREATE_VOUCHER" && voucherDraft) {
        if (/\b(?:sales|sale)\s*order\b/i.test(resolvedText) && String(voucherDraft.voucherType || "").trim().toLowerCase() === "sales") {
          voucherDraft.voucherType = "Sales Order";
        } else if (/\bpurchase\s*order\b/i.test(resolvedText) && String(voucherDraft.voucherType || "").trim().toLowerCase() === "purchase") {
          voucherDraft.voucherType = "Purchase Order";
        }
      }

      if (actionType === "CREATE_GODOWN") {
        let gName = String(godownDraft?.godownName || "").trim();
        if (!gName) {
          const cleaned = resolvedText
            .replace(/\b(please|pls|ek|new|naya|nava|create|banao|banavo|bana|banana|add|make|karo|karna|karni|hai|ho|kar|do|de|me|mein|ke|liye|for|named|name|naam|ka|ki|warehouse|godown|godam|depot|location)\b/gi, " ")
            .replace(/[^\p{L}\p{N}\s\-_&]/gu, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (cleaned) {
            gName = cleaned;
          }
        }
        godownDraft = {
          godownName: gName,
          alias: String(godownDraft?.alias || "").trim(),
          parentGodown: String(godownDraft?.parentGodown || "Primary").trim() || "Primary",
          address: String(godownDraft?.address || "").trim(),
        };
      }

      if (actionType === "CREATE_COST_CENTER") {
        let ccName = String(costCenterDraft?.costCenterName || "").trim();
        let catName = String(costCenterDraft?.categoryName || "").trim();
        if (!ccName) {
          const underMatch = resolvedText.match(/\bunder\s+(?:category\s+)?([A-Za-z0-9\s\-_&]{2,40}?)(?:\s+(?:create|banao|banavo|bana|banana|add|karo|karna)\b|$)/i);
          if (underMatch && !catName) {
            catName = underMatch[1].trim();
          }
          const cleaned = resolvedText
            .replace(/\bunder\s+(?:category\s+)?[A-Za-z0-9\s\-_&]{2,40}?\b/gi, " ")
            .replace(/\b(please|pls|ek|new|naya|nava|create|banao|banavo|bana|banana|add|make|karo|karna|karni|hai|ho|kar|do|de|me|mein|ke|liye|for|named|name|naam|ka|ki|cost\s*cent(?:er|re)s?|category)\b/gi, " ")
            .replace(/[^\p{L}\p{N}\s\-_&]/gu, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (cleaned) {
            ccName = cleaned;
          }
        }
        costCenterDraft = {
          costCenterName: ccName,
          categoryName: catName,
        };
      }

      if (actionType === "CREATE_VOUCHER" && voucherDraft) {
        const vt = String(voucherDraft.voucherType || "").trim();
        const vtLower = vt.toLowerCase();
        const isNormalMode = ["payment", "receipt", "contra"].includes(vtLower);
        const isStockTransferMode =
          vtLower === "stock journal" || vtLower === "stock transfer" || vtLower === "godown transfer";
        const isInvoiceMode = [
          "sales",
          "sale",
          "sales order",
          "sale order",
          "purchase",
          "purchases",
          "purchase order",
          "receipt note",
          "rn",
          "grn",
          "delivery note",
          "dn",
          "rejection in",
          "rejection out",
          "credit note",
          "debit note",
        ].includes(vtLower);
        const combinedCueText = `${resolvedText} ${voucherDraft.narration || ""}`.toLowerCase();

        if (!voucherDraft.date) {
          voucherDraft.date = ctx.todayDate || new Date().toISOString().split("T")[0];
        }

        if (isStockTransferMode) {
          voucherDraft.voucherType = "Stock Journal";
          voucherDraft.withTax = false;
          const godownList = Array.isArray(ctx.godowns) ? ctx.godowns : [];
          const stockList = Array.isArray(ctx.products) ? ctx.products : [];
          const sanitizeGodownVal = (val) => {
            const s = String(val || "").trim();
            if (!s || s.length > 60 || /\b(needed|if applicable|as per prompt|let's use|wait,)\b/i.test(s)) {
              return "";
            }
            return s;
          };
          const matchGodownName = (rawG, isSource = false) => {
            const clean = sanitizeGodownVal(rawG);
            if (!clean) return isSource ? "Main Location" : "";
            if (/^(main|main\s*location|default)$/i.test(clean)) return "Main Location";
            const lower = clean.toLowerCase();
            const exact = godownList.find(
              (g) => String(g.name || "").trim().toLowerCase() === lower || String(g.alias || "").trim().toLowerCase() === lower
            );
            if (exact?.name) return exact.name;
            const partial = godownList.find((g) => {
              const gn = String(g.name || "").trim().toLowerCase();
              return (gn && lower.includes(gn)) || (lower.length >= 3 && gn.includes(lower));
            });
            return partial?.name || clean;
          };

          let headerSrc = matchGodownName(voucherDraft.sourceGodown, true);
          let headerDst = matchGodownName(voucherDraft.destinationGodown, false);

          if (!headerDst || headerDst.toLowerCase() === headerSrc.toLowerCase()) {
            const fromToEn = resolvedText.match(/\bfrom\s+([A-Za-z0-9\s\-_&]{2,40}?)\s+to\s+([A-Za-z0-9\s\-_&]{2,40}?)(?:\s+(?:transfer|shift|move|bhejo|me|mein|ko|karo)\b|$)/i);
            const seMeHi = resolvedText.match(/([A-Za-z0-9\s\-_&]{2,40}?)\s+\bse\b\s+([A-Za-z0-9\s\-_&]{2,40}?)\s+(?:me|mein|ko|transfer|shift|move|bhejo)/i);
            const m = fromToEn || seMeHi;
            if (m) {
              const srcCand = m[1].replace(/^\d+(?:\.\d+)?\s+/, "").trim();
              const dstCand = m[2].trim();
              if (srcCand && !sanitizeGodownVal(voucherDraft.sourceGodown)) {
                headerSrc = matchGodownName(srcCand, true);
              }
              if (dstCand) {
                headerDst = matchGodownName(dstCand, false);
              }
            } else {
              const mentioned = godownList.filter((g) => resolvedText.toLowerCase().includes(String(g.name || "").toLowerCase()));
              if (mentioned.length >= 2) {
                headerSrc = mentioned[0].name;
                headerDst = mentioned[1].name;
              }
            }
          }

          if (!Array.isArray(voucherDraft.items) || voucherDraft.items.length === 0) {
            const matchedItems = [];
            const lowerText = resolvedText.toLowerCase();
            for (const prod of stockList) {
              const pName = String(prod.name || "").trim();
              if (!pName) continue;
              const pLower = pName.toLowerCase();
              if (lowerText.includes(pLower)) {
                const escaped = pLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                const qtyBefore = lowerText.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${String(prod.unit || "").toLowerCase()}\\s*)?${escaped}`));
                const qtyAfter = lowerText.match(new RegExp(`${escaped}\\s*(?:-|:)?\\s*(\\d+(?:\\.\\d+)?)`));
                const qty = Number(qtyBefore?.[1] || qtyAfter?.[1] || 1) || 1;
                matchedItems.push({
                  productName: pName,
                  quantity: qty,
                  rate: Number(prod.purchasePrice || prod.salesPrice || 0),
                  unit: prod.unit || "Pcs",
                });
              }
            }
            if (matchedItems.length > 0) {
              voucherDraft.items = matchedItems;
            }
          }

          voucherDraft.sourceGodown = headerSrc;
          voucherDraft.destinationGodown = headerDst;

          if (((!Array.isArray(voucherDraft.items) || voucherDraft.items.length === 0) || !headerDst) && (Date.now() - reqStartedAt < 120000)) {
            try {
              const sjExtractPrompt = `Extract godown-to-godown stock transfer details from this text as JSON.
Available Godowns: ${godownsSummary || "Main Location"}
Available Stock Items: ${productsSummary || "None"}
Instruction: ${resolvedText}`;
              const sjExtractResp = await generateWithFallback({
                contents: sjExtractPrompt,
                models: ["gemini-3.5-flash-lite"],
                attemptsPerModel: 1,
                timeoutMs: 10000,
                totalTimeoutMs: 12000,
                config: {
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      sourceGodown: { type: Type.STRING },
                      destinationGodown: { type: Type.STRING },
                      items: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            productName: { type: Type.STRING },
                            quantity: { type: Type.NUMBER },
                            rate: { type: Type.NUMBER },
                            unit: { type: Type.STRING },
                          },
                        },
                      },
                    },
                  },
                },
              });
              const extractedSj = parseJsonSafe((sjExtractResp.text || "").trim());
              if (extractedSj?.sourceGodown && !sanitizeGodownVal(voucherDraft.sourceGodown)) {
                voucherDraft.sourceGodown = matchGodownName(extractedSj.sourceGodown, true);
              }
              if (extractedSj?.destinationGodown && !headerDst) {
                voucherDraft.destinationGodown = matchGodownName(extractedSj.destinationGodown, false);
              }
              if ((!Array.isArray(voucherDraft.items) || voucherDraft.items.length === 0) && Array.isArray(extractedSj?.items) && extractedSj.items.length > 0) {
                voucherDraft.items = extractedSj.items;
              }
            } catch {
              // ignore secondary extraction failure
            }
          }

          const finalSrc = matchGodownName(voucherDraft.sourceGodown, true);
          const finalDst = matchGodownName(voucherDraft.destinationGodown, false);
          voucherDraft.sourceGodown = finalSrc;
          voucherDraft.destinationGodown = finalDst;

          if (Array.isArray(voucherDraft.items) && voucherDraft.items.length > 0) {
            voucherDraft.items = voucherDraft.items.map((it) => {
              const rawName = String(it?.productName || "").trim();
              const lowerName = rawName.toLowerCase();
              let matchedProd = null;
              if (lowerName && stockList.length > 0) {
                matchedProd =
                  stockList.find((p) => String(p.name || "").trim().toLowerCase() === lowerName) ||
                  stockList.find((p) => {
                    const pn = String(p.name || "").trim().toLowerCase();
                    return (lowerName.length >= 3 && pn.includes(lowerName)) || (pn.length >= 3 && lowerName.includes(pn));
                  });
              }
              const qty = Math.max(0.001, Number(it?.quantity) || 1);
              const fallbackRate = matchedProd ? Number(matchedProd.purchasePrice || matchedProd.salesPrice || 0) : 0;
              const rate = Math.max(0, Number(it?.rate) || fallbackRate);
              return {
                productName: matchedProd?.name || rawName,
                quantity: qty,
                rate,
                unit: String(it?.unit || matchedProd?.unit || "Pcs").trim() || "Pcs",
                sourceGodown: matchGodownName(it?.sourceGodown || finalSrc, true),
                destinationGodown: matchGodownName(it?.destinationGodown || finalDst, false),
              };
            });
            voucherDraft.amount = Number(
              voucherDraft.items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.rate) || 0), 0).toFixed(2)
            );
          }
          if (!voucherDraft.narration || voucherDraft.narration.includes("to Main Location")) {
            voucherDraft.narration = finalDst
              ? `Stock transferred from ${finalSrc} to ${finalDst}`
              : `Stock transferred from ${finalSrc}`;
          }
        }

        if (isInvoiceMode) {
          if (vtLower === "sales order" || vtLower === "sale order") voucherDraft.voucherType = "Sales Order";
          else if (vtLower === "purchase order") voucherDraft.voucherType = "Purchase Order";
          else if (vtLower === "receipt note" || vtLower === "rn" || vtLower === "grn") voucherDraft.voucherType = "Receipt Note";
          else if (vtLower === "delivery note" || vtLower === "dn") voucherDraft.voucherType = "Delivery Note";
          else if (vtLower === "rejection in") voucherDraft.voucherType = "Rejection In";
          else if (vtLower === "rejection out") voucherDraft.voucherType = "Rejection Out";

          const isSalesSide =
            vtLower === "sales" ||
            vtLower === "sale" ||
            vtLower === "credit note" ||
            vtLower === "sales order" ||
            vtLower === "sale order" ||
            vtLower === "delivery note" ||
            vtLower === "dn" ||
            vtLower === "rejection in";

          // Infer orderNumber if mentioned like PO-105 or SO-12
          if (!voucherDraft.orderNumber && (vtLower.includes("order"))) {
            const ordMatch = resolvedText.match(/\b((?:SO|PO|ORD)[\s#-]*\d+[A-Za-z0-9-]*)\b/i);
            if (ordMatch) {
              voucherDraft.orderNumber = ordMatch[1].toUpperCase().replace(/\s+/g, "-");
            }
          }

          // Infer GST% if mentioned in text
          const gstMatch = resolvedText.match(/(\d+(?:\.\d+)?)\s*%\s*(?:gst|tax|cgst|sgst|igst)?/i);
          if (gstMatch && (!Number(voucherDraft.gstRate) || Number(voucherDraft.gstRate) <= 0)) {
            voucherDraft.gstRate = Number(gstMatch[1]);
            voucherDraft.withTax = true;
          } else if (/\b(with\s*gst|gst|taxable|cgst|sgst|igst)\b/i.test(resolvedText) && !/\b(without\s*gst|no\s*gst|bina\s*gst|no\s*tax)\b/i.test(resolvedText)) {
            if (voucherDraft.withTax === undefined) voucherDraft.withTax = true;
            if (!Number(voucherDraft.gstRate)) voucherDraft.gstRate = Number(ctx.defaultTaxRate ?? 18);
          }
          if (/\bigst\b/i.test(resolvedText)) {
            voucherDraft.isInterState = true;
          }

          // Fast deterministic item match against existing stock catalog before secondary LLM call
          if (!Array.isArray(voucherDraft.items) || voucherDraft.items.length === 0) {
            const stockListPre = Array.isArray(ctx.products) ? ctx.products : [];
            const lowerTextPre = resolvedText.toLowerCase();
            const quickItems = [];
            for (const prod of stockListPre) {
              const pName = String(prod.name || "").trim();
              if (!pName) continue;
              const pLower = pName.toLowerCase();
              if (lowerTextPre.includes(pLower)) {
                const escaped = pLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                const qtyBefore = lowerTextPre.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${String(prod.unit || "").toLowerCase()}\\s*)?${escaped}`));
                const qtyAfter = lowerTextPre.match(new RegExp(`${escaped}\\s*(?:-|:)?\\s*(\\d+(?:\\.\\d+)?)`));
                const qty = Number(qtyBefore?.[1] || qtyAfter?.[1] || 1) || 1;
                const defaultRate = Number(isSalesSide ? prod.salesPrice : prod.purchasePrice) || 0;
                quickItems.push({
                  productName: pName,
                  quantity: qty,
                  rate: defaultRate || (Number(voucherDraft.amount) > 0 ? Number((Number(voucherDraft.amount) / qty).toFixed(2)) : 0),
                  unit: prod.unit || "Pcs",
                  gstRate: prod.gstRate !== undefined ? Number(prod.gstRate) : Number(voucherDraft.gstRate ?? ctx.defaultTaxRate ?? 18),
                  discountPercent: 0,
                });
              }
            }
            if (quickItems.length > 0) {
              voucherDraft.items = quickItems;
            }
          }

          // Recover items if Gemini omitted them despite prompt/schema
          if ((!Array.isArray(voucherDraft.items) || voucherDraft.items.length === 0) && (Date.now() - reqStartedAt < 120000)) {
            try {
              const itemExtractPrompt = `Extract invoice line items and party from this text as JSON.
Available Stock Items: ${productsSummary || "None"}
Available Ledgers: ${ledgersSummary || "None"}
Instruction: ${resolvedText}`;
              const itemExtractResp = await generateWithFallback({
                contents: itemExtractPrompt,
                models: ["gemini-3.5-flash-lite"],
                attemptsPerModel: 1,
                timeoutMs: 10000,
                totalTimeoutMs: 12000,
                config: {
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      partyName: { type: Type.STRING },
                      withTax: { type: Type.BOOLEAN },
                      gstRate: { type: Type.NUMBER },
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
                            discountPercent: { type: Type.NUMBER },
                            batchNumber: { type: Type.STRING },
                            manufacturingDate: { type: Type.STRING },
                            expiryDate: { type: Type.STRING },
                          },
                          required: ["productName", "quantity", "rate"],
                        },
                      },
                    },
                    required: ["items"],
                  },
                },
              });
              const extracted = parseJsonSafe(itemExtractResp.text || "{}");
              if (Array.isArray(extracted?.items) && extracted.items.length > 0) {
                voucherDraft.items = extracted.items;
              }
              if (extracted?.partyName && !voucherDraft.partyName) {
                voucherDraft.partyName = extracted.partyName;
              }
              if (typeof extracted?.withTax === "boolean" && voucherDraft.withTax === undefined) {
                voucherDraft.withTax = extracted.withTax;
              }
              if (Number(extracted?.gstRate) > 0 && !Number(voucherDraft.gstRate)) {
                voucherDraft.gstRate = Number(extracted.gstRate);
              }
            } catch (extractErr) {
              console.warn("Secondary invoice item extraction failed:", extractErr?.message || extractErr);
            }
          }

          // Normalize items & match against existing stock products
          const explicitPctMatches = resolvedText.match(/(\d+(?:\.\d+)?)\s*%/g) || [];
          const hasSingleExplicitGlobalPct = explicitPctMatches.length === 1;
          if (Array.isArray(voucherDraft.items) && voucherDraft.items.length > 0) {
            const stockList = Array.isArray(ctx.products) ? ctx.products : [];
            voucherDraft.items = voucherDraft.items.map((it) => {
              const rawName = String(it?.productName || "").trim();
              const lowerName = rawName.toLowerCase();
              let matchedProd = null;
              if (lowerName && stockList.length > 0) {
                matchedProd =
                  stockList.find((p) => String(p.name || "").trim().toLowerCase() === lowerName) ||
                  stockList.find((p) => {
                    const pn = String(p.name || "").trim().toLowerCase();
                    return (lowerName.length >= 3 && pn.includes(lowerName)) || (pn.length >= 3 && lowerName.includes(pn));
                  });
              }
              const qty = Math.max(0.001, Number(it?.quantity) || 1);
              const fallbackRate = matchedProd ? Number(isSalesSide ? matchedProd.salesPrice : matchedProd.purchasePrice) || 0 : 0;
              const rate = Math.max(0, Number(it?.rate) || fallbackRate);
              const itemGstRate =
                it?.gstRate !== undefined && it?.gstRate !== null
                  ? Number(it.gstRate)
                  : !hasSingleExplicitGlobalPct && matchedProd?.gstRate !== undefined
                    ? Number(matchedProd.gstRate)
                    : Number(voucherDraft.gstRate ?? matchedProd?.gstRate ?? ctx.defaultTaxRate ?? 18);
              return {
                productName: matchedProd?.name || rawName,
                quantity: qty,
                rate,
                unit: String(it?.unit || matchedProd?.unit || "Pcs").trim() || "Pcs",
                gstRate: itemGstRate,
                discountPercent: Math.max(0, Number(it?.discountPercent) || 0),
                ...(it?.batchNumber ? { batchNumber: String(it.batchNumber).trim() } : {}),
                ...(it?.manufacturingDate ? { manufacturingDate: String(it.manufacturingDate).trim() } : {}),
                ...(it?.expiryDate ? { expiryDate: String(it.expiryDate).trim() } : {}),
              };
            });

            const uniqueRates = new Set(voucherDraft.items.map((i) => Number(i.gstRate || 0)));
            if (uniqueRates.size > 1 && !/\b(without\s*gst|no\s*gst|bina\s*gst|no\s*tax)\b/i.test(resolvedText)) {
              voucherDraft.withTax = true;
              voucherDraft.useRateWiseLedgers = true;
            } else if (/\b((?:sales|purchase)\s*\d+\s*%|alag\s*alag\s*ledger|separate\s*(?:sales|purchase)?\s*ledger|rate[\s-]*wise\s*ledger)\b/i.test(resolvedText)) {
              voucherDraft.useRateWiseLedgers = true;
            }
          }
        }

        if (isNormalMode) {
          if (!Number(voucherDraft.amount) || Number(voucherDraft.amount) <= 0) {
            const numMatches = resolvedText.replace(/,/g, "").match(/\b\d+(?:\.\d+)?\b/g);
            if (numMatches && numMatches.length === 1) {
              voucherDraft.amount = Number(numMatches[0]);
            }
          }

          if (!voucherDraft.accountName) {
            voucherDraft.accountName = /\b(bank|upi|gpay|phonepe|paytm|neft|rtgs|imps|cheque|chq|card|online|hdfc|sbi|icici|axis)\b/i.test(resolvedText)
              ? "Bank"
              : "Cash";
          }

          const currentCounterparty = String(voucherDraft.counterpartyName || voucherDraft.partyName || "").trim();
          const isGenericMisc = !currentCounterparty || /^(misc|miscellaneous)\s*(exp|expense|expenses)?$/i.test(currentCounterparty);

          if (isGenericMisc) {
            const expenseKeywordMap = [
              { test: /\b(salary|salaries|staff\s*salary|pagar|vetan)\b/i, name: "Salary", group: "Indirect Expenses" },
              { test: /\b(wages|majdoori|labour|labor)\b/i, name: "Wages", group: "Direct Expenses" },
              { test: /\b(rent|kiraya)\b/i, name: "Rent", group: "Indirect Expenses" },
              { test: /\b(electricity|electric|bijli|light\s*bill|power\s*bill)\b/i, name: "Electricity Bill", group: "Indirect Expenses" },
              { test: /\b(petrol|diesel|fuel|conveyance|transport|auto|cab|travel)\b/i, name: "Fuel & Conveyance", group: "Indirect Expenses" },
              { test: /\b(tea|chai|coffee|nashta|refreshment|snacks)\b/i, name: "Tea & Refreshment", group: "Indirect Expenses" },
              { test: /\b(internet|wifi|broadband|mobile|phone|recharge|telephone)\b/i, name: "Telephone & Internet", group: "Indirect Expenses" },
              { test: /\b(courier|postage|freight|delivery|shipping)\b/i, name: "Freight & Courier", group: "Direct Expenses" },
              { test: /\b(stationery|printing|paper|pen)\b/i, name: "Printing & Stationery", group: "Indirect Expenses" },
              { test: /\b(repair|maintenance|servicing)\b/i, name: "Repair & Maintenance", group: "Indirect Expenses" },
              { test: /\b(commission|brokerage|dalali)\b/i, name: "Commission", group: "Indirect Expenses" },
              { test: /\b(advertisement|marketing|ads)\b/i, name: "Advertisement Expenses", group: "Indirect Expenses" },
            ];
            for (const entry of expenseKeywordMap) {
              if (entry.test.test(combinedCueText)) {
                voucherDraft.counterpartyName = entry.name;
                if (!voucherDraft.counterpartyGroup) {
                  voucherDraft.counterpartyGroup = entry.group;
                }
                break;
              }
            }
          }

          if (!voucherDraft.narration && voucherDraft.counterpartyName) {
            voucherDraft.narration = `${vt || "Payment"} - ${voucherDraft.counterpartyName}`;
          }
        }

        // Normalize Cost Center allocations across all voucher modes
        const ccList = Array.isArray(ctx.costCenters) ? ctx.costCenters : [];
        const hasHeaderCc = Array.isArray(voucherDraft.costCenterAllocations) && voucherDraft.costCenterAllocations.length > 0;
        const hasJournalCc = Array.isArray(voucherDraft.journalLines) && voucherDraft.journalLines.some((jl) => Array.isArray(jl?.costCenterAllocations) && jl.costCenterAllocations.length > 0);
        const mentionsKnownCc = ccList.some((c) => {
          const cn = String(c?.name || "").trim().toLowerCase();
          return cn.length >= 3 && resolvedText.toLowerCase().includes(cn);
        });
        const mentionsCcCue =
          /\b(cost\s*cent(?:er|re)s?|allocat(?:e|ed|ion)|split|department|dept|branch|site|project)\b/i.test(combinedCueText) ||
          mentionsKnownCc;

        if (!hasHeaderCc && !hasJournalCc && mentionsCcCue && (Date.now() - reqStartedAt < 120000)) {
          try {
            const ccExtractPrompt = `Extract all Cost Center allocations from this accounting instruction as JSON.
Total Voucher Amount: ${Number(voucherDraft.amount) || 0}
Existing Cost Centers: ${costCentersSummary}
Instruction: ${resolvedText}
Rules: Return costCenterAllocations array with { costCenterName, categoryName, amount }. If a single cost center is mentioned without a separate amount, set amount = Total Voucher Amount.`;
            const ccExtractResp = await generateWithFallback({
              contents: ccExtractPrompt,
              models: ["gemini-3.5-flash-lite"],
              attemptsPerModel: 1,
              timeoutMs: 10000,
              totalTimeoutMs: 12000,
              config: {
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    costCenterAllocations: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          costCenterName: { type: Type.STRING },
                          categoryName: { type: Type.STRING },
                          amount: { type: Type.NUMBER },
                        },
                        required: ["costCenterName", "amount"],
                      },
                    },
                  },
                  required: ["costCenterAllocations"],
                },
              },
            });
            const extractedCc = parseJsonSafe((ccExtractResp.text || "").trim());
            if (Array.isArray(extractedCc?.costCenterAllocations) && extractedCc.costCenterAllocations.length > 0) {
              voucherDraft.costCenterAllocations = extractedCc.costCenterAllocations;
            }
          } catch (ccErr) {
            console.warn("Cost center fallback extraction failed:", ccErr?.message || ccErr);
          }
        }

        const normalizeCcArray = (rawArr, fallbackAmt) => {
          if (!Array.isArray(rawArr) || rawArr.length === 0) return undefined;
          const valid = rawArr.filter((a) => String(a?.costCenterName || "").trim().length > 0);
          if (valid.length === 0) return undefined;
          return valid.map((a) => {
            const rawName = String(a.costCenterName || "").trim();
            const lower = rawName.toLowerCase();
            const matched =
              ccList.find((c) => String(c.name || "").trim().toLowerCase() === lower) ||
              ccList.find((c) => {
                const cn = String(c.name || "").trim().toLowerCase();
                return (lower.length >= 3 && cn.includes(lower)) || (cn.length >= 3 && lower.includes(cn));
              });
            const amt = Number(a.amount) > 0 ? Number(a.amount) : (valid.length === 1 && fallbackAmt > 0 ? fallbackAmt : 0);
            return {
              costCenterName: matched?.name || rawName,
              categoryName: String(a.categoryName || matched?.categoryName || "").trim() || undefined,
              amount: Number(amt.toFixed(2)),
            };
          });
        };

        const normalizedVoucherCc = normalizeCcArray(voucherDraft.costCenterAllocations, Number(voucherDraft.amount) || 0);
        if (normalizedVoucherCc) {
          voucherDraft.costCenterAllocations = normalizedVoucherCc;
        }
        if (Array.isArray(voucherDraft.journalLines)) {
          voucherDraft.journalLines = voucherDraft.journalLines.map((jl) => {
            const lineCc = normalizeCcArray(jl?.costCenterAllocations, Number(jl?.amount) || 0);
            return lineCc ? { ...jl, costCenterAllocations: lineCc } : jl;
          });
        }
      }

      // Normalization for BATCH_ACTIONS sub-items
      if (actionType === "BATCH_ACTIONS" && Array.isArray(batchActions)) {
        const ccListBatch = Array.isArray(ctx.costCenters) ? ctx.costCenters : [];
        const stockListBatch = Array.isArray(ctx.products) ? ctx.products : [];
        const batchProductMeta = new Map();
        const batchPoNumbers = new Map();
        const batchSoNumbers = new Map();
        const batchRnNumbers = new Map();
        const batchDnNumbers = new Map();
        let batchPoSeq = 1;
        let batchSoSeq = 1;
        let batchRnSeq = 1;
        let batchDnSeq = 1;

        const subTypeAliases = {
          ADD_COMPANY: "CREATE_COMPANY",
          NEW_COMPANY: "CREATE_COMPANY",
          CREATE_FIRM: "CREATE_COMPANY",
          ADD_BUDGET: "CREATE_BUDGET",
          NEW_BUDGET: "CREATE_BUDGET",
          SET_BUDGET: "CREATE_BUDGET",
          ADD_SCENARIO: "CREATE_SCENARIO",
          NEW_SCENARIO: "CREATE_SCENARIO",
          CREATE_SCENERIO: "CREATE_SCENARIO",
          CREATE_PROJECTION: "CREATE_SCENARIO",
          CREATE_STOCK_ITEM: "CREATE_PRODUCT",
          CREATE_ITEM: "CREATE_PRODUCT",
          ADD_PRODUCT: "CREATE_PRODUCT",
          ADD_STOCK_ITEM: "CREATE_PRODUCT",
          CREATE_PARTY: "CREATE_LEDGER",
          ADD_LEDGER: "CREATE_LEDGER",
          CREATE_ACCOUNT: "CREATE_LEDGER",
          ADD_GODOWN: "CREATE_GODOWN",
          CREATE_WAREHOUSE: "CREATE_GODOWN",
          ADD_COST_CENTER: "CREATE_COST_CENTER",
          CREATE_COST_CENTRE: "CREATE_COST_CENTER",
          ADD_VOUCHER: "CREATE_VOUCHER",
          VOUCHER: "CREATE_VOUCHER",
          CREATE_INVOICE: "CREATE_VOUCHER",
          CREATE_ORDER: "CREATE_VOUCHER",
        };
        const vTypeAliases = {
          sales: "Sales",
          sale: "Sales",
          "sales order": "Sales Order",
          "sale order": "Sales Order",
          so: "Sales Order",
          purchase: "Purchase",
          purchases: "Purchase",
          "purchase order": "Purchase Order",
          po: "Purchase Order",
          "receipt note": "Receipt Note",
          rn: "Receipt Note",
          grn: "Receipt Note",
          "delivery note": "Delivery Note",
          dn: "Delivery Note",
          "rejection in": "Rejection In",
          "rejection out": "Rejection Out",
          payment: "Payment",
          payments: "Payment",
          receipt: "Receipt",
          receipts: "Receipt",
          contra: "Contra",
          journal: "Journal",
          "credit note": "Credit Note",
          "debit note": "Debit Note",
          "stock journal": "Stock Journal",
          "stock transfer": "Stock Journal",
          "godown transfer": "Stock Journal",
        };

        batchActions = batchActions
          .filter((item) => item && item.actionType)
          .map((item) => {
            const rawSub = String(item.actionType || "").trim().toUpperCase();
            const subType = subTypeAliases[rawSub] || rawSub;

            if (subType === "CREATE_COMPANY" && item.companyDraft) {
              const normalizedCd = normalizeCompanyDraft(item.companyDraft);
              if (!normalizedCd.companyName) return null;
              return { ...item, actionType: "CREATE_COMPANY", companyDraft: normalizedCd };
            }

            if (subType === "CREATE_BUDGET" && item.budgetDraft) {
              const normalizedBd = normalizeBudgetDraft(item.budgetDraft);
              if (!normalizedBd.budgetName) return null;
              return { ...item, actionType: "CREATE_BUDGET", budgetDraft: normalizedBd };
            }

            if (subType === "CREATE_SCENARIO" && item.scenarioDraft) {
              const normalizedSd = normalizeScenarioDraft(item.scenarioDraft);
              if (!normalizedSd.scenarioName) return null;
              return { ...item, actionType: "CREATE_SCENARIO", scenarioDraft: normalizedSd };
            }

            if (subType === "CREATE_PRODUCT" && item.productDraft) {
              const pd = { ...item.productDraft };
              const cleanName = String(pd.productName || pd.name || "").trim();
              if (!cleanName) return null;
              let cleanUnit = String(pd.unit || "Pcs").trim();
              if (cleanUnit.includes("—")) {
                cleanUnit = cleanUnit.split("—")[0].trim() || "Pcs";
              }
              const normalizedOpeningBatches = Array.isArray(pd.openingBatches)
                ? pd.openingBatches
                    .filter((b) => b && (String(b.batchNumber || "").trim() || b.manufacturingDate || b.expiryDate))
                    .map((b) => ({
                      batchNumber: String(b.batchNumber || "").trim() || "Batch-1",
                      ...(b.manufacturingDate ? { manufacturingDate: String(b.manufacturingDate).trim() } : {}),
                      ...(b.expiryDate ? { expiryDate: String(b.expiryDate).trim() } : {}),
                      quantity: Math.max(0, Number(b.quantity) || 0),
                      ...(Number(b.rate) > 0 ? { rate: Number(b.rate) } : {}),
                    }))
                : [];
              const openingBatchesSum = normalizedOpeningBatches.reduce((s, b) => s + b.quantity, 0);
              const normalizedPd = {
                ...pd,
                productName: cleanName,
                stockGroup: String(pd.stockGroup || "Primary").trim() || "Primary",
                unit: cleanUnit || "Pcs",
                hsnCode: String(pd.hsnCode || "").trim(),
                openingStock: Math.max(0, Number(pd.openingStock ?? pd.openingQty ?? openingBatchesSum) || 0),
                ...(normalizedOpeningBatches.length > 0 ? { openingBatches: normalizedOpeningBatches } : {}),
                purchasePrice: Math.max(0, Number(pd.purchasePrice ?? pd.rate ?? 0) || 0),
                salesPrice: Math.max(0, Number(pd.salesPrice ?? pd.rate ?? pd.purchasePrice ?? 0) || 0),
                gstRate: pd.gstRate !== undefined && pd.gstRate !== null ? Math.max(0, Number(pd.gstRate) || 0) : Number(ctx.defaultTaxRate ?? 18),
              };
              batchProductMeta.set(cleanName.toLowerCase(), normalizedPd);
              return { ...item, actionType: "CREATE_PRODUCT", productDraft: normalizedPd };
            }

            if (subType === "CREATE_LEDGER" && item.ledgerDraft) {
              const ld = { ...item.ledgerDraft };
              const cleanName = String(ld.ledgerName || ld.name || "").trim();
              if (!cleanName) return null;
              return {
                ...item,
                actionType: "CREATE_LEDGER",
                ledgerDraft: {
                  ...ld,
                  ledgerName: cleanName,
                  ledgerGroup: String(ld.ledgerGroup || "Sundry Debtors").trim() || "Sundry Debtors",
                  openingBalance: Math.max(0, Number(ld.openingBalance) || 0),
                  balanceType: ld.balanceType === "Cr" ? "Cr" : "Dr",
                },
              };
            }

            if (subType === "CREATE_VOUCHER" && item.voucherDraft) {
              const vd = { ...item.voucherDraft };
              if (!vd.date) vd.date = ctx.todayDate || new Date().toISOString().split("T")[0];
              const vtLow = String(vd.voucherType || "").trim().toLowerCase();
              vd.voucherType = vTypeAliases[vtLow] || vd.voucherType || "Payment";
              const normVtLow = String(vd.voucherType).trim().toLowerCase();
              const isNormalBatch = ["payment", "receipt", "contra"].includes(normVtLow);
              const isInvoiceBatch = [
                "sales",
                "purchase",
                "sales order",
                "purchase order",
                "receipt note",
                "delivery note",
                "rejection in",
                "rejection out",
                "credit note",
                "debit note",
              ].includes(normVtLow);
              const isSalesSide = ["sales", "credit note", "sales order", "delivery note", "rejection in"].includes(normVtLow);

              if (isNormalBatch) {
                if (!vd.accountName) {
                  vd.accountName = /\b(bank|upi|neft|rtgs|imps|cheque|chq|online)\b/i.test(`${resolvedText} ${vd.narration || ""}`)
                    ? "Bank"
                    : "Cash";
                }
                vd.counterpartyName = String(vd.counterpartyName || vd.partyName || "").trim();
                const itemsFallback = Array.isArray(vd.items)
                  ? vd.items.reduce((s, it) => s + Math.max(0, Number(it?.quantity) || 1) * Math.max(0, Number(it?.rate) || 0), 0)
                  : 0;
                const finalAmt = Math.max(0, Number(vd.amount) || itemsFallback || 0);
                if (finalAmt <= 0) return null;
                vd.amount = Number(finalAmt.toFixed(2));
                vd.withTax = false;
                vd.gstRate = 0;
              }

              if (isInvoiceBatch && Array.isArray(vd.items)) {
                const hadItems = vd.items.length > 0;
                const positiveItems = vd.items.filter((it) => Number(it?.quantity) > 0);
                if (hadItems && positiveItems.length === 0) {
                  return null;
                }
                vd.items = positiveItems.map((it) => {
                  const rawName = String(it?.productName || "").trim();
                  const lowerName = rawName.toLowerCase();
                  const matchedProd = lowerName
                    ? stockListBatch.find((p) => String(p.name || "").trim().toLowerCase() === lowerName) ||
                      batchProductMeta.get(lowerName)
                    : null;
                  const fallbackRate = matchedProd ? Number(isSalesSide ? matchedProd.salesPrice : matchedProd.purchasePrice) : 0;
                  const qty = Math.max(0.001, Number(it?.quantity) || 1);
                  const rate = Math.max(0, Number(it?.rate) || fallbackRate || 0);
                  const explicitNoTax = vd.withTax === false;
                  const itemGst = explicitNoTax
                    ? 0
                    : it?.gstRate !== undefined && it?.gstRate !== null
                      ? Number(it.gstRate)
                      : Number(vd.gstRate ?? matchedProd?.gstRate ?? ctx.defaultTaxRate ?? 18);
                  return {
                    ...it,
                    productName: matchedProd?.name || matchedProd?.productName || rawName,
                    quantity: qty,
                    rate,
                    unit: String(it?.unit || matchedProd?.unit || "Pcs").trim() || "Pcs",
                    gstRate: itemGst,
                    discountPercent: Math.max(0, Number(it?.discountPercent) || 0),
                    ...(it?.batchNumber ? { batchNumber: String(it.batchNumber).trim() } : {}),
                    ...(it?.manufacturingDate ? { manufacturingDate: String(it.manufacturingDate).trim() } : {}),
                    ...(it?.expiryDate ? { expiryDate: String(it.expiryDate).trim() } : {}),
                  };
                });
                const itemsSum = vd.items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.rate) || 0) * (1 - Math.min(100, Math.max(0, Number(it.discountPercent) || 0)) / 100), 0);
                if (!Number(vd.amount) || Number(vd.amount) <= 0) {
                  vd.amount = Number(itemsSum.toFixed(2));
                }
                if (vd.withTax === false) {
                  vd.gstRate = 0;
                }

                const partyKey = String(vd.partyName || "").trim().toLowerCase();
                const itemKey = String(vd.items[0]?.productName || "").trim().toLowerCase();
                const pairKey = `${partyKey}|${itemKey}`;

                if (vd.voucherType === "Purchase Order") {
                  const poNo = String(vd.orderNumber || "").trim() || `PO-${batchPoSeq}`;
                  batchPoSeq++;
                  vd.orderNumber = poNo;
                  batchPoNumbers.set(pairKey, poNo);
                  if (!batchPoNumbers.has(partyKey)) batchPoNumbers.set(partyKey, poNo);
                } else if (vd.voucherType === "Sales Order") {
                  const soNo = String(vd.orderNumber || "").trim() || `SO-${batchSoSeq}`;
                  batchSoSeq++;
                  vd.orderNumber = soNo;
                  batchSoNumbers.set(pairKey, soNo);
                  if (!batchSoNumbers.has(partyKey)) batchSoNumbers.set(partyKey, soNo);
                } else if (vd.voucherType === "Receipt Note") {
                  const rnNo = String(vd.orderNumber || "").trim() || `RN-${batchRnSeq}`;
                  batchRnSeq++;
                  vd.orderNumber = rnNo;
                  if (!vd.referenceOrderNo) {
                    vd.referenceOrderNo = batchPoNumbers.get(pairKey) || batchPoNumbers.get(partyKey) || "";
                  }
                  batchRnNumbers.set(pairKey, rnNo);
                  if (!batchRnNumbers.has(partyKey)) batchRnNumbers.set(partyKey, rnNo);
                } else if (vd.voucherType === "Delivery Note") {
                  const dnNo = String(vd.orderNumber || "").trim() || `DN-${batchDnSeq}`;
                  batchDnSeq++;
                  vd.orderNumber = dnNo;
                  if (!vd.referenceOrderNo) {
                    vd.referenceOrderNo = batchSoNumbers.get(pairKey) || batchSoNumbers.get(partyKey) || "";
                  }
                  batchDnNumbers.set(pairKey, dnNo);
                  if (!batchDnNumbers.has(partyKey)) batchDnNumbers.set(partyKey, dnNo);
                } else if (vd.voucherType === "Purchase") {
                  const matchedRn = batchRnNumbers.get(pairKey) || batchRnNumbers.get(partyKey);
                  if (matchedRn) {
                    if (!vd.referenceOrderNo) vd.referenceOrderNo = matchedRn;
                    vd.skipStockUpdate = true;
                  } else if (!vd.referenceOrderNo) {
                    vd.referenceOrderNo = batchPoNumbers.get(pairKey) || batchPoNumbers.get(partyKey) || undefined;
                  }
                } else if (vd.voucherType === "Sales") {
                  const matchedDn = batchDnNumbers.get(pairKey) || batchDnNumbers.get(partyKey);
                  if (matchedDn) {
                    if (!vd.referenceOrderNo) vd.referenceOrderNo = matchedDn;
                    vd.skipStockUpdate = true;
                  } else if (!vd.referenceOrderNo) {
                    vd.referenceOrderNo = batchSoNumbers.get(pairKey) || batchSoNumbers.get(partyKey) || undefined;
                  }
                }
              }

              if (Array.isArray(vd.costCenterAllocations) && vd.costCenterAllocations.length > 0) {
                vd.costCenterAllocations = vd.costCenterAllocations
                  .filter((a) => String(a?.costCenterName || "").trim().length > 0)
                  .map((a) => {
                    const matched = ccListBatch.find((c) => String(c.name || "").trim().toLowerCase() === String(a.costCenterName || "").trim().toLowerCase());
                    return {
                      costCenterName: matched?.name || String(a.costCenterName || "").trim(),
                      categoryName: String(a.categoryName || matched?.categoryName || "").trim() || undefined,
                      amount: Number(Number(a.amount || vd.amount || 0).toFixed(2)),
                    };
                  });
              }
              return { ...item, actionType: "CREATE_VOUCHER", voucherDraft: vd };
            }
            if (subType === "CREATE_GODOWN" && item.godownDraft) {
              const gName = String(item.godownDraft.godownName || "").trim();
              if (!gName) return null;
              return {
                ...item,
                actionType: "CREATE_GODOWN",
                godownDraft: {
                  godownName: gName,
                  alias: String(item.godownDraft.alias || "").trim(),
                  parentGodown: String(item.godownDraft.parentGodown || "Primary").trim() || "Primary",
                  address: String(item.godownDraft.address || "").trim(),
                },
              };
            }
            if (subType === "CREATE_COST_CENTER" && item.costCenterDraft) {
              const ccName = String(item.costCenterDraft.costCenterName || "").trim();
              if (!ccName) return null;
              return {
                ...item,
                actionType: "CREATE_COST_CENTER",
                costCenterDraft: {
                  costCenterName: ccName,
                  categoryName: String(item.costCenterDraft.categoryName || "").trim(),
                },
              };
            }
            return { ...item, actionType: subType };
          })
          .filter(Boolean);
      }

      const isWriteAction = [
        "CREATE_COMPANY",
        "CREATE_BUDGET",
        "CREATE_SCENARIO",
        "CREATE_VOUCHER",
        "CREATE_LEDGER",
        "CREATE_PRODUCT",
        "CREATE_GODOWN",
        "CREATE_COST_CENTER",
        "BATCH_ACTIONS",
      ].includes(actionType);
      const explicitPreviewOnly = /\b(preview|sirf\s*batao|only\s*tell|save\s*mat|do\s*not\s*save|mat\s*banao)\b/i.test(resolvedText);
      const explicitAutoRequested = /\b(automatic|automatically|auto[\s-]*save|seedhe\s*save|direct\s*save)\b/i.test(resolvedText);
      const hasMissingRequiredCompanyName = actionType === "CREATE_COMPANY" && !String(companyDraft?.companyName || "").trim();
      const budgetAllocs = [
        ...(budgetDraft?.groupAllocations || []),
        ...(budgetDraft?.ledgerAllocations || []),
        ...(budgetDraft?.costCenterAllocations || []),
      ];
      const hasPositiveBudgetAlloc = budgetAllocs.some((a) => Number(a?.amount) > 0);
      const hasIncompleteBudget =
        actionType === "CREATE_BUDGET" &&
        (!String(budgetDraft?.budgetName || "").trim() || !hasPositiveBudgetAlloc);
      const hasCompleteBudget =
        actionType === "CREATE_BUDGET" &&
        Boolean(String(budgetDraft?.budgetName || "").trim()) &&
        hasPositiveBudgetAlloc;

      const rawProductDraft = parsed?.productDraft && typeof parsed.productDraft === "object" ? parsed.productDraft : null;
      const productDraft = rawProductDraft
        ? (() => {
            const cleanName = String(
              rawProductDraft.productName ||
                rawProductDraft.name ||
                rawProductDraft.itemName ||
                rawProductDraft.stockItemName ||
                rawProductDraft.item ||
                rawProductDraft.title ||
                ""
            ).trim();
            let cleanUnit = String(rawProductDraft.unit || "Pcs").trim();
            if (cleanUnit.includes("—")) {
              cleanUnit = cleanUnit.split("—")[0].trim() || "Pcs";
            }
            const normalizedOpeningBatches = Array.isArray(rawProductDraft.openingBatches)
              ? rawProductDraft.openingBatches
                  .filter((b) => b && (String(b.batchNumber || "").trim() || b.manufacturingDate || b.expiryDate))
                  .map((b) => ({
                    batchNumber: String(b.batchNumber || "").trim() || "Batch-1",
                    ...(b.manufacturingDate ? { manufacturingDate: String(b.manufacturingDate).trim() } : {}),
                    ...(b.expiryDate ? { expiryDate: String(b.expiryDate).trim() } : {}),
                    quantity: Math.max(0, Number(b.quantity) || 0),
                    ...(Number(b.rate) > 0 ? { rate: Number(b.rate) } : {}),
                  }))
              : [];
            const openingBatchesSum = normalizedOpeningBatches.reduce((s, b) => s + b.quantity, 0);
            return {
              ...rawProductDraft,
              productName: cleanName,
              stockGroup: String(rawProductDraft.stockGroup || "Primary").trim() || "Primary",
              unit: cleanUnit || "Pcs",
              hsnCode: String(rawProductDraft.hsnCode || "").trim(),
              openingStock: Math.max(0, Number(rawProductDraft.openingStock ?? rawProductDraft.openingQty ?? openingBatchesSum) || 0),
              ...(normalizedOpeningBatches.length > 0 ? { openingBatches: normalizedOpeningBatches } : {}),
              purchasePrice: Math.max(0, Number(rawProductDraft.purchasePrice ?? rawProductDraft.rate ?? 0) || 0),
              salesPrice: Math.max(0, Number(rawProductDraft.salesPrice ?? rawProductDraft.rate ?? rawProductDraft.purchasePrice ?? 0) || 0),
              gstRate:
                rawProductDraft.gstRate !== undefined && rawProductDraft.gstRate !== null
                  ? Math.max(0, Number(rawProductDraft.gstRate) || 0)
                  : Number(ctx.defaultTaxRate ?? 18),
            };
          })()
        : null;

      const hasMissingRequiredProductName =
        actionType === "CREATE_PRODUCT" && !String(productDraft?.productName || "").trim();

      const hasMissingRequiredScenarioName =
        actionType === "CREATE_SCENARIO" && !String(scenarioDraft?.scenarioName || "").trim();
      const hasCompleteScenario =
        actionType === "CREATE_SCENARIO" && Boolean(String(scenarioDraft?.scenarioName || "").trim());

      const autoExecute =
        isWriteAction &&
        !explicitPreviewOnly &&
        !hasMissingRequiredCompanyName &&
        !hasIncompleteBudget &&
        !hasMissingRequiredScenarioName &&
        !hasMissingRequiredProductName &&
        (Boolean(parsed?.autoExecute) ||
          hasFileAttachment ||
          explicitAutoRequested ||
          hasCompleteBudget ||
          hasCompleteScenario ||
          (actionType === "CREATE_COMPANY" && Boolean(companyDraft?.companyName)));

      res.json({
        transcript: transcript || undefined,
        actionType,
        autoExecute,
        reply: String(parsed?.reply || ""),
        navigationTarget: parsed?.navigationTarget || null,
        scannerType: parsed?.scannerType || null,
        companyDraft,
        budgetDraft,
        scenarioDraft,
        voucherDraft,
        ledgerDraft: parsed?.ledgerDraft || null,
        productDraft,
        godownDraft,
        costCenterDraft,
        batchActions: actionType === "BATCH_ACTIONS" ? batchActions : null,
        deleteTarget: parsed?.deleteTarget || null,
      });
    } catch (error) {
      console.error("AI Assistant API error:", error);
      const mapped = mapGeminiError(error, "AI Assistant could not process your request.");
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  const getAdminServices = async () => {
    const { initializeApp: initAdminApp, getApps: getAdminApps, getApp: getAdminApp } = await import("firebase-admin/app");
    const { getAuth: getAdminAuth } = await import("firebase-admin/auth");
    const { getFirestore: getAdminFirestore } = await import("firebase-admin/firestore");

    const projectId = (process.env.FIREBASE_PROJECT_ID || "apt-memento-485612-d6").trim();
    const databaseId = (process.env.FIREBASE_DATABASE_ID || "").trim();

    const adminApp = getAdminApps().length > 0 ? getAdminApp() : initAdminApp({ projectId });
    const authAdmin = getAdminAuth(adminApp);
    const dbAdmin =
      databaseId && databaseId !== "(default)"
        ? getAdminFirestore(adminApp, databaseId)
        : getAdminFirestore(adminApp);

    return { adminApp, authAdmin, dbAdmin, projectId, databaseId: databaseId || "(default)" };
  };

  const getOfflineSigningKeyPem = () => {
    const raw = (process.env.OFFLINE_LICENSE_PRIVATE_KEY || "").trim();
    if (!raw || raw === "MY_OFFLINE_LICENSE_PRIVATE_KEY") return "";
    return raw.replace(/\\n/g, "\n");
  };

  const getOfflinePublicKeyPem = () => {
    const configured = (process.env.OFFLINE_LICENSE_PUBLIC_KEY || process.env.VITE_OFFLINE_LICENSE_PUBLIC_KEY || "").trim();
    if (configured) return configured.replace(/\\n/g, "\n");
    const priv = getOfflineSigningKeyPem();
    if (!priv) return "";
    try {
      const pubKey = crypto.createPublicKey(priv);
      return pubKey.export({ type: "spki", format: "pem" }).toString();
    } catch {
      return "";
    }
  };

  const signOfflineLicenseToken = (payloadObj) => {
    const privPem = getOfflineSigningKeyPem();
    if (!privPem) return null;
    try {
      const payloadBytes = Buffer.from(JSON.stringify(payloadObj), "utf8");
      const signatureBytes = crypto.sign(null, payloadBytes, privPem);
      return `SA1.${payloadBytes.toString("base64url")}.${signatureBytes.toString("base64url")}`;
    } catch (err) {
      console.error("Failed to sign offline license token:", err?.message || err);
      return null;
    }
  };

  const setDesktopActivationCors = (req, res) => {
    const origin = String(req.headers.origin || "");
    const appUrlOrigin = (() => {
      try {
        return process.env.APP_URL ? new URL(process.env.APP_URL).origin : "";
      } catch {
        return "";
      }
    })();
    if (origin === "null" || origin.startsWith("file://")) {
      res.setHeader("Access-Control-Allow-Origin", origin || "null");
    } else if (origin && (origin === appUrlOrigin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    } else if (!origin) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Vary", "Origin");
  };

  app.options("/api/auth/activate-key", (req, res) => {
    setDesktopActivationCors(req, res);
    res.sendStatus(204);
  });

  app.get("/api/auth/license-public-key", (req, res) => {
    setDesktopActivationCors(req, res);
    const publicKeyPem = getOfflinePublicKeyPem();
    res.json({
      configured: Boolean(publicKeyPem),
      publicKeyPem: publicKeyPem || null,
    });
  });

  app.post("/api/auth/activate-key", async (req, res) => {
    setDesktopActivationCors(req, res);
    try {
      const { activationKey, email, password, mode, clientType } = req.body || {};
      const normalizedKey = typeof activationKey === "string" ? activationKey.trim().toUpperCase() : "";
      const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
      const cleanPassword = typeof password === "string" ? password : "";
      const flowMode = mode === "reactivate" ? "reactivate" : "activate";
      const isOfflineDesktop = clientType === "offline_desktop";

      if (!normalizedKey || normalizedKey.length > 64 || !/^[A-Z0-9_-]+$/.test(normalizedKey)) {
        return res.status(400).json({ error: "Please enter a valid License / Activation Key." });
      }
      if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: "Please enter a valid Email ID." });
      }
      if (flowMode === "activate" && cleanPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters long." });
      }
      if (isOfflineDesktop && flowMode === "reactivate" && cleanPassword.length > 0 && cleanPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters long." });
      }

      const { authAdmin, dbAdmin } = await getAdminServices();

      // Lookup activation key by document ID first, then by activationKey field
      let keyDocId = normalizedKey;
      let keyData = null;

      const directSnap = await dbAdmin.collection("activation_keys").doc(normalizedKey).get();
      if (directSnap.exists) {
        keyDocId = directSnap.id;
        keyData = directSnap.data();
      } else {
        const qSnap = await dbAdmin
          .collection("activation_keys")
          .where("activationKey", "==", normalizedKey)
          .limit(1)
          .get();
        if (!qSnap.empty) {
          keyDocId = qSnap.docs[0].id;
          keyData = qSnap.docs[0].data();
        }
      }

      if (!keyData) {
        return res.status(404).json({
          error: "Invalid License Key. Please check the key issued by your Super Administrator.",
        });
      }

      if (flowMode === "activate" && keyData.status === "activated") {
        return res.status(409).json({
          error: 'This License Key has already been activated. Please use "Reactivate Existing License" or Sign In.',
        });
      }

      if (keyData.status === "revoked") {
        return res.status(403).json({
          error: "This License Key has been revoked. Contact your Super Administrator for a new key.",
        });
      }

      if ((keyData.email || "").toLowerCase().trim() !== cleanEmail) {
        return res.status(403).json({
          error: "This License Key is not assigned to this Email ID.",
        });
      }

      let registeredUid = typeof keyData.activatedUid === "string" ? keyData.activatedUid.trim() : "";

      if (flowMode === "activate" || !registeredUid) {
        try {
          const existingAuthUser = await authAdmin.getUserByEmail(cleanEmail);
          if (flowMode === "activate") {
            return res.status(409).json({
              error: "An account with this Email ID already exists. Sign in with your existing password or contact Super Admin.",
            });
          }
          registeredUid = existingAuthUser.uid;
        } catch (lookupErr) {
          if (lookupErr?.code !== "auth/user-not-found") {
            throw lookupErr;
          }
          if (flowMode === "reactivate") {
            return res.status(404).json({
              error: "No registered account was found for this email. Please use Activate New License instead.",
            });
          }
          const createdUser = await authAdmin.createUser({
            email: cleanEmail,
            password: cleanPassword,
            displayName: keyData.displayName || cleanEmail.split("@")[0],
            emailVerified: false,
          });
          registeredUid = createdUser.uid;
        }
      }

      const assignedRole = keyData.role === "admin" ? "admin" : "staff";
      const displayName =
        typeof keyData.displayName === "string" && keyData.displayName.trim()
          ? keyData.displayName.trim()
          : cleanEmail.split("@")[0];
      const nowIso = new Date().toISOString();

      const userDocRef = dbAdmin.collection("users").doc(registeredUid);
      const existingUserSnap = await userDocRef.get();
      if (flowMode === "reactivate" && existingUserSnap.exists) {
        const existingUserData = existingUserSnap.data() || {};
        if (existingUserData.suspended === true || existingUserData.accessRevoked === true) {
          return res.status(403).json({
            error: "Access Denied: Your account is suspended or revoked. Contact your Super Administrator.",
          });
        }
      }

      await userDocRef.set(
        {
          uid: registeredUid,
          email: cleanEmail,
          displayName,
          role: assignedRole,
          ...(flowMode === "activate" ? { suspended: false } : {}),
          activationKey: normalizedKey,
          activatedAt: nowIso,
          createdAt: existingUserSnap.exists && existingUserSnap.data()?.createdAt ? existingUserSnap.data().createdAt : nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await dbAdmin.collection("activation_keys").doc(keyDocId).update({
        status: "activated",
        activatedAt: nowIso,
        activatedUid: registeredUid,
        ...(isOfflineDesktop ? { lastOfflineActivationAt: nowIso } : {}),
      });

      const licensePayload = {
        uid: registeredUid,
        email: cleanEmail,
        displayName,
        role: assignedRole,
        activationKey: normalizedKey,
        issuedAt: nowIso,
        edition: "Smart Accounting (AI Edition)",
      };
      const signedOfflineToken = isOfflineDesktop ? signOfflineLicenseToken(licensePayload) : null;

      res.json({
        success: true,
        uid: registeredUid,
        email: cleanEmail,
        displayName,
        role: assignedRole,
        activationKey: normalizedKey,
        activatedAt: nowIso,
        signedOfflineToken,
        message: isOfflineDesktop
          ? "Offline desktop license verified and activated successfully."
          : "License activated and verified successfully.",
      });
    } catch (error) {
      console.error("Error in activate-key endpoint:", error);
      const code = String(error?.code || "");
      const msg = String(error?.message || "License verification failed.");
      if (code.includes("permission-denied") || /PERMISSION_DENIED|insufficient permission/i.test(msg)) {
        return res.status(503).json({
          error:
            "Server-side license activation needs Firestore and Firebase Auth Admin permissions configured on your project.",
        });
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/admin/generate-offline-key", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing or invalid authorization token." });
      }
      const idToken = authHeader.slice(7).trim();
      if (!idToken) {
        return res.status(401).json({ error: "Missing authorization token." });
      }

      const privPem = getOfflineSigningKeyPem();
      if (!privPem) {
        return res.status(503).json({
          error:
            "OFFLINE_LICENSE_PRIVATE_KEY is not configured on the server yet. Standard GS-XXXX keys still work via one-time online activation on the offline PC.",
        });
      }

      const { activationKey, expiresAt } = req.body || {};
      const normalizedKey = typeof activationKey === "string" ? activationKey.trim().toUpperCase() : "";
      if (!normalizedKey || !/^[A-Z0-9_-]+$/.test(normalizedKey)) {
        return res.status(400).json({ error: "Please provide a valid activation key." });
      }

      const { authAdmin, dbAdmin } = await getAdminServices();
      let decodedToken;
      try {
        decodedToken = await authAdmin.verifyIdToken(idToken, true);
      } catch {
        return res.status(401).json({ error: "Invalid or expired authentication token." });
      }

      const ROOT_SUPER_ADMIN_EMAIL = "patelmunaf90@gmail.com";
      const callerEmail = (decodedToken.email || "").toLowerCase();
      let isAuthorizedSuperAdmin =
        (decodedToken.email_verified === true && callerEmail === ROOT_SUPER_ADMIN_EMAIL) ||
        decodedToken.superAdmin === true ||
        decodedToken.role === "super_admin";

      if (!isAuthorizedSuperAdmin && decodedToken.uid) {
        const callerSnap = await dbAdmin.collection("users").doc(decodedToken.uid).get();
        const callerData = callerSnap.exists ? callerSnap.data() : null;
        if (
          callerData &&
          callerData.role === "super_admin" &&
          callerData.suspended !== true &&
          callerData.accessRevoked !== true
        ) {
          isAuthorizedSuperAdmin = true;
        }
      }

      if (!isAuthorizedSuperAdmin) {
        return res.status(403).json({ error: "Forbidden: Super Admin privileges required." });
      }

      const keySnap = await dbAdmin.collection("activation_keys").doc(normalizedKey).get();
      if (!keySnap.exists) {
        return res.status(404).json({ error: "Activation key record not found." });
      }
      const keyData = keySnap.data() || {};
      if (keyData.status === "revoked") {
        return res.status(403).json({ error: "Cannot export an offline license for a revoked key." });
      }

      const nowIso = new Date().toISOString();
      const payload = {
        uid: typeof keyData.activatedUid === "string" && keyData.activatedUid ? keyData.activatedUid : undefined,
        email: String(keyData.email || "").trim().toLowerCase(),
        displayName: String(keyData.displayName || "").trim() || String(keyData.email || "").split("@")[0],
        role: keyData.role === "admin" ? "admin" : "staff",
        activationKey: normalizedKey,
        issuedAt: nowIso,
        ...(expiresAt ? { expiresAt: String(expiresAt) } : {}),
        edition: "Smart Accounting (AI Edition)",
      };

      const signedToken = signOfflineLicenseToken(payload);
      if (!signedToken) {
        return res.status(500).json({ error: "Failed to sign offline license file." });
      }

      await dbAdmin.collection("activation_keys").doc(normalizedKey).set(
        { offlineLicenseExportedAt: nowIso },
        { merge: true }
      );

      res.json({
        success: true,
        filename: `SmartAccounting_${normalizedKey}.lic`,
        signedToken,
        payload,
      });
    } catch (error) {
      console.error("Error in generate-offline-key:", error);
      res.status(500).json({ error: error?.message || "Failed to generate offline license file." });
    }
  });

  app.post("/api/admin/delete-user", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing or invalid authorization token." });
      }
      const idToken = authHeader.slice(7).trim();
      if (!idToken) {
        return res.status(401).json({ error: "Missing authorization token." });
      }

      const { uid, email } = req.body || {};
      const cleanUid = typeof uid === "string" ? uid.trim() : "";
      const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
      if (!cleanUid && !cleanEmail) {
        return res.status(400).json({ error: "Missing user UID or email" });
      }

      const { authAdmin, dbAdmin } = await getAdminServices();
      let decodedToken;
      try {
        decodedToken = await authAdmin.verifyIdToken(idToken, true);
      } catch (verifyErr) {
        console.warn("Rejected invalid/expired token on /api/admin/delete-user:", verifyErr?.message || verifyErr);
        return res.status(401).json({ error: "Invalid or expired authentication token." });
      }

      const ROOT_SUPER_ADMIN_EMAIL = "patelmunaf90@gmail.com";
      const callerEmail = (decodedToken.email || "").toLowerCase();
      let isAuthorizedSuperAdmin =
        (decodedToken.email_verified === true && callerEmail === ROOT_SUPER_ADMIN_EMAIL) ||
        decodedToken.superAdmin === true ||
        decodedToken.role === "super_admin";

      if (!isAuthorizedSuperAdmin && decodedToken.uid) {
        try {
          const callerSnap = await dbAdmin.collection("users").doc(decodedToken.uid).get();
          const callerData = callerSnap.exists ? callerSnap.data() : null;
          if (
            callerData &&
            callerData.role === "super_admin" &&
            callerData.suspended !== true &&
            callerData.accessRevoked !== true
          ) {
            isAuthorizedSuperAdmin = true;
          }
        } catch (dbCheckErr) {
          console.warn("Could not verify super_admin role from Firestore:", dbCheckErr?.message || dbCheckErr);
        }
      }

      if (!isAuthorizedSuperAdmin) {
        return res.status(403).json({ error: "Forbidden: Super Admin access required." });
      }

      if (cleanEmail === ROOT_SUPER_ADMIN_EMAIL) {
        return res.status(403).json({ error: "Cannot delete the root Super Admin account." });
      }

      if (cleanUid && cleanUid === decodedToken.uid) {
        return res.status(403).json({ error: "Cannot delete your own active Super Admin account." });
      }

      if (cleanUid) {
        try {
          const targetRecord = await authAdmin.getUser(cleanUid);
          if ((targetRecord.email || "").toLowerCase() === ROOT_SUPER_ADMIN_EMAIL) {
            return res.status(403).json({ error: "Cannot delete the root Super Admin account." });
          }
          await authAdmin.deleteUser(cleanUid);
          console.log(`Successfully deleted user UID: ${cleanUid} from Auth`);
        } catch (authError) {
          if (authError?.code === "auth/user-not-found" && cleanEmail) {
            const userRecord = await authAdmin.getUserByEmail(cleanEmail);
            if ((userRecord.email || "").toLowerCase() === ROOT_SUPER_ADMIN_EMAIL || userRecord.uid === decodedToken.uid) {
              return res.status(403).json({ error: "Cannot delete the root Super Admin account." });
            }
            await authAdmin.deleteUser(userRecord.uid);
            console.log(`Successfully deleted user with email: ${cleanEmail} from Auth`);
          } else {
            throw authError;
          }
        }
      } else if (cleanEmail) {
        const userRecord = await authAdmin.getUserByEmail(cleanEmail);
        if (userRecord.uid === decodedToken.uid) {
          return res.status(403).json({ error: "Cannot delete your own active Super Admin account." });
        }
        await authAdmin.deleteUser(userRecord.uid);
        console.log(`Successfully deleted user with email: ${cleanEmail} after looking up UID: ${userRecord.uid}`);
      }

      res.json({ success: true, message: "User deleted from Firebase Auth successfully." });
    } catch (error) {
      console.error("Error in delete-user endpoint:", error);
      res.status(500).json({ error: error?.message || "Failed to delete user from Auth" });
    }
  });
}

export function mountApiErrorHandler(app) {
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found.", code: "API_NOT_FOUND" });
  });

  app.use((err, req, res, next) => {
    if (!req.path.startsWith("/api")) {
      return next(err);
    }
    if (err?.type === "entity.too.large" || err?.status === 413) {
      return res.status(413).json({
        error: "Uploaded file is too large for the server. Please upload a smaller PDF or compressed photo (under 3 MB).",
        code: "PAYLOAD_TOO_LARGE",
      });
    }
    if (err instanceof SyntaxError && "body" in err) {
      return res.status(400).json({ error: "Invalid JSON request body.", code: "INVALID_JSON" });
    }
    console.error("Unhandled API error:", err);
    res.status(err?.status || 500).json({ error: err?.message || "Internal AI server error" });
  });
}

const vercelApp = express();
vercelApp.use(express.json({ limit: "25mb" }));
vercelApp.use(express.urlencoded({ limit: "25mb", extended: true }));
mountApiRoutes(vercelApp);
mountApiErrorHandler(vercelApp);

export default vercelApp;
