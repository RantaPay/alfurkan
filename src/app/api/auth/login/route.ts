import { NextResponse } from "next/server";
import { authenticateStaff } from "@/lib/data-store";
import { createSessionToken, rememberSuperAdmin, SESSION_COOKIE, sessionCookieOptions, withAccess } from "@/server/auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { success: false, error: "Email and password are required." },
        { status: 400 }
      );
    }

    const found = await authenticateStaff({ email, password });

    if (!found) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid email or password. Please check your credentials.",
        },
        { status: 401 }
      );
    }

    const [user] = await withAccess([found]);
    if (user.isSuperAdmin) await rememberSuperAdmin(user.id);

    // Safe user object (no password or PIN)
    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      title: user.title,
      avatar: user.avatar,
      isSuperAdmin: user.isSuperAdmin,
      permissions: user.permissions,
    };

    const response = NextResponse.json({
      success: true,
      user: safeUser,
      message: `Welcome back, ${user.name}!`,
    });

    // Signed session cookie, unreadable by page scripts. The server checks it on every request.
    response.cookies.set(SESSION_COOKIE, createSessionToken(user.id), sessionCookieOptions());

    return response;
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || "Authentication failed." },
      { status: 500 }
    );
  }
}
