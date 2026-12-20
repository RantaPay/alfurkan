import { readStoredExamFees } from "@/lib/exam-fees";
import { prisma } from "@/lib/prisma";
import { readStoredItemPrices } from "@/lib/student-account";
import { getBillForClass } from "@/lib/student-importer";
import {
  FeeScheduleHistoryEntry,
  SchoolProfile
} from "@/lib/types";

import { accountSettings, studentRecord } from "./account-service";
import { DEFAULT_SCHOOL } from "./config";
import { formatSchool } from "./formatters";
import { concessionsOnly, updateStoredExtras } from "./school-extras";

// School Profile Queries
export async function getSchoolProfile(): Promise<SchoolProfile> {
  let profile = await prisma.schoolProfile.findUnique({
    where: { id: "default" },
  });

  if (!profile) {
    profile = await prisma.schoolProfile.upsert({
      where: { id: "default" },
      update: {},
      create: {
        id: "default",
        ...DEFAULT_SCHOOL,
      },
    });
  }

  return formatSchool(profile);
}

export async function updateSchoolProfile(
  updates: Partial<SchoolProfile> & { feeRevisionNote?: string },
  operator?: string
): Promise<SchoolProfile> {
  const previousSchool = await prisma.schoolProfile.findUnique({ where: { id: "default" } });
  const { bankAccounts, feeStructure, feeScheduleHistory, feeRevisionNote, concessions, examFees, itemPrices, ...rest } = updates;
  // Older pages may still send the flat prices; they are no longer used.
  delete (rest as Record<string, unknown>).itemFees;
  const prismaData: any = { ...rest };
  // Concession rates and the settings stored beside them are saved below, with the row locked.
  delete prismaData.concessionsJson;

  if (bankAccounts !== undefined) {
    prismaData.bankAccountsJson = JSON.stringify(bankAccounts);
    const defaultAcc = bankAccounts.find((b) => b.isDefault) || bankAccounts[0];
    if (defaultAcc) {
      prismaData.bankName = defaultAcc.bankName;
      prismaData.accountNumber = defaultAcc.accountNumber;
      prismaData.accountName = defaultAcc.accountName;
    }
  }

  if (feeStructure !== undefined) {
    prismaData.feeStructureJson = JSON.stringify(feeStructure);

    // If explicit feeScheduleHistory was passed, prioritize it; otherwise append history entry
    if (feeScheduleHistory !== undefined) {
      prismaData.feeScheduleHistoryJson = JSON.stringify(feeScheduleHistory);
    } else {
      let currentHistory: FeeScheduleHistoryEntry[] = [];
      if (previousSchool?.feeScheduleHistoryJson) {
        try {
          const parsed = JSON.parse(previousSchool.feeScheduleHistoryJson);
          if (Array.isArray(parsed)) currentHistory = parsed;
        } catch {
          // ignore
        }
      }

      const activeSession = updates.currentSession || previousSchool?.currentSession || "2026/2027 Academic Session";
      const activeTerm = updates.currentTerm || previousSchool?.currentTerm || "1st Term";
      const updater = operator || updates.accountantName || previousSchool?.accountantName || "Aminu S. Boro (Accountant)";

      const newHistoryEntry: FeeScheduleHistoryEntry = {
        id: `fee_rev_${Date.now()}`,
        session: activeSession,
        term: activeTerm,
        updatedAt: new Date().toISOString(),
        updatedBy: updater,
        notes: feeRevisionNote || `Fee schedule updated for ${activeTerm} (${activeSession})`,
        schedule: feeStructure,
        summaryText: `Rates revised for ${feeStructure.length} classes: JSS 1 (₦${(feeStructure.find(f => f.classLevel === "JSS 1")?.totalBill || 0).toLocaleString()}), SS 1 (₦${(feeStructure.find(f => f.classLevel === "SS 1")?.totalBill || 0).toLocaleString()})`,
      };

      currentHistory.unshift(newHistoryEntry);
      if (currentHistory.length > 50) currentHistory = currentHistory.slice(0, 50);
      prismaData.feeScheduleHistoryJson = JSON.stringify(currentHistory);
    }
  } else if (feeScheduleHistory !== undefined) {
    prismaData.feeScheduleHistoryJson = JSON.stringify(feeScheduleHistory);
  }

  let updated = await prisma.schoolProfile.upsert({
    where: { id: "default" },
    update: prismaData,
    create: {
      id: "default",
      ...prismaData,
    },
  });

  const pricesChanged = examFees !== undefined || itemPrices !== undefined;
  if (concessions !== undefined || pricesChanged) {
    await updateStoredExtras((stored) => {
      const rates = concessions !== undefined
        ? Object.fromEntries(Object.entries(concessions).filter(([key]) => !key.startsWith("_")))
        : concessionsOnly(JSON.stringify(stored));
      const extras = Object.fromEntries(Object.entries(stored).filter(([key]) => key.startsWith("_")));
      return {
        ...rates,
        ...extras,
        _examFees: examFees !== undefined ? readStoredExamFees(examFees) : readStoredExamFees(stored._examFees),
        _itemPrices: itemPrices !== undefined ? readStoredItemPrices(itemPrices) : readStoredItemPrices(stored._itemPrices),
      };
    });
    updated = (await prisma.schoolProfile.findUnique({ where: { id: "default" } })) || updated;
  }

  const isFeeUpdate = feeStructure !== undefined;
  const isConcessionUpdate = concessions !== undefined;
  const periodChanged = previousSchool?.currentTerm !== updated.currentTerm || previousSchool?.currentSession !== updated.currentSession;
  if (isFeeUpdate || isConcessionUpdate || pricesChanged || periodChanged) {
    await refreshAllStudentTotals(updated);
  }

  await prisma.auditLog.create({
    data: {
      action: isFeeUpdate ? "FEE_SCHEDULE_UPDATED" : "SETTINGS_UPDATED",
      performedBy: operator || updated.accountantName || "Aminu S. Boro",
      details: JSON.stringify({
        ...updates,
        session: updated.currentSession,
        term: updated.currentTerm,
        timestamp: new Date().toISOString(),
      }),
    },
  });

  return formatSchool(updated);
}

