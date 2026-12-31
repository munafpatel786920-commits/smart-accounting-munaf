import * as XLSX from 'xlsx';
import { Company, Ledger, Product, Voucher } from '../types';

/** Format YYYY-MM-DD as DD-MM-YYYY for GST portal JSON */
const toPortalDate = (isoDate?: string): string => {
  if (!isoDate) return '';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
};

/** Derive MMYYYY filing period from YYYY-MM-DD */
export const getFilingPeriod = (isoDate?: string): string => {
  if (!isoDate) return '042026';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length < 2) return '042026';
  return `${parts[1]}${parts[0]}`;
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Normalize invoice number for fuzzy matching across Books vs GSTR-2B */
export const normalizeInvNo = (raw?: string): string => {
  if (!raw) return '';
  return String(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^0+/, '');
};

/** Normalize date to YYYY-MM-DD from DD-MM-YYYY, DD/MM/YYYY, or YYYY-MM-DD */
const normalizeDate = (raw?: unknown): string => {
  if (!raw) return '';
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const dmy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return str;
};

/** Build official GST Portal GSTR-1 Offline JSON */
export const buildGstr1Json = (params: {
  company?: Company;
  vouchers: Voucher[];
  ledgers: Ledger[];
  products: Product[];
  dateRange: { from: string; to: string };
}) => {
  const { company, vouchers, ledgers, products, dateRange } = params;
  const companyGstin = (company?.gstNumber || '').toUpperCase().trim();
  const sellerStateCode = companyGstin.slice(0, 2) || '24';

  const outward = vouchers.filter(
    (v) =>
      v.date >= dateRange.from &&
      v.date <= dateRange.to &&
      v.status !== 'Cancelled' &&
      (!v.taxType || v.taxType === 'GST') &&
      ['Sales', 'Debit Note', 'Credit Note', 'Sales Return', 'Purchase Return'].includes(v.type)
  );

  // Group B2B sales by buyer GSTIN
  const b2bMap = new Map<string, any[]>();
  // Group B2CS by POS + Rate
  const b2csMap = new Map<string, { sply_ty: string; pos: string; rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }>();
  // Group CDNR by buyer GSTIN
  const cdnrMap = new Map<string, any[]>();
  // Group HSN summary
  const hsnMap = new Map<string, { num: number; hsn_sc: string; desc: string; uqc: string; qty: number; val: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }>();

  for (const v of outward) {
    const party = ledgers.find((l) => l.id === v.ledgerId);
    const buyerGstin = (party?.gstNumber || '').toUpperCase().trim();
    const pos = buyerGstin.slice(0, 2) || sellerStateCode;
    const isInter = Boolean(v.isInterState || (buyerGstin && pos !== sellerStateCode));
    const txval = round2(v.amount || 0);
    const cgst = round2(v.cgst || 0);
    const sgst = round2((v.sgst || 0) + (v.utgst || 0));
    const igst = round2(v.igst || 0);
    const total = round2(v.totalAmount || txval + cgst + sgst + igst);
    const rate = round2(v.gstRate || 0);

    // HSN aggregation from voucher items
    (v.items || []).forEach((it) => {
      const prod = products.find((p) => p.id === it.productId);
      const hsn = (prod?.hsnCode || '9999').trim();
      const uqc = (prod?.unit || 'NOS').toUpperCase().slice(0, 8);
      const key = `${hsn}__${uqc}`;
      const rawAmt = Number(it.amount || 0);
      const itRt = Number(it.gstRate ?? prod?.gstRate ?? v.gstRate ?? 0);
      const itTx = round2(v.taxInclusive && itRt > 0 ? rawAmt / (1 + itRt / 100) : rawAmt);
      const itCgst = round2(it.cgst ?? (!isInter ? (itTx * itRt) / 200 : 0));
      const itSgst = round2((it.sgst ?? 0) + (it.utgst ?? 0) || (!isInter ? (itTx * itRt) / 200 : 0));
      const itIgst = round2(it.igst ?? (isInter ? (itTx * itRt) / 100 : 0));
      const cur = hsnMap.get(key) || {
        num: hsnMap.size + 1,
        hsn_sc: hsn,
        desc: prod?.name || it.productName || 'Goods',
        uqc,
        qty: 0,
        val: 0,
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0
      };
      cur.qty = round2(cur.qty + (it.quantity || 0));
      cur.txval = round2(cur.txval + itTx);
      cur.iamt = round2(cur.iamt + itIgst);
      cur.camt = round2(cur.camt + itCgst);
      cur.samt = round2(cur.samt + itSgst);
      cur.val = round2(cur.val + itTx + itIgst + itCgst + itSgst);
      hsnMap.set(key, cur);
    });

    if (v.type === 'Credit Note' || v.type === 'Debit Note' || v.type === 'Sales Return' || v.type === 'Purchase Return') {
      if (!buyerGstin) continue;
      const list = cdnrMap.get(buyerGstin) || [];
      list.push({
        nt_num: v.voucherNumber,
        nt_dt: toPortalDate(v.date),
        ntty: (v.type === 'Credit Note' || v.type === 'Sales Return') ? 'C' : 'D',
        val: total,
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms: [
          {
            num: 1,
            itm_det: { txval, rt: rate, iamt: igst, camt: cgst, samt: sgst, csamt: 0 }
          }
        ]
      });
      cdnrMap.set(buyerGstin, list);
      continue;
    }

    if (buyerGstin) {
      const list = b2bMap.get(buyerGstin) || [];
      list.push({
        inum: v.voucherNumber,
        idt: toPortalDate(v.date),
        val: total,
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms: [
          {
            num: 1,
            itm_det: { txval, rt: rate, iamt: igst, camt: cgst, samt: sgst, csamt: 0 }
          }
        ]
      });
      b2bMap.set(buyerGstin, list);
    } else {
      const key = `${pos}__${rate}__${isInter ? 'INTER' : 'INTRA'}`;
      const cur = b2csMap.get(key) || {
        sply_ty: isInter ? 'INTER' : 'INTRA',
        pos,
        rt: rate,
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0
      };
      cur.txval = round2(cur.txval + txval);
      cur.iamt = round2(cur.iamt + igst);
      cur.camt = round2(cur.camt + cgst);
      cur.samt = round2(cur.samt + sgst);
      b2csMap.set(key, cur);
    }
  }

  return {
    gstin: companyGstin || 'URP',
    fp: getFilingPeriod(dateRange.from),
    gt: 0,
    cur_gt: 0,
    version: 'GST3.1.2',
    hash: 'hash',
    b2b: Array.from(b2bMap.entries()).map(([ctin, inv]) => ({ ctin, inv })),
    b2cs: Array.from(b2csMap.values()),
    cdnr: Array.from(cdnrMap.entries()).map(([ctin, nt]) => ({ ctin, nt })),
    hsn: { data: Array.from(hsnMap.values()) }
  };
};

