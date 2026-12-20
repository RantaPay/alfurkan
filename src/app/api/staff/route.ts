import { NextResponse } from "next/server";
import { getStaffUsers, createStaffUser, updateStaffUser, deleteStaffUser, setStaffPermissions, StaffInputError } from "@/server/staff-service";
import { requireStaff, withAccess } from "@/server/auth";

function errorResponse(error: unknown) {
  if (error instanceof StaffInputError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Something went wrong." }, { status: 500 });
}

// Staff accounts and their access are managed only by the main administrator.
export async function GET(request: Request) {
  const user = await requireStaff(request, "superAdmin");
  if (user instanceof NextResponse) return user;
  try {
    const users = await withAccess(await getStaffUsers());
    return NextResponse.json({ success: true, users });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const user = await requireStaff(request, "superAdmin");
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();
    const { id, permissions, ...data } = body;

    if (id && Array.isArray(permissions)) {
      const saved = await setStaffPermissions(id, permissions);
      return NextResponse.json({ success: true, permissions: saved });
    }

    if (id) {
      const updated = await updateStaffUser(id, data);
      const [withPermissions] = await withAccess([updated]);
      return NextResponse.json({ success: true, user: withPermissions });
    }

    if (!data.email || !data.password) {
      return NextResponse.json(
        { success: false, error: "Email address and password are required." },
        { status: 400 }
      );
    }
    // New staff start with no extra permissions: they can issue receipts and view records.
    const created = await createStaffUser(data);
    const [withPermissions] = await withAccess([created]);
    return NextResponse.json({ success: true, user: withPermissions });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  const user = await requireStaff(request, "superAdmin");
  if (user instanceof NextResponse) return user;
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "User ID is required." }, { status: 400 });
    }

    await deleteStaffUser(id);
    return NextResponse.json({ success: true, message: "Staff user removed successfully." });
  } catch (error) {
    return errorResponse(error);
  }
}