/** Recalculates every student's stored totals after fees, prices or the school term change. */
async function refreshAllStudentTotals(school: NonNullable<Awaited<ReturnType<typeof prisma.schoolProfile.findUnique>>>) {
  const settings = accountSettings(school);
  const allStudents = await prisma.student.findMany({
    select: {
      id: true,
      fullName: true,
      class: true,
      totalPaid: true,
      totalTermBill: true,
      balanceRemaining: true,
      status: true,
    },
  });

  const debtStudentIds = Object.keys(settings.openingDebts);
  const receipts = await prisma.receipt.findMany({
    where: {
      isVoided: false,
      studentId: { not: null },
      OR: [
        { session: settings.session },
        ...(debtStudentIds.length ? [{ studentId: { in: debtStudentIds } }] : []),
      ],
    },
    include: { items: true },
  });
  const receiptsByStudent = new Map<string, typeof receipts>();
  for (const receipt of receipts) {
    if (!receipt.studentId) continue;
    const list = receiptsByStudent.get(receipt.studentId) || [];
    list.push(receipt);
    receiptsByStudent.set(receipt.studentId, list);
  }

  const updateOps: (() => Promise<unknown>)[] = [];
  for (const s of allStudents) {
    const revisedBill = getBillForClass(s.class, settings.feeStructure) || s.totalTermBill;
    const { data } = studentRecord(s, settings, receiptsByStudent.get(s.id) || [], revisedBill);
    if (s.totalTermBill !== data.totalTermBill || s.totalPaid !== data.totalPaid || s.balanceRemaining !== data.balanceRemaining || s.status !== data.status) {
      updateOps.push(() => prisma.student.update({ where: { id: s.id }, data }));
    }
  }

  for (let i = 0; i < updateOps.length; i += 50) {
    await Promise.all(updateOps.slice(i, i + 50).map((run) => run()));
  }
}
