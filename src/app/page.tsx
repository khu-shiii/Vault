// import Link from "next/link";
// import { Navbar } from "@/components/Navbar";
// import { Footer } from "@/components/Footer";
// import { ShieldCheckIcon, LayersIcon, LockIcon, ClockIcon, ArrowRightIcon } from "@/components/Icons";

// const features = [
//   {
//     icon: LayersIcon,
//     title: "Merkle tree chunking",
//     body: "Files are split into 256 KB chunks and hashed into a Merkle tree. When a copy is checked, the changed chunks are identified.",
//   },
//   {
//     icon: ClockIcon,
//     title: "Hash-chained audit log",
//     body: "Each event links to the hash of the event before it. Changing an old entry breaks every entry that follows.",
//   },
//   {
//     icon: LockIcon,
//     title: "Hashes only",
//     body: "Vault records fingerprints, not file contents. Files are read in the browser, and only hashes are sent to the server.",
//   },
// ];

// const steps = [
//   { n: "1", title: "Hash the file", body: "The file is hashed in your browser. Only the hashes leave your device." },
//   { n: "2", title: "Record the root", body: "The Merkle root and the upload event are stored in the audit log." },
//   { n: "3", title: "Check any copy", body: "Anyone can check a copy against the recorded root and see which parts differ." },
// ];

// export default function HomePage() {
//   return (
//     <div className="flex min-h-screen flex-col bg-slate-50">
//       <Navbar />

//       <main className="flex-1">
//         <section className="border-b border-slate-200 bg-white">
//           <div className="mx-auto max-w-4xl px-4 py-20 text-center sm:px-6 sm:py-28 lg:px-8">
//             <p className="inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
//               <ShieldCheckIcon className="h-3.5 w-3.5" />
//               Document attestation
//             </p>
//             <h1 className="mt-6 text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
//               Prove a file is unchanged, without storing it.
//             </h1>
//             <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
//               Vault records SHA-256 fingerprints of your documents and a tamper-evident audit trail. When a copy is checked,
//               it shows whether it matches and which parts changed.
//             </p>
//             <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
//               <Link
//                 href="/verify"
//                 className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500 sm:w-auto"
//               >
//                 Verify a file
//                 <ArrowRightIcon className="h-4 w-4" />
//               </Link>
//               <Link
//                 href="/register"
//                 className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 shadow-sm transition-colors hover:bg-slate-50 sm:w-auto"
//               >
//                 Create an account
//               </Link>
//             </div>
//           </div>
//         </section>

//         <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:px-8">
//           <div className="max-w-2xl">
//             <h2 className="text-2xl font-semibold tracking-tight text-slate-900">What Vault does</h2>
//             <p className="mt-2 text-sm leading-relaxed text-slate-600">
//               Three pieces work together: a fingerprint of the content, a log that cannot be edited quietly, and a
//               check that works without access to the original file.
//             </p>
//           </div>

//           <div className="mt-10 grid gap-5 md:grid-cols-3">
//             {features.map((f) => (
//               <div key={f.title} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
//                 <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
//                   <f.icon className="h-4.5 w-4.5" />
//                 </span>
//                 <h3 className="mt-5 text-base font-semibold text-slate-900">{f.title}</h3>
//                 <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
//               </div>
//             ))}
//           </div>
//         </section>

//         <section className="border-t border-slate-200 bg-white">
//           <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:px-8">
//             <h2 className="text-2xl font-semibold tracking-tight text-slate-900">How verification works</h2>
//             <ol className="mt-10 grid gap-8 md:grid-cols-3">
//               {steps.map((s) => (
//                 <li key={s.n} className="space-y-3">
//                   <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">
//                     {s.n}
//                   </span>
//                   <h3 className="text-base font-semibold text-slate-900">{s.title}</h3>
//                   <p className="text-sm leading-relaxed text-slate-600">{s.body}</p>
//                 </li>
//               ))}
//             </ol>
//           </div>
//         </section>
//       </main>

//       <Footer />
//     </div>
//   );
// }




import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { LayersIcon, LockIcon, ClockIcon, ArrowRightIcon } from "@/components/Icons";

