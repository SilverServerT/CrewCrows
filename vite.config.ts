import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

function crewCsp(): Plugin {
  let dev = false
  return {
    name: 'crew-csp',
    configResolved(config) {
      dev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      const scriptSrc = dev
        ? "script-src 'self' 'unsafe-inline'"
        : "script-src 'self'"
      const connectSrc = dev
        ? "connect-src 'self' crew-image: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:* https: wss:"
        : "connect-src 'self' crew-image: http://127.0.0.1:* http://localhost:* https: wss:"
      const csp = [
        "default-src 'self'",
        scriptSrc,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: crew-image: https://raw.githubusercontent.com",
        "font-src 'self' data:",
        "media-src 'self' blob: data:",
        // VDO stage guests + CodePanel's sandboxed preview/hotload iframes
        // (user's own dev server on http(s), and loopback hotload server).
        "frame-src https://vdo.ninja http: https:",
        connectSrc,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: csp,
            },
            injectTo: 'head-prepend',
          },
        ],
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), crewCsp()],
  // Relative base so the same build works on the web and loaded via
  // file:// inside the Electron desktop app.
  base: './',
})
