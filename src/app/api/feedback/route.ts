import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { rateLimitDb } from "@/lib/rate-limit-db";

const GITHUB_REPO = "ashlrai/prompt-trackr";

export async function POST(req: NextRequest) {
  // Authenticate user
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {}
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Rate limit: 3 submissions per 5 minutes
  const { success: rateLimitOk } = await rateLimitDb(req, { window: 300, max: 3 });
  if (!rateLimitOk) {
    return NextResponse.json(
      { error: "Too many feedback submissions. Please wait." },
      { status: 429 }
    );
  }

  const userEmail = user.email || "";

  let body: { type?: string; description?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { type: rawType, description } = body;

  if (!rawType || !["bug", "feature"].includes(rawType)) {
    return NextResponse.json(
      { error: 'Type must be "bug" or "feature"' },
      { status: 400 }
    );
  }

  const type = rawType as "bug" | "feature";

  if (!description || description.length < 10 || description.length > 2000) {
    return NextResponse.json(
      { error: "Description must be 10-2000 characters" },
      { status: 400 }
    );
  }

  const sideEffects: Promise<unknown>[] = [];

  // Create GitHub issue
  const githubToken = process.env.GITHUB_TOKEN;
  if (githubToken && /^(ghp_|github_pat_)[A-Za-z0-9_]+$/.test(githubToken)) {
    const titlePrefix = type === "bug" ? "[Bug]" : "[Feature Request]";
    const titleText = Array.from(description).slice(0, 70).join("");
    const titleSuffix = description.length > 70 ? "..." : "";
    const labels =
      type === "bug"
        ? ["bug", "user-reported"]
        : ["enhancement", "user-reported"];

    sideEffects.push(
      fetch(`https://api.github.com/repos/${GITHUB_REPO}/issues`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${githubToken}`,
          "Content-Type": "application/json",
          Accept: "application/vnd.github.v3+json",
        },
        body: JSON.stringify({
          title: `${titlePrefix} ${titleText}${titleSuffix}`,
          body: [
            `**Type:** ${type === "bug" ? "Bug Report" : "Feature Request"}`,
            `**User:** ${userEmail}`,
            `**Submitted:** ${new Date().toISOString()}`,
            "",
            "---",
            "",
            description,
          ].join("\n"),
          labels,
        }),
      })
        .then((res) => {
          if (!res.ok) {
            console.error(
              `Failed to create GitHub issue: HTTP ${res.status}`
            );
          }
        })
        .catch((err) =>
          console.error("Failed to create GitHub issue:", err)
        )
    );
  }

  // Email notification to support
  if (process.env.SENDGRID_API_KEY) {
    sideEffects.push(
      fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: "support@ashlr.ai" }] }],
          from: { email: "support@ashlr.ai", name: "Measurably" },
          subject: `[${type === "bug" ? "Bug" : "Feature"}] Feedback from ${userEmail}`,
          content: [
            {
              type: "text/plain",
              value: `Type: ${type}\nUser: ${userEmail}\n\n${description}`,
            },
          ],
        }),
      }).catch((err) =>
        console.error("Failed to send feedback email:", err)
      )
    );
  }

  const results = await Promise.allSettled(sideEffects);
  const failures = results.filter((r) => r.status === "rejected").length;

  // If ALL side effects failed, report partial failure
  if (sideEffects.length > 0 && failures === sideEffects.length) {
    console.error("[Feedback] All side effects failed");
    return NextResponse.json(
      { success: true, warning: "Feedback recorded but notifications failed" },
      { status: 201 }
    );
  }

  return NextResponse.json({ success: true }, { status: 201 });
}
