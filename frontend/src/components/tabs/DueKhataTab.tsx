import React, { useMemo, useState } from 'react';
import {
  CreditCard,
  Download,
  Eye,
  HandCoins,
  MessageCircle,
  Phone,
  Receipt,
  Search,
  User,
  X,
} from 'lucide-react';
import {
  DueBillsSummary,
  DueInvoiceSummary,
  DuePaymentAllocation,
  InvoiceConfig,
  InvoicePrintData,
  PatientRecord,
  SalesRecord,
} from '../../types';
import { formatPatientId, stripPatientIdPrefix } from '../../utils/patientUtils';
import {
  exportToCSV,
  formatWhatsAppPhone,
  salesRecordToInvoicePrintData,
} from '../../utils/exportCsv';
import { getCurrencySymbol, roundCurrencyAmountToWholeUnit } from '../../utils/currency';
import { getTodayISODate } from '../../utils/dateUtils';
import { SearchClearButton } from '../SearchClearButton';
import { useVirtualizedRows } from '../../hooks/useVirtualizedRows';
import { dueBillingApi } from '../../lib/api';

interface DueKhataTabProps {
  invoiceConfig?: InvoiceConfig;
  patientsDue: PatientRecord[];
  setPatientsDue: React.Dispatch<React.SetStateAction<PatientRecord[]>>;
  setPatientsDueRaw?: React.Dispatch<React.SetStateAction<PatientRecord[]>>;
  salesHistory: SalesRecord[];
  onPrintInvoice: (invoice: InvoicePrintData) => void;
  shopName: string;
  shopPhone: string;
}

interface DueInvoiceDialogState {
  patient: PatientRecord;
  summary?: DueBillsSummary;
  loading: boolean;
  error?: string;
  collectMode: boolean;
  selectedAmounts: Record<string, number>;
  paymentMethod: string;
  collecting?: boolean;
  collectionError?: string;
  collectionNotice?: string;
  paymentBills?: DuePaymentBill[];
}

interface DuePaymentBill {
  invoice: DueInvoiceSummary;
  billNo: string;
  amountPaid: number;
  roundOffAmount: number;
  balanceBeforePayment: number;
  remainingDue: number;
  paymentMethod: string;
}

