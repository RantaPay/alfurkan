import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/server/auth";

export async function POST() {
  const response = NextResponse.json({ success: true, message: "Logged out successfully" });
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
