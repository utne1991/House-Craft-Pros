import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "House Craft Pros — Texas contractor license lookup",
  description:
    "Look up a Texas electrical, HVAC, or plumbing license in state records (TDLR + TSBPE) and re-check it on the .gov lookup page before you hire.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <a href="/">House Craft Pros</a>
          <nav>
            <a href="/verify/">Verify a license</a>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <p>
            License data comes from Texas state files published by TDLR
            (electrical and HVAC) and TSBPE (plumbing). Always re-check a
            license on the .gov lookup page before hiring.
          </p>
        </footer>
      </body>
    </html>
  );
}
