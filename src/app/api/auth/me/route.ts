import { NextResponse } from "next/server";
import { getSessionUser } from "@/server/auth";

export async function GET(request: Request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, user: null });
    }
    const safeUser = { ...user, pin: undefined, password: undefined };
    return NextResponse.json({ success: true, user: safeUser });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
