"use client";

import { useState } from "react";
import Link from "next/link";
import { Mail, ArrowRight, ArrowLeft, CheckCircle } from "lucide-react";
import { createBrowserClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const supabase = createBrowserClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + "/auth/reset-password",
      });
      if (error) throw error;
      setSubmitted(true);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to send reset email"
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4 relative overflow-hidden">
      {/* Atmospheric gradient background */}
      <div className="absolute inset-0 hero-atmos" />
      <div className="absolute inset-0 grid-pattern opacity-30" />

      {/* Decorative glow orbs */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-[#0d9488]/10 rounded-full blur-3xl animate-drift pointer-events-none" />
      <div
        className="absolute bottom-1/3 right-1/4 w-72 h-72 bg-[#06b6d4]/8 rounded-full blur-3xl animate-drift pointer-events-none"
        style={{ animationDelay: "5s" }}
      />

      <div className="relative w-full max-w-md animate-fade-in">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2 mb-4">
            <svg
              width="40"
              height="40"
              viewBox="0 0 32 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect width="32" height="32" rx="8" fill="url(#mg-forgot)" />
              <path
                d="M8 22V14l4-4 4 6 4-8 4 6v8"
                stroke="white"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="12" cy="10" r="1.5" fill="rgba(255,255,255,0.6)" />
              <circle cx="20" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
              <defs>
                <linearGradient
                  id="mg-forgot"
                  x1="0"
                  y1="0"
                  x2="32"
                  y2="32"
                >
                  <stop stopColor="#0d9488" />
                  <stop offset="1" stopColor="#06b6d4" />
                </linearGradient>
              </defs>
            </svg>
            <span className="text-xl font-bold text-[var(--foreground)]">
              Measurably
            </span>
          </Link>
          <h1 className="text-2xl font-bold text-[var(--foreground)]">
            Reset your password
          </h1>
          <p className="text-[var(--muted-foreground)] mt-1">
            {submitted
              ? "We've sent you a reset link"
              : "Enter your email and we'll send you a reset link"}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-8 border border-white/10 shadow-xl shadow-teal-500/5">
          {submitted ? (
            <div className="text-center space-y-4">
              <div className="flex justify-center">
                <div className="w-16 h-16 rounded-full bg-[#0d9488]/10 flex items-center justify-center">
                  <CheckCircle className="w-8 h-8 text-[#0d9488]" />
                </div>
              </div>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">
                Check your email
              </h2>
              <p className="text-sm text-[var(--muted-foreground)]">
                We sent a password reset link to{" "}
                <span className="font-medium text-[var(--foreground)]">
                  {email}
                </span>
                . Click the link in the email to reset your password.
              </p>
              <p className="text-xs text-[var(--muted-foreground)]">
                Didn&apos;t receive it? Check your spam folder or{" "}
                <button
                  onClick={() => setSubmitted(false)}
                  className="text-[var(--primary)] hover:underline"
                >
                  try again
                </button>
                .
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-500 text-sm">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-[var(--foreground)] mb-1.5">
                  Email
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted-foreground)]" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    required
                    className="w-full pl-10 pr-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500/50 transition-all"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-[#0d9488] to-[#06b6d4] text-white font-medium hover:shadow-lg hover:shadow-teal-500/25 hover:brightness-110 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    Send Reset Link
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="text-center mt-6 text-sm text-[var(--muted-foreground)]">
          <Link
            href="/auth/login"
            className="inline-flex items-center gap-1 text-[var(--primary)] hover:underline font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
