import { prisma } from "@/lib/prisma";
import {
  StaffUser
} from "@/lib/types";

import { hashPassword, resolveSuperAdminId, verifyPassword } from "./auth";
import { formatStaff } from "./formatters";
import { STAFF_PERMISSIONS, updateStoredExtras, type StaffPermission } from "./school-extras";

// Staff Authentication Queries
export async function authenticateStaff(input: {
  email?: string;
  password?: string;
  mode?: string;
  pin?: string;
}): Promise<StaffUser | null> {
  const searchEmail = input.email?.toLowerCase().trim() || "";
  if (!searchEmail || !input.password) return null;

  const users = await prisma.staffUser.findMany({
    where: { email: { equals: searchEmail, mode: "insensitive" } },
  });
  const user = users.find((candidate) => verifyPassword(input.password!, candidate.password));
  return user ? formatStaff(user) : null;
}

export async function getStaffUsers(): Promise<StaffUser[]> {
  const users = await prisma.staffUser.findMany({
    orderBy: { createdAt: "asc" },
  });
  return users.map(formatStaff);
}

export class StaffInputError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "StaffInputError";
  }
}

async function ensureEmailFree(email: string, exceptId?: string) {
  const taken = await prisma.staffUser.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (taken) throw new StaffInputError(`${email} already has an account.`, 409);
}

export async function createStaffUser(input: {
  name?: string;
  email: string;
  role?: "Accountant" | "Admin" | "Cashier";
  pin?: string;
  password: string;
  title?: string;
  avatar?: string;
}): Promise<StaffUser> {
  const email = input.email.toLowerCase().trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new StaffInputError("Enter a valid email address.");
  if ((input.password || "").length < 6) throw new StaffInputError("The password must have at least 6 characters.");
  await ensureEmailFree(email);
  const user = await prisma.staffUser.create({
    data: {
      name: input.name?.trim() || email.split("@")[0],
      email,
      role: input.role || "Accountant",
      pin: input.pin ? input.pin.trim() : "",
      password: hashPassword(input.password),
      title: input.title?.trim() || "Accounts Staff",
      avatar: input.avatar,
    },
  });
  return formatStaff(user);
}

export async function updateStaffUser(
  id: string,
  updates: Partial<{
    name: string;
    email: string;
    role: "Accountant" | "Admin" | "Cashier";
    pin: string;
    password?: string;
    title: string;
    avatar?: string;
  }>
): Promise<StaffUser> {
  const data: Record<string, unknown> = {};
  if (updates.name !== undefined) data.name = updates.name.trim();
  if (updates.email !== undefined) {
    const email = updates.email.toLowerCase().trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new StaffInputError("Enter a valid email address.");
    await ensureEmailFree(email, id);
    data.email = email;
  }
  if (updates.role !== undefined) data.role = updates.role;
  if (updates.pin !== undefined) data.pin = updates.pin.trim();
  if (updates.title !== undefined) data.title = updates.title.trim();
  if (updates.avatar !== undefined) data.avatar = updates.avatar;
  if (updates.password) {
    if (updates.password.length < 6) throw new StaffInputError("The password must have at least 6 characters.");
    data.password = hashPassword(updates.password);
  }

  const user = await prisma.staffUser.update({
    where: { id },
    data,
  });
  return formatStaff(user);
}

export async function deleteStaffUser(id: string): Promise<boolean> {
  if (id === await resolveSuperAdminId()) {
    throw new StaffInputError("The main administrator account cannot be removed.", 403);
  }
  const count = await prisma.staffUser.count();
  if (count <= 1) {
    throw new StaffInputError("Cannot delete the only remaining administrator account.");
  }
  await prisma.staffUser.delete({
    where: { id },
  });
  await updateStoredExtras((stored) => {
    const access = stored._staffAccess && typeof stored._staffAccess === "object" ? stored._staffAccess as { permissions?: Record<string, unknown> } : {};
    const permissions = { ...(access.permissions || {}) };
    delete permissions[id];
    return { ...stored, _staffAccess: { ...access, permissions } };
  });
  return true;
}

/** What a staff member may do besides issuing receipts. The main administrator always has everything. */
export async function setStaffPermissions(id: string, permissions: string[]): Promise<StaffPermission[]> {
  if (id === await resolveSuperAdminId()) {
    throw new StaffInputError("The main administrator always has full access.", 403);
  }
  const exists = await prisma.staffUser.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw new StaffInputError("Staff account not found.", 404);
  const allowed = STAFF_PERMISSIONS.filter((permission) => permissions.includes(permission));
  await updateStoredExtras((stored) => {
    const access = stored._staffAccess && typeof stored._staffAccess === "object" ? stored._staffAccess as { permissions?: Record<string, unknown> } : {};
    return { ...stored, _staffAccess: { ...access, permissions: { ...(access.permissions || {}), [id]: allowed } } };
  });
  return allowed;
}
