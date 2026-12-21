#!/usr/bin/env node
/**
 * Generate a high-entropy invite token + SHA-256 hash for VITE_INVITE_HASHES.
 *
 * Usage:
 *   npm run invite
 *   npm run invite -- --origin https://crew.example.com
 *   npm run invite -- --count 3
 */

import { createHash, randomBytes } from 'node:crypto'

function parseArgs(argv) {
  const out = { origin: process.env.VITE_APP_ORIGIN || 'http://localhost:5173', count: 1 }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--origin' && argv[i + 1]) {
      out.origin = argv[++i].replace(/\/$/, '')
    } else if (arg === '--count' && argv[i + 1]) {
      out.count = Math.max(1, Number(argv[++i]) || 1)
    } else if (arg === '--help' || arg === '-h') {
      out.help = true
    }
  }
  return out
}

function token() {
  // 32 bytes → ~43 URL-safe chars
  return randomBytes(32).toString('base64url')
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

const opts = parseArgs(process.argv.slice(2))

if (opts.help) {
  console.log(`Generate Crew invite tokens

Usage:
  npm run invite
  npm run invite -- --origin https://your-app.example
  npm run invite -- --count 3

Add each printed hash to VITE_INVITE_HASHES (comma-separated).
Share the invite URL privately — treat it like a password.
`)
  process.exit(0)
}

const hashes = []
const invites = []

for (let i = 0; i < opts.count; i += 1) {
  const t = token()
  const h = hash(t)
  hashes.push(h)
  invites.push({
    token: t,
    hash: h,
    url: `${opts.origin}/#/i/${t}`,
  })
}

console.log('')
console.log('Add these hash(es) to VITE_INVITE_HASHES (comma-separated):')
console.log(hashes.join(','))
console.log('')
for (const invite of invites) {
  console.log('— Invite —')
  console.log(`URL:   ${invite.url}`)
  console.log(`Token: ${invite.token}`)
  console.log(`Hash:  ${invite.hash}`)
  console.log('')
}
console.log('Revoke by removing the hash from VITE_INVITE_HASHES and redeploying.')
console.log('')
