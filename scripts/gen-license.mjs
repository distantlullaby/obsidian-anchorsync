/**
 * Local & VPS License Key Generator (ECDSA P-256 / ES256).
 *
 * Usage:
 *   1. Generate keypair once (saved in .license-keys/, gitignored):
 *      node scripts/gen-license.mjs --init
 *   2. Issue a signed Pro license token:
 *      node scripts/gen-license.mjs --email=user@example.com --days=0
 *      (--days=0 means lifetime; --days=365 means 1 year)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const keyDir = path.resolve(__dirname, "../.license-keys");
const privPath = path.join(keyDir, "private.jwk.json");
const pubPath = path.join(keyDir, "public.jwk.json");

function toBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function initKeys() {
  fs.mkdirSync(keyDir, { recursive: true });
  if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
    console.log("Keypair already exists at:", keyDir);
    console.log("Public JWK:\n", fs.readFileSync(pubPath, "utf8"));
    return;
  }
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const privJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  const pubJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  fs.writeFileSync(privPath, JSON.stringify(privJwk, null, 2));
  fs.writeFileSync(pubPath, JSON.stringify(pubJwk, null, 2));
  console.log("Generated new ECDSA P-256 keypair in:", keyDir);
  console.log("Public JWK (embed this in src/license.ts):\n", JSON.stringify(pubJwk));
}

async function issueToken(email, days, maxDevices) {
  if (!fs.existsSync(privPath)) {
    throw new Error("Private key not found. Run `node scripts/gen-license.mjs --init` first.");
  }
  const privJwk = JSON.parse(fs.readFileSync(privPath, "utf8"));
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    privJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const now = Date.now();
  const payload = {
    keyId: `PRO-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
    email,
    plan: "pro",
    issuedAt: now,
    expiresAt: days > 0 ? now + days * 86400 * 1000 : null,
    maxDevices,
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = toBase64Url(payloadBytes);
  const signingInput = new TextEncoder().encode(`SLU1.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    signingInput,
  );
  const token = `SLU1.${payloadB64}.${toBase64Url(new Uint8Array(sigBuf))}`;
  console.log("Payload:", JSON.stringify(payload, null, 2));
  console.log("\nSigned Pro License Token:\n");
  console.log(token);
}

const args = process.argv.slice(2);
if (args.includes("--init")) {
  await initKeys();
} else {
  const emailArg = args.find((a) => a.startsWith("--email="));
  const daysArg = args.find((a) => a.startsWith("--days="));
  const devArg = args.find((a) => a.startsWith("--devices="));
  const email = emailArg ? emailArg.slice("--email=".length) : "owner@local.dev";
  const days = daysArg ? Number(daysArg.slice("--days=".length)) : 0;
  const maxDevices = devArg ? Number(devArg.slice("--devices=".length)) : 5;
  await issueToken(email, days, maxDevices);
}
