#!/usr/bin/env node
/**
 * Print the SHA-256 hex hash of a guest password for VITE_GUEST_PASSWORD_HASH.
 *
 * Usage:
 *   CREW_GUEST_PASSWORD='...' npm run passwordhash
 *   npm run passwordhash -- <password>   (visible in shell history — prefer env)
 *
 * The hash ships in the client bundle: use a long random passphrase.
 */
import { createHash } from "node:crypto";

const password = process.env.CREW_GUEST_PASSWORD || process.argv[2] || "";
if (!password) {
  console.error(
    "Usage: CREW_GUEST_PASSWORD='...' npm run passwordhash\n       npm run passwordhash -- <password>",
  );
  process.exit(1);
}

const hash = createHash("sha256").update(password).digest("hex");
console.log(hash);
console.log("");
console.log("Set in .env.local:  VITE_GUEST_PASSWORD_HASH=" + hash);
console.log("Then rebuild (npm run build / dist) — weak passwords can be brute-forced offline from the bundle hash.");
