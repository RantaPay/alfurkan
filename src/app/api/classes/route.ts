import { NextResponse } from "next/server";
import { getDistinctClassLevels } from "@/lib/data-store";
import { requireStaff } from "@/server/auth";

export async function GET(request: Request) {
  const user = await requireStaff(request);
  if (user instanceof NextResponse) return user;
  try {
    const classes = await getDistinctClassLevels();
    return NextResponse.json({ success: true, count: classes.length, classes });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
