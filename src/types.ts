import { TallyGroup } from './constants';

export interface User {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'staff';
  createdAt: string;
  suspended?: boolean;
  activationKey?: string;
  activatedAt?: string;
}

export interface ActivationKeyRecord {
  id?: string;
  activationKey: string;
  email: string;
  displayName: string;
  role: 'admin' | 'staff';
  status: 'pending' | 'activated' | 'revoked';
  createdBy: string;
  createdAt: string;
  activatedAt?: string;
  activatedUid?: string;
}

export interface Ledger {
  id?: string;
  name: string;
  alias?: string;
  group: TallyGroup | string;
  openingBalance: number;
  balanceType?: 'Dr' | 'Cr';
  currentBalance: number;
  gstNumber?: string;
  address?: string;
  state?: string;
  country?: string;
  pincode?: string;
  phone?: string;
  email?: string;
  billByBill?: boolean;
  creditPeriod?: number;
  creditLimit?: number;
  checkCreditDays?: boolean;
  bankDetailsProvided?: boolean;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  bankName?: string;
  panNumber?: string;
  registrationType?: 'Regular' | 'Composition' | 'Unregistered' | 'Consumer';
  companyId: string;
  createdBy: string;
  createdAt: string;
  costCentersEnabled?: boolean;
  priceListId?: string;
  priceLevel?: string;
}

