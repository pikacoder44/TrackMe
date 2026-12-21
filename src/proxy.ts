import { NextResponse, type NextRequest } from "next/server";
import { createMiddlewareClient } from "@/lib/supabase/middleware";
import { getRoleHome, resolveUserSystemRole } from "@/lib/auth-rbac";

const ALLOWED_ORIGIN = "http://localhost:5173";

function getCorsHeaders(origin: string | null) {
  // Support browser extension origins (chrome-extension://, moz-extension://) and localhost development
  // Local development origins are only trusted outside production.
  const isAllowed =
    origin &&
    (origin.startsWith("chrome-extension://") ||
      origin.startsWith("moz-extension://") ||
      (process.env.NODE_ENV !== "production" &&
        (origin.startsWith("http://localhost:") || origin === ALLOWED_ORIGIN)));

  const allowedOrigin = isAllowed ? origin : ALLOWED_ORIGIN;

  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, x-session-id, x-organization-id",
    // No credentials: the extension authenticates with a bearer token, and the
    // dashboard calls the API from its own origin.
  };
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isApi = pathname.startsWith("/api/");

  if (isApi) {
    const corsHeaders = getCorsHeaders(request.headers.get("origin"));

    if (request.method === "OPTIONS") {
      return new NextResponse(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    const response = NextResponse.next();
    Object.entries(corsHeaders).forEach(([key, value]) => {
      response.headers.set(key, value);
    });
    return response;
  }

  if (pathname === "/signup") {
    return NextResponse.redirect(new URL("/register", request.url));
  }

  const { supabaseResponse, supabase, user } =
    await createMiddlewareClient(request);

  if (user && (pathname === "/login" || pathname === "/register")) {
    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, user);
    const destination = getRoleHome(role, approvalStatus, isPendingSignup);
    return NextResponse.redirect(new URL(destination, request.url));
  }

  if (pathname.startsWith("/admin")) {
    if (!user) {
      return NextResponse.redirect(new URL("/login", request.url));
    }

    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, user);
    if (role !== "super_admin") {
      const destination = getRoleHome(role, approvalStatus, isPendingSignup);
      return NextResponse.redirect(new URL(destination, request.url));
    }
  }

  if (pathname === "/dashboard") {
    if (!user) return NextResponse.redirect(new URL("/login", request.url));
    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, user);
    if (isPendingSignup)
      return NextResponse.redirect(new URL("/pending", request.url));
    if (role === "super_admin")
      return NextResponse.redirect(new URL("/admin", request.url));
    if (role === "manager")
      return NextResponse.redirect(
        new URL(
          approvalStatus === "approved" ? "/manager" : "/pending",
          request.url,
        ),
      );
    return NextResponse.redirect(new URL("/member", request.url));
  }

  if (pathname.startsWith("/manager")) {
    if (!user) return NextResponse.redirect(new URL("/login", request.url));
    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, user);
    if (role !== "manager")
      return NextResponse.redirect(
        new URL(role === "super_admin" ? "/admin" : "/member", request.url),
      );
    if (isPendingSignup || approvalStatus !== "approved")
      return NextResponse.redirect(new URL("/pending", request.url));
  }

  if (pathname.startsWith("/member")) {
    if (!user) return NextResponse.redirect(new URL("/login", request.url));
    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, user);
    if (role !== "member") {
      const destination =
        role === "super_admin"
          ? "/admin"
          : approvalStatus === "approved"
            ? "/manager"
            : "/pending";
      return NextResponse.redirect(new URL(destination, request.url));
    }
    if (isPendingSignup || approvalStatus !== "approved") {
      return NextResponse.redirect(new URL("/pending", request.url));
    }
  }

  if (pathname.startsWith("/pending")) {
    if (!user) return NextResponse.redirect(new URL("/login", request.url));
    const { role, approvalStatus, isPendingSignup } =
      await resolveUserSystemRole(supabase, user);
    if (role === "super_admin") {
      return NextResponse.redirect(new URL("/admin", request.url));
    }
    if (role === "member") {
      if (!isPendingSignup && approvalStatus === "approved") {
        return NextResponse.redirect(new URL("/member", request.url));
      }
    } else if (role !== "manager") {
      return NextResponse.redirect(new URL("/login", request.url));
    } else if (!isPendingSignup && approvalStatus === "approved") {
      const { data: assignment } = await supabase
        .from("organization_members")
        .select("id")
        .eq("user_id", user.id)
        .eq("role", "manager")
        .eq("approval_status", "approved")
        .limit(1)
        .maybeSingle();
      if (assignment) {
        return NextResponse.redirect(new URL("/manager", request.url));
      }
    }
  }

  if (pathname.startsWith("/dashboard/")) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon\\.ico|sitemap\\.xml|robots\\.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$).*)",
  ],
};
