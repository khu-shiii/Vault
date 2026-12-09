// import Link from "next/link";
// import { ShieldIcon } from "./Icons";

// export function Footer() {
//   return (
//     <footer className="mt-auto border-t border-slate-200 bg-white">
//       <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
//         <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
//           <div className="max-w-sm space-y-3">
//             <div className="flex items-center gap-2">
//               <span className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white">
//                 <ShieldIcon className="h-4 w-4" />
//               </span>
//               <span className="text-sm font-semibold text-slate-900">Vault</span>
//             </div>
//             <p className="text-sm leading-relaxed text-slate-600">
//               Document attestation using SHA-256 Merkle trees and a hash-chained audit log. Vault stores hashes, not your files.
//             </p>
//           </div>

//           <nav aria-label="Footer" className="grid grid-cols-2 gap-x-14 gap-y-2 text-sm">
//             <Link href="/dashboard" className="text-slate-600 hover:text-slate-900">
//               Ledger
//             </Link>
//             <Link href="/verify" className="text-slate-600 hover:text-slate-900">
//               Verify a file
//             </Link>
//             <Link href="/login" className="text-slate-600 hover:text-slate-900">
//               Sign in
//             </Link>
//             <Link href="/register" className="text-slate-600 hover:text-slate-900">
//               Create account
//             </Link>
//           </nav>
//         </div>

//         <div className="mt-8 border-t border-slate-200 pt-6 text-xs text-slate-500">
//           © {new Date().getFullYear()} Vault. Academic project, not independently audited.
//         </div>
//       </div>
//     </footer>
//   );
// }


"use client";

import Link from "next/link";
import { ShieldIcon } from "./Icons";
import { useAuth } from "@/context/AuthContext";

interface FooterLink {
  href: string;
  label: string;
}

export function Footer() {
  const { user, loading } = useAuth();
  const isAdmin = user?.role === "ADMIN";

  const product: FooterLink[] = [
    { href: "/verify", label: "Verify a file" },
    { href: "/transparency", label: "Transparency log" },
    ...(user ? [{ href: "/dashboard", label: "Ledger" }] : []),
  ];

  const workspace: FooterLink[] = user
    ? [
        { href: "/dashboard", label: "Dashboard" },
        { href: "/signing", label: "Signing" },
        { href: "/keys", label: "API keys" },
        { href: "/usage", label: "Usage" },
        ...(isAdmin ? [{ href: "/admin/settings", label: "Settings" }] : []),
      ]
    : [
        { href: "/login", label: "Sign in" },
        { href: "/register", label: "Create account" },
      ];

  return (
    <footer className="mt-auto border-t border-slate-800 bg-slate-900 text-slate-300">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-[1.6fr_1fr_1fr]">
          <div className="max-w-sm">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-slate-900">
                <ShieldIcon className="h-4 w-4" />
              </span>
              <span className="font-serif text-lg font-semibold tracking-tight text-white">Vault</span>
            </Link>
            <p className="mt-4 text-sm leading-relaxed text-slate-300">
              Document attestation on SHA-256 Merkle trees and a hash-chained audit log.
            </p>
          </div>

          <nav aria-label="Product">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Product</h2>
            <ul className="mt-4 space-y-2.5 text-sm">
              {product.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="text-slate-200 transition-colors hover:text-white">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-label={user ? "Workspace" : "Account"}>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {user ? "Workspace" : "Account"}
            </h2>
            {loading ? (
              <div className="mt-4 space-y-2.5" aria-hidden="true">
                <div className="h-4 w-20 rounded bg-slate-800" />
                <div className="h-4 w-28 rounded bg-slate-800" />
              </div>
            ) : (
              <ul className="mt-4 space-y-2.5 text-sm">
                {workspace.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="text-slate-200 transition-colors hover:text-white">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </nav>
        </div>

        <div className="mt-10 flex flex-col gap-2 border-t border-slate-700 pt-6 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} Vault</p>
          <p className="font-mono">Client-side SHA-256 hashing • Zero raw file storage</p>
        </div>
      </div>
    </footer>
  );
}