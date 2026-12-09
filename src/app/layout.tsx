// import type { Metadata, Viewport } from "next";
// import "./globals.css";
// import { AuthProvider } from "@/context/AuthContext";
// import { ChatDrawer } from "@/components/ChatDrawer";

// export const metadata: Metadata = {
//   title: "Vault - Enterprise Cryptographic Attestation & Ledger",
//   description:
//     "Zero-knowledge document attestation, Merkle-tree block verification, and immutable hash-chained audit trails.",
// };

// export const viewport: Viewport = {
//   width: "device-width",
//   initialScale: 1,
//   maximumScale: 5,
// };

// export default function RootLayout({
//   children,
// }: {
//   children: React.ReactNode;
// }) {
//   return (
//     <html lang="en">
//       <body className="min-h-screen bg-slate-50 text-slate-900 antialiased selection:bg-blue-600 selection:text-white flex flex-col">
//         <AuthProvider>
//           {children}
//           <ChatDrawer />
//         </AuthProvider>
//       </body>
//     </html>
//   );
// }


import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { ChatDrawer } from "@/components/ChatDrawer";

const sans = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const serif = Source_Serif_4({ subsets: ["latin"], variable: "--font-serif", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Vault - Enterprise Cryptographic Attestation & Ledger",
  description:
    "Zero-knowledge document attestation, Merkle-tree block verification, and immutable hash-chained audit trails.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${serif.variable} ${mono.variable} font-sans min-h-screen bg-background text-foreground antialiased flex flex-col`}>
        <AuthProvider>
          {children}
          <ChatDrawer />
        </AuthProvider>
      </body>
    </html>
  );
}