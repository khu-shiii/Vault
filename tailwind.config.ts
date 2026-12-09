// import type { Config } from "tailwindcss";

// const config: Config = {
//   content: [
//     "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
//     "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
//     "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
//   ],
//   darkMode: "class",
//   theme: {
//     extend: {
//       colors: {
//         background: "var(--background)",
//         foreground: "var(--foreground)",
//         vault: {
//           50: "#ecfdf5",
//           100: "#d1fae5",
//           200: "#a7f3d0",
//           300: "#6ee7b7",
//           400: "#34d399",
//           500: "#10b981",
//           600: "#059669",
//           700: "#047857",
//           800: "#065f46",
//           900: "#064e3b",
//           950: "#022c22",
//         },
//       },
//       fontFamily: {
//         mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
//       },
//     },
//   },
//   plugins: [],
// };

// export default config;


import type { Config } from "tailwindcss";

/*
  Vault palette: "notary paper and ink".
  Warm paper surfaces, near-black ink text, one deep petrol-navy for actions,
  and two meaning colours: verified green and tamper brick-red. No purples.
  Pages use slate / indigo / blue / emerald / rose / amber utilities, so remapping
  those scales here restyles every page at once.
*/
const paper = {
  50: "#F5F3EE",
  100: "#EBE8E0",
  200: "#DDD8CC",
  300: "#BDB7A8",
  400: "#8C9089",
  500: "#5B6660",
  600: "#444F49",
  700: "#333D38",
  800: "#232C28",
  900: "#1B2420",
  950: "#121815",
};

const petrol = {
  50: "#EAEFF2",
  100: "#D5DFE5",
  200: "#B0C2CD",
  300: "#7F9AAA",
  400: "#54738A",
  500: "#2F5068",
  600: "#1F3A4D",
  700: "#182E3E",
  800: "#12232F",
  900: "#0D1A23",
  950: "#08111A",
};

const verified = {
  50: "#EBF3EE",
  100: "#D3E6DA",
  200: "#A9CDB8",
  300: "#7BB093",
  400: "#4F9171",
  500: "#2F7A58",
  600: "#1F6347",
  700: "#19513A",
  800: "#144030",
  900: "#0F3126",
  950: "#081F17",
};

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        white: "#FCFBF8",
        slate: paper,
        indigo: petrol,
        blue: petrol,
        emerald: verified,
        vault: verified,
        // Tamper / warning colours: muted brick and ochre.
        rose: {
          50: "#F8EEEB",
          100: "#F0DAD4",
          200: "#E4BDB3",
          300: "#D49A8B",
          500: "#B8523F",
          600: "#A23F2D",
          700: "#8A3425",
          800: "#722B1F",
          900: "#5C241A",
          950: "#3B140E",
        },
        amber: {
          50: "#F8F1E1",
          100: "#F0E2BE",
          200: "#E4CE92",
          300: "#D3B365",
          500: "#A9781C",
          800: "#6F4E0E",
          900: "#583E0B",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "Cambria", "Times New Roman", "serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
      },
      borderRadius: {
        lg: "0.375rem",
        xl: "0.5rem",
      },
      boxShadow: {
        sm: "none",
      },
    },
  },
  plugins: [],
};

export default config;