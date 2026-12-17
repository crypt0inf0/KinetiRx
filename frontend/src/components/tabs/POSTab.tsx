import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode as BarcodeIcon,
  CheckCircle2,
  CreditCard,
  DollarSign,
  FileText,
  MessageCircle,
  Minus,
  PackagePlus,
  Percent,
  Phone,
  Plus,
  Printer,
  ScanLine,
  Search,
  Send,
  Sparkles,
  Stethoscope,
  Trash2,
  Undo2,
  UserCheck,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  CartItem,
  DailyRegister,
  DoctorProfile,
  DueBillsSummary,
  DuePaymentAllocation,
  InvoiceConfig,
  InvoicePrintData,
  LabTest,
  Medicine,
  PatientRecord,
  SalesRecord,
} from '../../types';
import { dueBillingApi } from '../../lib/api';
import { initialLabTests } from '../../data/initialData';
import { formatWhatsAppPhone } from '../../utils/exportCsv';
import { formatExpiryMonthYear, getTodayISODate } from '../../utils/dateUtils';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { CameraScannerModal } from '../modals/CameraScannerModal';
import { BarcodeModal } from '../modals/BarcodeModal';
import { getCurrencySymbol, roundCurrencyAmountToWholeUnit } from '../../utils/currency';
import { SearchClearButton } from '../SearchClearButton';
import { POSReturnsPanel } from './POSReturnsPanel';
import { formatInvoiceItemRate, resolveInvoiceHeading, resolveInvoiceTerms, resolveWhatsAppGroupLink } from '../../utils/receiptPrint';
import {
  cleanPhoneNumber,
  formatPatientId,
  getNextSequentialPatientId,
  reserveNextPatientId,
  stripPatientIdPrefix,
} from '../../utils/patientUtils';

interface POSBillDraft {
  id: number;
  cart: CartItem[];
  discountPercent: number;
  phone: string;
  patientId: string;
  autoFilledPatientId: string;
  patientName: string;
  age: string;
  gender: string;
  address: string;
  docSelect: string;
  customDoc: string;
  billingMode: 'med' | 'lab';
  searchQuery: string;
  doctorGroupFilter: string;
  payMode: string;
  customPayMode: string;
  paidAmt: number | '';
  returnOfSaleId: string;
  returnOfInvoiceNo: string;
}

const createPOSBillDraft = (id: number, patientId: string): POSBillDraft => ({
  id,
  cart: [],
  discountPercent: 0,
  phone: '',
  patientId,
  autoFilledPatientId: patientId,
  patientName: '',
  age: '',
  gender: 'Male',
  address: '',
  docSelect: 'Self Prescribed / OTC',
  customDoc: '',
  billingMode: 'med',
  searchQuery: '',
  doctorGroupFilter: 'all',
  payMode: 'Cash',
  customPayMode: '',
  paidAmt: '',
  returnOfSaleId: '',
  returnOfInvoiceNo: '',
});

const getBilledQuantity = (item: CartItem) => {
  const qty = Number(item.qty ?? item.quantity ?? 1);
  const tabsPerStrip = Math.max(1, Number(item.tabsPerStrip) || 1);
  return item.unitType === 'strip' || item.unitType === 'return'
    ? qty * tabsPerStrip
    : qty;
};

const getBilledUnitPrice = (item: CartItem) => {
  const price = Number(item.price ?? item.mrp ?? 0);
  const tabsPerStrip = Math.max(1, Number(item.tabsPerStrip) || 1);
  return item.unitType === 'strip' || item.unitType === 'return'
    ? price / tabsPerStrip
    : price;
};

const getBilledUnitName = (item: CartItem) =>
  Number(item.tabsPerStrip) > 1 ? 'tablets' : 'units';

const isStockTrackedMedicine = (item: Medicine | LabTest): item is Medicine =>
  'pack' in item && !(item.isLabTest && item.trackStock === false);

const getCartStockUsage = (item: CartItem): number => {
  const qty = Math.abs(Number(item.qty ?? item.quantity ?? 0));
  if (!Number.isFinite(qty) || item.isReturn || item.unitType === 'return') return 0;
  if (item.unitType !== 'loose') return qty;
  return qty / Math.max(1, Number(item.tabsPerStrip) || 1);
};

const getMedicineStockUsage = (
  cart: CartItem[],
  medicineId: string,
  excludedCartId?: string
): number =>
  cart.reduce((total, item) => {
    if (
      item.cartId === excludedCartId ||
      item.isReturn ||
      item.unitType === 'return' ||
      (item.itemId !== medicineId && item.medicineId !== medicineId && item.id !== medicineId)
    ) {
      return total;
    }
    return total + getCartStockUsage(item);
  }, 0);

const getBilledInvoiceItem = (
  item: CartItem
): InvoicePrintData['items'][number] & { hsn?: string; gst?: number } => {
  const qty = getBilledQuantity(item);
  const price = getBilledUnitPrice(item);
  return {
    name: `${item.name}${!item.isReturn && getBilledUnitName(item) === 'tablets' ? ' (tablets)' : ''}`,
    qty,
    price,
    total: Number((price * qty).toFixed(2)),
    hsn: item.hsn,
    gst: item.gst,
    lineId: item.cartId,
    sourceLineId: item.sourceLineId,
    itemId: item.itemId || item.medicineId || item.id,
    unitType: item.unitType,
    tabsPerStrip: item.tabsPerStrip,
    batch: item.batch,
  };
};

const POS_ITEM_ROW_HEIGHT = 104;
const POS_ITEM_LIST_MAX_HEIGHT = 420;
const POS_ITEM_LIST_HEADER_HEIGHT = 40;
const POS_ITEM_LIST_OVERSCAN = 4;
const POS_ITEM_LIST_VISIBLE_COUNT =
  Math.ceil((POS_ITEM_LIST_MAX_HEIGHT - POS_ITEM_LIST_HEADER_HEIGHT) / POS_ITEM_ROW_HEIGHT) +
  POS_ITEM_LIST_OVERSCAN * 2;

const hasBillDraftContent = (draft: POSBillDraft) =>
  draft.cart.length > 0 ||
  draft.returnOfSaleId !== '' ||
  draft.phone.trim() !== '' ||
  draft.patientId !== draft.autoFilledPatientId ||
  draft.patientName.trim() !== '' ||
  draft.age.trim() !== '' ||
  draft.gender !== 'Male' ||
  draft.address.trim() !== '' ||
  draft.docSelect !== 'Self Prescribed / OTC' ||
  draft.customDoc.trim() !== '' ||
  draft.discountPercent !== 0 ||
  draft.payMode !== 'Cash' ||
  draft.customPayMode.trim() !== '' ||
  draft.paidAmt !== '';

export interface POSTabProps {
  medicines: Medicine[];
  setMedicines?: React.Dispatch<React.SetStateAction<Medicine[]>>;
  labTests?: LabTest[];
  cart: CartItem[];
  setCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
  invoiceConfig: InvoiceConfig;
  salesHistory?: SalesRecord[];
  setSalesHistory?: React.Dispatch<React.SetStateAction<SalesRecord[]>>;
  setSalesHistoryRaw?: React.Dispatch<React.SetStateAction<SalesRecord[]>>;
  createSale?: (
    sale: SalesRecord,
    duePayment?: { method: string; allocations: DuePaymentAllocation[] },
    patientProfile?: PatientRecord
  ) => Promise<SalesRecord>;
  dailyRegister?: DailyRegister;
  setDailyRegister?: React.Dispatch<React.SetStateAction<DailyRegister>>;
  patientsDue?: PatientRecord[];
  setPatientsDue?: React.Dispatch<React.SetStateAction<PatientRecord[]>>;
  setPatientsDueRaw?: React.Dispatch<React.SetStateAction<PatientRecord[]>>;
  patients?: PatientRecord[];
  setPatients?: React.Dispatch<React.SetStateAction<PatientRecord[]>>;
  setPatientsRaw?: React.Dispatch<React.SetStateAction<PatientRecord[]>>;
  doctors: DoctorProfile[];
  onPrintInvoice: (data: InvoicePrintData) => void;
  onOpenAIFinder?: (prefillQuery?: string) => void;
  onOpenAIFinderWithQuery?: (prefillQuery?: string) => void;
  onOrderSpecialMed?: (medName: string) => void;
}