/** Build official GST Portal GSTR-3B JSON */
export const buildGstr3bJson = (params: {
  company?: Company;
  vouchers: Voucher[];
  dateRange: { from: string; to: string };
}) => {
  const { company, vouchers, dateRange } = params;
  const companyGstin = (company?.gstNumber || '').toUpperCase().trim();
  const periodVouchers = vouchers.filter(
    (v) =>
      v.date >= dateRange.from &&
      v.date <= dateRange.to &&
      v.status !== 'Cancelled' &&
      (!v.taxType || v.taxType === 'GST')
  );

  const sales = periodVouchers.filter((v) => ['Sales', 'Debit Note', 'Purchase Return'].includes(v.type));
  const purchases = periodVouchers.filter((v) => ['Purchase', 'Credit Note', 'Sales Return'].includes(v.type));

  const outTx = round2(sales.reduce((s, v) => s + (v.amount || 0), 0));
  const outIgst = round2(sales.reduce((s, v) => s + (v.igst || 0), 0));
  const outCgst = round2(sales.reduce((s, v) => s + (v.cgst || 0), 0));
  const outSgst = round2(sales.reduce((s, v) => s + (v.sgst || 0) + (v.utgst || 0), 0));

  const inIgst = round2(purchases.reduce((s, v) => s + (v.igst || 0), 0));
  const inCgst = round2(purchases.reduce((s, v) => s + (v.cgst || 0), 0));
  const inSgst = round2(purchases.reduce((s, v) => s + (v.sgst || 0) + (v.utgst || 0), 0));

  return {
    gstin: companyGstin || 'URP',
    ret_period: getFilingPeriod(dateRange.from),
    sup_details: {
      osup_det: {
        txval: outTx,
        iamt: outIgst,
        camt: outCgst,
        samt: outSgst,
        csamt: 0
      },
      osup_zero: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 },
      osup_nil_exmp: { txval: 0 },
      isup_rev: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 },
      osup_nongst: { txval: 0 }
    },
    itc_elg: {
      itc_avl: [
        { ty: 'IMPG', iamt: 0, camt: 0, samt: 0, csamt: 0 },
        { ty: 'IMPS', iamt: 0, camt: 0, samt: 0, csamt: 0 },
        { ty: 'ISRC', iamt: 0, camt: 0, samt: 0, csamt: 0 },
        { ty: 'ISD', iamt: 0, camt: 0, samt: 0, csamt: 0 },
        { ty: 'OTH', iamt: inIgst, camt: inCgst, samt: inSgst, csamt: 0 }
      ],
      itc_rev: [
        { ty: 'RUL', iamt: 0, camt: 0, samt: 0, csamt: 0 },
        { ty: 'OTH', iamt: 0, camt: 0, samt: 0, csamt: 0 }
      ],
      itc_net: {
        iamt: inIgst,
        camt: inCgst,
        samt: inSgst,
        csamt: 0
      }
    },
    net_tax_payable: {
      iamt: round2(Math.max(0, outIgst - inIgst)),
      camt: round2(Math.max(0, outCgst - inCgst)),
      samt: round2(Math.max(0, outSgst - inSgst)),
      csamt: 0
    }
  };
};

