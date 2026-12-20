import { prisma } from "@/lib/prisma";
import { readOpeningDebts } from "@/lib/student-account";
import {
  Student
} from "@/lib/types";
import { Prisma } from "@prisma/client";
import { accountReceipts, accountSettings, refreshStudentTotals, studentRecord } from "./account-service";
import { getExtras, updateStoredExtras } from "./school-extras";

import { formatStudent } from "./formatters";

// Student Queries
export async function getStudents(
  query?: string,
  classFilter?: string,
  statusFilter?: string
): Promise<Student[]> {
  const where: Prisma.StudentWhereInput = {};

  if (query && query.trim()) {
    const q = query.trim();
    where.OR = [
      { fullName: { contains: q, mode: "insensitive" } },
      { regNumber: { contains: q, mode: "insensitive" } },
      { parentName: { contains: q, mode: "insensitive" } },
      { parentPhone: { contains: q, mode: "insensitive" } },
    ];
  }

  if (classFilter && classFilter !== "ALL") {
    where.class = { startsWith: classFilter, mode: "insensitive" };
  }

  if (statusFilter && statusFilter !== "ALL") {
    where.status = statusFilter;
  }

  const [students, extras] = await Promise.all([
    prisma.student.findMany({
      where,
      orderBy: { createdAt: "desc" },
    }),
    getExtras(),
  ]);

  return students.map((student) => formatStudent(student, extras.openingDebts[student.id]?.amount));
}

