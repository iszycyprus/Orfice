import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ORFFICE — The Operating System for Work",
  description: "Enterprise work management and business operations.",
  metadataBase: new URL("https://orfice.ucomp.online")
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
