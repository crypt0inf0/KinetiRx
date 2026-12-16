import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Search, Undo2, X } from 'lucide-react';
import { CartItem, Medicine, SalesRecord } from '../../types';
import { formatPatientId } from '../../utils/patientUtils';
import { getCurrencySymbol } from '../../utils/currency';
import { SearchClearButton } from '../SearchClearButton';
import { useVirtualizedRows } from '../../hooks/useVirtualizedRows';

interface POSReturnsPanelProps {
  salesHistory: SalesRecord[];
  medicines: Medicine[];
  currency?: string;
  onLoadReturn: (sale: SalesRecord, items: CartItem[]) => void;
}

interface ReturnLineSelection {
  itemId?: string;
  qty?: number;
  selected?: boolean;
}

const invoiceNumber = (sale: SalesRecord) =>
  sale.inv || sale.invoiceNo || `INV-${sale.id}`;

const getReturnLineId = (
  item: NonNullable<SalesRecord['itemsDetail']>[number],
  index: number
) => item.lineId || `legacy:${index}`;

const normalizeMedicineName = (name: string) =>
  name
    .trim()
    .replace(/\s*\((?:tablets?|units?)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();

const normalizeBatch = (batch: string) => batch.trim().toLowerCase();

export const POSReturnsPanel: React.FC<POSReturnsPanelProps> = ({
  salesHistory,
  medicines,
  currency,
  onLoadReturn,
}) => {
  const currencySymbol = getCurrencySymbol(currency);
  const [query, setQuery] = useState('');
  const [selectedBill, setSelectedBill] = useState<SalesRecord | null>(null);
  const [lineSelections, setLineSelections] = useState<Record<string, ReturnLineSelection>>({});

  useEffect(() => {
    if (!selectedBill) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedBill(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedBill]);

  const medicinesById = useMemo(() => new Map(medicines.map(item => [item.id, item])), [medicines]);
  const returnableInventory = useMemo(
    () => medicines.filter(item => !item.isLabTest && item.itemType !== 'lab_test'),
    [medicines]
  );
  const returnedQuantities = useMemo(() => {
    const quantities = new Map<string, number>();
    for (const sale of salesHistory) {
      if (!sale.returnOfSaleId) continue;
      for (const item of sale.itemsDetail || []) {
        if (item.qty >= 0 || !item.sourceLineId) continue;
        const key = `${sale.returnOfSaleId}:${item.sourceLineId}`;
        quantities.set(key, (quantities.get(key) || 0) + Math.abs(item.qty));
      }
    }
    return quantities;
  }, [salesHistory]);
  const billIndex = useMemo(
    () =>
      salesHistory.map(sale => ({
        sale,
        invoice: invoiceNumber(sale).toLowerCase(),
        patientId: (sale.patientId || '').toLowerCase(),
        phone: (sale.phone || '').toLowerCase(),
        patient: (sale.cust || sale.patient || sale.name || '').toLowerCase(),
        items: (sale.items || sale.name || '').toLowerCase(),
      })),
    [salesHistory]
  );
  const matchingBills = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return billIndex
      .filter(({ sale, invoice, patientId, phone, patient, items }) => {
        return (
          !normalizedQuery ||
          invoice.includes(normalizedQuery) ||
          patientId.includes(normalizedQuery) ||
          phone.includes(normalizedQuery) ||
          patient.includes(normalizedQuery) ||
          items.includes(normalizedQuery)
        );
      })
      .map(({ sale }) => sale);
  }, [billIndex, query, returnedQuantities]);
  const billRows = useVirtualizedRows<SalesRecord>(matchingBills, {
    rowHeight: 76,
    maxHeight: 440,
    headerHeight: 44,
    overscan: 5,
  });

  const details = selectedBill?.itemsDetail || [];
  const selectableLines = details.map((item, index) => {
    const lineId = getReturnLineId(item, index);
    const remaining = Math.max(
      0,
      item.qty - (returnedQuantities.get(`${selectedBill?.id}:${lineId}`) || 0)
    );
    const selection = lineSelections[lineId] || {};
    const sourceMedicine = item.itemId ? medicinesById.get(item.itemId) : undefined;
    const isLegacy = !item.itemId;
    const legacyCandidates = isLegacy
      ? returnableInventory.filter(medicine =>
          normalizeMedicineName(medicine.name) === normalizeMedicineName(item.name) &&
          (!item.batch || normalizeBatch(medicine.batch) === normalizeBatch(item.batch))
        )
      : [];
    const autoMatchedMedicine = legacyCandidates.length === 1 ? legacyCandidates[0] : undefined;
    const matchedMedicine = isLegacy
      ? returnableInventory.find(medicine => medicine.id === selection.itemId) || autoMatchedMedicine
      : sourceMedicine && !sourceMedicine.isLabTest && sourceMedicine.itemType !== 'lab_test'
        ? sourceMedicine
        : undefined;
    const isSelected =
      selection.selected ?? (!isLegacy && !!matchedMedicine && remaining > 0);
    const qty = selection.qty ?? remaining;
    return {
      item,
      index,
      lineId,
      remaining,
      isLegacy,
      legacyCandidates,
      autoMatchedMedicine,
      matchedMedicine,
      isSelected,
      qty,
      canReturn: item.qty > 0 && remaining > 0 && !!matchedMedicine,
    };
  });
  const selectedLineCount = selectableLines.filter(line => line.isSelected && line.canReturn && line.qty > 0).length;

  const updateLine = (lineId: string, update: ReturnLineSelection) => {
    setLineSelections(previous => ({
      ...previous,
      [lineId]: { ...previous[lineId], ...update },
    }));
  };

  const beginReturn = () => {
    if (!selectedBill || selectedLineCount === 0) return;
    const discount = Math.min(100, Math.max(0, Number(selectedBill.discountPercent) || 0));
    const returnItems = selectableLines
      .filter(line => line.isSelected && line.canReturn && line.matchedMedicine && line.qty > 0)
      .map(line => {
        const medicine = line.matchedMedicine!;
        const qty = Math.min(line.remaining, Math.max(0, line.qty));
        const price = line.item.price * (1 - discount / 100);
        return {
          cartId: `return-${selectedBill.id}-${line.lineId}`,
          id: medicine.id,
          itemId: medicine.id,
          medicineId: medicine.id,
          name: line.item.name,
          batch: line.item.batch || medicine.batch,
          expiry: medicine.expiry,
          qty: -qty,
          quantity: -qty,
          unitType: 'loose' as const,
          price,
          unitPrice: price,
          mrp: medicine.mrp,
          rate: medicine.rate,
          tabsPerStrip: Math.max(1, Number(line.item.tabsPerStrip) || Number(medicine.tabsPerStrip) || 1),
          rack: medicine.rack,
          gst: line.item.gst ?? medicine.gst,
          hsn: line.item.hsn || medicine.hsn,
          totalPrice: Number((-qty * price).toFixed(2)),
          isReturn: true,
          sourceLineId: line.lineId,
          returnableQty: line.remaining,
        } satisfies CartItem;
      });
    onLoadReturn(selectedBill, returnItems);
  };

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-4 text-text shadow-xl">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Undo2 className="h-5 w-5 text-rose-600 dark:text-rose-400" />
            Find an invoice to return
          </h2>
          <p className="mt-1 text-xs text-text-muted">
            Search by invoice number, patient ID, phone, patient name, or medicine.
          </p>
        </div>
        <div className="relative w-full sm:max-w-xl">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Invoice, patient ID, phone, name, or medicine..."
            aria-label="Search invoices for returns"
            className="w-full rounded-xl border border-border bg-bg py-3 pl-10 pr-10 text-sm text-text outline-none focus:border-primary"
          />
          <SearchClearButton value={query} onClear={() => setQuery('')} />
        </div>
      </header>

      <div
        ref={billRows.containerRef}
        onScroll={billRows.onScroll}
        style={{ maxHeight: billRows.maxHeight }}
        className="overflow-auto rounded-xl border border-border"
      >
        <table className="w-full min-w-[820px] border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-bg text-[10px] uppercase text-text-muted">
            <tr>
              <th className="p-3">Invoice / date</th>
              <th className="p-3">Patient</th>
              <th className="p-3">Patient ID / phone</th>
              <th className="p-3 text-right">Bill total</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {matchingBills.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-text-muted">
                  No invoices match this search.
                </td>
              </tr>
            ) : (
              <>
                {billRows.topSpacerHeight > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={5} style={{ height: billRows.topSpacerHeight, padding: 0, border: 0 }} />
                  </tr>
                )}
                {billRows.visibleItems.map(sale => (
                  <tr key={sale.id} style={{ height: billRows.rowHeight }} className="hover:bg-surface-elevated/50">
                    <td className="p-3">
                      <span className="block font-bold">{invoiceNumber(sale)}</span>
                      <span className="text-[10px] text-text-muted">{sale.date}</span>
                    </td>
                    <td className="p-3">
                      <span className="block max-w-[14rem] truncate font-semibold">
                        {sale.cust || sale.patient || sale.name || 'Counter Customer'}
                      </span>
                      <span className={`text-[10px] font-semibold ${sale.returnOfSaleId ? 'text-primary' : 'text-text-muted'}`}>
                        {sale.returnOfSaleId ? 'Exchange invoice' : 'Original invoice'}
                      </span>
                    </td>
                    <td className="p-3 text-text-muted">
                      <span className="block">{formatPatientId(sale.patientId || '')}</span>
                      <span>{sale.phone || '—'}</span>
                    </td>
                    <td className="p-3 text-right font-mono font-semibold">
                      {currencySymbol}{Number(sale.total ?? sale.amt ?? 0).toFixed(2)}
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBill(sale);
                          setLineSelections({});
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 font-semibold text-primary transition hover:bg-primary/20"
                      >
                        Review items <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {billRows.bottomSpacerHeight > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={5} style={{ height: billRows.bottomSpacerHeight, padding: 0, border: 0 }} />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>

      {selectedBill && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--color-overlay)] backdrop-blur-sm p-3 sm:p-5">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="pos-return-review-title"
            tabIndex={-1}
            className="flex w-full max-w-7xl max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-surface text-text shadow-2xl"
          >
            <header className="flex items-start justify-between gap-4 border-b border-border px-4 py-3 sm:px-6">
              <div>
                <h2 id="pos-return-review-title" className="text-base font-bold sm:text-lg">
                  Review items from {invoiceNumber(selectedBill)}
                </h2>
                <p className="mt-1 text-xs text-text-muted">
                  Matching medicine and batch details are selected automatically. Review quantities, then load the return into POS.
                </p>
              </div>
            <button
              type="button"
              onClick={() => setSelectedBill(null)}
                aria-label="Close return item review"
                title="Close return item review"
                className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-elevated hover:text-text"
            >
                <X className="h-5 w-5" />
            </button>
            </header>

            <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 sm:p-6">
              {details.length === 0 ? (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                  This older invoice has no itemized lines, so its quantities cannot be verified for a return.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full min-w-[900px] border-collapse text-left text-xs">
                <thead className="bg-surface text-[10px] uppercase text-text-muted">
                  <tr>
                    <th className="p-2.5">Return</th>
                    <th className="p-2.5">Invoiced item / batch</th>
                    <th className="p-2.5">Inventory medicine / batch</th>
                    <th className="p-2.5 text-right">Remaining qty</th>
                    <th className="p-2.5 text-right">Return qty (tablets)</th>
                    <th className="p-2.5 text-right">Refund value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {selectableLines.map(line => {
                    const selection = lineSelections[line.lineId] || {};
                    const canSelect = line.canReturn;
                    const refundValue = line.item.price * line.qty * (1 - (Number(selectedBill.discountPercent) || 0) / 100);
                    return (
                      <tr key={line.lineId} className={line.isSelected ? 'bg-rose-500/5' : ''}>
                        <td className="p-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Select ${line.item.name} for return`}
                            checked={line.isSelected}
                            disabled={!canSelect}
                            onChange={event => updateLine(line.lineId, { selected: event.target.checked })}
                            className="h-4 w-4 accent-rose-600"
                          />
                        </td>
                        <td className="p-2.5">
                          <span className="block max-w-[16rem] truncate font-semibold" title={line.item.name}>
                            {line.item.name}
                          </span>
                          <span className="text-[10px] text-text-muted">
                            {line.item.batch ? `Batch ${line.item.batch} · ` : ''}{line.item.qty} tablets on invoice
                          </span>
                        </td>
                        <td className="p-2.5">
                          {line.isLegacy && line.matchedMedicine ? (
                            <span className="block max-w-[18rem] truncate text-text-muted">
                              {line.matchedMedicine.name} · Batch {line.item.batch || line.matchedMedicine.batch || '—'}
                              {line.autoMatchedMedicine ? ' · Auto-matched' : ' · Matched'}
                            </span>
                          ) : line.isLegacy && (!line.item.batch || line.legacyCandidates.length > 0) ? (
                            <select
                              value={selection.itemId || line.autoMatchedMedicine?.id || ''}
                              onChange={event => updateLine(line.lineId, { itemId: event.target.value, selected: true })}
                              className="w-full rounded-lg border border-border bg-bg p-2 text-xs text-text outline-none focus:border-primary"
                            >
                              <option value="">
                                {line.legacyCandidates.length > 0 ? 'Select matching batch' : 'Search/select matching medicine'}
                              </option>
                              {(line.legacyCandidates.length > 0 ? line.legacyCandidates : returnableInventory).map(medicine => (
                                <option key={medicine.id} value={medicine.id}>
                                  {medicine.name} · Batch {medicine.batch || '—'} · Rack {medicine.rack || '—'}
                                </option>
                              ))}
                            </select>
                          ) : line.isLegacy ? (
                            <span className="text-rose-600 dark:text-rose-400">
                              No inventory medicine matches this billed name and batch
                            </span>
                          ) : line.matchedMedicine ? (
                            <span className="block max-w-[18rem] truncate text-text-muted">
                              {line.matchedMedicine.name} · Batch {line.item.batch || line.matchedMedicine.batch || '—'}
                            </span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400">Medicine batch is no longer in inventory</span>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono">{line.remaining}</td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            min="0"
                            max={line.remaining}
                            step="1"
                            value={line.qty}
                            disabled={!canSelect}
                            onChange={event => {
                              const parsed = Number.parseInt(event.target.value, 10);
                              updateLine(line.lineId, {
                                qty: Number.isFinite(parsed) ? Math.min(line.remaining, Math.max(0, parsed)) : 0,
                              });
                            }}
                            aria-label={`Return quantity for ${line.item.name}`}
                            className="w-24 rounded-lg border border-border bg-bg p-2 text-right font-mono text-text outline-none focus:border-primary disabled:opacity-50"
                          />
                        </td>
                        <td className="p-2.5 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
                          {currencySymbol}{line.isSelected && line.canReturn && line.qty > 0 ? refundValue.toFixed(2) : '0.00'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                  </table>
                </div>
              )}
            </div>

            {details.length > 0 && (
              <footer className="flex flex-col-reverse gap-2 border-t border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <p className="text-xs text-text-muted">
                  {selectedLineCount} item line{selectedLineCount === 1 ? '' : 's'} selected. You can add replacement medicines after loading.
                </p>
                <button
                  type="button"
                  onClick={beginReturn}
                  disabled={selectedLineCount === 0}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Undo2 className="h-4 w-4" /> Return matched items to POS
                </button>
              </footer>
            )}
          </section>
        </div>
      )}
    </section>
  );
};
