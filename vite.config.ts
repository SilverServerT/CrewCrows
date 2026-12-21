import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Relative base so the same build works on the web and loaded via
  // file:// inside the Electron desktop app.
  base: './',
})
