import { splitClassName } from "./class-placement";
import { canonicalExamName, examFeeAmount } from "./exam-fees";
import { calculatePeriodFeeBalance, type TermPeriod } from "./payment-period";
import type { FeeAmounts, PaymentPeriod } from "./fee-ledger";
import type { PaymentStatus } from "./types";

/**
 * Fixed-price items. Like WAEC and NECO, a student owes one only after paying part of it:
 * the rest stays as a balance until it is cleared. Nothing paid means nothing owed.
 * Prices depend on the student's class group and the option the cashier picks
 * (Textbooks Arts/Science, Uniform Male/Female). They are edited in Settings and
 * counted once per academic session.
 */
export const ITEM_PRICE_GROUPS = [
  { id: "pre-nursery", label: "Pre-Nursery", levels: ["Pre-Nursery"] },
  { id: "nursery", label: "Nursery 1 & 2", levels: ["Nursery 1", "Nursery 2"] },
  { id: "pre-basic", label: "Pre-Basic", levels: ["Pre-Basic"] },
  { id: "basic-1-4", label: "Basic 1–4", levels: ["Basic 1", "Basic 2", "Basic 3", "Basic 4"] },
  { id: "basic-5", label: "Basic 5", levels: ["Basic 5"] },
  { id: "basic-6", label: "Basic 6", levels: ["Basic 6"] },
  { id: "jss", label: "JSS 1–3", levels: ["JSS 1", "JSS 2", "JSS 3"] },
  { id: "ss-1", label: "SS 1", levels: ["SS 1"] },
  { id: "ss-2-3", label: "SS 2–3", levels: ["SS 2", "SS 3"] },
] as const;

export interface ItemPriceRow {
  group: string;
  textbooksArts: number;
  textbooksScience: number;
  notebook: number;
  uniformMale: number;
  uniformFemale: number;
  sportWears: number;
}

export const ITEM_PRICE_FIELDS = ["textbooksArts", "textbooksScience", "notebook", "uniformMale", "uniformFemale", "sportWears"] as const;

function row(group: string, textbooksArts: number, textbooksScience: number, notebook: number, uniformMale: number, uniformFemale: number, sportWears: number): ItemPriceRow {
  return { group, textbooksArts, textbooksScience, notebook, uniformMale, uniformFemale, sportWears };
}

/** The school's price list. */
export const DEFAULT_ITEM_PRICES: ItemPriceRow[] = [
  row("pre-nursery", 13000, 13000, 5000, 10000, 12000, 11000),
  row("nursery", 15000, 15000, 5000, 10000, 12000, 11000),
  row("pre-basic", 15000, 15000, 7000, 10000, 12000, 11000),
  row("basic-1-4", 18000, 18000, 7000, 12000, 14000, 12000),
  row("basic-5", 21000, 21000, 7000, 12000, 14000, 12000),
  row("basic-6", 13000, 13000, 7000, 12000, 14000, 12000),
  row("jss", 19000, 19000, 8000, 16000, 18000, 13000),
  row("ss-1", 40000, 35000, 10000, 16000, 18000, 13000),
  row("ss-2-3", 18000, 18000, 10000, 16000, 18000, 13000),
];

/** Every class group, in order, with saved prices where valid and the price list otherwise. */
export function readStoredItemPrices(value: unknown): ItemPriceRow[] {
  const saved = Array.isArray(value) ? value as Partial<ItemPriceRow>[] : [];
  return DEFAULT_ITEM_PRICES.map((fallback) => {
    const stored = saved.find((item) => item && item.group === fallback.group);
    const next = { ...fallback };
    for (const field of ITEM_PRICE_FIELDS) {
      const amount = Number(stored?.[field]);
      if (stored && field in stored && Number.isFinite(amount) && amount >= 0) next[field] = Math.round(amount * 100) / 100;
    }
    return next;
  });
}

/** The price row for a class such as "JSS 2 B" or "SS 1 A". Unknown classes have no row. */
export function itemPriceRow(className: string | null | undefined, itemPrices: ItemPriceRow[] | null | undefined): ItemPriceRow | null {
  const level = splitClassName(className || "").level.toLowerCase();
  if (!level) return null;
  const group = ITEM_PRICE_GROUPS.find((item) => item.levels.some((candidate) => candidate.toLowerCase() === level));
  if (!group) return null;
  return readStoredItemPrices(itemPrices).find((item) => item.group === group.id) || null;
}

