var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => SmartLinkUpdaterPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian2 = require("obsidian");

// src/license.ts
var DEFAULT_LICENSE_PUBLIC_JWK = {
  key_ops: ["verify"],
  ext: true,
  kty: "EC",
  x: "lftErgY2KadifDHXtkmDqGk3s_Ae9LYcAdiIVkH3GWM",
  y: "MaE5Frs9cLg-l1UJkNWuV6qJyndUQZmcGwuzPGRI_Zw",
  crv: "P-256"
};
function fromBase64Url(input) {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - input.length % 4) % 4);
  if (typeof atob === "function") {
    const binary = atob(padded);
    const buf2 = new ArrayBuffer(binary.length);
    const bytes2 = new Uint8Array(buf2);
    for (let i = 0; i < binary.length; i++) {
      bytes2[i] = binary.charCodeAt(i);
    }
    return bytes2;
  }
  const nodeBuf = Buffer.from(padded, "base64");
  const buf = new ArrayBuffer(nodeBuf.length);
  const bytes = new Uint8Array(buf);
  bytes.set(nodeBuf);
  return bytes;
}
async function verifyLicenseToken(token, publicJwk = DEFAULT_LICENSE_PUBLIC_JWK, now = Date.now()) {
  const trimmed = (token ?? "").trim();
  if (!trimmed) {
    return { valid: false, tier: "free" };
  }
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== "SLU1") {
    return { valid: false, tier: "free", error: "\u6FC0\u6D3B\u7801\u683C\u5F0F\u4E0D\u6B63\u786E\uFF08\u5E94\u4EE5 SLU1. \u5F00\u5934\uFF09" };
  }
  try {
    const payloadBytes = fromBase64Url(parts[1]);
    const sigBytes = fromBase64Url(parts[2]);
    const cryptoSubtle = globalThis.crypto?.subtle;
    if (!cryptoSubtle) {
      return { valid: false, tier: "free", error: "\u5F53\u524D\u8FD0\u884C\u73AF\u5883\u4E0D\u652F\u6301 WebCrypto \u9A8C\u7B7E" };
    }
    const publicKey = await cryptoSubtle.importKey(
      "jwk",
      publicJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const signingInput = new TextEncoder().encode(`SLU1.${parts[1]}`);
    const ok = await cryptoSubtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      sigBytes,
      signingInput
    );
    if (!ok) {
      return { valid: false, tier: "free", error: "\u6FC0\u6D3B\u7801\u7B7E\u540D\u6821\u9A8C\u5931\u8D25" };
    }
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!payload || payload.plan !== "pro" || !payload.keyId) {
      return { valid: false, tier: "free", error: "\u6FC0\u6D3B\u7801\u5185\u5BB9\u65E0\u6548" };
    }
    if (payload.expiresAt !== null && typeof payload.expiresAt === "number" && payload.expiresAt < now) {
      return { valid: false, tier: "free", error: "\u6FC0\u6D3B\u7801\u5DF2\u8FC7\u671F", payload };
    }
    return {
      valid: true,
      tier: "pro",
      payload
    };
  } catch (err) {
    return {
      valid: false,
      tier: "free",
      error: err instanceof Error ? err.message : "\u6FC0\u6D3B\u7801\u89E3\u6790\u5931\u8D25"
    };
  }
}
async function activateLicense(inputKey, apiUrl, deviceId, publicJwk = DEFAULT_LICENSE_PUBLIC_JWK) {
  const trimmed = inputKey.trim();
  if (trimmed.startsWith("SLU1.")) {
    const result = await verifyLicenseToken(trimmed, publicJwk);
    return { token: result.valid ? trimmed : "", result };
  }
  const cleanApi = apiUrl.trim().replace(/\/+$/, "");
  if (!cleanApi) {
    return {
      token: "",
      result: {
        valid: false,
        tier: "free",
        error: "\u8BF7\u8F93\u5165\u4EE5 SLU1. \u5F00\u5934\u7684\u79BB\u7EBF\u7B7E\u540D\u6FC0\u6D3B\u7801\uFF0C\u6216\u5148\u914D\u7F6E\u6388\u6743\u9A8C\u8BC1\u670D\u52A1\u5668\u5730\u5740"
      }
    };
  }
  try {
    const resp = await fetch(`${cleanApi}/api/license/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ licenseKey: trimmed, deviceId })
    });
    const data = await resp.json();
    if (!resp.ok || !data.token) {
      return {
        token: "",
        result: {
          valid: false,
          tier: "free",
          error: data.error ?? `\u670D\u52A1\u5668\u8FD4\u56DE\u9519\u8BEF (${resp.status})`
        }
      };
    }
    const result = await verifyLicenseToken(data.token, publicJwk);
    return { token: result.valid ? data.token : "", result };
  } catch (err) {
    return {
      token: "",
      result: {
        valid: false,
        tier: "free",
        error: err instanceof Error ? err.message : "\u8FDE\u63A5\u6388\u6743\u670D\u52A1\u5668\u5931\u8D25"
      }
    };
  }
}
function getFeatureFlags(tier) {
  if (tier === "pro") {
    return {
      tier: "pro",
      markdownLinks: true,
      yamlFrontmatter: true,
      canvasFiles: true,
      mediumConfidencePrompt: true,
      vaultHealthCenter: true,
      maxUndoHistory: 20
    };
  }
  return {
    tier: "free",
    markdownLinks: false,
    yamlFrontmatter: false,
    canvasFiles: false,
    mediumConfidencePrompt: false,
    vaultHealthCenter: false,
    maxUndoHistory: 1
  };
}

// src/parser.ts
function normalizeHeadingText(heading) {
  return heading.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
}
function normalizeBodyText(value) {
  return value.replace(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/gm, "").replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim();
}
function computeTextSimilarity(a, b) {
  const normA = normalizeBodyText(a).toLocaleLowerCase();
  const normB = normalizeBodyText(b).toLocaleLowerCase();
  if (!normA && !normB)
    return 1;
  if (!normA || !normB)
    return 0;
  if (normA === normB)
    return 1;
  if (normA.length < 2 || normB.length < 2) {
    return normA === normB ? 1 : 0;
  }
  const bigramsA = /* @__PURE__ */ new Map();
  for (let i = 0; i < normA.length - 1; i++) {
    const gram = normA.slice(i, i + 2);
    bigramsA.set(gram, (bigramsA.get(gram) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < normB.length - 1; i++) {
    const gram = normB.slice(i, i + 2);
    const count = bigramsA.get(gram) ?? 0;
    if (count > 0) {
      intersection++;
      bigramsA.set(gram, count - 1);
    }
  }
  const totalBigrams = normA.length - 1 + (normB.length - 1);
  return 2 * intersection / totalBigrams;
}
function computeLineMasks(lines) {
  const masks = [];
  let inFrontmatter = false;
  let frontmatterClosed = false;
  let frontmatterEndLine = -1;
  let fenceChar = null;
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      masks.push({ inFrontmatter: true, inCodeFence: false });
      continue;
    }
    if (inFrontmatter) {
      masks.push({ inFrontmatter: true, inCodeFence: false });
      const trimmed = line.trim();
      if (trimmed === "---" || trimmed === "...") {
        inFrontmatter = false;
        frontmatterClosed = true;
        frontmatterEndLine = i;
      }
      continue;
    }
    if (!frontmatterClosed && i === 0) {
      frontmatterClosed = true;
    }
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const char = marker[0];
      const len = marker.length;
      if (fenceChar === null) {
        fenceChar = char;
        fenceLen = len;
        masks.push({ inFrontmatter: false, inCodeFence: true });
        continue;
      } else if (fenceChar === char && len >= fenceLen && fenceMatch[2].trim() === "") {
        masks.push({ inFrontmatter: false, inCodeFence: true });
        fenceChar = null;
        fenceLen = 0;
        continue;
      }
    }
    masks.push({ inFrontmatter: false, inCodeFence: fenceChar !== null });
  }
  return { masks, frontmatterEndLine };
}
var MAX_SNIPPET_LEN = 400;
function hashNormalizedBody(text) {
  if (!text)
    return "";
  let h1 = 2166136261;
  let h2 = 16777619;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 16777619);
    h2 ^= code + (i & 255);
    h2 = Math.imul(h2, 2246822507);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
function createSnapshot(content, path, referencedPaths = []) {
  const lines = content.split(/\r?\n/);
  const { masks } = computeLineMasks(lines);
  const rawHeadings = [];
  const stack = [];
  for (let i = 0; i < lines.length; i++) {
    if (masks[i].inFrontmatter || masks[i].inCodeFence)
      continue;
    const match = lines[i].match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!match)
      continue;
    const level = match[1].length;
    const label = match[2].trim();
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    stack.push({ level, label });
    rawHeadings.push({
      line: i,
      level,
      label,
      headingPath: stack.map((item) => item.label)
    });
  }
  const headings = [];
  for (let i = 0; i < rawHeadings.length; i++) {
    const current = rawHeadings[i];
    const nextAnyLine = i + 1 < rawHeadings.length ? rawHeadings[i + 1].line : lines.length;
    let subtreeEndLine = lines.length;
    for (let j = i + 1; j < rawHeadings.length; j++) {
      if (rawHeadings[j].level <= current.level) {
        subtreeEndLine = rawHeadings[j].line;
        break;
      }
    }
    const fullBody = normalizeBodyText(lines.slice(current.line + 1, subtreeEndLine).join("\n"));
    const bodyHash = hashNormalizedBody(fullBody);
    const bodySignature = fullBody.slice(0, MAX_SNIPPET_LEN);
    headings.push({
      kind: "heading",
      path,
      label: current.label,
      level: current.level,
      headingPath: current.headingPath,
      bodyHash,
      bodyLength: fullBody.length,
      bodySignature,
      identity: `${current.level}\0${current.headingPath.join("")}\0${bodyHash}\0${fullBody.length}`,
      lineNumber: current.line + 1
    });
  }
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (masks[i].inFrontmatter || masks[i].inCodeFence)
      continue;
    const line = lines[i];
    const match = line.match(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/);
    if (!match)
      continue;
    const blockId = match[1];
    let blockText = line.slice(0, match.index).trim();
    if (!blockText) {
      let prior = i - 1;
      while (prior >= 0 && !lines[prior].trim())
        prior--;
      if (prior >= 0) {
        if (masks[prior].inCodeFence) {
          const collected = [];
          for (let j = prior; j >= 0 && masks[j].inCodeFence; j--) {
            collected.unshift(lines[j]);
          }
          blockText = collected.join("\n");
        } else if (!/^\s{0,3}#{1,6}\s/.test(lines[prior])) {
          const collected = [lines[prior].trim()];
          for (let j = prior - 1; j >= 0 && lines[j].trim() && !masks[j].inFrontmatter && !masks[j].inCodeFence; j--) {
            if (/^\s{0,3}#{1,6}\s/.test(lines[j]))
              break;
            collected.unshift(lines[j].trim());
          }
          blockText = collected.join("\n");
        }
      }
    }
    const normalizedBlock = normalizeBodyText(blockText);
    const bodyHash = hashNormalizedBody(normalizedBlock);
    blocks.push({
      kind: "block",
      path,
      label: blockId,
      blockId,
      bodyHash,
      bodyLength: normalizedBlock.length,
      bodySignature: normalizedBlock.slice(0, MAX_SNIPPET_LEN),
      identity: `${blockId}\0${bodyHash}`,
      lineNumber: i + 1
    });
  }
  return { path, headings, blocks, referencedPaths };
}

// src/matcher.ts
function subtractTargets(source, other, key) {
  const available = /* @__PURE__ */ new Map();
  for (const target of other) {
    const k = key(target);
    available.set(k, (available.get(k) ?? 0) + 1);
  }
  const result = [];
  for (const target of source) {
    const k = key(target);
    const count = available.get(k) ?? 0;
    if (count > 0) {
      available.set(k, count - 1);
    } else {
      result.push(target);
    }
  }
  return result;
}
function sameHeadingLabel(a, b) {
  const la = a.trim().toLocaleLowerCase();
  const lb = b.trim().toLocaleLowerCase();
  if (la === lb)
    return true;
  return normalizeHeadingText(a).toLocaleLowerCase() === normalizeHeadingText(b).toLocaleLowerCase();
}
function sameHeadingPath(a, b) {
  const pa = a ?? [];
  const pb = b ?? [];
  if (pa.length !== pb.length)
    return false;
  return pa.every((item, idx) => sameHeadingLabel(item, pb[idx]));
}
function sameExactBody(a, b) {
  return a.bodyLength === b.bodyLength && a.bodyHash === b.bodyHash;
}
function isDescendantOf(child, parent) {
  if (!child.headingPath || !parent.headingPath)
    return false;
  if (child.headingPath.length <= parent.headingPath.length)
    return false;
  return parent.headingPath.every((p, idx) => sameHeadingLabel(p, child.headingPath[idx]));
}
function diffSnapshots(prior, next) {
  let removedHeadings = subtractTargets(prior.headings, next.headings, (t) => t.identity);
  let addedHeadings = subtractTargets(next.headings, prior.headings, (t) => t.identity);
  const consumedAdded = /* @__PURE__ */ new Set();
  const keptRemoved = [];
  for (const rem of removedHeadings) {
    const matchIdx = addedHeadings.findIndex(
      (add, idx) => !consumedAdded.has(idx) && rem.level === add.level && sameHeadingLabel(rem.label, add.label) && sameHeadingPath(rem.headingPath, add.headingPath)
    );
    if (matchIdx >= 0) {
      consumedAdded.add(matchIdx);
    } else {
      keptRemoved.push(rem);
    }
  }
  removedHeadings = keptRemoved;
  addedHeadings = addedHeadings.filter((_, idx) => !consumedAdded.has(idx));
  const priorBlockIds = /* @__PURE__ */ new Map();
  for (const b of prior.blocks) {
    const id = b.blockId ?? b.label;
    const list = priorBlockIds.get(id) ?? [];
    list.push(b);
    priorBlockIds.set(id, list);
  }
  const nextBlockIds = /* @__PURE__ */ new Map();
  for (const b of next.blocks) {
    const id = b.blockId ?? b.label;
    const list = nextBlockIds.get(id) ?? [];
    list.push(b);
    nextBlockIds.set(id, list);
  }
  const removedBlocks = [];
  const addedBlocks = [];
  for (const [id, list] of priorBlockIds.entries()) {
    const nextCount = nextBlockIds.get(id)?.length ?? 0;
    if (list.length > nextCount) {
      removedBlocks.push(...list.slice(0, list.length - nextCount));
    }
  }
  for (const [id, list] of nextBlockIds.entries()) {
    const priorCount = priorBlockIds.get(id)?.length ?? 0;
    if (list.length > priorCount) {
      addedBlocks.push(...list.slice(0, list.length - priorCount));
    }
  }
  return { removedHeadings, addedHeadings, removedBlocks, addedBlocks };
}
function targetStillExistsInFile(target, currentSnapshot) {
  if (!currentSnapshot)
    return false;
  if (target.kind === "block") {
    return currentSnapshot.blocks.some((b) => b.label === target.label);
  }
  return currentSnapshot.headings.some(
    (h) => sameHeadingLabel(h.label, target.label) && sameHeadingPath(h.headingPath, target.headingPath)
  );
}
function matchMigrations(removedQueue, addedQueue, settings, getSnapshot) {
  const usedRemoved = /* @__PURE__ */ new Set();
  const usedAdded = /* @__PURE__ */ new Set();
  const results = [];
  const accept = (rem, add, migration) => {
    usedRemoved.add(rem);
    usedAdded.add(add);
    results.push({ migration, removedItem: rem, addedItem: add });
  };
  const remBlocks = () => removedQueue.filter((q) => !usedRemoved.has(q) && q.target.kind === "block");
  const addBlocks = () => addedQueue.filter((q) => !usedAdded.has(q) && q.target.kind === "block");
  const blockIds = new Set(remBlocks().map((q) => q.target.label));
  for (const blockId of blockIds) {
    const rems = remBlocks().filter((q) => q.target.label === blockId);
    const adds = addBlocks().filter((q) => q.target.label === blockId);
    if (rems.length !== 1 || adds.length !== 1)
      continue;
    const rem = rems[0];
    const add = adds[0];
    if (rem.target.path === add.target.path)
      continue;
    if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path)))
      continue;
    const sim = computeTextSimilarity(rem.target.bodySignature, add.target.bodySignature);
    const isHigh = rem.target.bodyLength === 0 && add.target.bodyLength === 0 || sameExactBody(rem.target, add.target) || sim >= 0.4;
    accept(rem, add, {
      kind: "block",
      confidence: isHigh ? "high" : "medium",
      reason: isHigh ? `\u5757 ID ^${blockId} \u8DE8\u6587\u4EF6\u8FC1\u79FB` : `\u5757 ID ^${blockId} \u8DE8\u6587\u4EF6\u8FC1\u79FB\u4F46\u6B63\u6587\u53D8\u5316\u8F83\u5927\uFF08\u76F8\u4F3C\u5EA6 ${Math.round(sim * 100)}%\uFF09`,
      oldPath: rem.target.path,
      newPath: add.target.path,
      oldLabel: rem.target.label,
      newLabel: add.target.label
    });
  }
  for (const rem of remBlocks()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength === 0)
      continue;
    const sameFileRems = remBlocks().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target)
    );
    const sameFileAdds = addBlocks().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target)
    );
    if (sameFileRems.length === 1 && sameFileAdds.length === 1) {
      const add = sameFileAdds[0];
      if (rem.target.label !== add.target.label) {
        accept(rem, add, {
          kind: "block",
          confidence: "high",
          reason: `\u540C\u6587\u4EF6\u5757 ID \u91CD\u547D\u540D\uFF08^${rem.target.label} \u2192 ^${add.target.label}\uFF09`,
          oldPath: rem.target.path,
          newPath: add.target.path,
          oldLabel: rem.target.label,
          newLabel: add.target.label
        });
      }
    }
  }
  const remHeadings = () => removedQueue.filter((q) => !usedRemoved.has(q) && q.target.kind === "heading");
  const addHeadings = () => addedQueue.filter((q) => !usedAdded.has(q) && q.target.kind === "heading");
  const exactCrossMatches = [];
  for (const rem of remHeadings()) {
    if (rem.target.bodyLength === 0)
      continue;
    const normLabel = normalizeHeadingText(rem.target.label).toLocaleLowerCase();
    const matchingRems = remHeadings().filter(
      (q) => normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel && sameExactBody(q.target, rem.target)
    );
    const matchingAdds = addHeadings().filter(
      (q) => q.target.path !== rem.target.path && normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel && sameExactBody(q.target, rem.target)
    );
    if (matchingRems.length === 1 && matchingAdds.length === 1) {
      const add = matchingAdds[0];
      if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path)))
        continue;
      accept(rem, add, {
        kind: "heading",
        confidence: "high",
        reason: "\u8DE8\u6587\u4EF6\u526A\u5207\u8FC1\u79FB\uFF08\u6807\u9898\u4E0E\u6B63\u6587\u5B8C\u5168\u4E00\u81F4\uFF09",
        oldPath: rem.target.path,
        newPath: add.target.path,
        oldLabel: rem.target.label,
        newLabel: add.target.label,
        oldHeadingPath: rem.target.headingPath,
        newHeadingPath: add.target.headingPath
      });
      exactCrossMatches.push({ rem, add });
    }
  }
  for (const parent of exactCrossMatches) {
    const childRems = remHeadings().filter(
      (q) => q.target.path === parent.rem.target.path && isDescendantOf(q.target, parent.rem.target)
    );
    const childAdds = addHeadings().filter(
      (q) => q.target.path === parent.add.target.path && isDescendantOf(q.target, parent.add.target)
    );
    for (const cRem of childRems) {
      if (usedRemoved.has(cRem))
        continue;
      const matches = childAdds.filter(
        (cAdd) => !usedAdded.has(cAdd) && sameHeadingLabel(cRem.target.label, cAdd.target.label) && sameExactBody(cRem.target, cAdd.target)
      );
      if (matches.length === 1) {
        accept(cRem, matches[0], {
          kind: "heading",
          confidence: "high",
          reason: `\u968F\u7236\u6807\u9898\u300C${parent.rem.target.label}\u300D\u4E00\u5E76\u8FC1\u79FB`,
          oldPath: cRem.target.path,
          newPath: matches[0].target.path,
          oldLabel: cRem.target.label,
          newLabel: matches[0].target.label,
          oldHeadingPath: cRem.target.headingPath,
          newHeadingPath: matches[0].target.headingPath
        });
      }
    }
  }
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength === 0)
      continue;
    const sameRems = remHeadings().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target)
    );
    const sameAdds = addHeadings().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target)
    );
    if (sameRems.length === 1 && sameAdds.length === 1) {
      const add = sameAdds[0];
      const labelChanged = !sameHeadingLabel(rem.target.label, add.target.label);
      const pathChanged = !sameHeadingPath(rem.target.headingPath, add.target.headingPath);
      if (labelChanged || pathChanged) {
        accept(rem, add, {
          kind: "heading",
          confidence: "high",
          reason: labelChanged ? "\u540C\u6587\u4EF6\u6807\u9898\u91CD\u547D\u540D" : "\u540C\u6587\u4EF6\u6807\u9898\u5C42\u7EA7\u4F4D\u7F6E\u53D8\u66F4",
          oldPath: rem.target.path,
          newPath: add.target.path,
          oldLabel: rem.target.label,
          newLabel: add.target.label,
          oldHeadingPath: rem.target.headingPath,
          newHeadingPath: add.target.headingPath
        });
      }
    }
  }
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength < 16)
      continue;
    if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path)))
      continue;
    const sameBodyRems = remHeadings().filter(
      (q) => sameExactBody(q.target, rem.target)
    );
    const sameBodyAdds = addHeadings().filter(
      (q) => q.target.path !== rem.target.path && sameExactBody(q.target, rem.target)
    );
    if (sameBodyRems.length === 1 && sameBodyAdds.length === 1) {
      const add = sameBodyAdds[0];
      accept(rem, add, {
        kind: "heading",
        confidence: "high",
        reason: "\u8DE8\u6587\u4EF6\u8FC1\u79FB\u5E76\u6539\u540D\uFF08\u6B63\u6587\u5185\u5BB9\u5B8C\u5168\u4E00\u81F4\uFF09",
        oldPath: rem.target.path,
        newPath: add.target.path,
        oldLabel: rem.target.label,
        newLabel: add.target.label,
        oldHeadingPath: rem.target.headingPath,
        newHeadingPath: add.target.headingPath
      });
    }
  }
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength !== 0)
      continue;
    if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path)))
      continue;
    const normLabel = normalizeHeadingText(rem.target.label).toLocaleLowerCase();
    const matchingRems = remHeadings().filter(
      (q) => q.target.bodyLength === 0 && normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel
    );
    const matchingAdds = addHeadings().filter(
      (q) => q.target.path !== rem.target.path && q.target.bodyLength === 0 && normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel
    );
    if (matchingRems.length === 1 && matchingAdds.length === 1) {
      const add = matchingAdds[0];
      accept(rem, add, {
        kind: "heading",
        confidence: "medium",
        reason: "\u7A7A\u6B63\u6587\u6807\u9898\u8DE8\u6587\u4EF6\u5339\u914D\uFF08\u9700\u786E\u8BA4\u907F\u514D\u540C\u540D\u8BEF\u6539\uFF09",
        oldPath: rem.target.path,
        newPath: add.target.path,
        oldLabel: rem.target.label,
        newLabel: add.target.label,
        oldHeadingPath: rem.target.headingPath,
        newHeadingPath: add.target.headingPath
      });
    }
  }
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || !rem.target.bodySignature)
      continue;
    const isSameFileOnly = addHeadings().some((a) => a.target.path === rem.target.path);
    const candidates = [];
    for (const add2 of addHeadings()) {
      if (usedAdded.has(add2) || !add2.target.bodySignature)
        continue;
      if (rem.target.path !== add2.target.path && targetStillExistsInFile(rem.target, getSnapshot(rem.target.path))) {
        continue;
      }
      const bodySim = computeTextSimilarity(rem.target.bodySignature, add2.target.bodySignature);
      if (bodySim < settings.similarityThreshold)
        continue;
      const labelMatch = sameHeadingLabel(rem.target.label, add2.target.label);
      const labelSim = labelMatch ? 1 : computeTextSimilarity(rem.target.label, add2.target.label);
      if (rem.target.path === add2.target.path) {
        if (!labelMatch || !sameHeadingPath(rem.target.headingPath, add2.target.headingPath)) {
          candidates.push({ add: add2, score: bodySim * 0.8 + labelSim * 0.2, bodySim });
        }
      } else {
        if (labelMatch || rem.target.bodySignature.length >= 10 && labelSim >= 0.35) {
          candidates.push({ add: add2, score: bodySim * 0.7 + labelSim * 0.3, bodySim });
        }
      }
    }
    if (candidates.length === 0)
      continue;
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (candidates.length > 1 && best.score - candidates[1].score < 0.08)
      continue;
    const add = best.add;
    const pct = Math.round(best.bodySim * 100);
    const sameFile = rem.target.path === add.target.path;
    accept(rem, add, {
      kind: "heading",
      confidence: "medium",
      reason: sameFile ? `\u540C\u6587\u4EF6\u7591\u4F3C\u6807\u9898\u6539\u540D\u4E14\u6B63\u6587\u5FAE\u8C03\uFF08\u6B63\u6587\u76F8\u4F3C\u5EA6 ${pct}%\uFF09` : `\u8DE8\u6587\u4EF6\u7591\u4F3C\u8FC1\u79FB\u5E76\u6709\u5FAE\u8C03\uFF08\u6B63\u6587\u76F8\u4F3C\u5EA6 ${pct}%\uFF09`,
      oldPath: rem.target.path,
      newPath: add.target.path,
      oldLabel: rem.target.label,
      newLabel: add.target.label,
      oldHeadingPath: rem.target.headingPath,
      newHeadingPath: add.target.headingPath
    });
  }
  return results;
}

// src/rewriter.ts
function findProtectedCodeSpans(content) {
  const lines = content.split(/\r?\n/);
  const { masks, frontmatterEndLine } = computeLineMasks(lines);
  const lineStarts = [];
  let cursor = 0;
  for (let i2 = 0; i2 < lines.length; i2++) {
    lineStarts.push(cursor);
    cursor += lines[i2].length;
    if (cursor < content.length && content[cursor] === "\r")
      cursor++;
    if (cursor < content.length && content[cursor] === "\n")
      cursor++;
  }
  const codeSpans = [];
  let frontmatterSpan = null;
  if (frontmatterEndLine >= 0) {
    const endLineEnd = lineStarts[frontmatterEndLine] + lines[frontmatterEndLine].length;
    frontmatterSpan = { start: 0, end: endLineEnd };
  }
  let fenceStart = -1;
  for (let i2 = 0; i2 < lines.length; i2++) {
    if (masks[i2].inCodeFence && fenceStart === -1) {
      fenceStart = lineStarts[i2];
    } else if (!masks[i2].inCodeFence && fenceStart !== -1) {
      const prevEnd = lineStarts[i2 - 1] + lines[i2 - 1].length;
      codeSpans.push({ start: fenceStart, end: prevEnd });
      fenceStart = -1;
    }
  }
  if (fenceStart !== -1) {
    codeSpans.push({ start: fenceStart, end: content.length });
  }
  let i = frontmatterSpan ? frontmatterSpan.end : 0;
  while (i < content.length) {
    const insideFence = codeSpans.some((s) => i >= s.start && i <= s.end);
    if (insideFence) {
      const hit = codeSpans.find((s) => i >= s.start && i <= s.end);
      i = hit.end + 1;
      continue;
    }
    if (content[i] === "`" && (i === 0 || content[i - 1] !== "\\")) {
      let tickCount = 1;
      while (i + tickCount < content.length && content[i + tickCount] === "`") {
        tickCount++;
      }
      let j = i + tickCount;
      let foundEnd = -1;
      while (j < content.length) {
        if (content[j] === "`") {
          let closeCount = 1;
          while (j + closeCount < content.length && content[j + closeCount] === "`") {
            closeCount++;
          }
          if (closeCount === tickCount) {
            foundEnd = j + closeCount;
            break;
          }
          j += closeCount;
        } else {
          j++;
        }
      }
      if (foundEnd !== -1) {
        codeSpans.push({ start: i, end: foundEnd });
        i = foundEnd;
        continue;
      }
      i += tickCount;
      continue;
    }
    i++;
  }
  codeSpans.sort((a, b) => a.start - b.start);
  return { codeSpans, frontmatterSpan };
}
function isInsideSpans(index, spans) {
  for (const s of spans) {
    if (index >= s.start && index < s.end)
      return true;
    if (s.start > index)
      break;
  }
  return false;
}
function getLineNumberAt(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content[i] === "\n")
      line++;
  }
  return line;
}
function rewriteMarkdownDocument(content, migration, ctx) {
  const { codeSpans, frontmatterSpan } = findProtectedCodeSpans(content);
  const details = [];
  let bodyStart = 0;
  let updatedFrontmatter = "";
  if (frontmatterSpan) {
    const rawFm = content.slice(0, frontmatterSpan.end);
    bodyStart = frontmatterSpan.end;
    if (ctx.settings.includeYamlFrontmatter) {
      const fmResult = rewriteYamlFrontmatter(rawFm, migration, ctx);
      updatedFrontmatter = fmResult.content;
      details.push(...fmResult.details);
    } else {
      updatedFrontmatter = rawFm;
    }
  }
  const body = content.slice(bodyStart);
  const bodyProtected = codeSpans.filter((s) => s.end > bodyStart).map((s) => ({
    start: Math.max(0, s.start - bodyStart),
    end: Math.max(0, s.end - bodyStart)
  }));
  const lineOffset = frontmatterSpan ? getLineNumberAt(content, bodyStart) - 1 : 0;
  const wikiResult = rewriteWikiInBody(body, bodyProtected, migration, ctx, lineOffset);
  details.push(...wikiResult.details);
  if (!ctx.settings.includeMarkdownLinks) {
    return {
      content: updatedFrontmatter + wikiResult.content,
      count: details.length,
      details
    };
  }
  const refreshedSpansAfterWiki = shiftProtectedAfterRewrites(wikiResult.content, bodyStart === 0 ? true : false);
  const mdInlineResult = rewriteMarkdownInlineInBody(
    wikiResult.content,
    refreshedSpansAfterWiki,
    migration,
    ctx,
    lineOffset
  );
  const refreshedSpansAfterInline = shiftProtectedAfterRewrites(mdInlineResult.content, bodyStart === 0 ? true : false);
  const mdRefResult = rewriteMarkdownRefDefinitions(
    mdInlineResult.content,
    refreshedSpansAfterInline,
    migration,
    ctx,
    lineOffset
  );
  details.push(...mdInlineResult.details, ...mdRefResult.details);
  return {
    content: updatedFrontmatter + mdRefResult.content,
    count: details.length,
    details
  };
}
function shiftProtectedAfterRewrites(body, hasPossibleFrontmatter) {
  if (!hasPossibleFrontmatter) {
    return findProtectedCodeSpans(`
${body}`).codeSpans.map((s) => ({
      start: Math.max(0, s.start - 1),
      end: Math.max(0, s.end - 1)
    }));
  }
  return findProtectedCodeSpans(body).codeSpans;
}
function rewriteYamlFrontmatter(frontmatter, migration, ctx) {
  const details = [];
  const lines = frontmatter.split(/\r?\n/);
  const lineEnding = frontmatter.includes("\r\n") ? "\r\n" : "\n";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 || line.trim() === "---" || line.trim() === "...")
      continue;
    if (/^\s*#/.test(line))
      continue;
    let updatedLine = line;
    updatedLine = updatedLine.replace(
      /(!?\[\[)([^\]]+)(\]\])/g,
      (whole, open, inner, close) => {
        const pipe = inner.indexOf("|");
        const escapedPipe = pipe > 0 && inner[pipe - 1] === "\\";
        const destEnd = pipe < 0 ? inner.length : escapedPipe ? pipe - 1 : pipe;
        const dest = inner.slice(0, destEnd);
        const rewritten = rewriteDestination(dest.trim(), ctx, migration, false, false);
        if (!rewritten)
          return whole;
        const spacing = dest.startsWith(" ") ? " " : "";
        const aliasPart = pipe < 0 ? "" : inner.slice(destEnd);
        const nextWhole = `${open}${spacing}${rewritten}${aliasPart}${close}`;
        details.push({
          sourceFile: ctx.sourcePath,
          lineNumber: i + 1,
          linkKind: "yaml-wiki",
          oldRaw: whole,
          newRaw: nextWhole
        });
        return nextWhole;
      }
    );
    updatedLine = updatedLine.replace(
      /("[^"\n]*"|'[^'\n]*')/g,
      (quoted) => {
        const quoteChar = quoted[0];
        const innerVal = quoted.slice(1, -1);
        const replaced = innerVal.replace(
          /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?(\))/g,
          (whole, open, wrappedDest, title, close) => {
            const wrapped = wrappedDest.startsWith("<") && wrappedDest.endsWith(">");
            const dest = wrapped ? wrappedDest.slice(1, -1) : wrappedDest;
            const rewritten = rewriteDestination(dest, ctx, migration, true, false);
            if (!rewritten)
              return whole;
            const nextWhole = `${open}${wrapped ? `<${rewritten}>` : rewritten}${title ?? ""}${close}`;
            details.push({
              sourceFile: ctx.sourcePath,
              lineNumber: i + 1,
              linkKind: "yaml-markdown",
              oldRaw: whole,
              newRaw: nextWhole
            });
            return nextWhole;
          }
        );
        return `${quoteChar}${replaced}${quoteChar}`;
      }
    );
    lines[i] = updatedLine;
  }
  return {
    content: lines.join(lineEnding),
    count: details.length,
    details
  };
}
function rewriteWikiInBody(body, protectedSpans, migration, ctx, lineOffset) {
  const details = [];
  const regex = /(!?\[\[)([^\]]+)(\]\])/g;
  const content = body.replace(
    regex,
    (whole, open, inner, close, offset) => {
      if (isInsideSpans(offset, protectedSpans))
        return whole;
      if (offset > 0 && body[offset - 1] === "\\")
        return whole;
      const pipe = inner.indexOf("|");
      const escapedPipe = pipe > 0 && inner[pipe - 1] === "\\";
      const destEnd = pipe < 0 ? inner.length : escapedPipe ? pipe - 1 : pipe;
      const destination = inner.slice(0, destEnd);
      const updated = rewriteDestination(destination.trim(), ctx, migration, false, false);
      if (!updated)
        return whole;
      const spacing = destination.startsWith(" ") ? " " : "";
      const aliasPart = pipe < 0 ? "" : inner.slice(destEnd);
      const nextWhole = `${open}${spacing}${updated}${aliasPart}${close}`;
      details.push({
        sourceFile: ctx.sourcePath,
        lineNumber: lineOffset + getLineNumberAt(body, offset),
        linkKind: open.startsWith("!") ? "wiki-embed" : "wiki",
        oldRaw: whole,
        newRaw: nextWhole
      });
      return nextWhole;
    }
  );
  return { content, count: details.length, details };
}
function rewriteMarkdownInlineInBody(body, protectedSpans, migration, ctx, lineOffset) {
  const details = [];
  const regex = /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?(\))/g;
  const content = body.replace(
    regex,
    (whole, open, wrappedDest, title, close, offset) => {
      if (isInsideSpans(offset, protectedSpans))
        return whole;
      if (offset > 0 && body[offset - 1] === "\\")
        return whole;
      const wrapped = wrappedDest.startsWith("<") && wrappedDest.endsWith(">");
      const destination = wrapped ? wrappedDest.slice(1, -1) : wrappedDest;
      const updated = rewriteDestination(destination, ctx, migration, true, false);
      if (!updated)
        return whole;
      const nextWhole = `${open}${wrapped ? `<${updated}>` : updated}${title ?? ""}${close}`;
      details.push({
        sourceFile: ctx.sourcePath,
        lineNumber: lineOffset + getLineNumberAt(body, offset),
        linkKind: open.startsWith("!") ? "markdown-embed" : "markdown",
        oldRaw: whole,
        newRaw: nextWhole
      });
      return nextWhole;
    }
  );
  return { content, count: details.length, details };
}
function rewriteMarkdownRefDefinitions(body, protectedSpans, migration, ctx, lineOffset) {
  const details = [];
  const regex = /^(\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*)(<[^>]+>|[^\s]+)(\s+(?:"[^"]*"|'[^']*'))?(\s*)$/gm;
  const content = body.replace(
    regex,
    (whole, prefix, wrappedDest, title, suffix, offset) => {
      if (isInsideSpans(offset, protectedSpans))
        return whole;
      const wrapped = wrappedDest.startsWith("<") && wrappedDest.endsWith(">");
      const destination = wrapped ? wrappedDest.slice(1, -1) : wrappedDest;
      const updated = rewriteDestination(destination, ctx, migration, true, false);
      if (!updated)
        return whole;
      const nextWhole = `${prefix}${wrapped ? `<${updated}>` : updated}${title ?? ""}${suffix}`;
      details.push({
        sourceFile: ctx.sourcePath,
        lineNumber: lineOffset + getLineNumberAt(body, offset),
        linkKind: "markdown-ref",
        oldRaw: whole.trim(),
        newRaw: nextWhole.trim()
      });
      return nextWhole;
    }
  );
  return { content, count: details.length, details };
}
function rewriteCanvasDocument(content, migration, ctx) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { content, count: 0, details: [] };
  }
  if (!parsed || !Array.isArray(parsed.nodes)) {
    return { content, count: 0, details: [] };
  }
  const details = [];
  let changed = false;
  for (let idx = 0; idx < parsed.nodes.length; idx++) {
    const node = parsed.nodes[idx];
    if (!node || typeof node !== "object")
      continue;
    if (node.type === "file" && typeof node.file === "string") {
      const oldFile = node.file;
      const oldSubpath = typeof node.subpath === "string" ? node.subpath : "";
      const combined = `${oldFile}${oldSubpath}`;
      const updated = rewriteDestination(combined, ctx, migration, false, true);
      if (updated) {
        const hashIdx = updated.indexOf("#");
        const nextFile = hashIdx < 0 ? updated : updated.slice(0, hashIdx);
        const nextSubpath = hashIdx < 0 ? "" : updated.slice(hashIdx);
        node.file = nextFile;
        if (nextSubpath) {
          node.subpath = nextSubpath;
        } else {
          delete node.subpath;
        }
        changed = true;
        details.push({
          sourceFile: ctx.sourcePath,
          lineNumber: idx + 1,
          linkKind: "canvas-file",
          oldRaw: combined,
          newRaw: updated
        });
      }
    } else if (node.type === "text" && typeof node.text === "string") {
      const textResult = rewriteMarkdownDocument(node.text, migration, {
        ...ctx,
        settings: { ...ctx.settings, includeYamlFrontmatter: false }
      });
      if (textResult.count > 0) {
        node.text = textResult.content;
        changed = true;
        for (const d of textResult.details) {
          details.push({
            ...d,
            linkKind: "canvas-text"
          });
        }
      }
    }
  }
  if (!changed) {
    return { content, count: 0, details: [] };
  }
  const indent = detectJsonIndent(content);
  return {
    content: JSON.stringify(parsed, null, indent),
    count: details.length,
    details
  };
}
function detectJsonIndent(raw) {
  const match = raw.match(/\n([ \t]+)"/);
  if (!match)
    return "	";
  return match[1];
}
function rewriteDestination(rawDestination, ctx, migration, markdownSyntax, alwaysKeepFullVaultPath) {
  if (!rawDestination)
    return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDestination))
    return null;
  const hashIndex = rawDestination.indexOf("#");
  const rawPath = hashIndex < 0 ? rawDestination : rawDestination.slice(0, hashIndex);
  const rawFragment = hashIndex < 0 ? "" : rawDestination.slice(hashIndex + 1);
  const decodedPath = safeDecode(rawPath);
  if (!pointsToFile(decodedPath, ctx.sourcePath, migration.oldPath, ctx.resolveLinkTarget)) {
    return null;
  }
  let fragment = safeDecode(rawFragment);
  if (migration.kind === "heading") {
    if (!fragment)
      return null;
    const rewrittenFrag = rewriteHeadingFragment(fragment, migration);
    if (rewrittenFrag === null)
      return null;
    fragment = rewrittenFrag;
  } else if (migration.kind === "block") {
    if (fragment.trim().toLowerCase() !== `^${migration.oldLabel.toLowerCase()}`)
      return null;
    fragment = `^${migration.newLabel}`;
  }
  const nextPath = computeNextLinkPath({
    rawPath,
    decodedPath,
    sourcePath: ctx.sourcePath,
    oldPath: migration.oldPath,
    newPath: migration.newPath,
    markdownSyntax,
    alwaysKeepFullVaultPath,
    simplifySelfLinks: ctx.settings.simplifySelfLinks,
    allFilePaths: ctx.allFilePaths
  });
  const shouldPercentEncode = markdownSyntax && /%[0-9A-Fa-f]{2}/.test(rawDestination);
  const finalPath = markdownSyntax ? shouldPercentEncode ? encodePath(nextPath) : encodeMarkdownMinimalPath(nextPath) : nextPath;
  const finalFragment = fragment ? `#${markdownSyntax ? shouldPercentEncode ? encodeFragment(fragment) : encodeMarkdownMinimalFragment(fragment) : fragment}` : "";
  const result = `${finalPath}${finalFragment}`;
  return result === rawDestination ? null : result;
}
function formatMigratedSegment(existingPart, oldSegment, newSegment) {
  if (sameHeading(oldSegment, newSegment)) {
    return existingPart;
  }
  const hasRawDecorations = /[*_~`]|\[\[|\]\(/.test(existingPart);
  return hasRawDecorations ? newSegment : normalizeHeadingText(newSegment);
}
function rewriteHeadingFragment(fragment, migration) {
  if (fragment.startsWith("^"))
    return null;
  const parts = fragment.split("#").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0)
    return null;
  const oldPath = migration.oldHeadingPath;
  const newPath = migration.newHeadingPath;
  if (oldPath && oldPath.length > 0 && parts.length === oldPath.length) {
    const allMatch = parts.every((part, idx) => sameHeading(part, oldPath[idx]));
    if (allMatch) {
      const nextSegs = newPath && newPath.length === oldPath.length ? newPath : [migration.newLabel];
      return parts.map(
        (part, idx) => formatMigratedSegment(part, oldPath[idx], nextSegs[idx] ?? migration.newLabel)
      ).join("#");
    }
  }
  if (parts.length === 1) {
    if (sameHeading(parts[0], migration.oldLabel)) {
      return formatMigratedSegment(parts[0], migration.oldLabel, migration.newLabel);
    }
    return null;
  }
  const last = parts[parts.length - 1];
  if (sameHeading(last, migration.oldLabel)) {
    if (oldPath && oldPath.length >= parts.length) {
      const offset = oldPath.length - parts.length;
      const suffixMatch = parts.every((p, idx) => sameHeading(p, oldPath[offset + idx]));
      if (suffixMatch && newPath && newPath.length >= parts.length) {
        const newOffset = newPath.length - parts.length;
        return parts.map(
          (part, idx) => formatMigratedSegment(
            part,
            oldPath[offset + idx],
            newPath[newOffset + idx]
          )
        ).join("#");
      }
    }
    parts[parts.length - 1] = formatMigratedSegment(
      last,
      migration.oldLabel,
      migration.newLabel
    );
    return parts.join("#");
  }
  return null;
}
function computeNextLinkPath(opts) {
  const {
    rawPath,
    decodedPath,
    sourcePath,
    oldPath,
    newPath,
    markdownSyntax,
    alwaysKeepFullVaultPath,
    simplifySelfLinks,
    allFilePaths
  } = opts;
  if (!rawPath && oldPath === newPath) {
    return "";
  }
  if (simplifySelfLinks && newPath === sourcePath && !alwaysKeepFullVaultPath) {
    return "";
  }
  if (alwaysKeepFullVaultPath) {
    const hadExtension2 = /\.md$/i.test(decodedPath);
    return hadExtension2 ? newPath : newPath.replace(/\.md$/i, "");
  }
  if (!rawPath && oldPath !== newPath) {
    if (markdownSyntax) {
      const rel = relativePath(sourcePath, newPath);
      return rel.startsWith("../") || rel.startsWith("./") ? rel : `./${rel}`;
    }
    return shortNameIfUnique(newPath, allFilePaths).replace(/\.md$/i, "");
  }
  const hadExtension = /\.md$/i.test(decodedPath);
  const wasVaultAbsolute = decodedPath.startsWith("/");
  const hadDotPrefix = decodedPath.startsWith("./");
  const usedSlashPath = decodedPath.includes("/");
  let computed = newPath;
  if (wasVaultAbsolute) {
    computed = `/${newPath}`;
  } else if (usedSlashPath) {
    computed = relativePath(sourcePath, newPath);
    if (hadDotPrefix && !computed.startsWith("../") && !computed.startsWith("./")) {
      computed = `./${computed}`;
    }
  } else {
    computed = shortNameIfUnique(newPath, allFilePaths);
  }
  return hadExtension ? computed : computed.replace(/\.md$/i, "");
}
function shortNameIfUnique(targetPath, allFilePaths) {
  const baseName = targetPath.split("/").pop() ?? targetPath;
  const duplicates = allFilePaths.filter((p) => (p.split("/").pop() ?? p) === baseName);
  if (duplicates.length <= 1) {
    return baseName;
  }
  return targetPath;
}
function pointsToFile(linkPath, sourcePath, targetFilePath, resolveLinkTarget) {
  if (!linkPath)
    return sourcePath === targetFilePath;
  const resolved = resolveLinkTarget(linkPath, sourcePath);
  if (resolved)
    return resolved === targetFilePath;
  const normalized = normalizeLinkPath(linkPath).replace(/\.md$/i, "");
  const targetNoExt = targetFilePath.replace(/\.md$/i, "");
  if (normalized === targetNoExt)
    return true;
  if (linkPath.startsWith("./") || linkPath.startsWith("../")) {
    const resolvedRel = resolveRelativePath(sourcePath, linkPath).replace(/\.md$/i, "");
    return resolvedRel === targetNoExt;
  }
  if (normalized.includes("/"))
    return false;
  const targetBase = targetNoExt.split("/").pop();
  return normalized === targetBase;
}
function normalizeLinkPath(p) {
  return p.replace(/\\/g, "/").replace(/^\/+/, "");
}
function resolveRelativePath(sourcePath, relLink) {
  const baseParts = sourcePath.split("/").slice(0, -1);
  const relParts = relLink.replace(/\\/g, "/").split("/");
  for (const part of relParts) {
    if (!part || part === ".")
      continue;
    if (part === "..") {
      if (baseParts.length > 0)
        baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}
function fileReferencesTarget(content, extension, sourcePath, targetPath, kind, label, resolveLinkTarget) {
  const matchesDestination = (rawDestination) => {
    if (!rawDestination)
      return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDestination))
      return false;
    const hashIdx = rawDestination.indexOf("#");
    if (hashIdx < 0)
      return false;
    const rawPath = rawDestination.slice(0, hashIdx);
    const rawFrag = safeDecode(rawDestination.slice(hashIdx + 1));
    if (!pointsToFile(safeDecode(rawPath), sourcePath, targetPath, resolveLinkTarget)) {
      return false;
    }
    if (kind === "block") {
      return rawFrag.trim().toLowerCase() === `^${label.toLowerCase()}`;
    }
    if (rawFrag.startsWith("^"))
      return false;
    const parts = rawFrag.split("#").map((p) => p.trim()).filter(Boolean);
    return parts.some((p) => sameHeading(p, label));
  };
  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content);
      if (!parsed || !Array.isArray(parsed.nodes))
        return false;
      for (const node of parsed.nodes) {
        if (node.type === "file" && typeof node.file === "string") {
          const subpath = typeof node.subpath === "string" ? node.subpath : "";
          if (matchesDestination(`${node.file}${subpath}`))
            return true;
        }
        if (node.type === "text" && typeof node.text === "string") {
          if (fileReferencesTarget(node.text, "md", sourcePath, targetPath, kind, label, resolveLinkTarget)) {
            return true;
          }
        }
      }
      return false;
    } catch {
      return false;
    }
  }
  const { codeSpans } = findProtectedCodeSpans(content);
  const wikiRegex = /!?\[\[([^\]]+)\]\]/g;
  let match;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const inner = match[1];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    const dest = inner.slice(0, destEnd).trim();
    if (matchesDestination(dest))
      return true;
  }
  const mdRegex = /!?\[(?:[^\]\\]|\\.)*\]\((<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const wrapped = match[1];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    if (matchesDestination(dest))
      return true;
  }
  const refRegex = /^\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const wrapped = match[1];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    if (matchesDestination(dest))
      return true;
  }
  return false;
}
function sameHeading(a, b) {
  const normA = a.trim().toLocaleLowerCase();
  const normB = b.trim().toLocaleLowerCase();
  if (normA === normB)
    return true;
  return normalizeHeadingText(a).toLocaleLowerCase() === normalizeHeadingText(b).toLocaleLowerCase();
}
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
function encodePath(value) {
  if (!value)
    return "";
  return value.split("/").map((part) => part === "." || part === ".." || part === "" ? part : encodeURIComponent(part)).join("/");
}
function encodeFragment(value) {
  if (value.startsWith("^"))
    return `^${encodeURIComponent(value.slice(1))}`;
  return value.split("#").map((part) => encodeURIComponent(part)).join("#");
}
function encodeMarkdownMinimalPath(value) {
  if (!value)
    return "";
  return value.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/#/g, "%23");
}
function encodeMarkdownMinimalFragment(value) {
  return value.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
}
function relativePath(sourcePath, targetPath) {
  const sourceParts = sourcePath.split("/").slice(0, -1);
  const targetParts = targetPath.split("/");
  while (sourceParts.length && targetParts.length && sourceParts[0] === targetParts[0]) {
    sourceParts.shift();
    targetParts.shift();
  }
  return [...sourceParts.map(() => ".."), ...targetParts].join("/");
}
function resolveAnyFilePath(linkPath, sourcePath, resolveLinkTarget, allFilePaths) {
  if (!linkPath)
    return sourcePath;
  const resolved = resolveLinkTarget(linkPath, sourcePath);
  if (resolved)
    return resolved;
  const decoded = safeDecode(linkPath);
  const normalized = normalizeLinkPath(decoded).replace(/\.md$/i, "");
  if (decoded.startsWith("./") || decoded.startsWith("../")) {
    const resolvedRel = resolveRelativePath(sourcePath, decoded).replace(/\.md$/i, "");
    const hit = allFilePaths.find((p) => p.replace(/\.md$/i, "") === resolvedRel);
    return hit ?? null;
  }
  const exact = allFilePaths.find((p) => p.replace(/\.md$/i, "") === normalized);
  if (exact)
    return exact;
  if (!normalized.includes("/")) {
    const matches = allFilePaths.filter((p) => (p.split("/").pop() ?? p).replace(/\.md$/i, "") === normalized);
    if (matches.length === 1)
      return matches[0];
  }
  return null;
}
function extractOutgoingTargetPaths(content, extension, sourcePath, resolveLinkTarget, allFilePaths) {
  const targets = /* @__PURE__ */ new Set();
  const addRaw = (rawDest) => {
    if (!rawDest || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDest))
      return;
    const hashIdx = rawDest.indexOf("#");
    const rawPath = hashIdx < 0 ? rawDest : rawDest.slice(0, hashIdx);
    const resolved = resolveAnyFilePath(safeDecode(rawPath), sourcePath, resolveLinkTarget, allFilePaths);
    if (resolved)
      targets.add(resolved);
  };
  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content);
      if (!parsed || !Array.isArray(parsed.nodes))
        return [];
      for (const node of parsed.nodes) {
        if (node.type === "file" && typeof node.file === "string") {
          addRaw(node.file);
        } else if (node.type === "text" && typeof node.text === "string") {
          for (const p of extractOutgoingTargetPaths(node.text, "md", sourcePath, resolveLinkTarget, allFilePaths)) {
            targets.add(p);
          }
        }
      }
      return Array.from(targets);
    } catch {
      return [];
    }
  }
  const { codeSpans } = findProtectedCodeSpans(content);
  let match;
  const wikiRegex = /!?\[\[([^\]]+)\]\]/g;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const inner = match[1];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    addRaw(inner.slice(0, destEnd).trim());
  }
  const mdRegex = /!?\[(?:[^\]\\]|\\.)*\]\((<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const wrapped = match[1];
    addRaw(wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped);
  }
  const refRegex = /^\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const wrapped = match[1];
    addRaw(wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped);
  }
  return Array.from(targets);
}
function extractInternalSubpathLinks(content, extension, sourcePath, resolveLinkTarget, allFilePaths) {
  const results = [];
  const pushIfSubpath = (rawDest, rawLink, linkKind, lineNumber) => {
    if (!rawDest || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDest))
      return;
    const hashIdx = rawDest.indexOf("#");
    if (hashIdx < 0)
      return;
    const rawPath = safeDecode(rawDest.slice(0, hashIdx));
    const rawFrag = safeDecode(rawDest.slice(hashIdx + 1)).trim();
    if (!rawFrag)
      return;
    const targetPath = resolveAnyFilePath(rawPath, sourcePath, resolveLinkTarget, allFilePaths);
    if (!targetPath || !targetPath.toLowerCase().endsWith(".md"))
      return;
    if (rawFrag.startsWith("^")) {
      const label = rawFrag.slice(1).trim();
      if (label) {
        results.push({ lineNumber, linkKind, rawLink, targetPath, targetKind: "block", label });
      }
    } else {
      const parts = rawFrag.split("#").map((p) => p.trim()).filter(Boolean);
      if (parts.length > 0) {
        results.push({
          lineNumber,
          linkKind,
          rawLink,
          targetPath,
          targetKind: "heading",
          label: parts[parts.length - 1]
        });
      }
    }
  };
  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content);
      if (!parsed || !Array.isArray(parsed.nodes))
        return [];
      for (let i = 0; i < parsed.nodes.length; i++) {
        const node = parsed.nodes[i];
        if (node.type === "file" && typeof node.file === "string" && typeof node.subpath === "string") {
          const combined = `${node.file}${node.subpath}`;
          pushIfSubpath(combined, combined, "canvas-file", i + 1);
        } else if (node.type === "text" && typeof node.text === "string") {
          const sub = extractInternalSubpathLinks(node.text, "md", sourcePath, resolveLinkTarget, allFilePaths);
          for (const item of sub) {
            results.push({ ...item, linkKind: "canvas-text", lineNumber: i + 1 });
          }
        }
      }
      return results;
    } catch {
      return [];
    }
  }
  const { codeSpans, frontmatterSpan } = findProtectedCodeSpans(content);
  const inFm = (offset) => frontmatterSpan !== null && offset >= frontmatterSpan.start && offset < frontmatterSpan.end;
  let match;
  const wikiRegex = /(!?\[\[)([^\]]+)(\]\])/g;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const inner = match[2];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    const dest = inner.slice(0, destEnd).trim();
    const kind = inFm(match.index) ? "yaml-wiki" : match[1].startsWith("!") ? "wiki-embed" : "wiki";
    pushIfSubpath(dest, match[0], kind, getLineNumberAt(content, match.index));
  }
  const mdRegex = /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?(\))/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const wrapped = match[2];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    const kind = inFm(match.index) ? "yaml-markdown" : match[1].startsWith("!") ? "markdown-embed" : "markdown";
    pushIfSubpath(dest, match[0], kind, getLineNumberAt(content, match.index));
  }
  const refRegex = /^(\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*)(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans))
      continue;
    const wrapped = match[2];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    pushIfSubpath(dest, match[0].trim(), "markdown-ref", getLineNumberAt(content, match.index));
  }
  return results;
}

// src/engine.ts
var SmartLinkUpdaterEngine = class {
  constructor(backend, settings, callbacks = {}, initialTier = "free") {
    this.backend = backend;
    this.settings = settings;
    this.callbacks = callbacks;
    this.snapshots = /* @__PURE__ */ new Map();
    /** Reverse reference index: targetFilePath -> Set of sourceFilePaths that link to it */
    this.reverseRefs = /* @__PURE__ */ new Map();
    /** Outgoing refs cache for canvas files (since canvas files don't live in markdown snapshots) */
    this.canvasOutgoingRefs = /* @__PURE__ */ new Map();
    this.removedQueue = [];
    this.addedQueue = [];
    this.pendingConfirmations = [];
    this.undoHistory = [];
    this.suppressUntil = /* @__PURE__ */ new Map();
    this.batchSeq = 0;
    this.diagnosticLogs = [];
    this.features = getFeatureFlags(initialTier);
  }
  updateSettings(settings) {
    this.settings = settings;
  }
  setPlanTier(tier) {
    this.features = getFeatureFlags(tier);
    if (this.undoHistory.length > this.features.maxUndoHistory) {
      this.undoHistory = this.undoHistory.slice(-this.features.maxUndoHistory);
    }
  }
  getFeatureFlags() {
    return this.features;
  }
  getEffectiveRewriteSettings() {
    return {
      includeMarkdownLinks: this.settings.includeMarkdownLinks && this.features.markdownLinks,
      includeYamlFrontmatter: this.settings.includeYamlFrontmatter && this.features.yamlFrontmatter,
      includeCanvas: this.settings.includeCanvas && this.features.canvasFiles,
      simplifySelfLinks: this.settings.simplifySelfLinks
    };
  }
  getSnapshots() {
    return this.snapshots;
  }
  getReverseIndexStats() {
    return {
      indexedNotes: this.snapshots.size,
      trackedTargets: this.reverseRefs.size
    };
  }
  getPendingConfirmations() {
    return [...this.pendingConfirmations];
  }
  getUndoHistory() {
    return [...this.undoHistory];
  }
  getLatestReport() {
    if (this.undoHistory.length === 0)
      return null;
    return this.undoHistory[this.undoHistory.length - 1].report;
  }
  getDiagnosticLogs() {
    return [...this.diagnosticLogs];
  }
  clearDiagnosticLogs() {
    this.diagnosticLogs = [];
  }
  log(message) {
    const time = (/* @__PURE__ */ new Date()).toLocaleTimeString("zh-CN", { hour12: false });
    this.diagnosticLogs.push(`[${time}] ${message}`);
    if (this.diagnosticLogs.length > 80) {
      this.diagnosticLogs.shift();
    }
  }
  isIgnoredPath(path) {
    if (!this.settings.ignoredFolders || this.settings.ignoredFolders.length === 0) {
      return false;
    }
    const normalized = path.replace(/\\/g, "/");
    return this.settings.ignoredFolders.some((folder) => {
      const clean = folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (!clean)
        return false;
      return normalized === clean || normalized.startsWith(`${clean}/`);
    });
  }
  updateReverseRefs(sourcePath, oldRefs, newRefs) {
    for (const target of oldRefs) {
      const set = this.reverseRefs.get(target);
      if (set) {
        set.delete(sourcePath);
        if (set.size === 0)
          this.reverseRefs.delete(target);
      }
    }
    for (const target of newRefs) {
      let set = this.reverseRefs.get(target);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        this.reverseRefs.set(target, set);
      }
      set.add(sourcePath);
    }
  }
  /**
   * Build lightweight snapshots & reverse link index for all markdown and canvas files.
   */
  async buildIndex() {
    this.snapshots.clear();
    this.reverseRefs.clear();
    this.canvasOutgoingRefs.clear();
    this.removedQueue = [];
    this.addedQueue = [];
    this.pendingConfirmations = [];
    const allFiles = this.backend.listFiles();
    const allFilePaths = allFiles.map((f) => f.path);
    let mdCount = 0;
    for (const file of allFiles) {
      if (this.isIgnoredPath(file.path))
        continue;
      if (file.extension !== "md" && file.extension !== "canvas")
        continue;
      try {
        const content = await this.backend.readFile(file.path);
        const refs = extractOutgoingTargetPaths(
          content,
          file.extension,
          file.path,
          (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
          allFilePaths
        );
        if (file.extension === "md") {
          this.snapshots.set(file.path, createSnapshot(content, file.path, refs));
          mdCount++;
        } else {
          this.canvasOutgoingRefs.set(file.path, refs);
        }
        this.updateReverseRefs(file.path, [], refs);
      } catch (err) {
        console.error("SmartLinkUpdater: failed to index", file.path, err);
      }
    }
    this.log(`\u7D22\u5F15\u5EFA\u7ACB\u5B8C\u6210\uFF1A${mdCount} \u7BC7\u7B14\u8BB0\uFF0C\u53CD\u5411\u5F15\u7528\u76EE\u6807 ${this.reverseRefs.size} \u4E2A`);
    return mdCount;
  }
  async handleFileCreate(path, now = Date.now()) {
    if (this.isIgnoredPath(path))
      return null;
    const lower = path.toLowerCase();
    if (!lower.endsWith(".md") && !lower.endsWith(".canvas"))
      return null;
    if (lower.endsWith(".canvas")) {
      await this.handleCanvasModify(path);
      return null;
    }
    if (this.snapshots.has(path)) {
      return this.handleFileModify(path, now);
    }
    try {
      const content = await this.backend.readFile(path);
      const allFilePaths = this.backend.listFiles().map((f) => f.path);
      const refs = extractOutgoingTargetPaths(
        content,
        "md",
        path,
        (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      );
      const next = createSnapshot(content, path, refs);
      this.snapshots.set(path, next);
      this.updateReverseRefs(path, [], refs);
      for (const target of next.headings) {
        this.addedQueue.push({ target, queuedAt: now });
      }
      for (const target of next.blocks) {
        this.addedQueue.push({ target, queuedAt: now });
      }
      return this.evaluateQueues(now);
    } catch (err) {
      console.error("SmartLinkUpdater: failed to handle create", path, err);
      return null;
    }
  }
  async handleCanvasModify(path) {
    if (this.isIgnoredPath(path) || !path.toLowerCase().endsWith(".canvas"))
      return;
    try {
      const content = await this.backend.readFile(path);
      const allFilePaths = this.backend.listFiles().map((f) => f.path);
      const oldRefs = this.canvasOutgoingRefs.get(path) ?? [];
      const newRefs = extractOutgoingTargetPaths(
        content,
        "canvas",
        path,
        (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      );
      this.canvasOutgoingRefs.set(path, newRefs);
      this.updateReverseRefs(path, oldRefs, newRefs);
    } catch (err) {
      console.error("SmartLinkUpdater: failed to index canvas", path, err);
    }
  }
  handleFileDelete(path) {
    const prior = this.snapshots.get(path);
    if (prior) {
      this.updateReverseRefs(path, prior.referencedPaths, []);
      this.snapshots.delete(path);
    }
    const oldCanvasRefs = this.canvasOutgoingRefs.get(path);
    if (oldCanvasRefs) {
      this.updateReverseRefs(path, oldCanvasRefs, []);
      this.canvasOutgoingRefs.delete(path);
    }
    this.reverseRefs.delete(path);
    this.removedQueue = this.removedQueue.filter((q) => q.target.path !== path);
    this.addedQueue = this.addedQueue.filter((q) => q.target.path !== path);
  }
  async handleFileRename(oldPath, newPath, now = Date.now()) {
    const prior = this.snapshots.get(oldPath);
    if (prior) {
      this.updateReverseRefs(oldPath, prior.referencedPaths, []);
      this.snapshots.delete(oldPath);
    }
    const oldCanvasRefs = this.canvasOutgoingRefs.get(oldPath);
    if (oldCanvasRefs) {
      this.updateReverseRefs(oldPath, oldCanvasRefs, []);
      this.canvasOutgoingRefs.delete(oldPath);
    }
    for (const item of this.removedQueue) {
      if (item.target.path === oldPath)
        item.target.path = newPath;
    }
    for (const item of this.addedQueue) {
      if (item.target.path === oldPath)
        item.target.path = newPath;
    }
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    if (newPath.toLowerCase().endsWith(".md") && !this.isIgnoredPath(newPath)) {
      try {
        const content = await this.backend.readFile(newPath);
        const refs = extractOutgoingTargetPaths(
          content,
          "md",
          newPath,
          (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
          allFilePaths
        );
        this.snapshots.set(newPath, createSnapshot(content, newPath, refs));
        this.updateReverseRefs(newPath, [], refs);
      } catch {
        if (prior) {
          this.snapshots.set(newPath, { ...prior, path: newPath });
          this.updateReverseRefs(newPath, [], prior.referencedPaths);
        }
      }
    }
    const fileMigration = {
      kind: "file",
      confidence: "high",
      reason: "\u6587\u4EF6\u91CD\u547D\u540D\u6216\u79FB\u52A8",
      oldPath,
      newPath,
      oldLabel: "",
      newLabel: ""
    };
    const result = await this.applyMigrationsBatch([fileMigration], now);
    this.reverseRefs.delete(oldPath);
    if (result && result.report.linkCount > 0) {
      this.callbacks.onAutoUpdated?.(result.report, result.undoRecord);
      return result.report;
    }
    return null;
  }
  async handleFileModify(path, now = Date.now()) {
    if (this.isIgnoredPath(path))
      return null;
    const lower = path.toLowerCase();
    if (lower.endsWith(".canvas")) {
      await this.handleCanvasModify(path);
      return null;
    }
    if (!lower.endsWith(".md"))
      return null;
    const suppressedUntil = this.suppressUntil.get(path) ?? 0;
    const content = await this.backend.readFile(path);
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const refs = extractOutgoingTargetPaths(
      content,
      "md",
      path,
      (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
      allFilePaths
    );
    const next = createSnapshot(content, path, refs);
    const prior = this.snapshots.get(path);
    this.snapshots.set(path, next);
    this.updateReverseRefs(path, prior?.referencedPaths ?? [], refs);
    if (suppressedUntil > now || !prior) {
      return null;
    }
    const diff = diffSnapshots(prior, next);
    const summarizeTargets = (list) => list.map((t) => t.kind === "block" ? `^${t.label}` : `#${t.label}`).join(", ");
    if (diff.removedHeadings.length > 0 || diff.removedBlocks.length > 0 || diff.addedHeadings.length > 0 || diff.addedBlocks.length > 0) {
      this.log(
        `\u68C0\u6D4B\u5230\u4FEE\u6539 ${path} | \u79FB\u9664:[${summarizeTargets([...diff.removedHeadings, ...diff.removedBlocks])}] \u65B0\u589E:[${summarizeTargets([...diff.addedHeadings, ...diff.addedBlocks])}]`
      );
    }
    const sameTargetInSameFile = (a, b) => {
      if (a.kind !== b.kind || a.path !== b.path)
        return false;
      if (a.kind === "block") {
        return a.label.toLowerCase() === b.label.toLowerCase();
      }
      return a.identity === b.identity;
    };
    for (const target of [...diff.removedHeadings, ...diff.removedBlocks]) {
      const cancelIdx = this.addedQueue.findIndex((q) => sameTargetInSameFile(q.target, target));
      if (cancelIdx >= 0) {
        this.addedQueue.splice(cancelIdx, 1);
        this.log(`\u540C\u6587\u4EF6\u62B5\u6D88\u79FB\u9664\u961F\u5217\uFF1A${target.path} ${target.kind === "block" ? `^${target.label}` : `#${target.label}`}`);
      } else {
        this.removedQueue.push({ target, queuedAt: now });
      }
    }
    for (const target of [...diff.addedHeadings, ...diff.addedBlocks]) {
      const cancelIdx = this.removedQueue.findIndex((q) => sameTargetInSameFile(q.target, target));
      if (cancelIdx >= 0) {
        this.removedQueue.splice(cancelIdx, 1);
        this.log(`\u540C\u6587\u4EF6\u62B5\u6D88\u6062\u590D\u961F\u5217\uFF08\u64A4\u9500/\u56DE\u8D34\uFF09\uFF1A${target.path} ${target.kind === "block" ? `^${target.label}` : `#${target.label}`}`);
      } else {
        this.addedQueue.push({ target, queuedAt: now });
      }
    }
    return this.evaluateQueues(now);
  }
  expireQueues(now = Date.now()) {
    const cutoff = now - this.settings.migrationWindowSeconds * 1e3;
    this.removedQueue = this.removedQueue.filter((q) => q.queuedAt >= cutoff);
    this.addedQueue = this.addedQueue.filter((q) => q.queuedAt >= cutoff);
  }
  async hasIncomingReferences(target) {
    const sources = this.getCandidateSourceFiles([target.path]);
    for (const file of sources) {
      const content = await this.backend.readFile(file.path);
      if (fileReferencesTarget(
        content,
        file.extension,
        file.path,
        target.path,
        target.kind,
        target.label,
        (lp, sp) => this.backend.resolveLinkTarget(lp, sp)
      )) {
        return true;
      }
    }
    return false;
  }
  /**
   * Use the reverse reference index to narrow file reads strictly to files referencing `targetPaths`.
   */
  getCandidateSourceFiles(targetPaths) {
    const effective = this.getEffectiveRewriteSettings();
    const candidatePaths = /* @__PURE__ */ new Set();
    for (const tp of targetPaths) {
      candidatePaths.add(tp);
      const referrers = this.reverseRefs.get(tp);
      if (referrers) {
        for (const src of referrers) {
          candidatePaths.add(src);
        }
      }
    }
    const result = [];
    for (const file of this.backend.listFiles()) {
      if (!candidatePaths.has(file.path))
        continue;
      if (this.isIgnoredPath(file.path))
        continue;
      if (file.extension === "md" || effective.includeCanvas && file.extension === "canvas") {
        result.push(file);
      }
    }
    return result;
  }
  async evaluateQueues(now = Date.now()) {
    this.expireQueues(now);
    if (this.removedQueue.length === 0 || this.addedQueue.length === 0) {
      return null;
    }
    const matched = matchMigrations(
      this.removedQueue,
      this.addedQueue,
      this.settings,
      (p) => this.snapshots.get(p)
    );
    if (matched.length === 0) {
      this.log(
        `\u961F\u5217\u6682\u65E0\u5339\u914D\uFF08\u5F85\u8BA4\u9886\u79FB\u9664 ${this.removedQueue.length} \u9879\uFF0C\u5F85\u914D\u5BF9\u65B0\u589E ${this.addedQueue.length} \u9879\uFF09`
      );
      return null;
    }
    for (const m of matched) {
      this.log(
        `\u5339\u914D\u6210\u529F [${m.migration.confidence}]\uFF1A${m.migration.oldPath}#${m.migration.oldLabel} \u2192 ${m.migration.newPath}#${m.migration.newLabel}\uFF08${m.migration.reason}\uFF09`
      );
    }
    const highMatches = matched.filter((m) => m.migration.confidence === "high");
    const mediumMatches = matched.filter((m) => m.migration.confidence === "medium");
    let latestReport = null;
    if (highMatches.length > 0 && this.settings.autoUpdateHighConfidence) {
      const consumedRem = new Set(highMatches.map((m) => m.removedItem));
      const consumedAdd = new Set(highMatches.map((m) => m.addedItem));
      this.removedQueue = this.removedQueue.filter((q) => !consumedRem.has(q));
      this.addedQueue = this.addedQueue.filter((q) => !consumedAdd.has(q));
      const batch = await this.applyMigrationsBatch(
        highMatches.map((m) => m.migration),
        now
      );
      if (batch && batch.report.linkCount > 0) {
        latestReport = batch.report;
        this.log(`\u5DF2\u81EA\u52A8\u66F4\u65B0\uFF1A${batch.report.summaryText}`);
        this.callbacks.onAutoUpdated?.(batch.report, batch.undoRecord);
      } else {
        this.log("\u9AD8\u7F6E\u4FE1\u5EA6\u5339\u914D\u672A\u627E\u5230\u9700\u8981\u66F4\u65B0\u7684\u94FE\u63A5\uFF08\u6216\u5C5E\u4E8E Pro \u683C\u5F0F\uFF09\uFF0C\u5DF2\u8DF3\u8FC7\u6539\u5199\u3002");
      }
    }
    const allowMedium = this.settings.promptMediumConfidence && this.features.mediumConfidencePrompt;
    if (mediumMatches.length > 0 && allowMedium) {
      const newConfirmations = [];
      for (const m of mediumMatches) {
        const preview = await this.previewMigration(m.migration);
        if (preview.details.length === 0)
          continue;
        this.removedQueue = this.removedQueue.filter((q) => q !== m.removedItem);
        this.addedQueue = this.addedQueue.filter((q) => q !== m.addedItem);
        const uniqueFiles = new Set(preview.details.map((d) => d.sourceFile));
        const pending = {
          id: `confirm-${++this.batchSeq}-${now}`,
          migration: m.migration,
          removedItem: m.removedItem,
          addedItem: m.addedItem,
          affectedFilesCount: uniqueFiles.size,
          affectedLinksCount: preview.details.length,
          previewDetails: preview.details
        };
        this.pendingConfirmations.push(pending);
        newConfirmations.push(pending);
      }
      if (newConfirmations.length > 0) {
        this.callbacks.onMediumCandidates?.(newConfirmations);
      }
    }
    return latestReport;
  }
  async previewMigration(migration) {
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const candidateFiles = this.getCandidateSourceFiles([migration.oldPath]);
    const effectiveSettings = this.getEffectiveRewriteSettings();
    const details = [];
    for (const file of candidateFiles) {
      const content = await this.backend.readFile(file.path);
      const ctx = {
        sourcePath: file.path,
        settings: effectiveSettings,
        resolveLinkTarget: (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      };
      const result = file.extension === "canvas" ? rewriteCanvasDocument(content, migration, ctx) : rewriteMarkdownDocument(content, migration, ctx);
      details.push(...result.details);
    }
    return { details };
  }
  async confirmPendingMigrations(ids, now = Date.now()) {
    const idSet = new Set(ids);
    const selected = this.pendingConfirmations.filter((c) => idSet.has(c.id));
    this.pendingConfirmations = this.pendingConfirmations.filter((c) => !idSet.has(c.id));
    if (selected.length === 0)
      return null;
    const batch = await this.applyMigrationsBatch(
      selected.map((s) => s.migration),
      now
    );
    if (batch && batch.report.linkCount > 0) {
      this.callbacks.onAutoUpdated?.(batch.report, batch.undoRecord);
      return batch;
    }
    return null;
  }
  dismissPendingConfirmations(ids) {
    const idSet = new Set(ids);
    this.pendingConfirmations = this.pendingConfirmations.filter((c) => !idSet.has(c.id));
  }
  async applyMigrationsBatch(migrations, now = Date.now()) {
    if (migrations.length === 0)
      return null;
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const targetPaths = Array.from(new Set(migrations.map((m) => m.oldPath)));
    const candidateFiles = this.getCandidateSourceFiles(targetPaths);
    const effectiveSettings = this.getEffectiveRewriteSettings();
    const backups = [];
    const allDetails = [];
    const activeMigrations = /* @__PURE__ */ new Set();
    for (const file of candidateFiles) {
      const originalContent = await this.backend.readFile(file.path);
      let currentContent = originalContent;
      const fileDetails = [];
      const ctx = {
        sourcePath: file.path,
        settings: effectiveSettings,
        resolveLinkTarget: (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      };
      for (const migration of migrations) {
        const res = file.extension === "canvas" ? rewriteCanvasDocument(currentContent, migration, ctx) : rewriteMarkdownDocument(currentContent, migration, ctx);
        if (res.count > 0) {
          currentContent = res.content;
          fileDetails.push(...res.details);
          activeMigrations.add(migration);
        }
      }
      if (fileDetails.length > 0 && currentContent !== originalContent) {
        this.suppressUntil.set(file.path, now + 1500);
        await this.backend.writeFile(file.path, currentContent);
        const newRefs = extractOutgoingTargetPaths(
          currentContent,
          file.extension,
          file.path,
          (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
          allFilePaths
        );
        if (file.extension === "md") {
          const oldRefs = this.snapshots.get(file.path)?.referencedPaths ?? [];
          this.snapshots.set(file.path, createSnapshot(currentContent, file.path, newRefs));
          this.updateReverseRefs(file.path, oldRefs, newRefs);
        } else {
          const oldRefs = this.canvasOutgoingRefs.get(file.path) ?? [];
          this.canvasOutgoingRefs.set(file.path, newRefs);
          this.updateReverseRefs(file.path, oldRefs, newRefs);
        }
        backups.push({
          path: file.path,
          before: originalContent,
          after: currentContent
        });
        allDetails.push(...fileDetails);
      }
    }
    if (allDetails.length === 0 || backups.length === 0) {
      return null;
    }
    const fileCount = backups.length;
    const linkCount = allDetails.length;
    const id = `batch-${++this.batchSeq}-${now}`;
    const report = {
      id,
      createdAt: now,
      fileCount,
      linkCount,
      summaryText: `${fileCount} \u4E2A\u6587\u4EF6\u4E2D\u7684 ${linkCount} \u5904\u94FE\u63A5\u5DF2\u66F4\u65B0`,
      migrations: Array.from(activeMigrations),
      details: allDetails
    };
    const undoRecord = {
      id,
      createdAt: now,
      report,
      backups
    };
    this.pushUndoRecord(undoRecord);
    return { report, undoRecord };
  }
  pushUndoRecord(record) {
    this.undoHistory.push(record);
    while (this.undoHistory.length > this.features.maxUndoHistory) {
      this.undoHistory.shift();
    }
  }
  async undoBatch(batchId, now = Date.now()) {
    if (this.undoHistory.length === 0)
      return null;
    const index = batchId ? this.undoHistory.findIndex((u) => u.id === batchId) : this.undoHistory.length - 1;
    if (index < 0)
      return null;
    const record = this.undoHistory[index];
    this.undoHistory.splice(index, 1);
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    let restoredFiles = 0;
    for (const backup of record.backups) {
      this.suppressUntil.set(backup.path, now + 1500);
      await this.backend.writeFile(backup.path, backup.before);
      const ext = backup.path.toLowerCase().endsWith(".canvas") ? "canvas" : "md";
      const newRefs = extractOutgoingTargetPaths(
        backup.before,
        ext,
        backup.path,
        (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      );
      if (ext === "md") {
        const oldRefs = this.snapshots.get(backup.path)?.referencedPaths ?? [];
        this.snapshots.set(backup.path, createSnapshot(backup.before, backup.path, newRefs));
        this.updateReverseRefs(backup.path, oldRefs, newRefs);
      } else {
        const oldRefs = this.canvasOutgoingRefs.get(backup.path) ?? [];
        this.canvasOutgoingRefs.set(backup.path, newRefs);
        this.updateReverseRefs(backup.path, oldRefs, newRefs);
      }
      restoredFiles++;
    }
    return {
      restoredFiles,
      restoredLinks: record.report.linkCount
    };
  }
  /**
   * Scan the entire vault (or a single file if `onlySourcePath` is passed) for broken
   * `#heading` and `#^block-id` links—works even for historical broken links created
   * BEFORE the plugin was ever installed.
   */
  async scanVaultBrokenLinks(onlySourcePath) {
    if (this.snapshots.size === 0) {
      await this.buildIndex();
    }
    const allFiles = this.backend.listFiles();
    const allFilePaths = allFiles.map((f) => f.path);
    const effective = this.getEffectiveRewriteSettings();
    const filesToScan = allFiles.filter((f) => {
      if (onlySourcePath && f.path !== onlySourcePath)
        return false;
      if (this.isIgnoredPath(f.path))
        return false;
      return f.extension === "md" || effective.includeCanvas && f.extension === "canvas";
    });
    const items = [];
    let itemSeq = 0;
    for (const file of filesToScan) {
      let content;
      try {
        content = await this.backend.readFile(file.path);
      } catch {
        continue;
      }
      const links = extractInternalSubpathLinks(
        content,
        file.extension,
        file.path,
        (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      );
      for (const link of links) {
        const targetSnap = this.snapshots.get(link.targetPath);
        if (!targetSnap)
          continue;
        if (link.targetKind === "block") {
          const exists = targetSnap.blocks.some(
            (b) => b.label.toLowerCase() === link.label.toLowerCase()
          );
          if (exists)
            continue;
          const candidates = [];
          for (const snap of this.snapshots.values()) {
            if (snap.path === link.targetPath)
              continue;
            for (const b of snap.blocks) {
              if (b.label.toLowerCase() === link.label.toLowerCase()) {
                candidates.push({ path: snap.path, label: b.label, similarity: 1 });
              }
            }
          }
          items.push({
            id: `health-${++itemSeq}`,
            sourceFile: file.path,
            lineNumber: link.lineNumber,
            linkKind: link.linkKind,
            rawLink: link.rawLink,
            targetKind: "block",
            oldTargetPath: link.targetPath,
            oldLabel: link.label,
            status: candidates.length === 1 ? "unique" : candidates.length > 1 ? "ambiguous" : "orphaned",
            candidates
          });
        } else {
          const normLabel = normalizeHeadingText(link.label).toLocaleLowerCase();
          const exists = targetSnap.headings.some(
            (h) => h.label.trim().toLocaleLowerCase() === link.label.trim().toLocaleLowerCase() || normalizeHeadingText(h.label).toLocaleLowerCase() === normLabel
          );
          if (exists)
            continue;
          const exactCandidates = [];
          for (const snap of this.snapshots.values()) {
            if (snap.path === link.targetPath)
              continue;
            for (const h of snap.headings) {
              if (h.label.trim().toLocaleLowerCase() === link.label.trim().toLocaleLowerCase() || normalizeHeadingText(h.label).toLocaleLowerCase() === normLabel) {
                exactCandidates.push({
                  path: snap.path,
                  label: h.label,
                  headingPath: h.headingPath,
                  similarity: 1
                });
              }
            }
          }
          let candidates = exactCandidates;
          if (candidates.length === 0) {
            const fuzzy = [];
            for (const snap of this.snapshots.values()) {
              for (const h of snap.headings) {
                const sim = computeTextSimilarity(link.label, h.label);
                if (sim >= 0.65) {
                  fuzzy.push({
                    path: snap.path,
                    label: h.label,
                    headingPath: h.headingPath,
                    similarity: sim
                  });
                }
              }
            }
            fuzzy.sort((a, b) => b.similarity - a.similarity);
            candidates = fuzzy.slice(0, 5);
          }
          const status = candidates.length === 1 && candidates[0].similarity === 1 ? "unique" : candidates.length > 0 ? "ambiguous" : "orphaned";
          items.push({
            id: `health-${++itemSeq}`,
            sourceFile: file.path,
            lineNumber: link.lineNumber,
            linkKind: link.linkKind,
            rawLink: link.rawLink,
            targetKind: "heading",
            oldTargetPath: link.targetPath,
            oldLabel: link.label,
            status,
            candidates
          });
        }
      }
    }
    const report = {
      scannedFiles: filesToScan.length,
      totalBroken: items.length,
      uniqueCount: items.filter((i) => i.status === "unique").length,
      ambiguousCount: items.filter((i) => i.status === "ambiguous").length,
      orphanedCount: items.filter((i) => i.status === "orphaned").length,
      items
    };
    this.log(
      `\u65AD\u94FE\u4F53\u68C0\u5B8C\u6210\uFF1A\u626B\u63CF ${report.scannedFiles} \u4E2A\u6587\u4EF6\uFF0C\u53D1\u73B0 ${report.totalBroken} \u5904\u65AD\u94FE\uFF08\u552F\u4E00\u63A8\u8350 ${report.uniqueCount}\uFF0C\u591A\u5019\u9009 ${report.ambiguousCount}\uFF0C\u7591\u4F3C\u5DF2\u5220 ${report.orphanedCount}\uFF09`
    );
    return report;
  }
  /**
   * Apply user-selected fixes from a VaultHealthReport atomically per file.
   */
  async applyHealthFixes(healthReport, selections, now = Date.now()) {
    const itemMap = new Map(healthReport.items.map((i) => [i.id, i]));
    const bySourceFile = /* @__PURE__ */ new Map();
    const seenPerFile = /* @__PURE__ */ new Map();
    for (const sel of selections) {
      const item = itemMap.get(sel.itemId);
      if (!item)
        continue;
      const cand = item.candidates[sel.candidateIndex];
      if (!cand)
        continue;
      let seen = seenPerFile.get(item.sourceFile);
      if (!seen) {
        seen = /* @__PURE__ */ new Set();
        seenPerFile.set(item.sourceFile, seen);
      }
      const key = `${item.targetKind}:${item.oldTargetPath}:${item.oldLabel}->${cand.path}:${cand.label}`;
      if (seen.has(key))
        continue;
      seen.add(key);
      const list = bySourceFile.get(item.sourceFile) ?? [];
      list.push({
        kind: item.targetKind,
        confidence: "high",
        reason: item.targetKind === "block" ? `\u4F53\u68C0\u4FEE\u590D\uFF1A\u5757 ID ^${cand.label} \u4F4D\u4E8E ${cand.path}` : `\u4F53\u68C0\u4FEE\u590D\uFF1A\u6807\u9898\u300C${cand.label}\u300D\u4F4D\u4E8E ${cand.path}`,
        oldPath: item.oldTargetPath,
        newPath: cand.path,
        oldLabel: item.oldLabel,
        newLabel: cand.label,
        newHeadingPath: cand.headingPath
      });
      bySourceFile.set(item.sourceFile, list);
    }
    if (bySourceFile.size === 0)
      return null;
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const effectiveSettings = this.getEffectiveRewriteSettings();
    const backups = [];
    const allDetails = [];
    const appliedMigrations = [];
    for (const [sourceFile, migrations] of bySourceFile.entries()) {
      const original = await this.backend.readFile(sourceFile);
      const ext = sourceFile.toLowerCase().endsWith(".canvas") ? "canvas" : "md";
      let current = original;
      const fileDetails = [];
      const ctx = {
        sourcePath: sourceFile,
        settings: effectiveSettings,
        resolveLinkTarget: (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths
      };
      for (const mig of migrations) {
        const res = ext === "canvas" ? rewriteCanvasDocument(current, mig, ctx) : rewriteMarkdownDocument(current, mig, ctx);
        if (res.count > 0) {
          current = res.content;
          fileDetails.push(...res.details);
          appliedMigrations.push(mig);
        }
      }
      if (fileDetails.length > 0 && current !== original) {
        this.suppressUntil.set(sourceFile, now + 1500);
        await this.backend.writeFile(sourceFile, current);
        const newRefs = extractOutgoingTargetPaths(
          current,
          ext,
          sourceFile,
          (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
          allFilePaths
        );
        if (ext === "md") {
          const oldRefs = this.snapshots.get(sourceFile)?.referencedPaths ?? [];
          this.snapshots.set(sourceFile, createSnapshot(current, sourceFile, newRefs));
          this.updateReverseRefs(sourceFile, oldRefs, newRefs);
        } else {
          const oldRefs = this.canvasOutgoingRefs.get(sourceFile) ?? [];
          this.canvasOutgoingRefs.set(sourceFile, newRefs);
          this.updateReverseRefs(sourceFile, oldRefs, newRefs);
        }
        backups.push({ path: sourceFile, before: original, after: current });
        allDetails.push(...fileDetails);
      }
    }
    if (allDetails.length === 0 || backups.length === 0)
      return null;
    const id = `health-fix-${++this.batchSeq}-${now}`;
    const report = {
      id,
      createdAt: now,
      fileCount: backups.length,
      linkCount: allDetails.length,
      summaryText: `${backups.length} \u4E2A\u6587\u4EF6\u4E2D\u7684 ${allDetails.length} \u5904\u65AD\u94FE\u5DF2\u4FEE\u590D`,
      migrations: appliedMigrations,
      details: allDetails
    };
    const undoRecord = {
      id,
      createdAt: now,
      report,
      backups
    };
    this.pushUndoRecord(undoRecord);
    this.log(`\u5168\u5E93\u4F53\u68C0\u4FEE\u590D\u5B8C\u6210\uFF1A${report.summaryText}`);
    this.callbacks.onAutoUpdated?.(report, undoRecord);
    return { report, undoRecord };
  }
  /**
   * Convenience wrapper: repair uniquely matched broken links in a single file.
   */
  async repairBrokenLinksInFile(sourcePath, now = Date.now()) {
    const health = await this.scanVaultBrokenLinks(sourcePath);
    const uniqueSelections = health.items.filter((i) => i.status === "unique").map((i) => ({ itemId: i.id, candidateIndex: 0 }));
    if (uniqueSelections.length === 0)
      return null;
    return this.applyHealthFixes(health, uniqueSelections, now);
  }
};

// src/i18n.ts
var ZH = {
  pluginName: "\u667A\u80FD\u94FE\u63A5\u81EA\u52A8\u66F4\u65B0",
  cmdRebuild: "\u91CD\u5EFA\u94FE\u63A5\u8FC1\u79FB\u7D22\u5F15",
  cmdShowLast: "\u67E5\u770B\u6700\u8FD1\u4E00\u6B21\u94FE\u63A5\u66F4\u65B0\u8BE6\u60C5",
  cmdUndoLast: "\u64A4\u9500\u4E0A\u4E00\u6B21\u94FE\u63A5\u66F4\u65B0",
  cmdReviewPending: "\u5904\u7406\u5F85\u786E\u8BA4\u7684\u7591\u4F3C\u8FC1\u79FB",
  cmdRepairCurrent: "\u626B\u63CF\u5E76\u4FEE\u590D\u5F53\u524D\u6587\u4EF6\u4E2D\u7684\u65AD\u94FE",
  cmdVaultHealth: "\u5168\u5E93\u65AD\u94FE\u4F53\u68C0\u4E0E\u6279\u91CF\u4FEE\u590D\u4E2D\u5FC3 (Pro)",
  cmdShowLogs: "\u67E5\u770B\u94FE\u63A5\u66F4\u65B0\u8BCA\u65AD\u65E5\u5FD7",
  noticeIndexed: "\u5DF2\u4E3A {count} \u7BC7\u7B14\u8BB0\u5EFA\u7ACB\u94FE\u63A5\u8FC1\u79FB\u7D22\u5F15\uFF08\u53CD\u5411\u7D22\u5F15\u5DF2\u5C31\u7EEA\uFF09\u3002",
  noticeNoLastReport: "\u6682\u65E0\u5DF2\u6267\u884C\u7684\u94FE\u63A5\u66F4\u65B0\u8BB0\u5F55\u3002",
  noticeNoPending: "\u5F53\u524D\u6CA1\u6709\u5F85\u786E\u8BA4\u7684\u7591\u4F3C\u8FC1\u79FB\u3002",
  noticeOpenMdFirst: "\u8BF7\u5148\u6253\u5F00\u4E00\u7BC7 Markdown \u7B14\u8BB0\u3002",
  noticeNoBrokenCurrent: "\u5F53\u524D\u6587\u4EF6\u4E2D\u672A\u53D1\u73B0\u53EF\u81EA\u52A8\u552F\u4E00\u4FEE\u590D\u7684\u65AD\u94FE\u3002",
  noticeUndoDone: "\u5DF2\u64A4\u9500\uFF1A\u6062\u590D {files} \u4E2A\u6587\u4EF6\u4E2D\u7684 {links} \u5904\u94FE\u63A5\u3002",
  noticeUndoLatestDone: "\u5DF2\u64A4\u9500\u6700\u8FD1\u4E00\u6B21\u66F4\u65B0\uFF1A\u6062\u590D {files} \u4E2A\u6587\u4EF6\u4E2D\u7684 {links} \u5904\u94FE\u63A5\u3002",
  noticeNoUndo: "\u5F53\u524D\u6CA1\u6709\u53EF\u64A4\u9500\u7684\u94FE\u63A5\u66F4\u65B0\u8BB0\u5F55\u3002",
  noticeLogsCopied: "\u8BCA\u65AD\u65E5\u5FD7\u5DF2\u590D\u5236\u5230\u526A\u8D34\u677F\u3002",
  noticeProActivated: "Pro \u7248\u5DF2\u6210\u529F\u6FC0\u6D3B\uFF01\uFF08\u6388\u6743\u90AE\u7BB1\uFF1A{email}\uFF09",
  noticeProDeactivated: "\u5DF2\u53D6\u6D88\u6FC0\u6D3B\uFF0C\u5F53\u524D\u5DF2\u5207\u6362\u4E3A\u514D\u8D39\u7248\u3002",
  noticeProInvalid: "\u6FC0\u6D3B\u5931\u8D25\uFF1A{error}",
  summaryUpdated: "{files} \u4E2A\u6587\u4EF6\u4E2D\u7684 {links} \u5904\u94FE\u63A5\u5DF2\u66F4\u65B0",
  summaryRepaired: "{files} \u4E2A\u6587\u4EF6\u4E2D\u7684 {links} \u5904\u65AD\u94FE\u5DF2\u4FEE\u590D",
  modalResultSubtitle: "\u672C\u5F39\u7A97\u4E0D\u4F1A\u81EA\u52A8\u6D88\u5931\uFF0C\u8BF7\u6838\u5BF9\u4EE5\u4E0B\u66F4\u65B0\u660E\u7EC6\u540E\u624B\u52A8\u70B9\u51FB\u201C\u5173\u95ED\u201D\u3002",
  modalMigrationsHeading: "\u8BC6\u522B\u5230\u7684\u5185\u5BB9\u8FC1\u79FB",
  modalDetailsHeading: "\u5404\u6587\u4EF6\u66F4\u65B0\u660E\u7EC6",
  modalFileRenameLabel: "\u6587\u4EF6\u91CD\u547D\u540D/\u79FB\u52A8\uFF1A{old} \u2192 {new}",
  modalCountBadge: "{count} \u5904",
  modalLineLoc: "\u7B2C {line} \u884C",
  modalCanvasLoc: "\u8282\u70B9 #{line}",
  btnUndo: "\u64A4\u9500\u672C\u6B21\u66F4\u65B0",
  btnClose: "\u5173\u95ED",
  btnViewDetails: "\u67E5\u770B\u6E05\u5355",
  btnUndoShort: "\u64A4\u9500",
  noticeMoreItems: "\u2026 \u4EE5\u53CA\u53E6\u5916 {count} \u5904\u66F4\u65B0",
  confirmTitle: "\u53D1\u73B0 {count} \u9879\u7591\u4F3C\u8FC1\u79FB\uFF08\u9700\u786E\u8BA4\uFF09",
  confirmSubtitle: "\u7531\u4E8E\u6807\u9898/\u6B63\u6587\u5B58\u5728\u5FAE\u8C03\u6216\u4E3A\u7A7A\u6B63\u6587\u6807\u9898\uFF0C\u4E3A\u9632\u8BEF\u6539\uFF0C\u8BF7\u6838\u5BF9\u540E\u9009\u62E9\u8981\u66F4\u65B0\u7684\u6761\u76EE\u3002",
  confirmImpact: "\u5F71\u54CD {files} \u6587\u4EF6 / {links} \u5904",
  confirmMoreLinks: "\u2026 \u53E6\u6709 {count} \u5904\u94FE\u63A5",
  btnSkipAll: "\u5168\u90E8\u8DF3\u8FC7",
  btnConfirmSelected: "\u786E\u8BA4\u66F4\u65B0\u6240\u9009",
  healthTitle: "\u5168\u5E93\u65AD\u94FE\u4F53\u68C0\u4E2D\u5FC3",
  healthSummary: "\u5171\u626B\u63CF {files} \u7BC7\u7B14\u8BB0\uFF0C\u53D1\u73B0 {total} \u5904\u65AD\u94FE\uFF08\u53EF\u76F4\u63A5\u4FEE\u590D {unique} \u5904 \xB7 \u591A\u5019\u9009 {ambiguous} \u5904 \xB7 \u7591\u4F3C\u5DF2\u5220\u9664 {orphaned} \u5904\uFF09",
  healthEmpty: "\u592A\u68D2\u4E86\uFF01\u5F53\u524D\u77E5\u8BC6\u5E93\u672A\u53D1\u73B0\u5931\u6548\u7684\u6807\u9898\u6216\u5757\u5F15\u7528\u94FE\u63A5\u3002",
  healthStatusUnique: "\u552F\u4E00\u63A8\u8350",
  healthStatusAmbiguous: "\u591A\u4E2A\u5019\u9009",
  healthStatusOrphaned: "\u672A\u627E\u5230\u76EE\u6807\uFF08\u7591\u4F3C\u5DF2\u5220\uFF09",
  healthTargetSelect: "\u4FEE\u590D\u4E3A\uFF1A",
  btnRepairSelected: "\u4E00\u952E\u4FEE\u590D\u6240\u9009 ({count})",
  btnRescan: "\u91CD\u65B0\u626B\u63CF",
  logTitle: "\u94FE\u63A5\u66F4\u65B0\u8BCA\u65AD\u65E5\u5FD7\uFF08\u6700\u8FD1 {count} \u6761\uFF09",
  logSubtitle: "\u7528\u4E8E\u6392\u67E5\u4E3A\u4EC0\u4E48\u67D0\u6B21\u7F16\u8F91\u672A\u89E6\u53D1\u5339\u914D\u6216\u67E5\u770B\u5177\u4F53\u5339\u914D\u4E0E\u6027\u80FD\u7EDF\u8BA1\u3002",
  logEmpty: "\u6682\u65E0\u65E5\u5FD7\u8BB0\u5F55\u3002",
  btnCopyLogs: "\u590D\u5236\u65E5\u5FD7",
  btnClear: "\u6E05\u7A7A",
  proModalTitle: "\u89E3\u9501 Smart Link Updater Pro",
  proModalSubtitle: "\u5F53\u524D\u4E3A\u514D\u8D39\u7248\uFF08Free\uFF09\u3002\u5347\u7EA7 Pro \u7248\u53EF\u89E3\u9501\u5168\u94FE\u63A5\u683C\u5F0F\u3001\u667A\u80FD\u6A21\u7CCA\u786E\u8BA4\u4E0E\u5168\u5E93\u65AD\u94FE\u4F53\u68C0\u4E2D\u5FC3\uFF1A",
  proFeature1: "\u5168\u94FE\u63A5\u683C\u5F0F\uFF1AMarkdown \u76F8\u5BF9\u8DEF\u5F84\u3001\u5F15\u7528\u5F0F\u94FE\u63A5\u3001YAML \u5C5E\u6027\u3001Canvas \u767D\u677F\u3001\u8868\u683C\u7BA1\u9053\u7B26\u4E0E\u5D4C\u5957\u6807\u9898\u8DEF\u5F84",
  proFeature2: "\u4E2D\u7F6E\u4FE1\u5EA6\u667A\u80FD\u786E\u8BA4\uFF1A\u526A\u5207\u540E\u5FAE\u8C03\u6807\u9898/\u6B63\u6587\u6216\u7A7A\u6807\u9898\u4ECD\u80FD\u7CBE\u51C6\u8BC6\u522B\u5E76\u5F39\u7A97\u786E\u8BA4",
  proFeature3: "\u5168\u5E93\u65AD\u94FE\u4F53\u68C0\u4E0E\u4E00\u952E\u6279\u91CF\u4FEE\u590D\u4E2D\u5FC3\uFF1A\u65E0\u9700\u5386\u53F2\u7D22\u5F15\u5373\u53EF\u626B\u63CF\u5E76\u4FEE\u590D\u5168\u5E93\u5386\u53F2\u65AD\u94FE",
  proFeature4: "\u591A\u6B65\u64A4\u9500\u5386\u53F2\u6808\uFF08\u6700\u591A 20 \u6279\uFF09\u4E0E\u4F18\u5148\u66F4\u65B0\u652F\u6301",
  btnBuyPro: "\u524D\u5F80\u5B98\u7F51\u83B7\u53D6\u6FC0\u6D3B\u7801",
  btnOpenSettingsActivate: "\u53BB\u8BBE\u7F6E\u9875\u8F93\u5165\u6FC0\u6D3B\u7801",
  settingsTitle: "\u667A\u80FD\u94FE\u63A5\u81EA\u52A8\u66F4\u65B0\u8BBE\u7F6E",
  settingsLicenseHeading: "\u7248\u672C\u4E0E\u6388\u6743\uFF08Free / Pro\uFF09",
  settingsCurrentPlan: "\u5F53\u524D\u7248\u672C",
  settingsPlanPro: "Pro \u4E13\u4E1A\u7248\uFF08\u5DF2\u6FC0\u6D3B \xB7 {email} \xB7 \u7F16\u53F7 {keyId}\uFF09",
  settingsPlanFree: "Free \u514D\u8D39\u7248\uFF08\u652F\u6301 Wiki \u94FE\u63A5\u57FA\u7840\u81EA\u52A8\u66F4\u65B0\u3001\u6301\u4E45\u5F39\u7A97\u4E0E\u5355\u6B65\u64A4\u9500\uFF09",
  settingsLicenseKey: "Pro \u6FC0\u6D3B\u7801\uFF08License Key\uFF09",
  settingsLicenseKeyDesc: "\u7C98\u8D34\u8D2D\u4E70\u540E\u83B7\u53D6\u7684\u79BB\u7EBF\u7B7E\u540D\u6FC0\u6D3B\u7801\uFF08SLU1.xxx\uFF09\u6216\u8F93\u5165\u670D\u52A1\u5668\u6FC0\u6D3B\u7801\u5E76\u70B9\u51FB\u6FC0\u6D3B\u3002",
  settingsLicensePlaceholder: "\u7C98\u8D34 SLU1.xxxx \u6FC0\u6D3B\u7801...",
  btnActivate: "\u6FC0\u6D3B Pro",
  btnDeactivate: "\u53D6\u6D88\u6FC0\u6D3B",
  settingsLicenseApi: "\u6388\u6743\u9A8C\u8BC1\u670D\u52A1\u5668\u5730\u5740\uFF08\u53EF\u9009\uFF09",
  settingsLicenseApiDesc: "\u7559\u7A7A\u5219\u76F4\u63A5\u672C\u5730\u79BB\u7EBF\u6821\u9A8C\u7B7E\u540D\u6FC0\u6D3B\u7801\uFF1B\u82E5\u586B\u5199\u4F60\u7684 VPS \u5730\u5740\uFF0C\u53EF\u8054\u7F51\u6362\u53D6\u79BB\u7EBF\u7B7E\u540D\u51ED\u8BC1\u3002",
  settingsGeneralHeading: "\u901A\u7528\u4E0E\u8BED\u8A00",
  settingsLang: "\u754C\u9762\u8BED\u8A00 / Language",
  settingsLangDesc: "\u81EA\u52A8\u8DDF\u968F Obsidian \u8BED\u8A00\u6216\u624B\u52A8\u6307\u5B9A\u4E2D\u6587 / English\u3002",
  settingsAutoHigh: "\u81EA\u52A8\u66F4\u65B0\u9AD8\u7F6E\u4FE1\u5EA6\u8FC1\u79FB",
  settingsAutoHighDesc: "\u5F53\u552F\u4E00\u5757 ID \u6216\u6807\u9898+\u6B63\u6587\u5B8C\u5168\u4E00\u81F4\u5730\u8DE8\u6587\u4EF6\u8FC1\u79FB/\u540C\u6587\u4EF6\u6539\u540D\u65F6\uFF0C\u81EA\u52A8\u66F4\u65B0\u5F15\u7528\u5B83\u7684\u94FE\u63A5\u3002",
  settingsPopupMode: "\u9AD8\u7F6E\u4FE1\u5EA6\u66F4\u65B0\u540E\u7684\u63D0\u793A\u65B9\u5F0F",
  settingsPopupModeDesc: "\u5747\u4E0D\u4F1A\u81EA\u52A8\u6D88\u5931\uFF0C\u76F4\u5230\u4F60\u624B\u52A8\u70B9\u51FB\u5173\u95ED\u3002",
  settingsPopupModal: "\u7ED3\u679C\u6E05\u5355\u5F39\u7A97\uFF08\u63A8\u8350\uFF0C\u5C55\u793A\u5168\u90E8\u660E\u7EC6\u4E0E\u64A4\u9500\uFF09",
  settingsPopupNotice: "\u6301\u4E45\u901A\u77E5\u6761\uFF08\u53F3\u4E0B\u89D2\u4E0D\u81EA\u52A8\u6D88\u5931\uFF09",
  settingsProFeaturesHeading: "\u9AD8\u7EA7\u529F\u80FD\uFF08Pro\uFF09",
  settingsProBadge: "[Pro]",
  settingsIncludeMd: "\u652F\u6301\u6807\u51C6 Markdown \u94FE\u63A5\u4E0E\u5F15\u7528\u5F0F\u94FE\u63A5",
  settingsIncludeMdDesc: "\u540C\u6B65\u66F4\u65B0 [\u6587\u672C](./\u7B14\u8BB0.md#\u6807\u9898)\u3001![alt](...) \u4EE5\u53CA\u6587\u672B [id]: \u8DEF\u5F84#\u6807\u9898\u3002",
  settingsPromptMedium: "\u4E2D\u7F6E\u4FE1\u5EA6\u7591\u4F3C\u8FC1\u79FB\u5F39\u51FA\u786E\u8BA4\u6846",
  settingsPromptMediumDesc: "\u5F53\u7A7A\u6807\u9898\u8FC1\u79FB\u6216\u526A\u5207\u540E\u5FAE\u8C03\u4E86\u6807\u9898/\u6B63\u6587\u65F6\uFF0C\u5F39\u7A97\u5217\u51FA\u5019\u9009\u5E76\u7531\u4F60\u52FE\u9009\u786E\u8BA4\u3002",
  settingsIncludeYaml: "\u540C\u6B65\u66F4\u65B0 YAML \u5C5E\u6027\uFF08Frontmatter\uFF09\u94FE\u63A5",
  settingsIncludeYamlDesc: '\u66F4\u65B0\u7B14\u8BB0\u9876\u90E8\u5C5E\u6027\u680F\u4E2D\u7684\u5185\u90E8\u94FE\u63A5\uFF08\u5982 "[[\u6587\u4EF6A#\u6807\u98981]]"\uFF09\u3002',
  settingsIncludeCanvas: "\u540C\u6B65\u66F4\u65B0 Canvas \u767D\u677F\u6587\u4EF6\u4E2D\u7684\u94FE\u63A5",
  settingsIncludeCanvasDesc: "\u66F4\u65B0 .canvas \u6587\u4EF6\u91CC\u7684\u6587\u4EF6\u8282\u70B9 subpath \u4E0E\u5361\u7247\u6587\u672C\u5185\u94FE\u63A5\u3002",
  settingsSimplifySelf: "\u76EE\u6807\u79FB\u5165\u5F53\u524D\u6587\u4EF6\u65F6\u7B80\u5316\u4E3A\u540C\u6587\u4EF6\u77ED\u94FE\u63A5",
  settingsSimplifySelfDesc: "\u4F8B\u5982\u5F53\u6587\u4EF6 C \u4E2D\u7684 [[\u6587\u4EF6A#\u6807\u98981]] \u6240\u6307\u7684\u6807\u98981\u79FB\u5165\u6587\u4EF6 C \u540E\uFF0C\u7B80\u5316\u4E3A [[#\u6807\u98981]]\u3002",
  settingsTuningHeading: "\u7D22\u5F15\u4E0E\u5339\u914D\u53C2\u6570",
  settingsWindow: "\u8FC1\u79FB\u7B49\u5F85\u65F6\u95F4\u7A97\u53E3\uFF08\u79D2\uFF09",
  settingsWindowDesc: "\u4ECE\u4E00\u4E2A\u6587\u4EF6\u526A\u5207\u51FA\u5185\u5BB9\u540E\uFF0C\u7B49\u5F85\u5B83\u7C98\u8D34\u5230\u53E6\u4E00\u4E2A\u6587\u4EF6\u7684\u6700\u957F\u65F6\u95F4\u3002",
  settingsSimilarity: "\u7591\u4F3C\u8FC1\u79FB\u76F8\u4F3C\u5EA6\u9608\u503C",
  settingsSimilarityDesc: "\u89E6\u53D1\u4E2D\u7F6E\u4FE1\u5EA6\u786E\u8BA4\u6846\u6240\u9700\u7684\u6700\u4F4E\u6B63\u6587\u76F8\u4F3C\u5EA6\uFF080.50 - 0.95\uFF09\u3002",
  settingsIgnoredFolders: "\u5FFD\u7565\u6587\u4EF6\u5939\uFF08\u6BCF\u884C\u4E00\u4E2A\u8DEF\u5F84\uFF09",
  settingsIgnoredFoldersDesc: "\u8FD9\u4E9B\u6587\u4EF6\u5939\u5185\u7684\u7B14\u8BB0\u53D8\u66F4\u4E0E\u94FE\u63A5\u4E0D\u4F1A\u88AB\u7D22\u5F15\u6216\u6539\u5199\uFF08\u5982 Templates\uFF09\u3002",
  settingsRebuild: "\u91CD\u5EFA\u94FE\u63A5\u8FC1\u79FB\u7D22\u5F15",
  settingsRebuildDesc: "\u6E05\u7A7A\u7B49\u5F85\u961F\u5217\u5E76\u91CD\u65B0\u626B\u63CF\u5E93\u4E2D\u6240\u6709 Markdown \u7B14\u8BB0\uFF08\u91CD\u5EFA\u53CD\u5411\u5F15\u7528\u7D22\u5F15\uFF09\u3002",
  btnRebuildNow: "\u7ACB\u5373\u91CD\u5EFA",
  linkWiki: "Wiki \u94FE\u63A5",
  linkWikiEmbed: "Wiki \u5D4C\u5165",
  linkMarkdown: "Markdown \u94FE\u63A5",
  linkMarkdownEmbed: "Markdown \u5D4C\u5165",
  linkMarkdownRef: "\u5F15\u7528\u5F0F\u94FE\u63A5",
  linkYamlWiki: "YAML \u5C5E\u6027 (Wiki)",
  linkYamlMd: "YAML \u5C5E\u6027 (MD)",
  linkCanvasFile: "Canvas \u6587\u4EF6\u8282\u70B9",
  linkCanvasText: "Canvas \u5361\u7247\u6587\u672C"
};
var EN = {
  pluginName: "Smart Link Updater",
  cmdRebuild: "Rebuild link migration index",
  cmdShowLast: "Show last link update report",
  cmdUndoLast: "Undo last link update",
  cmdReviewPending: "Review pending suspected migrations",
  cmdRepairCurrent: "Scan & repair broken links in current note",
  cmdVaultHealth: "Vault-wide broken link health center (Pro)",
  cmdShowLogs: "View diagnostic logs",
  noticeIndexed: "Indexed {count} notes (reverse link index ready).",
  noticeNoLastReport: "No link update history yet.",
  noticeNoPending: "No pending suspected migrations.",
  noticeOpenMdFirst: "Please open a Markdown note first.",
  noticeNoBrokenCurrent: "No uniquely repairable broken links found in this note.",
  noticeUndoDone: "Undone: restored {links} links across {files} files.",
  noticeUndoLatestDone: "Undone latest batch: restored {links} links across {files} files.",
  noticeNoUndo: "No undo records available.",
  noticeLogsCopied: "Diagnostic logs copied to clipboard.",
  noticeProActivated: "Pro activated! (Licensed to: {email})",
  noticeProDeactivated: "License deactivated. Switched back to Free tier.",
  noticeProInvalid: "Activation failed: {error}",
  summaryUpdated: "{links} links updated across {files} files",
  summaryRepaired: "{links} broken links repaired across {files} files",
  modalResultSubtitle: "This modal stays open until you click Close so you can review every change.",
  modalMigrationsHeading: "Detected Migrations",
  modalDetailsHeading: "Updated Links by File",
  modalFileRenameLabel: "File renamed/moved: {old} \u2192 {new}",
  modalCountBadge: "{count}",
  modalLineLoc: "Line {line}",
  modalCanvasLoc: "Node #{line}",
  btnUndo: "Undo this batch",
  btnClose: "Close",
  btnViewDetails: "View details",
  btnUndoShort: "Undo",
  noticeMoreItems: "... and {count} more updates",
  confirmTitle: "{count} Suspected Migrations (Confirmation Needed)",
  confirmSubtitle: "Heading/body was slightly edited or empty. Review and select which ones to apply.",
  confirmImpact: "Affects {files} files / {links} links",
  confirmMoreLinks: "... and {count} more links",
  btnSkipAll: "Skip all",
  btnConfirmSelected: "Apply selected",
  healthTitle: "Vault Broken Link Health Center",
  healthSummary: "Scanned {files} notes, found {total} broken links ({unique} auto-fixable \xB7 {ambiguous} multi-candidate \xB7 {orphaned} orphaned)",
  healthEmpty: "Great! No broken heading or block links were found across your vault.",
  healthStatusUnique: "Unique match",
  healthStatusAmbiguous: "Multiple candidates",
  healthStatusOrphaned: "Not found (orphaned)",
  healthTargetSelect: "Fix target:",
  btnRepairSelected: "Repair selected ({count})",
  btnRescan: "Rescan",
  logTitle: "Diagnostic Logs (Last {count} entries)",
  logSubtitle: "Inspect snapshot diffs, matches, skipped reasons, and reverse-index lookups.",
  logEmpty: "No log entries yet.",
  btnCopyLogs: "Copy logs",
  btnClear: "Clear",
  proModalTitle: "Unlock Smart Link Updater Pro",
  proModalSubtitle: "You are on the Free tier. Upgrade to Pro to unlock full link formats, fuzzy confirmation, and vault-wide health repair:",
  proFeature1: "All link formats: Markdown relative links, reference-style links, YAML properties, Canvas nodes, table pipes, and nested #Parent#Child paths",
  proFeature2: "Medium-confidence smart confirmation: catch cut-and-paste even when heading/body is slightly edited",
  proFeature3: "Vault-wide Broken Link Health Center: scan & batch-repair historical broken links without prior snapshots",
  proFeature4: "Multi-step undo history (up to 20 batches) & priority updates",
  btnBuyPro: "Get Pro License",
  btnOpenSettingsActivate: "Enter License Key in Settings",
  settingsTitle: "Smart Link Updater Settings",
  settingsLicenseHeading: "Plan & License (Free / Pro)",
  settingsCurrentPlan: "Current plan",
  settingsPlanPro: "Pro (Active \xB7 {email} \xB7 Key {keyId})",
  settingsPlanFree: "Free (Wiki links auto-update, persistent report modal & single-step undo)",
  settingsLicenseKey: "Pro License Key",
  settingsLicenseKeyDesc: "Paste your signed offline token (SLU1.xxx) or server license key and click Activate.",
  settingsLicensePlaceholder: "Paste SLU1.xxxx license key...",
  btnActivate: "Activate Pro",
  btnDeactivate: "Deactivate",
  settingsLicenseApi: "License verification API URL (optional)",
  settingsLicenseApiDesc: "Leave blank for offline ECDSA token verification; or point to your VPS endpoint.",
  settingsGeneralHeading: "General & Language",
  settingsLang: "Language / \u754C\u9762\u8BED\u8A00",
  settingsLangDesc: "Auto-detect Obsidian locale or choose Chinese / English.",
  settingsAutoHigh: "Auto-update high-confidence migrations",
  settingsAutoHighDesc: "Automatically update links when unique block IDs or exact heading sections move or rename.",
  settingsPopupMode: "Post-update notification style",
  settingsPopupModeDesc: "Neither auto-dismisses; stays visible until you click Close.",
  settingsPopupModal: "Summary Modal (Recommended, full diff + undo)",
  settingsPopupNotice: "Persistent Notice (corner toast until closed)",
  settingsProFeaturesHeading: "Advanced Features (Pro)",
  settingsProBadge: "[Pro]",
  settingsIncludeMd: "Update Markdown inline & reference-style links",
  settingsIncludeMdDesc: "Update [text](./note.md#heading), ![alt](...), and bottom [id]: path#heading definitions.",
  settingsPromptMedium: "Prompt confirmation on medium-confidence migrations",
  settingsPromptMediumDesc: "Show a review modal for empty headings or slightly edited moved sections.",
  settingsIncludeYaml: "Update YAML Frontmatter property links",
  settingsIncludeYamlDesc: 'Update internal links inside note properties (e.g. "[[NoteA#Heading]]").',
  settingsIncludeCanvas: "Update links inside Obsidian .canvas files",
  settingsIncludeCanvasDesc: "Update file node subpaths and card markdown links in .canvas files.",
  settingsSimplifySelf: "Simplify links pointing into current file",
  settingsSimplifySelfDesc: "When [[NoteA#H1]] in NoteC moves into NoteC, simplify to [[#H1]].",
  settingsTuningHeading: "Index & Matching Parameters",
  settingsWindow: "Migration wait window (seconds)",
  settingsWindowDesc: "Max time to wait for a cut heading/block to appear in another note.",
  settingsSimilarity: "Fuzzy similarity threshold",
  settingsSimilarityDesc: "Minimum body similarity (0.50 - 0.95) for medium-confidence prompts.",
  settingsIgnoredFolders: "Ignored folders (one path per line)",
  settingsIgnoredFoldersDesc: "Notes in these folders are excluded from indexing and link rewriting (e.g. Templates).",
  settingsRebuild: "Rebuild link migration index",
  settingsRebuildDesc: "Clear pending queues and re-index all Markdown notes and reverse references.",
  btnRebuildNow: "Rebuild now",
  linkWiki: "Wiki Link",
  linkWikiEmbed: "Wiki Embed",
  linkMarkdown: "Markdown Link",
  linkMarkdownEmbed: "Markdown Embed",
  linkMarkdownRef: "Reference Link",
  linkYamlWiki: "YAML Property (Wiki)",
  linkYamlMd: "YAML Property (MD)",
  linkCanvasFile: "Canvas File Node",
  linkCanvasText: "Canvas Text Card"
};
function resolveLocale(setting) {
  if (setting === "zh" || setting === "en")
    return setting;
  try {
    const stored = typeof window !== "undefined" ? window.localStorage?.getItem("language") : null;
    if (stored && stored.toLowerCase().startsWith("zh"))
      return "zh";
    if (stored && stored.toLowerCase().startsWith("en"))
      return "en";
    const navLang = typeof navigator !== "undefined" ? navigator.language : "zh";
    return navLang.toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "zh";
  }
}
function createTranslator(setting) {
  const locale = resolveLocale(setting);
  const dict = locale === "en" ? EN : ZH;
  return (key, params) => {
    let text = dict[key] ?? ZH[key];
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
      }
    }
    return text;
  };
}
function formatLinkKindLocalized(kind, t) {
  switch (kind) {
    case "wiki":
      return t("linkWiki");
    case "wiki-embed":
      return t("linkWikiEmbed");
    case "markdown":
      return t("linkMarkdown");
    case "markdown-embed":
      return t("linkMarkdownEmbed");
    case "markdown-ref":
      return t("linkMarkdownRef");
    case "yaml-wiki":
      return t("linkYamlWiki");
    case "yaml-markdown":
      return t("linkYamlMd");
    case "canvas-file":
      return t("linkCanvasFile");
    case "canvas-text":
      return t("linkCanvasText");
  }
}

// src/modals.ts
var import_obsidian = require("obsidian");
function formatMigrationTarget(path, label, headingPath) {
  if (!label)
    return path;
  if (headingPath && headingPath.length > 1) {
    return `${path}#${headingPath.join("#")}`;
  }
  return `${path}#${label}`;
}
var LinkUpdateResultModal = class extends import_obsidian.Modal {
  constructor(app, initialReport, t, onUndoBatches, onDidClose) {
    super(app);
    this.t = t;
    this.onUndoBatches = onUndoBatches;
    this.onDidClose = onDidClose;
    this.reports = [];
    this.backdropBlocker = (evt) => {
      const target = evt.target;
      if (target && target.classList.contains("modal-bg")) {
        evt.stopPropagation();
      }
    };
    this.reports.push(initialReport);
  }
  appendReport(report) {
    this.reports.push(report);
    this.render();
  }
  onOpen() {
    this.modalEl.addClass("slu-modal");
    this.containerEl.addEventListener("click", this.backdropBlocker, true);
    this.render();
  }
  onClose() {
    this.containerEl.removeEventListener("click", this.backdropBlocker, true);
    this.contentEl.empty();
    this.onDidClose?.();
  }
  render() {
    const { contentEl } = this;
    contentEl.empty();
    const allDetails = [];
    const allMigrations = [];
    for (const r of this.reports) {
      allDetails.push(...r.details);
      allMigrations.push(...r.migrations);
    }
    const grouped = /* @__PURE__ */ new Map();
    for (const d of allDetails) {
      const list = grouped.get(d.sourceFile) ?? [];
      list.push(d);
      grouped.set(d.sourceFile, list);
    }
    const fileCount = grouped.size;
    const linkCount = allDetails.length;
    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("summaryUpdated", { files: fileCount, links: linkCount })
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("modalResultSubtitle")
    });
    if (allMigrations.length > 0) {
      contentEl.createEl("h4", { text: this.t("modalMigrationsHeading") });
      const ul = contentEl.createEl("ul", { cls: "slu-migration-list" });
      for (const m of allMigrations) {
        const li = ul.createEl("li");
        if (m.kind === "file") {
          li.createSpan({
            text: this.t("modalFileRenameLabel", { old: m.oldPath, new: m.newPath })
          });
        } else if (m.kind === "block") {
          li.createSpan({
            text: `${m.oldPath}#^${m.oldLabel} \u2192 ${m.newPath}#^${m.newLabel}`
          });
        } else {
          const oldStr = formatMigrationTarget(m.oldPath, m.oldLabel, m.oldHeadingPath);
          const newStr = formatMigrationTarget(m.newPath, m.newLabel, m.newHeadingPath);
          li.createSpan({ text: `${oldStr} \u2192 ${newStr}` });
        }
        li.createSpan({ cls: "slu-badge", text: m.reason });
      }
    }
    contentEl.createEl("h4", { text: this.t("modalDetailsHeading") });
    for (const [filePath, items] of grouped.entries()) {
      const groupEl = contentEl.createDiv({ cls: "slu-file-group" });
      const headerEl = groupEl.createDiv({ cls: "slu-file-header" });
      const titleLink = headerEl.createEl("a", { text: filePath, href: "#" });
      titleLink.addEventListener("click", (e) => {
        e.preventDefault();
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (file instanceof import_obsidian.TFile) {
          void this.app.workspace.getLeaf(false).openFile(file);
        }
      });
      headerEl.createSpan({
        cls: "slu-badge",
        text: this.t("modalCountBadge", { count: items.length })
      });
      const listEl = groupEl.createDiv({ cls: "slu-detail-list" });
      for (const item of items) {
        const itemEl = listEl.createDiv({ cls: "slu-detail-item" });
        const metaRow = itemEl.createDiv();
        metaRow.createSpan({
          cls: "slu-badge",
          text: formatLinkKindLocalized(item.linkKind, this.t)
        });
        const locLabel = item.linkKind.startsWith("canvas") ? this.t("modalCanvasLoc", { line: item.lineNumber }) : this.t("modalLineLoc", { line: item.lineNumber });
        metaRow.createSpan({ cls: "slu-badge", text: locLabel });
        const diffRow = itemEl.createDiv({ cls: "slu-diff-line" });
        diffRow.createSpan({ cls: "slu-old-link", text: item.oldRaw });
        diffRow.createSpan({ text: "  \u2192  " });
        diffRow.createSpan({ cls: "slu-new-link", text: item.newRaw });
      }
    }
    const actionsEl = contentEl.createDiv({ cls: "slu-modal-actions" });
    const undoBtn = actionsEl.createEl("button", { text: this.t("btnUndo") });
    undoBtn.addEventListener("click", async () => {
      undoBtn.disabled = true;
      const ids = this.reports.map((r) => r.id);
      await this.onUndoBatches(ids);
      this.close();
    });
    const closeBtn = actionsEl.createEl("button", {
      text: this.t("btnClose"),
      cls: "mod-cta"
    });
    closeBtn.addEventListener("click", () => this.close());
  }
};
function showPersistentResultNotice(app, report, t, onOpenDetails, onUndo) {
  const frag = document.createDocumentFragment();
  const wrapper = document.createElement("div");
  wrapper.className = "slu-persistent-notice";
  const title = document.createElement("div");
  title.style.fontWeight = "600";
  title.style.marginBottom = "4px";
  title.textContent = t("summaryUpdated", {
    files: report.fileCount,
    links: report.linkCount
  });
  wrapper.appendChild(title);
  const previewLimit = 4;
  const lines = report.details.slice(0, previewLimit).map(
    (d) => `\u2022 ${d.sourceFile}:${d.lineNumber}  ${d.oldRaw} \u2192 ${d.newRaw}`
  );
  if (report.details.length > previewLimit) {
    lines.push(t("noticeMoreItems", { count: report.details.length - previewLimit }));
  }
  const body = document.createElement("div");
  body.style.fontSize = "0.85em";
  body.style.marginBottom = "8px";
  body.textContent = lines.join("\n");
  wrapper.appendChild(body);
  const btnRow = document.createElement("div");
  btnRow.style.display = "flex";
  btnRow.style.gap = "6px";
  const detailBtn = document.createElement("button");
  detailBtn.textContent = t("btnViewDetails");
  detailBtn.addEventListener("click", () => {
    notice.hide();
    onOpenDetails();
  });
  const undoBtn = document.createElement("button");
  undoBtn.textContent = t("btnUndoShort");
  undoBtn.addEventListener("click", async () => {
    undoBtn.disabled = true;
    await onUndo();
    notice.hide();
  });
  const closeBtn = document.createElement("button");
  closeBtn.textContent = t("btnClose");
  closeBtn.className = "mod-cta";
  closeBtn.addEventListener("click", () => notice.hide());
  btnRow.appendChild(detailBtn);
  btnRow.appendChild(undoBtn);
  btnRow.appendChild(closeBtn);
  wrapper.appendChild(btnRow);
  frag.appendChild(wrapper);
  const notice = new import_obsidian.Notice(frag, 0);
  return notice;
}
var MigrationConfirmModal = class extends import_obsidian.Modal {
  constructor(app, candidates, t, onConfirm) {
    super(app);
    this.candidates = candidates;
    this.t = t;
    this.onConfirm = onConfirm;
    this.selectedIds = /* @__PURE__ */ new Set();
    for (const c of candidates) {
      this.selectedIds.add(c.id);
    }
  }
  onOpen() {
    this.modalEl.addClass("slu-modal");
    const { contentEl } = this;
    contentEl.empty();
    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("confirmTitle", { count: this.candidates.length })
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("confirmSubtitle")
    });
    for (const item of this.candidates) {
      const box = contentEl.createDiv({ cls: "slu-candidate-box" });
      const topRow = box.createDiv({ cls: "slu-file-header" });
      const label = topRow.createEl("label");
      label.style.display = "flex";
      label.style.alignItems = "center";
      label.style.gap = "8px";
      label.style.cursor = "pointer";
      const checkbox = label.createEl("input", { type: "checkbox" });
      checkbox.checked = this.selectedIds.has(item.id);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked)
          this.selectedIds.add(item.id);
        else
          this.selectedIds.delete(item.id);
      });
      const m = item.migration;
      const targetText = m.kind === "block" ? `${m.oldPath}#^${m.oldLabel} \u2192 ${m.newPath}#^${m.newLabel}` : `${formatMigrationTarget(m.oldPath, m.oldLabel, m.oldHeadingPath)} \u2192 ${formatMigrationTarget(m.newPath, m.newLabel, m.newHeadingPath)}`;
      label.createSpan({ text: targetText });
      topRow.createSpan({
        cls: "slu-badge",
        text: this.t("confirmImpact", {
          files: item.affectedFilesCount,
          links: item.affectedLinksCount
        })
      });
      const reasonRow = box.createDiv();
      reasonRow.style.marginTop = "6px";
      reasonRow.createSpan({ cls: "slu-badge", text: m.reason });
      const previewEl = box.createDiv({ cls: "slu-detail-list" });
      for (const d of item.previewDetails.slice(0, 4)) {
        const dEl = previewEl.createDiv({ cls: "slu-detail-item" });
        dEl.createSpan({ cls: "slu-badge", text: `${d.sourceFile}:${d.lineNumber}` });
        const diff = dEl.createDiv({ cls: "slu-diff-line" });
        diff.createSpan({ cls: "slu-old-link", text: d.oldRaw });
        diff.createSpan({ text: "  \u2192  " });
        diff.createSpan({ cls: "slu-new-link", text: d.newRaw });
      }
      if (item.previewDetails.length > 4) {
        previewEl.createDiv({
          cls: "slu-summary-subtitle",
          text: this.t("confirmMoreLinks", { count: item.previewDetails.length - 4 })
        });
      }
    }
    const actions = contentEl.createDiv({ cls: "slu-modal-actions" });
    const skipBtn = actions.createEl("button", { text: this.t("btnSkipAll") });
    skipBtn.addEventListener("click", async () => {
      const allIds = this.candidates.map((c) => c.id);
      await this.onConfirm([], allIds);
      this.close();
    });
    const confirmBtn = actions.createEl("button", {
      text: this.t("btnConfirmSelected"),
      cls: "mod-cta"
    });
    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      const selected = Array.from(this.selectedIds);
      const skipped = this.candidates.map((c) => c.id).filter((id) => !this.selectedIds.has(id));
      await this.onConfirm(selected, skipped);
      this.close();
    });
  }
  onClose() {
    this.contentEl.empty();
  }
};
var VaultHealthCheckModal = class extends import_obsidian.Modal {
  constructor(app, report, t, onApplyFixes, onRescan) {
    super(app);
    this.report = report;
    this.t = t;
    this.onApplyFixes = onApplyFixes;
    this.onRescan = onRescan;
    this.selectedMap = /* @__PURE__ */ new Map();
    this.initSelections();
  }
  initSelections() {
    this.selectedMap.clear();
    for (const item of this.report.items) {
      if (item.status === "unique" && item.candidates.length > 0) {
        this.selectedMap.set(item.id, 0);
      }
    }
  }
  onOpen() {
    this.modalEl.addClass("slu-modal");
    this.render();
  }
  onClose() {
    this.contentEl.empty();
  }
  render() {
    const { contentEl } = this;
    contentEl.empty();
    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("healthTitle")
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("healthSummary", {
        files: this.report.scannedFiles,
        total: this.report.totalBroken,
        unique: this.report.uniqueCount,
        ambiguous: this.report.ambiguousCount,
        orphaned: this.report.orphanedCount
      })
    });
    if (this.report.items.length === 0) {
      contentEl.createDiv({
        cls: "slu-summary-subtitle",
        text: this.t("healthEmpty")
      });
    } else {
      const grouped = /* @__PURE__ */ new Map();
      for (const item of this.report.items) {
        const list = grouped.get(item.sourceFile) ?? [];
        list.push(item);
        grouped.set(item.sourceFile, list);
      }
      for (const [sourceFile, items] of grouped.entries()) {
        const groupEl = contentEl.createDiv({ cls: "slu-file-group" });
        const headerEl = groupEl.createDiv({ cls: "slu-file-header" });
        const link = headerEl.createEl("a", { text: sourceFile, href: "#" });
        link.addEventListener("click", (e) => {
          e.preventDefault();
          const file = this.app.vault.getAbstractFileByPath(sourceFile);
          if (file instanceof import_obsidian.TFile) {
            void this.app.workspace.getLeaf(false).openFile(file);
          }
        });
        headerEl.createSpan({
          cls: "slu-badge",
          text: this.t("modalCountBadge", { count: items.length })
        });
        const listEl = groupEl.createDiv({ cls: "slu-detail-list" });
        for (const item of items) {
          const itemEl = listEl.createDiv({ cls: "slu-detail-item" });
          const topRow = itemEl.createDiv();
          topRow.style.display = "flex";
          topRow.style.alignItems = "center";
          topRow.style.gap = "6px";
          topRow.style.flexWrap = "wrap";
          if (item.candidates.length > 0) {
            const cb = topRow.createEl("input", { type: "checkbox" });
            cb.checked = this.selectedMap.has(item.id);
            cb.addEventListener("change", () => {
              if (cb.checked)
                this.selectedMap.set(item.id, 0);
              else
                this.selectedMap.delete(item.id);
              updateRepairBtnLabel();
            });
          }
          const statusKey = item.status === "unique" ? "healthStatusUnique" : item.status === "ambiguous" ? "healthStatusAmbiguous" : "healthStatusOrphaned";
          const statusBadge = topRow.createSpan({
            cls: `slu-badge slu-status-${item.status}`,
            text: this.t(statusKey)
          });
          topRow.createSpan({
            cls: "slu-badge",
            text: formatLinkKindLocalized(item.linkKind, this.t)
          });
          topRow.createSpan({
            cls: "slu-badge",
            text: item.linkKind.startsWith("canvas") ? this.t("modalCanvasLoc", { line: item.lineNumber }) : this.t("modalLineLoc", { line: item.lineNumber })
          });
          const rawRow = itemEl.createDiv({ cls: "slu-diff-line" });
          rawRow.createSpan({ cls: "slu-old-link", text: item.rawLink });
          if (item.candidates.length === 1) {
            const c = item.candidates[0];
            const suffix = c.similarity < 1 ? ` (${Math.round(c.similarity * 100)}%)` : "";
            const destStr = item.targetKind === "block" ? `${c.path}#^${c.label}` : `${c.path}#${c.label}${suffix}`;
            rawRow.createSpan({ text: "  \u2192  " });
            rawRow.createSpan({ cls: "slu-new-link", text: destStr });
          } else if (item.candidates.length > 1) {
            const selectRow = itemEl.createDiv();
            selectRow.style.marginTop = "4px";
            selectRow.createSpan({
              cls: "slu-summary-subtitle",
              text: this.t("healthTargetSelect") + " "
            });
            const select = selectRow.createEl("select");
            item.candidates.forEach((c, idx) => {
              const suffix = c.similarity < 1 ? ` (${Math.round(c.similarity * 100)}%)` : "";
              const optText = item.targetKind === "block" ? `${c.path}#^${c.label}` : `${c.path}#${c.label}${suffix}`;
              const opt = select.createEl("option", { text: optText, value: String(idx) });
              if ((this.selectedMap.get(item.id) ?? 0) === idx)
                opt.selected = true;
            });
            select.addEventListener("change", () => {
              if (this.selectedMap.has(item.id)) {
                this.selectedMap.set(item.id, Number(select.value));
              }
            });
          }
        }
      }
    }
    const actions = contentEl.createDiv({ cls: "slu-modal-actions" });
    const rescanBtn = actions.createEl("button", { text: this.t("btnRescan") });
    rescanBtn.addEventListener("click", async () => {
      rescanBtn.disabled = true;
      this.report = await this.onRescan();
      this.initSelections();
      this.render();
    });
    const repairBtn = actions.createEl("button", {
      text: this.t("btnRepairSelected", { count: this.selectedMap.size }),
      cls: "mod-cta"
    });
    const updateRepairBtnLabel = () => {
      repairBtn.textContent = this.t("btnRepairSelected", { count: this.selectedMap.size });
      repairBtn.disabled = this.selectedMap.size === 0;
    };
    updateRepairBtnLabel();
    repairBtn.addEventListener("click", async () => {
      repairBtn.disabled = true;
      const selections = [];
      for (const [itemId, candidateIndex] of this.selectedMap.entries()) {
        selections.push({ itemId, candidateIndex });
      }
      this.close();
      await this.onApplyFixes(this.report, selections);
    });
    const closeBtn = actions.createEl("button", { text: this.t("btnClose") });
    closeBtn.addEventListener("click", () => this.close());
  }
};
var ProUpgradeModal = class extends import_obsidian.Modal {
  constructor(app, t, purchaseUrl, onOpenSettings) {
    super(app);
    this.t = t;
    this.purchaseUrl = purchaseUrl;
    this.onOpenSettings = onOpenSettings;
  }
  onOpen() {
    this.modalEl.addClass("slu-modal");
    const { contentEl } = this;
    contentEl.empty();
    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({ cls: "slu-summary-title", text: this.t("proModalTitle") });
    banner.createDiv({ cls: "slu-summary-subtitle", text: this.t("proModalSubtitle") });
    const ul = contentEl.createEl("ul", { cls: "slu-migration-list" });
    ul.createEl("li", { text: this.t("proFeature1") });
    ul.createEl("li", { text: this.t("proFeature2") });
    ul.createEl("li", { text: this.t("proFeature3") });
    ul.createEl("li", { text: this.t("proFeature4") });
    const actions = contentEl.createDiv({ cls: "slu-modal-actions" });
    if (this.purchaseUrl) {
      const buyBtn = actions.createEl("button", { text: this.t("btnBuyPro") });
      buyBtn.addEventListener("click", () => {
        window.open(this.purchaseUrl, "_blank");
      });
    }
    const settingsBtn = actions.createEl("button", {
      text: this.t("btnOpenSettingsActivate"),
      cls: "mod-cta"
    });
    settingsBtn.addEventListener("click", () => {
      this.close();
      this.onOpenSettings();
    });
    const closeBtn = actions.createEl("button", { text: this.t("btnClose") });
    closeBtn.addEventListener("click", () => this.close());
  }
  onClose() {
    this.contentEl.empty();
  }
};
var DiagnosticLogModal = class extends import_obsidian.Modal {
  constructor(app, t, getLogs, onClear) {
    super(app);
    this.t = t;
    this.getLogs = getLogs;
    this.onClear = onClear;
  }
  onOpen() {
    this.modalEl.addClass("slu-modal");
    this.render();
  }
  onClose() {
    this.contentEl.empty();
  }
  render() {
    const { contentEl } = this;
    contentEl.empty();
    const logs = this.getLogs();
    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("logTitle", { count: logs.length })
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("logSubtitle")
    });
    const pre = contentEl.createEl("pre");
    pre.style.maxHeight = "45vh";
    pre.style.overflow = "auto";
    pre.style.padding = "10px";
    pre.style.borderRadius = "6px";
    pre.style.backgroundColor = "var(--background-secondary)";
    pre.style.fontSize = "0.82em";
    pre.style.whiteSpace = "pre-wrap";
    pre.textContent = logs.length > 0 ? logs.join("\n") : this.t("logEmpty");
    const actions = contentEl.createDiv({ cls: "slu-modal-actions" });
    const copyBtn = actions.createEl("button", { text: this.t("btnCopyLogs") });
    copyBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(pre.textContent ?? "");
      new import_obsidian.Notice(this.t("noticeLogsCopied"));
    });
    const clearBtn = actions.createEl("button", { text: this.t("btnClear") });
    clearBtn.addEventListener("click", () => {
      this.onClear();
      this.render();
    });
    const closeBtn = actions.createEl("button", { text: this.t("btnClose"), cls: "mod-cta" });
    closeBtn.addEventListener("click", () => this.close());
  }
};

