import { NextRequest, NextResponse } from "next/server";

/** Reject callbacks from the retired caller-chosen UUID credential bridge. */
export async function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/auth/extension", request.url));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
