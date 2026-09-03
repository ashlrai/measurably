import { NextResponse } from "next/server";

/**
 * The legacy UUID polling bridge is intentionally disabled.
 *
 * A caller-chosen UUID did not prove possession by the installed extension:
 * an attacker could send a victim through the OAuth URL and then poll the same
 * UUID for the victim's refresh token. Re-enable browser OAuth only through an
 * origin-bound Chrome identity redirect or authenticated native pairing.
 */
export async function GET() {
  return NextResponse.json(
    { error: "secure_pairing_required" },
    {
      status: 410,
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    }
  );
}