export async function getDistinctClassLevels(): Promise<string[]> {
  const distinct = await prisma.student.findMany({
    select: { class: true },
    distinct: ["class"],
  });

  const baseSet = new Set<string>();
  for (const item of distinct) {
    if (!item.class) continue;
    // Strip trailing arm letter: e.g. "Basic 1 A" -> "Basic 1", "JSS 2 C" -> "JSS 2", "Pre-Nursery B" -> "Pre-Nursery"
    const base = item.class.replace(/\s+[-–]?[A-Za-z0-9]$/i, "").trim();
    if (base) {
      baseSet.add(base);
    }
  }

  // Canonical educational sorting
  const orderRank = (cls: string) => {
    const l = cls.toLowerCase();
    if (l.includes("pre-nursery")) return 1;
    if (l.includes("nursery 1")) return 2;
    if (l.includes("nursery 2")) return 3;
    if (l.includes("pre-basic") || l.includes("pre basic") || l === "pb" || l.startsWith("pb ") || l.startsWith("pb-")) return 4;
    if (l.includes("basic 1")) return 11;
    if (l.includes("basic 2")) return 12;
    if (l.includes("basic 3")) return 13;
    if (l.includes("basic 4")) return 14;
    if (l.includes("basic 5")) return 15;
    if (l.includes("basic 6")) return 16;
    if (l.includes("jss 1")) return 21;
    if (l.includes("jss 2")) return 22;
    if (l.includes("jss 3")) return 23;
    if (l.includes("ss 1")) return 31;
    if (l.includes("ss 2")) return 32;
    if (l.includes("ss 3")) return 33;
    return 99;
  };

  return Array.from(baseSet).sort((a, b) => {
    const diff = orderRank(a) - orderRank(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

export async function getStudentById(id: string): Promise<Student | null> {
  const student = await prisma.student.findUnique({
    where: { id },
  });
  if (!student) return null;
  const extras = await getExtras();
  return formatStudent(student, extras.openingDebts[student.id]?.amount);
}

export async function getStudentByRegNumber(regNumber: string): Promise<Student | null> {
  const clean = regNumber.trim();
  const student = await prisma.student.findFirst({
    where: {
      regNumber: { equals: clean, mode: "insensitive" },
    },
  });
  if (!student) return null;
  const extras = await getExtras();
  return formatStudent(student, extras.openingDebts[student.id]?.amount);
}

// Student Creation & Bulk Import
// An error whose message is safe to show to staff as-is; `status` is the HTTP status to return.
export class StudentInputError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "StudentInputError";
  }
}

async function duplicateRegNumberError(regNumber: string): Promise<StudentInputError> {
  const existing = await prisma.student.findFirst({
    where: { regNumber: { equals: regNumber, mode: "insensitive" } },
    select: { regNumber: true, fullName: true, class: true },
  });
  const owner = existing ? ` by ${existing.fullName} (${existing.class})` : "";
  const reg = existing?.regNumber || regNumber;
  return new StudentInputError(
    `Reg number ${reg} is already used${owner}. If this is the same child, they are already enrolled: search for ${reg} on the Students page instead. Otherwise, enter a different reg number or leave it empty to generate one.`,
    409
  );
}

// Next free AIA/<year>/NNNN number, based on the highest one issued, so deleting students never reuses a number.
async function nextGeneratedRegNumber(): Promise<string> {
  const prefix = `AIA/${new Date().getFullYear()}/`;
  const issued = await prisma.student.findMany({
    where: { regNumber: { startsWith: prefix } },
    select: { regNumber: true },
  });
  const highest = issued.reduce((max, s) => {
    const n = Number(s.regNumber.slice(prefix.length));
    return Number.isFinite(n) && n > max ? n : max;
  }, 100);
  return `${prefix}${String(highest + 1).padStart(4, "0")}`;
}

export async function createStudent(input: any, operator = "Accounts Staff"): Promise<Student> {
  let regNumber = input.regNumber?.trim();
  if (regNumber) {
    const taken = await prisma.student.findFirst({
      where: { regNumber: { equals: regNumber, mode: "insensitive" } },
      select: { id: true },
    });
    if (taken) throw await duplicateRegNumberError(regNumber);
  } else {
    regNumber = await nextGeneratedRegNumber();
  }

  const totalBill = Number(input.totalTermBill) || 0;

  const student = await prisma.student.create({
    data: {
      regNumber,
      fullName: input.fullName.trim(),
      class: input.class.trim(),
      gender: input.gender || "Male",
      parentName: input.parentName.trim(),
      parentPhone: input.parentPhone?.trim() || "",
      parentEmail: input.parentEmail?.trim() || null,
      totalTermBill: totalBill,
      totalPaid: 0,
      balanceRemaining: totalBill,
      status: "UNPAID",
    },
  }).catch(async (err) => {
    // Another enrollment took this reg number between the check above and this insert
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw await duplicateRegNumberError(regNumber);
    }
    throw err;
  });

  await prisma.auditLog.create({
    data: {
      action: "STUDENT_ENROLLED",
      performedBy: operator,
      details: JSON.stringify({
        studentId: student.id,
        regNumber: student.regNumber,
        fullName: student.fullName,
        class: student.class,
      }),
    },
  });

  return formatStudent(student);
}

// Creates students from a list. A reg number that already exists is skipped and reported,
// never overwritten (the spreadsheet import at /api/students/import is the update path).
export async function importStudentsBulk(
  studentsList: any[],
  operator = "Accounts Staff"
): Promise<{ created: Student[]; skipped: { regNumber: string; fullName: string; reason: string }[] }> {
  const created: Student[] = [];
  const skipped: { regNumber: string; fullName: string; reason: string }[] = [];

  const existing = await prisma.student.findMany({ select: { regNumber: true, fullName: true } });
  const taken = new Map(existing.map((s) => [s.regNumber.trim().toUpperCase(), s.fullName]));

  const prefix = `AIA/${new Date().getFullYear()}/`;
  let nextNumber = Number((await nextGeneratedRegNumber()).slice(prefix.length));

  for (const s of studentsList) {
    const fullName = s.fullName?.trim();
    if (!fullName) continue;

    let regNumber = s.regNumber?.trim();
    if (regNumber) {
      const owner = taken.get(regNumber.toUpperCase());
      if (owner) {
        skipped.push({ regNumber, fullName, reason: `Reg number ${regNumber} is already used by ${owner}.` });
        continue;
      }
    } else {
      while (taken.has(`${prefix}${String(nextNumber).padStart(4, "0")}`)) nextNumber++;
      regNumber = `${prefix}${String(nextNumber++).padStart(4, "0")}`;
    }

    const totalBill = Number(s.totalTermBill) || 0;
    try {
      const student = await prisma.student.create({
        data: {
          regNumber,
          fullName,
          class: s.class?.trim() || "",
          gender: s.gender || "Male",
          parentName: s.parentName?.trim() || "Parent/Guardian",
          parentPhone: s.parentPhone?.trim() || "",
          parentEmail: s.parentEmail?.trim() || null,
          totalTermBill: totalBill,
          totalPaid: 0,
          balanceRemaining: totalBill,
          status: "UNPAID",
        },
      });
      taken.set(regNumber.toUpperCase(), fullName);
      created.push(formatStudent(student));
    } catch (err) {
      // Taken by a concurrent enrollment after the lookup above
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        skipped.push({ regNumber, fullName, reason: `Reg number ${regNumber} is already in use.` });
        continue;
      }
      throw err;
    }
  }

  if (created.length > 0) {
    await prisma.auditLog.create({
      data: {
        action: "STUDENTS_BULK_IMPORTED",
        performedBy: operator,
        details: JSON.stringify({ count: created.length, skipped: skipped.length }),
      },
    });
  }

  return { created, skipped };
}

