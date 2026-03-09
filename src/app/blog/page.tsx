import Link from "next/link";
import type { Metadata } from "next";
import { posts } from "./posts";
import { ArrowRight } from "lucide-react";

export const metadata: Metadata = {
  title: "Blog",
  description: "Guides, insights, and best practices for improving your AI effectiveness. Learn about prompt engineering, context engineering, and the AES methodology.",
  alternates: { canonical: "https://measurably.dev/blog" },
};

export default function BlogPage() {
  return (
    <div className="min-h-screen bg-[var(--background)]">
      {/* Nav */}
      <nav
        className="sticky top-0 z-50 border-b border-[var(--border)]"
        style={{ background: "color-mix(in srgb, var(--background) 80%, transparent)", backdropFilter: "blur(16px)" }}
      >
        <div className="max-w-3xl mx-auto flex items-center justify-between px-5 h-14">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none">
              <rect width="32" height="32" rx="8" fill="url(#mg-blog)" />
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <defs><linearGradient id="mg-blog" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
            </svg>
            Measurably
          </Link>
          <Link href="/auth/signup" className="text-xs px-3.5 py-1.5 rounded-lg bg-[var(--primary)] text-white font-medium hover:brightness-110 transition-all">
            Get Started Free
          </Link>
        </div>
      </nav>

      <div className="max-w-3xl mx-auto px-5 py-14">
        <div className="mb-12">
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--primary)] font-medium mb-3 readout">Blog</p>
          <h1 className="text-3xl font-bold text-[var(--foreground)] mb-3">Guides & Insights</h1>
          <p className="text-[var(--muted-foreground)] text-sm">
            Practical advice for getting measurably better at AI.
          </p>
        </div>

        <div className="space-y-6">
          {posts.map(post => (
            <Link
              key={post.slug}
              href={`/blog/${post.slug}`}
              className="block glass-card rounded-xl p-6 hover:border-[var(--primary)]/30 transition-all group"
            >
              <div className="flex items-center gap-3 mb-2">
                <span className="text-[10px] uppercase tracking-wider text-[var(--primary)] font-medium readout">
                  {post.category}
                </span>
                <span className="text-[10px] text-[var(--muted-foreground)]">{post.date}</span>
                <span className="text-[10px] text-[var(--muted-foreground)]">{post.readTime}</span>
              </div>
              <h2 className="text-lg font-semibold text-[var(--foreground)] mb-1.5 group-hover:text-[var(--primary)] transition-colors">
                {post.title}
              </h2>
              <p className="text-sm text-[var(--muted-foreground)] leading-relaxed mb-3">
                {post.description}
              </p>
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--primary)] font-medium">
                Read more <ArrowRight className="w-3 h-3" />
              </span>
            </Link>
          ))}
        </div>
      </div>

      {/* Footer */}
      <div className="border-t border-[var(--border)] py-8">
        <div className="max-w-3xl mx-auto px-5 text-center">
          <p className="text-xs text-[var(--muted-foreground)]">
            &copy; {new Date().getFullYear()} Measurably by AshlrAI. All rights reserved.
          </p>
        </div>
      </div>
    </div>
  );
}
