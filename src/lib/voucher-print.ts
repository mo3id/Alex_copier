/**
 * The printed cash voucher: إذن استلام نقدية / إذن صرف نقدية.
 *
 * The treasury screen used to call `window.print()` on the page itself, so the
 * paper carried the app header, the empty form and the buttons — and no voucher
 * at all. A voucher is a document a person signs and files, so it is built here
 * on its own: the company's letterhead, the voucher number and date, who paid
 * whom, the amount, what it was for, and the signature lines.
 *
 * Two sizes, one document: A4 for the file, and an 80mm roll for the counter.
 */

export type VoucherPrintSize = "a4" | "receipt";
export type VoucherDirection = "RECEIPT" | "PAYMENT";

export interface VoucherCompany {
  name?: string | null;
  nameAr?: string | null;
  address?: string | null;
  phone?: string | null;
  taxNumber?: string | null;
  logoUrl?: string | null;
}

export interface VoucherPrintInput {
  lang: "ar" | "en";
  size: VoucherPrintSize;
  direction: VoucherDirection;
  voucherNumber: string;
  date: string | Date;
  company?: VoucherCompany | null;
  treasuryName: string;
  partyLabel: string;
  partyName: string;
  amount: number;
  currency?: string;
  description: string;
  status?: string;
  createdByName?: string | null;
  reversed?: boolean;
  beneficiaryCompany?: string | null;
  /** A settlement uses the same sheet under its own name. */
  titleOverride?: { ar: string; en: string } | null;
  /** Extra rows the document needs (direction, method, who collected it). */
  extraFields?: { label: string; value: string }[] | null;
}

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char
  ));

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function money(value: number): string {
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(round2(value));
}

