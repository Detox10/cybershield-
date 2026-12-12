import type { Metadata } from "next";
import { Toaster } from "sonner";
import { IpcProvider } from "@/components/IpcProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "CyberShield — Glassmorphism Endpoint Security OS",
  description:
    "Next-generation endpoint defense with continuous local telemetry, native PE/Authenticode inspection, threat visualization, and attended remote support.",
  keywords: [
    "cybersecurity",
    "threat intelligence",
    "endpoint defense",
    "cyber shield",
  ],
  manifest: "/manifest.json",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="light" data-theme="light">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const config = JSON.parse(localStorage.getItem('cybershield_theme_config') || '{"mode":"light"}');
                const isDark = config.mode === 'dark' || (config.mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
                const theme = isDark ? 'dark' : 'light';
                document.documentElement.dataset.theme = theme;
                document.documentElement.classList.toggle('dark', isDark);
                document.documentElement.classList.toggle('light', !isDark);
                document.documentElement.dataset.lowResource = config.performanceMode === 'low-resource' ? 'true' : 'false';
                document.documentElement.dataset.reducedMotion = config.reducedMotion ? 'true' : 'false';
              } catch(e) {
                document.documentElement.dataset.theme = 'light';
                document.documentElement.classList.add('light');
              }
            `,
          }}
        />
      </head>
      <body
        className="min-h-screen antialiased selection:bg-[#2F5BFF] selection:text-white transition-colors duration-200 font-sans"
        style={{ backgroundColor: "var(--cs-bg-base)", color: "var(--cs-text-primary)" }}
      >
        <IpcProvider>{children}</IpcProvider>
        <Toaster
          position="bottom-right"
          toastOptions={{
            className: "cs-glass-elevated rounded-2xl text-xs font-medium",
            style: {
              background: "var(--cs-glass-elevated)",
              color: "var(--cs-text-primary)",
              border: "1px solid var(--cs-border)",
              backdropFilter: "blur(var(--cs-blur-lg))",
            },
          }}
        />
      </body>
    </html>
  );
}
