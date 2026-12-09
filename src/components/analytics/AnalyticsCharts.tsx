// "use client";

// import {
//   Bar,
//   BarChart,
//   CartesianGrid,
//   Legend,
//   Line,
//   LineChart,
//   ResponsiveContainer,
//   Tooltip,
//   XAxis,
//   YAxis,
// } from "recharts";

// export interface DayRow {
//   day: string;
//   verified: number;
//   failed: number;
//   successRate: number;
// }

// export default function AnalyticsCharts({ daily }: { daily: DayRow[] }) {
//   if (daily.length === 0) return <p className="text-sm text-slate-500">No data in the last 30 days.</p>;

//   return (
//     <div className="grid gap-8 md:grid-cols-2">
//       <section>
//         <h3 className="mb-2 font-semibold">Verifications per day</h3>
//         <ResponsiveContainer width="100%" height={260}>
//           <BarChart data={daily}>
//             <CartesianGrid strokeDasharray="3 3" />
//             <XAxis dataKey="day" />
//             <YAxis allowDecimals={false} />
//             <Tooltip />
//             <Legend />
//             <Bar dataKey="verified" name="Authentic" fill="#16a34a" stackId="v" />
//             <Bar dataKey="failed" name="Not authentic" fill="#dc2626" stackId="v" />
//           </BarChart>
//         </ResponsiveContainer>
//       </section>

//       <section>
//         <h3 className="mb-2 font-semibold">Verification success rate (%)</h3>
//         <ResponsiveContainer width="100%" height={260}>
//           <LineChart data={daily}>
//             <CartesianGrid strokeDasharray="3 3" />
//             <XAxis dataKey="day" />
//             <YAxis domain={[0, 100]} />
//             <Tooltip />
//             <Line type="monotone" dataKey="successRate" name="Success rate" stroke="#2563eb" />
//           </LineChart>
//         </ResponsiveContainer>
//       </section>
//     </div>
//   );
// }

"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface DayRow {
  day: string;
  verified: number;
  failed: number;
  successRate: number;
}

export default function AnalyticsCharts({ daily }: { daily: DayRow[] }) {
  if (daily.length === 0) return <p className="text-sm text-slate-500">No data in the last 30 days.</p>;

  return (
    <div className="grid gap-8 md:grid-cols-2">
      <section>
        <h3 className="mb-2 font-semibold">Verifications per day</h3>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={daily}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="day" />
            <YAxis allowDecimals={false} />
            <Tooltip />
            <Legend />
            <Bar dataKey="verified" name="Authentic" fill="#2F7A58" stackId="v" />
            <Bar dataKey="failed" name="Not authentic" fill="#A23F2D" stackId="v" />
          </BarChart>
        </ResponsiveContainer>
      </section>

      <section>
        <h3 className="mb-2 font-semibold">Verification success rate (%)</h3>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={daily}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="day" />
            <YAxis domain={[0, 100]} />
            <Tooltip />
            <Line type="monotone" dataKey="successRate" name="Success rate" stroke="#1F3A4D" />
          </LineChart>
        </ResponsiveContainer>
      </section>
    </div>
  );
}