import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { posts } from "@/app/blog/posts";

function source(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf8");
}

describe("public product truth", () => {
  it("labels the future source release without implying a present license", () => {
    const landing = source("src/app/page.tsx");
    const mobileNav = source("src/components/mobile-nav.tsx");

    expect(landing).toContain('id="community-release"');
    expect(landing).toContain(
      "Measurably is private and has no approved root license today.",
    );
    expect(landing).not.toContain(">Open source</a>");
    expect(mobileNav).toContain('label: "Community release"');
  });

  it("states AES and organization-offering limitations near their claims", () => {
    const landing = source("src/app/page.tsx");
    const metadata = source("src/app/layout.tsx");

    expect(landing).toContain(
      "It does not measure model-output quality or prove productivity gains.",
    );
    expect(landing).toContain(
      "No certified or production organization deployment is offered today.",
    );
    expect(landing.match(/Possible pilot scope/g)).toHaveLength(2);
    expect(landing).not.toContain("Your prompts get better");
    expect(landing).not.toContain("prompt-quality dimensions");
    expect(metadata).not.toMatch(/productivity tracking|skill assessment|improve prompt quality/i);
  });

  it("does not publish unbenchmarked scorer latency", () => {
    const blog = source("src/app/blog/posts.ts");

    expect(blog).not.toMatch(/runs in\s*[~<]\s*2ms/i);
    expect(blog).not.toContain("API calls take 500ms+");
  });

  it("renders every methodology article from the canonical weights", () => {
    const methodologySlugs = new Set([
      "what-is-ai-effectiveness-score",
      "prompt-scoring-dimensions-explained",
    ]);
    const methodologyPosts = posts.filter((post) =>
      methodologySlugs.has(post.slug),
    );

    expect(methodologyPosts).toHaveLength(2);
    for (const methodology of methodologyPosts) {
      expect(methodology.content).toContain("Specificity (25%");
      expect(methodology.content).toContain("Context Engineering (20%");
      expect(methodology.content).toContain("Task Decomposition (15%");
      expect(methodology.content).toContain("Iteration Quality (5%");
      expect(methodology.content).toContain("Token Efficiency (15%");
      expect(methodology.content).toContain("Output Specification (20%");
    }
  });
});
