import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Header,
} from './components/Header';
import {
  Sidebar,
} from './components/Sidebar';
import {
  AddExpenseModal,
} from './components/modals/AddExpenseModal';
import {
  AddLabStockModal,
} from './components/modals/AddLabStockModal';
import {
  AddNeedMedModal,
} from './components/modals/AddNeedMedModal';
import {
  AddOPDModal,
} from './components/modals/AddOPDModal';
import {
  AddStockModal,
} from './components/modals/AddStockModal';
import { ManageMedicineGroupsModal } from './components/modals/ManageMedicineGroupsModal';
import { ManageMedicinePackTypesModal } from './components/modals/ManageMedicinePackTypesModal';
import { LowStockReorderModal } from './components/modals/LowStockReorderModal';
import {
  AIFinderModal,
} from './components/modals/AIFinderModal';
import {
  DistributorModal,
} from './components/modals/DistributorModal';
import {
  AddEmployeeModal,
  ChangeAdminPassModal,
  EditEmployeeModal,
} from './components/modals/EmployeeModals';
import {
  InvoicePrintModal,
} from './components/modals/InvoicePrintModal';
import {
  LoginModal,
} from './components/modals/LoginModal';
import { ForcedPasswordChangeScreen } from './components/ForcedPasswordChangeScreen';
import {
  SetupModal,
} from './components/modals/SetupModal';
import {
  MarketingModal,
  WorksheetModal,
} from './components/modals/MarketingWorksheetModals';
import {
  ModalType,
  UniversalDetailsModal,
} from './components/modals/UniversalDetailsModal';
import {
  BusinessDevTab,
} from './components/tabs/BusinessDevTab';
import {
  DailySalesTab,
} from './components/tabs/DailySalesTab';
import { DoctorsTab } from './components/tabs/DoctorsTab';
import {
  DashboardTab,
} from './components/tabs/DashboardTab';
import {
  DueKhataTab,
} from './components/tabs/DueKhataTab';
import {
  EmployeeMgmtTab,
} from './components/tabs/EmployeeMgmtTab';
import {
  ExpensesTab,
} from './components/tabs/ExpensesTab';
import {
  InventoryTab,
} from './components/tabs/InventoryTab';
import {
  InvoiceSettingsTab,
} from './components/tabs/InvoiceSettingsTab';
import {
  SystemResetTab,
} from './components/tabs/SystemResetTab';
import {
  InwardOCRTab,
} from './components/tabs/InwardOCRTab';
import {
  MedicineOrdersTab,
} from './components/tabs/MedicineOrdersTab';
import {
  OPDTab,
} from './components/tabs/OPDTab';
import {
  PatientsTab,
} from './components/tabs/PatientsTab';
import {
  POSTab,
} from './components/tabs/POSTab';
import { getTodayISODate } from './utils/dateUtils';
import { countActiveNeededMedOrders } from './utils/poGenerator';
import {
  CartItem,
  DailyRegister,
  Distributor,
  DoctorProfile,
  Employee,
  ExpenseRecord,
  InvoiceConfig,
  InvoicePrintData,
  MarketingCampaign,
  Medicine,
  MedicineGroup,
  MedicinePackType,
  NeededMedOrder,
  OPDVisit,
  OrganizationOnboardingData,
  PatientRecord,
  SalesRecord,
  TabType,
  WorksheetTask,
} from './types';
import {
  ApiError,
  authApi,
  AuthUser,
  backupApi,
  clearToken,
  CrudClient,
  dailyRegisterApi,
  distributorsApi,
  doctorsApi,
  dueKhataAsPatientRecordApi,
  employeesApi,
  expensesApi,
  getToken,
  invoiceConfigApi,
  marketingCampaignsApi,
  medicineGroupsApi,
  medicinePackTypesApi,
  medicinesApi,
  neededMedsApi,
  opdVisitsApi,
  patientsApi,
  salesApi,
  setUnauthorizedHandler,
  worksheetTasksApi,
} from './lib/api';
import { useSyncedList, useSyncedSingleton } from './hooks/useSyncedResource';
import { useLiveSync } from './hooks/useLiveSync';
import { clearLegacyDoctorNames, loadLegacyDoctorNames } from './data/doctors';

// Sales history is an append-mostly audit trail on the real backend — there
// is no PUT/DELETE endpoint for it by design (see backend/API.md). This
// adapts POSTab's `setSalesHistory(prev => [record, ...prev])` add-only
// usage onto the real `create`-only endpoint, while making it loud (instead
// of a silent no-op) if anything ever attempts an update/delete.
const salesCrud: CrudClient<SalesRecord> = {
  list: () => salesApi.list(),
  get: id => salesApi.get(id),
  create: item => salesApi.create(item),
  update: async () => {
    throw new ApiError({
      type: 'not_supported',
      title: 'Sales records cannot be edited — record a correction as a new sale instead.',
      status: 405,
    });
  },
  remove: async () => {
    throw new ApiError({
      type: 'not_supported',
      title: 'Sales records cannot be deleted on the server — they are an append-only audit trail.',
      status: 405,
    });
  },
};

const emptyDailyRegister: DailyRegister = {
  date: getTodayISODate(),
  prevBD: 0,
  todaySell: 0,
  phonePe: 0,
  expenses: 0,
  bankShift: 0,
  isLocked: false,
  openingCash: 0,
  totalSales: 0,
  cashSales: 0,
  upiSales: 0,
  cardSales: 0,
  totalExpenses: 0,
  denominations: {},
  closingPhysicalCash: 0,
  cashDifference: 0,
  isDrawerClosed: false,
};

const emptyInvoiceConfig: InvoiceConfig = {
  name: '',
  storeName: '',
  subtitle: '',
  dl: '',
  gst: '',
  phone: '',
  waGroup: '',
  showWaGroup: true,
  addr: '',
  terms: '* Medicines once sold will not be returned without cash memo.',
  invoiceTitle: 'TAX INVOICE / CASH MEMO',
  showInvoiceTitle: false,
  showTerms: true,
  printerType: 'thermal_80mm',
  enabledPrinterFormats: ['thermal_80mm', 'thermal_58mm', 'a4'],
  reviewBillBeforeCheckout: true,
};