/** Download helper */
export const downloadGstrJson = (filename: string, payload: unknown) => {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

/* =========================== GSTR-2B RECONCILIATION =========================== */

export interface Gstr2bInvoice {
  supplierGstin: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  totalTax: number;
  totalValue: number;
}

export type ReconStatus = 'MATCHED' | 'MISMATCH' | 'MISSING_IN_BOOKS' | 'MISSING_IN_2B';

export interface Gstr2bReconRow {
  id: string;
  status: ReconStatus;
  supplierName: string;
  supplierGstin: string;
  invoiceNo: string;
  invoiceDate: string;
  bookVoucherId?: string;
  bookTaxable: number;
  bookTax: number;
  portalTaxable: number;
  portalTax: number;
  taxDiff: number; // portalTax - bookTax
  note: string;
}

/** Parse official GST Portal GSTR-2B JSON OR Excel/CSV file into normalized rows */
export const parseGstr2bFile = async (file: File): Promise<Gstr2bInvoice[]> => {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    const text = await file.text();
    const json = JSON.parse(text);
    const b2bList = json?.data?.docdata?.b2b || json?.docdata?.b2b || json?.b2b || [];
    const out: Gstr2bInvoice[] = [];
    if (Array.isArray(b2bList) && b2bList.length > 0) {
      for (const supp of b2bList) {
        const ctin = String(supp?.ctin || supp?.gstin || '').toUpperCase().trim();
        const trdnm = String(supp?.trdnm || supp?.supplierName || ctin || 'Supplier');
        const invs = supp?.inv || supp?.invoices || [];
        for (const inv of invs) {
          const itms = inv?.items || inv?.itms || [];
          let tx = 0;
          let igst = 0;
          let cgst = 0;
          let sgst = 0;
          if (Array.isArray(itms) && itms.length > 0) {
            for (const it of itms) {
              const det = it?.itm_det || it;
              tx += Number(det?.txval || 0);
              igst += Number(det?.igst || det?.iamt || 0);
              cgst += Number(det?.cgst || det?.camt || 0);
              sgst += Number(det?.sgst || det?.samt || 0);
            }
          } else {
            tx = Number(inv?.txval || inv?.taxableValue || 0);
            igst = Number(inv?.igst || inv?.iamt || 0);
            cgst = Number(inv?.cgst || inv?.camt || 0);
            sgst = Number(inv?.sgst || inv?.samt || 0);
          }
          const totalTax = round2(igst + cgst + sgst);
          const totalValue = round2(Number(inv?.val || tx + totalTax));
          out.push({
            supplierGstin: ctin,
            supplierName: trdnm,
            invoiceNo: String(inv?.inum || inv?.invoiceNo || ''),
            invoiceDate: normalizeDate(inv?.dt || inv?.idt || inv?.invoiceDate),
            taxableValue: round2(tx),
            igst: round2(igst),
            cgst: round2(cgst),
            sgst: round2(sgst),
            totalTax,
            totalValue
          });
        }
      }
      return out;
    }

    // Flat array JSON fallback
    if (Array.isArray(json)) {
      return json.map((r: any) => {
        const igst = round2(Number(r.igst || r.IGST || 0));
        const cgst = round2(Number(r.cgst || r.CGST || 0));
        const sgst = round2(Number(r.sgst || r.SGST || 0));
        const tx = round2(Number(r.taxableValue || r.taxable || r.txval || 0));
        const totalTax = round2(Number(r.totalTax ?? igst + cgst + sgst));
        return {
          supplierGstin: String(r.supplierGstin || r.gstin || r.ctin || '').toUpperCase().trim(),
          supplierName: String(r.supplierName || r.party || r.name || 'Supplier'),
          invoiceNo: String(r.invoiceNo || r.inum || r.invNo || ''),
          invoiceDate: normalizeDate(r.invoiceDate || r.date || r.dt),
          taxableValue: tx,
          igst,
          cgst,
          sgst,
          totalTax,
          totalValue: round2(Number(r.totalValue ?? tx + totalTax))
        };
      });
    }
    return [];
  }

  // Excel / CSV parsing via xlsx
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
  return rows
    .map((r) => {
      const pick = (keys: string[]) => {
        for (const k of keys) {
          const found = Object.keys(r).find((rk) => rk.toLowerCase().replace(/[^a-z0-9]/g, '') === k);
          if (found && r[found] !== '') return r[found];
        }
        return '';
      };
      const igst = round2(Number(pick(['igst', 'integratedtax']) || 0));
      const cgst = round2(Number(pick(['cgst', 'centraltax']) || 0));
      const sgst = round2(Number(pick(['sgst', 'statetax']) || 0));
      const tx = round2(Number(pick(['taxablevalue', 'taxable', 'txval', 'amount']) || 0));
      const totalTax = round2(Number(pick(['totaltax', 'gst', 'tax']) || igst + cgst + sgst));
      const invNo = String(pick(['invoiceno', 'invoicenumber', 'invno', 'inum', 'billno']) || '').trim();
      if (!invNo && !tx) return null;
      return {
        supplierGstin: String(pick(['gstin', 'suppliergstin', 'ctin']) || '').toUpperCase().trim(),
        supplierName: String(pick(['suppliername', 'party', 'partyname', 'tradename', 'name']) || 'Supplier'),
        invoiceNo: invNo,
        invoiceDate: normalizeDate(pick(['invoicedate', 'date', 'invdate', 'billdate'])),
        taxableValue: tx,
        igst,
        cgst,
        sgst,
        totalTax,
        totalValue: round2(Number(pick(['invoicevalue', 'totalvalue', 'total']) || tx + totalTax))
      };
    })
    .filter((x): x is Gstr2bInvoice => x !== null);
};

