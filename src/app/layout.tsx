import type { Metadata } from "next";
import { Toaster } from "sonner";
import { IpcProvider } from "@/components/IpcProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "CyberShield — Next-Gen AI Cybersecurity OS",
  description:
    "Next-generation AI-powered cybersecurity operating system with continuous zero-trust protection, deep binary disassembly, and autonomous mitigation.",
  keywords: [
    "cybersecurity",
    "threat intelligence",
    "zero-trust",
    "cyber shield",
    "autonomous security",
  ],
  manifest: "/manifest.json",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="light">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const config = JSON.parse(localStorage.getItem('cybershield_theme_config') || '{"mode":"light","accent":"indigo"}');
                if (config.mode === 'dark' || (config.mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                  document.documentElement.classList.add('dark');
                  document.documentElement.classList.remove('light');
                } else {
                  document.documentElement.classList.remove('dark');
                  document.documentElement.classList.add('light');
                }
              } catch(e) {
                document.documentElement.classList.add('light');
              }
            `,
          }}
        />
      </head>
      <body
        className="min-h-screen antialiased selection:bg-[#5B5CE6] selection:text-white transition-colors duration-200 font-sans"
        style={{ backgroundColor: 'var(--cs-bg-base)', color: 'var(--cs-text-primary)' }}
      >
        <IpcProvider>{children}</IpcProvider>
        <Toaster position="bottom-right" richColors />
      </body>
    </html>
  );
}
