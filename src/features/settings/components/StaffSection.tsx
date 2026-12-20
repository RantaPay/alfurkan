"use client";
import { useSettingsForm } from "@/features/settings/useSettingsForm";
import type { StaffPermission } from "@/lib/auth-context";
import {
  KeyRound,
  Plus,
  ShieldCheck
} from "lucide-react";

const PERMISSION_OPTIONS: { key: StaffPermission; label: string }[] = [
  { key: "addStudents", label: "Add students" },
  { key: "editStudents", label: "Edit students" },
  { key: "editReceipts", label: "Edit receipts" },
  { key: "voidReceipts", label: "Cancel (void) receipts" },
  { key: "editSettings", label: "Change settings" },
];

type Props = { form: Pick<ReturnType<typeof useSettingsForm>, "activeTab" | "staffUsers" | "isSuperAdmin" | "savingPermissionFor" | "handleTogglePermission" | "handleOpenAddStaff" | "handleOpenResetPassword" | "handleDeleteStaff"> };
export function StaffSection({ form }: Props) {
  const { activeTab, staffUsers, isSuperAdmin, savingPermissionFor, handleTogglePermission, handleOpenAddStaff, handleOpenResetPassword, handleDeleteStaff } = form;
  if (activeTab !== "staff") return null;
  if (!isSuperAdmin) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6 text-sm text-slate-600">
        Only the main administrator can manage staff accounts.
      </div>
    );
  }
  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Staff &amp; access</h2>
            <p className="text-xs sm:text-sm text-slate-500 font-medium">
              Every staff member can sign in, issue receipts and view records. Switch on anything else they may do. Changes apply straight away.
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenAddStaff}
            className="bg-[#075E54] hover:bg-[#128C7E] text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-sm transition-all flex items-center gap-2 cursor-pointer self-start sm:self-auto"
          >
            <Plus className="h-4 w-4" />
            <span>Add staff member</span>
          </button>
        </div>

        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {staffUsers.map((user) => (
            <li key={user.id} className="p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 block text-sm">{user.name}</span>
                  <span className="text-xs text-slate-500 block font-mono break-all">{user.email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenResetPassword(user)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-[#075E54] hover:bg-emerald-50 text-slate-700 hover:text-[#075E54] font-bold text-xs transition-colors cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#075E54]" />
                    <span>Change password</span>
                  </button>
                  {!user.isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => handleDeleteStaff(user.id, user.name)}
                      className="px-3 py-1.5 text-rose-600 hover:text-rose-800 text-xs font-bold hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {user.isSuperAdmin ? (
                <p className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-[#075E54]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Main administrator: full access, always
                </p>
              ) : (
                <fieldset disabled={savingPermissionFor === user.id} className="flex flex-wrap gap-2">
                  <legend className="sr-only">Access for {user.name}</legend>
                  {PERMISSION_OPTIONS.map((option) => {
                    const allowed = (user.permissions || []).includes(option.key);
                    return (
                      <label
                        key={option.key}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${allowed ? "border-[#075E54] bg-emerald-50 text-[#075E54]" : "border-slate-200 bg-white text-slate-500"}`}
                      >
                        <input
                          type="checkbox"
                          checked={allowed}
                          onChange={() => handleTogglePermission(user, option.key)}
                          className="h-4 w-4 rounded text-[#075E54] focus:ring-[#075E54]"
                        />
                        {option.label}
                      </label>
                    );
                  })}
                </fieldset>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
