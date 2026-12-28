/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef4fb',
          100: '#d7e5f7',
          500: '#2563eb',
          600: '#1d4ed8',
          700: '#1e3a5f',
          800: '#152a45',
          900: '#0f1f35',
        },
      },
    },
  },
  plugins: [],
}