/** Auto-reconcile Books Purchase register vs Supplier GSTR-2B invoices */
export const reconcileGstr2b = (params: {
  vouchers: Voucher[];
  ledgers: Ledger[];
  dateRange: { from: string; to: string };
  portalInvoices: Gstr2bInvoice[];
  tolerance?: number;
}) => {
  const { vouchers, ledgers, dateRange, portalInvoices, tolerance = 2 } = params;

  const bookPurchases = vouchers
    .filter(
      (v) =>
        v.date >= dateRange.from &&
        v.date <= dateRange.to &&
        v.status !== 'Cancelled' &&
        (!v.taxType || v.taxType === 'GST') &&
        ['Purchase'].includes(v.type)
    )
    .map((v) => {
      const party = ledgers.find((l) => l.id === v.ledgerId);
      const gstin = (party?.gstNumber || '').toUpperCase().trim();
      const tax = round2((v.cgst || 0) + (v.sgst || 0) + (v.igst || 0));
      return {
        voucher: v,
        partyName: party?.name || v.ledgerName || 'Supplier',
        gstin,
        normInv: normalizeInvNo(v.voucherNumber),
        taxable: round2(v.amount || 0),
        tax
      };
    });

  const matchedBookIds = new Set<string>();
  const rows: Gstr2bReconRow[] = [];

  portalInvoices.forEach((pInv, idx) => {
    const pNormInv = normalizeInvNo(pInv.invoiceNo);
    const pGstin = (pInv.supplierGstin || '').toUpperCase().trim();

    // Match 1: Exact GSTIN + Normalized Invoice No
    let hit = bookPurchases.find(
      (b) => !matchedBookIds.has(b.voucher.id || `${b.normInv}`) && pGstin && b.gstin === pGstin && b.normInv === pNormInv
    );
    // Match 2: Normalized Invoice No (if GSTIN blank on either side)
    if (!hit && pNormInv) {
      hit = bookPurchases.find(
        (b) =>
          !matchedBookIds.has(b.voucher.id || `${b.normInv}`) &&
          b.normInv === pNormInv &&
          (!pGstin || !b.gstin)
      );
    }

    if (hit) {
      const key = hit.voucher.id || `${hit.normInv}`;
      matchedBookIds.add(key);
      const taxDiff = round2(pInv.totalTax - hit.tax);
      const txDiff = round2(pInv.taxableValue - hit.taxable);
      const isMatch = Math.abs(taxDiff) <= tolerance && Math.abs(txDiff) <= tolerance;
      rows.push({
        id: `p_${idx}_${pNormInv}`,
        status: isMatch ? 'MATCHED' : 'MISMATCH',
        supplierName: pInv.supplierName || hit.partyName,
        supplierGstin: pGstin || hit.gstin,
        invoiceNo: pInv.invoiceNo || hit.voucher.voucherNumber,
        invoiceDate: pInv.invoiceDate || hit.voucher.date,
        bookVoucherId: hit.voucher.id,
        bookTaxable: hit.taxable,
        bookTax: hit.tax,
        portalTaxable: pInv.taxableValue,
        portalTax: pInv.totalTax,
        taxDiff,
        note: isMatch
          ? 'Exact Match (Eligible ITC)'
          : `Tax diff ₹${taxDiff.toFixed(2)} · Taxable diff ₹${txDiff.toFixed(2)}`
      });
    } else {
      rows.push({
        id: `p_miss_${idx}_${pNormInv}`,
        status: 'MISSING_IN_BOOKS',
        supplierName: pInv.supplierName,
        supplierGstin: pGstin,
        invoiceNo: pInv.invoiceNo,
        invoiceDate: pInv.invoiceDate,
        bookTaxable: 0,
        bookTax: 0,
        portalTaxable: pInv.taxableValue,
        portalTax: pInv.totalTax,
        taxDiff: pInv.totalTax,
        note: 'Filed by supplier in 2B — not entered in Purchase Register'
      });
    }
  });

  // Remaining book purchases missing in GSTR-2B
  bookPurchases.forEach((b, idx) => {
    const key = b.voucher.id || `${b.normInv}`;
    if (matchedBookIds.has(key)) return;
    rows.push({
      id: `b_miss_${idx}_${b.normInv}`,
      status: 'MISSING_IN_2B',
      supplierName: b.partyName,
      supplierGstin: b.gstin || '-',
      invoiceNo: b.voucher.voucherNumber,
      invoiceDate: b.voucher.date,
      bookVoucherId: b.voucher.id,
      bookTaxable: b.taxable,
      bookTax: b.tax,
      portalTaxable: 0,
      portalTax: 0,
      taxDiff: round2(-b.tax),
      note: 'In Books — supplier has not uploaded in GSTR-2B yet'
    });
  });

  const summary = {
    total: rows.length,
    matched: rows.filter((r) => r.status === 'MATCHED').length,
    mismatch: rows.filter((r) => r.status === 'MISMATCH').length,
    missingInBooks: rows.filter((r) => r.status === 'MISSING_IN_BOOKS').length,
    missingIn2b: rows.filter((r) => r.status === 'MISSING_IN_2B').length,
    eligibleItc: round2(rows.filter((r) => r.status === 'MATCHED').reduce((s, r) => s + r.portalTax, 0)),
    atRiskItc: round2(rows.filter((r) => r.status === 'MISSING_IN_2B').reduce((s, r) => s + r.bookTax, 0)),
    unclaimedItc: round2(rows.filter((r) => r.status === 'MISSING_IN_BOOKS').reduce((s, r) => s + r.portalTax, 0))
  };

  return { rows, summary };
};

