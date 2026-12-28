import { CLASS_LEVELS, classLevelOrder, splitClassName } from "./class-placement";
import { isPaymentPeriod, type PaymentPeriod } from "./fee-ledger";
import { isTermPeriod, sessionTuitionTerms, type TermPeriod } from "./payment-period";
import { itemFamily, itemVariant, studentAccount, type OpeningDebt } from "./student-account";
import { getStudentFeeObligations } from "./student-importer";
import type { ClassFeeConfig, ConcessionCategoryConfig, PaymentStatus, ReportSummary, SchoolProfile } from "./types";
export interface ReportReceiptSource {
  id: string;
  receiptNumber: string;
  amountPaid: number;
  date: string;
  timestamp?: string;
  term: string;
  session: string;
  isVoided?: boolean;
  paymentMethod: string;
  bankName?: string | null;
  items: { name: string; category: string; amount: number; paymentTerm?: string | null }[];
}

/** A receipt with no current student: an outside payer, or a student who was later removed. */
export interface ReportUnlinkedReceiptSource extends ReportReceiptSource {
  regNumber: string;
  studentName: string;
  studentClass: string;
  parentName: string;
  parentPhone: string;
}

export interface ReportStudentSource {
  id: string;
  regNumber: string;
  fullName: string;
  className: string;
  parentName: string;
  parentPhone: string;
  totalTermBill: number;
  receipts: ReportReceiptSource[];
}

export interface ReportQuery {
  term?: string;
  classLevel?: string;
  arm?: string;
  status?: string;
  bank?: string;
  fee?: string;
  from?: string;
  to?: string;
}

export interface ReportReceiptRef {
  id: string;
  receiptNumber: string;
  amount: number;
  date: string;
  bankName: string;
  fees: string;
}

export interface ReportStudentRow {
  /** Only "student" rows are counted as students or carry a bill and balance. */
  kind: "student" | "outside" | "removed";
  id: string;
  regNumber: string;
  fullName: string;
  class: string;
  parentName: string;
  parentPhone: string;
  totalTermBill: number;
  totalPaid: number;
  balanceRemaining: number;
  status: PaymentStatus;
  paymentBank: string;
  paidBanks: string[];
  receivedAmount: number;
  receipts: ReportReceiptRef[];
  lastPaymentDate?: string;
}

export interface AccountReportOptions {
  classLevels: string[];
  arms: string[];
  banks: string[];
  feeTypes: string[];
  terms: string[];
}

