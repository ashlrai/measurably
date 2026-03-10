import { createBrowserClient } from "@/lib/supabase/client";

/**
 * Initiate Google OAuth sign-in flow.
 * Redirects to Google, then back to /auth/callback with an optional plan param.
 */
export async function signInWithGoogle(planParam: string | null): Promise<{ error: string | null }> {
  const supabase = createBrowserClient();
  const callbackUrl = planParam
    ? `${window.location.origin}/auth/callback?plan=${planParam}`
    : `${window.location.origin}/auth/callback`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callbackUrl },
  });
  if (error) return { error: error.message };
  return { error: null };
}