export const POSTab: React.FC<POSTabProps> = ({
  medicines,
  setMedicines,
  labTests = initialLabTests,
  cart,
  setCart,
  invoiceConfig,
  salesHistory = [],
  setSalesHistory,
  setSalesHistoryRaw,
  createSale,
  dailyRegister,
  setDailyRegister,
  patientsDue = [],
  setPatientsDue,
  setPatientsDueRaw,
  patients = [],
  setPatients,
  setPatientsRaw,
  doctors,
  onPrintInvoice,
  onOpenAIFinder,
  onOpenAIFinderWithQuery,
  onOrderSpecialMed,
}) => {
  // Discount percentage state (0% to 100%)
  const currencySymbol = getCurrencySymbol(invoiceConfig.currency);
  const medicinesById = useMemo(() => new Map(medicines.map(m => [m.id, m] as const)), [medicines]);
  const [discountPercent, setDiscountPercent] = useState<number>(0);

  // Patient Form States
  const [phone, setPhone] = useState('');
  const [patientId, setPatientId] = useState(() => getNextSequentialPatientId([...patients, ...patientsDue]));
  const [isPhoneDropdownOpen, setIsPhoneDropdownOpen] = useState(false);
  const [isPatientIdDropdownOpen, setIsPatientIdDropdownOpen] = useState(false);
  const [patientName, setPatientName] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('Male');
  const [address, setAddress] = useState('');
  const [docSelect, setDocSelect] = useState('Self Prescribed / OTC');
  const [customDoc, setCustomDoc] = useState('');
  // POS Filter States
  const [billingMode, setBillingMode] = useState<'med' | 'lab'>('med');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeItemIndex, setActiveItemIndex] = useState(-1);
  const [doctorGroupFilter, setDoctorGroupFilter] = useState('all');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const itemListRef = useRef<HTMLDivElement>(null);
  const [itemListScrollTop, setItemListScrollTop] = useState(0);

  const resetItemListScroll = () => {
    setActiveItemIndex(-1);
    setItemListScrollTop(0);
    if (itemListRef.current) itemListRef.current.scrollTop = 0;
  };

  const handleSearchQueryChange = (query: string) => {
    setSearchQuery(query);
    resetItemListScroll();
  };

  // Payment states
  const [payMode, setPayMode] = useState<string>('Cash');
  const [customPayMode, setCustomPayMode] = useState('');
  const [paidAmt, setPaidAmt] = useState<number | ''>('');
  const reviewBillBeforeCheckout = invoiceConfig.reviewBillBeforeCheckout !== false;
  const [isBillPreviewOpen, setIsBillPreviewOpen] = useState(false);
  const [lastGeneratedInvoice, setLastGeneratedInvoice] = useState<InvoicePrintData | null>(null);
  const [checkoutSuccessMsg, setCheckoutSuccessMsg] = useState<string | null>(null);
  const [posView, setPOSView] = useState<'billing' | 'returns'>('billing');
  const [returnOfSaleId, setReturnOfSaleId] = useState('');
  const [returnOfInvoiceNo, setReturnOfInvoiceNo] = useState('');
  const [dueBillsSummary, setDueBillsSummary] = useState<DueBillsSummary | null>(null);
  const [dueBillsLoading, setDueBillsLoading] = useState(false);
  const [dueBillsError, setDueBillsError] = useState('');
  const [selectedPreviousDueAmounts, setSelectedPreviousDueAmounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!isBillPreviewOpen) return;
    const handlePreviewKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsBillPreviewOpen(false);
    };
    window.addEventListener('keydown', handlePreviewKeyDown);
    return () => window.removeEventListener('keydown', handlePreviewKeyDown);
  }, [isBillPreviewOpen]);

  // Local-only fallback for the instant initial suggestion and for when the
  // server reservation below fails (e.g. offline). Shared with every other
  // patient-creating modal (AddOPDModal etc.) via utils/patientUtils so the
  // guess is always a plain raw number ("148", never "P/148" baked into the
  // stored id) and always accounts for patients registered anywhere in the
  // app — POS previously scanned only patientsDue for ids already carrying
  // a literal "P/" prefix, so it could suggest a number lower than one
  // already issued by the OPD modal (which never used that prefix).
  const allKnownPatients = [...patients, ...patientsDue];
  const uniquePatients = new Map<string, PatientRecord>();
  allKnownPatients.forEach(patient => {
    const id = stripPatientIdPrefix(patient.id).toLowerCase();
    if (id && !uniquePatients.has(id)) uniquePatients.set(id, patient);
  });
  const registeredPatients = Array.from(uniquePatients.values());
  const phoneQuery = cleanPhoneNumber(phone);
  const phoneMatches = phoneQuery.length >= 3
    ? registeredPatients.filter(patient => cleanPhoneNumber(patient.phone).startsWith(phoneQuery))
    : [];
  const patientIdQuery = stripPatientIdPrefix(patientId).toLowerCase();
  const patientIdMatches = patientIdQuery
    ? registeredPatients.filter(patient => stripPatientIdPrefix(patient.id).toLowerCase().startsWith(patientIdQuery))
    : [];
  const activePatientRef = useMemo(() => {
    const target = stripPatientIdPrefix(patientId).toLowerCase();
    return registeredPatients.find(
      patient => stripPatientIdPrefix(patient.id).toLowerCase() === target
    )?.id || '';
  }, [registeredPatients, patientId]);

  useEffect(() => {
    let cancelled = false;
    setSelectedPreviousDueAmounts({});
    setDueBillsSummary(null);
    setDueBillsError('');
    if (!activePatientRef || returnOfSaleId) {
      setDueBillsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setDueBillsLoading(true);
    dueBillingApi.list(activePatientRef)
      .then(summary => {
        if (!cancelled) setDueBillsSummary(summary);
      })
      .catch(error => {
        if (!cancelled) {
          setDueBillsError(error instanceof Error ? error.message : 'Could not load previous due bills.');
        }
      })
      .finally(() => {
        if (!cancelled) setDueBillsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activePatientRef, returnOfSaleId]);

  // Tracks the last value we auto-filled, so we can tell whether the field
  // still holds our own guess (vs. one matched from an existing patient, or
  // typed by hand) when a bill is actually finalized.
  const autoFilledPatientIdRef = useRef(patientId);
  const [billTabs, setBillTabs] = useState<POSBillDraft[]>(() => [
    createPOSBillDraft(1, patientId),
  ]);
  const [activeBillId, setActiveBillId] = useState(1);
  const nextBillIdRef = useRef(2);
  const billTabButtonsRef = useRef(new Map<number, HTMLButtonElement>());
  const isGeneratingBillRef = useRef(false);
  const [isGeneratingBill, setIsGeneratingBill] = useState(false);

  // Refreshes the locally-guessed "next" Patient ID shown before a bill is
  // finalized. Deliberately does NOT touch the server: patient_id_seq only
  // gets consumed once, in reserveConfirmedPatientId below, right before a
  // genuinely new patient is actually saved.
  const refreshLocalPatientIdGuess = (additionalPatients: PatientRecord[] = []) => {
    const guess = getNextSequentialPatientId([...allKnownPatients, ...additionalPatients]);
    setPatientId(guess);
    autoFilledPatientIdRef.current = guess;
  };

  // Atomically reserves the real next number from patient_id_seq so two POS
  // terminals can never save the same ID. Only called from
  // handleGenerateBill, and only when the field is still on our own
  // unconfirmed guess for a patient that doesn't already exist.
  const reserveConfirmedPatientId = async (): Promise<string> => {
    return reserveNextPatientId(allKnownPatients);
  };

  const populatePatientDetails = (matched: PatientRecord, updatePhone = true) => {
    setPatientId(matched.id || getNextSequentialPatientId(allKnownPatients));
    setPatientName(matched.name || '');
    if (updatePhone && matched.phone) setPhone(matched.phone);
    if (matched.addr || matched.address) setAddress(matched.addr || matched.address || '');
    if (matched.age) setAge(String(matched.age));
    if (matched.gender) setGender(matched.gender);
    if (matched.doc || matched.doctor) setDocSelect(matched.doc || matched.doctor || 'Self Prescribed / OTC');
    setIsPhoneDropdownOpen(false);
    setIsPatientIdDropdownOpen(false);
  };

  // Auto match patient by phone
  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPhone(val);
    setIsPhoneDropdownOpen(true);
    const cleaned = cleanPhoneNumber(val);

    if (cleaned.length >= 7) {
      const matched = registeredPatients.find(patient => cleanPhoneNumber(patient.phone) === cleaned);
      if (matched) populatePatientDetails(matched, false);
    }
  };

  // Auto match patient by Patient ID
  const handlePatientIdChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPatientId(val);
    setIsPatientIdDropdownOpen(true);

    if (val.trim().length >= 1) {
      const target = stripPatientIdPrefix(val).toLowerCase();
      const matched = registeredPatients.find(patient => stripPatientIdPrefix(patient.id).toLowerCase() === target);
      if (matched) populatePatientDetails(matched);
    }
  };

  // Clears the active draft after checkout and prepares it for the next
  // customer without changing the other open bill drafts.
  const resetBillingFields = (additionalPatients: PatientRecord[] = []) => {
    setCart([]);
    setPhone('');
    setPatientName('');
    setAge('');
    setAddress('');
    setDocSelect('Self Prescribed / OTC');
    setCustomDoc('');
    setPayMode('Cash');
    setCustomPayMode('');
    setPaidAmt('');
    setDiscountPercent(0);
    setReturnOfSaleId('');
    setReturnOfInvoiceNo('');
    refreshLocalPatientIdGuess(additionalPatients);
  };

  const captureActiveBill = (): POSBillDraft => ({
    id: activeBillId,
    cart,
    discountPercent,
    phone,
    patientId,
    autoFilledPatientId: autoFilledPatientIdRef.current,
    patientName,
    age,
    gender,
    address,
    docSelect,
    customDoc,
    billingMode,
    searchQuery,
    doctorGroupFilter,
    payMode,
    customPayMode,
    paidAmt,
    returnOfSaleId,
    returnOfInvoiceNo,
  });

  const applyBillDraft = (draft: POSBillDraft) => {
    setCart(draft.cart);
    setDiscountPercent(draft.discountPercent);
    setPhone(draft.phone);
    setPatientId(draft.patientId);
    autoFilledPatientIdRef.current = draft.autoFilledPatientId;
    setPatientName(draft.patientName);
    setAge(draft.age);
    setGender(draft.gender);
    setAddress(draft.address);
    setDocSelect(draft.docSelect);
    setCustomDoc(draft.customDoc);
    setBillingMode(draft.billingMode);
    setSearchQuery(draft.searchQuery);
    resetItemListScroll();
    setDoctorGroupFilter(draft.doctorGroupFilter);
    setPayMode(draft.payMode);
    setCustomPayMode(draft.customPayMode);
    setPaidAmt(draft.paidAmt);
    setReturnOfSaleId(draft.returnOfSaleId);
    setReturnOfInvoiceNo(draft.returnOfInvoiceNo);
    setIsPhoneDropdownOpen(false);
    setIsPatientIdDropdownOpen(false);
  };

  const handleSwitchBill = (id: number) => {
    if (isGeneratingBillRef.current || id === activeBillId) return;
    const nextDraft = billTabs.find(tab => tab.id === id);
    if (!nextDraft) return;

    const currentDraft = captureActiveBill();
    setBillTabs(prev => prev.map(tab => (tab.id === activeBillId ? currentDraft : tab)));
    applyBillDraft(nextDraft);
    setActiveBillId(id);
    setSelectedPreviousDueAmounts({});
    setLastGeneratedInvoice(null);
    setCheckoutSuccessMsg(null);
  };

  const handleCloseBill = (id: number) => {
    if (isGeneratingBillRef.current) return;
    const tabToClose = billTabs.find(tab => tab.id === id);
    if (!tabToClose) return;

    const closedIndex = billTabs.findIndex(tab => tab.id === id);
    const billNumber = closedIndex + 1;
    const draftToClose = id === activeBillId ? captureActiveBill() : tabToClose;
    if (
      hasBillDraftContent(draftToClose) &&
      !window.confirm(`Close Bill ${billNumber} and discard its items and entered bill details?`)
    ) {
      return;
    }

    const remainingTabs = billTabs.filter(tab => tab.id !== id);
    if (remainingTabs.length === 0) {
      const newDraft = createPOSBillDraft(
        nextBillIdRef.current++,
        getNextSequentialPatientId(allKnownPatients)
      );
      setBillTabs([newDraft]);
      applyBillDraft(newDraft);
      setActiveBillId(newDraft.id);
      setLastGeneratedInvoice(null);
      setCheckoutSuccessMsg(null);
      window.requestAnimationFrame(() => billTabButtonsRef.current.get(newDraft.id)?.focus());
      return;
    }

    setBillTabs(remainingTabs);
    if (id === activeBillId) {
      const nextActiveTab = remainingTabs[Math.max(0, closedIndex - 1)];
      applyBillDraft(nextActiveTab);
      setActiveBillId(nextActiveTab.id);
      setSelectedPreviousDueAmounts({});
      setLastGeneratedInvoice(null);
      setCheckoutSuccessMsg(null);
      window.requestAnimationFrame(() => billTabButtonsRef.current.get(nextActiveTab.id)?.focus());
      return;
    }

    window.requestAnimationFrame(() => billTabButtonsRef.current.get(activeBillId)?.focus());
  };

  const handleAddBillTab = () => {
    if (isGeneratingBillRef.current) return;
    setPOSView('billing');
    const id = nextBillIdRef.current++;
    const nextDraft = createPOSBillDraft(id, getNextSequentialPatientId(allKnownPatients));
    const currentDraft = captureActiveBill();
    setBillTabs(prev => [...prev.map(tab => (tab.id === activeBillId ? currentDraft : tab)), nextDraft]);
    applyBillDraft(nextDraft);
    setActiveBillId(id);
    setSelectedPreviousDueAmounts({});
    setLastGeneratedInvoice(null);
    setCheckoutSuccessMsg(null);
  };

  const handleLoadReturn = (sale: SalesRecord, returnItems: CartItem[]) => {
    const id = nextBillIdRef.current++;
    const patientIdFromSale = sale.patientId || getNextSequentialPatientId(allKnownPatients);
    const invoice = sale.inv || sale.invoiceNo || `INV-${sale.id}`;
    const returnDraft: POSBillDraft = {
      ...createPOSBillDraft(id, patientIdFromSale),
      cart: returnItems,
      phone: sale.phone && sale.phone !== 'N/A' ? sale.phone : '',
      patientId: patientIdFromSale,
      autoFilledPatientId: patientIdFromSale,
      patientName: sale.cust || sale.patient || sale.name || '',
      address: sale.address || '',
      returnOfSaleId: sale.id,
      returnOfInvoiceNo: invoice,
    };
    const currentDraft = captureActiveBill();
    setBillTabs(prev => [...prev.map(tab => (tab.id === activeBillId ? currentDraft : tab)), returnDraft]);
    applyBillDraft(returnDraft);
    setActiveBillId(id);
    setPOSView('billing');
    setLastGeneratedInvoice(null);
    setCheckoutSuccessMsg(null);
  };

  const handleBillTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (isGeneratingBillRef.current) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % billTabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + billTabs.length) % billTabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = billTabs.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    setPOSView('billing');
    const nextTab = billTabs[nextIndex];
    handleSwitchBill(nextTab.id);
    billTabButtonsRef.current.get(nextTab.id)?.focus();
  };

  // Robust Add Item to cart
  const handleAddToCart = (
    item: Medicine | LabTest,
    unitType: 'strip' | 'loose' | 'return',
    customQty?: number
  ): boolean => {
    const isLoose = unitType === 'loose';
    const isReturn = unitType === 'return';
    const tabs = 'tabsPerStrip' in item ? Number(item.tabsPerStrip) || 10 : 1;
    const baseMrp = Number(item.mrp) || 0;

    let unitPrice = baseMrp;
    let displayName = item.name;

    if (isLoose) {
      unitPrice = tabs > 0 ? Number((baseMrp / tabs).toFixed(2)) : baseMrp;
      displayName = item.name;
    } else if (isReturn) {
      displayName = `[RETURN] ${item.name}`;
    }

    const qty = customQty !== undefined ? customQty : 1;
    const signedQty = isReturn ? -Math.abs(qty) : qty;

    if (!isReturn && isStockTrackedMedicine(item)) {
      const stock = Number(item.stock);
      const requestedStock = isLoose ? qty / Math.max(1, tabs) : qty;
      const alreadyReserved = getMedicineStockUsage(cart, item.id);
      if (!Number.isFinite(stock) || stock <= 0 || alreadyReserved + requestedStock > stock + 0.000001) {
        const remaining = Math.max(0, (Number.isFinite(stock) ? stock : 0) - alreadyReserved);
        alert(
          stock <= 0
            ? `${item.name} is out of stock and cannot be added to the bill.`
            : `Insufficient stock for ${item.name}. Available: ${remaining.toFixed(3)} stock units.`
        );
        return false;
      }
    }

    // Check if matching item already exists in cart with same unitType
    const existingIndex = cart.findIndex(
      c =>
        (c.itemId === item.id || c.medicineId === item.id) &&
        c.unitType === (isLoose ? 'loose' : isReturn ? 'return' : 'strip') &&
        Boolean(c.isReturn) === isReturn
    );

    if (existingIndex >= 0 && !isLoose) {
      setCart(prev =>
        prev.map((c, idx) => {
          if (idx === existingIndex) {
            const nextQty = Number(c.qty || 1) + signedQty;
            return {
              ...c,
              qty: nextQty,
              quantity: nextQty,
              totalPrice: Number((nextQty * c.price).toFixed(2)),
            };
          }
          return c;
        })
      );
    } else {
      const newItem: CartItem = {
        cartId: `${item.id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        id: item.id,
        itemId: item.id,
        medicineId: item.id,
        name: displayName,
        batch: 'batch' in item ? item.batch : 'LAB-01',
        expiry: 'expiry' in item ? item.expiry : '2027-12',
        qty: signedQty,
        quantity: signedQty,
        unitType: isLoose ? 'loose' : isReturn ? 'return' : 'strip',
        price: unitPrice,
        unitPrice: unitPrice,
        mrp: baseMrp,
        tabsPerStrip: tabs,
        rack: item.rack,
        gst: 'gst' in item ? Number(item.gst) || 0 : 0,
        hsn: 'hsn' in item ? item.hsn : undefined,
        totalPrice: Number((signedQty * unitPrice).toFixed(2)),
      };

      setCart(prev => [...prev, newItem]);
    }
    return true;
  };

  // Barcode scan (hardware USB scanner + camera) → find matching medicine/lab test and add to cart
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  // Generate/print a barcode for a stock item right from the billing counter
  // (previously only reachable via the Inventory tab) — reuses the same
  // BarcodeModal + EAN-13 generator as InventoryTab. Only items actually
  // backed by `medicines` (real stock rows) can get one; the separate
  // hardcoded `labTests` demo list has no persisted record to attach it to.
  // Stores just the id and re-derives the live item from `medicines` on
  // every render, so a freshly-generated barcode shows immediately instead
  // of leaving the modal stuck on "No barcode assigned yet."
  const [barcodeTargetId, setBarcodeTargetId] = useState<string | null>(null);
  const barcodeTarget = barcodeTargetId ? medicinesById.get(barcodeTargetId) || null : null;

  const handleBarcodeScan = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    const match: Medicine | LabTest | undefined =
      medicines.find(m => m.barcode === trimmed) || labTests.find(t => t.barcode === trimmed);
    if (match) {
      const added = handleAddToCart(match, 'strip', 1);
      setScanFeedback(added
        ? { ok: true, msg: `Added: ${match.name}` }
        : { ok: false, msg: `${match.name} could not be added because stock is unavailable.` });
    } else {
      handleSearchQueryChange(trimmed);
      setScanFeedback({ ok: false, msg: `No item found for barcode ${trimmed} — showing search instead` });
    }
    setShowCameraScanner(false);
    window.setTimeout(() => setScanFeedback(null), 3500);
  };

  // Hardware USB scanner acts as a fast keyboard — listen while POS is mounted
  useBarcodeScanner({ onScan: handleBarcodeScan, enabled: true });

  // Quantity modification handlers
  const handleUpdateQty = (cartId: string, newQty: number) => {
    if (newQty <= 0) {
      handleRemoveItem(cartId);
      return;
    }
    const currentItem = cart.find(item => item.cartId === cartId);
    const medicineId = currentItem?.itemId || currentItem?.medicineId || currentItem?.id;
    const medicine = medicineId ? medicinesById.get(medicineId) : undefined;
    if (
      currentItem &&
      medicine &&
      !currentItem.isReturn &&
      currentItem.unitType !== 'return' &&
      isStockTrackedMedicine(medicine)
    ) {
      const stock = Number(medicine.stock);
      const requestedStock =
        currentItem.unitType === 'loose'
          ? Math.abs(newQty) / Math.max(1, Number(currentItem.tabsPerStrip) || 1)
          : Math.abs(newQty);
      const otherReserved = getMedicineStockUsage(cart, medicine.id, cartId);
      const availableStock = Number.isFinite(stock) ? Math.max(0, stock) : 0;
      if (
        requestedStock > getCartStockUsage(currentItem) &&
        otherReserved + requestedStock > availableStock + 0.000001
      ) {
        alert(`Insufficient stock for ${medicine.name}. Available: ${Math.max(0, availableStock - otherReserved).toFixed(3)} stock units.`);
        return;
      }
    }
    setCart(prev =>
      prev.map(c => {
        if (c.cartId !== cartId) return c;
        const absoluteQty =
          c.isReturn && Number.isFinite(c.returnableQty)
            ? Math.min(Math.abs(newQty), Math.max(0, c.returnableQty || 0))
            : Math.abs(newQty);
        const qty = c.isReturn || c.unitType === 'return' ? -absoluteQty : absoluteQty;
        return {
          ...c,
          qty,
          quantity: qty,
          totalPrice: Number((qty * c.price).toFixed(2)),
        };
      })
    );
  };

  const handleRemoveItem = (cartId: string) => {
    setCart(prev => prev.filter(c => c.cartId !== cartId));
  };

  // Prompt for loose units
  const handlePromptLoose = (med: Medicine) => {
    const tabs = med.tabsPerStrip || 10;
    const input = window.prompt(`How many loose units for ${med.name}? (Units per pack: ${tabs})`, '2');
    if (!input) return;
    const count = parseInt(input, 10);
    if (!isNaN(count) && count > 0) {
      handleAddToCart(med, 'loose', count);
    }
  };

  // 100% Robust Cart & Totals Calculations
  const subtotal = cart.reduce((sum, item) => {
    const itemPrice = Number(item.price ?? item.mrp ?? 0);
    const itemQty = Number(item.qty ?? item.quantity ?? 1);
    const lineTotal = itemPrice * itemQty;
    return sum + (returnOfSaleId ? Number(lineTotal.toFixed(2)) : lineTotal);
  }, 0);

  const safeDiscountPercent = Math.min(100, Math.max(0, Number(discountPercent) || 0));
  const discountBase = returnOfSaleId
    ? cart.reduce((sum, item) => item.isReturn
      ? sum
      : sum + Number((Number(item.price ?? item.mrp ?? 0) * Number(item.qty ?? item.quantity ?? 1)).toFixed(2)), 0)
    : subtotal;
  const discountAmount = Number(((discountBase * safeDiscountPercent) / 100).toFixed(2));
  const unroundedGrandTotal = Number((subtotal - discountAmount).toFixed(2));
  const roundedSaleTotal = returnOfSaleId
    ? { amount: unroundedGrandTotal, roundOffAmount: 0 }
    : roundCurrencyAmountToWholeUnit(unroundedGrandTotal, invoiceConfig.currency);
  const grandTotal = roundedSaleTotal.amount;
  const roundOffAmount = roundedSaleTotal.roundOffAmount;

  // Effective Paid & Due calculation
  const isRefundTotal = grandTotal < -0.005;
  const resolvedPayMode =
    isRefundTotal && ['Due', 'Partial', 'PartialOnline'].includes(payMode) ? 'Cash' : payMode;
  const settlementSign = grandTotal < 0 ? -1 : 1;
  const totalToSettle = Math.abs(grandTotal);
  const paidMagnitude =
    paidAmt === '' || (isRefundTotal && resolvedPayMode !== payMode)
      ? resolvedPayMode === 'Due'
        ? 0
        : totalToSettle
      : Math.min(totalToSettle, Math.max(0, Number(paidAmt) || 0));
  const effectivePaid = Number((settlementSign * paidMagnitude).toFixed(2));
  const effectiveDue = Number((grandTotal - effectivePaid).toFixed(2));
  const selectedPreviousDueAllocations: DuePaymentAllocation[] = Object.keys(selectedPreviousDueAmounts)
    .filter(id => selectedPreviousDueAmounts[id] > 0)
    .map(id => {
      const rawAmount = Number(selectedPreviousDueAmounts[id].toFixed(2));
      if (id === 'legacy') return { kind: 'legacy', amount: rawAmount };
      return {
        kind: 'invoice',
        invoiceId: id,
        ...roundCurrencyAmountToWholeUnit(rawAmount, invoiceConfig.currency),
      };
    });
  const previousDuePaymentTotal = Number(
    selectedPreviousDueAllocations.reduce((sum, allocation) => sum + allocation.amount, 0).toFixed(2)
  );
  const previousDueBalanceReduction = Number(
    selectedPreviousDueAllocations
      .reduce((sum, allocation) => sum + allocation.amount - (allocation.roundOffAmount || 0), 0)
      .toFixed(2)
  );
  const previousDueRoundOffTotal = Number(
    selectedPreviousDueAllocations.reduce((sum, allocation) => sum + (allocation.roundOffAmount || 0), 0).toFixed(2)
  );
  const checkoutCollectionTotal = Number((Math.abs(effectivePaid) + previousDuePaymentTotal).toFixed(2));

  const handlePayModeChange = (mode: string) => {
    setPayMode(mode);
    if (mode === 'Cash' || mode === 'PhonePe' || mode === 'Card') {
      setPaidAmt(Math.abs(grandTotal));
    } else if (mode === 'Due') {
      setPaidAmt(0);
    } else if (mode === 'Partial' || mode === 'PartialOnline') {
      setPaidAmt(Number((Math.abs(grandTotal) / 2).toFixed(2)));
    }
  };

  const handleOpenBillPreview = () => {
    if (cart.length === 0) {
      alert('Your cart is empty. Please add medicines or lab tests before reviewing the bill.');
      return;
    }
    setIsBillPreviewOpen(true);
  };

  // GENERATE BILL & PRINT PDF
  const handleGenerateBill = async () => {
    if (cart.length === 0) {
      alert('Your cart is empty. Please add medicines or lab tests before generating a bill.');
      return;
    }
    const cartMedicineIds = cart
      .map(item => item.itemId || item.medicineId || item.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const stockConflicts = Array.from(new Set<string>(cartMedicineIds)).filter(id => {
      const medicine = medicinesById.get(id);
      if (!medicine || !isStockTrackedMedicine(medicine)) return false;
      const stock = Number(medicine.stock);
      return getMedicineStockUsage(cart, id) > (Number.isFinite(stock) ? Math.max(0, stock) : 0) + 0.000001;
    });
    if (stockConflicts.length > 0) {
      const medicine = medicinesById.get(stockConflicts[0]);
      alert(`${medicine?.name || 'A medicine'} no longer has enough stock for this bill. Update the cart quantity before checkout.`);
      return;
    }
    if (returnOfSaleId && !cart.some(item => item.isReturn)) {
      alert('A return bill must include at least one item from the original invoice.');
      return;
    }
    if (!returnOfSaleId && cart.some(item => item.isReturn)) {
      alert('Select the original invoice from Returns before checking out returned items.');
      return;
    }
    if (effectiveDue > 0.005 && !setPatientsDue) {
      alert('This staff account needs Due Khata permission to generate a bill with an outstanding balance. Ask an admin to enable Due Khata or collect payment in full.');
      return;
    }

    // The field is still on our own auto-guess (never edited, never matched
    // to an existing patient by phone/ID lookup) and doesn't already belong
    // to a known patient — reserve the real, collision-safe ID now, right
    // before it's actually persisted.
    let confirmedPatientId = stripPatientIdPrefix(patientId);
    const isUnconfirmedGuess = !returnOfSaleId && patientId === autoFilledPatientIdRef.current;
    const target = confirmedPatientId.toLowerCase();
    const alreadyKnownPatient =
      patients.some(p => stripPatientIdPrefix(p.id).toLowerCase() === target) ||
      patientsDue.some(p => stripPatientIdPrefix(p.id).toLowerCase() === target);
    if (isUnconfirmedGuess && !alreadyKnownPatient) {
      isGeneratingBillRef.current = true;
      setIsGeneratingBill(true);
      try {
        confirmedPatientId = await reserveConfirmedPatientId();
      } finally {
        isGeneratingBillRef.current = false;
        setIsGeneratingBill(false);
      }
      setPatientId(confirmedPatientId);
      autoFilledPatientIdRef.current = confirmedPatientId;
    }
    const patientIdForBill = confirmedPatientId;
    // New patient profiles are saved asynchronously later in checkout.
    // Only attach a sales FK when the patient already exists in the master
    // patient list; sales_history.patient_id is nullable for walk-in sales.
    const salePatientId = patients.find(
      patient => stripPatientIdPrefix(patient.id).toLowerCase() === patientIdForBill.toLowerCase()
    )?.id;
    const patientRefForBill = activePatientRef || patientIdForBill;

    const finalDocName = docSelect === 'CUSTOM' ? customDoc.trim() || 'Other Doctor' : docSelect;
    const selectedPayMode = resolvedPayMode === 'CUSTOM' ? customPayMode.trim() || 'Other' : resolvedPayMode;
    const finalPayMode = returnOfSaleId
      ? grandTotal < -0.005
        ? `Refund - ${selectedPayMode}`
        : grandTotal > 0.005
          ? `Exchange - ${selectedPayMode}`
          : 'Exchange - Settled'
      : selectedPayMode;
    if (selectedPreviousDueAllocations.length > 0 && (returnOfSaleId || isRefundTotal || selectedPayMode === 'Due')) {
      alert('Select a cash, UPI, card, or custom payment method to settle previous due bills.');
      return;
    }
    const previousDuePaymentMethod = selectedPayMode === 'Partial'
      ? 'Cash'
      : selectedPayMode === 'PartialOnline'
        ? 'PhonePe'
        : selectedPayMode;
    const dateStr = getTodayISODate();
    let invNumber = `INV-${dateStr.replace(/-/g, '').slice(2)}-${String(Math.floor(100 + Math.random() * 900))}`;

    const formattedAgeGender = `${age ? age + ' Yrs' : '--'} / ${gender}`;

    // Itemized invoice lines
    const invoiceItems = cart.map(getBilledInvoiceItem);

    const invoiceData: InvoicePrintData = {
      invNo: invNumber,
      date: dateStr,
      patientId: patientIdForBill || '1',
      patientName: patientName.trim() || 'Counter Customer',
      phone: phone.trim() || 'N/A',
      ageGender: formattedAgeGender,
      address: address.trim() || 'Local Counter',
      doctor: finalDocName,
      items: invoiceItems,
      subtotal: Number(subtotal.toFixed(2)),
      discountAmount,
      discountPercent: safeDiscountPercent,
      grandTotal: Number(grandTotal.toFixed(2)),
      roundOffAmount,
      paidAmount: Number(effectivePaid.toFixed(2)),
      dueAmount: Number(effectiveDue.toFixed(2)),
      paymentMode: finalPayMode,
      returnOfInvoiceNo: returnOfSaleId ? returnOfInvoiceNo : undefined,
    };

    const newSaleRecord: SalesRecord = {
      id: `S-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      inv: invNumber,
      invoiceNo: invNumber,
      date: dateStr,
      name: cart.map(c => `${c.isReturn ? '[RETURN] ' : ''}${c.name} (${getBilledQuantity(c)} ${getBilledUnitName(c)})`).join(', '),
      cust: patientName.trim() || 'Counter Customer',
      patient: patientName.trim() || 'Counter Customer',
      patientId: salePatientId,
      patientRef: patientRefForBill || undefined,
      phone: phone.trim() || 'N/A',
      returnOfSaleId: returnOfSaleId || undefined,
      returnOfInvoiceNo: returnOfSaleId ? returnOfInvoiceNo : undefined,
      items: cart.map(c => `${c.isReturn ? '[RETURN] ' : ''}${c.name} (x${getBilledQuantity(c)} ${getBilledUnitName(c)})`).join(', '),
      qty: `${cart.reduce((sum, item) => sum + Math.abs(getBilledQuantity(item)), 0)} Units`,
      amt: grandTotal,
      total: grandTotal,
      mode: finalPayMode,
      itemsDetail: invoiceItems,
      subtotal: Number(subtotal.toFixed(2)),
      discountAmount,
      discountPercent: safeDiscountPercent,
      doctor: finalDocName,
      address: address.trim() || 'Local Counter',
      ageGender: formattedAgeGender,
      paidAmount: Number(effectivePaid.toFixed(2)),
      dueAmount: Number(effectiveDue.toFixed(2)),
    };
    const newPatientTotalDue = Number(Math.max(
      0,
      (dueBillsSummary?.totalOutstanding ?? 0) + effectiveDue - previousDueBalanceReduction
    ).toFixed(2));
    const newPatientProfile: PatientRecord | undefined =
      !returnOfSaleId &&
      !salePatientId &&
      (patientName.trim() || phone.trim() || !alreadyKnownPatient)
        ? {
            id: patientRefForBill || patientIdForBill,
            name: patientName.trim() || 'Counter Customer',
            phone: phone.trim() || 'N/A',
            age: age.trim() || '30',
            gender,
            ageGender: formattedAgeGender,
            addr: address.trim() || 'Local Area',
            address: address.trim() || 'Local Area',
            doc: finalDocName,
            doctor: finalDocName,
            reason: effectiveDue > 0 ? `Bill #${invNumber} Pending Dues` : 'Regular Counter Purchase',
            totalDue: newPatientTotalDue,
            dueAmount: newPatientTotalDue,
            lastDate: dateStr,
            lastVisitDate: dateStr,
            totalVisits: 1,
            purchaseHistory: [
              {
                date: dateStr,
                items: cart.map(item => `${item.name} (${getBilledQuantity(item)} ${getBilledUnitName(item)})`).join(', '),
                amount: grandTotal,
              },
            ],
          }
        : undefined;

    if (createSale) {
      if (!setSalesHistoryRaw) {
        alert('Checkout is unavailable because the local sales register is not configured.');
        return;
      }
      isGeneratingBillRef.current = true;
      setIsGeneratingBill(true);
      try {
        const savedSale = await createSale(
          newSaleRecord,
          selectedPreviousDueAllocations.length > 0
            ? { method: previousDuePaymentMethod, allocations: selectedPreviousDueAllocations }
            : undefined,
          newPatientProfile
        );
        invNumber = savedSale.inv || savedSale.invoiceNo || invNumber;
        invoiceData.invNo = invNumber;
        newSaleRecord.inv = invNumber;
        newSaleRecord.invoiceNo = invNumber;
        if (newPatientProfile) {
          newPatientProfile.reason = effectiveDue > 0
            ? `Bill #${invNumber} Pending Dues`
            : 'Regular Counter Purchase';
        }
        if (newPatientProfile && savedSale.patientProfileCreated) {
          setPatientsRaw?.(previous => [newPatientProfile, ...previous.filter(patient => patient.id !== newPatientProfile.id)]);
        }
        if (selectedPreviousDueAllocations.length > 0) {
          invoiceData.previousDuePayments = selectedPreviousDueAllocations.map(allocation => {
            const applied = savedSale.duePayment?.allocations.find(
              result => result.kind === allocation.kind &&
                (result.kind === 'legacy' || result.invoiceId === allocation.invoiceId)
            );
            const invoice = allocation.kind === 'invoice'
              ? dueBillsSummary?.invoices.find(item => item.id === allocation.invoiceId)
              : undefined;
            return {
              kind: allocation.kind,
              paymentBillNo: applied?.billNo,
              invoiceNo: allocation.kind === 'legacy'
                ? 'Unallocated opening balance'
                : invoice?.invoiceNo || 'Previous invoice',
              date: invoice?.date,
              items: invoice?.items || [],
              subtotal: invoice?.subtotal ?? invoice?.invoiceTotal ?? allocation.amount,
              discountAmount: invoice?.discountAmount ?? 0,
              invoiceTotal: invoice?.invoiceTotal ?? dueBillsSummary?.legacyBalance ?? allocation.amount,
              originalPaidAmount: invoice
                ? Math.max(0, invoice.invoiceTotal - invoice.originalAmount)
                : 0,
              originalDueAmount: invoice?.originalAmount ??
                dueBillsSummary?.legacyBalance ?? allocation.amount,
              amountPaid: applied?.amount ?? allocation.amount,
              roundOffAmount: applied?.roundOffAmount ?? allocation.roundOffAmount ?? 0,
              remainingAmount: applied?.remainingAmount ??
                Math.max(
                  0,
                  (invoice?.remainingAmount ?? dueBillsSummary?.legacyBalance ?? 0) -
                    allocation.amount +
                    (applied?.roundOffAmount ?? allocation.roundOffAmount ?? 0)
                ),
            };
          });
        }
        setSalesHistoryRaw(previous => [savedSale, ...previous.filter(sale => sale.id !== savedSale.id)]);
      } catch (error) {
        alert(`Could not save this bill or selected due payments. No stock or register changes were made. ${error instanceof Error ? error.message : ''}`);
        return;
      } finally {
        isGeneratingBillRef.current = false;
        setIsGeneratingBill(false);
      }
    } else if (returnOfSaleId || selectedPreviousDueAllocations.length > 0 || !setSalesHistory) {
      alert('Checkout is unavailable because the server connection is not configured.');
      return;
    } else {
      setSalesHistory(prev => [newSaleRecord, ...prev]);
    }

    // 1. Deduct Stock from medicines
    if (setMedicines) {
      setMedicines(prev =>
        prev.map(med => {
          // If lab test with no physical stock tracking, do not reduce physical stock count
          if (med.isLabTest && !med.trackStock) {
            return med;
          }

          const cartMatches = cart.filter(c => c.itemId === med.id || c.medicineId === med.id);
          if (cartMatches.length === 0) return med;

          let stockReduction = 0;
          cartMatches.forEach(c => {
            if (c.isReturn) {
              const tabs = Math.max(1, Number(c.tabsPerStrip) || Number(med.tabsPerStrip) || 1);
              stockReduction -= Math.abs(c.qty) / tabs;
            } else if (c.unitType === 'strip') {
              stockReduction += c.qty;
            } else if (c.unitType === 'loose') {
              const tabs = med.tabsPerStrip || 10;
              stockReduction += (c.qty / tabs);
            } else if (c.unitType === 'return') {
              stockReduction -= Math.abs(c.qty);
            }
          });

          return {
            ...med,
            stock: Math.max(0, Math.round((med.stock - stockReduction) * 1000) / 1000),
          };
        })
      );
    }

    // 3. Update Daily Register
    if (setDailyRegister && dailyRegister) {
      const normalizedPayMode = (selectedPreviousDueAllocations.length > 0
        ? previousDuePaymentMethod
        : finalPayMode).toLowerCase();
      const isCashSettlement = normalizedPayMode.includes('cash');
      const isUpiSettlement =
        normalizedPayMode.includes('phonepe') ||
        normalizedPayMode.includes('upi') ||
        normalizedPayMode.includes('online');
      const isCardSettlement = normalizedPayMode.includes('card');
      setDailyRegister(prev => ({
        ...prev,
        todaySell: Number((prev.todaySell + effectivePaid + previousDuePaymentTotal).toFixed(2)),
        totalSales: Number(((prev.totalSales || 0) + grandTotal).toFixed(2)),
        cashSales: isCashSettlement
          ? Number(((prev.cashSales || 0) + effectivePaid + previousDuePaymentTotal).toFixed(2))
          : prev.cashSales || 0,
        phonePe: isUpiSettlement
          ? Number(((prev.phonePe || 0) + effectivePaid + previousDuePaymentTotal).toFixed(2))
          : prev.phonePe || 0,
        upiSales: isUpiSettlement
          ? Number(((prev.upiSales || 0) + effectivePaid + previousDuePaymentTotal).toFixed(2))
          : prev.upiSales || 0,
        cardSales: isCardSettlement
          ? Number(((prev.cardSales || 0) + effectivePaid + previousDuePaymentTotal).toFixed(2))
          : prev.cardSales || 0,
      }));
    }

    // Keep the aggregate Due-Khata row in step with the invoice-level ledger.
    const dueBalanceChange = Number((effectiveDue - previousDueBalanceReduction).toFixed(2));
    const updatePatientsDue = createSale ? setPatientsDueRaw : setPatientsDue;
    if (Math.abs(dueBalanceChange) > 0.005 && updatePatientsDue) {
      updatePatientsDue(prev => {
        const existingIdx = prev.findIndex(p => stripPatientIdPrefix(p.id) === patientIdForBill || (p.phone && p.phone === phone));
        if (existingIdx >= 0) {
          const updated = [...prev];
          const cur = updated[existingIdx];
          const newDue = Math.max(0, (cur.dueAmount || cur.totalDue || 0) + dueBalanceChange);
          if (newDue <= 0.005) return updated.filter((_, index) => index !== existingIdx);
          updated[existingIdx] = {
            ...cur,
            totalDue: newDue,
            dueAmount: newDue,
            lastDate: dateStr,
            lastVisitDate: dateStr,
            totalVisits: (cur.totalVisits || 1) + 1,
            reason: `Bill #${invNumber} Pending Dues`,
          };
          return updated;
        } else if (dueBalanceChange > 0) {
          const newDuePatient: PatientRecord = {
            id: patientIdForBill || String(Date.now()),
            name: patientName.trim() || 'Counter Customer',
            phone: phone.trim() || 'N/A',
            age: age.trim() || '30',
            gender,
            ageGender: formattedAgeGender,
            addr: address.trim() || 'Local Area',
            address: address.trim() || 'Local Area',
            doc: finalDocName,
            doctor: finalDocName,
            reason: `Bill #${invNumber} Pending Dues`,
            totalDue: dueBalanceChange,
            dueAmount: dueBalanceChange,
            lastDate: dateStr,
            lastVisitDate: dateStr,
            totalVisits: 1,
          };
          return [newDuePatient, ...prev];
        }
        return prev;
      });
    }

    // 5. Update Master Patient Database with visit & purchase history
    if (
      !returnOfSaleId &&
      setPatients &&
      (patientName.trim() || phone.trim() || newPatientProfile) &&
      (!newPatientProfile || !createSale)
    ) {
      setPatients(prev => {
        const existingIdx = prev.findIndex(
          p => stripPatientIdPrefix(p.id).toLowerCase() === (patientIdForBill || '').toLowerCase() || (p.phone && p.phone === phone)
        );
        if (existingIdx >= 0) {
          const updated = [...prev];
          const cur = updated[existingIdx];
          const newDue = Math.max(0, (cur.totalDue || 0) + dueBalanceChange);
          updated[existingIdx] = {
            ...cur,
            name: patientName.trim() || cur.name,
            phone: phone.trim() || cur.phone,
            age: age.trim() ? age.trim() : cur.age,
            gender: gender || cur.gender,
            ageGender: formattedAgeGender,
            addr: address.trim() || cur.addr,
            address: address.trim() || cur.address,
            doc: finalDocName || cur.doc,
            doctor: finalDocName || cur.doctor,
            totalDue: newDue,
            dueAmount: newDue,
            lastDate: dateStr,
            lastVisitDate: dateStr,
            totalVisits: (cur.totalVisits || 1) + 1,
            purchaseHistory: [
              {
                date: dateStr,
                items: cart.map(c => `${c.name} (${getBilledQuantity(c)} ${getBilledUnitName(c)})`).join(', '),
                amount: grandTotal,
              },
              ...(cur.purchaseHistory || []),
            ],
          };
          return updated;
        } else {
          const newPatientRec: PatientRecord = {
            id: patientIdForBill || String(Date.now()),
            name: patientName.trim() || 'Counter Customer',
            phone: phone.trim() || 'N/A',
            age: age.trim() ? age.trim() : '30',
            gender,
            ageGender: formattedAgeGender,
            addr: address.trim() || 'Local Area',
            address: address.trim() || 'Local Area',
            doc: finalDocName,
            doctor: finalDocName,
            reason: effectiveDue > 0 ? `Bill #${invNumber} Pending Dues` : 'Regular Counter Purchase',
            totalDue: Math.max(0, dueBalanceChange),
            dueAmount: Math.max(0, dueBalanceChange),
            lastDate: dateStr,
            lastVisitDate: dateStr,
            totalVisits: 1,
            purchaseHistory: [
              {
                date: dateStr,
                items: cart.map(c => `${c.name} (${getBilledQuantity(c)} ${getBilledUnitName(c)})`).join(', '),
                amount: grandTotal,
              },
            ],
          };
          return [newPatientRec, ...prev];
        }
      });
    }

    // Save active invoice state and trigger PDF Print Modal
    setLastGeneratedInvoice(invoiceData);
    setCheckoutSuccessMsg(
      `${returnOfSaleId ? 'Return/exchange' : 'Invoice'} #${invNumber} generated successfully for ${currencySymbol} ${Math.abs(grandTotal).toFixed(2)}!${previousDuePaymentTotal > 0 ? ` Previous dues paid: ${currencySymbol}${previousDuePaymentTotal.toFixed(2)}.` : ''}`
    );
    setSelectedPreviousDueAmounts({});

    // Launch PDF Print Modal
    onPrintInvoice(invoiceData);
    setIsBillPreviewOpen(false);

    // The completed bill is captured above, so this draft can reset for the
    // next customer without affecting the other open bills.
    resetBillingFields(newPatientProfile ? [newPatientProfile] : []);
  };

  // Instant WhatsApp Bill Share
  const handleSendWhatsAppBill = () => {
    if (!phone || phone.length < 7) {
      alert('Please enter patient mobile number to send WhatsApp invoice!');
      return;
    }
    const formatted = formatWhatsAppPhone(phone);
    if (!formatted || formatted.length < 10) {
      alert('Please enter a valid 10-digit mobile number!');
      return;
    }

    const itemsSummary = cart.map(c => {
      const qty = getBilledQuantity(c);
      const price = getBilledUnitPrice(c);
      const lineTotal = Number((qty * price).toFixed(2));
      const unitRate = formatInvoiceItemRate({ name: c.name, qty, price, total: lineTotal });
      return `• ${c.isReturn ? 'RETURN: ' : ''}${c.name} × ${qty} ${getBilledUnitName(c)} @ ${currencySymbol}${unitRate} = ${currencySymbol}${lineTotal.toFixed(2)}`;
    }).join('\n');
    const balanceLabel = effectiveDue < -0.005 ? 'REFUND BALANCE' : 'DUE BALANCE';
    const totalLabel = isRefundTotal ? 'REFUND TO PATIENT' : returnOfSaleId ? 'EXCHANGE BALANCE' : 'GRAND TOTAL';
    const messageTitle = resolveInvoiceHeading(invoiceConfig, Boolean(returnOfSaleId));
    const invoiceTerms = resolveInvoiceTerms(invoiceConfig);
    const waGroupLink = resolveWhatsAppGroupLink(invoiceConfig);
    const paymentLabel = isRefundTotal ? 'REFUNDED' : 'PAID';
    const roundOffSummary = Math.abs(roundOffAmount) > 0.005
      ? `*Round Off:* ${roundOffAmount > 0 ? '+' : ''}${currencySymbol}${roundOffAmount.toFixed(2)}\n`
      : '';
    const msg = `${messageTitle ? `*${messageTitle}*\n` : ''}*${invoiceConfig.name}*\n${invoiceConfig.addr}\nPh: ${invoiceConfig.phone}\n${invoiceConfig.dl ? `DL: ${invoiceConfig.dl}\n` : ''}${invoiceConfig.gst ? `GSTIN: ${invoiceConfig.gst}\n` : ''}${returnOfSaleId ? `\n*Original invoice:* ${returnOfInvoiceNo}\n` : '\n'}----------------------------------\n*Patient:* ${patientName || 'Customer'} (ID: ${formatPatientId(patientId)})\n*Doctor:* ${docSelect === 'CUSTOM' ? customDoc : docSelect}\n*Date:* ${new Date().toISOString().slice(0, 10)}\n----------------------------------\n*ITEMS:*\n${itemsSummary}\n----------------------------------\n*Sub-Total:* ${currencySymbol}${subtotal.toFixed(2)}\n*Discount:* -${currencySymbol}${discountAmount.toFixed(2)}\n${roundOffSummary}*${totalLabel}:* ${currencySymbol}${Math.abs(grandTotal).toFixed(2)}\n*${paymentLabel} (${resolvedPayMode}):* ${currencySymbol}${Math.abs(effectivePaid).toFixed(2)}\n${Math.abs(effectiveDue) > 0.005 ? `*${balanceLabel}:* ${currencySymbol}${Math.abs(effectiveDue).toFixed(2)}\n` : ''}\n${invoiceTerms ? `${invoiceTerms}\n\n` : ''}${waGroupLink ? `Join WhatsApp Updates: ${waGroupLink}\n` : ''}_Thank you for choosing ${invoiceConfig.name}!_`;

    const url = `https://api.whatsapp.com/send?phone=${formatted}&text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  const handleSendWhatsAppInvite = () => {
    if (!phone) {
      alert('Please enter patient mobile number first!');
      return;
    }
    const formatted = formatWhatsAppPhone(phone);
    if (!formatted || formatted.length < 10) {
      alert('Please enter a valid 10-digit phone number!');
      return;
    }
    const waGroupLink = resolveWhatsAppGroupLink(invoiceConfig);
    if (!waGroupLink) return;
    const msg = `Hello ${patientName || 'Customer'},\nJoin our official WhatsApp channel for health updates, doctor schedules, and medicine discounts at ${invoiceConfig.name}:\n${waGroupLink}\nThank you for choosing us!`;
    const url = `https://api.whatsapp.com/send?phone=${formatted}&text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  const triggerAIFinder = (q?: string) => {
    if (onOpenAIFinderWithQuery) {
      onOpenAIFinderWithQuery(q || searchQuery);
    } else if (onOpenAIFinder) {
      onOpenAIFinder(q || searchQuery);
    }
  };

  // Filter items list
  const labStockItems = useMemo(
    () => medicines.filter(m => m.isLabTest || m.itemType === 'lab_test'),
    [medicines]
  );
  const currentList = useMemo(
    () => (billingMode === 'med' ? medicines : [...labTests, ...labStockItems]),
    [billingMode, medicines, labTests, labStockItems]
  );
  // Real doctor-specific groups actually present in stock — never a
  // hardcoded demo name. "General" is the default/unassigned bucket, not a
  // doctor group, so it's excluded from this filter's own options.
  const availableDoctorGroups = useMemo(
    () =>
      Array.from(new Set(medicines.map(m => m.group).filter((g): g is string => !!g && g !== 'General'))).sort(),
    [medicines]
  );
  const searchableItems = useMemo(
    () =>
      currentList.map(item => ({
        item,
        name: item.name.toLowerCase(),
        salt: item.salt?.toLowerCase() ?? '',
        company: item.company?.toLowerCase() ?? '',
      })),
    [currentList]
  );
  const filteredItems = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return searchableItems
      .filter(({ item, name, salt, company }) => {
        const matchQuery = name.includes(q) || salt.includes(q) || company.includes(q);
        const matchDoctorGroup =
          doctorGroupFilter === 'all' ||
          ('group' in item && item.group === doctorGroupFilter);
        return matchQuery && matchDoctorGroup;
      })
      .map(({ item }) => item);
  }, [doctorGroupFilter, searchQuery, searchableItems]);

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (filteredItems.length === 0) return;
      event.preventDefault();

      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex =
        activeItemIndex < 0
          ? direction > 0 ? 0 : filteredItems.length - 1
          : Math.min(filteredItems.length - 1, Math.max(0, activeItemIndex + direction));
      setActiveItemIndex(nextIndex);

      const list = itemListRef.current;
      if (list) {
        const rowTop = nextIndex * POS_ITEM_ROW_HEIGHT;
        const visibleTop = Math.max(0, list.scrollTop - POS_ITEM_LIST_HEADER_HEIGHT);
        const visibleHeight = Math.max(0, list.clientHeight - POS_ITEM_LIST_HEADER_HEIGHT);
        if (rowTop < visibleTop) {
          list.scrollTop = rowTop + POS_ITEM_LIST_HEADER_HEIGHT;
        } else if (rowTop + POS_ITEM_ROW_HEIGHT > visibleTop + visibleHeight) {
          list.scrollTop =
            rowTop + POS_ITEM_LIST_HEADER_HEIGHT - visibleHeight + POS_ITEM_ROW_HEIGHT;
        }
      }
      return;
    }

    if (event.key === 'Enter' && activeItemIndex >= 0 && activeItemIndex < filteredItems.length) {
      event.preventDefault();
      handleAddToCart(filteredItems[activeItemIndex], 'strip', 1);
    }
  };

  const focusSearchOnItem = (index: number) => {
    setActiveItemIndex(index);
    searchInputRef.current?.focus();
  };

  useEffect(() => {
    const handlePOSShortcut = (event: KeyboardEvent) => {
      if (
        event.key !== 'F2' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        posView !== 'billing' ||
        isGeneratingBill ||
        isBillPreviewOpen ||
        showCameraScanner ||
        barcodeTarget
      ) {
        return;
      }

      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };

    window.addEventListener('keydown', handlePOSShortcut);
    return () => window.removeEventListener('keydown', handlePOSShortcut);
  }, [barcodeTarget, isBillPreviewOpen, isGeneratingBill, posView, showCameraScanner]);

  const itemListContentScrollTop = Math.max(0, itemListScrollTop - POS_ITEM_LIST_HEADER_HEIGHT);
  const firstItemIndex = Math.max(
    0,
    Math.floor(itemListContentScrollTop / POS_ITEM_ROW_HEIGHT) - POS_ITEM_LIST_OVERSCAN
  );
  const lastItemIndex = Math.min(filteredItems.length, firstItemIndex + POS_ITEM_LIST_VISIBLE_COUNT);
  const visibleItems = filteredItems.slice(firstItemIndex, lastItemIndex);
  const topSpacerHeight = firstItemIndex * POS_ITEM_ROW_HEIGHT;
  const bottomSpacerHeight = (filteredItems.length - lastItemIndex) * POS_ITEM_ROW_HEIGHT;

  const billNavigation = (
    <div className="flex items-center gap-2 min-w-0 p-1.5 rounded-2xl bg-surface border border-border mb-3">
      <div
        role="tablist"
        aria-label="Open POS bills"
        className="flex flex-1 items-center gap-1 min-w-0 overflow-x-auto"
      >
        {billTabs.map((tab, index) => {
          const isActive = tab.id === activeBillId;
          const billNumber = index + 1;
          const itemCount = isActive ? cart.length : tab.cart.length;

          return (
            <div key={tab.id} role="presentation" className="flex shrink-0 items-center gap-0.5">
              <button
                ref={element => {
                  if (element) billTabButtonsRef.current.set(tab.id, element);
                  else billTabButtonsRef.current.delete(tab.id);
                }}
                type="button"
                role="tab"
                id={`pos-bill-tab-${tab.id}`}
                aria-controls={posView === 'billing' ? `pos-bill-panel-${tab.id}` : undefined}
                aria-selected={isActive && posView === 'billing'}
                aria-label={`Bill ${billNumber}, ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => {
                  setPOSView('billing');
                  handleSwitchBill(tab.id);
                }}
                onKeyDown={event => handleBillTabKeyDown(event, index)}
                disabled={isGeneratingBill}
                className={`flex shrink-0 items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isActive
                    ? 'bg-primary/15 text-primary border border-primary/30'
                    : 'text-text-muted hover:text-text hover:bg-surface-elevated border border-transparent'
                }`}
              >
                <span>Bill {billNumber}</span>
                <span className="rounded-full bg-bg/70 px-1.5 py-0.5 font-mono text-[10px]">
                  {itemCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleCloseBill(tab.id)}
                disabled={isGeneratingBill}
                aria-label={`Close Bill ${billNumber}`}
                title={`Close Bill ${billNumber}`}
                className="w-6 h-6 flex shrink-0 items-center justify-center rounded-lg text-text-muted hover:text-rose-600 hover:bg-rose-500/15 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={() => setPOSView('returns')}
        disabled={isGeneratingBill}
        aria-pressed={posView === 'returns'}
        aria-label="Returns & exchanges"
        title="Returns & exchanges"
        className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
          posView === 'returns'
            ? 'border-rose-500/40 bg-rose-500/20 text-rose-700 dark:text-rose-300'
            : 'border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
        }`}
      >
        <Undo2 className="h-4 w-4" />
        <span>Returns & exchanges</span>
      </button>
      <button
        type="button"
        onClick={handleAddBillTab}
        disabled={isGeneratingBill}
        aria-label="Add new bill"
        title="Add new bill"
        className="flex shrink-0 items-center gap-1.5 px-3 py-2 rounded-xl bg-primary/20 hover:bg-primary/30 border border-primary/30 text-primary text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <Plus className="w-4 h-4" />
        <span className="hidden sm:inline">New bill</span>
      </button>
    </div>
  );

  return <>
    {billNavigation}
    {posView === 'returns' ? (
      <POSReturnsPanel
        salesHistory={salesHistory}
        medicines={medicines}
        currency={invoiceConfig.currency}
        onLoadReturn={handleLoadReturn}
      />
    ) : (
      <>
    {returnOfSaleId && (
      <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs">
        <span className="font-semibold text-rose-700 dark:text-rose-300">
          Return / exchange against {returnOfInvoiceNo}. Negative quantities are returns; add replacement items from search.
        </span>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Cancel this return/exchange and clear the return items?')) {
              setCart([]);
              setReturnOfSaleId('');
              setReturnOfInvoiceNo('');
            }
          }}
          className="shrink-0 rounded-lg px-2 py-1 font-semibold text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
        >
          Cancel return
        </button>
      </div>
    )}
    <div
      id={`pos-bill-panel-${activeBillId}`}
      role="tabpanel"
      aria-labelledby={`pos-bill-tab-${activeBillId}`}
      tabIndex={0}
      className="grid grid-cols-1 lg:grid-cols-3 lg:items-start gap-5"
    >
      {/* LEFT 2 COLS: PATIENT INFO & PRODUCT SELECTOR */}
      <div className="lg:col-span-2 space-y-5">
        {/* PATIENT & DOCTOR INFO CARD */}
        <div className="p-5 rounded-3xl bg-surface/90 backdrop-blur-2xl border border-border shadow-2xl space-y-4 text-xs text-text">
          <div className="flex justify-between items-center flex-wrap gap-2">
            <h4 className="font-bold text-text uppercase flex items-center gap-2 text-sm tracking-wide">
              <div className="w-7 h-7 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center text-primary">
                <UserCheck className="w-4 h-4" />
              </div>
              <span>Patient & Doctor Information</span>
            </h4>
            <div className="flex items-center gap-2">
              {resolveWhatsAppGroupLink(invoiceConfig) && (
                <button
                  id="btn-pos-wa-invite"
                  type="button"
                  onClick={handleSendWhatsAppInvite}
                  className="text-emerald-700 dark:text-emerald-300 bg-emerald-500/20 border border-emerald-500/30 px-3 py-1.5 rounded-xl text-xs font-semibold hover:bg-emerald-500/30 flex items-center gap-1.5 transition backdrop-blur-md cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> WhatsApp Channel
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div
              className="lg:col-span-2 relative"
              onBlur={e => {
                const nextTarget = e.relatedTarget;
                if (!(nextTarget instanceof Node) || !e.currentTarget.contains(nextTarget)) {
                  setIsPhoneDropdownOpen(false);
                }
              }}
            >
              <label className="font-medium text-text-muted block mb-1 text-xs">
                1. Mobile Number
              </label>
              <input
                type="text"
                id="pos-phone"
                value={phone}
                onChange={handlePhoneChange}
                onFocus={() => setIsPhoneDropdownOpen(true)}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={isPhoneDropdownOpen && phoneMatches.length > 0}
                aria-controls="pos-phone-matches"
                placeholder="10-digit mobile..."
                className="w-full p-2.5 bg-surface border border-border rounded-xl font-mono font-bold text-text placeholder:text-text-muted focus:bg-bg focus:border-primary focus:outline-hidden backdrop-blur-md"
              />
              {isPhoneDropdownOpen && phoneMatches.length > 0 && (
                <div
                  id="pos-phone-matches"
                  role="listbox"
                  aria-label="Matching patient mobile numbers"
                  className="absolute top-full left-0 right-0 mt-1 bg-surface border border-border rounded-xl shadow-2xl max-h-56 overflow-y-auto z-50 divide-y divide-border"
                >
                  {phoneMatches.map(patient => (
                    <button
                      key={patient.id}
                      type="button"
                      role="option"
                      aria-label={`${patient.phone}, ${patient.name}, ${formatPatientId(patient.id)}`}
                      onClick={() => populatePatientDetails(patient)}
                      className="w-full p-2.5 text-left hover:bg-primary/20 focus:bg-primary/20 focus:outline-none transition"
                    >
                      <span className="block font-mono font-bold text-text">{patient.phone}</span>
                      <span className="block text-[10px] text-text-muted">
                        {patient.name} &bull; {formatPatientId(patient.id)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div
              className="relative"
              onBlur={e => {
                const nextTarget = e.relatedTarget;
                if (!(nextTarget instanceof Node) || !e.currentTarget.contains(nextTarget)) {
                  setIsPatientIdDropdownOpen(false);
                }
              }}
            >
              <label className="font-medium text-text-muted block mb-1 text-xs">
                2. Patient ID
              </label>
              <div className="flex items-stretch rounded-xl border border-border bg-surface focus-within:border-primary focus-within:bg-bg overflow-hidden">
                <span className="flex items-center pl-2.5 pr-1 font-mono font-bold text-text-muted select-none">
                  P-
                </span>
                <input
                  type="text"
                  id="pos-pid"
                  value={stripPatientIdPrefix(patientId)}
                  onChange={handlePatientIdChange}
                  onFocus={() => setIsPatientIdDropdownOpen(true)}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={isPatientIdDropdownOpen && patientIdMatches.length > 0}
                  aria-controls="pos-patient-id-matches"
                  placeholder="101"
                  className="w-full p-2.5 pl-0 bg-transparent font-mono font-bold text-primary placeholder:text-text-muted outline-none"
                  title="Type registered Patient ID to auto-populate details"
                />
              </div>
              {isPatientIdDropdownOpen && patientIdMatches.length > 0 && (
                <div
                  id="pos-patient-id-matches"
                  role="listbox"
                  aria-label="Matching patients"
                  className="absolute top-full left-0 right-0 mt-1 bg-surface border border-border rounded-xl shadow-2xl max-h-56 overflow-y-auto z-50 divide-y divide-border"
                >
                  {patientIdMatches.map(patient => (
                    <button
                      key={patient.id}
                      type="button"
                      role="option"
                      aria-label={`${formatPatientId(patient.id)}, ${patient.name}, ${patient.phone}`}
                      onClick={() => populatePatientDetails(patient)}
                      className="w-full p-2.5 text-left hover:bg-primary/20 focus:bg-primary/20 focus:outline-none transition"
                    >
                      <span className="block font-mono font-bold text-primary">{formatPatientId(patient.id)}</span>
                      <span className="block text-[10px] text-text-muted">
                        {patient.name} &bull; {patient.phone}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-2">
              <label className="font-medium text-text-muted block mb-1 text-xs">
                3. Patient Name
              </label>
              <input
                type="text"
                id="pos-pname"
                value={patientName}
                onChange={e => setPatientName(e.target.value)}
                placeholder="Enter patient name..."
                className="w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted focus:bg-bg focus:border-primary focus:outline-hidden backdrop-blur-md"
              />
            </div>

            <div>
              <label className="font-medium text-text-muted block mb-1 text-xs">Age</label>
              <input
                type="number"
                id="pos-age"
                value={age}
                onChange={e => setAge(e.target.value)}
                placeholder="e.g. 45"
                className="w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted focus:bg-bg focus:border-primary focus:outline-hidden backdrop-blur-md"
              />
            </div>

            <div>
              <label className="font-medium text-text-muted block mb-1 text-xs">Gender</label>
              <select
                id="pos-gender"
                value={gender}
                onChange={e => setGender(e.target.value)}
                className="w-full p-2.5 bg-surface border border-border rounded-xl text-text outline-none focus:border-primary backdrop-blur-md"
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div className="lg:col-span-2">
              <label className="font-medium text-text-muted block mb-1 text-xs">
                Address
              </label>
              <input
                type="text"
                id="pos-paddr"
                value={address}
                onChange={e => setAddress(e.target.value)}
                placeholder="Village / Location..."
                className="w-full p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted focus:bg-bg focus:border-primary focus:outline-hidden backdrop-blur-md"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="font-medium text-text-muted block mb-1 text-xs">
                Doctor Reference
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  id="pos-doc"
                  value={docSelect}
                  onChange={e => setDocSelect(e.target.value)}
                  className="w-full p-2.5 bg-surface border border-border rounded-xl text-text outline-none focus:border-primary backdrop-blur-md"
                >
                  <option value="Self Prescribed / OTC">Self Prescribed / OTC</option>
                  {doctors.map(doctor => (
                    <option key={doctor.id} value={doctor.name}>
                      {[doctor.name, doctor.qualification].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                  <option value="CUSTOM">-- Type Custom Doctor Name --</option>
                </select>
                {docSelect === 'CUSTOM' && (
                  <input
                    type="text"
                    id="pos-custom-doc"
                    value={customDoc}
                    onChange={e => setCustomDoc(e.target.value)}
                    placeholder="Doctor name..."
                    className="w-full p-2.5 bg-surface border border-primary/50 rounded-xl text-text placeholder:text-text-muted focus:bg-bg focus:border-primary focus:outline-hidden backdrop-blur-md"
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ITEMS & BILLING SELECTOR CARD */}
        <div className="p-5 rounded-3xl bg-surface/90 backdrop-blur-2xl border border-border shadow-2xl space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3 border-b border-border pb-3">
            {/* Mode toggle */}
            <div className="flex gap-1 p-1 bg-surface border border-border rounded-2xl backdrop-blur-md">
              <button
                id="bill-type-med"
                type="button"
                onClick={() => {
                  setBillingMode('med');
                  resetItemListScroll();
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  billingMode === 'med'
                    ? 'bg-primary text-primary-foreground shadow-md shadow-primary/30'
                    : 'text-text-muted hover:text-text'
                }`}
              >
                Medicines
              </button>
              <button
                id="bill-type-lab"
                type="button"
                onClick={() => {
                  setBillingMode('lab');
                  resetItemListScroll();
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  billingMode === 'lab'
                    ? 'bg-primary text-primary-foreground shadow-md shadow-primary/30'
                    : 'text-text-muted hover:text-text'
                }`}
              >
                Lab Tests
              </button>
            </div>

            {/* Filter & AI Search bar */}
            <div className="flex flex-1 items-center gap-2 flex-wrap min-w-[260px]">
              {billingMode === 'med' && availableDoctorGroups.length > 0 && (
                <select
                  id="pos-filter-group"
                  value={doctorGroupFilter}
                  onChange={e => {
                    setDoctorGroupFilter(e.target.value);
                    resetItemListScroll();
                  }}
                  className="p-2 bg-surface border border-border rounded-xl text-xs text-text outline-none focus:border-primary"
                >
                  <option value="all">All Medicines</option>
                  {availableDoctorGroups.map(g => (
                    <option key={g} value={g}>
                      {g} Group
                    </option>
                  ))}
                </select>
              )}

              <div className="relative flex-1 min-w-[260px] lg:min-w-[320px]">
                <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-3" />
                <input
                  type="text"
                  id="pos-search-input"
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={e => handleSearchQueryChange(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Search brand, salt... (F2 · ↑↓ · Enter)"
                  aria-label="Search medicines and lab tests"
                  title={`Use Up/Down to select, Enter to add one ${billingMode === 'med' ? 'pack' : 'test'}, or F2 to focus search`}
                  className="w-full pl-9 pr-9 py-2 bg-surface border border-border rounded-xl text-xs text-text placeholder:text-text-muted focus:bg-bg focus:border-primary focus:outline-hidden backdrop-blur-md"
                />
                <SearchClearButton value={searchQuery} onClear={() => handleSearchQueryChange('')} />
              </div>

              <button
                id="btn-open-ai-finder"
                type="button"
                onClick={() => triggerAIFinder(searchQuery)}
                className="bg-primary/20 hover:bg-primary/30 text-primary border border-primary/40 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition backdrop-blur-md cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                <span>AI Salt Finder</span>
              </button>

              <button
                id="btn-open-camera-scanner"
                type="button"
                onClick={() => setShowCameraScanner(true)}
                title="Scan a barcode or QR code with your camera. A USB/handheld barcode scanner works automatically without clicking anything."
                className="bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition backdrop-blur-md cursor-pointer"
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>Scan Barcode</span>
              </button>

              {scanFeedback && (
                <span
                  className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border flex items-center gap-1.5 animate-in fade-in ${
                    scanFeedback.ok
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <BarcodeIcon className="w-3 h-3" />
                  <span>{scanFeedback.msg}</span>
                </span>
              )}
            </div>
          </div>

          {showCameraScanner && (
            <CameraScannerModal onClose={() => setShowCameraScanner(false)} onScan={handleBarcodeScan} />
          )}

          <BarcodeModal
            isOpen={!!barcodeTarget}
            onClose={() => setBarcodeTargetId(null)}
            medicine={barcodeTarget}
            medicines={medicines}
            setMedicines={setMedicines}
          />

          {/* Items Table */}
          <div
            ref={itemListRef}
            id="pos-item-list"
            onScroll={event => setItemListScrollTop(event.currentTarget.scrollTop)}
            style={{ maxHeight: POS_ITEM_LIST_MAX_HEIGHT }}
            className="overflow-auto border border-border rounded-2xl bg-surface backdrop-blur-md"
          >
            <table className="w-full min-w-[760px] table-fixed text-left border-collapse text-xs">
              <thead className="bg-bg text-[11px] font-semibold text-text-muted uppercase sticky top-0 backdrop-blur-md">
                <tr>
                  <th className="w-[25%] p-3">Item Name & Brand</th>
                  <th className="w-[20%] p-3">Salt Composition</th>
                  <th className="w-[20%] p-3">Stock & Rack</th>
                  <th className="w-[12%] p-3 font-mono">MRP ({currencySymbol})</th>
                  <th className="w-[23%] p-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-text-muted">
                      No medicines or tests found matching "{searchQuery}". Click{' '}
                      <button
                        type="button"
                        onClick={() => triggerAIFinder(searchQuery)}
                        className="text-primary underline font-bold"
                      >
                        AI Salt Finder
                      </button>{' '}
                      to look up generic equivalents.
                    </td>
                  </tr>
                ) : (
                  <>
                    {topSpacerHeight > 0 && (
                      <tr aria-hidden="true">
                        <td colSpan={5} style={{ height: topSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                    {visibleItems.map((item, visibleIndex) => {
                      const itemIndex = firstItemIndex + visibleIndex;
                      const isActive = itemIndex === activeItemIndex;
                      const isMed = 'tabsPerStrip' in item && item.tabsPerStrip > 1;
                      const stockTracked = isStockTrackedMedicine(item);
                      const outOfStock = stockTracked && (!Number.isFinite(Number(item.stock)) || item.stock <= 0);
                      const isLowStock = item.stock <= 5;
                      const isExpiring = 'expiry' in item && item.expiry <= '2026-12';

                      return (
                        <tr
                          key={item.id}
                          id={`pos-item-row-${itemIndex}`}
                          aria-selected={isActive}
                          onClick={event => {
                            if (event.target instanceof Element && event.target.closest('button')) return;
                            focusSearchOnItem(itemIndex);
                          }}
                          style={{ height: POS_ITEM_ROW_HEIGHT }}
                          className={`transition text-text ${
                            isActive ? 'bg-primary/10 ring-2 ring-inset ring-primary/60' : 'hover:bg-surface'
                          }`}
                        >
                          <td className="p-3">
                            <span className="font-bold text-text block truncate" title={item.name}>
                              {item.name}
                            </span>
                            <span
                              className="text-[10px] text-text-muted block truncate"
                              title={`${item.company} | ${'pack' in item ? item.pack : 'Diagnostic Lab'}`}
                            >
                              {item.company} | {'pack' in item ? item.pack : 'Diagnostic Lab'}
                            </span>
                          </td>
                          <td className="p-3">
                            <span className="font-medium text-text-muted block truncate" title={item.salt}>
                              {item.salt}
                            </span>
                            {'group' in item && (
                              <span className="text-[10px] text-primary font-semibold block truncate" title={item.group}>
                                {item.group}
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <span
                              className={`font-bold whitespace-nowrap ${
                                isLowStock ? 'text-rose-600 dark:text-rose-400' : 'text-text'
                              }`}
                            >
                              {item.stock} Units
                            </span>
                            <span
                              className={`block text-[10px] font-semibold whitespace-nowrap ${
                                item.stock > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {item.stock > 0 ? 'In Stock' : 'Out of Stock'}
                            </span>
                            <span className="block text-[10px] text-text-muted whitespace-nowrap">
                              Rack: <b className="text-text">{item.rack}</b>
                              {isExpiring && (
                                <span className="text-amber-600 dark:text-amber-400 font-bold ml-1.5 whitespace-nowrap">
                                  • Exp: {'expiry' in item ? formatExpiryMonthYear(item.expiry) : ''}
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="p-3 font-bold font-mono text-text whitespace-nowrap">
                            {currencySymbol} {item.mrp.toFixed(2)}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => {
                                  handleAddToCart(item, 'strip', 1);
                                  focusSearchOnItem(itemIndex);
                                }}
                                disabled={outOfStock}
                                title={outOfStock ? 'Out of stock' : 'Add one strip'}
                                className="bg-primary/20 hover:bg-primary/30 text-primary border border-primary/40 px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-0.5 cursor-pointer backdrop-blur-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-primary/20"
                              >
                                <Plus className="w-3 h-3" /> Strip
                              </button>
                              {isMed && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    handlePromptLoose(item as Medicine);
                                    focusSearchOnItem(itemIndex);
                                  }}
                                    disabled={outOfStock}
                                    title={outOfStock ? 'Out of stock' : 'Add loose units'}
                                    className="bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 px-2 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer backdrop-blur-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-emerald-500/20"
                                >
                                  + Loose
                                </button>
                              )}
                              {medicinesById.has(item.id) && (
                                <button
                                  type="button"
                                  onClick={() => setBarcodeTargetId(item.id)}
                                  title={item.barcode ? 'View / print barcode' : 'Generate a barcode for this item'}
                                  className="bg-primary/10 hover:bg-primary/25 text-primary border border-primary/30 p-1 rounded-lg transition cursor-pointer backdrop-blur-sm"
                                >
                                  <BarcodeIcon className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {bottomSpacerHeight > 0 && (
                      <tr aria-hidden="true">
                        <td colSpan={5} style={{ height: bottomSpacerHeight, padding: 0, border: 0 }} />
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* RIGHT COL: CART & PAYMENT PANEL */}
      <div className="p-2 rounded-2xl bg-surface/90 backdrop-blur-2xl border border-border shadow-2xl flex flex-col min-h-0 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-6rem)] text-text">
        <div className="flex flex-col flex-1 min-h-0">
          <div className="flex justify-between items-center pb-2 border-b border-border">
            <h3 className="font-bold text-text text-sm flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Zap className="w-3.5 h-3.5" />
              </div>
              <span>Cart</span>
            </h3>
            <span
              id="cart-item-count"
              className="bg-primary/20 border border-primary/30 text-primary text-[11px] px-2 py-0.5 rounded-full font-bold font-mono"
            >
              {cart.length} {cart.length === 1 ? 'Item' : 'Items'}
            </span>
          </div>

          <div
            id="cart-items-wrapper"
            className="flex-1 min-h-0 overflow-y-auto py-0.5 space-y-0.5 text-xs pr-1"
          >
            {cart.length === 0 ? (
              <div className="text-center py-6 text-text-muted space-y-1 border border-dashed border-border rounded-xl bg-surface">
                <PackagePlus className="w-7 h-7 mx-auto text-text-muted" />
                <p className="font-medium text-text-muted">Your cart is empty</p>
                <p className="text-[10px] text-text-muted">Add a strip or loose tablets from search</p>
              </div>
            ) : (
              cart.map(c => {
                const itemPrice = Number(c.price ?? c.mrp ?? 0);
                const itemQty = Number(c.qty ?? c.quantity ?? 1);
                const editableQty = Math.abs(itemQty);
                const rowTotal = Number((itemPrice * itemQty).toFixed(2));
                const isReturn = Boolean(c.isReturn) || c.unitType === 'return' || rowTotal < 0;
                const packCount = Number(c.tabsPerStrip) || 1;
                const isPack = c.unitType === 'strip' || c.unitType === 'return';
                const unitLabel = editableQty === 1 ? 'strip' : 'strips';
                const quantityDetail = packCount > 1 && isPack
                  ? `${editableQty} ${unitLabel} · ${editableQty * packCount} tablets`
                  : c.unitType === 'loose'
                    ? `${editableQty} tablets`
                    : `${editableQty} ${editableQty === 1 ? 'unit' : 'units'}`;

                return (
                  <div
                    key={c.cartId}
                    className="flex min-h-9 items-center gap-1.5 px-2 py-0.5 rounded-lg bg-surface border border-border"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate font-semibold leading-tight ${isReturn ? 'text-rose-600 dark:text-rose-400' : 'text-text'}`}
                        title={c.name}
                      >
                        {isReturn && <span className="font-bold">RETURN · </span>}
                        {c.name}
                      </p>
                      <p className="truncate text-[10px] leading-tight text-text-muted">
                        {quantityDetail}
                        {c.batch && <span> · B: {c.batch}</span>}
                        {c.rack && <span> · {c.rack}</span>}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(c.cartId, editableQty - 1)}
                        aria-label={`Decrease ${c.name} quantity`}
                        className="w-6 h-6 rounded-md bg-bg hover:bg-border text-text flex items-center justify-center transition cursor-pointer"
                        title="Decrease quantity"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min="1"
                        max={c.isReturn ? c.returnableQty : undefined}
                        value={editableQty}
                        aria-label={`${c.name} quantity`}
                        onChange={e => {
                          const val = parseInt(e.target.value, 10);
                          handleUpdateQty(c.cartId, isNaN(val) ? 1 : val);
                        }}
                        className="w-9 text-center px-0.5 py-1 bg-surface border border-border rounded-md text-text font-mono font-bold text-[11px] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(c.cartId, editableQty + 1)}
                        aria-label={`Increase ${c.name} quantity`}
                        className="w-6 h-6 rounded-md bg-bg hover:bg-border text-text flex items-center justify-center transition cursor-pointer"
                        title="Increase quantity"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <span
                      className={`w-[4.5rem] shrink-0 text-right font-bold font-mono text-[11px] ${
                        isReturn ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {currencySymbol}{rowTotal.toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(c.cartId)}
                      aria-label={`Remove ${c.name} from cart`}
                      className="w-6 h-6 shrink-0 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 rounded-md flex items-center justify-center transition cursor-pointer"
                      title="Remove item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Totals, Discounts & Payment section */}
        <div className="border-t border-border pt-2 space-y-1.5 text-xs shrink-0">
          <div className="flex justify-between items-center text-[11px] text-text-muted">
            <span className="font-medium">Subtotal</span>
            <span className="font-bold font-mono text-text">{currencySymbol} {subtotal.toFixed(2)}</span>
          </div>

          <div className="flex items-center justify-between gap-1 rounded-lg bg-surface px-1.5 py-1">
            <div className="flex items-center gap-1 flex-wrap">
              <Percent className="w-3 h-3 text-primary" />
              {[0, 5, 10, 15, 20].map(pct => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setDiscountPercent(pct)}
                  className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-bold transition cursor-pointer ${
                    safeDiscountPercent === pct
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface hover:bg-bg text-text-muted border border-border'
                  }`}
                >
                  {pct}%
                </button>
              ))}
              <div className="flex items-center gap-0.5">
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={discountPercent}
                  onChange={e => setDiscountPercent(parseFloat(e.target.value) || 0)}
                  placeholder="Custom %"
                  aria-label="Custom discount percentage"
                  className="w-10 p-1 bg-bg border border-border rounded-md text-[10px] font-bold font-mono text-center text-text outline-none"
                />
                <span className="text-text-muted font-bold text-[10px]">%</span>
              </div>
            </div>
            <span className="shrink-0 font-mono font-bold text-[10px] text-amber-600 dark:text-amber-400">
              -{currencySymbol}{discountAmount.toFixed(2)}
            </span>
          </div>

          {Math.abs(roundOffAmount) > 0.005 && (
            <div className="flex justify-between items-center text-[10px] text-text-muted">
              <span className="font-medium">Round Off</span>
              <span className="font-bold font-mono text-text">
                {roundOffAmount > 0 ? '+' : ''}{currencySymbol} {roundOffAmount.toFixed(2)}
              </span>
            </div>
          )}

          <div className="flex justify-between items-center bg-primary/12 px-2.5 py-1.5 rounded-xl border border-primary/30">
            <span className="font-extrabold text-text text-[11px] uppercase tracking-wide">
              {isRefundTotal ? 'Refund to patient' : returnOfSaleId ? 'Exchange balance' : 'Grand total'}
            </span>
            <span
              id="pos-grandtotal"
              className={`font-black text-lg font-mono ${isRefundTotal ? 'text-rose-600 dark:text-rose-400' : 'text-success'}`}
            >
              {currencySymbol} {Math.abs(grandTotal).toFixed(2)}
            </span>
          </div>

          {Math.abs(grandTotal) > 0.005 ? (
            <select
              id="pos-pay-mode"
              aria-label={isRefundTotal ? 'Refund method' : 'Payment mode'}
              value={resolvedPayMode}
              onChange={e => handlePayModeChange(e.target.value)}
              className="w-full p-1.5 bg-surface border border-border rounded-lg text-[11px] font-medium text-text outline-none focus:border-primary"
            >
              {isRefundTotal ? (
                <>
                  <option value="Cash">Refund in cash</option>
                  <option value="PhonePe">Refund via PhonePe / UPI</option>
                  <option value="Card">Refund to card</option>
                  <option value="CUSTOM">Other refund method</option>
                </>
              ) : (
                <>
                  <option value="Cash">Cash</option>
                  <option value="PhonePe">PhonePe / UPI</option>
                  <option value="Card">Debit / Credit Card</option>
                  <option value="Due">Full Due</option>
                  <option value="Partial">Partial Cash + Partial Due</option>
                  <option value="PartialOnline">Partial Cash + Partial Online</option>
                  <option value="CUSTOM">Custom Payment Mode</option>
                </>
              )}
            </select>
          ) : returnOfSaleId ? (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-center text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              Even exchange — no payment required
            </p>
          ) : null}

          {payMode === 'CUSTOM' && (
            <input
              type="text"
              id="pos-custom-pay-mode"
              value={customPayMode}
              onChange={e => setCustomPayMode(e.target.value)}
              placeholder={isRefundTotal ? 'Type refund method...' : 'Type payment mode...'}
              className="w-full p-1.5 bg-surface border border-primary/50 rounded-lg text-[11px] text-text outline-none"
            />
          )}

          {!returnOfSaleId && activePatientRef && dueBillsError && (
            <p role="alert" className="text-[10px] text-danger">{dueBillsError}</p>
          )}
          {!returnOfSaleId && activePatientRef && !dueBillsLoading && !dueBillsError &&
            (dueBillsSummary?.totalOutstanding ?? 0) > 0.005 && (
            <section className="space-y-2 rounded-xl border border-border bg-bg/50 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-[10px] font-bold uppercase tracking-wide text-text">
                  Previous due bills <span className="font-normal normal-case text-text-muted">(optional)</span>
                </h4>
                {dueBillsSummary && (
                  <span className="font-mono text-[10px] font-semibold text-danger">
                    Outstanding {currencySymbol}{dueBillsSummary.totalOutstanding.toFixed(2)}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-text-muted">
                Choose only the earlier balances paid with this checkout. Unselected bills stay due.
              </p>
              {dueBillsSummary && dueBillsSummary.legacyBalance > 0.005 && (
                <label className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-[10px]">
                  <input
                    type="checkbox"
                    checked={selectedPreviousDueAmounts.legacy !== undefined}
                    onChange={event => setSelectedPreviousDueAmounts(previous => {
                      const next = { ...previous };
                      if (event.target.checked) next.legacy = dueBillsSummary.legacyBalance;
                      else delete next.legacy;
                      return next;
                    })}
                  />
                  <span className="min-w-0 flex-1">
                    Unallocated opening balance <span className="font-mono font-semibold">{currencySymbol}{dueBillsSummary.legacyBalance.toFixed(2)}</span>
                  </span>
                  {selectedPreviousDueAmounts.legacy !== undefined && (
                    <input
                      aria-label="Amount of opening balance to pay"
                      type="number"
                      min="0.01"
                      max={dueBillsSummary.legacyBalance}
                      step="0.01"
                      value={selectedPreviousDueAmounts.legacy}
                      onChange={event => {
                        const amount = Math.min(
                          dueBillsSummary.legacyBalance,
                          Math.max(0, Number.parseFloat(event.target.value) || 0)
                        );
                        setSelectedPreviousDueAmounts(previous => ({ ...previous, legacy: Number(amount.toFixed(2)) }));
                      }}
                      className="w-24 rounded-md border border-border bg-surface px-1.5 py-1 text-right font-mono"
                    />
                  )}
                </label>
              )}
              {dueBillsSummary?.invoices.map(invoice => {
                const rawAmount = selectedPreviousDueAmounts[invoice.id];
                const roundedPayment = rawAmount === undefined
                  ? undefined
                  : roundCurrencyAmountToWholeUnit(rawAmount, invoiceConfig.currency);
                return (
                  <label key={invoice.id} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-[10px]">
                    <input
                      type="checkbox"
                      checked={rawAmount !== undefined}
                      onChange={event => setSelectedPreviousDueAmounts(previous => {
                        const next = { ...previous };
                        if (event.target.checked) next[invoice.id] = invoice.remainingAmount;
                        else delete next[invoice.id];
                        return next;
                      })}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{invoice.latestPaymentBillNo || invoice.invoiceNo || 'Invoice'} · {invoice.date}</span>
                      <span className="block text-text-muted">
                        Grand Total <span className="font-mono font-semibold">{currencySymbol}{invoice.invoiceTotal.toFixed(2)}</span>
                        {' · '}Remaining <span className="font-mono font-semibold">{currencySymbol}{invoice.remainingAmount.toFixed(2)}</span>
                      </span>
                      {roundedPayment && (
                        <span className="block font-semibold text-text">
                          Collect {currencySymbol}{roundedPayment.amount.toFixed(2)}
                          {Math.abs(roundedPayment.roundOffAmount) > 0.005
                            ? ` · Round Off ${roundedPayment.roundOffAmount > 0 ? '+' : ''}${currencySymbol}${roundedPayment.roundOffAmount.toFixed(2)}`
                            : ''}
                        </span>
                      )}
                    </span>
                    {rawAmount !== undefined && (
                      <input
                        aria-label={`Amount before round-off for invoice ${invoice.invoiceNo || invoice.id}`}
                        type="number"
                        min="0.01"
                        max={invoice.remainingAmount}
                        step="0.01"
                        value={rawAmount}
                        onChange={event => {
                          const amount = Math.min(
                            invoice.remainingAmount,
                            Math.max(0, Number.parseFloat(event.target.value) || 0)
                          );
                          setSelectedPreviousDueAmounts(previous => ({
                            ...previous,
                            [invoice.id]: Number(amount.toFixed(2)),
                          }));
                        }}
                        className="w-24 rounded-md border border-border bg-surface px-1.5 py-1 text-right font-mono"
                      />
                    )}
                  </label>
                );
              })}
              {previousDuePaymentTotal > 0 && (
                <div className="space-y-1 border-t border-border pt-1.5 text-[10px] font-semibold">
                  <div className="flex justify-between">
                    <span>Selected previous dues</span>
                    <span className="font-mono">{currencySymbol}{previousDuePaymentTotal.toFixed(2)}</span>
                  </div>
                  {Math.abs(previousDueRoundOffTotal) > 0.005 && (
                    <div className="flex justify-between text-text-muted">
                      <span>Round Off on previous bills</span>
                      <span className="font-mono">
                        {previousDueRoundOffTotal > 0 ? '+' : ''}{currencySymbol}{previousDueRoundOffTotal.toFixed(2)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Paid & Due Breakdown */}
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="block text-[9px] text-emerald-600 dark:text-emerald-400 font-bold mb-0.5">
                {isRefundTotal ? 'Refunded' : 'Current bill collected'}
              </label>
              <input
                type="number"
                id="pos-paid-amt"
                value={paidAmt === '' ? '' : paidAmt}
                onChange={e =>
                  setPaidAmt(e.target.value === '' ? '' : parseFloat(e.target.value) || 0)
                }
                placeholder={Math.abs(grandTotal).toFixed(2)}
                className="w-full p-1.5 bg-surface border border-border rounded-lg text-[11px] font-bold font-mono text-text placeholder:text-text-muted outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label className="block text-[9px] text-rose-600 dark:text-rose-400 font-bold mb-0.5">
                {effectiveDue < -0.005 ? 'Refund remaining' : 'Balance due'}
              </label>
              <input
                type="text"
                id="pos-due-amt"
                readOnly
                value={`${currencySymbol} ${Math.abs(effectiveDue).toFixed(2)}`}
                className={`w-full p-1.5 border font-bold rounded-lg text-[11px] font-mono outline-none ${
                  Math.abs(effectiveDue) > 0.005
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    : 'bg-surface border-border text-text-muted'
                }`}
              />
            </div>
          </div>
          {previousDuePaymentTotal > 0 && (
            <div className="flex justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] font-bold">
              <span>Total collected at checkout (including previous dues)</span>
              <span className="shrink-0 font-mono">{currencySymbol}{checkoutCollectionTotal.toFixed(2)}</span>
            </div>
          )}

          {/* SUCCESS MESSAGE IF INVOICE GENERATED */}
          {checkoutSuccessMsg && (
            <div className="p-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[10px] flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{checkoutSuccessMsg}</span>
              </span>
              {lastGeneratedInvoice && (
                <button
                  type="button"
                  onClick={() => onPrintInvoice(lastGeneratedInvoice)}
                  className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-text rounded font-bold text-[10px]"
                >
                  Print PDF
                </button>
              )}
            </div>
          )}

          {/* ACTION BUTTONS: PRINT PDF & WHATSAPP BILL */}
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              id="btn-review-bill"
              type="button"
              onClick={reviewBillBeforeCheckout ? handleOpenBillPreview : () => void handleGenerateBill()}
              disabled={isGeneratingBill}
              className="w-full btn text-primary-foreground bg-success border border-success hover:brightness-105 py-2 rounded-xl text-[10px] shadow-lg disabled:cursor-not-allowed disabled:opacity-60"
            >
              {reviewBillBeforeCheckout
                ? <FileText className="w-3.5 h-3.5" />
                : <Printer className="w-3.5 h-3.5" />}
              <span>
                {reviewBillBeforeCheckout
                  ? 'View Bill'
                  : returnOfSaleId ? 'Generate Return & Print' : 'Generate & Print Bill'}
              </span>
            </button>

            <button
              id="btn-whatsapp-bill"
              type="button"
              onClick={handleSendWhatsAppBill}
              aria-label="Send WhatsApp receipt"
              className="w-full bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-semibold py-2 rounded-xl text-[10px] transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>WhatsApp Receipt</span>
            </button>
          </div>
        </div>
      </div>
    </div>
    {isBillPreviewOpen && (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--color-overlay)] backdrop-blur-sm p-3 sm:p-5">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="pos-bill-preview-title"
          tabIndex={-1}
          className="flex w-full max-w-7xl max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-surface text-text shadow-2xl"
        >
          <header className="flex items-start justify-between gap-4 border-b border-border px-4 py-3 sm:px-6">
            <div>
              <h2 id="pos-bill-preview-title" className="text-base font-bold sm:text-lg">
                {returnOfSaleId ? 'Review Return / Exchange' : 'Review Bill Before Checkout'}
              </h2>
              <p className="mt-1 text-xs text-text-muted">
                {returnOfSaleId
                  ? `Original invoice ${returnOfInvoiceNo}. Check returned quantities, replacement items, and settlement before confirming.`
                  : 'Check every item, batch, expiry and price. Nothing is billed until you confirm.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsBillPreviewOpen(false)}
              aria-label="Close bill review"
              title="Close bill review"
              className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-elevated hover:text-text"
            >
              <X className="h-5 w-5" />
            </button>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 sm:p-6">
            <div className="grid gap-3 rounded-xl border border-border bg-bg/50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <span className="block text-[10px] font-semibold uppercase text-text-muted">Customer</span>
                <span className="font-semibold">{patientName.trim() || 'Counter Customer'}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase text-text-muted">Patient ID / Phone</span>
                <span className="font-semibold">{formatPatientId(patientId)} · {phone.trim() || '—'}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase text-text-muted">Doctor Reference</span>
                <span className="font-semibold">{docSelect === 'CUSTOM' ? customDoc.trim() || 'Other Doctor' : docSelect}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase text-text-muted">Payment</span>
                    <span className="font-semibold">
                      {resolvedPayMode === 'CUSTOM' ? customPayMode.trim() || 'Other' : resolvedPayMode}
                      {` · ${isRefundTotal ? 'Refunding' : 'Collecting'} ${currencySymbol}${Math.abs(effectivePaid).toFixed(2)}`}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[900px] border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-bg text-[10px] uppercase text-text-muted">
                  <tr>
                    <th className="p-2.5">Medicine / Item</th>
                    <th className="p-2.5 text-right">Qty</th>
                    <th className="p-2.5">Batch</th>
                    <th className="p-2.5">Expiry</th>
                    <th className="p-2.5 text-right">MRP / Pack</th>
                    <th className="p-2.5 text-right">GST</th>
                    <th className="p-2.5 text-right">Dis %</th>
                    <th className="p-2.5 text-right">Rate / Unit</th>
                    <th className="p-2.5 text-right">Net Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cart.map(item => {
                    const line = getBilledInvoiceItem(item);
                    const lineDiscount = item.isReturn ? 0 : Number((line.total * safeDiscountPercent / 100).toFixed(2));
                    const netAmount = Number((line.total - lineDiscount).toFixed(2));
                    const itemId = item.itemId || item.medicineId || item.id || '';
                    const isMedicineItem = medicinesById.has(itemId);
                    const tabsPerStrip = Math.max(1, Number(item.tabsPerStrip) || 1);
                    const mrp = Number(item.mrp ?? item.price ?? 0);

                    return (
                      <tr key={item.cartId} className="bg-surface hover:bg-surface-elevated/60">
                        <td className="p-2.5">
                          <span className="block max-w-[20rem] truncate font-semibold" title={item.name}>
                            {item.name}
                          </span>
                          {item.hsn && (
                            <span className="mt-0.5 block text-[10px] text-text-muted">HSN: {item.hsn}</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap p-2.5 text-right font-mono font-semibold">
                          {line.qty} {getBilledUnitName(item)}
                        </td>
                        <td className="whitespace-nowrap p-2.5 font-mono">{isMedicineItem ? item.batch || '—' : '—'}</td>
                        <td className="whitespace-nowrap p-2.5">
                          {isMedicineItem && item.expiry ? formatExpiryMonthYear(item.expiry) : '—'}
                        </td>
                        <td className="whitespace-nowrap p-2.5 text-right font-mono">
                          {currencySymbol}{mrp.toFixed(2)}
                          {isMedicineItem && tabsPerStrip > 1 && <span className="ml-1 text-text-muted">/ strip</span>}
                        </td>
                        <td className="whitespace-nowrap p-2.5 text-right">{Number(item.gst) ? `${item.gst}%` : '—'}</td>
                        <td className="whitespace-nowrap p-2.5 text-right">
                          {item.isReturn ? 'Original' : `${safeDiscountPercent}%`}
                        </td>
                        <td className="whitespace-nowrap p-2.5 text-right font-mono">
                          {currencySymbol}{formatInvoiceItemRate(line)}
                          {getBilledUnitName(item) === 'tablets' && <span className="ml-1 text-text-muted">/ tab</span>}
                        </td>
                        <td className={`whitespace-nowrap p-2.5 text-right font-mono font-bold ${netAmount < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                          {currencySymbol}{netAmount.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid gap-4 rounded-xl border border-border bg-bg/50 p-3 sm:grid-cols-2">
              <div className="space-y-1 text-xs">
                <div className="flex justify-between gap-4">
                  <span className="text-text-muted">Subtotal</span>
                  <span className="font-mono font-semibold">{currencySymbol}{subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-text-muted">
                    {returnOfSaleId ? `Replacement discount (${safeDiscountPercent}%)` : `Discount (${safeDiscountPercent}%)`}
                  </span>
                  <span className="font-mono font-semibold">−{currencySymbol}{discountAmount.toFixed(2)}</span>
                </div>
                {Math.abs(roundOffAmount) > 0.005 && (
                  <div className="flex justify-between gap-4">
                    <span className="text-text-muted">Round Off</span>
                    <span className="font-mono font-semibold">
                      {roundOffAmount > 0 ? '+' : ''}{currencySymbol}{roundOffAmount.toFixed(2)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-4 border-t border-border pt-1.5 text-sm font-bold">
                  <span>{isRefundTotal ? 'Refund to patient' : returnOfSaleId ? 'Exchange balance' : 'Grand Total'}</span>
                  <span className={`font-mono ${isRefundTotal ? 'text-rose-600 dark:text-rose-400' : 'text-success'}`}>
                    {currencySymbol}{Math.abs(grandTotal).toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between gap-4">
                  <span className="text-text-muted">{isRefundTotal ? 'Refunded' : 'Collected'}</span>
                  <span className="font-mono font-semibold">{currencySymbol}{Math.abs(effectivePaid).toFixed(2)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-text-muted">{effectiveDue < -0.005 ? 'Refund remaining' : 'Balance due'}</span>
                  <span className={`font-mono font-semibold ${Math.abs(effectiveDue) > 0.005 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                    {currencySymbol}{Math.abs(effectiveDue).toFixed(2)}
                  </span>
                </div>
              </div>
              {previousDuePaymentTotal > 0 && (
                <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
                  <p className="font-bold text-amber-700 dark:text-amber-300">
                    Additional payment for previous balances (not part of this invoice)
                  </p>
                  {selectedPreviousDueAllocations.map((allocation, index) => {
                    const invoice = allocation.kind === 'invoice'
                      ? dueBillsSummary?.invoices.find(item => item.id === allocation.invoiceId)
                      : undefined;
                    const allocationRoundOff = allocation.roundOffAmount || 0;
                    return (
                      <div key={`${allocation.kind}-${allocation.invoiceId || index}`} className="flex justify-between gap-3">
                        <span className="text-text-muted">
                          <span className="block">
                            {allocation.kind === 'legacy'
                              ? 'Unallocated opening balance'
                              : `${invoice?.latestPaymentBillNo || invoice?.invoiceNo || 'Previous invoice'}${invoice ? ` · Grand Total ${currencySymbol}${invoice.invoiceTotal.toFixed(2)}` : ''}`}
                          </span>
                          {Math.abs(allocationRoundOff) > 0.005 && (
                            <span className="block">
                              Round Off {allocationRoundOff > 0 ? '+' : ''}{currencySymbol}{allocationRoundOff.toFixed(2)}
                            </span>
                          )}
                        </span>
                        <span className="font-mono font-semibold">
                          {currencySymbol}{allocation.amount.toFixed(2)}
                        </span>
                      </div>
                    );
                  })}
                  <div className="flex justify-between gap-3 border-t border-amber-500/20 pt-1.5 font-bold">
                    <span>Total collected at checkout</span>
                    <span className="font-mono">
                      {currencySymbol}{checkoutCollectionTotal.toFixed(2)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <footer className="flex flex-col-reverse gap-2 border-t border-border bg-surface px-4 py-3 sm:flex-row sm:justify-end sm:px-6">
            <button
              type="button"
              onClick={() => setIsBillPreviewOpen(false)}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-text transition hover:bg-surface-elevated"
            >
              Back to Cart
            </button>
            <button
              id="btn-confirm-generate-bill"
              type="button"
              onClick={() => void handleGenerateBill()}
              disabled={isGeneratingBill}
              className="flex items-center justify-center gap-2 rounded-xl border border-success bg-success px-4 py-2 text-xs font-bold text-primary-foreground transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Printer className="h-4 w-4" />
              {returnOfSaleId ? 'Generate Return & Print' : 'Generate & Print Bill'}
            </button>
          </footer>
        </section>
      </div>
    )}
    {billTabs
      .filter(tab => tab.id !== activeBillId)
      .map(tab => (
        <div
          key={tab.id}
          id={`pos-bill-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`pos-bill-tab-${tab.id}`}
          hidden
        />
      ))}
      </>
    )}
  </>;
};