export const PREVIOUS_DEBT_NAME = "Previous Term Debt";
const PREVIOUS_DEBT = /previous\s*term\s*debt|\b3t\s*debt\b/i;

export function isPreviousDebt(name: string | undefined | null): boolean {
  return PREVIOUS_DEBT.test(name || "");
}

export type ItemFamily = "Textbooks" | "Notebook" | "Uniform" | "Sport Wears";

/** Which fixed-price item a receipt line pays for. Male and female uniform are one item, as are Arts and Science textbooks. */
export function itemFamily(name: string | undefined | null): ItemFamily | null {
  const text = name || "";
  if (/note\s*books?/i.test(text)) return "Notebook";
  if (/text\s*books?/i.test(text)) return "Textbooks";
  if (/uniform/i.test(text)) return "Uniform";
  if (/sports?\s*wears?/i.test(text)) return "Sport Wears";
  return null;
}

/** The option picked on the line: Arts/Science for textbooks, Male/Female for uniform. Older lines have none. */
export function itemVariant(name: string | undefined | null): "Arts" | "Science" | "Male" | "Female" | null {
  const text = name || "";
  const family = itemFamily(text);
  if (family === "Textbooks") {
    if (/\bscience\b|\(\s*s\s*\)/i.test(text)) return "Science";
    if (/\barts?\b|\(\s*a\s*\)/i.test(text)) return "Arts";
  }
  if (family === "Uniform") {
    if (/\bfemale\b/i.test(text)) return "Female";
    if (/\bmale\b/i.test(text)) return "Male";
  }
  return null;
}

/** Kept for older callers: the item a line pays for, or null. */
export function canonicalItemName(name: string | undefined | null): ItemFamily | null {
  return itemFamily(name);
}

/** WAEC, NECO, BECE, BABECE, or a fixed-price item. Lines with the same result share one balance. */
export function trackedFeeName(name: string | undefined | null): string | null {
  return canonicalExamName(name || "") || itemFamily(name);
}

export interface FeePrices {
  examFees?: Record<string, number> | null;
  itemPrices?: ItemPriceRow[] | null;
}

/** An item's price for a class and option. Without an option, the lower price is used so no one is shown owing more. */
export function itemPrice(family: ItemFamily, variant: ReturnType<typeof itemVariant>, priceRow: ItemPriceRow | null): number {
  if (!priceRow) return 0;
  if (family === "Notebook") return priceRow.notebook;
  if (family === "Sport Wears") return priceRow.sportWears;
  if (family === "Textbooks") {
    if (variant === "Arts") return priceRow.textbooksArts;
    if (variant === "Science") return priceRow.textbooksScience;
    return Math.min(priceRow.textbooksArts, priceRow.textbooksScience);
  }
  if (variant === "Male") return priceRow.uniformMale;
  if (variant === "Female") return priceRow.uniformFemale;
  return Math.min(priceRow.uniformMale, priceRow.uniformFemale);
}

/** True when the class has different Arts and Science textbook prices (SS 1 on the school's list). */
export function textbooksHaveStreams(className: string | null | undefined, itemPrices: ItemPriceRow[] | null | undefined): boolean {
  const priceRow = itemPriceRow(className, itemPrices);
  return Boolean(priceRow && priceRow.textbooksArts !== priceRow.textbooksScience);
}

type LineLike = { name?: string; category?: string; amount?: number };
type ReceiptLike = { isVoided?: boolean; timestamp?: string | Date; items?: LineLike[] };

export function paidTowardTracked(receipts: ReceiptLike[], trackedName: string): number {
  return roundMoney(receipts.filter((receipt) => !receipt.isVoided).reduce((sum, receipt) => sum + (receipt.items || []).reduce((line, item) =>
    trackedFeeName(item.name) === trackedName ? line + (Number(item.amount) || 0) : line, 0), 0));
}

/** A debt the student owed before this system. Payments made on or after `since` reduce it. */
export interface OpeningDebt {
  amount: number;
  since?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export function readOpeningDebts(value: unknown): Record<string, OpeningDebt> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, OpeningDebt> = {};
  for (const [studentId, raw] of Object.entries(value as Record<string, unknown>)) {
    const entry = raw && typeof raw === "object" ? raw as Partial<OpeningDebt> : { amount: Number(raw) };
    const amount = roundMoney(Number(entry.amount) || 0);
    if (amount > 0) result[studentId] = { ...entry, amount };
  }
  return result;
}

function receiptTime(receipt: ReceiptLike): number {
  const value = receipt.timestamp instanceof Date ? receipt.timestamp.getTime() : Date.parse(String(receipt.timestamp || ""));
  return Number.isFinite(value) ? value : 0;
}

