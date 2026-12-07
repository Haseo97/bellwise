import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Nunito } from "next/font/google";
import "./globals.css";

// Fonts: SIL Open Font License 1.1 (Google Fonts), self-hosted by next/font.
const nunito = Nunito({ variable: "--font-nunito", subsets: ["latin"], display: "swap" });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"], display: "swap" });

export const metadata: Metadata = {
  title: "Bellwise — stock baskets that only buy while the US market is open",
  description:
    "Rule-based baskets of tokenized stocks on Base, with recurring buys gated by the US market session and pre-trade gap and stress checks. Independent project. Not investment advice.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eef1fb" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0f1d" },
  ],
};

// Sets light/dark before first paint (saved choice, else OS preference) to avoid a flash.
const modeBoot = `try{var m=localStorage.getItem('bw-mode');if(m!=='light'&&m!=='dark'){m=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.mode=m}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${nunito.variable} ${plexMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: modeBoot }} />
      </head>
      <body>
        <div className="bg-orbs" aria-hidden />
        {children}
      </body>
    </html>
  );
}
