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
import { getCurrencySymbol } from '../../utils/currency';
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
  const [invoiceDialog, setInvoiceDialog] = useState<{
    patient: PatientRecord;
    summary?: DueBillsSummary;
    loading: boolean;
    error?: string;
  } | null>(null);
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

  const handleCollectDue = async (patientId: string) => {
    const p = patientsDue.find(item => item.id === patientId);
    if (!p) return;

    try {
      const dueSummary = await dueBillingApi.list(patientId);
      if (dueSummary.legacyBalance <= 0.005) {
        alert(`There is no unallocated legacy balance for ${p.name}. Select invoice balances from POS when taking a payment.`);
        return;
      }

      const method = prompt('Payment method (Cash, PhonePe / UPI, Card):', 'Cash');
      if (!method?.trim()) return;
      const collectedInput = prompt(
        `Collect unallocated legacy balance for ${p.name} (up to ${currencySymbol}${dueSummary.legacyBalance.toFixed(2)}):`,
        dueSummary.legacyBalance.toFixed(2)
      );
      if (collectedInput === null) return;
      const amount = Number.parseFloat(collectedInput);
      if (!Number.isFinite(amount) || amount <= 0 || amount > dueSummary.legacyBalance + 0.005) {
        alert(`Enter an amount between ${currencySymbol}0.01 and ${currencySymbol}${dueSummary.legacyBalance.toFixed(2)}.`);
        return;
      }

      const result = await dueBillingApi.pay({
        patientRef: patientId,
        payment: {
          method: method.trim(),
          allocations: [{ kind: 'legacy', amount: Number(amount.toFixed(2)) }],
        },
      });
      const collectedDate = getTodayISODate();
      const updatePatients = (prev: PatientRecord[]) =>
        prev
          .map(item => item.id === patientId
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
      alert(`Collected ${currencySymbol}${amount.toFixed(2)} from ${p.name}. Remaining balance: ${currencySymbol}${result.balance.toFixed(2)}.`);
    } catch (error) {
      alert(`Could not record this due payment. ${error instanceof Error ? error.message : ''}`);
    }
  };

  const handleOpenInvoices = async (patient: PatientRecord) => {
    setInvoiceDialog({ patient, loading: true });
    try {
      const summary = await dueBillingApi.list(patient.id);
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? { patient, summary, loading: false }
          : current
      );
    } catch (error) {
      setInvoiceDialog(current =>
        current?.patient.id === patient.id
          ? {
            patient,
            loading: false,
            error: error instanceof Error ? error.message : 'Could not load invoices.',
          }
          : current
      );
    }
  };

  const handlePrintDueInvoice = (patient: PatientRecord, invoice: DueInvoiceSummary) => {
    const sale = salesHistory.find(s =>
      (s.inv || s.invoiceNo || '').trim().toLowerCase() === invoice.invoiceNo.trim().toLowerCase()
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
    onPrintInvoice(printData);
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
            Track customer balances and reminders. Select invoice balances in POS; this action collects only unallocated opening balances.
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
                          onClick={() => handleCollectDue(p.id)}
                          title="Collect unallocated opening balance"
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
                  Outstanding Invoices — {invoiceDialog.patient.name}
                </h3>
                <p className="text-[11px] text-text-muted font-mono">
                  {formatPatientId(invoiceDialog.patient.id)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceDialog(null)}
                aria-label="Close outstanding invoices"
                className="p-1.5 rounded-xl bg-surface hover:bg-bg text-text-muted hover:text-text transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto">
              {invoiceDialog.loading ? (
                <p className="p-6 text-center text-text-muted">Loading invoices...</p>
              ) : invoiceDialog.error ? (
                <p className="p-6 text-center text-danger">{invoiceDialog.error}</p>
              ) : invoiceDialog.summary?.invoices.length ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-bg text-text-muted font-bold border-b border-border text-[11px]">
                    <tr>
                      <th className="p-2.5">Invoice #</th>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Medicines</th>
                      <th className="p-2.5 text-right">Remaining Due</th>
                      <th className="p-2.5 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {invoiceDialog.summary.invoices.map(invoice => (
                      <tr key={invoice.id}>
                        <td className="p-2.5 font-mono font-bold text-primary">{invoice.invoiceNo}</td>
                        <td className="p-2.5 font-mono text-text-muted">{invoice.date}</td>
                        <td className="p-2.5 max-w-[14rem] break-words">{getInvoiceMedicineSample(invoice)}</td>
                        <td className="p-2.5 text-right font-mono font-bold text-danger">
                          {currencySymbol} {invoice.remainingAmount.toFixed(2)}
                        </td>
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
                  No outstanding invoices. Any remaining balance may be an unallocated legacy due.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
