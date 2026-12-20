import { NextResponse } from "next/server";
import { getSchoolProfile, updateSchoolProfile } from "@/lib/data-store";
import { requireStaff } from "@/server/auth";

export async function GET(request: Request) {
  const user = await requireStaff(request);
  if (user instanceof NextResponse) return user;
  try {
    const school = await getSchoolProfile();
    // The accountant PIN is only for staff who can change settings.
    if (!user.isSuperAdmin && !user.permissions.includes("editSettings")) delete school.accountantPin;
    return NextResponse.json({ success: true, school });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await requireStaff(request, "editSettings");
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();
    const updated = await updateSchoolProfile(body, user.name);
    return NextResponse.json({ success: true, school: updated });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
