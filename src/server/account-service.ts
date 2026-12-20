import { isTermPeriod, type TermPeriod } from "@/lib/payment-period";
import { prisma } from "@/lib/prisma";
import { feeBasis, studentAccount, type FeePrices, type OpeningDebt, type StudentAccount } from "@/lib/student-account";
import { getStudentFeeObligations } from "@/lib/student-importer";
import type { ClassFeeConfig, ConcessionCategoryConfig } from "@/lib/types";
import type { Prisma } from "@prisma/client";
import { parseBillingConfiguration } from "./billing-config";
import { readExtras } from "./school-extras";

type Db = Prisma.TransactionClient | typeof prisma;

type SchoolRow = {
  currentTerm?: string | null;
  currentSession?: string | null;
  feeStructureJson?: string | null;
  concessionsJson?: string | null;
} | null;

export interface AccountSettings {
  feeStructure: ClassFeeConfig[];
  concessions: ConcessionCategoryConfig;
  prices: FeePrices;
  openingDebts: Record<string, OpeningDebt>;
  activeTerm: TermPeriod;
  session: string;
}

export function cleanSession(session?: string | null): string {
  return (session || "").replace(/\bAcademic\s*/gi, "").trim();
}

export function accountSettings(school: SchoolRow): AccountSettings {
  const { feeStructure, concessions } = parseBillingConfiguration(school);
  const extras = readExtras(school?.concessionsJson);
  return {
    feeStructure,
    concessions,
    prices: { examFees: extras.examFees, itemPrices: extras.itemPrices },
    openingDebts: extras.openingDebts,
    activeTerm: isTermPeriod(school?.currentTerm) ? school.currentTerm : "1st Term",
    session: cleanSession(school?.currentSession || "2026/2027 Session"),
  };
}

type StudentRow = { id: string; fullName: string; class: string; totalTermBill: number };
type ReceiptRow = Prisma.ReceiptGetPayload<{ include: { items: true } }>;

/** The stored totals for one student in the active term, from their receipts. */
export function studentRecord(
  student: StudentRow,
  settings: AccountSettings,
  receipts: ReceiptRow[],
  fallbackBill = student.totalTermBill || 0
): { data: { totalTermBill: number; totalPaid: number; balanceRemaining: number; status: string }; account: StudentAccount } {
  const obligations = getStudentFeeObligations(student.fullName, student.class, settings.feeStructure, settings.concessions, fallbackBill);
  const active = receipts.filter((receipt) => !receipt.isVoided);
  const account = studentAccount({
    obligations,
    sessionReceipts: active.filter((receipt) => receipt.session === settings.session),
    debtReceipts: active,
    period: settings.activeTerm,
    activeTerm: settings.activeTerm,
    className: student.class,
    prices: settings.prices,
    openingDebt: settings.openingDebts[student.id],
  });
  return {
    data: {
      totalTermBill: feeBasis(obligations),
      totalPaid: account.totalPaid,
      balanceRemaining: account.balanceRemaining,
      status: account.status,
    },
    account,
  };
}

/** Receipts needed for a student's account: this session's, plus older ones when they have an existing debt. */
export async function accountReceipts(db: Db, studentId: string, settings: AccountSettings): Promise<ReceiptRow[]> {
  return db.receipt.findMany({
    where: {
      studentId,
      isVoided: false,
      ...(settings.openingDebts[studentId] ? {} : { session: settings.session }),
    },
    include: { items: true },
  });
}

/** Recalculates and saves one student's totals. */
export async function refreshStudentTotals(
  db: Db,
  studentId: string,
  settings: AccountSettings,
  extraData: Prisma.StudentUpdateInput = {}
) {
  const student = await db.student.findUnique({ where: { id: studentId } });
  if (!student) return null;
  const receipts = await accountReceipts(db, studentId, settings);
  const { data } = studentRecord(student, settings, receipts);
  return db.student.update({ where: { id: studentId }, data: { ...data, ...extraData } });
}
