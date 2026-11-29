import type { Metadata } from "next";
import "../styles/tokens.css";
import "./globals.css";
import { SessionProvider } from "../features/auth/session-provider";
import { ApplicationFrame } from "../components/workspace-shell";
import { headers } from "next/headers";

export const metadata: Metadata = {
  title: "Stockroom | Inventory workspace",
  description: "A clear starting point for your stock operations.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Nonce CSP is per request. Reading request headers opts all app routes into
  // dynamic rendering so static HTML cannot be replayed with a stale nonce.
  await headers();
  return (
    <html lang="en">
      <body>
        <SessionProvider>
          <ApplicationFrame>{children}</ApplicationFrame>
        </SessionProvider>
      </body>
    </html>
  );
}