const features = [
  {
    icon: LayersIcon,
    title: "Merkle tree chunking",
    body: "Files are split into 256 KB chunks and hashed into a tree, so a check can point to the exact chunks that changed.",
  },
  {
    icon: ClockIcon,
    title: "Hash-chained audit log",
    body: "Each event links to the hash of the one before it. Editing an old entry breaks every entry after it.",
  },
  {
    icon: LockIcon,
    title: "Hashes only",
    body: "Files are read in the browser and only hashes reach the server. Vault never holds your documents.",
  },
];

const steps = [
  { n: "01", title: "Hash the file", body: "The file is hashed in your browser. Only the hashes leave your device." },
  { n: "02", title: "Record the root", body: "The Merkle root and the upload event are written to the audit log." },
  { n: "03", title: "Check any copy", body: "Compare a copy against the recorded root and see which parts differ." },
];

function MerkleDiagram() {
  const line = "#DDD8CC";
  return (
    <svg viewBox="0 0 420 300" role="img" aria-label="Merkle tree: four chunk hashes combine into two parents and one root" className="h-auto w-full">
      <g stroke="#BDB7A8" strokeWidth="1.5" fill="none">
        <path d="M210 52 L110 120 M210 52 L310 120" />
        <path d="M110 148 L60 216 M110 148 L160 216 M310 148 L260 216 M310 148 L360 216" />
      </g>
      <g fontFamily="ui-monospace, Menlo, monospace" fontSize="11" textAnchor="middle">
        <rect x="150" y="22" width="120" height="30" rx="4" fill="#1F3A4D" />
        <text x="210" y="41" fill="#FCFBF8">root 9f3a…c21e</text>
        {[110, 310].map((x, i) => (
          <g key={x}>
            <rect x={x - 50} y="120" width="100" height="28" rx="4" fill="#FCFBF8" stroke={line} />
            <text x={x} y="138" fill="#1B2420">{i ? "h(2,3) 7b10" : "h(0,1) e4d8"}</text>
          </g>
        ))}
        {[60, 160, 260, 360].map((x, i) => (
          <g key={x}>
            <rect x={x - 42} y="216" width="84" height="28" rx="4" fill={i === 2 ? "#A23F2D" : "#FCFBF8"} stroke={i === 2 ? "#A23F2D" : line} />
            <text x={x} y="234" fill={i === 2 ? "#FCFBF8" : "#1B2420"}>chunk {i}</text>
          </g>
        ))}
      </g>
      <text x="210" y="274" textAnchor="middle" fontSize="11" fill="#5B6660" fontFamily="ui-sans-serif, system-ui, sans-serif">
        Change one chunk and the root no longer matches
      </text>
    </svg>
  );
}

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />

      <main className="flex-1">
        <section className="border-b border-slate-200">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.1fr_1fr] lg:px-8">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Document attestation</p>
              <h1 className="mt-4 font-serif text-4xl font-semibold leading-[1.1] tracking-tight text-slate-900 sm:text-5xl">
                Prove a file is unchanged, without storing it.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600">
                Vault records SHA-256 fingerprints and a tamper-evident audit trail. Check any copy to see whether it
                matches and which parts changed.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/verify"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-indigo-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-indigo-500"
                >
                  Verify a file
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
                <Link
                  href="/register"
                  className="inline-flex h-11 items-center justify-center rounded-md border border-slate-300 px-5 text-sm font-semibold text-slate-800 transition-colors hover:bg-white"
                >
                  Create an account
                </Link>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
              <MerkleDiagram />
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
          <h2 className="font-serif text-2xl font-semibold tracking-tight text-slate-900">What Vault does</h2>
          <div className="mt-8 grid gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 md:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="bg-white p-6">
                <f.icon className="h-5 w-5 text-indigo-600" />
                <h3 className="mt-4 text-base font-semibold text-slate-900">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t border-slate-200">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
            <h2 className="font-serif text-2xl font-semibold tracking-tight text-slate-900">How verification works</h2>
            <ol className="mt-8 grid gap-8 md:grid-cols-3">
              {steps.map((s) => (
                <li key={s.n} className="border-t border-slate-900 pt-4">
                  <span className="font-mono text-xs text-slate-500">{s.n}</span>
                  <h3 className="mt-2 text-base font-semibold text-slate-900">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}