import { getOfflineSnapshot } from "@/server/offline-snapshot";
import { requireStaff } from "@/server/auth";
import { NextResponse } from "next/server";

// Offline use is switched off in the app for now. This stays for later work, for signed-in staff only.
export async function GET(request: Request) {
  const user = await requireStaff(request);
  if (user instanceof NextResponse) return user;
  try {
    const snapshot = await getOfflineSnapshot();
    return NextResponse.json({ success: true, snapshot });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unable to download the accounts copy.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