export async function updateStudent(
  id: string,
  updates: {
    fullName?: string;
    class?: string;
    isRepeating?: boolean;
    totalTermBill?: number;
    parentName?: string;
    parentPhone?: string;
    parentEmail?: string;
    gender?: "Male" | "Female";
    operator?: string;
  }
): Promise<Student> {
  const current = await prisma.student.findUnique({
    where: { id },
  });
  if (!current) {
    throw new Error("Student not found");
  }

  const dataToUpdate: any = {};
  if (updates.fullName !== undefined) dataToUpdate.fullName = updates.fullName.trim();
  if (updates.class !== undefined) dataToUpdate.class = updates.class.trim();
  if (updates.isRepeating !== undefined) dataToUpdate.isRepeating = !!updates.isRepeating;
  if (updates.gender !== undefined) dataToUpdate.gender = updates.gender;
  if (updates.parentName !== undefined) dataToUpdate.parentName = updates.parentName.trim();
  if (updates.parentPhone !== undefined) dataToUpdate.parentPhone = updates.parentPhone.trim();
  if (updates.parentEmail !== undefined) dataToUpdate.parentEmail = updates.parentEmail?.trim() || null;

  const school = await prisma.schoolProfile.findUnique({ where: { id: "default" } });
  const settings = accountSettings(school);

  const nextName = updates.fullName?.trim() || current.fullName;
  const nextClass = updates.class?.trim() || current.class;
  // An edited bill is the student's fee schedule figure: school fees are worked out from it.
  const fallbackBill = updates.totalTermBill === undefined
    ? current.totalTermBill
    : Number(updates.totalTermBill) || 0;
  const receipts = await accountReceipts(prisma, id, settings);
  const { data } = studentRecord({ id, fullName: nextName, class: nextClass, totalTermBill: fallbackBill }, settings, receipts, fallbackBill);
  Object.assign(dataToUpdate, data);

  const updated = await prisma.student.update({
    where: { id },
    data: dataToUpdate,
  });

  await prisma.auditLog.create({
    data: {
      action: "STUDENT_UPDATED",
      performedBy: updates.operator || "Accountant/Admin",
      details: JSON.stringify({
        studentId: id,
        regNumber: updated.regNumber,
        previousClass: current.class,
        newClass: updated.class,
        isRepeating: updated.isRepeating,
        previousBill: current.totalTermBill,
        newBill: updated.totalTermBill,
      }),
    },
  });

  const extras = await getExtras();
  return formatStudent(updated, extras.openingDebts[id]?.amount);
}

export async function deleteStudent(id: string, operator?: string): Promise<boolean> {
  const current = await prisma.student.findUnique({
    where: { id },
  });
  if (!current) {
    throw new Error("Student not found");
  }

  await prisma.student.delete({
    where: { id },
  });

  await prisma.auditLog.create({
    data: {
      action: "STUDENT_DELETED",
      performedBy: operator || "Accountant/Admin",
      details: JSON.stringify({
        studentId: id,
        regNumber: current.regNumber,
        fullName: current.fullName,
        class: current.class,
      }),
    },
  });

  return true;
}

export async function promoteStudentsSession(
  promotions: Array<{
    studentId: string;
    newClass: string;
    isRepeating: boolean;
    newTermBill?: number;
  }>,
  operator: string = "Accountant/Admin"
): Promise<{ success: boolean; updatedCount: number }> {
  return await prisma.$transaction(async (tx) => {
    let count = 0;
    for (const p of promotions) {
      const student = await tx.student.findUnique({
        where: { id: p.studentId },
      });
      if (!student) continue;

      const dataToUpdate: any = {
        class: p.newClass.trim(),
        isRepeating: p.isRepeating,
      };

      if (p.newTermBill !== undefined && p.newTermBill > 0) {
        dataToUpdate.totalTermBill = p.newTermBill;
        dataToUpdate.totalPaid = 0;
        dataToUpdate.balanceRemaining = p.newTermBill;
        dataToUpdate.status = "UNPAID";
        dataToUpdate.lastPaymentDate = null;
      }

      await tx.student.update({
        where: { id: p.studentId },
        data: dataToUpdate,
      });
      count++;
    }

    await tx.auditLog.create({
      data: {
        action: "SESSION_PROMOTION_EXECUTED",
        performedBy: operator,
        details: JSON.stringify({
          promotedCount: count,
          timestamp: new Date().toISOString(),
        }),
      },
    });

    return { success: true, updatedCount: count };
  });
}

const PROMOTION_LEVEL_ORDER = [
  "Pre-Nursery",
  "Nursery 1",
  "Nursery 2",
  "Pre-Basic",
  "Basic 1",
  "Basic 2",
  "Basic 3",
  "Basic 4",
  "Basic 5",
  "Basic 6",
  "JSS 1",
  "JSS 2",
  "JSS 3",
  "SS 1",
  "SS 2",
  "SS 3",
];

