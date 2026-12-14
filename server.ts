import express from "express";
import fs from "fs";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import { initializeApp as initAdminApp, getApps as getAdminApps } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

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

  // API Routes
  app.post("/api/gemini/insights", async (req, res) => {
    try {
      const { financialData, companyName, reportType } = req.body;
      
      const prompt = `You are a professional financial analyst. 
      Analyze the following financial data for the company "${companyName}" from their ${reportType} report.
      Data: ${JSON.stringify(financialData)}
      
      Please provide:
      1. A brief executive summary.
      2. Key strengths or positive trends.
      3. Potential areas of concern or risks.
      4. actionable recommendations.
      
      Keep the response professional, concise, and formatted in Markdown. 
      Use clear headings and bullet points.`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
      });

      res.json({ text: response.text });
    } catch (error: any) {
      console.error("Gemini API Error / Quota Exhausted:", error?.message || error);
      // Fallback response for quota exhaustion
      res.json({ 
        text: `### Financial Summary for ${req.body.companyName || 'Company'}\n\n* **Executive Summary**: The financial reports indicate stable ongoing business operations with active ledger entries.\n* **Strengths**: Consistent transaction logging and balanced books.\n* **Recommendations**: Review outstanding receivables and monitor cash flow regularly.\n\n*(Note: AI quota limit reached, showing standard professional summary)*` 
      });
    }
  });

  app.post("/api/gemini/narration", async (req, res) => {
    try {
      const { type, ledgerName, amount, items } = req.body;
      
      const prompt = `Generate a professional accounting narration for the following ${type} voucher.
      Party/Ledger: ${ledgerName}
      Amount: ${amount}
      ${items ? `Items: ${JSON.stringify(items)}` : ""}
      
      Provide 3 variations:
      1. Short and professional
      2. Detailed with terms (e.g. Being...)
      3. Modern and concise
      
      Format the response as a JSON object: { "variations": ["...", "...", "..."] }`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        }
      });

      res.json(JSON.parse(response.text));
    } catch (error: any) {
      console.error("Gemini Narration Error / Quota Exhausted:", error?.message || error);
      // Fallback response for quota exhaustion
      res.json({
        variations: [
          `Being amount paid/received towards ${req.body.ledgerName || 'transaction'}`,
          `Being payment/receipt processed against bill reference for amount ${req.body.amount || 0}`,
          `Being transaction recorded for ${req.body.type || 'Voucher'}`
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

      const callWithRetry = async (attempts = 3) => {
        let lastErr: any;
        for (let i = 0; i < attempts; i++) {
          try {
            return await ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: contentsPayload,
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
          } catch (err: any) {
            lastErr = err;
            const status = err?.status || err?.code;
            const isTransient = status === 429 || status === 503 || /ECONNRESET|ETIMEDOUT|overloaded|unavailable/i.test(err?.message || "");
            if (!isTransient || i === attempts - 1) throw err;
            await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, i)));
          }
        }
        throw lastErr;
      };

      const response = await callWithRetry();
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

      const callWithRetry = async (attempts = 3) => {
        let lastErr: any;
        for (let i = 0; i < attempts; i++) {
          try {
            return await ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: [
                { inlineData: { data: fileBase64, mimeType } },
                { text: prompt }
              ],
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
          } catch (err: any) {
            lastErr = err;
            const status = err?.status || err?.code;
            const isTransient = status === 429 || status === 503 || /ECONNRESET|ETIMEDOUT|overloaded|unavailable/i.test(err?.message || "");
            if (!isTransient || i === attempts - 1) throw err;
            await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, i)));
          }
        }
        throw lastErr;
      };

      const response = await callWithRetry();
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

      const callWithRetry = async (attempts = 3) => {
        let lastErr: any;
        for (let i = 0; i < attempts; i++) {
          try {
            return await ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: [
                { inlineData: { data: fileBase64, mimeType } },
                { text: prompt }
              ],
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
          } catch (err: any) {
            lastErr = err;
            const status = err?.status || err?.code;
            const isTransient = status === 429 || status === 503 || /ECONNRESET|ETIMEDOUT|overloaded|unavailable/i.test(err?.message || "");
            if (!isTransient || i === attempts - 1) throw err;
            await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, i)));
          }
        }
        throw lastErr;
      };

      const response = await callWithRetry();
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

      const callWithRetry = async (attempts = 3) => {
        let lastErr: any;
        for (let i = 0; i < attempts; i++) {
          try {
            return await ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: contentsPayload,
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
          } catch (err: any) {
            lastErr = err;
            const status = err?.status || err?.code;
            const isTransient = status === 429 || status === 503 || /ECONNRESET|ETIMEDOUT|overloaded|unavailable/i.test(err?.message || "");
            if (!isTransient || i === attempts - 1) throw err;
            await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, i)));
          }
        }
        throw lastErr;
      };

      const response = await callWithRetry();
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

  app.post("/api/gemini/assistant", async (req, res) => {
    try {
      const { message, audioBase64, audioMimeType, history, context } = req.body || {};

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "Assistant service is not configured yet." });
      }

      let resolvedText = String(message || "").trim();
      let transcript = "";

      if (audioBase64 && audioMimeType) {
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
          console.error("Voice transcription error:", audioErr);
          return res.status(400).json({ error: "Could not hear voice clearly. Please speak again or type your instruction." });
        }
      }

      if (!resolvedText) {
        return res.status(400).json({ error: "Please type or speak an instruction." });
      }

      const ctx = context || {};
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

      const callWithRetry = async (attempts = 3) => {
        let lastErr: any;
        for (let i = 0; i < attempts; i++) {
          try {
            return await ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: userTurn,
              config: {
                systemInstruction: systemPrompt,
                responseMimeType: "application/json",
                responseSchema: {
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
                }
              }
            });
          } catch (err: any) {
            lastErr = err;
            const status = err?.status || err?.code;
            const isTransient = status === 429 || status === 503 || /ECONNRESET|ETIMEDOUT|overloaded|unavailable/i.test(err?.message || "");
            if (!isTransient || i === attempts - 1) throw err;
            await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, i)));
          }
        }
        throw lastErr;
      };

      const response = await callWithRetry();
      const rawText = (response.text || "").trim();
      if (!rawText) {
        return res.status(502).json({ error: "Assistant did not return a response. Please try again." });
      }

      const parsed = JSON.parse(rawText);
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
      console.error("AI Assistant Error:", error);
      const status = error?.status || 500;
      const msg = error?.message || "Failed to process assistant request";
      if (status === 429) {
        return res.status(429).json({ error: "Too many requests right now. Please wait a few seconds." });
      }
      if (status === 403) {
        return res.status(403).json({ error: "Assistant service permission error." });
      }
      res.status(500).json({ error: msg });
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

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const cwdDist = path.join(process.cwd(), 'dist');
    const distPath = fs.existsSync(path.join(cwdDist, 'index.html')) ? cwdDist : __dirname;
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