function dateText(value: string | Date, lang: "ar" | "en"): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${two(date.getUTCDate())}/${two(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
  if (lang === "en") return day;
  const time = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
  return `${day} — ${time}`;
}

const LABELS = {
  ar: {
    receipt: "إذن استلام نقدية",
    payment: "إذن صرف نقدية",
    number: "رقم الإذن",
    date: "التاريخ",
    receivedFrom: "استلمنا من",
    paidTo: "صرفنا إلى",
    amount: "المبلغ",
    currency: "ج.م",
    forWhat: "وذلك مقابل",
    treasury: "الخزينة",
    company: "الشركة",
    beneficiary: "الشركة المستفيدة",
    status: "الحالة",
    reversed: "ملغي بعكس",
    signatures: ["المُسلِّم", "المُستلِم", "المحاسب", "المدير المسؤول"],
    printedBy: "طُبع بواسطة",
    copyNote: "نسخة من الإذن — تُحفظ في ملف الخزينة",
  },
  en: {
    receipt: "Cash Receipt Voucher",
    payment: "Cash Payment Voucher",
    number: "Voucher No.",
    date: "Date",
    receivedFrom: "Received from",
    paidTo: "Paid to",
    amount: "Amount",
    currency: "EGP",
    forWhat: "Being",
    treasury: "Treasury",
    company: "Company",
    beneficiary: "Beneficiary company",
    status: "Status",
    reversed: "Reversed",
    signatures: ["Paid by", "Received by", "Accountant", "Authorised by"],
    printedBy: "Printed by",
    copyNote: "Voucher copy — kept in the treasury file",
  },
} as const;

const STATUS_LABELS: Record<string, { ar: string; en: string }> = {
  POSTED: { ar: "مُرحّل", en: "Posted" },
  PENDING: { ar: "معلّق", en: "Pending" },
  REVERSED: { ar: "معكوس", en: "Reversed" },
};

function companyBlock(company: VoucherCompany | null | undefined, lang: "ar" | "en"): string {
  if (!company) return "";
  const name = (lang === "en" ? company.name || company.nameAr : company.nameAr || company.name) || "";
  const contact = [company.address, company.phone].filter(Boolean).map(String).join(" · ");
  const tax = company.taxNumber
    ? `${lang === "ar" ? "الرقم الضريبي" : "Tax no."} ${company.taxNumber}`
    : "";
  const logo = company.logoUrl
    ? `<img class="logo" src="${esc(company.logoUrl)}" alt="">`
    : "";
  return `<div class="co">${logo}<div class="co-text">
      <div class="co-name">${esc(name)}</div>
      ${contact ? `<div class="co-line">${esc(contact)}</div>` : ""}
      ${tax ? `<div class="co-line">${esc(tax)}</div>` : ""}
    </div></div>`;
}

/** One field of the voucher body: a label and the value that belongs to it. */
function field(label: string, value: string, options: { strong?: boolean; wide?: boolean } = {}): string {
  return `<div class="f${options.wide ? " wide" : ""}">
      <div class="fl">${esc(label)}</div>
      <div class="fv${options.strong ? " strong" : ""}">${esc(value)}</div>
    </div>`;
}

export function renderVoucherHtml(input: VoucherPrintInput): string {
  const lang = input.lang;
  const L = LABELS[lang];
  const dir = lang === "ar" ? "rtl" : "ltr";
  const receipt = input.size === "receipt";
  const title = input.titleOverride ? input.titleOverride[lang] : input.direction === "RECEIPT" ? L.receipt : L.payment;
  const status = input.status ? STATUS_LABELS[input.status]?.[lang] ?? input.status : "";
  const partyTitle = input.direction === "RECEIPT" ? L.receivedFrom : L.paidTo;

  const rows = [
    field(L.number, input.voucherNumber),
    field(L.date, dateText(input.date, lang)),
    field(L.treasury, input.treasuryName),
    field(L.company, (lang === "en" ? input.company?.name : input.company?.nameAr) || input.company?.name || ""),
    ...(input.beneficiaryCompany ? [field(L.beneficiary, input.beneficiaryCompany)] : []),
    ...(status ? [field(L.status, status)] : []),
    ...(input.extraFields ?? []).map((row) => field(row.label, row.value)),
  ].join("");

  const amountBox = `<div class="amount">
      <div class="amount-label">${esc(L.amount)}</div>
      <div class="amount-value">${esc(money(input.amount))} <span class="cur">${esc(input.currency ?? L.currency)}</span></div>
    </div>`;

  const signatures = L.signatures
    .map((label) => `<div class="sign"><div class="sign-line"></div><div class="sign-label">${esc(label)}</div></div>`)
    .join("");

  const pageSize = receipt ? "80mm 150mm" : "A4 portrait";
  const width = receipt ? "72mm" : "100%";

  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8">
<title>${esc(title)} ${esc(input.voucherNumber)}</title>
<style>
@font-face { font-family: "Cairo Print"; src: url("/fonts/cairo-arabic.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFC, U+200C-200E, U+2010-2011; }
@font-face { font-family: "Cairo Print"; src: url("/fonts/cairo-latin.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0000-00FF, U+2000-206F, U+20AC; }
* { box-sizing: border-box; }
@page { size: ${pageSize}; margin: ${receipt ? "2mm" : "12mm"}; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: "Cairo Print", "Segoe UI", Tahoma, Arial, sans-serif; font-size: ${receipt ? "9pt" : "11pt"}; }
.voucher { width: ${width}; margin: 0 auto; }
.co { display: flex; align-items: center; gap: 4mm; border-bottom: 2px solid #000; padding-bottom: 2.5mm; max-width: 100%; }
/* The letterhead is a flex row, and a flex item that cannot shrink overflows the
   sheet instead of wrapping: «شركة جملة قطع غيار أليكس كوبير للتجارة والتوزيع»
   was cut off at the page edge. The text block takes the width that is left and
   its lines wrap. */
.co-text { flex: 1 1 auto; min-width: 0; }
.logo { height: ${receipt ? "12mm" : "18mm"}; width: auto; max-width: 40mm; object-fit: contain; flex: 0 0 auto; }
.co-name { font-size: ${receipt ? "11pt" : "15pt"}; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
.co-line { font-size: ${receipt ? "7.5pt" : "9pt"}; color: #333; overflow-wrap: anywhere; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 4mm; margin: 3mm 0 4mm; }
.head > * { min-width: 0; }
.title { font-size: ${receipt ? "12pt" : "17pt"}; font-weight: 700; }
.subtitle { font-size: ${receipt ? "8pt" : "10pt"}; color: #333; margin-top: 1mm; }
.grid { display: grid; grid-template-columns: ${receipt ? "1fr" : "1fr 1fr"}; gap: ${receipt ? "2mm" : "3mm 6mm"}; border: 1.5px solid #000; padding: ${receipt ? "2.5mm" : "5mm"}; }
.f { display: flex; gap: 2mm; align-items: baseline; }
.fl { font-size: ${receipt ? "7.5pt" : "9pt"}; color: #444; white-space: nowrap; }
.fl::after { content: ":"; }
.fv { font-weight: 600; border-bottom: 1px dotted #666; flex: 1; padding-bottom: 0.5mm; min-height: 4mm; }
.fv.strong { font-weight: 700; }
.f.wide { grid-column: 1 / -1; }
.party { border: 1.5px solid #000; border-top: 0; padding: ${receipt ? "2.5mm" : "5mm"}; }
.party-label { font-size: ${receipt ? "7.5pt" : "9pt"}; color: #444; }
.party-name { font-size: ${receipt ? "11pt" : "14pt"}; font-weight: 700; margin-top: 1mm; }
.amount { border: 2px solid #000; border-top: 0; padding: ${receipt ? "3mm 2.5mm" : "6mm 5mm"}; display: flex; justify-content: space-between; align-items: center; gap: 4mm; }
.amount-label { font-size: ${receipt ? "8pt" : "10pt"}; font-weight: 700; }
.amount-value { font-size: ${receipt ? "16pt" : "22pt"}; font-weight: 700; font-variant-numeric: tabular-nums; }
.cur { font-size: ${receipt ? "9pt" : "12pt"}; font-weight: 600; }
.why { border: 1.5px solid #000; border-top: 0; padding: ${receipt ? "2.5mm" : "5mm"}; min-height: ${receipt ? "14mm" : "24mm"}; }
.why-label { font-size: ${receipt ? "7.5pt" : "9pt"}; color: #444; }
.why-text { margin-top: 1.5mm; font-size: ${receipt ? "9pt" : "11pt"}; line-height: 1.5; white-space: pre-wrap; }
.signs { display: grid; grid-template-columns: repeat(${receipt ? 2 : 4}, 1fr); gap: ${receipt ? "4mm 3mm" : "6mm"}; margin-top: ${receipt ? "6mm" : "12mm"}; }
.sign-line { border-top: 1px solid #000; height: 1px; }
.sign-label { font-size: ${receipt ? "7.5pt" : "9pt"}; color: #333; padding-top: 1.5mm; text-align: center; }
.foot { margin-top: ${receipt ? "4mm" : "8mm"}; display: flex; justify-content: space-between; font-size: ${receipt ? "6.5pt" : "8pt"}; color: #555; }
.flag { display: inline-block; border: 1px solid #000; padding: 0.5mm 2mm; font-size: ${receipt ? "7pt" : "8.5pt"}; font-weight: 700; }
/* On screen the sheet had no side margin: @page only applies to paper, so the
   preview in the browser showed the letterhead running off the right edge and
   read as a cut company name. The preview now looks like the sheet. */
@media screen { body { padding: 10mm; background: #f1f5f9; } .voucher { background: #fff; padding: 10mm; box-shadow: 0 0 0 1px #cbd5e1; } }
@media print { body { background: #fff; } }
</style></head>
<body><div class="voucher">
  ${companyBlock(input.company, lang)}
  <div class="head">
    <div>
      <div class="title">${esc(title)}</div>
      <div class="subtitle">${esc(input.voucherNumber)}</div>
    </div>
    ${input.reversed ? `<div class="flag">${esc(L.reversed)}</div>` : ""}
  </div>
  <div class="grid">${rows}</div>
  <div class="party">
    <div class="party-label">${esc(partyTitle)}</div>
    <div class="party-name">${esc(input.partyName || "—")}</div>
    ${input.partyLabel ? `<div class="party-label">${esc(input.partyLabel)}</div>` : ""}
  </div>
  ${amountBox}
  <div class="why">
    <div class="why-label">${esc(L.forWhat)}</div>
    <div class="why-text">${esc(input.description)}</div>
  </div>
  <div class="signs">${signatures}</div>
  <div class="foot">
    <span>${esc(L.copyNote)}</span>
    <span>${esc(L.printedBy)}: ${esc(input.createdByName || "—")} · ${esc(dateText(new Date(), lang))}</span>
  </div>
</div></body></html>`;
}
