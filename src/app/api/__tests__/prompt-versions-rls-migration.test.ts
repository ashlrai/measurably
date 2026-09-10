import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20260910033803_prompt_versions_owner_hardening.sql"),
  "utf8"
).replace(/\s+/g, " ");

describe("prompt_versions RLS hardening migration", () => {
  it("removes the unrestricted policy and revokes direct client access", () => {
    expect(migration).toContain('DROP POLICY IF EXISTS "prompt_versions_service_all"');
    expect(migration).toContain("REVOKE ALL ON TABLE public.prompt_versions FROM anon, authenticated");
    expect(migration).toContain("GRANT SELECT, INSERT, DELETE ON TABLE public.prompt_versions TO service_role");
  });

  it("keeps an owner-only SELECT policy as defense in depth", () => {
    expect(migration).toContain("FOR SELECT TO authenticated");
    expect(migration).toContain("USING ((SELECT auth.uid()) = user_id)");
  });

  it("rejects new ownerless prompt versions without failing on legacy rows", () => {
    expect(migration).toContain("CHECK (user_id IS NOT NULL) NOT VALID");
  });
});