export interface GroupMaster {
  id?: string;
  name: string;
  alias?: string;
  parentGroup: string;
  natureOfGroup?: 'Assets' | 'Liabilities' | 'Income' | 'Expenses';
  isSubLedger?: boolean;
  netDebitCreditBalReporting?: boolean;
  usedForCalculation?: boolean;
  allocationMethod?: 'Not Applicable' | 'Appropriate by Qty' | 'Appropriate by Value';
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export interface UnitMaster {
  id?: string;
  symbol: string;
  formalName: string;
  uqc?: string;
  decimalPlaces: number;
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export interface CostCategory {
  id?: string;
  name: string;
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export interface CostCenter {
  id?: string;
  name: string;
  categoryId?: string;
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export interface CostCenterAllocation {
  categoryId?: string;
  costCenterId: string;
  amount: number;
}

export interface Godown {
  id?: string;
  name: string;
  alias?: string;
  parentGodown?: string;
  address?: string;
  allowStorage?: boolean;
  ourStockWithThirdParty?: boolean;
  thirdPartyStockWithUs?: boolean;
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export interface BudgetAllocation {
  targetId?: string;
  targetName: string;
  type: 'Closing Balance' | 'On Nett Transactions';
  amount: number;
}

export interface Budget {
  id?: string;
  name: string;
  periodFrom: string;
  periodTo: string;
  parentBudgetId?: string;
  groupAllocations: BudgetAllocation[];
  ledgerAllocations: BudgetAllocation[];
  costCenterAllocations?: BudgetAllocation[];
  notes?: string;
  companyId: string;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Scenario {
  id?: string;
  name: string;
  includeActuals: boolean;
  excludeForexGainLoss?: boolean;
  includeVoucherTypes: string[];
  excludeVoucherTypes: string[];
  notes?: string;
  companyId: string;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface VoucherItem {
  productId?: string;
  ledgerId?: string; // For Normal mode (multiple particulars)
  productName?: string;
  godownId?: string;
  destinationGodownId?: string; // For Material Transfer / Stock Journal
  batchNumber?: string;
  manufacturingDate?: string;
  expiryDate?: string;
  quantity?: number;
  systemQuantity?: number; // Book stock quantity at the time of Physical Stock Verification
  actualQuantity?: number; // Tally Prime separate Actual quantity
  billedQuantity?: number; // Tally Prime separate Billed quantity
  rate?: number;
  discount?: number; // Discount percentage or flat discount amount
  gstRate?: number;
  cgst?: number;
  sgst?: number;
  utgst?: number;
  igst?: number;
  amount: number;
  type?: 'Dr' | 'Cr'; // For Double Entry mode
  costCenterAllocations?: CostCenterAllocation[];
}

export interface EInvoiceDetails {
  irn: string;
  ackNo: string;
  ackDate: string; // ISO date or datetime string
  qrCodeDataUrl?: string;
  qrPayload?: string;
  status: 'DRAFT' | 'VERIFIED' | 'CANCELLED';
  generatedAt: string;
}

export interface EWayBillDetails {
  ewbNo: string;
  ewbDate: string; // YYYY-MM-DD
  validUntil: string; // YYYY-MM-DD
  supplyType: 'Outward' | 'Inward';
  subType: string;
  transportMode: 'Road' | 'Rail' | 'Air' | 'Ship';
  transporterName?: string;
  transporterId?: string;
  vehicleNo?: string;
  vehicleType?: 'Regular' | 'ODC';
  distanceKm: number;
  transDocNo?: string;
  transDocDate?: string;
  status: 'DRAFT' | 'VERIFIED' | 'CANCELLED';
  generatedAt: string;
}

export interface Voucher {
  id?: string;
  type: 'Sales' | 'Purchase' | 'Payment' | 'Receipt' | 'Journal' | 'Contra' | 'Credit Note' | 'Debit Note' | 'Sales Return' | 'Purchase Return' | 'Stock Journal' | 'Sales Order' | 'Purchase Order' | 'Delivery Note' | 'Receipt Note' | 'Rejection In' | 'Rejection Out' | 'Manufacturing Journal' | 'Physical Stock' | 'Memorandum' | 'Reversing Journal';
  mode: 'Normal' | 'Invoice' | 'Double Entry';
  date: string;
  voucherNumber: string;
  orderNumber?: string; // For Sales/Purchase Order
  referenceVoucherId?: string; // To link RN to PO, DN to SO, Invoice to RN/DN
  referenceOrderNo?: string; // To link RN to PO, DN to SO
  skipStockUpdate?: boolean; // To prevent double-counting when linked to tracking notes
  ledgerId: string; // Primary ledger (Party in Invoice mode)
  salesPurchaseLedgerId?: string; // For Invoice mode (Sales/Purchase ledger)
  debitLedgerId?: string; // For Normal mode
  creditLedgerId?: string; // For Normal mode
  ledgerName?: string;
  amount: number;
  gstRate: number;
  withTax?: boolean;
  cgst: number;
  sgst: number;
  utgst?: number;
  igst: number;
  useUtgst?: boolean;
  taxInclusive?: boolean;
  taxType?: 'GST' | 'VAT' | 'Sales Tax' | 'Tax' | 'TDS' | 'Excise' | 'Service Tax';
  vatAmount?: number;
  tdsAmount?: number;
  exciseAmount?: number;
  serviceTaxAmount?: number;
  totalAmount : number;
  narration: string;
  status?: 'Regular' | 'Optional' | 'Post-Dated' | 'Memorandum' | 'Cancelled';
  items?: VoucherItem[];
  isInterState?: boolean;
  isMultiGst?: boolean;
  useSeparateQtyColumns?: boolean;
  isPos?: boolean;
  posPaymentMode?: 'Cash' | 'Card' | 'Multi-Mode';
  posCashReceived?: number;
  posCashReturned?: number;
  posCardAmount?: number;
  posCashAmount?: number;
  companyId: string;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
  manufacturedProductId?: string;
  manufacturedQuantity?: number;
  manufacturedGodownId?: string;
  additionalCharges?: { ledgerId: string; amount: number }[];
  priceListId?: string;
  priceLevel?: string;
  eInvoice?: EInvoiceDetails;
  eWayBill?: EWayBillDetails;
}

export interface AuditLogFieldChange {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
}

export interface AuditLogEntry {
  id?: string;
  companyId: string;
  entityType: 'Voucher' | 'Ledger' | 'Product';
  entityId: string;
  voucherNumber?: string;
  voucherType?: string;
  action: 'CREATE' | 'EDIT' | 'CANCEL' | 'DELETE';
  userId: string;
  userName: string;
  userEmail?: string;
  timestamp: string;
  summary: string;
  changes: AuditLogFieldChange[];
  oldSnapshot?: Record<string, any> | null;
  newSnapshot?: Record<string, any> | null;
}

export interface VoucherTemplate {
  id?: string;
  name: string;
  type: Voucher['type'];
  mode: Voucher['mode'];
  ledgerId: string;
  salesPurchaseLedgerId?: string;
  debitLedgerId?: string;
  creditLedgerId?: string;
  amount: number;
  gstRate: number;
  withTax?: boolean;
  narration: string;
  items?: VoucherItem[];
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export interface BomItem {
  productId: string;
  quantity: number;
}

export interface ProductBatch {
  batchNumber: string;
  manufacturingDate?: string;
  expiryDate?: string;
  quantity: number;
  rate?: number;
}

export type BarcodeType = 'EAN-13' | 'EAN-8' | 'UPC-A' | 'Code 128' | 'Code 39';

export interface Product {
  id?: string;
  name: string;
  alias?: string;
  sku?: string;
  group?: string;
  stockGroup?: string;
  hsnCode?: string;
  barcode?: string;
  barcodeType?: BarcodeType;
  additionalBarcodes?: string[];
  unit: string;
  openingStock: number;
  openingValue?: number;
  openingBatches?: ProductBatch[];
  stockQuantity: number;
  purchasePrice: number;
  salesPrice: number;
  standardCost?: number;
  gstRate: number;
  gstApplicable?: boolean;
  taxability?: 'Taxable' | 'Exempt' | 'Nil Rated';
  costingMethod?: 'FIFO' | 'Weighted Average' | 'Average Cost' | 'Last Purchase Cost';
  decimalPlaces?: number;
  minStockLevel?: number;
  companyId: string;
  createdBy: string;
  createdAt: string;
  enableBom?: boolean;
  bom?: BomItem[];
}

export interface PriceListSlab {
  fromQty: number;
  toQty?: number;
  rate: number;
  discount?: number;
}

export interface PriceListItem {
  productId: string;
  productName?: string;
  unit?: string;
  rate: number;
  discount?: number;
  slabs?: PriceListSlab[];
}

export interface PriceList {
  id?: string;
  name: string;
  description?: string;
  type: 'Sales' | 'Purchase';
  applicableFrom?: string;
  isDefault?: boolean;
  isActive?: boolean;
  items: PriceListItem[];
  companyId: string;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface VoucherSettings {
  prefix?: string;
  suffix?: string;
  padding?: number;
  startingNumber?: number;
  label?: string;
  parentType?: string;
  numberingMethod?: 'Automatic' | 'Manual';
  requireNarration?: boolean;
  allowPrintAfterSave?: boolean;
  isCustom?: boolean;
  isActive?: boolean;
}

export interface Company {
  id?: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  gstNumber: string;
  country: string;
  state: string;
  currencySymbol?: string;
  currencyCode?: string;
  taxType?: 'GST' | 'VAT' | 'Sales Tax' | 'Tax';
  taxName?: string;
  taxLabel?: string;
  defaultTaxRate?: number;
  financialYear: string;
  logoUrl?: string;
  voucherSettings?: {
    [key: string]: VoucherSettings;
  };
  useSeparateQtyColumns?: boolean;
  enableGst?: boolean;
  enableDiscount?: boolean;
  enableGodowns?: boolean;
  enableBatches?: boolean;
  enableCostCenters?: boolean;
  enablePayroll?: boolean;
  enablePosInvoice?: boolean;
  enableBOM?: boolean;
  enableBudgetsAndScenarios?: boolean;
  allowZeroValuedTransactions?: boolean;
  useSecurity?: boolean;
  securityUsername?: string;
  securityPassword?: string;
  createdBy: string;
  createdAt: string;
}
