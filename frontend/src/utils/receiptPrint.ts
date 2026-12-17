import { InvoiceConfig, InvoicePrinterFormat, InvoicePrintData } from '../types';
import { formatPatientId } from './patientUtils';
import { escHtml as esc, printHtml } from './printUtils';
import { getCurrencySymbol } from './currency';

export type PrinterFormat = InvoicePrinterFormat;

const PRINTER_FORMATS: PrinterFormat[] = ['thermal_80mm', 'thermal_58mm', 'a4'];

function isPrinterFormat(value: string): value is PrinterFormat {
  return PRINTER_FORMATS.some(format => format === value);
}

export function resolveEnabledPrinterFormats(config: InvoiceConfig): PrinterFormat[] {
  const configuredFormats = config.enabledPrinterFormats;
  if (!Array.isArray(configuredFormats)) return [...PRINTER_FORMATS];
  const enabledFormats = PRINTER_FORMATS.filter(format => configuredFormats.includes(format));
  return enabledFormats.length > 0 ? enabledFormats : [...PRINTER_FORMATS];
}

export function resolvePrinterFormat(config: InvoiceConfig, override?: PrinterFormat): PrinterFormat {
  const enabledFormats = resolveEnabledPrinterFormats(config);
  if (override && enabledFormats.includes(override)) return override;
  const configured = config.printerType;
  if (configured && isPrinterFormat(configured) && enabledFormats.includes(configured)) return configured;
  return enabledFormats[0] || 'thermal_80mm';
}

function moneyFor(currencySymbol: string) {
  return (n: number): string => `${currencySymbol} ${n.toFixed(2)}`;
}

function getDiscountAmount(invoice: InvoicePrintData): number {
  return invoice.discountAmount ?? invoice.subtotal * (invoice.discountPercent / 100);
}

function getRoundOffFromTotals(grandTotal: number, subtotal: number, discountAmount: number): number {
  if (Math.abs(grandTotal - Math.round(grandTotal)) > 0.005) return 0;
  const rawTotal = Number((subtotal - discountAmount).toFixed(2));
  return Number((grandTotal - rawTotal).toFixed(2));
}

function getRoundOffAmount(invoice: InvoicePrintData): number {
  if (invoice.roundOffAmount !== undefined) return invoice.roundOffAmount;
  if (invoice.returnOfInvoiceNo) return 0;
  return getRoundOffFromTotals(
    invoice.grandTotal,
    invoice.subtotal,
    getDiscountAmount(invoice)
  );
}

type PreviousDuePayment = NonNullable<InvoicePrintData['previousDuePayments']>[number];

