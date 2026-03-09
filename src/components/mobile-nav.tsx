"use client";

import { useState } from "react";
import { Menu, X } from "lucide-react";

const navLinks = [
  { href: "#how-it-works", label: "How It Works" },
  { href: "#features", label: "Features" },
  { href: "#faq", label: "FAQ" },
  { href: "#pricing", label: "Pricing" },
];

export function MobileNavToggle() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        className="md:hidden p-2 -mr-2 rounded-lg hover:bg-white/[0.06] transition-colors"
        onClick={() => setOpen(!open)}
        aria-label={open ? "Close menu" : "Open menu"}
      >
        {open ? (
          <X className="h-5 w-5 text-[var(--foreground)]" />
        ) : (
          <Menu className="h-5 w-5 text-[var(--foreground)]" />
        )}
      </button>

      {/* Mobile dropdown */}
      {open && (
        <div
          className="md:hidden absolute top-full left-0 right-0 border-b border-white/[0.04] py-4 px-6 space-y-1"
          style={{
            background: "color-mix(in srgb, var(--background) 95%, transparent)",
            backdropFilter: "blur(16px)",
          }}
        >
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              className="block py-3 px-4 rounded-lg text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.04] transition-colors"
            >
              {link.label}
            </a>
          ))}
          <a
            href="/auth"
            onClick={() => setOpen(false)}
            className="block py-3 px-4 rounded-lg text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.04] transition-colors"
          >
            Sign in
          </a>
        </div>
      )}
    </>
  );
}
