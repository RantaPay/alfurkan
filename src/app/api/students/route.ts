import { NextResponse } from "next/server";
import {
  getStudents,
  getStudentByRegNumber,
  createStudent,
  importStudentsBulk,
  updateStudent,
  deleteStudent,
  promoteStudentsSession,
  autoPromoteAllStudents,
  StudentInputError,
  setOpeningDebt,
} from "@/lib/data-store";
import { requireStaff } from "@/server/auth";

function readDebt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new StudentInputError("Enter an existing debt of ₦0 or more.");
  return amount;
}

export async function GET(request: Request) {
  const user = await requireStaff(request);
  if (user instanceof NextResponse) return user;
  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get("query") || undefined;
    const classFilter = searchParams.get("class") || undefined;
    const statusFilter = searchParams.get("status") || undefined;
    const regNumber = searchParams.get("regNumber");

    if (regNumber) {
      const student = await getStudentByRegNumber(regNumber);
      return NextResponse.json({ success: true, student });
    }

    const students = await getStudents(query, classFilter, statusFilter);
    return NextResponse.json({ success: true, count: students.length, students });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await requireStaff(request, "addStudents");
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();

    // Check if bulk import
    if (Array.isArray(body)) {
      const { created, skipped } = await importStudentsBulk(body, user.name);
      return NextResponse.json(
        { success: true, count: created.length, students: created, skippedCount: skipped.length, skipped },
        { status: 201 }
      );
    }

    // Single student creation
    const { fullName, class: studentClass, parentName, parentPhone, parentEmail, totalTermBill, gender, regNumber, isRepeating } = body;
    if (!fullName || !studentClass) {
      return NextResponse.json({ success: false, error: "Student Name and Class are required." }, { status: 400 });
    }

    const openingDebt = readDebt(body.openingDebt);
    let student = await createStudent({
      fullName,
      class: studentClass,
      gender: gender || "Male",
      parentName: parentName || "Parent/Guardian",
      parentPhone: parentPhone || "",
      parentEmail,
      totalTermBill: Number(totalTermBill) || 0,
      regNumber,
      isRepeating: !!isRepeating,
    }, user.name);
    if (openingDebt) student = await setOpeningDebt(student.id, openingDebt, user.name);

    return NextResponse.json({ success: true, student }, { status: 201 });
  } catch (error: any) {
    if (error instanceof StudentInputError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await requireStaff(request, "editStudents");
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();

    if (body.action === "auto_promote_all") {
      const result = await autoPromoteAllStudents(user.name);
      return NextResponse.json({ ...result });
    }

    if (body.action === "promote_session") {
      const { promotions } = body;
      if (!Array.isArray(promotions) || promotions.length === 0) {
        return NextResponse.json(
          { success: false, error: "Promotions array is required." },
          { status: 400 }
        );
      }
      const result = await promoteStudentsSession(promotions, user.name);
      return NextResponse.json({ ...result });
    }

    // The operator is always the signed-in staff member, never a value sent by the page.
    const { id, openingDebt: rawDebt, ...updates } = body;
    delete updates.operator;
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Student ID is required for update." },
        { status: 400 }
      );
    }

    const openingDebt = readDebt(rawDebt);
    let updated = await updateStudent(id, { ...updates, operator: user.name });
    if (openingDebt !== undefined && openingDebt !== (updated.openingDebt || 0)) {
      updated = await setOpeningDebt(id, openingDebt, user.name);
    }
    return NextResponse.json({ success: true, student: updated });
  } catch (error: any) {
    if (error instanceof StudentInputError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await requireStaff(request, "editStudents");
  if (user instanceof NextResponse) return user;
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Student ID is required." },
        { status: 400 }
      );
    }

    await deleteStudent(id, user.name);
    return NextResponse.json({ success: true, message: "Student deleted successfully." });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

