import { Snapshot, Target } from "./types";

/**
 * Strip basic inline Markdown decorations from a heading for relaxed comparison
 * while keeping actual wording intact.
 */
export function normalizeHeadingText(heading: string): string {
  return heading
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalize block or section body text into a stable comparison string.
 */
export function normalizeBodyText(value: string): string {
  return value
    .replace(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/gm, "")
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Compute Dice similarity coefficient over character bigrams (handles CJK & Latin well).
 */
export function computeTextSimilarity(a: string, b: string): number {
  const normA = normalizeBodyText(a).toLocaleLowerCase();
  const normB = normalizeBodyText(b).toLocaleLowerCase();
  if (!normA && !normB) return 1;
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  if (normA.length < 2 || normB.length < 2) {
    return normA === normB ? 1 : 0;
  }

  const bigramsA = new Map<string, number>();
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
  return (2 * intersection) / totalBigrams;
}

export interface LineMask {
  inFrontmatter: boolean;
  inCodeFence: boolean;
}

/**
 * Scan lines once to determine which lines belong to YAML frontmatter or fenced code blocks.
 */
export function computeLineMasks(lines: string[]): {
  masks: LineMask[];
  frontmatterEndLine: number;
} {
  const masks: LineMask[] = [];
  let inFrontmatter = false;
  let frontmatterClosed = false;
  let frontmatterEndLine = -1;
  let fenceChar: "`" | "~" | null = null;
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
      const char = marker[0] as "`" | "~";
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

const MAX_SNIPPET_LEN = 400;

/**
 * Fast deterministic 64-bit hex hash (dual 32-bit FNV-1a with different seeds)
 * so exact equality works on arbitrarily large sections without storing full text.
 */
export function hashNormalizedBody(text: string): string {
  if (!text) return "";
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

/**
 * Parse a markdown file into a lightweight structural Snapshot (no full content stored).
 */
export function createSnapshot(
  content: string,
  path: string,
  referencedPaths: string[] = [],
): Snapshot {
  const lines = content.split(/\r?\n/);
  const { masks } = computeLineMasks(lines);

  interface RawHeading {
    line: number;
    level: number;
    label: string;
    headingPath: string[];
  }

  const rawHeadings: RawHeading[] = [];
  const stack: Array<{ level: number; label: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    if (masks[i].inFrontmatter || masks[i].inCodeFence) continue;
    const match = lines[i].match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!match) continue;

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
      headingPath: stack.map((item) => item.label),
    });
  }

  const headings: Target[] = [];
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
      identity: `${current.level}\u0000${current.headingPath.join("\u0001")}\u0000${bodyHash}\u0000${fullBody.length}`,
      lineNumber: current.line + 1,
    });
  }

  const blocks: Target[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (masks[i].inFrontmatter || masks[i].inCodeFence) continue;
    const line = lines[i];
    const match = line.match(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/);
    if (!match) continue;

    const blockId = match[1];
    let blockText = line.slice(0, match.index).trim();
    if (!blockText) {
      let prior = i - 1;
      while (prior >= 0 && !lines[prior].trim()) prior--;
      if (prior >= 0) {
        if (masks[prior].inCodeFence) {
          const collected: string[] = [];
          for (let j = prior; j >= 0 && masks[j].inCodeFence; j--) {
            collected.unshift(lines[j]);
          }
          blockText = collected.join("\n");
        } else if (!/^\s{0,3}#{1,6}\s/.test(lines[prior])) {
          const collected = [lines[prior].trim()];
          for (let j = prior - 1; j >= 0 && lines[j].trim() && !masks[j].inFrontmatter && !masks[j].inCodeFence; j--) {
            if (/^\s{0,3}#{1,6}\s/.test(lines[j])) break;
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
      identity: `${blockId}\u0000${bodyHash}`,
      lineNumber: i + 1,
    });
  }

  return { path, headings, blocks, referencedPaths };
}