/** Previous-debt payments that count toward this debt, across every session. */
export function paidTowardDebt(receipts: ReceiptLike[], debt: OpeningDebt | null | undefined): number {
  if (!debt || !(debt.amount > 0)) return 0;
  const since = debt.since ? Date.parse(debt.since) : NaN;
  return roundMoney(receipts.filter((receipt) => !receipt.isVoided && (!Number.isFinite(since) || receiptTime(receipt) >= since))
    .reduce((sum, receipt) => sum + (receipt.items || []).reduce((line, item) => isPreviousDebt(item.name) ? line + (Number(item.amount) || 0) : line, 0), 0));
}

const ITEM_FAMILIES: ItemFamily[] = ["Textbooks", "Notebook", "Uniform", "Sport Wears"];

/** Lines from active receipts, oldest first. */
function orderedLines(receipts: ReceiptLike[]): LineLike[] {
  return receipts
    .map((receipt, index) => ({ receipt, index }))
    .filter(({ receipt }) => !receipt.isVoided)
    .sort((left, right) => receiptTime(left.receipt) - receiptTime(right.receipt) || left.index - right.index)
    .flatMap(({ receipt }) => receipt.items || []);
}

/** The option picked most recently for an item (e.g. the last uniform line saying Female). */
function latestVariant(family: ItemFamily, lines: LineLike[]): ReturnType<typeof itemVariant> {
  let variant: ReturnType<typeof itemVariant> = null;
  for (const line of lines) {
    if (itemFamily(line.name) === family) variant = itemVariant(line.name) || variant;
  }
  return variant;
}

/** Price of an exam, or of an item for the student's class and the option picked on these lines. */
function trackedPrice(tracked: string, lines: LineLike[], className: string | null | undefined, prices: FeePrices): number {
  if (ITEM_FAMILIES.includes(tracked as ItemFamily)) {
    const family = tracked as ItemFamily;
    return itemPrice(family, latestVariant(family, lines), itemPriceRow(className, prices.itemPrices));
  }
  return examFeeAmount(tracked, prices.examFees);
}

/** How an item reads on screen: "Uniform (Female)", "Textbooks (Arts)", or "School Uniform" when no option was picked. */
function itemLabel(family: ItemFamily, variant: ReturnType<typeof itemVariant>): string {
  if (family === "Uniform") return variant ? `Uniform (${variant})` : "School Uniform";
  if (family === "Textbooks" && variant) return `Textbooks (${variant})`;
  return family;
}

/** The price and the balance left after this line, for a fixed-price item, an exam, or the previous debt. */
export function lineCharge(
  item: LineLike,
  context: {
    sessionReceipts: ReceiptLike[];
    debtReceipts?: ReceiptLike[];
    earlierLines?: LineLike[];
    prices: FeePrices;
    openingDebt?: OpeningDebt | null;
    className?: string | null;
  }
): { chargeAmount: number; chargeBalance: number } | null {
  const paidNow = Number(item.amount) || 0;
  const earlier = context.earlierLines || [];
  const tracked = trackedFeeName(item.name);
  if (tracked) {
    const price = trackedPrice(tracked, [...orderedLines(context.sessionReceipts), ...earlier, item], context.className, context.prices);
    const before = paidTowardTracked(context.sessionReceipts, tracked) + paidTowardTracked([{ items: earlier }], tracked);
    return { chargeAmount: price, chargeBalance: Math.max(0, roundMoney(price - before - paidNow)) };
  }
  if (isPreviousDebt(item.name) && context.openingDebt && context.openingDebt.amount > 0) {
    const before = paidTowardDebt(context.debtReceipts || [], context.openingDebt) + paidTowardDebt([{ items: earlier }], { amount: context.openingDebt.amount });
    return { chargeAmount: context.openingDebt.amount, chargeBalance: Math.max(0, roundMoney(context.openingDebt.amount - before - paidNow)) };
  }
  return null;
}

/** "WAEC SSCE", "Uniform (Female)" or "Previous debt": the label for a line's remaining balance. */
export function balanceLabel(item: { name?: string }): string | null {
  if (isPreviousDebt(item.name)) return "Previous debt";
  const family = itemFamily(item.name);
  if (family) return itemLabel(family, itemVariant(item.name));
  return canonicalExamName(item.name || "");
}