// src/types.ts
var DEFAULT_SETTINGS = {
  language: "auto",
  autoUpdateHighConfidence: true,
  promptMediumConfidence: true,
  resultPopupMode: "modal",
  includeMarkdownLinks: true,
  includeCanvas: true,
  includeYamlFrontmatter: true,
  simplifySelfLinks: false,
  migrationWindowSeconds: 60,
  similarityThreshold: 0.65,
  ignoredFolders: [],
  licenseToken: "",
  licenseApiUrl: "https://anchorsync.microglowclub.com",
  purchaseUrl: "https://anchorsync.microglowclub.com/#pricing"
};

// src/main.ts
var ObsidianVaultBackend = class {
  constructor(app) {
    this.app = app;
  }
  listFiles() {
    return this.app.vault.getFiles().map((file) => ({
      path: file.path,
      extension: file.extension
    }));
  }
  async readFile(path) {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof import_obsidian2.MarkdownView && leaf.view.file?.path === path && leaf.view.editor && typeof leaf.view.editor.getValue === "function") {
        return leaf.view.editor.getValue();
      }
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof import_obsidian2.TFile)) {
      throw new Error(`File not found: ${path}`);
    }
    return this.app.vault.read(file);
  }
  async writeFile(path, content) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof import_obsidian2.TFile)) {
      throw new Error(`File not found: ${path}`);
    }
    await this.app.vault.modify(file, content);
  }
  resolveLinkTarget(linkPath, sourcePath) {
    const resolved = this.app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath);
    return resolved ? resolved.path : null;
  }
};
var SmartLinkUpdaterPlugin = class extends import_obsidian2.Plugin {
  constructor() {
    super(...arguments);
    this.settings = { ...DEFAULT_SETTINGS };
    this.licenseStatus = { valid: false, tier: "free" };
    this.timers = /* @__PURE__ */ new Map();
    this.inFlight = /* @__PURE__ */ new Set();
    this.pendingRetry = /* @__PURE__ */ new Set();
    this.activeResultModal = null;
    this.isReady = false;
    this.lastActivePath = null;
    this.t = (key, params) => {
      return createTranslator(this.settings.language)(key, params);
    };
  }
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.licenseStatus = await verifyLicenseToken(this.settings.licenseToken);
    const backend = new ObsidianVaultBackend(this.app);
    this.engine = new SmartLinkUpdaterEngine(
      backend,
      this.settings,
      {
        onAutoUpdated: (report) => {
          this.presentUpdateReport(report);
        },
        onMediumCandidates: (candidates) => {
          this.presentMediumCandidates(candidates);
        },
        onNotice: (msg) => {
          new import_obsidian2.Notice(msg);
        }
      },
      this.licenseStatus.tier
    );
    this.addSettingTab(new SmartLinkUpdaterSettingTab(this.app, this));
    this.addCommand({
      id: "rebuild-link-migration-index",
      name: this.t("cmdRebuild"),
      callback: () => void this.rebuildIndex(true)
    });
    this.addCommand({
      id: "show-last-link-update-report",
      name: this.t("cmdShowLast"),
      callback: () => {
        const latest = this.engine.getLatestReport();
        if (!latest) {
          new import_obsidian2.Notice(this.t("noticeNoLastReport"));
          return;
        }
        this.openResultModal(latest);
      }
    });
    this.addCommand({
      id: "undo-last-link-update",
      name: this.t("cmdUndoLast"),
      callback: () => void this.undoLatest()
    });
    this.addCommand({
      id: "review-pending-migrations",
      name: this.t("cmdReviewPending"),
      callback: () => {
        if (!this.engine.getFeatureFlags().mediumConfidencePrompt) {
          this.openProUpgradeModal();
          return;
        }
        const pending = this.engine.getPendingConfirmations();
        if (pending.length === 0) {
          new import_obsidian2.Notice(this.t("noticeNoPending"));
          return;
        }
        this.presentMediumCandidates(pending);
      }
    });
    this.addCommand({
      id: "repair-broken-links-in-file",
      name: this.t("cmdRepairCurrent"),
      callback: async () => {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile || activeFile.extension !== "md") {
          new import_obsidian2.Notice(this.t("noticeOpenMdFirst"));
          return;
        }
        const res = await this.engine.repairBrokenLinksInFile(activeFile.path);
        if (!res) {
          new import_obsidian2.Notice(this.t("noticeNoBrokenCurrent"));
        }
      }
    });
    this.addCommand({
      id: "vault-broken-link-health-center",
      name: this.t("cmdVaultHealth"),
      callback: () => void this.openVaultHealthCenter()
    });
    this.addCommand({
      id: "show-link-updater-logs",
      name: this.t("cmdShowLogs"),
      callback: () => {
        new DiagnosticLogModal(
          this.app,
          this.t,
          () => this.engine.getDiagnosticLogs(),
          () => this.engine.clearDiagnosticLogs()
        ).open();
      }
    });
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof import_obsidian2.TFile && (file.extension === "md" || file.extension === "canvas")) {
          this.scheduleModify(file.path, 350);
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on("editor-change", (_editor, info) => {
        if (this.isReady && info.file instanceof import_obsidian2.TFile && info.file.extension === "md") {
          this.scheduleModify(info.file.path, 300);
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        const nextPath = leaf?.view instanceof import_obsidian2.MarkdownView && leaf.view.file ? leaf.view.file.path : null;
        if (this.isReady && this.lastActivePath && this.lastActivePath !== nextPath) {
          const prev = this.lastActivePath;
          const pendingTimer = this.timers.get(prev);
          if (pendingTimer !== void 0) {
            window.clearTimeout(pendingTimer);
            this.timers.delete(prev);
          }
          void this.processModify(prev);
        }
        this.lastActivePath = nextPath;
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (this.isReady && file instanceof import_obsidian2.TFile && (file.extension === "md" || file.extension === "canvas")) {
          void this.engine.handleFileCreate(file.path);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof import_obsidian2.TFile) {
          this.engine.handleFileDelete(file.path);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof import_obsidian2.TFile) {
          void this.engine.handleFileRename(oldPath, file.path);
        }
      })
    );
    this.app.workspace.onLayoutReady(() => {
      void this.rebuildIndex(false).then(() => {
        this.isReady = true;
      });
    });
    this.registerInterval(
      window.setInterval(() => {
        this.engine.expireQueues();
      }, 5e3)
    );
  }
  onunload() {
    for (const timer of this.timers.values()) {
      window.clearTimeout(timer);
    }
    this.timers.clear();
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.engine.updateSettings(this.settings);
  }
  async activateProKey(rawKey) {
    const deviceId = this.getStableDeviceId();
    const { token, result } = await activateLicense(
      rawKey,
      this.settings.licenseApiUrl,
      deviceId
    );
    if (result.valid && token) {
      this.settings.licenseToken = token;
      this.licenseStatus = result;
      this.engine.setPlanTier("pro");
      await this.saveSettings();
      new import_obsidian2.Notice(this.t("noticeProActivated", { email: result.payload?.email ?? "Pro" }));
    } else {
      new import_obsidian2.Notice(this.t("noticeProInvalid", { error: result.error ?? "Invalid" }));
    }
    return result;
  }
  async deactivateProKey() {
    this.settings.licenseToken = "";
    this.licenseStatus = { valid: false, tier: "free" };
    this.engine.setPlanTier("free");
    await this.saveSettings();
    new import_obsidian2.Notice(this.t("noticeProDeactivated"));
  }
  getStableDeviceId() {
    const key = "slu_device_id";
    try {
      let id = window.localStorage.getItem(key);
      if (!id) {
        id = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
        window.localStorage.setItem(key, id);
      }
      return id;
    } catch {
      return "obsidian-device";
    }
  }
  async rebuildIndex(showNotice) {
    const count = await this.engine.buildIndex();
    if (showNotice) {
      new import_obsidian2.Notice(this.t("noticeIndexed", { count }));
    }
  }
  async openVaultHealthCenter() {
    if (!this.engine.getFeatureFlags().vaultHealthCenter) {
      this.openProUpgradeModal();
      return;
    }
    const report = await this.engine.scanVaultBrokenLinks();
    new VaultHealthCheckModal(
      this.app,
      report,
      this.t,
      async (r, selections) => {
        await this.engine.applyHealthFixes(r, selections);
      },
      () => this.engine.scanVaultBrokenLinks()
    ).open();
  }
  openProUpgradeModal() {
    new ProUpgradeModal(this.app, this.t, this.settings.purchaseUrl, () => {
      const setting = this.app.setting;
      if (setting) {
        setting.open();
        setting.openTabById(this.manifest.id);
      }
    }).open();
  }
  scheduleModify(path, delayMs = 350) {
    const existing = this.timers.get(path);
    if (existing !== void 0) {
      window.clearTimeout(existing);
    }
    const timer = window.setTimeout(() => {
      this.timers.delete(path);
      void this.processModify(path);
    }, delayMs);
    this.timers.set(path, timer);
  }
  async processModify(path) {
    if (this.inFlight.has(path)) {
      this.pendingRetry.add(path);
      return;
    }
    this.inFlight.add(path);
    try {
      await this.engine.handleFileModify(path);
    } catch (err) {
      console.error("SmartLinkUpdater: modify error", path, err);
    } finally {
      this.inFlight.delete(path);
      if (this.pendingRetry.delete(path)) {
        this.scheduleModify(path, 100);
      }
    }
  }
  presentUpdateReport(report) {
    if (this.settings.resultPopupMode === "persistent-notice") {
      showPersistentResultNotice(
        this.app,
        report,
        this.t,
        () => this.openResultModal(report),
        () => this.undoBatches([report.id])
      );
      return;
    }
    this.openResultModal(report);
  }
  openResultModal(report) {
    if (this.activeResultModal) {
      this.activeResultModal.appendReport(report);
      return;
    }
    const modal = new LinkUpdateResultModal(
      this.app,
      report,
      this.t,
      (batchIds) => this.undoBatches(batchIds),
      () => {
        if (this.activeResultModal === modal) {
          this.activeResultModal = null;
        }
      }
    );
    this.activeResultModal = modal;
    modal.open();
  }
  presentMediumCandidates(candidates) {
    const modal = new MigrationConfirmModal(
      this.app,
      candidates,
      this.t,
      async (selectedIds, skippedIds) => {
        if (skippedIds.length > 0) {
          this.engine.dismissPendingConfirmations(skippedIds);
        }
        if (selectedIds.length > 0) {
          await this.engine.confirmPendingMigrations(selectedIds);
        }
      }
    );
    modal.open();
  }
  async undoBatches(batchIds) {
    let totalFiles = 0;
    let totalLinks = 0;
    for (const id of [...batchIds].reverse()) {
      const res = await this.engine.undoBatch(id);
      if (res) {
        totalFiles += res.restoredFiles;
        totalLinks += res.restoredLinks;
      }
    }
    if (totalFiles > 0) {
      new import_obsidian2.Notice(this.t("noticeUndoDone", { files: totalFiles, links: totalLinks }));
    }
  }
  async undoLatest() {
    const res = await this.engine.undoBatch();
    if (!res) {
      new import_obsidian2.Notice(this.t("noticeNoUndo"));
      return;
    }
    new import_obsidian2.Notice(
      this.t("noticeUndoLatestDone", {
        files: res.restoredFiles,
        links: res.restoredLinks
      })
    );
  }
};
var SmartLinkUpdaterSettingTab = class extends import_obsidian2.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    const t = this.plugin.t;
    const isPro = this.plugin.licenseStatus.tier === "pro";
    containerEl.empty();
    containerEl.createEl("h2", { text: t("settingsTitle") });
    containerEl.createEl("h3", { text: t("settingsLicenseHeading") });
    const planDesc = isPro ? t("settingsPlanPro", {
      email: this.plugin.licenseStatus.payload?.email ?? "Pro",
      keyId: this.plugin.licenseStatus.payload?.keyId ?? "-"
    }) : t("settingsPlanFree");
    new import_obsidian2.Setting(containerEl).setName(t("settingsCurrentPlan")).setDesc(planDesc).addButton((btn) => {
      if (isPro) {
        btn.setButtonText(t("btnDeactivate")).onClick(async () => {
          await this.plugin.deactivateProKey();
          this.display();
        });
      } else {
        btn.setButtonText(t("btnBuyPro")).setCta().onClick(() => {
          this.plugin.openProUpgradeModal();
        });
      }
    });
    if (!isPro) {
      let draftKey = "";
      new import_obsidian2.Setting(containerEl).setName(t("settingsLicenseKey")).setDesc(t("settingsLicenseKeyDesc")).addText((text) => {
        text.setPlaceholder(t("settingsLicensePlaceholder")).onChange((val) => {
          draftKey = val;
        });
      }).addButton((btn) => {
        btn.setButtonText(t("btnActivate")).setCta().onClick(async () => {
          const res = await this.plugin.activateProKey(draftKey);
          if (res.valid)
            this.display();
        });
      });
      new import_obsidian2.Setting(containerEl).setName(t("settingsLicenseApi")).setDesc(t("settingsLicenseApiDesc")).addText(
        (text) => text.setPlaceholder("https://api.yourdomain.com").setValue(this.plugin.settings.licenseApiUrl).onChange(async (val) => {
          this.plugin.settings.licenseApiUrl = val.trim();
          await this.plugin.saveSettings();
        })
      );
    }
    containerEl.createEl("h3", { text: t("settingsGeneralHeading") });
    new import_obsidian2.Setting(containerEl).setName(t("settingsLang")).setDesc(t("settingsLangDesc")).addDropdown(
      (dropdown) => dropdown.addOption("auto", "Auto").addOption("zh", "\u7B80\u4F53\u4E2D\u6587").addOption("en", "English").setValue(this.plugin.settings.language).onChange(async (value) => {
        this.plugin.settings.language = value;
        await this.plugin.saveSettings();
        this.display();
      })
    );
    new import_obsidian2.Setting(containerEl).setName(t("settingsAutoHigh")).setDesc(t("settingsAutoHighDesc")).addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.autoUpdateHighConfidence).onChange(async (value) => {
        this.plugin.settings.autoUpdateHighConfidence = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian2.Setting(containerEl).setName(t("settingsPopupMode")).setDesc(t("settingsPopupModeDesc")).addDropdown(
      (dropdown) => dropdown.addOption("modal", t("settingsPopupModal")).addOption("persistent-notice", t("settingsPopupNotice")).setValue(this.plugin.settings.resultPopupMode).onChange(async (value) => {
        this.plugin.settings.resultPopupMode = value;
        await this.plugin.saveSettings();
      })
    );
    containerEl.createEl("h3", { text: t("settingsProFeaturesHeading") });
    const proLabel = (label) => isPro ? label : `${t("settingsProBadge")} ${label}`;
    const addProToggle = (name, desc, getVal, setVal) => {
      new import_obsidian2.Setting(containerEl).setName(proLabel(name)).setDesc(desc).addToggle(
        (toggle) => toggle.setValue(isPro && getVal()).onChange(async (value) => {
          if (!isPro) {
            toggle.setValue(false);
            this.plugin.openProUpgradeModal();
            return;
          }
          setVal(value);
          await this.plugin.saveSettings();
        })
      );
    };
    addProToggle(
      t("settingsIncludeMd"),
      t("settingsIncludeMdDesc"),
      () => this.plugin.settings.includeMarkdownLinks,
      (v) => {
        this.plugin.settings.includeMarkdownLinks = v;
      }
    );
    addProToggle(
      t("settingsPromptMedium"),
      t("settingsPromptMediumDesc"),
      () => this.plugin.settings.promptMediumConfidence,
      (v) => {
        this.plugin.settings.promptMediumConfidence = v;
      }
    );
    addProToggle(
      t("settingsIncludeYaml"),
      t("settingsIncludeYamlDesc"),
      () => this.plugin.settings.includeYamlFrontmatter,
      (v) => {
        this.plugin.settings.includeYamlFrontmatter = v;
      }
    );
    addProToggle(
      t("settingsIncludeCanvas"),
      t("settingsIncludeCanvasDesc"),
      () => this.plugin.settings.includeCanvas,
      (v) => {
        this.plugin.settings.includeCanvas = v;
      }
    );
    new import_obsidian2.Setting(containerEl).setName(t("settingsSimplifySelf")).setDesc(t("settingsSimplifySelfDesc")).addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.simplifySelfLinks).onChange(async (value) => {
        this.plugin.settings.simplifySelfLinks = value;
        await this.plugin.saveSettings();
      })
    );
    containerEl.createEl("h3", { text: t("settingsTuningHeading") });
    new import_obsidian2.Setting(containerEl).setName(t("settingsWindow")).setDesc(t("settingsWindowDesc")).addSlider(
      (slider) => slider.setLimits(10, 300, 10).setValue(this.plugin.settings.migrationWindowSeconds).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.migrationWindowSeconds = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian2.Setting(containerEl).setName(t("settingsSimilarity")).setDesc(t("settingsSimilarityDesc")).addSlider(
      (slider) => slider.setLimits(0.5, 0.95, 0.05).setValue(this.plugin.settings.similarityThreshold).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.similarityThreshold = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian2.Setting(containerEl).setName(t("settingsIgnoredFolders")).setDesc(t("settingsIgnoredFoldersDesc")).addTextArea(
      (text) => text.setPlaceholder("Templates\nArchive").setValue(this.plugin.settings.ignoredFolders.join("\n")).onChange(async (value) => {
        this.plugin.settings.ignoredFolders = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian2.Setting(containerEl).setName(t("settingsRebuild")).setDesc(t("settingsRebuildDesc")).addButton(
      (button) => button.setButtonText(t("btnRebuildNow")).onClick(() => {
        void this.plugin.rebuildIndex(true);
      })
    );
  }
};
