
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },

        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          supabaseResponse = NextResponse.next({
            request,
          });

          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  // Verify the logged-in user
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  // Reusable redirect helper that preserves refreshed cookies
  const redirectTo = (path: string) => {
    const response = NextResponse.redirect(
      new URL(path, request.url)
    );

    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie);
    });

    return response;
  };

  const isMentorRoute = pathname.startsWith("/mentor");
  const isStudentRoute = pathname.startsWith("/student");

  // Protect mentor and student routes
  if (isMentorRoute || isStudentRoute) {
    // Redirect unauthenticated users
    if (authError || !user) {
      return redirectTo("/login");
    }

    // Fetch the user's role from their profile
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    // Redirect if the profile is missing or cannot be fetched
    if (error || !profile) {
      return redirectTo("/login");
    }

    // Prevent mentors from accessing student routes
    if (isStudentRoute && profile.role !== "student") {
      return redirectTo("/mentor/dashboard");
    }

    // Prevent students from accessing mentor routes
    if (isMentorRoute && profile.role !== "mentor") {
      return redirectTo("/student/dashboard");
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