/** School fees are tuition only. Books, uniform and sport wears are fixed-price items now. */
export function schoolFeeObligations(obligations: FeeAmounts): FeeAmounts {
  return { ...obligations, Books: 0, Uniform: 0, PTA: 0 };
}

/** The bill basis kept on the student record. It is the fee schedule figure that tuition is worked out from. */
export function feeBasis(obligations: FeeAmounts): number {
  return roundMoney(obligations.Tuition + obligations.Books + obligations.Uniform + obligations.PTA);
}

export interface AccountItem {
  name: string;
  price: number;
  paid: number;
  balance: number;
}

export interface StudentAccount {
  schoolFees: ReturnType<typeof calculatePeriodFeeBalance>;
  items: AccountItem[];
  debt: { amount: number; paid: number; balance: number } | null;
  totalBill: number;
  totalPaid: number;
  balanceRemaining: number;
  status: PaymentStatus;
}

type PeriodReceipt = Parameters<typeof calculatePeriodFeeBalance>[1][number] & ReceiptLike;

/**
 * Everything a student owes: school fees for the period, any fixed-price item they started
 * paying this session, and an existing debt entered on their record.
 */
export function studentAccount(input: {
  obligations: FeeAmounts;
  sessionReceipts: PeriodReceipt[];
  debtReceipts?: ReceiptLike[];
  period: PaymentPeriod;
  activeTerm: TermPeriod;
  className?: string | null;
  prices: FeePrices;
  openingDebt?: OpeningDebt | null;
}): StudentAccount {
  const schoolFees = calculatePeriodFeeBalance(schoolFeeObligations(input.obligations), input.sessionReceipts, input.period, input.activeTerm, input.className);

  const started = new Set<string>();
  for (const receipt of input.sessionReceipts) {
    if (receipt.isVoided) continue;
    for (const item of receipt.items || []) {
      const tracked = trackedFeeName((item as LineLike).name);
      if (tracked && (Number(item.amount) || 0) > 0) started.add(tracked);
    }
  }
  const lines = orderedLines(input.sessionReceipts);
  const items: AccountItem[] = Array.from(started).map((tracked) => {
    const price = trackedPrice(tracked, lines, input.className, input.prices);
    const paid = paidTowardTracked(input.sessionReceipts, tracked);
    const name = ITEM_FAMILIES.includes(tracked as ItemFamily)
      ? itemLabel(tracked as ItemFamily, latestVariant(tracked as ItemFamily, lines))
      : tracked;
    return { name, price, paid, balance: Math.max(0, roundMoney(price - paid)) };
  });

  const debt = input.openingDebt && input.openingDebt.amount > 0
    ? (() => {
      const paid = paidTowardDebt(input.debtReceipts || input.sessionReceipts, input.openingDebt);
      return { amount: input.openingDebt.amount, paid, balance: Math.max(0, roundMoney(input.openingDebt.amount - paid)) };
    })()
    : null;

  const totalBill = roundMoney(schoolFees.totalBill + items.reduce((sum, item) => sum + item.price, 0) + (debt?.amount || 0));
  const totalPaid = roundMoney(schoolFees.totalPaid + items.reduce((sum, item) => sum + Math.min(item.paid, item.price), 0) + Math.min(debt?.paid || 0, debt?.amount || 0));
  const balanceRemaining = roundMoney(schoolFees.balanceRemaining + items.reduce((sum, item) => sum + item.balance, 0) + (debt?.balance || 0));
  const status: PaymentStatus = totalBill === 0 ? "UNPAID" : balanceRemaining === 0 ? "FULL" : totalPaid > 0 ? "PARTIAL" : "UNPAID";
  return { schoolFees, items, debt, totalBill, totalPaid, balanceRemaining, status };
}

/** Lines on a new receipt that pay more than is left on an item or the previous debt. */
export function overpaidLines(
  items: LineLike[],
  context: { sessionReceipts: ReceiptLike[]; debtReceipts?: ReceiptLike[]; prices: FeePrices; openingDebt?: OpeningDebt | null; className?: string | null }
): { name: string; amount: number; remaining: number }[] {
  const result: { name: string; amount: number; remaining: number }[] = [];
  items.forEach((item, index) => {
    const amount = Number(item.amount) || 0;
    if (amount <= 0) return;
    const charge = lineCharge({ ...item, amount: 0 }, { ...context, earlierLines: items.slice(0, index) });
    if (charge && amount > charge.chargeBalance + 0.001) {
      result.push({ name: balanceLabel(item) || item.name || "Item", amount, remaining: charge.chargeBalance });
    }
  });
  return result;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
