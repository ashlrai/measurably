"use client";

import { useState } from "react";
import {
  User,
  Bell,
  Shield,
  CreditCard,
  Download,
  Trash2,
  Save,
  Chrome,
} from "lucide-react";

export default function SettingsPage() {
  const [name, setName] = useState("Mason Wyatt");
  const [email] = useState("mason@example.com");
  const [weeklyDigest, setWeeklyDigest] = useState(true);
  const [scoringTooltips, setScoringTooltips] = useState(true);
  const [shareAnonymized, setShareAnonymized] = useState(false);
  const [saved, setSaved] = useState(false);

  function handleSave() {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">
          Settings
        </h1>
        <p className="text-[var(--muted-foreground)] text-sm mt-1">
          Manage your account and preferences
        </p>
      </div>

      {/* Profile */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <User className="w-5 h-5 text-[var(--muted-foreground)]" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Profile
          </h2>
        </div>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
              Display Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
              Email
            </label>
            <input
              type="email"
              value={email}
              disabled
              className="w-full px-4 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)] cursor-not-allowed"
            />
          </div>
        </div>
      </div>

      {/* Notifications */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Bell className="w-5 h-5 text-[var(--muted-foreground)]" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Notifications
          </h2>
        </div>
        <div className="space-y-3">
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[var(--foreground)]">
                Weekly Digest Email
              </div>
              <div className="text-xs text-[var(--muted-foreground)]">
                Receive a weekly summary of your AI effectiveness metrics
              </div>
            </div>
            <button
              onClick={() => setWeeklyDigest(!weeklyDigest)}
              className={`relative w-11 h-6 rounded-full transition-colors ${weeklyDigest ? "bg-[#6366f1]" : "bg-[var(--muted)]"}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${weeklyDigest ? "translate-x-5" : ""}`}
              />
            </button>
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[var(--foreground)]">
                Scoring Tooltips
              </div>
              <div className="text-xs text-[var(--muted-foreground)]">
                Show score badges and tips in ChatGPT/Claude after each prompt
              </div>
            </div>
            <button
              onClick={() => setScoringTooltips(!scoringTooltips)}
              className={`relative w-11 h-6 rounded-full transition-colors ${scoringTooltips ? "bg-[#6366f1]" : "bg-[var(--muted)]"}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${scoringTooltips ? "translate-x-5" : ""}`}
              />
            </button>
          </label>
        </div>
      </div>

      {/* Privacy */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Shield className="w-5 h-5 text-[var(--muted-foreground)]" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Privacy
          </h2>
        </div>
        <div className="p-3 rounded-xl bg-green-500/5 border border-green-500/10 mb-4">
          <p className="text-sm text-green-600 dark:text-green-400">
            Your prompts are analyzed locally in your browser. Only numeric
            scores and anonymized metadata are sent to our servers. Raw prompt
            text never leaves your device.
          </p>
        </div>
        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <div className="text-sm font-medium text-[var(--foreground)]">
              Share Anonymized Patterns
            </div>
            <div className="text-xs text-[var(--muted-foreground)]">
              Help improve community benchmarks by sharing anonymized scoring patterns
            </div>
          </div>
          <button
            onClick={() => setShareAnonymized(!shareAnonymized)}
            className={`relative w-11 h-6 rounded-full transition-colors ${shareAnonymized ? "bg-[#6366f1]" : "bg-[var(--muted)]"}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${shareAnonymized ? "translate-x-5" : ""}`}
            />
          </button>
        </label>
      </div>

      {/* Subscription */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <CreditCard className="w-5 h-5 text-[var(--muted-foreground)]" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Subscription
          </h2>
        </div>
        <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]">
          <div>
            <div className="text-sm font-medium text-[var(--foreground)]">
              Free Plan
            </div>
            <div className="text-xs text-[var(--muted-foreground)]">
              Basic tracking and weekly insights
            </div>
          </div>
          <button className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white text-sm font-medium hover:shadow-lg transition-all">
            Upgrade to Pro
          </button>
        </div>
      </div>

      {/* Extension */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Chrome className="w-5 h-5 text-[var(--muted-foreground)]" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Browser Extension
          </h2>
        </div>
        <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)]">
          <div>
            <div className="text-sm font-medium text-[var(--foreground)]">
              PromptTrackr Extension v0.1.0
            </div>
            <div className="text-xs text-[var(--muted-foreground)]">
              Connected and tracking
            </div>
          </div>
          <span className="flex items-center gap-1.5 text-xs text-green-500">
            <span className="w-2 h-2 rounded-full bg-green-500" />
            Active
          </span>
        </div>
      </div>

      {/* Data */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Download className="w-5 h-5 text-[var(--muted-foreground)]" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">
            Data
          </h2>
        </div>
        <div className="space-y-3">
          <button className="w-full flex items-center justify-between p-4 rounded-xl bg-[var(--secondary)] hover:bg-[var(--muted)] transition-colors">
            <div className="flex items-center gap-3">
              <Download className="w-4 h-4 text-[var(--muted-foreground)]" />
              <div className="text-left">
                <div className="text-sm font-medium text-[var(--foreground)]">
                  Export Data
                </div>
                <div className="text-xs text-[var(--muted-foreground)]">
                  Download your scores and metrics as CSV
                </div>
              </div>
            </div>
          </button>
          <button className="w-full flex items-center justify-between p-4 rounded-xl bg-red-500/5 border border-red-500/10 hover:bg-red-500/10 transition-colors">
            <div className="flex items-center gap-3">
              <Trash2 className="w-4 h-4 text-red-500" />
              <div className="text-left">
                <div className="text-sm font-medium text-red-500">
                  Delete Account
                </div>
                <div className="text-xs text-[var(--muted-foreground)]">
                  Permanently delete your account and all data
                </div>
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* Save Button */}
      <div className="flex justify-end">
        <button
          onClick={handleSave}
          className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] text-white font-medium hover:shadow-lg hover:shadow-indigo-500/25 transition-all"
        >
          <Save className="w-4 h-4" />
          {saved ? "Saved!" : "Save Changes"}
        </button>
      </div>
    </div>
  );
}
