import type { Metadata } from "next";
import Providers from "@/components/Providers";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import "./globals.css";

export const metadata: Metadata = {
  title: "AutoRouter Arena — harness efficiency",
  description: "Make an AI coding agent as cheap as possible without making it dumber.",
  icons: { icon: "/eigen-icon.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <div className="app">
            <Header />
            <main className="content">{children}</main>
            <Footer />
          </div>
        </Providers>
      </body>
    </html>
  );
}