export interface AccountReportApplied {
  term: string;
  classLevel: string;
  arm: string;
  status: string;
  bank: string;
  fee: string;
  from: string;
  to: string;
  session: string;
  /** The period that bills, balances and payment status are worked out for. */
  billPeriod: PaymentPeriod;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

export function canonicalFeeName(item: { name?: string; category?: string }): string {
  const name = (item.name || "").trim();
  if (/previous\s*term\s*debt|\b3t\s*debt\b/i.test(name)) return "Previous Term Debt";
  if (item.category === "Tuition" || /tuition|school fees/i.test(name)) return "School Fees";
  if (/sport/i.test(name)) return "Sport Wears";
  const family = itemFamily(name);
  const variant = itemVariant(name);
  if (family === "Uniform") return variant ? `Uniform (${variant})` : "School Uniform";
  if (family === "Textbooks") return variant ? `Textbooks (${variant})` : "Textbooks";
  if (family) return family;
  if (/\bahis\b/i.test(name)) return "AHIS";
  if (/\bwaec\s*ssce\b/i.test(name)) return "WAEC SSCE";
  if (/\bneco\s*ssce\b/i.test(name)) return "NECO SSCE";
  if (/\bbabece\b/i.test(name)) return "BABECE";
  if (/\bbece\b/i.test(name)) return "BECE";
  if (!name && item.category === "Uniform") return "School Uniform";
  if (!name && item.category === "Books") return "Books";
  if (name.toUpperCase() === "CUSTOM") return "Other";
  return name.replace(/\s+/g, " ") || item.category || "Other";
}

/** "School Uniform" covers Male and Female, and "Textbooks" covers Arts and Science. Every other fee matches itself. */
export function feeMatches(line: { name?: string; category?: string }, fee: string): boolean {
  if (!fee || fee === "ALL") return true;
  const name = canonicalFeeName(line).toLowerCase();
  const wanted = fee.trim().toLowerCase();
  if (name === wanted) return true;
  if (wanted === "school uniform") return name.startsWith("uniform (");
  if (wanted === "textbooks") return name.startsWith("textbooks (");
  return false;
}

export const STANDARD_FEE_FILTERS = [
  "School Fees",
  "Notebook",
  "Textbooks",
  "Textbooks (Arts)",
  "Textbooks (Science)",
  "School Uniform",
  "Uniform (Male)",
  "Uniform (Female)",
  "Sport Wears",
  "WAEC SSCE",
  "NECO SSCE",
  "BABECE",
  "BECE",
  "Transport / Bus Service",
  "Laboratory & Practical Fees",
  "Excursion & Field Trip",
  "Badge fee",
  "Certificate and testimonials",
  "Admission form fees",
  "Examination fees",
  "Sale of scrapped assets",
  "Hall rent",
  "Jamb center fees",
  "Alfurqan clinic fees",
  "AHIS",
  "Previous Term Debt",
];

export function parseDayNumber(value: string | undefined): number | null {
  const text = (value || "").trim();
  if (!text) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return Number(iso[1]) * 10000 + Number(iso[2]) * 100 + Number(iso[3]);
  const written = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(text);
  if (!written) return null;
  const month = MONTHS[written[2].slice(0, 3).toLowerCase()];
  if (!month) return null;
  return Number(written[3]) * 10000 + month * 100 + Number(written[1]);
}

export function sameAcademicSession(left: string, right: string): boolean {
  const clean = (value: string) => value.replace(/\bAcademic\s*/gi, "").replace(/\s*Session\s*/gi, "").trim().toLowerCase();
  return clean(left) === clean(right);
}

type ReportLine = { name: string; category: string; amount: number; term: string };

/**
 * A receipt's money by fee and term. The lines always add up to the amount paid:
 * - a receipt without items was a school fees payment;
 * - an older whole-session line is spread over terms the same way the student's account does it;
 * - any amount the items do not explain is kept as "Not itemised" instead of being lost.
 */
function receiptLines(receipt: ReportReceiptSource, className: string, activeTerm: TermPeriod): ReportLine[] {
  const items = receipt.items.length
    ? receipt.items
    : [{ name: "Tuition / School Fees", category: "Tuition", amount: receipt.amountPaid, paymentTerm: receipt.term }];
  const lines: ReportLine[] = [];
  for (const item of items) {
    const term = item.paymentTerm || receipt.term;
    const amount = Number(item.amount) || 0;
    const line = { name: item.name, category: item.category };
    if (term !== "Whole Session") {
      lines.push({ ...line, amount, term });
    } else if (item.category === "Tuition") {
      const terms = sessionTuitionTerms(className);
      const cents = Math.round(amount * 100);
      terms.forEach((name, index) => lines.push({
        ...line,
        amount: (Math.floor(cents / terms.length) + (index < cents % terms.length ? 1 : 0)) / 100,
        term: name,
      }));
    } else {
      lines.push({ ...line, amount, term: activeTerm });
    }
  }
  const unexplained = roundMoney((Number(receipt.amountPaid) || 0) - lines.reduce((sum, line) => sum + line.amount, 0));
  if (unexplained !== 0) {
    lines.push({ name: "Not itemised", category: "Other", amount: unexplained, term: isTermPeriod(receipt.term) ? receipt.term : activeTerm });
  }
  return lines;
}

/** The one bank (or Cash) a receipt belongs to, so no payment is counted under two banks. */
export function receiptBankLabel(receipt: Pick<ReportReceiptSource, "bankName" | "paymentMethod">): string {
  const name = (receipt.bankName || "").trim().replace(/\s+/g, " ");
  if (name.toLowerCase() === "cash") return "Cash";
  if (name) return name;
  return (receipt.paymentMethod || "").toLowerCase() === "cash" ? "Cash" : "Unspecified";
}

/** "Ja'iz Bank Plc", "JAIZ BANK" and "Jaiz  Bank" are the same bank. */
export function bankKey(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim().replace(/ (plc|ltd|limited)$/, "");
}

export function bankMatches(receipt: Pick<ReportReceiptSource, "bankName" | "paymentMethod">, bank: string): boolean {
  if (!bank || bank === "ALL") return true;
  return bankKey(receiptBankLabel(receipt)) === bankKey(bank);
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

interface PaymentFilter {
  /** A term or "Whole Session" of the current session, or "ALL" for every term of every session. */
  term: string;
  fee: string;
  from: number | null;
  to: number | null;
  session: string;
}

/** The part of a receipt that matches the term, fee and dates, or null when none of it does. */
function receiptPortion(receipt: ReportReceiptSource, allLines: ReportLine[], filter: PaymentFilter): { amount: number; fees: string[] } | null {
  if (receipt.isVoided) return null;
  if (filter.term !== "ALL" && !sameAcademicSession(receipt.session, filter.session)) return null;
  const day = receiptDay(receipt);
  if (filter.from !== null && (day === null || day < filter.from)) return null;
  if (filter.to !== null && (day === null || day > filter.to)) return null;

  const everyTerm = filter.term === "ALL" || filter.term === "Whole Session";
  const lines = allLines.filter((line) => (everyTerm || line.term === filter.term) && feeMatches(line, filter.fee));
  if (!lines.length) return null;
  return {
    amount: roundMoney(lines.reduce((sum, line) => sum + line.amount, 0)),
    fees: Array.from(new Set(lines.map((line) => canonicalFeeName(line)))),
  };
}

/** The payment date on the receipt. The time it was issued is used only when that date cannot be read. */
function receiptDay(receipt: Pick<ReportReceiptSource, "date" | "timestamp">): number | null {
  return parseDayNumber(receipt.date) ?? parseDayNumber(receipt.timestamp);
}

/** Adds a name to a list of choices unless the same name is there with different capitals or spacing. */
function addChoice(choices: Map<string, string>, name: string, key = name.toLowerCase()) {
  if (name && !choices.has(key)) choices.set(key, name);
}

function sortArm(left: string, right: string): number {
  const preferred = ["A", "B", "C", "D"];
  const leftIndex = preferred.indexOf(left.toUpperCase());
  const rightIndex = preferred.indexOf(right.toUpperCase());
  if (leftIndex !== -1 || rightIndex !== -1) {
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  }
  return left.localeCompare(right);
}

function statusMatches(filter: string, status: PaymentStatus, bill: number): boolean {
  if (filter === "ALL") return true;
  if (filter === "FULL") return bill === 0 || status === "FULL";
  if (filter === "PARTIAL") return bill > 0 && status === "PARTIAL";
  if (filter === "UNPAID") return bill > 0 && status === "UNPAID";
  return true;
}

export function buildAccountReport(
  students: ReportStudentSource[],
  school: Omit<Pick<SchoolProfile, "currentTerm" | "currentSession" | "feeStructure" | "concessions" | "bankAccounts" | "examFees" | "itemPrices">, "concessions"> & {
    concessions?: Partial<ConcessionCategoryConfig>;
  },
  query: ReportQuery,
  openingDebts: Record<string, OpeningDebt> = {},
  unlinkedReceipts: ReportUnlinkedReceiptSource[] = []
) {
  const activeTerm: TermPeriod = isTermPeriod(school.currentTerm) ? school.currentTerm : "1st Term";
  const requestedTerm = query.term && (query.term === "ALL" || isPaymentPeriod(query.term)) ? query.term : "ALL";
  // Bills and balances always belong to one period. With every term chosen, that is the current term.
  const ledgerPeriod: PaymentPeriod = requestedTerm === "ALL" ? activeTerm : requestedTerm;
  const classLevel = query.classLevel && query.classLevel !== "ALL" ? query.classLevel : "ALL";
  const arm = query.arm && query.arm !== "ALL" ? query.arm : "ALL";
  const status = query.status || "ALL";
  const bank = query.bank && query.bank !== "ALL" ? query.bank : "ALL";
  const fee = query.fee && query.fee !== "ALL" ? query.fee : "ALL";
  let from = parseDayNumber(query.from);
  let to = parseDayNumber(query.to);
  if (from !== null && to !== null && from > to) [from, to] = [to, from];
  const session = (school.currentSession || "").replace(/\bAcademic\s*/gi, "").trim();
  const filter: PaymentFilter = { term: requestedTerm, fee, from, to, session };
  const feeStructure = (school.feeStructure || []) as ClassFeeConfig[];
  const concessions = school.concessions as ConcessionCategoryConfig | undefined;

  const classLevels = new Set<string>();
  const arms = new Set<string>();
  // The name saved in Settings is shown for a bank, however older receipts spelled it.
  const banks = new Map<string, string>();
  for (const name of ["Cash", ...(school.bankAccounts || []).map((item) => (item.bankName || "").trim())]) addChoice(banks, name, bankKey(name));
  const feeTypes = new Map<string, string>();
  for (const name of STANDARD_FEE_FILTERS) addChoice(feeTypes, name);
  const bankName = (receipt: ReportReceiptSource) => {
    const label = receiptBankLabel(receipt);
    return banks.get(bankKey(label)) || label;
  };

  // Work out every valid receipt once. All totals below come from these same lines.
  const linesByReceipt = new Map<ReportReceiptSource, ReportLine[]>();
  const readReceipt = (receipt: ReportReceiptSource, className: string) => {
    if (receipt.isVoided) return;
    const lines = receiptLines(receipt, className, activeTerm);
    linesByReceipt.set(receipt, lines);
    const label = receiptBankLabel(receipt);
    addChoice(banks, label, bankKey(label));
    for (const line of lines) addChoice(feeTypes, canonicalFeeName(line));
  };
  for (const student of students) {
    const placement = splitClassName(student.className);
    if (placement.level) classLevels.add(placement.level);
    if (placement.arm) arms.add(placement.arm);
    for (const receipt of student.receipts) readReceipt(receipt, student.className);
  }
  for (const receipt of unlinkedReceipts) {
    // An outside payer's "class" can be free text such as "Hall Rent", so only real classes are offered.
    const placement = splitClassName(receipt.studentClass);
    if ((CLASS_LEVELS as readonly string[]).includes(placement.level)) {
      classLevels.add(placement.level);
      if (placement.arm) arms.add(placement.arm);
    }
    readReceipt(receipt, receipt.studentClass);
  }

  const inClass = (className: string) => {
    const placement = splitClassName(className);
    return (classLevel === "ALL" || placement.level.toLowerCase() === classLevel.toLowerCase())
      && (arm === "ALL" || placement.arm.toLowerCase() === arm.toLowerCase());
  };

  const bankBuckets = new Map<string, { totalAmount: number; receiptCount: number }>();
  /** Matching payments, newest first. Bank totals are added before the bank filter, so every bank stays visible. */
  const collect = (receipts: ReportReceiptSource[]) => {
    const beforeBank = receipts.flatMap((receipt) => {
      const portion = receiptPortion(receipt, linesByReceipt.get(receipt) || [], filter);
      return portion ? [{ receipt, portion }] : [];
    });
    for (const { receipt, portion } of beforeBank) {
      const label = bankName(receipt);
      const bucket = bankBuckets.get(label) || { totalAmount: 0, receiptCount: 0 };
      bucket.totalAmount = roundMoney(bucket.totalAmount + portion.amount);
      bucket.receiptCount += 1;
      bankBuckets.set(label, bucket);
    }
    const matches = beforeBank
      .filter(({ receipt }) => bankMatches(receipt, bank))
      .sort((left, right) => (receiptDay(right.receipt) || 0) - (receiptDay(left.receipt) || 0));
    const paidBanks = Array.from(new Set(matches.map(({ receipt }) => bankName(receipt))));
    return {
      paidBanks,
      paymentBank: paidBanks.join(", ") || "—",
      receivedAmount: roundMoney(matches.reduce((sum, match) => sum + match.portion.amount, 0)),
      receipts: matches.map(({ receipt, portion }) => ({
        id: receipt.id,
        receiptNumber: receipt.receiptNumber,
        amount: portion.amount,
        date: receipt.date,
        bankName: bankName(receipt),
        fees: portion.fees.join(", "),
      })),
      lastPaymentDate: matches[0]?.receipt.date,
    };
  };

  const paymentFilterOn = bank !== "ALL" || fee !== "ALL" || from !== null || to !== null;
  const rows: ReportStudentRow[] = [];
  let billPaid = 0;
  for (const student of students) {
    if (!inClass(student.className)) continue;

    const sessionReceipts = student.receipts.filter((receipt) => !receipt.isVoided && sameAcademicSession(receipt.session, session));
    const obligations = getStudentFeeObligations(student.fullName, student.className, feeStructure, concessions, student.totalTermBill || 0);
    // School fees for the period, plus fixed-price items started this session and any existing debt.
    const ledger = studentAccount({
      obligations,
      sessionReceipts,
      debtReceipts: student.receipts,
      period: ledgerPeriod,
      activeTerm,
      className: student.className,
      prices: { examFees: school.examFees, itemPrices: school.itemPrices },
      openingDebt: openingDebts[student.id],
    });
    if (!statusMatches(status, ledger.status, ledger.totalBill)) continue;

    const payments = collect(student.receipts);
    if (paymentFilterOn && !payments.receipts.length) continue;
    billPaid += ledger.totalPaid;
    rows.push({
      kind: "student",
      id: student.id,
      regNumber: student.regNumber,
      fullName: student.fullName,
      class: student.className,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      totalTermBill: ledger.totalBill,
      totalPaid: ledger.totalPaid,
      balanceRemaining: ledger.balanceRemaining,
      status: ledger.status,
      ...payments,
    });
  }

  // Payment status describes a student's account, so these receipts only show when no status is chosen.
  for (const receipt of status === "ALL" ? unlinkedReceipts : []) {
    if (!inClass(receipt.studentClass)) continue;
    const payments = collect([receipt]);
    if (!payments.receipts.length) continue;
    const regNumber = (receipt.regNumber || "").trim();
    rows.push({
      kind: regNumber && regNumber.toUpperCase() !== "N/A" ? "removed" : "outside",
      id: `receipt:${receipt.id}`,
      regNumber: regNumber || "N/A",
      fullName: receipt.studentName,
      class: receipt.studentClass,
      parentName: receipt.parentName,
      parentPhone: receipt.parentPhone,
      totalTermBill: 0,
      totalPaid: 0,
      balanceRemaining: 0,
      status: "UNPAID",
      ...payments,
    });
  }

  const studentRows = rows.filter((row) => row.kind === "student");
  const bankTotal = Array.from(bankBuckets.values()).reduce((sum, item) => sum + item.totalAmount, 0);
  const bankReconciliation = Array.from(bankBuckets.entries())
    .map(([bankName, stats]) => ({
      bankName,
      totalAmount: stats.totalAmount,
      receiptCount: stats.receiptCount,
      percentage: bankTotal > 0 ? Math.round((stats.totalAmount / bankTotal) * 100) : 0,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const expectedRevenue = roundMoney(rows.reduce((sum, row) => sum + row.totalTermBill, 0));
  const collectedRevenue = roundMoney(rows.reduce((sum, row) => sum + row.receivedAmount, 0));
  const outstandingDebt = roundMoney(rows.reduce((sum, row) => sum + row.balanceRemaining, 0));
  const summary: ReportSummary = {
    period: requestedTerm === "ALL" ? "All terms and sessions" : `${requestedTerm} • ${session}`,
    totalStudents: studentRows.length,
    expectedRevenue,
    collectedRevenue,
    outstandingDebt,
    // Share of the bills that is settled. Money for other terms, sessions or outside payers does not count toward it.
    collectionRate: expectedRevenue > 0 ? Math.min(100, Math.round((billPaid / expectedRevenue) * 100)) : 0,
    fullPaymentCount: studentRows.filter((row) => row.totalTermBill === 0 || row.status === "FULL").length,
    partialPaymentCount: studentRows.filter((row) => row.totalTermBill > 0 && row.status === "PARTIAL").length,
    unpaidCount: studentRows.filter((row) => row.totalTermBill > 0 && row.status === "UNPAID").length,
    filteredBank: bank !== "ALL" ? bank : undefined,
    filteredClass: classLevel !== "ALL" ? classLevel : undefined,
    bankReconciliation,
    bankSpecificCollection: bank !== "ALL" ? collectedRevenue : undefined,
  };

  const options: AccountReportOptions = {
    classLevels: Array.from(classLevels).sort((a, b) => classLevelOrder(a) - classLevelOrder(b) || a.localeCompare(b)),
    arms: Array.from(arms).sort(sortArm),
    banks: Array.from(banks.values()).sort((a, b) => a.localeCompare(b)),
    feeTypes: [
      ...STANDARD_FEE_FILTERS,
      ...Array.from(feeTypes.values()).filter((name) => !STANDARD_FEE_FILTERS.includes(name)).sort((a, b) => a.localeCompare(b)),
    ],
    terms: ["ALL", "1st Term", "2nd Term", "3rd Term", "Whole Session"],
  };
  const applied: AccountReportApplied = {
    term: requestedTerm,
    classLevel,
    arm,
    status,
    bank,
    fee,
    from: query.from || "",
    to: query.to || "",
    session,
    billPeriod: ledgerPeriod,
  };
  return { rows, summary, options, applied };
}
