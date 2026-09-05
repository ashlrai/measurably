"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";

const navLinks = [
  { href: "#product", label: "Product" },
  { href: "/download", label: "Download" },
  { href: "#privacy", label: "Privacy" },
  { href: "#community-release", label: "Community release" },
  { href: "#organizations", label: "Organizations" },
  { href: "#pricing", label: "Plans" },
];

export function MobileNavToggle() {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      requestAnimationFrame(() => buttonRef.current?.focus());
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        className="md:hidden p-2 -mr-2 rounded-lg hover:bg-white/[0.06] transition-colors"
        onClick={() => setOpen(!open)}
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        aria-controls="mobile-navigation-menu"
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
          id="mobile-navigation-menu"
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
          <Link
            href="/auth/login"
            onClick={() => setOpen(false)}
            className="block py-3 px-4 rounded-lg text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.04] transition-colors"
          >
            Sign in
          </Link>
        </div>
      )}
    </>
  );
}
