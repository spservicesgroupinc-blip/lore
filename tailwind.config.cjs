const colors = require('tailwindcss/colors');

module.exports = {
  content: ['./index.html', './{App,index}.tsx', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        blue: {
          50: '#edf4ee', 100: '#e0ece2', 200: '#c9ddce', 300: '#a3c2ad', 400: '#749e85',
          500: '#4a7e63', 600: '#326449', 700: '#29543e', 800: '#244535', 900: '#20382d', 950: '#182b25',
        },
        slate: {
          ...colors.stone,
          50: '#f6f2e9', 100: '#eee9dd', 200: '#e2dbcd', 300: '#cdc4b3', 400: '#8e8a7c',
          500: '#666b61', 600: '#545c53', 700: '#404c43', 800: '#2c3a32', 900: '#202d26', 950: '#14221d',
        },
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
};
