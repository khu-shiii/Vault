// "use client";

// import { FormEvent, useState } from "react";
// import { useRouter } from "next/navigation";
// import Link from "next/link";
// import { api } from "@/lib/client";
// import { Navbar } from "@/components/Navbar";
// import { Footer } from "@/components/Footer";
// import { useAuth } from "@/context/AuthContext";
// import { ShieldIcon, AlertCircleIcon, Spinner } from "@/components/Icons";

// export default function LoginPage() {
//   const router = useRouter();
//   const { refreshUser } = useAuth();
//   const [email, setEmail] = useState("");
//   const [password, setPassword] = useState("");
//   const [showPassword, setShowPassword] = useState(false);
//   const [error, setError] = useState("");
//   const [loading, setLoading] = useState(false);

//   async function onSubmit(e: FormEvent<HTMLFormElement>) {
//     e.preventDefault();
//     setError("");
//     setLoading(true);
//     try {
//       await api("/api/auth/login", {
//         method: "POST",
//         headers: { "Content-Type": "application/json" },
//         body: JSON.stringify({ email: email.trim(), password }),
//       });
//       await refreshUser();
//       router.push("/dashboard");
//     } catch (err) {
//       setError((err as Error).message || "Could not sign you in. Please try again.");
//     } finally {
//       setLoading(false);
//     }
//   }

//   const inputClass =
//     "mt-1.5 block w-full h-11 rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm transition focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 disabled:bg-slate-50";

//   return (
//     <div className="flex min-h-screen flex-col bg-slate-50">
//       <Navbar />

//       <main className="flex flex-1 items-center justify-center px-4 py-12">
//         <div className="w-full max-w-sm">
//           <div className="mb-8 text-center">
//             <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
//               <ShieldIcon className="h-5 w-5" />
//             </span>
//             <h1 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">Sign in to Vault</h1>
//             <p className="mt-2 text-sm text-slate-600">Access your document ledger and audit trails.</p>
//           </div>

//           <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
//             {error && (
//               <div
//                 role="alert"
//                 className="mb-5 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 animate-fadeIn"
//               >
//                 <AlertCircleIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-600" />
//                 <span>{error}</span>
//               </div>
//             )}

//             <form onSubmit={onSubmit} className="space-y-5">
//               <div>
//                 <label htmlFor="email" className="block text-sm font-medium text-slate-700">
//                   Email
//                 </label>
//                 <input
//                   id="email"
//                   name="email"
//                   type="email"
//                   autoComplete="email"
//                   required
//                   value={email}
//                   onChange={(e) => setEmail(e.target.value)}
//                   disabled={loading}
//                   placeholder="you@company.com"
//                   className={inputClass}
//                 />
//               </div>

//               <div>
//                 <div className="flex items-center justify-between">
//                   <label htmlFor="password" className="block text-sm font-medium text-slate-700">
//                     Password
//                   </label>
//                   <button
//                     type="button"
//                     onClick={() => setShowPassword((v) => !v)}
//                     className="text-xs font-medium text-indigo-600 hover:text-indigo-500"
//                   >
//                     {showPassword ? "Hide" : "Show"}
//                   </button>
//                 </div>
//                 <input
//                   id="password"
//                   name="password"
//                   type={showPassword ? "text" : "password"}
//                   autoComplete="current-password"
//                   required
//                   value={password}
//                   onChange={(e) => setPassword(e.target.value)}
//                   disabled={loading}
//                   className={inputClass}
//                 />
//               </div>

//               <button
//                 type="submit"
//                 disabled={loading}
//                 className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-60"
//               >
//                 {loading ? (
//                   <>
//                     <Spinner className="h-4 w-4 text-white" />
//                     Signing in…
//                   </>
//                 ) : (
//                   "Sign in"
//                 )}
//               </button>
//             </form>
//           </div>

//           <div className="mt-6 space-y-2 text-center text-sm text-slate-600">
//             <p>
//               New to Vault?{" "}
//               <Link href="/register" className="font-medium text-indigo-600 hover:text-indigo-500">
//                 Create an account
//               </Link>
//             </p>
//             <p className="text-xs text-slate-500">
//               Only need to check a file?{" "}
//               <Link href="/verify" className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900">
//                 Use the public verifier
//               </Link>
//             </p>
//           </div>
//         </div>
//       </main>

//       <Footer />
//     </div>
//   );
// }


"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/client";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { useAuth } from "@/context/AuthContext";
import { AlertCircleIcon, Spinner } from "@/components/Icons";

export default function LoginPage() {
  const router = useRouter();
  const { refreshUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await refreshUser();
      router.push("/dashboard");
    } catch (err) {
      setError((err as Error).message || "Could not sign you in. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "mt-1.5 block w-full h-11 rounded-md border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-600 focus:outline-none focus:ring-4 focus:ring-indigo-600/15 disabled:bg-slate-100";

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />

      <main className="grid flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <aside className="hidden flex-col justify-between bg-slate-900 px-12 py-14 text-slate-200 lg:flex">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Tamper-evident ledger</p>
            <h2 className="mt-5 max-w-sm font-serif text-3xl font-semibold leading-tight text-white">
              A record that shows when something has changed.
            </h2>
          </div>
          <ul className="space-y-5 border-t border-slate-700 pt-8 text-sm">
            <li>
              <p className="font-medium text-white">Hashes, not files</p>
              <p className="mt-1 text-slate-400">Documents are fingerprinted in your browser. Nothing is uploaded.</p>
            </li>
            <li>
              <p className="font-medium text-white">Chained audit trail</p>
              <p className="mt-1 text-slate-400">Every event is linked to the one before it.</p>
            </li>
            <li>
              <p className="font-medium text-white">Public verification</p>
              <p className="mt-1 text-slate-400">Anyone can check a copy without an account.</p>
            </li>
          </ul>
        </aside>

        <section className="flex items-center justify-center px-4 py-14">
          <div className="w-full max-w-sm">
            <div className="mb-8">
              <h1 className="font-serif text-3xl font-semibold tracking-tight text-slate-900">Sign in</h1>
              <p className="mt-2 text-sm text-slate-600">Access your document ledger and audit trails.</p>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-md border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 animate-fadeIn"
              >
                <AlertCircleIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={onSubmit} className="space-y-5">
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                  Email
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                  placeholder="you@company.com"
                  className={inputClass}
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="text-xs font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loading}
                  className={inputClass}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-indigo-600 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Spinner className="h-4 w-4 text-white" />
                    Signing in…
                  </>
                ) : (
                  "Sign in"
                )}
              </button>
            </form>

            <div className="mt-8 space-y-2 border-t border-slate-200 pt-6 text-sm text-slate-600">
              <p>
                New to Vault?{" "}
                <Link href="/register" className="font-medium text-slate-900 underline underline-offset-2">
                  Create an account
                </Link>
              </p>
              <p>
                Only need to check a file?{" "}
                <Link href="/verify" className="font-medium text-slate-900 underline underline-offset-2">
                  Use the public verifier
                </Link>
              </p>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}