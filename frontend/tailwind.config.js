/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./public/index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#f1f7f4',
          100: '#deeee6',
          500: '#1f6b4f',
          600: '#185a42',
          700: '#144936',
          800: '#103b2d',
          900: '#0d3025',
        },
        bronze: {
          100: '#f5ead8',
          500: '#ad7b3d',
          600: '#91632f',
        },
      },
      boxShadow: {
        soft: '0 10px 28px rgba(15, 23, 42, 0.06)',
        panel: '0 16px 38px rgba(15, 23, 42, 0.08)',
      },
      fontFamily: {
        sans: ['Tajawal', 'Segoe UI', 'Tahoma', 'Arial', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
