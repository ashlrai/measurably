import type { Metadata } from "next";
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
    default: "Measurably — Track & Improve Your AI Effectiveness",
    template: "%s | Measurably",
  },
  description:
    "Measurably scores every AI interaction across 6 research-backed dimensions — privately, on-device. Track your AI Effectiveness Score (AES), get coaching tips, and prove your improvement over time.",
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
  ],
  metadataBase: new URL("https://measurably.dev"),
  alternates: {
    canonical: "https://measurably.dev",
  },
  openGraph: {
    title: "Measurably — Track & Improve Your AI Effectiveness",
    description:
      "Stop guessing. Start measuring. Score every AI interaction across 6 dimensions, track your AES over time, and get personalized coaching.",
    url: "https://measurably.dev",
    siteName: "Measurably",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Measurably — Track your AI Effectiveness Score across 6 dimensions",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Measurably — Track & Improve Your AI Effectiveness",
    description:
      "Score every AI interaction across 6 dimensions. Privacy-first, on-device analysis.",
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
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
