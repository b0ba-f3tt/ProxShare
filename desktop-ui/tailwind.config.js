/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: '#F7F8FA',
        panel: '#FFFFFF',
        border: '#E5E7EB',
        textPrimary: '#0F172A',
        textSecondary: '#64748B',
        accent: '#1D4ED8',
        statusOnline: '#10B981',
        statusSyncing: '#F59E0B',
        statusOffline: '#EF4444',
      },
    },
  },
  plugins: [],
}
