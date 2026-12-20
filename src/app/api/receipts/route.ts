import { NextResponse } from "next/server";
import { getReceipts, createReceipt, getReceiptById, getReceiptByNumber, getStudentReceipts, updateReceipt } from "@/lib/data-store";
import { isPaymentPeriod } from "@/lib/fee-ledger";
import { getSessionUser, requireStaff } from "@/server/auth";
import type { Receipt } from "@/lib/types";

/** What the public verification page shows. Parent contacts, items and references stay private. */
function publicReceipt(receipt: Receipt) {
  return {
    id: receipt.id,
    receiptNumber: receipt.receiptNumber,
    regNumber: receipt.regNumber,
    studentName: receipt.studentName,
    studentClass: receipt.studentClass,
    amountPaid: receipt.amountPaid,
    balanceRemaining: receipt.balanceRemaining,
    paymentStatus: receipt.paymentStatus,
    term: receipt.term,
    session: receipt.session,
    date: receipt.date,
    issuedBy: receipt.issuedBy,
    securityHash: receipt.securityHash,
    isVoided: receipt.isVoided,
    voidReason: receipt.voidReason,
    voidedAt: receipt.voidedAt,
    voidedBy: receipt.voidedBy,
  };
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const receiptNumber = searchParams.get("number");
    const receiptId = searchParams.get("id");
    const studentId = searchParams.get("studentId");
    const limit = searchParams.get("limit") ? parseInt(searchParams.get("limit")!) : undefined;

    // Receipt numbers can be checked by anyone (QR verification). Signed-in staff see the whole receipt.
    if (receiptNumber) {
      const receipt = await getReceiptByNumber(receiptNumber);
      if (!receipt) {
        return NextResponse.json({ success: false, error: "Receipt not found" }, { status: 404 });
      }
      const staff = await getSessionUser(request);
      return NextResponse.json({ success: true, receipt: staff ? receipt : publicReceipt(receipt) });
    }

    const user = await requireStaff(request);
    if (user instanceof NextResponse) return user;

    if (receiptId) {
      const receipt = await getReceiptById(receiptId);
      if (!receipt) {
        return NextResponse.json({ success: false, error: "Receipt not found" }, { status: 404 });
      }
      return NextResponse.json({ success: true, receipt });
    }

    if (studentId) {
      const receipts = await getStudentReceipts(studentId);
      return NextResponse.json({ success: true, count: receipts.length, receipts });
    }

    const receipts = await getReceipts(limit);
    return NextResponse.json({ success: true, count: receipts.length, receipts });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await requireStaff(request, "editReceipts");
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();
    if (!body.id) return NextResponse.json({ success: false, error: "Receipt not found" }, { status: 400 });
    if (body.term !== undefined && !isPaymentPeriod(body.term)) {
      return NextResponse.json({ success: false, error: "Select a valid payment period." }, { status: 400 });
    }
    const receipt = await updateReceipt(body.id, {
      items: body.items || [],
      paymentMethod: body.paymentMethod || "Cash",
      bankName: body.bankName,
      bankReference: body.bankReference,
      date: body.date,
      depositorName: body.depositorName,
      depositorPhone: body.depositorPhone,
      notes: body.notes,
      term: body.term,
      operator: user.name,
    });
    return NextResponse.json({ success: true, receipt });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unable to save this receipt.";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  // Every signed-in staff member can issue receipts.
  const user = await requireStaff(request);
  if (user instanceof NextResponse) return user;
  try {
    const body = await request.json();
    const {
      studentId,
      amountPaid,
      paymentMethod,
      bankReference,
      bankName,
      date,
      depositorName,
      payerName,
      depositorPhone,
      payerPhone,
      items,
      notes,
    } = body;

    const finalPayerName = (body.studentName || depositorName || payerName || "").trim();
    if (body.term !== undefined && !isPaymentPeriod(body.term)) {
      return NextResponse.json({ success: false, error: "Select a valid payment period." }, { status: 400 });
    }
    if ((!studentId && !finalPayerName) || !amountPaid || Number(amountPaid) <= 0) {
      return NextResponse.json(
        { success: false, error: "Payer Name / Student and a valid payment amount are required." },
        { status: 400 }
      );
    }

    const receipt = await createReceipt({
      studentId: studentId || null,
      studentName: body.studentName || finalPayerName,
      studentClass: body.studentClass || "General",
      regNumber: body.regNumber || "N/A",
      amountPaid: Number(amountPaid),
      paymentMethod: paymentMethod || "Bank Transfer",
      bankReference,
      bankName: bankName || undefined,
      date: date || undefined,
      depositorName: depositorName || payerName || undefined,
      depositorPhone: depositorPhone || payerPhone || undefined,
      items: items || [],
      term: body.term,
      session: body.session,
      notes,
      clientReceiptId: body.clientReceiptId,
      confirmDuplicate: body.confirmDuplicate === true,
      operator: user.name,
    });

    const provisionalBalance = Number(body.provisionalBalance);
    const provisionalBill = Number(body.provisionalBill);
    const reprint = !!body.clientReceiptId && (
      (Number.isFinite(provisionalBalance) && Math.abs(provisionalBalance - receipt.balanceRemaining) > 0.01) ||
      (Number.isFinite(provisionalBill) && Math.abs(provisionalBill - receipt.totalTermBill) > 0.01)
    );
    return NextResponse.json({ success: true, receipt, reprint }, { status: 201 });
  } catch (error: any) {
    const code = error?.code as string | undefined;
    const status = code === "DUPLICATE" || code === "SESSION_CHANGED" ? 409 : code === "SYNC_UNAVAILABLE" ? 503 : code === "STUDENT_MISSING" ? 409 : 500;
    return NextResponse.json({ success: false, error: error.message, code, duplicate: error.duplicate }, { status });
  }
}
