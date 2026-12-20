import { NextResponse } from "next/server";
import { voidReceipt } from "@/lib/data-store";
import { requireStaff } from "@/server/auth";

export async function POST(request: Request) {
  const user = await requireStaff(request, "voidReceipts");
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();
    const { receiptId, reason } = body;

    if (!receiptId || !reason?.trim()) {
      return NextResponse.json(
        { success: false, error: "Receipt ID and a valid reason for cancellation are required." },
        { status: 400 }
      );
    }

    const receipt = await voidReceipt(receiptId, reason, user.name);
    return NextResponse.json({ success: true, receipt });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