/** Build a sample GSTR-2B dataset from current period's purchase vouchers so users can test matching in 1 click */
export const buildSampleGstr2bFromBooks = (
  vouchers: Voucher[],
  ledgers: Ledger[],
  dateRange: { from: string; to: string }
): Gstr2bInvoice[] => {
  const purchases = vouchers.filter(
    (v) =>
      v.date >= dateRange.from &&
      v.date <= dateRange.to &&
      v.status !== 'Cancelled' &&
      v.type === 'Purchase'
  );
  const sample: Gstr2bInvoice[] = purchases.map((v, i) => {
    const party = ledgers.find((l) => l.id === v.ledgerId);
    const bump = i === 1 ? 150 : 0; // introduce one intentional mismatch if ≥2 purchases
    const tx = round2((v.amount || 0) + bump);
    const igst = round2(v.igst || 0);
    const cgst = round2((v.cgst || 0) + (bump ? 13.5 : 0));
    const sgst = round2((v.sgst || 0) + (bump ? 13.5 : 0));
    return {
      supplierGstin: (party?.gstNumber || '24AABCS1429B1Z5').toUpperCase(),
      supplierName: party?.name || v.ledgerName || 'Supplier',
      invoiceNo: v.voucherNumber,
      invoiceDate: v.date,
      taxableValue: tx,
      igst,
      cgst,
      sgst,
      totalTax: round2(igst + cgst + sgst),
      totalValue: round2(tx + igst + cgst + sgst)
    };
  });
  // Add one invoice present in 2B but missing in Books
  sample.push({
    supplierGstin: '24AADCM4321K1Z8',
    supplierName: 'Mehta Wholesale (Sample 2B)',
    invoiceNo: 'MW-2B-901',
    invoiceDate: dateRange.to || new Date().toISOString().split('T')[0],
    taxableValue: 10000,
    igst: 0,
    cgst: 900,
    sgst: 900,
    totalTax: 1800,
    totalValue: 11800
  });
  return sample;
};
