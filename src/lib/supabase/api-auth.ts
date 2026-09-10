import type { User } from "@supabase/supabase-js";
import { createServerClient } from "./server";

export type VerifiedApiUser = {
  db: ReturnType<typeof createServerClient>;
  user: User;
};

export type VerifyApiUserResult =
  | { ok: true; value: VerifiedApiUser }
  | { ok: false; error: "unauthorized" | "service_unavailable" };

/**
 * Verifies a Supabase access token without trusting caller-supplied identity.
 * The service-role client stays server-only and is returned for explicitly
 * owner-scoped queries.
 */
export async function verifyApiUser(
  authorization: string | null
): Promise<VerifyApiUserResult> {
  if (!authorization?.startsWith("Bearer ")) {
    return { ok: false, error: "unauthorized" };
  }

  const accessToken = authorization.slice("Bearer ".length).trim();
  if (!accessToken) {
    return { ok: false, error: "unauthorized" };
  }

  try {
    const db = createServerClient();
    const {
      data: { user },
      error,
    } = await db.auth.getUser(accessToken);

    if (error || !user) {
      return { ok: false, error: "unauthorized" };
    }

    return { ok: true, value: { db, user } };
  } catch {
    return { ok: false, error: "service_unavailable" };
  }
}