export const DueKhataTab: React.FC<DueKhataTabProps> = ({
  invoiceConfig,
  patientsDue,
  setPatientsDue,
  setPatientsDueRaw,
  salesHistory,
  onPrintInvoice,
  shopName,
  shopPhone,
}) => {
  const [search, setSearch] = useState('');
  const [invoiceDialog, setInvoiceDialog] = useState<DueInvoiceDialogState | null>(null);
  const currencySymbol = getCurrencySymbol(invoiceConfig?.currency);

  const dueSearchIndex = useMemo(
    () =>
      patientsDue.map(patient => ({
        patient,
        name: patient.name.toLowerCase(),
        id: stripPatientIdPrefix(patient.id).toLowerCase(),
        phone: patient.phone,
      })),
    [patientsDue]
  );
  const filtered = useMemo(() => {
    const query = search.toLowerCase();
    const patientIdQuery = stripPatientIdPrefix(search).toLowerCase();
    return dueSearchIndex
      .filter(({ name, id, phone }) =>
        name.includes(query) || id.includes(patientIdQuery) || phone.includes(search)
      )
      .map(({ patient }) => patient);
  }, [dueSearchIndex, search]);
  const totalDueSum = useMemo(
    () => patientsDue.reduce((sum, p) => sum + p.totalDue, 0),
    [patientsDue]
  );
  const virtualRows = useVirtualizedRows<PatientRecord>(filtered, {
    rowHeight: 92,
    maxHeight: 600,
    headerHeight: 46,
  });

  const handleSendWhatsAppReminder = (p: PatientRecord) => {
    const formatted = formatWhatsAppPhone(p.phone);
    if (!formatted || formatted.length < 10) {
      alert(`Invalid phone number for ${p.name}`);
      return;
    }
    const msg = `Dear ${p.name},\nThis is a gentle payment reminder from ${shopName} that your pending account due balance is ${currencySymbol}${p.totalDue.toFixed(2)} (Ref: ${formatPatientId(p.id)}).\nKindly clear your dues at your convenience.\nHelpline: ${shopPhone}\nThank you!`;
    const url = `https://api.whatsapp.com/send?phone=${formatted}&text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  const handleOpenInvoices = async (patient: PatientRecord, collectMode = false) => {
    setInvoiceDialog({
      patient,
      loading: true,
      collectMode,
      selectedAmounts: {},
      paymentMethod: 'Cash',
    });
    try {
      const summary = await dueBillingApi.list(patient.id);
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? { ...current, summary, loading: false }
          : current
      );
    } catch (error) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? {
            ...current,
            loading: false,
            error: error instanceof Error ? error.message : 'Could not load invoices.',
          }
          : current
      );
    }
  };

  const handleCollectSelected = async () => {
    if (!invoiceDialog?.summary || !invoiceDialog.collectMode || invoiceDialog.collecting) return;

    const { patient, summary, selectedAmounts, paymentMethod } = invoiceDialog;
    const selectedIds = Object.keys(selectedAmounts);
    if (selectedIds.length === 0) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? { ...current, collectionError: 'Select at least one invoice or legacy balance to collect.' }
          : current
      );
      return;
    }

    if (selectedIds.some(id => !Number.isFinite(selectedAmounts[id]) || selectedAmounts[id] <= 0)) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? { ...current, collectionError: 'Enter a payment amount greater than zero for every selected balance.' }
          : current
      );
      return;
    }

    const allocations: DuePaymentAllocation[] = selectedIds.map(id => {
      const rawAmount = Number(selectedAmounts[id].toFixed(2));
      return id === 'legacy'
        ? { kind: 'legacy', amount: rawAmount }
        : {
          kind: 'invoice',
          invoiceId: id,
          ...roundCurrencyAmountToWholeUnit(rawAmount, invoiceConfig?.currency),
        };
    });
    if (allocations.length > 100) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? { ...current, collectionError: 'Select no more than 100 balances in a single payment.' }
          : current
      );
      return;
    }

    const invalidAllocation = allocations.find(allocation => {
      const maximum = allocation.kind === 'legacy'
        ? summary.legacyBalance
        : summary.invoices.find(invoice => invoice.id === allocation.invoiceId)?.remainingAmount ?? 0;
      const balanceReduction = allocation.amount - (allocation.roundOffAmount || 0);
      return !Number.isFinite(allocation.amount) ||
        allocation.amount <= 0 ||
        balanceReduction <= 0 ||
        balanceReduction > maximum + 0.005;
    });
    if (invalidAllocation) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? { ...current, collectionError: 'Each payment amount must be greater than zero and no more than the selected balance.' }
          : current
      );
      return;
    }

    const total = allocations.reduce((sum, allocation) => sum + allocation.amount, 0);
    const selectedInvoiceNos = allocations
      .filter(allocation => allocation.kind === 'invoice')
      .map(allocation => summary.invoices.find(invoice => invoice.id === allocation.invoiceId)?.invoiceNo)
      .filter(Boolean);
    const selectionDescription = [
      ...selectedInvoiceNos,
      ...(allocations.some(allocation => allocation.kind === 'legacy') ? ['unallocated legacy balance'] : []),
    ].join(', ');
    if (!window.confirm(
      `Collect ${currencySymbol}${total.toFixed(2)} from ${patient.name} using ${paymentMethod}?\nSelected: ${selectionDescription}`
    )) return;

    setInvoiceDialog(current =>
      current?.patient.id === patient.id
        ? { ...current, collecting: true, collectionError: undefined, collectionNotice: undefined }
        : current
    );
    try {
      const result = await dueBillingApi.pay({
        patientRef: patient.id,
        payment: { method: paymentMethod, allocations },
      });
      const collectedDate = getTodayISODate();
      const updatePatients = (prev: PatientRecord[]) =>
        prev
          .map(item => item.id === patient.id
            ? {
              ...item,
              totalDue: result.balance,
              dueAmount: result.balance,
              lastDate: collectedDate,
              lastVisitDate: collectedDate,
            }
            : item)
          .filter(item => item.totalDue > 0.005);
      if (setPatientsDueRaw) setPatientsDueRaw(updatePatients);
      else setPatientsDue(updatePatients);

      const invoiceAllocations = new Map<string, number>();
      const invoicePaymentBillNumbers = new Map<string, string>();
      const invoicePaymentAmounts = new Map<string, number>();
      const invoicePaymentRoundOffAmounts = new Map<string, number>();
      result.allocations.forEach(allocation => {
        if (allocation.kind === 'invoice' && allocation.invoiceId) {
          invoiceAllocations.set(allocation.invoiceId, allocation.remainingAmount);
          invoicePaymentAmounts.set(allocation.invoiceId, allocation.amount);
          invoicePaymentRoundOffAmounts.set(allocation.invoiceId, allocation.roundOffAmount || 0);
          if (allocation.billNo) invoicePaymentBillNumbers.set(allocation.invoiceId, allocation.billNo);
        }
      });
      const legacyAllocation = result.allocations.find(allocation => allocation.kind === 'legacy');
      const remainingInvoices = summary.invoices
        .map(invoice => {
          const remainingAmount = invoiceAllocations.get(invoice.id);
          return remainingAmount === undefined
            ? invoice
            : {
              ...invoice,
              latestPaymentBillNo: invoicePaymentBillNumbers.get(invoice.id) || invoice.latestPaymentBillNo,
              latestPaymentAmount: invoicePaymentAmounts.get(invoice.id) ?? invoice.latestPaymentAmount,
              latestPaymentRoundOffAmount: invoicePaymentRoundOffAmounts.get(invoice.id) ??
                invoice.latestPaymentRoundOffAmount,
              latestPaymentMethod: invoicePaymentAmounts.has(invoice.id)
                ? paymentMethod
                : invoice.latestPaymentMethod,
              remainingAmount,
            };
        })
        .filter(invoice => invoice.remainingAmount > 0.005);
      const updatedLegacyBalance = legacyAllocation?.remainingAmount ?? summary.legacyBalance;
      const updatedSummary: DueBillsSummary = {
        ...summary,
        legacyBalance: updatedLegacyBalance,
        invoices: remainingInvoices,
        totalOutstanding: updatedLegacyBalance + remainingInvoices.reduce((sum, invoice) => sum + invoice.remainingAmount, 0),
      };
      const paymentBills: DuePaymentBill[] = [];
      result.allocations.forEach(allocation => {
        if (allocation.kind !== 'invoice' || !allocation.invoiceId || !allocation.billNo) return;
        const invoice = summary.invoices.find(item => item.id === allocation.invoiceId);
        if (!invoice) return;
        paymentBills.push({
          invoice,
          billNo: allocation.billNo,
          amountPaid: allocation.amount,
          roundOffAmount: allocation.roundOffAmount || 0,
          balanceBeforePayment: invoice.remainingAmount,
          remainingDue: allocation.remainingAmount,
          paymentMethod,
        });
      });

      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? {
            ...current,
            summary: updatedSummary,
            selectedAmounts: {},
            collecting: false,
            collectionNotice: `Collected ${currencySymbol}${result.amount.toFixed(2)}. Remaining balance: ${currencySymbol}${result.balance.toFixed(2)}.`,
            paymentBills,
          }
          : current
      );
    } catch (error) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? {
            ...current,
            collecting: false,
            collectionError: `Could not record this due payment. ${error instanceof Error ? error.message : ''}`,
          }
          : current
      );
    }
  };

  const handlePrintDueInvoice = (patient: PatientRecord, invoice: DueInvoiceSummary) => {
    const invoiceNumber = invoice.invoiceNo.trim().toLowerCase();
    const sale = salesHistory.find(s =>
      [s.inv, s.invoiceNo].some(number => number?.trim().toLowerCase() === invoiceNumber)
    );
    const printData: InvoicePrintData = sale
      ? salesRecordToInvoicePrintData(sale)
      : {
        invNo: invoice.invoiceNo,
        date: invoice.date,
        patientId: patient.id,
        patientName: patient.name,
        phone: patient.phone || 'N/A',
        ageGender: patient.ageGender || `${patient.age || '--'} / ${patient.gender || '--'}`,
        address: patient.addr || patient.address || 'Local Area',
        doctor: patient.doc || patient.doctor || 'Self Prescribed / OTC',
        items: invoice.items,
        subtotal: invoice.subtotal,
        discountAmount: invoice.discountAmount,
        discountPercent: invoice.discountPercent,
        grandTotal: invoice.invoiceTotal,
        paidAmount: Math.max(0, invoice.invoiceTotal - invoice.originalAmount),
        dueAmount: invoice.originalAmount,
        paymentMode: 'Due',
      };
    if (invoice.latestPaymentBillNo && invoice.latestPaymentAmount !== undefined) {
      const paymentMethod = invoice.latestPaymentMethod || 'Due';
      printData.invNo = invoice.latestPaymentBillNo;
      printData.subtotal = invoice.subtotal;
      printData.discountAmount = invoice.discountAmount;
      printData.discountPercent = invoice.discountPercent;
      printData.grandTotal = invoice.invoiceTotal;
      printData.paidAmount = invoice.latestPaymentAmount;
      printData.dueAmount = invoice.remainingAmount;
      printData.paymentMode = paymentMethod;
      printData.paymentReceipt = {
        originalInvoiceNo: invoice.invoiceNo,
        originalInvoiceTotal: invoice.invoiceTotal,
        balanceBeforePayment: invoice.remainingAmount +
          invoice.latestPaymentAmount - (invoice.latestPaymentRoundOffAmount || 0),
        amountPaid: invoice.latestPaymentAmount,
        roundOffAmount: invoice.latestPaymentRoundOffAmount || 0,
        remainingDue: invoice.remainingAmount,
        paymentMethod,
      };
    }
    onPrintInvoice(printData);
  };

  const handlePrintPaymentBill = (patient: PatientRecord, bill: DuePaymentBill) => {
    onPrintInvoice({
      invNo: bill.billNo,
      date: getTodayISODate(),
      patientId: patient.id,
      patientName: patient.name,
      phone: patient.phone || 'N/A',
      ageGender: patient.ageGender || `${patient.age || '--'} / ${patient.gender || '--'}`,
      address: patient.addr || patient.address || 'Local Area',
      doctor: patient.doc || patient.doctor || 'Self Prescribed / OTC',
      items: bill.invoice.items,
      subtotal: bill.invoice.subtotal,
      discountAmount: bill.invoice.discountAmount,
      discountPercent: bill.invoice.discountPercent,
      grandTotal: bill.invoice.invoiceTotal,
      paidAmount: bill.amountPaid,
      dueAmount: bill.remainingDue,
      paymentMode: bill.paymentMethod,
      paymentReceipt: {
        originalInvoiceNo: bill.invoice.invoiceNo,
        originalInvoiceTotal: bill.invoice.invoiceTotal,
        balanceBeforePayment: bill.balanceBeforePayment,
        amountPaid: bill.amountPaid,
        roundOffAmount: bill.roundOffAmount,
        remainingDue: bill.remainingDue,
        paymentMethod: bill.paymentMethod,
      },
    });
  };

  const getInvoiceMedicineSample = (invoice: DueInvoiceSummary) => {
    const names = [...new Set(invoice.items.map(item => item.name.trim()).filter(Boolean))];
    const sample = names.slice(0, 2).join(', ');
    const remaining = names.length - 2;
    return remaining > 0 ? `${sample} +${remaining} more` : sample || 'Medicines';
  };

  const handleExportCSV = () => {
    exportToCSV(
      'patient_due_register',
      ['Patient ID', 'Patient Name', 'Phone', 'Address', 'Doctor Reference', 'Reason', 'Last Date', 'Total Due (INR)'],
      patientsDue.map(p => [
        formatPatientId(p.id),
        p.name,
        p.phone,
        p.addr || '',
        p.doc || '',
        p.reason,
        p.lastDate,
        p.totalDue.toFixed(2),
      ])
    );
  };

  const selectedDueTotal = invoiceDialog
    ? Object.keys(invoiceDialog.selectedAmounts)
      .reduce((sum, id) => {
        const amount = invoiceDialog.selectedAmounts[id];
        return sum + (id === 'legacy'
          ? amount
          : roundCurrencyAmountToWholeUnit(amount, invoiceConfig?.currency).amount);
      }, 0)
    : 0;
  const selectedDueRoundOffTotal = invoiceDialog
    ? Object.keys(invoiceDialog.selectedAmounts)
      .reduce((sum, id) => sum + (id === 'legacy'
        ? 0
        : roundCurrencyAmountToWholeUnit(
          invoiceDialog.selectedAmounts[id],
          invoiceConfig?.currency
        ).roundOffAmount), 0)
    : 0;
  const allInvoicesSelected = Boolean(
    invoiceDialog?.summary?.invoices.length &&
    invoiceDialog.summary.invoices.every(invoice =>
      invoiceDialog.selectedAmounts[invoice.id] !== undefined
    )
  );

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="p-6 rounded-3xl bg-surface backdrop-blur-xl border border-border shadow-xl flex justify-between items-center flex-wrap gap-4 text-text">
        <div>
          <h3 className="text-base font-bold text-text flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-danger/15 border border-danger/30 flex items-center justify-center text-danger">
              <CreditCard className="w-4 h-4" />
            </div>
            <span>Patient Due Register</span>
          </h3>
          <p className="text-xs text-text-muted mt-1">
            Track customer balances and reminders. Collect selected invoice balances or unallocated legacy dues and print the original bills.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="bg-danger/15 border border-danger/30 px-3.5 py-2 rounded-2xl text-xs font-bold text-danger backdrop-blur-md">
            Total Outstanding: <span className="font-mono text-sm text-danger">{currencySymbol} {totalDueSum.toFixed(2)}</span>
          </div>

          <button
            onClick={handleExportCSV}
            className="bg-success hover:brightness-105 text-primary-foreground font-bold px-3.5 py-2 rounded-2xl text-xs flex items-center gap-1.5 shadow-lg transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-3" />
            <input
              type="text"
              id="due-search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search name, ID, phone..."
              className="pl-9 pr-9 py-2 bg-surface border border-border rounded-2xl text-xs w-56 text-text placeholder:text-text-muted outline-none focus:border-primary backdrop-blur-md"
            />
            <SearchClearButton value={search} onClear={() => setSearch('')} />
          </div>
        </div>
      </div>

      {/* Due table */}
      <div className="bg-surface backdrop-blur-xl border border-border rounded-3xl shadow-xl overflow-hidden text-xs text-text">
        <div
          ref={virtualRows.containerRef}
          onScroll={virtualRows.onScroll}
          style={{ maxHeight: virtualRows.maxHeight }}
          className="overflow-auto"
        >
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-elevated border-b border-border text-[11px] font-semibold text-text-muted uppercase backdrop-blur-md">
              <tr>
                <th className="p-3.5">Patient Name & ID</th>
                <th className="p-3.5">Phone & Address</th>
                <th className="p-3.5">Doctor / Reference</th>
                <th className="p-3.5">Reason For Due</th>
                <th className="p-3.5">Last Transaction</th>
                <th className="p-3.5 text-danger font-bold">Total Due ({currencySymbol})</th>
                <th className="p-3.5 text-center">Fast Actions</th>
              </tr>
            </thead>
            <tbody id="due-khata-rows" className="divide-y divide-border text-text">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-text-muted">
                    No pending due records found.
                  </td>
                </tr>
              ) : (
                <>
                  {virtualRows.topSpacerHeight > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={7} style={{ height: virtualRows.topSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {virtualRows.visibleItems.map(p => (
                  <tr key={p.id} style={{ height: virtualRows.rowHeight }} className="hover:bg-surface transition">
                    <td className="p-3.5">
                      <span className="font-bold text-text block">{p.name}</span>
                      <span className="text-[10px] text-primary font-mono font-bold">{formatPatientId(p.id)}</span>
                    </td>
                    <td className="p-3.5">
                      <span className="font-mono block text-text-muted font-semibold">{p.phone}</span>
                      <span className="text-[10px] text-text-muted">{p.addr || 'Local Area'}</span>
                    </td>
                    <td className="p-3.5 text-text-muted font-medium">{p.doc || 'Self Prescribed'}</td>
                    <td className="p-3.5 text-text-muted max-w-[16rem] truncate" title={p.reason}>{p.reason}</td>
                    <td className="p-3.5 text-text-muted font-mono">{p.lastDate}</td>
                    <td className="p-3.5 font-extrabold text-danger font-mono text-sm">
                      {currencySymbol} {p.totalDue.toFixed(2)}
                    </td>
                    <td className="p-3.5 text-center">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          onClick={() => handleOpenInvoices(p)}
                          disabled={invoiceDialog?.patient.id === p.id && invoiceDialog.loading}
                          title="View this patient's outstanding invoices"
                          className="bg-primary/10 hover:bg-primary/20 disabled:opacity-50 text-primary border border-primary/30 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition backdrop-blur-sm cursor-pointer disabled:cursor-wait"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          {invoiceDialog?.patient.id === p.id && invoiceDialog.loading ? 'Loading' : 'Invoices'}
                        </button>
                        <button
                          onClick={() => handleSendWhatsAppReminder(p)}
                          className="bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition backdrop-blur-sm cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> Remind
                        </button>
                        <button
                          onClick={() => handleOpenInvoices(p, true)}
                          title="Select and collect invoice or legacy balances"
                          className="bg-danger/15 hover:bg-danger/25 text-danger border border-danger/30 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition backdrop-blur-sm cursor-pointer"
                        >
                          <HandCoins className="w-3.5 h-3.5" /> Collect
                        </button>
                      </div>
                    </td>
                  </tr>
                  ))}
                  {virtualRows.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={7} style={{ height: virtualRows.bottomSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {invoiceDialog && (
        <div className="fixed inset-0 z-50 bg-[var(--color-overlay)] backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-panel rounded-3xl max-w-3xl w-full p-6 space-y-4 text-xs text-text max-h-[90vh] flex flex-col animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-text">
                  {invoiceDialog.collectMode ? 'Collect Due Balances' : 'Outstanding Invoices'} — {invoiceDialog.patient.name}
                </h3>
                <p className="text-[11px] text-text-muted font-mono">
                  {formatPatientId(invoiceDialog.patient.id)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceDialog(null)}
                disabled={invoiceDialog.collecting}
                aria-label="Close outstanding invoices"
                className="p-1.5 rounded-xl bg-surface hover:bg-bg text-text-muted hover:text-text transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {invoiceDialog.collectMode && invoiceDialog.summary && !invoiceDialog.loading && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-[11px] font-semibold">
                    Payment method
                    <select
                      value={invoiceDialog.paymentMethod}
                      disabled={invoiceDialog.collecting}
                      onChange={event => setInvoiceDialog(current =>
                        current ? { ...current, paymentMethod: event.target.value } : current
                      )}
                      className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-text"
                    >
                      <option value="Cash">Cash</option>
                      <option value="PhonePe / UPI">PhonePe / UPI</option>
                      <option value="Card">Card</option>
                    </select>
                  </label>
                  {invoiceDialog.summary.invoices.length > 0 && (
                    <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allInvoicesSelected}
                        disabled={invoiceDialog.collecting}
                        onChange={event => setInvoiceDialog(current => {
                          if (!current?.summary) return current;
                          const selectedAmounts = { ...current.selectedAmounts };
                          current.summary.invoices.forEach(invoice => {
                            if (event.target.checked) selectedAmounts[invoice.id] = invoice.remainingAmount;
                            else delete selectedAmounts[invoice.id];
                          });
                          return { ...current, selectedAmounts, collectionError: undefined };
                        })}
                      />
                      Select all outstanding invoices
                    </label>
                  )}
                </div>

                {invoiceDialog.summary.legacyBalance > 0.005 && (
                  <label className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-bg/50 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={invoiceDialog.selectedAmounts.legacy !== undefined}
                      disabled={invoiceDialog.collecting}
                      onChange={event => setInvoiceDialog(current => {
                        if (!current) return current;
                        const selectedAmounts = { ...current.selectedAmounts };
                        if (event.target.checked) selectedAmounts.legacy = current.summary?.legacyBalance ?? 0;
                        else delete selectedAmounts.legacy;
                        return { ...current, selectedAmounts, collectionError: undefined };
                      })}
                    />
                    <span className="flex-1 font-semibold">
                      Unallocated legacy balance
                      <span className="ml-2 font-mono text-danger">
                        {currencySymbol} {invoiceDialog.summary.legacyBalance.toFixed(2)}
                      </span>
                    </span>
                    {invoiceDialog.selectedAmounts.legacy !== undefined && (
                      <input
                        aria-label="Amount of legacy balance to collect"
                        type="number"
                        min="0.01"
                        max={invoiceDialog.summary.legacyBalance}
                        step="0.01"
                        value={invoiceDialog.selectedAmounts.legacy}
                        disabled={invoiceDialog.collecting}
                        onChange={event => {
                          const value = Number.parseFloat(event.target.value) || 0;
                          const maximum = invoiceDialog.summary?.legacyBalance ?? 0;
                          const amount = Math.min(maximum, Math.max(0, value));
                          setInvoiceDialog(current => current
                            ? { ...current, selectedAmounts: { ...current.selectedAmounts, legacy: Number(amount.toFixed(2)) } }
                            : current
                          );
                        }}
                        className="w-28 rounded-lg border border-border bg-surface px-2 py-1.5 text-right font-mono text-text"
                      />
                    )}
                  </label>
                )}
              </div>
            )}

            <div className="overflow-y-auto">
              {invoiceDialog.loading ? (
                <p className="p-6 text-center text-text-muted">Loading invoices...</p>
              ) : invoiceDialog.error ? (
                <p role="alert" className="p-6 text-center text-danger">{invoiceDialog.error}</p>
              ) : invoiceDialog.summary?.invoices.length ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-bg text-text-muted font-bold border-b border-border text-[11px]">
                    <tr>
                      {invoiceDialog.collectMode && <th className="p-2.5">Select</th>}
                      <th className="p-2.5">Invoice #</th>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Medicines</th>
                      <th className="p-2.5 text-right">Remaining Due</th>
                      {invoiceDialog.collectMode && <th className="p-2.5 text-right">Amount Before Round-Off</th>}
                      <th className="p-2.5 text-center">View / Print</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {invoiceDialog.summary.invoices.map(invoice => (
                      <tr key={invoice.id}>
                        {invoiceDialog.collectMode && (
                          <td className="p-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Select invoice ${invoice.invoiceNo}`}
                              checked={invoiceDialog.selectedAmounts[invoice.id] !== undefined}
                              disabled={invoiceDialog.collecting}
                              onChange={event => setInvoiceDialog(current => {
                                if (!current) return current;
                                const selectedAmounts = { ...current.selectedAmounts };
                                if (event.target.checked) selectedAmounts[invoice.id] = invoice.remainingAmount;
                                else delete selectedAmounts[invoice.id];
                                return { ...current, selectedAmounts, collectionError: undefined };
                              })}
                            />
                          </td>
                        )}
                        <td className="p-2.5 font-mono font-bold text-primary">
                          {invoice.latestPaymentBillNo || invoice.invoiceNo}
                        </td>
                        <td className="p-2.5 font-mono text-text-muted">{invoice.date}</td>
                        <td className="p-2.5 max-w-[14rem] break-words">{getInvoiceMedicineSample(invoice)}</td>
                        <td className="p-2.5 text-right font-mono font-bold text-danger">
                          {currencySymbol} {invoice.remainingAmount.toFixed(2)}
                        </td>
                        {invoiceDialog.collectMode && (
                          <td className="p-2.5">
                            <input
                              aria-label={`Amount before round-off for invoice ${invoice.invoiceNo}`}
                              type="number"
                              min="0.01"
                              max={invoice.remainingAmount}
                              step="0.01"
                              value={invoiceDialog.selectedAmounts[invoice.id] ?? ''}
                              disabled={invoiceDialog.collecting || invoiceDialog.selectedAmounts[invoice.id] === undefined}
                              onChange={event => {
                                const value = Number.parseFloat(event.target.value) || 0;
                                const amount = Math.min(invoice.remainingAmount, Math.max(0, value));
                                setInvoiceDialog(current => current
                                  ? { ...current, selectedAmounts: { ...current.selectedAmounts, [invoice.id]: Number(amount.toFixed(2)) } }
                                  : current
                                );
                              }}
                              className="w-24 rounded-lg border border-border bg-surface px-2 py-1.5 text-right font-mono text-text disabled:opacity-50"
                            />
                            {invoiceDialog.selectedAmounts[invoice.id] !== undefined && (() => {
                              const roundedPayment = roundCurrencyAmountToWholeUnit(
                                invoiceDialog.selectedAmounts[invoice.id],
                                invoiceConfig?.currency
                              );
                              return (
                                <div className="mt-1 text-right text-[9px] text-text-muted">
                                  Collect {currencySymbol}{roundedPayment.amount.toFixed(2)}
                                  {Math.abs(roundedPayment.roundOffAmount) > 0.005
                                    ? ` · Round Off ${roundedPayment.roundOffAmount > 0 ? '+' : ''}${currencySymbol}${roundedPayment.roundOffAmount.toFixed(2)}`
                                    : ''}
                                </div>
                              );
                            })()}
                          </td>
                        )}
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handlePrintDueInvoice(invoiceDialog.patient, invoice)}
                            className="px-2.5 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Invoice
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="p-6 text-center text-text-muted">
                  {invoiceDialog.summary?.legacyBalance
                    ? 'No outstanding invoices. The unallocated legacy balance is shown above.'
                    : 'No outstanding balances found for this patient.'}
                </p>
              )}
            </div>

            {invoiceDialog.collectionError && (
              <p role="alert" className="text-[11px] font-semibold text-danger">
                {invoiceDialog.collectionError}
              </p>
            )}
            {invoiceDialog.collectionNotice && (
              <div role="status" className="space-y-2 rounded-xl border border-success/30 bg-success/10 p-3">
                <p className="font-semibold text-success">{invoiceDialog.collectionNotice}</p>
                {invoiceDialog.paymentBills && invoiceDialog.paymentBills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-text-muted">View or print payment bills:</span>
                    {invoiceDialog.paymentBills.map(bill => (
                      <button
                        key={bill.invoice.id}
                        type="button"
                        onClick={() => handlePrintPaymentBill(invoiceDialog.patient, bill)}
                        className="px-2.5 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {bill.billNo}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {invoiceDialog.collectMode && invoiceDialog.summary && !invoiceDialog.loading && !invoiceDialog.error && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <span className="font-semibold">
                  Selected total:
                  <span className="ml-2 font-mono">{currencySymbol} {selectedDueTotal.toFixed(2)}</span>
                  {Math.abs(selectedDueRoundOffTotal) > 0.005 && (
                    <span className="ml-2 text-text-muted">
                      Round Off {selectedDueRoundOffTotal > 0 ? '+' : ''}{currencySymbol}{selectedDueRoundOffTotal.toFixed(2)}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleCollectSelected}
                  disabled={invoiceDialog.collecting || selectedDueTotal <= 0}
                  className="px-4 py-2 bg-success hover:brightness-105 disabled:opacity-50 text-primary-foreground rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:cursor-not-allowed"
                >
                  <HandCoins className="w-4 h-4" />
                  {invoiceDialog.collecting ? 'Recording payment...' : 'Collect selected'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
