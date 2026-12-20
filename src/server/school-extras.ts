import { readStoredExamFees } from "@/lib/exam-fees";
import { prisma } from "@/lib/prisma";
import { readOpeningDebts, readStoredItemPrices, type ItemPriceRow, type OpeningDebt } from "@/lib/student-account";
import type { Prisma } from "@prisma/client";

/**
 * Settings that have no database column of their own. They are kept as "_" keys inside
 * SchoolProfile.concessionsJson, next to the exam fees that were already stored there,
 * so the database schema does not change.
 */
export const STAFF_PERMISSIONS = ["addStudents", "editStudents", "editReceipts", "voidReceipts", "editSettings"] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

export interface StaffAccessConfig {
  superAdminId?: string;
  permissions: Record<string, StaffPermission[]>;
}

export interface SchoolExtras {
  examFees: Record<string, number>;
  itemPrices: ItemPriceRow[];
  openingDebts: Record<string, OpeningDebt>;
  staffAccess: StaffAccessConfig;
}

function parseObject(json: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Concession rates without the "_" settings stored beside them. */
export function concessionsOnly(json: string | null | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(parseObject(json)).filter(([key]) => !key.startsWith("_")));
}

/** The "_" settings only, exactly as stored. */
export function storedExtras(json: string | null | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(parseObject(json)).filter(([key]) => key.startsWith("_")));
}

export function readStaffAccess(value: unknown): StaffAccessConfig {
  const source = value && typeof value === "object" ? value as Partial<StaffAccessConfig> : {};
  const permissions: Record<string, StaffPermission[]> = {};
  for (const [userId, list] of Object.entries(source.permissions || {})) {
    if (Array.isArray(list)) permissions[userId] = list.filter((item): item is StaffPermission => STAFF_PERMISSIONS.includes(item as StaffPermission));
  }
  return { superAdminId: typeof source.superAdminId === "string" ? source.superAdminId : undefined, permissions };
}

export function readExtras(json: string | null | undefined): SchoolExtras {
  const stored = parseObject(json);
  return {
    examFees: readStoredExamFees(stored._examFees),
    itemPrices: readStoredItemPrices(stored._itemPrices),
    openingDebts: readOpeningDebts(stored._openingDebts),
    staffAccess: readStaffAccess(stored._staffAccess),
  };
}

type Db = Prisma.TransactionClient | typeof prisma;

export async function getExtras(db: Db = prisma): Promise<SchoolExtras> {
  const school = await db.schoolProfile.findUnique({ where: { id: "default" }, select: { concessionsJson: true } });
  return readExtras(school?.concessionsJson);
}

/**
 * Changes stored "_" settings with the school row locked, so two saves at the same time
 * cannot overwrite each other. Concession rates and other keys are kept as they are.
 */
export async function updateStoredExtras(
  change: (stored: Record<string, unknown>) => Record<string, unknown>,
  tx?: Prisma.TransactionClient
): Promise<SchoolExtras> {
  const run = async (db: Prisma.TransactionClient) => {
    const rows = await db.$queryRaw<Array<{ concessionsJson: string | null }>>`SELECT "concessionsJson" FROM "SchoolProfile" WHERE id = 'default' FOR UPDATE`;
    if (!rows.length) throw new Error("School settings are missing. Open Settings once, then try again.");
    const current = parseObject(rows[0].concessionsJson);
    const next = change({ ...current });
    const json = JSON.stringify(next);
    await db.schoolProfile.update({ where: { id: "default" }, data: { concessionsJson: json } });
    return readExtras(json);
  };
  return tx ? run(tx) : prisma.$transaction(run);
}
