import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { posts, getPostBySlug } from "../posts";
import { ArrowLeft } from "lucide-react";

export function generateStaticParams() {
  return posts.map(p => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const post = getPostBySlug(slug);
  if (!post) return {};
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: `https://measurably.dev/blog/${post.slug}` },
    openGraph: {
      title: post.title,
      description: post.description,
      type: "article",
      publishedTime: post.date,
    },
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = getPostBySlug(slug);
  if (!post) notFound();

  // Simple markdown-to-HTML (handles headings, bold, italic, code, links, lists, hr)
  const html = post.content
    .replace(/^### (.+)$/gm, '<h3 class="text-base font-semibold mt-6 mb-2">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-xl font-bold mt-8 mb-3">$1</h2>')
    .replace(/^# (.+)$/gm, '<h1 class="text-2xl font-bold mt-8 mb-4">$1</h1>')
    .replace(/^---$/gm, '<hr class="my-8 border-[var(--border)]" />')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-[var(--foreground)] font-semibold">$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code class="text-xs px-1.5 py-0.5 rounded bg-[var(--secondary)] text-[var(--primary)] font-mono">$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" class="text-[var(--primary)] hover:underline" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/^- (.+)$/gm, '<li class="ml-4 list-disc text-sm text-[var(--muted-foreground)] leading-relaxed">$1</li>')
    .replace(/\n\n/g, '</p><p class="text-sm text-[var(--muted-foreground)] leading-relaxed mb-3">')
    .replace(/^(?!<[hluop]|<hr|<li|<code|<str|<em|<a )(.+)$/gm, '$1');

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
              <rect width="32" height="32" rx="8" fill="url(#mg-bp)" />
              <path d="M8 22V14l4-4 4 6 4-8 4 6v8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <defs><linearGradient id="mg-bp" x1="0" y1="0" x2="32" y2="32"><stop stopColor="#0d9488" /><stop offset="1" stopColor="#06b6d4" /></linearGradient></defs>
            </svg>
            Measurably
          </Link>
          <Link href="/auth/signup" className="text-xs px-3.5 py-1.5 rounded-lg bg-[var(--primary)] text-white font-medium hover:brightness-110 transition-all">
            Get Started Free
          </Link>
        </div>
      </nav>

      <article className="max-w-3xl mx-auto px-5 py-14">
        <Link href="/blog" className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors mb-8">
          <ArrowLeft className="w-3 h-3" /> Back to blog
        </Link>

        <div className="mb-8">
          <div className="flex items-center gap-3 mb-3">
            <span className="text-[10px] uppercase tracking-wider text-[var(--primary)] font-medium readout">{post.category}</span>
            <span className="text-[10px] text-[var(--muted-foreground)]">{post.date}</span>
            <span className="text-[10px] text-[var(--muted-foreground)]">{post.readTime}</span>
          </div>
          <h1 className="text-3xl font-bold text-[var(--foreground)] mb-3 leading-tight">{post.title}</h1>
          <p className="text-[var(--muted-foreground)] text-sm leading-relaxed">{post.description}</p>
        </div>

        <div
          className="prose-measurably"
          dangerouslySetInnerHTML={{ __html: html }}
        />

        {/* CTA */}
        <div className="mt-12 glass-card rounded-xl p-8 text-center">
          <h3 className="text-lg font-bold text-[var(--foreground)] mb-2">Ready to measure your AI effectiveness?</h3>
          <p className="text-sm text-[var(--muted-foreground)] mb-4">Install the free Chrome extension and start tracking.</p>
          <Link href="/auth/signup" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary)] text-white font-medium text-sm hover:brightness-110 transition-all">
            Get Started Free
          </Link>
        </div>
      </article>

      <div className="border-t border-[var(--border)] py-8">
        <div className="max-w-3xl mx-auto px-5 text-center">
          <p className="text-xs text-[var(--muted-foreground)]">&copy; {new Date().getFullYear()} Measurably by AshlrAI</p>
        </div>
      </div>
    </div>
  );
}
