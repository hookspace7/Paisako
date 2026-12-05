/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ["Outfit", "sans-serif"],
        mono: ["JetBrains Mono", "monospace"],
        sans: ["Outfit", "system-ui", "sans-serif"],
      },
      colors: {
        accent: {
          DEFAULT: "#00734b",
          dim: "#0b4732",
          glow: "rgba(20, 96, 68, 0.2)",
        },
        surface: {
          50: "#f8fafc",
          100: "#f1f5f9",
          200: "#e2e8f0",
          800: "#1e293b",
          900: "#0f172a",
        },
      },
      borderRadius: {
        "2xl": "1rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        glow: "0 0 40px rgba(6, 182, 212, 0.15)",
      },
    },
  },
  plugins: [],
}
