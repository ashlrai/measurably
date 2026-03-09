import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/demo", "/privacy", "/terms"],
        disallow: ["/dashboard", "/auth", "/api", "/onboarding"],
      },
      {
        userAgent: "GPTBot",
        allow: ["/"],
        disallow: ["/dashboard", "/auth", "/api", "/onboarding"],
      },
      {
        userAgent: "ChatGPT-User",
        allow: ["/"],
        disallow: ["/dashboard", "/auth", "/api", "/onboarding"],
      },
      {
        userAgent: "PerplexityBot",
        allow: ["/"],
        disallow: ["/dashboard", "/auth", "/api", "/onboarding"],
      },
      {
        userAgent: "Google-Extended",
        allow: ["/"],
      },
      {
        userAgent: "ClaudeBot",
        allow: ["/"],
        disallow: ["/dashboard", "/auth", "/api", "/onboarding"],
      },
    ],
    sitemap: "https://measurably.dev/sitemap.xml",
  };
}
