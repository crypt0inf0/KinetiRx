export type TabType =
  | 'dashboard'
  | 'daily-sales'
  | 'pos'
  | 'due-khata'
  | 'medicine-orders'
  | 'inventory'
  | 'inward-ocr'
  | 'opd'
  | 'patients'
  | 'doctors'
  | 'expenses'
  | 'business-dev'
  | 'employee-mgmt'
  | 'invoice-settings'
  | 'system-reset';

export type TabId = TabType;

export interface MedicineGroup {
  id: string;
  name: string;
}

export interface MedicinePackType {
  id: string;
  name: string;
}

export interface DoctorProfile {
  id: string;
  name: string;
  qualification: string;
  specialty: string;
  phone: string;
  clinic: string;
  address: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Medicine {
  id: string;
  name: string;
  company: string;
  dist: string;
  distributor?: string;
  hsn: string;
  batch: string;
  pack: string;
  salt: string;
  generic?: string;
  group: string;
  rack: string;
  stock: number;
  rate: number;
  omrp: number;
  mrp: number;
  scheme: string;
  gst: number;
  disc: number;
  tabsPerStrip: number;
  expiry: string; // YYYY-MM
  isLabTest?: boolean;
  trackStock?: boolean;
  itemType?: 'medicine' | 'lab_test';
  barcode?: string;
}

export interface LabTest {
  id: string;
  name: string;
  salt: string;
  company: string;
  rack: string;
  stock: number;
  mrp: number;
  tabsPerStrip: number;
  barcode?: string;
}

export interface PatientRecord {
  id: string;
  name: string;
  phone: string;
  age?: number | string;
  gender?: string;
  ageGender?: string;
  addr?: string;
  address?: string;
  doc?: string;
  doctor?: string;
  reason?: string;
  totalDue: number;
  dueAmount?: number;
  lastDate?: string;
  lastVisitDate?: string;
  totalVisits?: number;
  purchaseHistory?: Array<{
    date: string;
    items: string;
    amount: number;
  }>;
  bloodTests?: string[];
}

export interface PatientDue {
  id: string;
  name: string;
  phone: string;
  addr: string;
  doc: string;
  reason: string;
  due: number;
  lastDate: string;
}

export interface SalesRecord {
  id: string;
  inv?: string;
  invoiceNo?: string;
  date: string;
  cust?: string;
  name?: string;
  patient?: string;
  patientId?: string;
  patientRef?: string;
  phone?: string;
  items?: string;
  qty?: string | number;
  amt?: number;
  total?: number;
  mode: string;
  itemsDetail?: Array<{
    name: string;
    qty: number;
    price: number;
    total: number;
    hsn?: string;
    gst?: number;
    lineId?: string;
    sourceLineId?: string;
    itemId?: string;
    unitType?: 'strip' | 'loose' | 'return';
    tabsPerStrip?: number;
    batch?: string;
  }>;
  returnOfSaleId?: string;
  returnOfInvoiceNo?: string;
  subtotal?: number;
  discountAmount?: number;
  discountPercent?: number;
  doctor?: string;
  address?: string;
  ageGender?: string;
  paidAmount?: number;
  dueAmount?: number;
  duePayment?: DuePaymentResult;
  patientProfileCreated?: boolean;
}

export interface DuePaymentAllocation {
  kind: 'invoice' | 'legacy';
  invoiceId?: string;
  amount: number;
  roundOffAmount?: number;
}

export interface DueInvoiceSummary {
  id: string;
  invoiceNo: string;
  date: string;
  originalAmount: number;
  invoiceTotal: number;
  subtotal: number;
  discountAmount: number;
  discountPercent: number;
  remainingAmount: number;
  latestPaymentBillNo?: string;
  latestPaymentAmount?: number;
  latestPaymentRoundOffAmount?: number;
  latestPaymentMethod?: string;
  items: Array<{
    name: string;
    qty: number;
    price: number;
    total: number;
    hsn?: string;
    gst?: number;
    lineId?: string;
    sourceLineId?: string;
    itemId?: string;
    unitType?: 'strip' | 'loose' | 'return';
    tabsPerStrip?: number;
    batch?: string;
  }>;
}

export interface DueBillsSummary {
  patientRef: string;
  legacyBalance: number;
  invoices: DueInvoiceSummary[];
  totalOutstanding: number;
}

export interface DuePaymentResult {
  id: string;
  patientRef: string;
  amount: number;
  balance: number;
  allocations: Array<DuePaymentAllocation & { billNo?: string; remainingAmount: number }>;
}

export interface ExpenseRecord {
  id: string;
  date: string;
  cat: string;
  desc: string;
  amt: number;
}

export interface DailyRegisterState {
  date?: string;
  prevBD: number;
  todaySell: number;
  phonePe: number;
  expenses: number;
  bankShift: number;
  isLocked: boolean;
  openingCash?: number;
  totalSales?: number;
  cashSales?: number;
  upiSales?: number;
  cardSales?: number;
  totalExpenses?: number;
  denominations?: Record<string | number, number>;
  closingPhysicalCash?: number;
  cashDifference?: number;
  isDrawerClosed?: boolean;
}

export type DailyRegister = DailyRegisterState;

export interface NeededMedItem {
  id: string;
  med: string;
  qty: number;
  unit?: string;
  tabsPerStrip?: number;
  pack?: string;
  salt?: string;
  mrp?: number;
  stock?: number;
}

export interface NeededMedOrder {
  id: string;
  patientId?: string;
  med: string;
  name: string;
  phone: string;
  dist: string;
  time: string;
  qty: number;
  items?: NeededMedItem[];
  notes?: string;
  status: 'Distributor Ordered' | 'Processing' | 'Pending' | 'Delivered' | 'Cancelled';
}

export interface OPDVisit {
  id: string;
  patientId?: string;
  name: string;
  phone: string;
  ageSex: string;
  doc: string;
  vdate: string;
  rvdate: string;
  btest: string;
  reminder: string;
}

export interface MarketingCampaign {
  id: string;
  doc: string;
  date: string;
  action: string;
  status: '7-Day Alert Active' | 'Upcoming' | 'Planned' | 'Completed';
}

export interface WorksheetTask {
  id: string;
  cat: string;
  desc: string;
  date: string;
  status: 'Pending' | 'In Progress' | 'Planned' | 'Completed';
}

export interface Distributor {
  id: string;
  name: string;
  gstin: string;
  phone: string;
  addr: string;
  dlNo?: string;
  email?: string;
  contactPerson?: string;
  registeredDate?: string;
  source?: 'OCR Purchase Bill' | 'OCR Registration Form' | 'Manual Registration';
}

export interface CurrentUser {
  id: string;
  name: string;
  role: 'admin' | string;
  permissions: TabId[];
}

export interface Employee {
  id: string;
  name: string;
  desig: string;
  pass: string;
  phone?: string;
  role?: 'admin' | string;
  pin?: string;
  permissions: TabId[];
}

export interface InvoiceConfig {
  name: string;
  storeName?: string;
  subtitle?: string;
  dl: string;
  gst: string;
  phone: string;
  waGroup: string;
  showWaGroup?: boolean;
  addr: string;
  terms: string;
  invoiceTitle?: string;
  showInvoiceTitle?: boolean;
  showTerms?: boolean;
  logoUrl?: string;
  retentionMonths?: number;
  retentionPolicyNotice?: string;
  autoPurgeOldInvoices?: boolean;
  lastPurgeDate?: string;
  director?: string;
  pharmacist?: string;
  currency?: string;
  printerType?: string;
  enabledPrinterFormats?: InvoicePrinterFormat[];
  reviewBillBeforeCheckout?: boolean;
  headerTheme?: string;
}

export type InvoicePrinterFormat = 'a4' | 'thermal_80mm' | 'thermal_58mm';

export interface CartItem {
  cartId: string;
  id?: string;
  origId?: string;
  itemId?: string;
  name: string;
  price: number;
  qty: number;
  type?: 'strip' | 'loose' | 'return';
  unitType?: 'strip' | 'loose' | 'return';
  unitPrice?: number;
  medicineId?: string;
  pack?: string;
  batch?: string;
  rack?: string;
  expiry?: string;
  mrp?: number;
  rate?: number;
  gst?: number;
  hsn?: string;
  stock?: number;
  quantity?: number;
  isLoose?: boolean;
  looseUnits?: number;
  tabsPerStrip?: number;
  totalPrice?: number;
  isReturn?: boolean;
  sourceLineId?: string;
  returnableQty?: number;
}

export interface InvoicePaymentReceiptData {
  originalInvoiceNo: string;
  originalInvoiceTotal: number;
  balanceBeforePayment: number;
  amountPaid: number;
  roundOffAmount?: number;
  remainingDue: number;
  paymentMethod: string;
}

export interface InvoicePrintData {
  invNo: string;
  date: string;
  patientId: string;
  patientName: string;
  phone: string;
  ageGender: string;
  address: string;
  doctor: string;
  items: Array<{
    name: string;
    qty: number;
    price: number;
    total: number;
    hsn?: string;
    gst?: number;
    lineId?: string;
    sourceLineId?: string;
    itemId?: string;
    unitType?: 'strip' | 'loose' | 'return';
    tabsPerStrip?: number;
    batch?: string;
  }>;
  subtotal: number;
  discountAmount?: number;
  discountPercent: number;
  grandTotal: number;
  roundOffAmount?: number;
  paidAmount: number;
  dueAmount: number;
  paymentMode: string;
  returnOfInvoiceNo?: string;
  paymentReceipt?: InvoicePaymentReceiptData;
  previousDuePayments?: Array<{
    kind: 'invoice' | 'legacy';
    paymentBillNo?: string;
    invoiceNo: string;
    date?: string;
    items: Array<{
      name: string;
      qty: number;
      price: number;
      total: number;
      hsn?: string;
      gst?: number;
    }>;
    subtotal: number;
    discountAmount: number;
    invoiceTotal: number;
    originalPaidAmount: number;
    originalDueAmount: number;
    amountPaid: number;
    roundOffAmount?: number;
    remainingAmount: number;
  }>;
}

export interface OrganizationOnboardingData {
  storeName: string;
  subtitle: string;
  phone: string;
  address: string;
  gstin: string;
  dlNo: string;
  currency: string;
  openingCash: number;
  adminPassword?: string;
  directorName: string;
  pharmacistName: string;
  welcomeNotes?: string;
}
