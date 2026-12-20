import { canonicalExamName, DEFAULT_EXAM_FEES, examFeeAmount } from "./exam-fees";
import { calculatePeriodFeeBalance, type TermPeriod } from "./payment-period";
import type { FeeAmounts, PaymentPeriod } from "./fee-ledger";
import type { PaymentStatus } from "./types";

/**
 * Fixed-price items. Like WAEC and NECO, a student owes one only after paying part of it:
 * the rest stays as a balance until it is cleared. Nothing paid means nothing owed.
 * Prices are edited in Settings and counted once per academic session.
 */
export const DEFAULT_ITEM_FEES: Record<string, number> = {
  Notebook: 10000,
  Textbooks: 10000,
  "School Uniform": 10000,
  "Sport Wears": 6000,
};

export const PREVIOUS_DEBT_NAME = "Previous Term Debt";
const PREVIOUS_DEBT = /previous\s*term\s*debt|\b3t\s*debt\b/i;

export function isPreviousDebt(name: string | undefined | null): boolean {
  return PREVIOUS_DEBT.test(name || "");
}

export function canonicalItemName(name: string | undefined | null): string | null {
  const text = name || "";
  if (/note\s*books?/i.test(text)) return "Notebook";
  if (/text\s*books?/i.test(text)) return "Textbooks";
  if (/uniform/i.test(text)) return "School Uniform";
  if (/sports?\s*wears?/i.test(text)) return "Sport Wears";
  return null;
}

/** WAEC, NECO, BECE, BABECE, Notebook, Textbooks, School Uniform, or Sport Wears. */
export function trackedFeeName(name: string | undefined | null): string | null {
  return canonicalExamName(name || "") || canonicalItemName(name);
}

export function itemFeeAmount(name: string, configured?: Record<string, number> | null): number {
  const amount = Number(configured?.[name]);
  if (configured && name in configured && Number.isFinite(amount) && amount >= 0) return amount;
  return Number(DEFAULT_ITEM_FEES[name]) || 0;
}

export function readStoredItemFees(value: unknown): Record<string, number> {
  const source = value && typeof value === "object" ? value as Record<string, number> : {};
  return Object.fromEntries(Object.keys(DEFAULT_ITEM_FEES).map((name) => [name, itemFeeAmount(name, source)]));
}

export interface FeePrices {
  examFees?: Record<string, number> | null;
  itemFees?: Record<string, number> | null;
}

export function trackedFeePrice(trackedName: string, prices: FeePrices): number {
  if (trackedName in DEFAULT_EXAM_FEES) return examFeeAmount(trackedName, prices.examFees);
  return itemFeeAmount(trackedName, prices.itemFees);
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

/** The price and the balance left after this line, for a fixed-price item or the previous debt. */
export function lineCharge(
  item: LineLike,
  context: {
    sessionReceipts: ReceiptLike[];
    debtReceipts?: ReceiptLike[];
    earlierLines?: LineLike[];
    prices: FeePrices;
    openingDebt?: OpeningDebt | null;
  }
): { chargeAmount: number; chargeBalance: number } | null {
  const paidNow = Number(item.amount) || 0;
  const earlier = context.earlierLines || [];
  const tracked = trackedFeeName(item.name);
  if (tracked) {
    const price = trackedFeePrice(tracked, context.prices);
    const before = paidTowardTracked(context.sessionReceipts, tracked) + paidTowardTracked([{ items: earlier }], tracked);
    return { chargeAmount: price, chargeBalance: Math.max(0, roundMoney(price - before - paidNow)) };
  }
  if (isPreviousDebt(item.name) && context.openingDebt && context.openingDebt.amount > 0) {
    const before = paidTowardDebt(context.debtReceipts || [], context.openingDebt) + paidTowardDebt([{ items: earlier }], { amount: context.openingDebt.amount });
    return { chargeAmount: context.openingDebt.amount, chargeBalance: Math.max(0, roundMoney(context.openingDebt.amount - before - paidNow)) };
  }
  return null;
}

/** "WAEC SSCE", "School Uniform" or "Previous debt": the label for a line's remaining balance. */
export function balanceLabel(item: { name?: string }): string | null {
  if (isPreviousDebt(item.name)) return "Previous debt";
  return trackedFeeName(item.name);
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
  const items: AccountItem[] = Array.from(started).map((name) => {
    const price = trackedFeePrice(name, input.prices);
    const paid = paidTowardTracked(input.sessionReceipts, name);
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
  context: { sessionReceipts: ReceiptLike[]; debtReceipts?: ReceiptLike[]; prices: FeePrices; openingDebt?: OpeningDebt | null }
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