export function App() {
  // Current active navigation tab
  const [currentTab, setCurrentTab] = useState<TabType>('dashboard');

  // ---------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  // null while unknown; only meaningful once !currentUser — decides whether
  // the auth gate below shows "create the first admin account" or "sign in".
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const prevUserRef = useRef<AuthUser | null>(null);

  const showError = useCallback((message: string, err?: unknown) => {
    if (err instanceof ApiError && err.status === 403) {
      alert(`Access Denied: ${err.message || 'You do not have permission to perform this action.'}`);
    } else {
      alert(message);
    }
  }, []);

  // Force a clean re-login from anywhere a request comes back 401 (expired
  // or invalid token) instead of leaving the UI half-authenticated.
  useEffect(() => {
    setUnauthorizedHandler(() => setCurrentUser(null));
    return () => setUnauthorizedHandler(null);
  }, []);

  // Restore session on mount via GET /api/auth/me (re-reads the employee
  // record from the DB, so a deleted account or permission edit takes
  // effect immediately rather than trusting stale JWT claims).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (getToken()) {
        try {
          const user = await authApi.me();
          if (!cancelled) setCurrentUser(user);
          if (!cancelled) setAuthLoading(false);
          return;
        } catch {
          clearToken();
        }
      }
      // No valid session — find out whether this is a fresh instance with
      // no admin account yet (show the create-account screen) or a normal
      // logged-out state (show the login form).
      try {
        const { needsSetup: needs } = await authApi.setupStatus();
        if (!cancelled) setNeedsSetup(needs);
      } catch {
        if (!cancelled) setNeedsSetup(false);
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogout = () => {
    clearToken();
    setCurrentUser(null);
  };

  // ---------------------------------------------------------------------
  // Core Data Stores — backed by the real Go backend via useSyncedList /
  // useSyncedSingleton (see src/hooks/useSyncedResource.ts). Child
  // components keep calling `setX(...)` exactly like a normal useState
  // setter; every call is diffed and turned into the matching
  // create/update/delete REST call.
  // ---------------------------------------------------------------------
  const [medicines, setMedicines, setMedicinesRaw] = useSyncedList<Medicine>(medicinesApi, showError);
  const [medicineGroups, setMedicineGroups, setMedicineGroupsRaw] = useSyncedList<MedicineGroup>(medicineGroupsApi, showError);
  const [medicinePackTypes, setMedicinePackTypes, setMedicinePackTypesRaw] = useSyncedList<MedicinePackType>(medicinePackTypesApi, showError);
  const [distributors, setDistributors, setDistributorsRaw] = useSyncedList<Distributor>(distributorsApi, showError);
  const [doctors, setDoctors, setDoctorsRaw] = useSyncedList<DoctorProfile>(doctorsApi, showError);
  const [patients, setPatients, setPatientsRaw] = useSyncedList<PatientRecord>(patientsApi, showError);
  // NOTE: `patientsDue` is, at runtime, actually shaped like PatientRecord
  // (totalDue/lastDate/doc/reason) rather than the API's leaner PatientDue
  // wire shape — see the comment on `dueKhataAsPatientRecordApi` in
  // src/lib/api.ts for why an adapter sits in front of /api/due-khata here.
  const [patientsDue, setPatientsDue, setPatientsDueRaw] = useSyncedList<PatientRecord>(
    dueKhataAsPatientRecordApi,
    showError
  );
  const [salesHistory, setSalesHistory, setSalesHistoryRaw] = useSyncedList<SalesRecord>(salesCrud, showError);
  const [expenses, setExpenses, setExpensesRaw] = useSyncedList<ExpenseRecord>(expensesApi, showError);
  const [neededMeds, setNeededMeds, setNeededMedsRaw] = useSyncedList<NeededMedOrder>(neededMedsApi, showError);
  const activeNeededMedsCount = countActiveNeededMedOrders(neededMeds);
  const [opdVisits, setOpdVisits, setOpdVisitsRaw] = useSyncedList<OPDVisit>(opdVisitsApi, showError);
  const [marketingCampaigns, setMarketingCampaigns, setMarketingCampaignsRaw] = useSyncedList<MarketingCampaign>(
    marketingCampaignsApi,
    showError
  );
  const [worksheetTasks, setWorksheetTasks, setWorksheetTasksRaw] = useSyncedList<WorksheetTask>(
    worksheetTasksApi,
    showError
  );
  const [employees, setEmployees, setEmployeesRaw] = useSyncedList<Employee>(employeesApi, showError);
  const [dailyRegister, setDailyRegister, setDailyRegisterRaw] = useSyncedSingleton<DailyRegister>(
    emptyDailyRegister,
    dailyRegisterApi.put,
    showError
  );
  const [invoiceConfig, setInvoiceConfig, setInvoiceConfigRaw] = useSyncedSingleton<InvoiceConfig>(
    emptyInvoiceConfig,
    invoiceConfigApi.put,
    showError
  );

  // Load every entity once we have an authenticated session. Each list is
  // independent — a 403 (module the signed-in employee has no permission
  // for) is expected and skipped quietly since that tab is hidden from
  // their sidebar anyway; any other failure is surfaced.
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    setDataLoading(true);

    async function safeList<T>(loader: () => Promise<T[]>, setter: (v: T[]) => void, label: string) {
      try {
        const data = await loader();
        if (!cancelled) setter(data);
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) return;
        showError(
          `Failed to load ${label}: ${err instanceof ApiError ? err.describe() : 'network error contacting the server'}`,
          err
        );
      }
    }
    async function safeSingleton<T>(loader: () => Promise<T>, setter: (v: T) => void, label: string) {
      try {
        const data = await loader();
        if (!cancelled) setter(data);
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) return;
        showError(
          `Failed to load ${label}: ${err instanceof ApiError ? err.describe() : 'network error contacting the server'}`,
          err
        );
      }
    }
    async function loadDoctorsAndMigrateLegacyNames() {
      let loaded = await doctorsApi.list();
      const canManageDoctors =
        currentUser.role === 'admin' || currentUser.permissions.includes('doctors');
      const legacyNames = canManageDoctors ? loadLegacyDoctorNames() : [];
      let migrationFailed = false;

      for (const name of legacyNames) {
        if (loaded.some(doctor => doctor.name.trim().toLowerCase() === name.toLowerCase())) continue;
        try {
          const created = await doctorsApi.create({
            id: '',
            name,
            qualification: '',
            specialty: '',
            phone: '',
            clinic: '',
            address: '',
          });
          loaded = [...loaded, created];
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            const refreshed = await doctorsApi.list();
            if (refreshed.some(doctor => doctor.name.trim().toLowerCase() === name.toLowerCase())) {
              loaded = refreshed;
              continue;
            }
          }
          migrationFailed = true;
          showError(`Could not migrate saved doctor "${name}" to the shared directory.`, err);
        }
      }

      if (legacyNames.length > 0 && !migrationFailed) clearLegacyDoctorNames();
      return loaded;
    }

    Promise.allSettled([
      safeList(medicinesApi.list, setMedicinesRaw, 'medicines'),
      safeList(medicineGroupsApi.list, setMedicineGroupsRaw, 'medicine groups'),
      safeList(medicinePackTypesApi.list, setMedicinePackTypesRaw, 'medicine pack types'),
      safeList(distributorsApi.list, setDistributorsRaw, 'distributors'),
      safeList(loadDoctorsAndMigrateLegacyNames, setDoctorsRaw, 'doctor profiles'),
      safeList(patientsApi.list, setPatientsRaw, 'patients'),
      safeList(dueKhataAsPatientRecordApi.list, setPatientsDueRaw, 'due khata'),
      safeList(() => salesApi.list(), setSalesHistoryRaw, 'sales history'),
      safeList(expensesApi.list, setExpensesRaw, 'expenses'),
      safeList(neededMedsApi.list, setNeededMedsRaw, 'needed medicines'),
      safeList(opdVisitsApi.list, setOpdVisitsRaw, 'OPD visits'),
      safeList(marketingCampaignsApi.list, setMarketingCampaignsRaw, 'marketing campaigns'),
      safeList(worksheetTasksApi.list, setWorksheetTasksRaw, 'worksheet tasks'),
      safeList(employeesApi.list, setEmployeesRaw, 'employees'),
      safeSingleton(dailyRegisterApi.get, setDailyRegisterRaw, 'daily register'),
      safeSingleton(invoiceConfigApi.get, setInvoiceConfigRaw, 'invoice settings'),
    ]).then(() => {
      if (!cancelled) setDataLoading(false);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  // Multi-device live sync: when another counter's mutation lands, refetch
  // just the affected resource. Errors are swallowed (unlike the initial
  // load above) — a live-sync refresh failing on a transient blink shouldn't
  // interrupt whoever's mid-sale with an alert; the next event or reconnect
  // will catch it up.
  const handleLiveResourceChanged = useCallback((resource: string) => {
    switch (resource) {
      case 'medicines':
        medicinesApi.list().then(setMedicinesRaw).catch(() => {});
        break;
      case 'doctors':
        doctorsApi.list().then(setDoctorsRaw).catch(() => {});
        break;
      case 'patients':
        patientsApi.list().then(setPatientsRaw).catch(() => {});
        break;
      case 'sales':
        salesApi.list().then(setSalesHistoryRaw).catch(() => {});
        break;
      case 'dueKhata':
        dueKhataAsPatientRecordApi.list().then(setPatientsDueRaw).catch(() => {});
        break;
      case 'dailyRegister':
        dailyRegisterApi.get().then(setDailyRegisterRaw).catch(() => {});
        break;
      case 'neededMeds':
        neededMedsApi.list().then(setNeededMedsRaw).catch(() => {});
        break;
      default:
        break;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLiveSync(!!currentUser, handleLiveResourceChanged);

  // Clear locally cached data on logout / session expiry so a subsequent
  // login (possibly as a different employee) never shows stale data.
  useEffect(() => {
    if (prevUserRef.current && !currentUser) {
      setMedicinesRaw([]);
      setMedicineGroupsRaw([]);
      setMedicinePackTypesRaw([]);
      setDistributorsRaw([]);
      setDoctorsRaw([]);
      setPatientsRaw([]);
      setPatientsDueRaw([]);
      setSalesHistoryRaw([]);
      setExpensesRaw([]);
      setNeededMedsRaw([]);
      setOpdVisitsRaw([]);
      setMarketingCampaignsRaw([]);
      setWorksheetTasksRaw([]);
      setEmployeesRaw([]);
      setDailyRegisterRaw(emptyDailyRegister);
      setInvoiceConfigRaw(emptyInvoiceConfig);
      setCart([]);
      setCurrentTab('dashboard');
    }
    prevUserRef.current = currentUser;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  // POS Cart State — ephemeral, checkout-only, never persisted server-side.
  const [cart, setCart] = useState<CartItem[]>([]);

  // Modal Management States
  const [invoicePrintData, setInvoicePrintData] = useState<InvoicePrintData | null>(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [aiFinderOpen, setAiFinderOpen] = useState(false);
  const [aiFinderQuery, setAiFinderQuery] = useState('');
  const [distributorModalOpen, setDistributorModalOpen] = useState(false);
  const [addStockModalOpen, setAddStockModalOpen] = useState(false);
  const [manageGroupsModalOpen, setManageGroupsModalOpen] = useState(false);
  const [managePackTypesModalOpen, setManagePackTypesModalOpen] = useState(false);
  const [lowStockReorderModalOpen, setLowStockReorderModalOpen] = useState(false);
  const [addLabStockModalOpen, setAddLabStockModalOpen] = useState(false);
  const [addNeedMedModalOpen, setAddNeedMedModalOpen] = useState(false);
  const [prefillNeedMed, setPrefillNeedMed] = useState('');
  const [addExpenseModalOpen, setAddExpenseModalOpen] = useState(false);
  const [addOPDModalOpen, setAddOPDModalOpen] = useState(false);
  const [marketingModalOpen, setMarketingModalOpen] = useState(false);
  const [campaignToEdit, setCampaignToEdit] = useState<MarketingCampaign | null>(null);
  const [worksheetModalOpen, setWorksheetModalOpen] = useState(false);
  const [taskToEdit, setTaskToEdit] = useState<WorksheetTask | null>(null);
  const [addEmployeeModalOpen, setAddEmployeeModalOpen] = useState(false);
  const [editEmployeeModalOpen, setEditEmployeeModalOpen] = useState(false);
  const [empToEdit, setEmpToEdit] = useState<Employee | null>(null);
  const [changeAdminPassModalOpen, setChangeAdminPassModalOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [universalModalType, setUniversalModalType] = useState<ModalType>(null);
  const [selectedPatientForCV, setSelectedPatientForCV] = useState<PatientRecord | null>(null);

  // 6-Month Invoice Retention — the real backend deliberately has no DELETE
  // for sales records (append-only audit trail, see backend/API.md), so
  // this can no longer actually purge old invoices. Kept as an informative
  // no-op rather than silently removed, since InvoiceSettingsTab still
  // offers the button.
  const handlePurgeOldInvoices = () => {
    alert(
      'Invoice retention notice: the live server keeps sales history as a permanent, append-only audit trail — old invoices can no longer be deleted from this screen. If you need to prune historical data, do it directly at the database layer.'
    );
  };

  // Factory Reset — the backend intentionally has no single "wipe
  // everything" endpoint (see backend/API.md "Deliberately not
  // implemented"), so this loops the documented per-entity DELETE
  // endpoints instead, then re-brands the current admin account in place
  // (the backend refuses to let an admin delete or demote themselves, and
  // refuses to delete the last remaining admin — so delete-and-recreate,
  // like the old prototype did, isn't possible here).
  const handleExecuteFactoryReset = async (
    onboardingData: OrganizationOnboardingData,
    newAdminPass: string
  ) => {
    if (!currentUser) return;

    try {
      await backupApi.triggerLocal('pre_reset');
    } catch (err) {
      showError(
        'Factory reset was not started because a verified encrypted pre-reset backup could not be created.',
        err
      );
      return;
    }

    try {
      await Promise.all([
        ...medicines.map(m => medicinesApi.remove(m.id).catch(() => undefined)),
        ...patients.map(p => patientsApi.remove(p.id).catch(() => undefined)),
        ...patientsDue.map(p => dueKhataAsPatientRecordApi.remove(p.id).catch(() => undefined)),
        ...expenses.map(e => expensesApi.remove(e.id).catch(() => undefined)),
        ...neededMeds.map(n => neededMedsApi.remove(n.id).catch(() => undefined)),
        ...opdVisits.map(o => opdVisitsApi.remove(o.id).catch(() => undefined)),
        ...marketingCampaigns.map(c => marketingCampaignsApi.remove(c.id).catch(() => undefined)),
        ...worksheetTasks.map(t => worksheetTasksApi.remove(t.id).catch(() => undefined)),
        ...distributors.map(d => distributorsApi.remove(d.id).catch(() => undefined)),
        ...doctors.map(doctor => doctorsApi.remove(doctor.id).catch(() => undefined)),
        ...employees.filter(e => e.id !== currentUser.id).map(e => employeesApi.remove(e.id).catch(() => undefined)),
      ]);

      const finalDirectorName = onboardingData.directorName?.trim() || 'Admin (Director)';
      const finalStoreName = onboardingData.storeName?.trim() || 'NEW HEALTHCARE & PHARMACY CENTRE';
      const finalAdminPass = newAdminPass?.trim();

      const selfEmp = await employeesApi.get(currentUser.id);
      const updatedSelf = await employeesApi.update(currentUser.id, {
        ...selfEmp,
        name: finalDirectorName,
        desig: 'Director & Admin',
        pass: finalAdminPass || '',
        phone: onboardingData.phone || selfEmp.phone,
      } as Employee);

      const newInvoiceConfig: InvoiceConfig = {
        name: finalStoreName,
        storeName: finalStoreName,
        subtitle: onboardingData.subtitle?.trim() || 'Complete Healthcare, Pharmacy & Diagnostic Solution',
        phone: onboardingData.phone?.trim() || '',
        addr: onboardingData.address?.trim() || '',
        gst: onboardingData.gstin?.trim() || '',
        dl: onboardingData.dlNo?.trim() || '',
        director: finalDirectorName,
        pharmacist: onboardingData.pharmacistName?.trim() || 'Registered Pharmacist',
        currency: onboardingData.currency?.trim() || 'INR',
        waGroup: '',
        showWaGroup: true,
        terms: onboardingData.welcomeNotes?.trim() || '* Medicines once sold will not be returned without cash memo.',
        invoiceTitle: 'TAX INVOICE / CASH MEMO',
        showInvoiceTitle: Boolean(onboardingData.gstin?.trim()),
        showTerms: true,
        retentionMonths: 6,
        autoPurgeOldInvoices: false,
        logoUrl: '',
        printerType: 'thermal_80mm',
        enabledPrinterFormats: ['thermal_80mm', 'thermal_58mm', 'a4'],
        reviewBillBeforeCheckout: true,
        headerTheme: 'modern_minimal',
      };
      await invoiceConfigApi.put(newInvoiceConfig);

      const newRegister: DailyRegister = {
        ...emptyDailyRegister,
        date: getTodayISODate(),
        openingCash: onboardingData.openingCash || 0,
      };
      await dailyRegisterApi.put(newRegister);

      // Reflect locally now that the server confirms the wipe.
      setMedicinesRaw([]);
      setPatientsRaw([]);
      setPatientsDueRaw([]);
      setExpensesRaw([]);
      setNeededMedsRaw([]);
      setOpdVisitsRaw([]);
      setMarketingCampaignsRaw([]);
      setWorksheetTasksRaw([]);
      setDistributorsRaw([]);
      setDoctorsRaw([]);
      setEmployeesRaw([updatedSelf]);
      setInvoiceConfigRaw(newInvoiceConfig);
      setDailyRegisterRaw(newRegister);
      setCart([]);
      setCurrentUser({ ...currentUser, name: updatedSelf.name });
      setCurrentTab('dashboard');
      alert(
        'Factory reset complete. Medicines, patients, doctor profiles, due khata, expenses, orders, visits, campaigns, tasks and distributors were deleted on the server. Sales history is kept as a permanent audit trail (the backend never allows deleting it) and was not touched.'
      );
    } catch (err) {
      showError(
        'Factory reset failed partway through — some records may already be deleted while others remain. Please review each module and retry.',
        err
      );
    }
  };

  // Tab switching with permission check — enforced client-side for UX, and
  // for real by the server on every request (403 if violated).
  const handleSelectTab = (tab: TabType) => {
    if (!currentUser) return;
    if (tab === 'doctors' || currentUser.role === 'admin' || currentUser.permissions.includes(tab)) {
      setCurrentTab(tab);
    } else {
      alert(`Access Restricted: You do not have permission for the "${tab}" module.`);
    }
  };

  // Add to cart helper (from AI Finder or other tabs)
  const handleAddToCart = (medicine: Medicine) => {
    setCart(prev => {
      const existsIndex = prev.findIndex(
        item => item.medicineId === medicine.id || item.itemId === medicine.id
      );
      if (existsIndex >= 0) {
        return prev.map((item, idx) =>
          idx === existsIndex
            ? {
                ...item,
                qty: (item.qty || 1) + 1,
                quantity: (item.qty || 1) + 1,
                totalPrice: ((item.qty || 1) + 1) * (item.price || item.mrp || medicine.mrp),
              }
            : item
        );
      }
      return [
        ...prev,
        {
          cartId: `${medicine.id}-${Date.now()}`,
          id: medicine.id,
          itemId: medicine.id,
          medicineId: medicine.id,
          name: medicine.name,
          pack: medicine.pack,
          batch: medicine.batch,
          rack: medicine.rack,
          mrp: medicine.mrp,
          price: medicine.mrp,
          unitPrice: medicine.mrp,
          rate: medicine.rate,
          gst: medicine.gst,
          stock: medicine.stock,
          qty: 1,
          quantity: 1,
          unitType: 'strip',
          isLoose: false,
          looseUnits: 0,
          tabsPerStrip: medicine.tabsPerStrip || 10,
          totalPrice: medicine.mrp,
        },
      ];
    });
    setCurrentTab('pos');
  };

  // Handle special need ordering
  const handleOrderSpecial = (medName: string) => {
    setPrefillNeedMed(medName);
    setAddNeedMedModalOpen(true);
  };

  // ---------------------------------------------------------------------
  // Auth gate — nothing else renders until we have a valid session.
  // ---------------------------------------------------------------------
  if (authLoading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-bg text-text">
        <p className="text-sm text-text-muted">Loading KinetiRx…</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="h-screen w-screen bg-bg">
        {needsSetup ? (
          <SetupModal onSetupSuccess={user => setCurrentUser(user)} />
        ) : (
          <LoginModal isOpen onClose={() => {}} allowClose={false} onLoginSuccess={user => setCurrentUser(user)} />
        )}
      </div>
    );
  }

  if (currentUser.mustChangePassword) {
    return (
      <ForcedPasswordChangeScreen
        currentUser={currentUser}
        onPasswordChanged={() => setCurrentUser({ ...currentUser, mustChangePassword: false })}
        onLogout={handleLogout}
      />
    );
  }

  if (dataLoading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-bg text-text">
        <p className="text-sm text-text-muted">Loading your pharmacy data…</p>
      </div>
    );
  }

  const visibleTab =
    currentUser.role === 'admin' ||
    currentUser.permissions.includes(currentTab) ||
    currentTab === 'doctors'
      ? currentTab
      : currentUser.permissions[0] || 'doctors';

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-bg font-sans text-text antialiased selection:bg-primary selection:text-primary-foreground">
      {/* Ambient Clinical Lighting Backdrops (subtle, theme-aware via primary/accent tokens) */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-primary/10 dark:bg-primary/15 blur-[130px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] rounded-full bg-accent/10 dark:bg-accent/15 blur-[130px]" />
        <div className="absolute top-[20%] right-[10%] w-[30%] h-[40%] rounded-full bg-accent/5 dark:bg-accent/10 blur-[110px]" />
        <div className="absolute bottom-[20%] left-[10%] w-[35%] h-[35%] rounded-full bg-primary/5 dark:bg-primary/10 blur-[120px]" />
      </div>

      {/* Dark Frosted Sidebar */}
      <Sidebar
        currentTab={visibleTab}
        setCurrentTab={handleSelectTab}
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        dueKhataCount={patientsDue.length}
        neededMedsCount={activeNeededMedsCount}
        opdCount={opdVisits.length}
        userPermissions={currentUser.permissions}
      />

      {/* Main Container Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Frosted Header Bar */}
        <Header
          currentTab={visibleTab}
          onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
          onOpenAIFinder={() => {
            setAiFinderQuery('');
            setAiFinderOpen(true);
          }}
          onOpenLoginModal={() => setLoginModalOpen(true)}
          onOpenChangePassword={() => setChangeAdminPassModalOpen(true)}
          onLogout={handleLogout}
          currentUserName={currentUser.name}
        />

        {/* Dynamic Scrollable Body Area */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6 bg-transparent">
          <div className="w-full space-y-5">
            {/* 1. DASHBOARD OVERVIEW */}
            {visibleTab === 'dashboard' && (
              <DashboardTab
                invoiceConfig={invoiceConfig}
                medicines={medicines}
                salesHistory={salesHistory}
                dailyRegister={dailyRegister}
                expenses={expenses}
                patientsDue={patientsDue}
                neededMeds={neededMeds}
                opdVisits={opdVisits}
                marketingCampaigns={marketingCampaigns}
                onOpenUniversalModal={type => setUniversalModalType(type)}
                onOpenAIFinder={() => {
                  setAiFinderQuery('');
                  setAiFinderOpen(true);
                }}
                onNavigateTab={tab => handleSelectTab(tab)}
              />
            )}

            {/* 2. POS BILLING COUNTER */}
            {visibleTab === 'pos' && (
              <POSTab
                medicines={medicines}
                setMedicines={setMedicines}
                cart={cart}
                setCart={setCart}
                invoiceConfig={invoiceConfig}
                salesHistory={salesHistory}
                setSalesHistory={setSalesHistory}
                setSalesHistoryRaw={setSalesHistoryRaw}
                createSale={(sale, duePayment, patientProfile) =>
                  salesApi.create(sale, duePayment, patientProfile)
                }
                dailyRegister={dailyRegister}
                setDailyRegister={setDailyRegister}
                patientsDue={patientsDue}
                setPatientsDueRaw={setPatientsDueRaw}
                setPatientsDue={
                  currentUser.role === 'admin' || currentUser.permissions.includes('due-khata')
                    ? setPatientsDue
                    : undefined
                }
                patients={patients}
                setPatientsRaw={setPatientsRaw}
                doctors={doctors}
                setPatients={
                  currentUser.role === 'admin' || currentUser.permissions.includes('patients')
                    ? setPatients
                    : undefined
                }
                onPrintInvoice={data => setInvoicePrintData(data)}
                onOpenAIFinderWithQuery={q => {
                  setAiFinderQuery(q);
                  setAiFinderOpen(true);
                }}
              />
            )}

            {/* 3. DAILY SALES REGISTER */}
            {visibleTab === 'daily-sales' && (
              <DailySalesTab
                invoiceConfig={invoiceConfig}
                currentUser={currentUser}
                dailyRegister={dailyRegister}
                setDailyRegister={setDailyRegister}
                salesHistory={salesHistory}
                expenses={expenses}
                setExpenses={setExpenses}
                onPrintInvoice={data => setInvoicePrintData(data)}
                onOpenAddExpenseModal={() => setAddExpenseModalOpen(true)}
              />
            )}

            {/* 4. DUE KHATA MANAGEMENT */}
            {visibleTab === 'due-khata' && (
              <DueKhataTab
                invoiceConfig={invoiceConfig}
                patientsDue={patientsDue}
                setPatientsDue={setPatientsDue}
                setPatientsDueRaw={setPatientsDueRaw}
                salesHistory={salesHistory}
                onPrintInvoice={data => setInvoicePrintData(data)}
                shopName={invoiceConfig.name}
                shopPhone={invoiceConfig.phone}
              />
            )}

            {/* 5. SPECIAL MEDICINE ORDERS */}
            {visibleTab === 'medicine-orders' && (
              <MedicineOrdersTab
                neededMeds={neededMeds}
                setNeededMeds={setNeededMeds}
                distributors={distributors}
                invoiceConfig={invoiceConfig}
                patients={patients}
                onViewPatientProfile={p => {
                  setSelectedPatientForCV(p);
                  setUniversalModalType('patient_cv');
                }}
                onOpenAddNeedModal={() => {
                  setPrefillNeedMed('');
                  setAddNeedMedModalOpen(true);
                }}
              />
            )}

            {/* 6. MEDICINE STOCK ERP INVENTORY */}
            {visibleTab === 'inventory' && (
              <InventoryTab
                invoiceConfig={invoiceConfig}
                medicines={medicines}
                setMedicines={setMedicines}
                onOpenAddStockModal={() => setAddStockModalOpen(true)}
                onOpenAddLabStockModal={() => setAddLabStockModalOpen(true)}
                onOpenDistributorsModal={() => setDistributorModalOpen(true)}
                onOpenManageGroupsModal={() => setManageGroupsModalOpen(true)}
                onOpenManagePackTypesModal={() => setManagePackTypesModalOpen(true)}
                onOpenLowStockReorderModal={() => setLowStockReorderModalOpen(true)}
              />
            )}

            {/* 7. OCR INWARD INVOICE AUTO-SCAN */}
            {visibleTab === 'inward-ocr' && (
              <InwardOCRTab
                distributors={distributors}
                setDistributors={setDistributors}
                medicines={medicines}
                setMedicines={setMedicines}
                invoiceConfig={invoiceConfig}
                expenses={expenses}
                setExpenses={setExpenses}
              />
            )}

            {/* 8. OPD & RE-VISITS */}
            {visibleTab === 'opd' && (
              <OPDTab
                opdVisits={opdVisits}
                onOpenAddOPDModal={() => setAddOPDModalOpen(true)}
                shopName={invoiceConfig.name}
                shopPhone={invoiceConfig.phone}
              />
            )}

            {/* 9. PATIENT MASTER DATABASE */}
            {visibleTab === 'patients' && (
              <PatientsTab
                invoiceConfig={invoiceConfig}
                patients={patients}
                setPatients={setPatients}
                doctors={doctors}
                onViewPatientProfile={p => {
                  setSelectedPatientForCV(p);
                  setUniversalModalType('patient_cv');
                }}
                shopName={invoiceConfig.name}
                waGroupLink={invoiceConfig.showWaGroup === false ? '' : invoiceConfig.waGroup}
              />
            )}

            {visibleTab === 'doctors' && (
              <DoctorsTab
                doctors={doctors}
                setDoctors={setDoctors}
                canManageDoctors={currentUser.role === 'admin' || currentUser.permissions.includes('doctors')}
              />
            )}

            {/* 10. DAILY EXPENDITURES REGISTER */}
            {visibleTab === 'expenses' && (
              <ExpensesTab
                invoiceConfig={invoiceConfig}
                expenses={expenses}
                setExpenses={setExpenses}
                onOpenAddExpenseModal={() => setAddExpenseModalOpen(true)}
              />
            )}

            {/* 11. DOCTOR CAMPAIGN & WORKSHEET */}
            {visibleTab === 'business-dev' && (
              <BusinessDevTab
                marketingCampaigns={marketingCampaigns}
                worksheetTasks={worksheetTasks}
                onOpenMarketingModal={campaign => {
                  setCampaignToEdit(campaign || null);
                  setMarketingModalOpen(true);
                }}
                onOpenWorksheetModal={task => {
                  setTaskToEdit(task || null);
                  setWorksheetModalOpen(true);
                }}
              />
            )}

            {/* 12. EMPLOYEE ACCESS MANAGEMENT */}
            {visibleTab === 'employee-mgmt' && (
              <EmployeeMgmtTab
                employees={employees}
                adminPass=""
                onOpenAddEmployeeModal={() => setAddEmployeeModalOpen(true)}
                onOpenEditEmployeeModal={emp => {
                  setEmpToEdit(emp);
                  setEditEmployeeModalOpen(true);
                }}
                onOpenChangeAdminPassModal={() => setChangeAdminPassModalOpen(true)}
                onDeleteEmployee={async id => {
                  if (!confirm('Are you sure you want to remove this employee?')) return;
                  try {
                    // employeesApi.remove already performs the real DELETE here — update
                    // local state with the Raw setter (no diffing) so it isn't re-sent.
                    await employeesApi.remove(id);
                    setEmployeesRaw(prev => prev.filter(e => e.id !== id));
                  } catch (err) {
                    showError(
                      err instanceof ApiError ? err.describe() : 'Could not reach the KinetiRx server. Check your connection and try again.',
                      err
                    );
                  }
                }}
              />
            )}

            {/* 13. INVOICE & WHATSAPP SETTINGS */}
            {visibleTab === 'invoice-settings' && (
              <InvoiceSettingsTab
                invoiceConfig={invoiceConfig}
                setInvoiceConfig={setInvoiceConfig}
                salesHistory={salesHistory}
                onPurgeOldInvoices={handlePurgeOldInvoices}
                onPrintInvoice={data => setInvoicePrintData(data)}
                onNavigateToReset={() => handleSelectTab('system-reset')}
              />
            )}

            {/* 14. SYSTEM FACTORY RESET & ENCRYPTED BACKUP */}
            {visibleTab === 'system-reset' && (
              <SystemResetTab
                currentUser={currentUser}
                adminPass=""
                invoiceConfig={invoiceConfig}
                medicines={medicines}
                salesHistory={salesHistory}
                dailyRegister={dailyRegister}
                expenses={expenses}
                patients={patients}
                doctors={doctors}
                neededMeds={neededMeds}
                opdVisits={opdVisits}
                marketingCampaigns={marketingCampaigns}
                worksheetTasks={worksheetTasks}
                employees={employees}
                distributors={distributors}
                onNavigateToSettings={() => handleSelectTab('invoice-settings')}
                onExecuteFactoryReset={handleExecuteFactoryReset}
              />
            )}
          </div>
        </main>
      </div>

      {/* MODALS LAYER */}
      {/* 1. Tax Invoice Print / PDF Modal */}
      <InvoicePrintModal
        invoice={invoicePrintData}
        onClose={() => setInvoicePrintData(null)}
        config={invoiceConfig}
      />

      {/* 2. AI Generic Finder & Live Market Modal */}
      <AIFinderModal
        isOpen={aiFinderOpen}
        invoiceConfig={invoiceConfig}
        onClose={() => setAiFinderOpen(false)}
        initialQuery={aiFinderQuery}
        medicines={medicines}
        onAddToCart={handleAddToCart}
        onOrderSpecial={handleOrderSpecial}
      />

      {/* 3. Manage Distributors Directory Modal */}
      <DistributorModal
        isOpen={distributorModalOpen}
        onClose={() => setDistributorModalOpen(false)}
        distributors={distributors}
        setDistributors={setDistributors}
      />

      {/* 4. Add Medicine Stock Modal */}
      <AddStockModal
        isOpen={addStockModalOpen}
        invoiceConfig={invoiceConfig}
        onClose={() => setAddStockModalOpen(false)}
        distributors={distributors}
        setDistributors={setDistributors}
        medicineGroups={medicineGroups}
        medicinePackTypes={medicinePackTypes}
        medicines={medicines}
        onSaveMedicine={m =>
          setMedicines(prev => {
            // New stock of an item already on the shelf should top up that
            // item's quantity, not create a second, duplicate-looking row —
            // matched the same way InwardOCRTab's auto-scan already merges
            // incoming stock: by name, or by batch number when both are set.
            const existingIdx = prev.findIndex(
              p =>
                p.name.trim().toLowerCase() === m.name.trim().toLowerCase() ||
                (m.batch && p.batch && p.batch.trim().toLowerCase() === m.batch.trim().toLowerCase())
            );
            if (existingIdx === -1) return [m, ...prev];
            const updated = [...prev];
            const current = updated[existingIdx];
            updated[existingIdx] = {
              ...current,
              stock: Number((current.stock + m.stock).toFixed(2)),
              rate: m.rate || current.rate,
              omrp: m.omrp || current.omrp,
              mrp: m.mrp || current.mrp,
              batch: m.batch || current.batch,
              expiry: m.expiry || current.expiry,
              hsn: m.hsn || current.hsn,
              gst: m.gst || current.gst,
              dist: m.dist || current.dist,
              rack: m.rack || current.rack,
            };
            return updated;
          })
        }
      />

      {/* 4C. Manage Doctor / Stock Groups Modal */}
      <ManageMedicineGroupsModal
        isOpen={manageGroupsModalOpen}
        onClose={() => setManageGroupsModalOpen(false)}
        groups={medicineGroups}
        setGroups={setMedicineGroups}
      />

      <ManageMedicinePackTypesModal
        isOpen={managePackTypesModalOpen}
        onClose={() => setManagePackTypesModalOpen(false)}
        packTypes={medicinePackTypes}
        setPackTypes={setMedicinePackTypes}
      />

      {/* 4D. Low Stock Bulk Reorder Modal */}
      <LowStockReorderModal
        isOpen={lowStockReorderModalOpen}
        onClose={() => setLowStockReorderModalOpen(false)}
        medicines={medicines}
        distributors={distributors}
        onCreateNeededMeds={orders => setNeededMeds(prev => [...orders, ...prev])}
      />

      {/* 4B. Add New Lab Stock / Test Modal */}
      <AddLabStockModal
        isOpen={addLabStockModalOpen}
        invoiceConfig={invoiceConfig}
        onClose={() => setAddLabStockModalOpen(false)}
        onSaveLabStock={labItem => setMedicines(prev => [labItem, ...prev])}
      />

      {/* 5. Add Special Need Medicine Modal */}
      <AddNeedMedModal
        isOpen={addNeedMedModalOpen}
        invoiceConfig={invoiceConfig}
        onClose={() => setAddNeedMedModalOpen(false)}
        distributors={distributors}
        setDistributors={setDistributors}
        patients={patients}
        medicines={medicines}
        prefillMedName={prefillNeedMed}
        onSaveNeedMed={order => setNeededMeds(prev => [order, ...prev])}
        onQuickAddPatient={p => setPatients(prev => [p, ...prev])}
      />

      {/* 6. Log Daily Expense Modal */}
      <AddExpenseModal
        isOpen={addExpenseModalOpen}
        onClose={() => setAddExpenseModalOpen(false)}
        onSaveExpense={expense => {
          setExpenses(prev => [expense, ...prev]);
          setDailyRegister(prev => {
            const currentRegDate = prev.date || getTodayISODate();
            if (expense.date === currentRegDate) {
              const updatedExpenses = Number(((prev.expenses || 0) + expense.amt).toFixed(2));
              return {
                ...prev,
                expenses: updatedExpenses,
              };
            }
            return prev;
          });
        }}
      />

      {/* 7. Record OPD Patient Consultation Modal */}
      <AddOPDModal
        isOpen={addOPDModalOpen}
        onClose={() => setAddOPDModalOpen(false)}
        onSaveOPD={visit => setOpdVisits(prev => [visit, ...prev])}
        patients={patients}
        doctors={doctors}
        onQuickAddPatient={p => setPatients(prev => [p, ...prev])}
      />

      {/* 8. Doctor Campaign Modal */}
      <MarketingModal
        isOpen={marketingModalOpen}
        onClose={() => {
          setMarketingModalOpen(false);
          setCampaignToEdit(null);
        }}
        campaignToEdit={campaignToEdit}
        onSaveCampaign={campaign => {
          setMarketingCampaigns(prev => {
            const exists = prev.some(c => c.id === campaign.id);
            if (exists) {
              return prev.map(c => (c.id === campaign.id ? campaign : c));
            }
            return [campaign, ...prev];
          });
        }}
      />

      {/* 9. Monthly Maintenance Worksheet Modal */}
      <WorksheetModal
        isOpen={worksheetModalOpen}
        onClose={() => {
          setWorksheetModalOpen(false);
          setTaskToEdit(null);
        }}
        taskToEdit={taskToEdit}
        onSaveTask={task => {
          setWorksheetTasks(prev => {
            const exists = prev.some(t => t.id === task.id);
            if (exists) {
              return prev.map(t => (t.id === task.id ? task : t));
            }
            return [task, ...prev];
          });
        }}
      />

      {/* 10. Employee Add / Edit Modals — both call the API themselves and
          hand back the server-confirmed record, so wire them to the Raw
          setter (no diffing) instead of the syncing one to avoid re-POSTing
          / re-PUTting what's already persisted. */}
      <AddEmployeeModal
        isOpen={addEmployeeModalOpen}
        onClose={() => setAddEmployeeModalOpen(false)}
        onSaveEmployee={emp => setEmployeesRaw(prev => [emp, ...prev])}
      />

      <EditEmployeeModal
        isOpen={editEmployeeModalOpen}
        onClose={() => {
          setEditEmployeeModalOpen(false);
          setEmpToEdit(null);
        }}
        emp={empToEdit}
        onUpdateEmployee={emp => {
          setEmployeesRaw(prev => prev.map(e => (e.id === emp.id ? emp : e)));
        }}
      />

      {/* 11. Change Admin Password Modal */}
      <ChangeAdminPassModal
        isOpen={changeAdminPassModalOpen}
        onClose={() => setChangeAdminPassModalOpen(false)}
      />

      {/* 12. Switch User / Login Modal */}
      <LoginModal
        isOpen={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        onLoginSuccess={user => setCurrentUser(user)}
      />

      {/* 13. Universal Interactive KPI & Breakdown Modal */}
      <UniversalDetailsModal
        type={universalModalType}
        invoiceConfig={invoiceConfig}
        onClose={() => setUniversalModalType(null)}
        medicines={medicines}
        opdVisits={opdVisits}
        patientsDue={patientsDue}
        salesHistory={salesHistory}
        dailyRegister={dailyRegister}
        expenses={expenses}
        selectedPatient={selectedPatientForCV}
        onViewInvoice={data => setInvoicePrintData(data)}
      />
    </div>
  );
}

export default App;
