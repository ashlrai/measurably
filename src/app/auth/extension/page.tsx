"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createBrowserClient } from "@/lib/supabase/client";

function ExtensionAuthContent() {
  const params = useSearchParams();
  const token = params.get("token");
  const [status, setStatus] = useState<"starting" | "error">("starting");

  useEffect(() => {
    if (!token) { setStatus("error"); return; }
    const supabase = createBrowserClient();
    supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/extension-callback?token=${token}`,
        queryParams: { prompt: "select_account" },
      },
    }).then(({ error }) => {
      if (error) setStatus("error");
      // On success, browser is redirected to Google — this component unmounts
    });
  }, [token]);

  if (status === "error") {
    return <p className="text-foreground/70">Invalid sign-in link. Please try again from the extension.</p>;
  }

  return <p className="text-foreground/70">Redirecting to Google sign-in&hellip;</p>;
}

export default function ExtensionAuthPage() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center">
        <Suspense fallback={<p className="text-foreground/70">Loading&hellip;</p>}>
          <ExtensionAuthContent />
        </Suspense>
      </div>
    </div>
  );
}
