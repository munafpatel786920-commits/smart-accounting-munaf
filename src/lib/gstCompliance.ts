import QRCode from 'qrcode';
import { Company, Ledger, Product, Voucher, EWayBillDetails } from '../types';

/** Map app voucher types to NIC GST e-Invoice DocTyp codes */
export const getNicDocType = (type: Voucher['type']): 'INV' | 'CRN' | 'DBN' => {
  if (type === 'Credit Note' || type === 'Sales Return') return 'CRN';
  if (type === 'Debit Note' || type === 'Purchase Return') return 'DBN';
  return 'INV';
};

/** Format YYYY-MM-DD as DD/MM/YYYY for official NIC GST JSON payloads */
export const toNicDate = (isoDate?: string): string => {
  if (!isoDate) return '';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

/** Derive FY string like "2026-27" from date */
export const deriveFyFromDate = (isoDate?: string): string => {
  const d = isoDate ? new Date(`${isoDate.slice(0, 10)}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return '2026-27';
  const y = d.getFullYear();
  const startYear = d.getMonth() >= 3 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
};

/** Generate SHA-256 64-char hex IRN using official NIC seed: SellerGSTIN|FY|DocType|DocNo */
export const generateIrnHash = async (
  supplierGstin: string,
  fy: string,
  docType: string,
  docNo: string
): Promise<string> => {
  const seed = `${(supplierGstin || 'URP').toUpperCase()}|${fy}|${docType}|${docNo}`;
  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(seed);
      const buf = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below if SubtleCrypto is unavailable
  }
  // Deterministic 64-char hex fallback
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const chunk =
    Math.abs(h1).toString(16).padStart(8, '0') +
    Math.abs(h2).toString(16).padStart(8, '0');
  return (chunk + chunk + chunk + chunk).slice(0, 64);
};

/** Generate 15-digit Ack No. */
export const generateAckNo = (): string => {
  const ts = String(Date.now()).slice(-10);
  const rand = String(Math.floor(10000 + Math.random() * 89999));
  return `1${ts}${rand}`.slice(0, 15);
};

/** Generate 12-digit e-Way Bill No. */
export const generateEwbNo = (): string => {
  const rand = String(Math.floor(100000 + Math.random() * 899999));
  const tail = String(Date.now()).slice(-6);
  return `${rand}${tail}`.slice(0, 12);
};

/** Compute e-Way Bill validity date using Indian GST distance rules:
 *  Regular vehicle: 1 day per 200 km (rounded up, min 1 day)
 *  ODC vehicle: 1 day per 20 km (rounded up, min 1 day)
 */
export const computeEwbValidUntil = (
  startDateIso: string,
  distanceKm: number,
  vehicleType: 'Regular' | 'ODC' = 'Regular'
): string => {
  const base = startDateIso ? new Date(`${startDateIso.slice(0, 10)}T00:00:00`) : new Date();
  const safeBase = Number.isNaN(base.getTime()) ? new Date() : base;
  const dist = Math.max(1, Number(distanceKm) || 1);
  const perDay = vehicleType === 'ODC' ? 20 : 200;
  const days = Math.max(1, Math.ceil(dist / perDay));
  safeBase.setDate(safeBase.getDate() + days);
  return safeBase.toISOString().split('T')[0];
};

/** Build official NIC Signed QR JSON string & render data URL */
export const buildEInvoiceQr = async (params: {
  supplierGstin: string;
  buyerGstin: string;
  voucher: Voucher;
  products: Product[];
  irn: string;
  ackDate: string;
}): Promise<{ qrPayload: string; qrCodeDataUrl: string }> => {
  const { supplierGstin, buyerGstin, voucher, products, irn, ackDate } = params;
  const firstProd = voucher.items?.[0]?.productId
    ? products.find((p) => p.id === voucher.items![0].productId)
    : undefined;
  const payloadObj = {
    SellerGstin: supplierGstin || 'URP',
    BuyerGstin: buyerGstin || 'URP',
    DocNo: voucher.voucherNumber,
    DocTyp: getNicDocType(voucher.type),
    DocDt: toNicDate(voucher.date),
    TotInvVal: Number((voucher.totalAmount || 0).toFixed(2)),
    ItemCnt: Math.max(1, voucher.items?.length || 1),
    MainHsnCode: firstProd?.hsnCode || '9999',
    Irn: irn,
    IrnDt: ackDate
  };
  const qrPayload = JSON.stringify(payloadObj);
  const qrCodeDataUrl = await QRCode.toDataURL(qrPayload, {
    width: 180,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f2942', light: '#ffffff' }
  });
  return { qrPayload, qrCodeDataUrl };
};

/** Build official NIC v1.1 e-Invoice JSON schema ready for portal upload */
export const buildNicEInvoiceJson = (
  voucher: Voucher,
  company: Company | undefined,
  party: Ledger | undefined,
  products: Product[]
) => {
  const items = (voucher.items || []).map((it, idx) => {
    const prod = products.find((p) => p.id === it.productId);
    const qty = Number(it.quantity || 1);
    const rate = Number(it.rate || it.amount || 0);
    const taxable = Number(it.amount || 0);
    const gstRate = Number(it.gstRate ?? prod?.gstRate ?? voucher.gstRate ?? 0);
    const cgst = Number(it.cgst ?? (!voucher.isInterState ? (taxable * gstRate) / 200 : 0));
    const sgst = Number(it.sgst ?? (!voucher.isInterState ? (taxable * gstRate) / 200 : 0));
    const igst = Number(it.igst ?? (voucher.isInterState ? (taxable * gstRate) / 100 : 0));
    return {
      SlNo: String(idx + 1),
      PrdDesc: prod?.name || it.productName || 'Goods / Services',
      IsServc: 'N',
      HsnCd: prod?.hsnCode || '9999',
      BchDtls: it.batchNumber
        ? {
            Nm: it.batchNumber,
            ExpDt: toNicDate(it.expiryDate),
            WrDt: toNicDate(it.manufacturingDate)
          }
        : undefined,
      Qty: qty,
      Unit: (prod?.unit || 'NOS').toUpperCase().slice(0, 8),
      UnitPrice: Number(rate.toFixed(2)),
      TotAmt: Number((qty * rate).toFixed(2)),
      Discount: Number((it.discount || 0).toFixed(2)),
      AssAmt: Number(taxable.toFixed(2)),
      GstRt: gstRate,
      IgstAmt: Number(igst.toFixed(2)),
      CgstAmt: Number(cgst.toFixed(2)),
      SgstAmt: Number(sgst.toFixed(2)),
      TotItemVal: Number((taxable + cgst + sgst + igst).toFixed(2))
    };
  });

  const sellerGstin = company?.gstNumber || '';
  const buyerGstin = party?.gstNumber || '';

  return {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: buyerGstin ? 'B2B' : 'B2C',
      RegRev: 'N',
      IgstOnIntra: 'N'
    },
    DocDtls: {
      Typ: getNicDocType(voucher.type),
      No: voucher.voucherNumber,
      Dt: toNicDate(voucher.date)
    },
    SellerDtls: {
      Gstin: sellerGstin || 'URP',
      LglNm: company?.name || 'Supplier',
      Addr1: company?.address || '',
      Loc: company?.state || 'Gujarat',
      Pin: 0,
      Stcd: sellerGstin.slice(0, 2) || '24'
    },
    BuyerDtls: {
      Gstin: buyerGstin || 'URP',
      LglNm: party?.name || voucher.ledgerName || 'Buyer',
      Pos: buyerGstin.slice(0, 2) || sellerGstin.slice(0, 2) || '24',
      Addr1: party?.address || '',
      Loc: party?.state || company?.state || 'Gujarat',
      Pin: Number(String(party?.pincode || '').replace(/\D/g, '').slice(0, 6)) || 0,
      Stcd: buyerGstin.slice(0, 2) || sellerGstin.slice(0, 2) || '24'
    },
    ItemList: items,
    ValDtls: {
      AssVal: Number((voucher.amount || 0).toFixed(2)),
      CgstVal: Number((voucher.cgst || 0).toFixed(2)),
      SgstVal: Number((voucher.sgst || 0).toFixed(2)),
      IgstVal: Number((voucher.igst || 0).toFixed(2)),
      TotInvVal: Number((voucher.totalAmount || 0).toFixed(2))
    },
    EwbDtls: voucher.eWayBill
      ? {
          TransId: voucher.eWayBill.transporterId || '',
          TransName: voucher.eWayBill.transporterName || '',
          TransMode:
            voucher.eWayBill.transportMode === 'Rail'
              ? '2'
              : voucher.eWayBill.transportMode === 'Air'
                ? '3'
                : voucher.eWayBill.transportMode === 'Ship'
                  ? '4'
                  : '1',
          Distance: voucher.eWayBill.distanceKm || 0,
          TransDocNo: voucher.eWayBill.transDocNo || '',
          TransDocDt: toNicDate(voucher.eWayBill.transDocDate),
          VehNo: voucher.eWayBill.vehicleNo || '',
          VehType: voucher.eWayBill.vehicleType === 'ODC' ? 'O' : 'R'
        }
      : undefined
  };
};

/** Build official NIC e-Way Bill JSON payload */
export const buildNicEWayBillJson = (
  voucher: Voucher,
  company: Company | undefined,
  party: Ledger | undefined,
  products: Product[],
  ewb: EWayBillDetails
) => {
  const fromGstin = (company?.gstNumber || 'URP').toUpperCase();
  const toGstin = (party?.gstNumber || 'URP').toUpperCase();
  return {
    version: '1.0.0421',
    billLists: [
      {
        userGstin: fromGstin,
        supplyType: ewb.supplyType === 'Inward' ? 'I' : 'O',
        subSupplyType: ewb.subType === 'Export' ? 3 : ewb.subType === 'Job Work' ? 4 : 1,
        docType: getNicDocType(voucher.type),
        docNo: voucher.voucherNumber,
        docDate: toNicDate(voucher.date),
        fromGstin,
        fromTrdName: company?.name || 'Supplier',
        fromAddr1: company?.address || '',
        fromPlace: company?.state || 'Gujarat',
        toGstin,
        toTrdName: party?.name || voucher.ledgerName || 'Buyer',
        toAddr1: party?.address || '',
        toPlace: party?.state || company?.state || 'Gujarat',
        totalValue: Number((voucher.amount || 0).toFixed(2)),
        cgstValue: Number((voucher.cgst || 0).toFixed(2)),
        sgstValue: Number((voucher.sgst || 0).toFixed(2)),
        igstValue: Number((voucher.igst || 0).toFixed(2)),
        totInvValue: Number((voucher.totalAmount || 0).toFixed(2)),
        transMode:
          ewb.transportMode === 'Rail'
            ? 2
            : ewb.transportMode === 'Air'
              ? 3
              : ewb.transportMode === 'Ship'
                ? 4
                : 1,
        transDistance: Number(ewb.distanceKm) || 0,
        transporterName: ewb.transporterName || '',
        transporterId: ewb.transporterId || '',
        transDocNo: ewb.transDocNo || '',
        transDocDate: toNicDate(ewb.transDocDate),
        vehicleNo: ewb.vehicleNo || '',
        vehicleType: ewb.vehicleType === 'ODC' ? 'O' : 'R',
        itemList: (voucher.items || []).map((it, idx) => {
          const prod = products.find((p) => p.id === it.productId);
          return {
            itemNo: idx + 1,
            productName: prod?.name || it.productName || 'Goods',
            hsnCode: Number(String(prod?.hsnCode || '9999').replace(/\D/g, '')) || 9999,
            quantity: Number(it.quantity || 1),
            qtyUnit: (prod?.unit || 'NOS').toUpperCase().slice(0, 8),
            taxableAmount: Number((it.amount || 0).toFixed(2)),
            gstRate: Number(it.gstRate ?? prod?.gstRate ?? voucher.gstRate ?? 0)
          };
        })
      }
    ]
  };
};

/** Trigger a client-side JSON file download */
export const downloadJsonFile = (filename: string, data: unknown) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};