function buildThermalPreviousDueHtml(
  config: InvoiceConfig,
  invoice: InvoicePrintData,
  settlement: PreviousDuePayment,
  money: (amount: number) => string
): string {
  const itemRows = settlement.items.map(item => `
    <tr><td colspan="3" style="padding-top:3px;">${esc(item.name)}</td></tr>
    <tr>
      <td style="color:#333;">${item.qty} x ${item.price.toFixed(2)}</td>
      <td></td>
      <td style="text-align:right;">${item.total.toFixed(2)}</td>
    </tr>`).join('');
  const isLegacy = settlement.kind === 'legacy';
  const roundOffAmount = isLegacy
    ? 0
    : getRoundOffFromTotals(settlement.invoiceTotal, settlement.subtotal, settlement.discountAmount);
  const paymentRoundOffAmount = settlement.roundOffAmount || 0;
  return `
    <section class="previous-settlement">
      <div class="center bold">${esc(config.name)}</div>
      <div class="center small">${esc(config.addr)} | ${esc(config.phone)}</div>
      <div class="divider"></div>
      <div class="bold">${isLegacy ? 'Opening Balance Settlement' : settlement.paymentBillNo ? 'Payment Bill' : 'Previous Invoice Settlement'}</div>
      <table>
        ${settlement.paymentBillNo ? `<tr><td>Invoice#</td><td style="text-align:right;">${esc(settlement.paymentBillNo)}</td></tr>` : ''}
        <tr><td>${isLegacy ? 'Balance' : 'Inv#'}</td><td style="text-align:right;">${esc(settlement.invoiceNo)}</td></tr>
        ${settlement.date ? `<tr><td>Invoice Date</td><td style="text-align:right;">${esc(settlement.date)}</td></tr>` : ''}
        <tr><td>Settlement Date</td><td style="text-align:right;">${esc(invoice.date)}</td></tr>
        <tr><td>Patient</td><td style="text-align:right;">${esc(invoice.patientName)}</td></tr>
      </table>
      <div class="divider"></div>
      ${itemRows ? `<table>${itemRows}</table>` : '<div class="small">No original invoice item details available.</div>'}
      <table class="totals">
        ${!isLegacy ? `<tr><td>Sub-Total</td><td style="text-align:right;">${money(settlement.subtotal)}</td></tr>
          ${settlement.discountAmount > 0
            ? `<tr><td>Discount</td><td style="text-align:right;">-${money(settlement.discountAmount)}</td></tr>`
            : ''}
          ${Math.abs(roundOffAmount) > 0.005
            ? `<tr><td>Round Off</td><td style="text-align:right;">${roundOffAmount > 0 ? '+' : '-'}${money(Math.abs(roundOffAmount))}</td></tr>`
            : ''}` : ''}
        <tr><td>${isLegacy ? 'Balance before payment' : 'Grand Total'}</td><td style="text-align:right;">${money(settlement.invoiceTotal)}</td></tr>
        ${!isLegacy ? `<tr><td>Paid at billing</td><td style="text-align:right;">${money(settlement.originalPaidAmount)}</td></tr>
          <tr><td>Due at billing</td><td style="text-align:right;">${money(settlement.originalDueAmount)}</td></tr>` : ''}
        <tr class="bold"><td>${isLegacy ? 'Paid now' : 'Partial Paid'}</td><td style="text-align:right;">${money(settlement.amountPaid)}</td></tr>
        ${Math.abs(settlement.roundOffAmount || 0) > 0.005
          ? `<tr><td>Payment Round Off</td><td style="text-align:right;">${paymentRoundOffAmount > 0 ? '+' : '-'}${money(Math.abs(paymentRoundOffAmount))}</td></tr>`
          : ''}
        <tr class="bold"><td>${isLegacy ? 'Remaining balance' : 'Due Balance'}</td><td style="text-align:right;">${money(settlement.remainingAmount)}</td></tr>
      </table>
    </section>`;
}

function buildA4PreviousDueHtml(
  config: InvoiceConfig,
  invoice: InvoicePrintData,
  settlement: PreviousDuePayment,
  currencySymbol: string
): string {
  const itemRows = settlement.items.map((item, index) => `
    <tr>
      <td class="c">${index + 1}</td>
      <td>${esc(item.name)}</td>
      <td class="c">${item.qty}</td>
      <td class="r">${currencySymbol} ${item.price.toFixed(2)}</td>
      <td class="r">${currencySymbol} ${item.total.toFixed(2)}</td>
    </tr>`).join('');
  const isLegacy = settlement.kind === 'legacy';
  const roundOffAmount = isLegacy
    ? 0
    : getRoundOffFromTotals(settlement.invoiceTotal, settlement.subtotal, settlement.discountAmount);
  const paymentRoundOffAmount = settlement.roundOffAmount || 0;
  return `
    <div class="box invoice-page previous-settlement">
      <div class="header">
        <div>
          <div class="shop-name">${esc(config.name)}</div>
          <div class="shop-sub">${esc(config.addr)} • ${esc(config.phone)}</div>
        </div>
        <div class="meta">
          <div class="badge">${isLegacy ? 'Opening Balance Settlement' : settlement.paymentBillNo ? 'Payment Bill' : 'Previous Invoice Settlement'}</div>
          <div class="inv-no">${esc(settlement.paymentBillNo || settlement.invoiceNo)}</div>
        </div>
      </div>
      <div class="grid-2">
        <div>
          <div class="sec-title">Patient Information</div>
          <div>Patient ID: ${esc(formatPatientId(invoice.patientId))}</div>
          <div class="b">${esc(invoice.patientName)}</div>
          <div>Phone: ${esc(invoice.phone)}</div>
        </div>
        <div>
          <div class="sec-title">Settlement</div>
          ${settlement.date ? `<div>Original invoice date: ${esc(settlement.date)}</div>` : ''}
          <div>Settlement date: ${esc(invoice.date)}</div>
          <div>Payment mode: ${esc(invoice.paymentMode)}</div>
        </div>
      </div>
      <div class="previous-meta">
        <span>${isLegacy ? 'Unallocated opening balance' : 'Original invoice'}: ${esc(settlement.invoiceNo)}</span>
      </div>
      ${itemRows
        ? `<table>
            <thead><tr><th class="c">#</th><th>Medicine</th><th class="c">Qty</th><th class="r">Rate</th><th class="r">Total</th></tr></thead>
            <tbody>${itemRows}</tbody>
          </table>`
        : '<div class="previous-empty">No original invoice item details available.</div>'}
      <div class="previous-totals">
        ${!isLegacy ? `<div><span>Sub-Total</span><span>${currencySymbol} ${settlement.subtotal.toFixed(2)}</span></div>
          ${settlement.discountAmount > 0
            ? `<div><span>Discount</span><span>- ${currencySymbol} ${settlement.discountAmount.toFixed(2)}</span></div>`
            : ''}
          ${Math.abs(roundOffAmount) > 0.005
            ? `<div><span>Round Off</span><span>${roundOffAmount > 0 ? '+' : '-'} ${currencySymbol} ${Math.abs(roundOffAmount).toFixed(2)}</span></div>`
            : ''}` : ''}
        <div><span>${isLegacy ? 'Balance before payment' : 'Grand Total'}</span><span>${currencySymbol} ${settlement.invoiceTotal.toFixed(2)}</span></div>
        ${!isLegacy ? `<div><span>Paid at billing</span><span>${currencySymbol} ${settlement.originalPaidAmount.toFixed(2)}</span></div>
          <div><span>Due at billing</span><span>${currencySymbol} ${settlement.originalDueAmount.toFixed(2)}</span></div>` : ''}
        <div><span>${isLegacy ? 'Paid now' : 'Partial Paid'}</span><span>${currencySymbol} ${settlement.amountPaid.toFixed(2)}</span></div>
        ${Math.abs(settlement.roundOffAmount || 0) > 0.005
          ? `<div><span>Payment Round Off</span><span>${paymentRoundOffAmount > 0 ? '+' : '-'} ${currencySymbol} ${Math.abs(paymentRoundOffAmount).toFixed(2)}</span></div>`
          : ''}
        <div><span>${isLegacy ? 'Remaining balance' : 'Due Balance'}</span><span>${currencySymbol} ${settlement.remainingAmount.toFixed(2)}</span></div>
      </div>
    </div>`;
}

export function resolveInvoiceHeading(config: InvoiceConfig, isReturn = false): string {
  if (!(config.showInvoiceTitle ?? Boolean(config.gst.trim()))) return '';
  if (isReturn) return 'Return / Exchange Memo';
  return config.invoiceTitle?.trim() || 'TAX INVOICE / CASH MEMO';
}

export function resolveInvoiceTerms(config: InvoiceConfig): string {
  if (config.showTerms === false) return '';
  return config.terms.trim() || '* Medicines once sold will not be returned without cash memo.';
}

export function resolveWhatsAppGroupLink(config: InvoiceConfig): string {
  return config.showWaGroup === false ? '' : config.waGroup.trim();
}

export function formatInvoiceItemRate(item: InvoicePrintData['items'][number]): string {
  const rate = Math.abs(item.price);
  const roundedLineTotal = Number((item.qty * Number(rate.toFixed(2))).toFixed(2));
  return roundedLineTotal === Number(item.total.toFixed(2))
    ? rate.toFixed(2)
    : rate.toFixed(4);
}

function buildThermalPaymentReceiptHtml(
  config: InvoiceConfig,
  invoice: InvoicePrintData,
  widthMm: 58 | 80,
  receipt: NonNullable<InvoicePrintData['paymentReceipt']>
): string {
  const money = moneyFor(getCurrencySymbol(config.currency));
  const paymentRoundOffAmount = receipt.roundOffAmount || 0;
  const licenseDetails = [
    config.dl.trim() ? `DL No: ${esc(config.dl.trim())}` : '',
    config.gst.trim() ? `GSTIN: ${esc(config.gst.trim())}` : '',
  ].filter(Boolean).join(' | ');
  const fontSize = widthMm === 58 ? '10.5px' : '11.5px';
  const itemRows = invoice.items.map((item, index) => `
    <tr><td colspan="3" style="padding-top:3px;">${index + 1}. ${esc(item.name)}</td></tr>
    <tr>
      <td style="color:#333;">${item.qty} x ${item.price.toFixed(2)}</td>
      <td></td>
      <td style="text-align:right;">${item.total.toFixed(2)}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Payment Bill ${esc(invoice.invNo)}</title>
<style>
  html { margin: 0; }
  body { font-family: 'Courier New', Consolas, monospace; margin: 0; padding: 3mm; color: #000; width: ${widthMm}mm; box-sizing: border-box; font-size: ${fontSize}; line-height: 1.4; }
  @page { size: ${widthMm}mm auto; margin: 0; }
  @media print { html, body { width: ${widthMm}mm; } }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .divider { border-top: 1px dashed #000; margin: 4px 0; }
  .small { font-size: 9px; color: #333; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; word-break: break-word; }
  .receipt-page { break-inside: avoid; page-break-inside: avoid; }
</style>
</head>
<body>
  <section class="receipt-page">
    <div class="center bold" style="font-size:${widthMm === 58 ? '12px' : '13px'};">${esc(config.name)}</div>
    <div class="center bold">PAYMENT BILL</div>
    <div class="center small">${esc(config.addr)}</div>
    <div class="center small">Ph: ${esc(config.phone)}</div>
    ${licenseDetails ? `<div class="center small">${licenseDetails}</div>` : ''}
    <div class="divider"></div>
    <table>
      <tr><td>Invoice#</td><td style="text-align:right;">${esc(invoice.invNo)}</td></tr>
      <tr><td>Original Inv#</td><td style="text-align:right;">${esc(receipt.originalInvoiceNo)}</td></tr>
      <tr><td>Date</td><td style="text-align:right;">${esc(invoice.date)}</td></tr>
      <tr><td>Patient</td><td style="text-align:right;">${esc(invoice.patientName)}</td></tr>
      <tr><td>Patient ID</td><td style="text-align:right;">${esc(formatPatientId(invoice.patientId))}</td></tr>
      <tr><td>Payment method</td><td style="text-align:right;">${esc(receipt.paymentMethod)}</td></tr>
    </table>
    <div class="divider"></div>
    <table>${itemRows}</table>
    <div class="divider"></div>
    <table>
      <tr><td>Sub-Total</td><td style="text-align:right;">${money(invoice.subtotal)}</td></tr>
      ${getDiscountAmount(invoice) > 0
        ? `<tr><td>Discount</td><td style="text-align:right;">-${money(getDiscountAmount(invoice))}</td></tr>`
        : ''}
      ${Math.abs(getRoundOffAmount(invoice)) > 0.005
        ? `<tr><td>Round Off</td><td style="text-align:right;">${getRoundOffAmount(invoice) > 0 ? '+' : '-'}${money(Math.abs(getRoundOffAmount(invoice)))}</td></tr>`
        : ''}
      <tr class="bold"><td>Grand Total</td><td style="text-align:right;">${money(receipt.originalInvoiceTotal)}</td></tr>
      <tr class="bold"><td>Partial Paid</td><td style="text-align:right;">${money(receipt.amountPaid)}</td></tr>
      ${Math.abs(paymentRoundOffAmount) > 0.005
        ? `<tr><td>Payment Round Off</td><td style="text-align:right;">${paymentRoundOffAmount > 0 ? '+' : '-'}${money(Math.abs(paymentRoundOffAmount))}</td></tr>`
        : ''}
      <tr class="bold"><td>Due Balance</td><td style="text-align:right;">${money(receipt.remainingDue)}</td></tr>
    </table>
    <div class="divider"></div>
    <div class="center bold" style="margin-top:6px;">Thank You!</div>
  </section>
</body>
</html>`;
}

function buildA4PaymentReceiptHtml(
  config: InvoiceConfig,
  invoice: InvoicePrintData,
  receipt: NonNullable<InvoicePrintData['paymentReceipt']>
): string {
  const currencySymbol = getCurrencySymbol(config.currency);
  const paymentRoundOffAmount = receipt.roundOffAmount || 0;
  const licenseDetails = [
    config.dl.trim() ? `DL No: ${esc(config.dl.trim())}` : '',
    config.gst.trim() ? `GSTIN: ${esc(config.gst.trim())}` : '',
  ].filter(Boolean).join(' | ');
  const itemRows = invoice.items.map((item, index) => `
    <tr>
      <td class="c">${index + 1}</td>
      <td>${esc(item.name)}</td>
      <td class="c">${item.qty}</td>
      <td class="r">${currencySymbol} ${item.price.toFixed(2)}</td>
      <td class="r">${currencySymbol} ${item.total.toFixed(2)}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Payment Bill ${esc(invoice.invNo)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 20px; color: #0f172a; font-size: 12px; line-height: 1.4; }
  .receipt { max-width: 800px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 8px; padding: 24px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 16px; gap: 16px; }
  .shop-name { font-size: 18px; font-weight: 800; text-transform: uppercase; }
  .sub { font-size: 11px; color: #475569; margin-top: 4px; }
  .meta { text-align: right; }
  .badge { display: inline-block; background: #ecfdf5; color: #065f46; border: 1px solid #6ee7b7; font-size: 11px; font-weight: 800; padding: 3px 10px; border-radius: 4px; }
  .number { font-size: 14px; font-weight: 700; font-family: monospace; margin-top: 6px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; margin-bottom: 16px; }
  .label { font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase; margin-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { padding: 6px; border-bottom: 1px solid #e2e8f0; }
  th { text-align: left; background: #f8fafc; }
  .c { text-align: center; }
  .r { text-align: right; }
  .totals { margin-left: auto; width: min(100%, 340px); font-family: monospace; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
  .amount { border-top: 1px solid #cbd5e1; font-weight: 800; }
</style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <div>
        <div class="shop-name">${esc(config.name)}</div>
        ${licenseDetails ? `<div class="sub">${licenseDetails}</div>` : ''}
        <div class="sub">${esc(config.addr)} • ${esc(config.phone)}</div>
      </div>
      <div class="meta">
        <div class="badge">Payment Bill</div>
        <div class="number">${esc(invoice.invNo)}</div>
        <div class="sub">Date: ${esc(invoice.date)}</div>
      </div>
    </div>
    <div class="grid">
      <div>
        <div class="label">Patient</div>
        <div><strong>${esc(invoice.patientName)}</strong></div>
        <div>Patient ID: ${esc(formatPatientId(invoice.patientId))}</div>
        <div>Phone: ${esc(invoice.phone)}</div>
      </div>
      <div>
        <div class="label">Payment Details</div>
        <div>Original invoice: <strong>${esc(receipt.originalInvoiceNo)}</strong></div>
        <div>Method: <strong>${esc(receipt.paymentMethod)}</strong></div>
      </div>
    </div>
    <table>
      <thead><tr><th class="c">#</th><th>Medicine</th><th class="c">Qty</th><th class="r">Rate</th><th class="r">Total</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
    <div class="totals">
      <div><span>Sub-Total</span><span>${currencySymbol} ${invoice.subtotal.toFixed(2)}</span></div>
      ${getDiscountAmount(invoice) > 0
        ? `<div><span>Discount</span><span>- ${currencySymbol} ${getDiscountAmount(invoice).toFixed(2)}</span></div>`
        : ''}
      ${Math.abs(getRoundOffAmount(invoice)) > 0.005
        ? `<div><span>Round Off</span><span>${getRoundOffAmount(invoice) > 0 ? '+' : '-'} ${currencySymbol} ${Math.abs(getRoundOffAmount(invoice)).toFixed(2)}</span></div>`
        : ''}
      <div class="amount"><span>Grand Total</span><span>${currencySymbol} ${receipt.originalInvoiceTotal.toFixed(2)}</span></div>
      <div class="amount"><span>Partial Paid</span><span>${currencySymbol} ${receipt.amountPaid.toFixed(2)}</span></div>
      ${Math.abs(paymentRoundOffAmount) > 0.005
        ? `<div><span>Payment Round Off</span><span>${paymentRoundOffAmount > 0 ? '+' : '-'} ${currencySymbol} ${Math.abs(paymentRoundOffAmount).toFixed(2)}</span></div>`
        : ''}
      <div class="amount"><span>Due Balance</span><span>${currencySymbol} ${receipt.remainingDue.toFixed(2)}</span></div>
    </div>
  </div>
</body>
</html>`;
}

// Thermal receipts (58mm / 80mm) — self-contained HTML, no dependency on the
// app's Tailwind stylesheet. Modeled on nodedr-pos's proven zero-setup
// pattern: @page{size:<width>mm auto; margin:0}, box-sizing:border-box, and a
// left-aligned body — a centered body plus a printer/engine that ignores the
// custom @page size and falls back to A4/Letter would otherwise clip the
// receipt to a sliver on the physical thermal head. This is the exact
// mechanism that lets any thermal printer already installed as an OS printer
// (no driver, no app-side setup) render a correctly-sized slip via the
// browser's native print dialog.
function buildThermalHtml(config: InvoiceConfig, invoice: InvoicePrintData, widthMm: 58 | 80): string {
  if (invoice.paymentReceipt) {
    return buildThermalPaymentReceiptHtml(config, invoice, widthMm, invoice.paymentReceipt);
  }

  const money = moneyFor(getCurrencySymbol(config.currency));
  const isReturn = Boolean(invoice.returnOfInvoiceNo);
  const invoiceHeading = resolveInvoiceHeading(config, isReturn);
  const waGroupLink = resolveWhatsAppGroupLink(config);
  const licenseDetails = [
    config.dl.trim() ? `DL No: ${esc(config.dl.trim())}` : '',
    config.gst.trim() ? `GSTIN: ${esc(config.gst.trim())}` : '',
  ].filter(Boolean).join(' | ');
  const terms = resolveInvoiceTerms(config);
  const fontSize = widthMm === 58 ? '10.5px' : '11.5px';
  const itemRows = invoice.items
    .map(
      it => `
      <tr>
        <td colspan="3" style="padding-top:3px;">${esc(it.name)}</td>
      </tr>
      <tr>
        <td style="color:#333;">${it.qty} x ${formatInvoiceItemRate(it)}</td>
        <td></td>
        <td style="text-align:right;font-weight:700;">${it.total.toFixed(2)}</td>
      </tr>`
    )
    .join('');
  const previousDueHtml = invoice.previousDuePayments
    ?.map(settlement => buildThermalPreviousDueHtml(config, invoice, settlement, money))
    .join('') || '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${isReturn ? 'Return' : 'Receipt'} ${esc(invoice.invNo)}</title>
<style>
  html { margin: 0; }
  body {
    font-family: 'Courier New', Consolas, monospace;
    margin: 0;
    padding: 3mm;
    color: #000;
    width: ${widthMm}mm;
    box-sizing: border-box;
    font-size: ${fontSize};
    line-height: 1.4;
  }
  @page { size: ${widthMm}mm auto; margin: 0; }
  @media print {
    html, body { width: ${widthMm}mm; }
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .divider { border-top: 1px dashed #000; margin: 4px 0; }
  .small { font-size: 9px; color: #333; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 0; vertical-align: top; word-break: break-word; }
  .totals td { padding: 1px 0; }
  .receipt-page, .previous-settlement { break-inside: avoid; page-break-inside: avoid; }
  .previous-settlement { break-before: page; page-break-before: always; }
</style>
</head>
<body>
  <section class="receipt-page">
  <div class="center bold" style="font-size:${widthMm === 58 ? '12px' : '13px'};">${esc(config.name)}</div>
  ${invoiceHeading ? `<div class="center bold">${esc(invoiceHeading)}</div>` : ''}
  <div class="center small">${esc(config.addr)}</div>
  <div class="center small">Ph: ${esc(config.phone)}</div>
  ${licenseDetails ? `<div class="center small">${licenseDetails}</div>` : ''}
  <div class="divider"></div>
  <table>
    <tr><td>${isReturn ? 'Return#' : 'Inv#'}</td><td style="text-align:right;">${esc(invoice.invNo)}</td></tr>
    ${isReturn ? `<tr><td>Original Inv#</td><td style="text-align:right;">${esc(invoice.returnOfInvoiceNo || '')}</td></tr>` : ''}
    <tr><td>Date</td><td style="text-align:right;">${esc(invoice.date)}</td></tr>
    <tr><td>Patient</td><td style="text-align:right;">${esc(invoice.patientName)}</td></tr>
    <tr><td>Doctor</td><td style="text-align:right;">${esc(invoice.doctor)}</td></tr>
    <tr><td>Pay Mode</td><td style="text-align:right;">${esc(invoice.paymentMode)}</td></tr>
  </table>
  <div class="divider"></div>
  <table>${itemRows}</table>
  <div class="divider"></div>
  <table class="totals">
    <tr><td>Sub-Total</td><td style="text-align:right;">${money(invoice.subtotal)}</td></tr>
    ${getDiscountAmount(invoice) > 0
      ? `<tr><td>Discount</td><td style="text-align:right;">-${money(getDiscountAmount(invoice))}</td></tr>`
      : ''}
    ${Math.abs(getRoundOffAmount(invoice)) > 0.005
      ? `<tr><td>Round Off</td><td style="text-align:right;">${getRoundOffAmount(invoice) > 0 ? '+' : '-'}${money(Math.abs(getRoundOffAmount(invoice)))}</td></tr>`
      : ''}
    <tr class="bold" style="font-size:${widthMm === 58 ? '11.5px' : '12.5px'};">
      <td>${invoice.grandTotal < 0 ? 'Refund Total' : isReturn ? 'Exchange Balance' : 'Grand Total'}</td><td style="text-align:right;">${money(Math.abs(invoice.grandTotal))}</td>
    </tr>
    <tr><td>${invoice.paidAmount < 0 ? 'Refunded' : 'Paid'}</td><td style="text-align:right;">${money(Math.abs(invoice.paidAmount))}</td></tr>
    ${Math.abs(invoice.dueAmount) > 0.005
      ? `<tr class="bold"><td>${invoice.dueAmount < 0 ? 'Refund Remaining' : 'Due'}</td><td style="text-align:right;">${money(Math.abs(invoice.dueAmount))}</td></tr>`
      : ''}
  </table>
  <div class="divider"></div>
  ${terms ? `<div class="small" style="white-space:pre-line;">${esc(terms)}</div>` : ''}
  ${waGroupLink ? `<div class="small center" style="margin-top:2px;">WhatsApp: ${esc(waGroupLink)}</div>` : ''}
  <div class="center bold" style="margin-top:6px;">Thank You!</div>
  </section>
  ${previousDueHtml}
</body>
</html>`;
}

// A4 tax-invoice layout — fully self-contained CSS (previously this reused
// the on-screen modal's Tailwind-classed innerHTML, but the print window
// never loaded Tailwind, so borders/flex layout/colors silently dropped out
// of the printed page). Rebuilt here from data with real CSS rules instead.
function buildA4Html(config: InvoiceConfig, invoice: InvoicePrintData): string {
  if (invoice.paymentReceipt) return buildA4PaymentReceiptHtml(config, invoice, invoice.paymentReceipt);

  const currencySymbol = getCurrencySymbol(config.currency);
  const isReturn = Boolean(invoice.returnOfInvoiceNo);
  const invoiceHeading = resolveInvoiceHeading(config, isReturn);
  const waGroupLink = resolveWhatsAppGroupLink(config);
  const licenseDetails = [
    config.dl.trim() ? `DL No: ${esc(config.dl.trim())}` : '',
    config.gst.trim() ? `GSTIN: ${esc(config.gst.trim())}` : '',
  ].filter(Boolean).join(' | ');
  const terms = resolveInvoiceTerms(config);
  const itemRows = invoice.items
    .map(
      (it, idx) => `
      <tr>
        <td class="c">${idx + 1}</td>
        <td class="b">${esc(it.name)}</td>
        <td class="c">${it.qty}</td>
        <td class="r">${currencySymbol} ${formatInvoiceItemRate(it)}</td>
        <td class="r b">${currencySymbol} ${it.total.toFixed(2)}</td>
      </tr>`
    )
    .join('');
  const previousDueHtml = invoice.previousDuePayments
    ?.map(settlement => buildA4PreviousDueHtml(config, invoice, settlement, currencySymbol))
    .join('') || '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Tax Invoice - ${esc(invoice.invNo)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; margin: 0; padding: 20px; color: #0f172a; font-size: 12px; line-height: 1.4; }
  .box { max-width: 800px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 8px; padding: 24px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 16px; gap: 16px; }
  .shop-name { font-size: 18px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; }
  .shop-sub { font-size: 11px; color: #475569; margin-top: 4px; font-family: monospace; }
  .badge { display: inline-block; background: #ecfdf5; color: #065f46; border: 1px solid #6ee7b7; font-size: 11px; font-weight: 800; padding: 3px 10px; border-radius: 4px; text-transform: uppercase; }
  .meta { text-align: right; }
  .inv-no { font-size: 14px; font-weight: 700; font-family: monospace; margin-top: 6px; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; margin-bottom: 16px; }
  .sec-title { font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; font-weight: 700; color: #334155; font-size: 11px; }
  .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; }
  .footer { display: flex; justify-content: space-between; align-items: flex-end; border-top: 2px solid #e2e8f0; padding-top: 16px; gap: 16px; }
  .terms { max-width: 55%; font-size: 10px; color: #64748b; line-height: 1.4; }
  .totals { text-align: right; min-width: 220px; font-family: monospace; font-size: 12px; }
  .totals .row { display: flex; justify-content: space-between; padding: 2px 0; color: #475569; }
  .grand { display: flex; justify-content: space-between; border-top: 1px solid #cbd5e1; padding-top: 6px; margin-top: 4px; font-size: 14px; font-weight: 800; }
  .due { color: #dc2626; font-weight: 700; }
  .paid { color: #16a34a; font-weight: 700; }
  .invoice-page { break-inside: avoid; page-break-inside: avoid; }
  .previous-settlement { break-before: page; page-break-before: always; margin: 0 auto; }
  .previous-meta { display: flex; justify-content: space-between; margin-bottom: 8px; font-family: monospace; }
  .previous-settlement table { margin-bottom: 8px; }
  .previous-settlement th, .previous-settlement td { padding: 5px 7px; }
  .previous-empty { color: #64748b; font-size: 11px; margin: 8px 0; }
  .previous-totals { margin-left: auto; width: 300px; font-family: monospace; }
  .previous-totals div { display: flex; justify-content: space-between; padding: 2px 0; }
</style>
</head>
<body>
  <div class="box invoice-page">
    <div class="header">
      <div>
        <div class="shop-name">${esc(config.name)}</div>
        ${licenseDetails ? `<div class="shop-sub">${licenseDetails}</div>` : ''}
        <div class="shop-sub">${esc(config.addr)} • ${esc(config.phone)}</div>
      </div>
      <div class="meta">
        ${invoiceHeading ? `<span class="badge">${esc(invoiceHeading)}</span>` : ''}
        <div class="inv-no">${esc(invoice.invNo)}</div>
        ${isReturn ? `<div class="shop-sub">Original invoice: ${esc(invoice.returnOfInvoiceNo || '')}</div>` : ''}
        <div class="shop-sub">Date: ${esc(invoice.date)}</div>
      </div>
    </div>

    <div class="grid-2">
      <div>
        <div class="sec-title">Patient Information</div>
        <div>Patient ID: ${esc(formatPatientId(invoice.patientId))}</div>
        <div class="b">${esc(invoice.patientName)}</div>
        <div>Phone: ${esc(invoice.phone)}</div>
        <div>${esc(invoice.ageGender)} • ${esc(invoice.address)}</div>
      </div>
      <div>
        <div class="sec-title">Clinical Consultation &amp; Mode</div>
        <div>Prescribing Doctor / OPD:</div>
        <div class="b">${esc(invoice.doctor)}</div>
        <div style="margin-top:6px;">Payment Mode: <b>${esc(invoice.paymentMode)}</b></div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="c" style="width:36px;">#</th>
          <th>Particulars / Medicine Name</th>
          <th class="c" style="width:90px;">Qty / Strip</th>
          <th class="r" style="width:110px;">MRP Rate</th>
          <th class="r" style="width:120px;">Total</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>

    <div class="footer">
      <div class="terms">
        ${terms ? `<div class="b">Terms &amp; Conditions:</div><div style="white-space:pre-line;">${esc(terms)}</div>` : ''}
        ${waGroupLink ? `<div class="paid" style="margin-top:4px;">WhatsApp Group: ${esc(waGroupLink)}</div>` : ''}
      </div>
      <div class="totals">
        <div class="row"><span>Sub-Total:</span><span>${currencySymbol} ${invoice.subtotal.toFixed(2)}</span></div>
        ${getDiscountAmount(invoice) > 0
          ? `<div class="row" style="color:#4338ca;font-weight:700;"><span>Discount:</span><span>- ${currencySymbol} ${getDiscountAmount(invoice).toFixed(2)}</span></div>`
          : ''}
        ${Math.abs(getRoundOffAmount(invoice)) > 0.005
          ? `<div class="row"><span>Round Off:</span><span>${getRoundOffAmount(invoice) > 0 ? '+' : '-'} ${currencySymbol} ${Math.abs(getRoundOffAmount(invoice)).toFixed(2)}</span></div>`
          : ''}
        <div class="grand"><span>${invoice.grandTotal < 0 ? 'Refund Total:' : isReturn ? 'Exchange Balance:' : 'Grand Total:'}</span><span>${currencySymbol} ${Math.abs(invoice.grandTotal).toFixed(2)}</span></div>
        <div class="row paid"><span>${invoice.paidAmount < 0 ? 'Refunded:' : 'Paid:'}</span><span>${currencySymbol} ${Math.abs(invoice.paidAmount).toFixed(2)}</span></div>
        ${Math.abs(invoice.dueAmount) > 0.005
          ? `<div class="row due" style="border-top:1px dashed #fca5a5;padding-top:2px;"><span>${invoice.dueAmount < 0 ? 'Refund Remaining:' : 'Due Balance:'}</span><span>${currencySymbol} ${Math.abs(invoice.dueAmount).toFixed(2)}</span></div>`
          : ''}
      </div>
    </div>
  </div>
  ${previousDueHtml}
</body>
</html>`;
}

export function buildInvoiceHtml(config: InvoiceConfig, invoice: InvoicePrintData, format: PrinterFormat): string {
  if (format === 'thermal_58mm') return buildThermalHtml(config, invoice, 58);
  if (format === 'thermal_80mm') return buildThermalHtml(config, invoice, 80);
  return buildA4Html(config, invoice);
}

export function printInvoiceReceipt(config: InvoiceConfig, invoice: InvoicePrintData, format?: PrinterFormat): void {
  const resolved = resolvePrinterFormat(config, format);
  printHtml(buildInvoiceHtml(config, invoice, resolved));
}