const PROMOTION_NEXT_LEVEL_MAP: Record<string, string> = {
  "Pre-Nursery": "Nursery 1",
  "Nursery 1": "Nursery 2",
  "Nursery 2": "Basic 1",
  "Pre-Basic": "Basic 1",
  "Basic 1": "Basic 2",
  "Basic 2": "Basic 3",
  "Basic 3": "Basic 4",
  "Basic 4": "Basic 5",
  "Basic 5": "Basic 6",
  "Basic 6": "JSS 1",
  "JSS 1": "JSS 2",
  "JSS 2": "JSS 3",
  "JSS 3": "SS 1",
  "SS 1": "SS 2",
  "SS 2": "SS 3",
  "SS 3": "Graduated Alumni",
};

export function getAutoPromotedClassName(currentClass: string): string {
  const current = (currentClass || "").trim();
  for (const lvl of PROMOTION_LEVEL_ORDER) {
    if (current.startsWith(lvl)) {
      const nextLvl = PROMOTION_NEXT_LEVEL_MAP[lvl];
      if (nextLvl === "Graduated Alumni") return "Graduated Alumni";
      const arm = current.substring(lvl.length).trim();
      return arm ? `${nextLvl} ${arm}` : nextLvl;
    }
  }
  if (current.toLowerCase().includes("graduated")) return "Graduated Alumni";
  return current;
}

export async function autoPromoteAllStudents(
  operator: string = "Chief Accountant & Admin"
): Promise<{ success: boolean; updatedCount: number; breakdown: Record<string, number> }> {
  const allStudents = await prisma.student.findMany();
  const breakdown: Record<string, number> = {};

  const updates: Array<{ id: string; newClass: string }> = [];

  for (const s of allStudents) {
    const nextClass = getAutoPromotedClassName(s.class);
    if (nextClass !== s.class) {
      updates.push({ id: s.id, newClass: nextClass });
      const transitionKey = `${s.class.split(" ")[0]} → ${nextClass.split(" ")[0]}`;
      breakdown[transitionKey] = (breakdown[transitionKey] || 0) + 1;
    }
  }

  await prisma.$transaction(async (tx) => {
    for (const u of updates) {
      await tx.student.update({
        where: { id: u.id },
        data: {
          class: u.newClass,
          isRepeating: false, // Clean slate for new session; repeaters are marked via individual edit
        },
      });
    }

    await tx.auditLog.create({
      data: {
        action: "AUTO_SESSION_PROMOTION_ALL",
        performedBy: operator,
        details: JSON.stringify({
          promotedCount: updates.length,
          breakdown,
          timestamp: new Date().toISOString(),
        }),
      },
    });
  });

  return { success: true, updatedCount: updates.length, breakdown };
}

/**
 * Sets the debt a student owed before this system. 0 removes it.
 * Previous-debt payments made from the day it was first entered reduce it.
 */
export async function setOpeningDebt(studentId: string, amount: number, operator = "Accounts Staff"): Promise<Student> {
  const value = Math.round((Number(amount) || 0) * 100) / 100;
  if (!Number.isFinite(value) || value < 0) throw new StudentInputError("Enter a debt of ₦0 or more.");

  return prisma.$transaction(async (tx) => {
    // Same lock as receipts, so a debt change and a payment cannot overlap.
    await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtext('alfurqan-receipt-ledger'))`;
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { id: true, regNumber: true, fullName: true } });
    if (!student) throw new StudentInputError("Student not found", 404);

    let previous = 0;
    const now = new Date().toISOString();
    await updateStoredExtras((stored) => {
      const debts = readOpeningDebts(stored._openingDebts);
      previous = debts[studentId]?.amount || 0;
      if (value > 0) {
        debts[studentId] = { amount: value, since: debts[studentId]?.since || now, updatedAt: now, updatedBy: operator };
      } else {
        delete debts[studentId];
      }
      return { ...stored, _openingDebts: debts };
    }, tx);

    const school = await tx.schoolProfile.findUnique({ where: { id: "default" } });
    const updated = await refreshStudentTotals(tx, studentId, accountSettings(school));

    if (previous !== value) {
      await tx.auditLog.create({
        data: {
          action: "STUDENT_DEBT_UPDATED",
          performedBy: operator,
          details: JSON.stringify({ studentId, regNumber: student.regNumber, fullName: student.fullName, previousDebt: previous, newDebt: value }),
        },
      });
    }
    return formatStudent(updated, value);
  });
}
