import { prisma } from "@/lib/prisma";
import type { StaffUser } from "@/lib/types";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { formatStaff } from "./formatters";
import { getExtras, STAFF_PERMISSIONS, updateStoredExtras, type StaffPermission } from "./school-extras";

export const SESSION_COOKIE = "alfurqan_staff_session";
const SESSION_DAYS = 7;

export type SessionUser = StaffUser & { isSuperAdmin: boolean; permissions: StaffPermission[] };

/** SESSION_SECRET if set; otherwise a key derived from the database address, which is already secret. */
function sessionKey(): Buffer {
  const secret = process.env.SESSION_SECRET || `alfurqan-session:${process.env.DATABASE_URL || ""}`;
  return createHash("sha256").update(secret).digest();
}

function sign(value: string): string {
  return createHmac("sha256", sessionKey()).update(value).digest("base64url");
}

export function createSessionToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_DAYS * 86400000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function readSessionToken(token: string | undefined): string | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof data.uid !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return data.uid;
  } catch {
    return null;
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge: 60 * 60 * 24 * SESSION_DAYS,
    path: "/",
  };
}

/** New passwords are stored as scrypt hashes. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(password, salt, 64).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

/** Accounts made before hashing keep their stored password until it is next changed. */
export function verifyPassword(password: string, stored: string): boolean {
  if (stored.startsWith("scrypt$")) {
    const [, salt, hash] = stored.split("$");
    if (!salt || !hash) return false;
    const expected = Buffer.from(hash, "base64url");
    const given = scryptSync(password, salt, expected.length);
    return timingSafeEqual(expected, given);
  }
  const expected = createHash("sha256").update(stored).digest();
  const given = createHash("sha256").update(password).digest();
  return timingSafeEqual(expected, given);
}

/**
 * The super admin is the account saved as such. Until one is saved, it is the first account
 * created whose email contains "admin" (the school's existing administrator), or else the first account.
 */
export async function resolveSuperAdminId(): Promise<string | null> {
  const [extras, staff] = await Promise.all([
    getExtras(),
    prisma.staffUser.findMany({ select: { id: true, email: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const saved = extras.staffAccess.superAdminId;
  if (saved && staff.some((user) => user.id === saved)) return saved;
  return (staff.find((user) => user.email.toLowerCase().includes("admin")) || staff[0])?.id || null;
}

/** Saves the super admin, so later email changes or new "admin" accounts cannot move it. */
export async function rememberSuperAdmin(userId: string): Promise<void> {
  const extras = await getExtras();
  if (extras.staffAccess.superAdminId === userId) return;
  await updateStoredExtras((stored) => {
    const access = stored._staffAccess && typeof stored._staffAccess === "object" ? stored._staffAccess as Record<string, unknown> : {};
    return { ...stored, _staffAccess: { ...access, superAdminId: userId } };
  });
}

export async function withAccess(users: StaffUser[]): Promise<SessionUser[]> {
  const [extras, superAdminId] = await Promise.all([getExtras(), resolveSuperAdminId()]);
  return users.map((user) => {
    const isSuperAdmin = user.id === superAdminId;
    return {
      ...user,
      isSuperAdmin,
      permissions: isSuperAdmin ? [...STAFF_PERMISSIONS] : extras.staffAccess.permissions[user.id] || [],
    };
  });
}

function cookieValue(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

/** The signed-in staff member, read fresh from the database so access changes apply at once. */
export async function getSessionUser(request: Request): Promise<SessionUser | null> {
  const userId = readSessionToken(cookieValue(request, SESSION_COOKIE));
  if (!userId) return null;
  const user = await prisma.staffUser.findUnique({ where: { id: userId } });
  if (!user) return null;
  const [withPermissions] = await withAccess([formatStaff(user)]);
  return withPermissions;
}

export const PERMISSION_LABELS: Record<StaffPermission, string> = {
  addStudents: "add students",
  editStudents: "edit or remove students",
  editReceipts: "edit receipts",
  voidReceipts: "cancel receipts",
  editSettings: "change settings",
};

/**
 * Use at the top of a route: returns the staff member, or a response to send back.
 * `permission: "superAdmin"` allows only the super admin.
 */
export async function requireStaff(request: Request, permission?: StaffPermission | "superAdmin"): Promise<SessionUser | NextResponse> {
  const user = await getSessionUser(request);
  if (!user) {
    return NextResponse.json({ success: false, error: "Your session has ended. Please sign in again.", code: "UNAUTHENTICATED" }, { status: 401 });
  }
  if (!permission || user.isSuperAdmin) return user;
  if (permission === "superAdmin") {
    return NextResponse.json({ success: false, error: "Only the main administrator can manage staff accounts.", code: "FORBIDDEN" }, { status: 403 });
  }
  if (!user.permissions.includes(permission)) {
    return NextResponse.json({ success: false, error: `You don't have permission to ${PERMISSION_LABELS[permission]}. Ask the main administrator to allow it.`, code: "FORBIDDEN" }, { status: 403 });
  }
  return user;
}
