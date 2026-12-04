import type { Metadata, Viewport } from "next";
import "@fontsource/tajawal/400.css";
import "@fontsource/tajawal/500.css";
import "@fontsource/tajawal/700.css";
import "@fontsource/tajawal/800.css";
import "@fontsource/cormorant-garamond/600.css";
import { BRAND_NAME, BRAND_THEME_COLOR } from "@/lib/brand";
import "./globals.css";
import "./brand-theme.css";
import "./auth-theme.css";
import "./responsive.css";
export const metadata: Metadata = {
  title: BRAND_NAME,
  description:
    "ASOOM WORLDS — كل تفاصيل عالمك، في مكان واحد. إدارة الطلبات والعملاء والمبيعات بهوية تشبهك.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: BRAND_NAME },
  icons: {
    icon: "/icons/icon.svg?v=asoom-worlds",
    apple: "/icons/icon-192.png?v=asoom-worlds",
  },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: BRAND_THEME_COLOR,
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
