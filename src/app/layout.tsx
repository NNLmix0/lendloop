import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Geist_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { Header } from "@/components/header";
import { Providers } from "@/components/providers";
import "./globals.css";

// Rounded, friendly humanist sans for a neighbourhood app; Geist Mono only for codes and ids.
const sans = Plus_Jakarta_Sans({ variable: "--font-app-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "LendLoop: neighbourhood tool library",
  description: "Borrow what you need. Lend what you don't.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <ClerkProvider
          // Renders every page per request, so each gets the CSP nonce (see src/proxy.ts) and
          // Clerk's scripts carry it too.
          dynamic
          // No usage telemetry to Clerk: it isn't needed to sign in.
          telemetry={false}
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
          signInFallbackRedirectUrl="/tools"
          signUpFallbackRedirectUrl="/tools"
          // Clerk's forms in the app's brand colour and font.
          appearance={{ variables: { colorPrimary: "#047857", fontFamily: "var(--font-app-sans)" } }}
        >
          <Providers>
            <Header />
            <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
            <footer className="border-t border-stone-200 py-6 text-center text-xs text-stone-500">
              LendLoop · borrow what you need, lend what you don&apos;t.
            </footer>
          </Providers>
        </ClerkProvider>
      </body>
    </html>
  );
}
