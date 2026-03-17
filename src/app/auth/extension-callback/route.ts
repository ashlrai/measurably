import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const linkingToken = searchParams.get("token");

  if (!code || !linkingToken) {
    return NextResponse.redirect(`${origin}/auth/extension-success?status=error`);
  }

  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server Component context — middleware handles refresh
          }
        },
      },
    }
  );

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.session) {
    console.error("Extension auth callback: code exchange failed", error?.message);
    return NextResponse.redirect(`${origin}/auth/extension-success?status=error`);
  }

  const { access_token, refresh_token } = data.session;
  const userEmail = data.session.user?.email;

  // Store tokens keyed by linking token (service role bypasses RLS)
  const adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { error: insertError } = await (adminClient.from("extension_auth_tokens") as any).insert({
    linking_token: linkingToken,
    access_token,
    refresh_token,
    user_email: userEmail,
  });

  if (insertError) {
    console.error("Extension auth callback: token insert failed", insertError.message);
    return NextResponse.redirect(`${origin}/auth/extension-success?status=error`);
  }

  return NextResponse.redirect(
    `${origin}/auth/extension-success?email=${encodeURIComponent(userEmail ?? "")}`
  );
}
