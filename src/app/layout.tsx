import type { Metadata } from "next";
import { Noto_Sans_Bengali, Fira_Code } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/contexts/AuthContext";
import { LocaleProvider } from "@/contexts/LocaleContext";
import { OfflineBanner } from "@/components/OfflineBanner";
import { ServiceWorkerRegistrar } from "@/components/ServiceWorkerRegistrar";

// next/font — self-hosted, no FOUT, automatic font-display:swap (Blueprint v1.1 §5.2:
// আগে globals.css-এ CSS @import দিয়ে Google Fonts CDN থেকে আনা হতো, এখন next/font দিয়ে
// build-time-এ self-host করা হচ্ছে)
const notoSansBengali = Noto_Sans_Bengali({
  subsets: ["bengali", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-noto-bengali",
  display: "swap",
});

const firaCode = Fira_Code({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-fira-code",
  display: "swap",
});

export const metadata: Metadata = {
  title: "আল-ইহসান মাদারিস",
  description: "মাদ্রাসা ব্যবস্থাপনা সিস্টেম — অনলাইন ও অফলাইন",
  icons: { icon: "/favicon.ico" },
  manifest: "/manifest.json",
  themeColor: "#1B4F72",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "আল-ইহসান মাদারিস",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="bn">
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="আল-ইহসান" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <meta name="theme-color" content="#1B4F72" />
      </head>
      <body className={`${notoSansBengali.variable} ${firaCode.variable}`}>
        <LocaleProvider>
          <AuthProvider>
            {/* Offline banner — sticky top, v1.3 §6.8. Sticky (not fixed) so it reserves
                its own space in normal flow and pushes page content down instead of
                overlapping the topbar/sidebar underneath. */}
            <OfflineBanner />
            {children}
          </AuthProvider>
        </LocaleProvider>
        {/* SW registration — useEffect দিয়ে client-side, v1.3 §6.2 */}
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
