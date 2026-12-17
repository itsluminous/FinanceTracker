import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthHandler } from "@/components/auth-handler";
import { Toaster } from "@/components/ui/toaster";
import { ThemeProvider } from "@/components/theme-provider";
import { BalanceVisibilityProvider } from "@/components/balance-visibility";
import { SecureProviders } from "@/components/secure-providers";
import { AppLinkRouter } from "@/components/app-links/app-link-router";
import dynamic from "next/dynamic";
import { t } from "@/lib/i18n";

// Dev only. The import sits behind the build-time check, so the
// production export carries none of the debug console's code.
const DebugConsole =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("@/components/debug-console").then((m) => m.DebugConsole))
    : null;

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: t("app.title"),
  description: t("app.description"),
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          storageKey="finance-tracker-theme"
          disableTransitionOnChange
        >
          <BalanceVisibilityProvider>
            <AuthHandler>
              <SecureProviders>
                <AppLinkRouter />
                {children}
              </SecureProviders>
            </AuthHandler>
          </BalanceVisibilityProvider>
          <Toaster />
          {DebugConsole && <DebugConsole />}
        </ThemeProvider>
      </body>
    </html>
  );
}
