import type { Metadata } from "next";
import { headers } from "next/headers";
import { Geist, Geist_Mono, Outfit } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/components/auth-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { SubscriptionProvider } from "@/hooks/use-subscription-tier";
import { ToastProvider } from "@/components/ui/toast";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Measurably — Local-first prompt intelligence",
    template: "%s | Measurably",
  },
  description:
    "Measure and improve prompt quality with local-first scoring, private-by-design history, and a cross-platform path for browser, terminal, and desktop workflows.",
  keywords: [
    "AI effectiveness score",
    "AI productivity tracking",
    "prompt engineering metrics",
    "AI fluency measurement",
    "prompt scoring tool",
    "ChatGPT effectiveness",
    "Claude productivity",
    "AI skill assessment",
    "measure AI usage",
    "prompt quality score",
    "local AI tools",
    "AI prompt privacy",
    "AI fluency analytics",
  ],
  metadataBase: new URL("https://measurably.dev"),
  alternates: {
    canonical: "https://measurably.dev",
  },
  openGraph: {
    title: "Measurably — Local-first prompt intelligence",
    description:
      "Measure and improve prompt quality without turning prompt text into analytics.",
    url: "https://measurably.dev",
    siteName: "Measurably",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Measurably AI Effectiveness Score across six prompt-quality dimensions",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Measurably — Local-first prompt intelligence",
    description:
      "Six-dimension prompt measurement with a local-first privacy architecture.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  manifest: "/manifest.json",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading request headers opts every page into dynamic rendering, which is
  // required for Next.js to apply a fresh CSP nonce to its framework assets.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('measurably-theme');if(t==='dark'||t==='light'){document.documentElement.setAttribute('data-theme',t)}else{var d=window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',d)}}catch(e){}})()`,
          }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${outfit.variable} antialiased`}
      >
        <ThemeProvider>
          <AuthProvider>
            <SubscriptionProvider>
              <ToastProvider>{children}</ToastProvider>
            </SubscriptionProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
