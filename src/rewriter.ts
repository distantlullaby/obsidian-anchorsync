import { computeLineMasks, normalizeHeadingText } from "./parser";
import { LinkKind, LinkUpdateDetail, Migration, SmartLinkUpdaterSettings } from "./types";

interface Span {
  start: number;
  end: number;
}

export interface RewriteContext {
  sourcePath: string;
  settings: Pick<
    SmartLinkUpdaterSettings,
    "includeMarkdownLinks" | "includeYamlFrontmatter" | "includeCanvas" | "simplifySelfLinks"
  >;
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null;
  allFilePaths: string[];
}

export interface RewriteResult {
  content: string;
  count: number;
  details: LinkUpdateDetail[];
}

/**
 * Compute character ranges for fenced code blocks and inline code spans
 * so links inside code are never rewritten.
 */
export function findProtectedCodeSpans(content: string): {
  codeSpans: Span[];
  frontmatterSpan: Span | null;
} {
  const lines = content.split(/\r?\n/);
  const { masks, frontmatterEndLine } = computeLineMasks(lines);

  const lineStarts: number[] = [];
  let cursor = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(cursor);
    cursor += lines[i].length;
    // Account for \r\n or \n
    if (cursor < content.length && content[cursor] === "\r") cursor++;
    if (cursor < content.length && content[cursor] === "\n") cursor++;
  }

  const codeSpans: Span[] = [];
  let frontmatterSpan: Span | null = null;
  if (frontmatterEndLine >= 0) {
    const endLineEnd =
      lineStarts[frontmatterEndLine] + lines[frontmatterEndLine].length;
    frontmatterSpan = { start: 0, end: endLineEnd };
  }

  // Fenced code blocks
  let fenceStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (masks[i].inCodeFence && fenceStart === -1) {
      fenceStart = lineStarts[i];
    } else if (!masks[i].inCodeFence && fenceStart !== -1) {
      const prevEnd = lineStarts[i - 1] + lines[i - 1].length;
      codeSpans.push({ start: fenceStart, end: prevEnd });
      fenceStart = -1;
    }
  }
  if (fenceStart !== -1) {
    codeSpans.push({ start: fenceStart, end: content.length });
  }

  // Inline code spans outside frontmatter and fenced code blocks
  let i = frontmatterSpan ? frontmatterSpan.end : 0;
  while (i < content.length) {
    const insideFence = codeSpans.some((s) => i >= s.start && i <= s.end);
    if (insideFence) {
      const hit = codeSpans.find((s) => i >= s.start && i <= s.end)!;
      i = hit.end + 1;
      continue;
    }

    if (content[i] === "`" && (i === 0 || content[i - 1] !== "\\")) {
      let tickCount = 1;
      while (i + tickCount < content.length && content[i + tickCount] === "`") {
        tickCount++;
      }
      // Find matching closing backtick run of exact same length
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

function isInsideSpans(index: number, spans: Span[]): boolean {
  for (const s of spans) {
    if (index >= s.start && index < s.end) return true;
    if (s.start > index) break;
  }
  return false;
}

function getLineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content[i] === "\n") line++;
  }
  return line;
}

/**
 * Rewrite all supported link types in a Markdown document for a given Migration.
 */
export function rewriteMarkdownDocument(
  content: string,
  migration: Migration,
  ctx: RewriteContext,
): RewriteResult {
  const { codeSpans, frontmatterSpan } = findProtectedCodeSpans(content);
  const details: LinkUpdateDetail[] = [];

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
  const bodyProtected: Span[] = codeSpans
    .filter((s) => s.end > bodyStart)
    .map((s) => ({
      start: Math.max(0, s.start - bodyStart),
      end: Math.max(0, s.end - bodyStart),
    }));

  const lineOffset = frontmatterSpan ? getLineNumberAt(content, bodyStart) - 1 : 0;

  const wikiResult = rewriteWikiInBody(body, bodyProtected, migration, ctx, lineOffset);
  details.push(...wikiResult.details);

  if (!ctx.settings.includeMarkdownLinks) {
    return {
      content: updatedFrontmatter + wikiResult.content,
      count: details.length,
      details,
    };
  }

  // Recompute protected spans after wiki replacements shifted string offsets
  const refreshedSpansAfterWiki = shiftProtectedAfterRewrites(wikiResult.content, bodyStart === 0 ? true : false);

  const mdInlineResult = rewriteMarkdownInlineInBody(
    wikiResult.content,
    refreshedSpansAfterWiki,
    migration,
    ctx,
    lineOffset,
  );
  const refreshedSpansAfterInline = shiftProtectedAfterRewrites(mdInlineResult.content, bodyStart === 0 ? true : false);

  const mdRefResult = rewriteMarkdownRefDefinitions(
    mdInlineResult.content,
    refreshedSpansAfterInline,
    migration,
    ctx,
    lineOffset,
  );

  details.push(...mdInlineResult.details, ...mdRefResult.details);

  return {
    content: updatedFrontmatter + mdRefResult.content,
    count: details.length,
    details,
  };
}

function shiftProtectedAfterRewrites(body: string, hasPossibleFrontmatter: boolean): Span[] {
  // Body has no frontmatter when sliced, so parse code spans directly on body if !hasPossibleFrontmatter
  if (!hasPossibleFrontmatter) {
    return findProtectedCodeSpans(`\n${body}`).codeSpans.map((s) => ({
      start: Math.max(0, s.start - 1),
      end: Math.max(0, s.end - 1),
    }));
  }
  return findProtectedCodeSpans(body).codeSpans;
}

function rewriteYamlFrontmatter(
  frontmatter: string,
  migration: Migration,
  ctx: RewriteContext,
): RewriteResult {
  const details: LinkUpdateDetail[] = [];
  const lines = frontmatter.split(/\r?\n/);
  const lineEnding = frontmatter.includes("\r\n") ? "\r\n" : "\n";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 || line.trim() === "---" || line.trim() === "...") continue;
    if (/^\s*#/.test(line)) continue;

    let updatedLine = line;
    // Update quoted or explicit wikilinks inside YAML values
    updatedLine = updatedLine.replace(
      /(!?\[\[)([^\]]+)(\]\])/g,
      (whole, open: string, inner: string, close: string) => {
        const pipe = inner.indexOf("|");
        const escapedPipe = pipe > 0 && inner[pipe - 1] === "\\";
        const destEnd = pipe < 0 ? inner.length : escapedPipe ? pipe - 1 : pipe;
        const dest = inner.slice(0, destEnd);
        const rewritten = rewriteDestination(dest.trim(), ctx, migration, false, false);
        if (!rewritten) return whole;
        const spacing = dest.startsWith(" ") ? " " : "";
        const aliasPart = pipe < 0 ? "" : inner.slice(destEnd);
        const nextWhole = `${open}${spacing}${rewritten}${aliasPart}${close}`;
        details.push({
          sourceFile: ctx.sourcePath,
          lineNumber: i + 1,
          linkKind: "yaml-wiki",
          oldRaw: whole,
          newRaw: nextWhole,
        });
        return nextWhole;
      },
    );

    // Update Markdown links inside quoted YAML string values
    updatedLine = updatedLine.replace(
      /("[^"\n]*"|'[^'\n]*')/g,
      (quoted) => {
        const quoteChar = quoted[0];
        const innerVal = quoted.slice(1, -1);
        const replaced = innerVal.replace(
          /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?(\))/g,
          (whole, open: string, wrappedDest: string, title: string | undefined, close: string) => {
            const wrapped = wrappedDest.startsWith("<") && wrappedDest.endsWith(">");
            const dest = wrapped ? wrappedDest.slice(1, -1) : wrappedDest;
            const rewritten = rewriteDestination(dest, ctx, migration, true, false);
            if (!rewritten) return whole;
            const nextWhole = `${open}${wrapped ? `<${rewritten}>` : rewritten}${title ?? ""}${close}`;
            details.push({
              sourceFile: ctx.sourcePath,
              lineNumber: i + 1,
              linkKind: "yaml-markdown",
              oldRaw: whole,
              newRaw: nextWhole,
            });
            return nextWhole;
          },
        );
        return `${quoteChar}${replaced}${quoteChar}`;
      },
    );

    lines[i] = updatedLine;
  }

  return {
    content: lines.join(lineEnding),
    count: details.length,
    details,
  };
}

function rewriteWikiInBody(
  body: string,
  protectedSpans: Span[],
  migration: Migration,
  ctx: RewriteContext,
  lineOffset: number,
): RewriteResult {
  const details: LinkUpdateDetail[] = [];
  const regex = /(!?\[\[)([^\]]+)(\]\])/g;

  const content = body.replace(
    regex,
    (whole: string, open: string, inner: string, close: string, offset: number) => {
      if (isInsideSpans(offset, protectedSpans)) return whole;
      if (offset > 0 && body[offset - 1] === "\\") return whole;

      const pipe = inner.indexOf("|");
      const escapedPipe = pipe > 0 && inner[pipe - 1] === "\\";
      const destEnd = pipe < 0 ? inner.length : escapedPipe ? pipe - 1 : pipe;
      const destination = inner.slice(0, destEnd);
      const updated = rewriteDestination(destination.trim(), ctx, migration, false, false);
      if (!updated) return whole;

      const spacing = destination.startsWith(" ") ? " " : "";
      const aliasPart = pipe < 0 ? "" : inner.slice(destEnd);
      const nextWhole = `${open}${spacing}${updated}${aliasPart}${close}`;
      details.push({
        sourceFile: ctx.sourcePath,
        lineNumber: lineOffset + getLineNumberAt(body, offset),
        linkKind: open.startsWith("!") ? "wiki-embed" : "wiki",
        oldRaw: whole,
        newRaw: nextWhole,
      });
      return nextWhole;
    },
  );

  return { content, count: details.length, details };
}

function rewriteMarkdownInlineInBody(
  body: string,
  protectedSpans: Span[],
  migration: Migration,
  ctx: RewriteContext,
  lineOffset: number,
): RewriteResult {
  const details: LinkUpdateDetail[] = [];
  const regex = /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?(\))/g;

  const content = body.replace(
    regex,
    (
      whole: string,
      open: string,
      wrappedDest: string,
      title: string | undefined,
      close: string,
      offset: number,
    ) => {
      if (isInsideSpans(offset, protectedSpans)) return whole;
      if (offset > 0 && body[offset - 1] === "\\") return whole;

      const wrapped = wrappedDest.startsWith("<") && wrappedDest.endsWith(">");
      const destination = wrapped ? wrappedDest.slice(1, -1) : wrappedDest;
      const updated = rewriteDestination(destination, ctx, migration, true, false);
      if (!updated) return whole;

      const nextWhole = `${open}${wrapped ? `<${updated}>` : updated}${title ?? ""}${close}`;
      details.push({
        sourceFile: ctx.sourcePath,
        lineNumber: lineOffset + getLineNumberAt(body, offset),
        linkKind: open.startsWith("!") ? "markdown-embed" : "markdown",
        oldRaw: whole,
        newRaw: nextWhole,
      });
      return nextWhole;
    },
  );

  return { content, count: details.length, details };
}

function rewriteMarkdownRefDefinitions(
  body: string,
  protectedSpans: Span[],
  migration: Migration,
  ctx: RewriteContext,
  lineOffset: number,
): RewriteResult {
  const details: LinkUpdateDetail[] = [];
  const regex = /^(\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*)(<[^>]+>|[^\s]+)(\s+(?:"[^"]*"|'[^']*'))?(\s*)$/gm;

  const content = body.replace(
    regex,
    (
      whole: string,
      prefix: string,
      wrappedDest: string,
      title: string | undefined,
      suffix: string,
      offset: number,
    ) => {
      if (isInsideSpans(offset, protectedSpans)) return whole;

      const wrapped = wrappedDest.startsWith("<") && wrappedDest.endsWith(">");
      const destination = wrapped ? wrappedDest.slice(1, -1) : wrappedDest;
      const updated = rewriteDestination(destination, ctx, migration, true, false);
      if (!updated) return whole;

      const nextWhole = `${prefix}${wrapped ? `<${updated}>` : updated}${title ?? ""}${suffix}`;
      details.push({
        sourceFile: ctx.sourcePath,
        lineNumber: lineOffset + getLineNumberAt(body, offset),
        linkKind: "markdown-ref",
        oldRaw: whole.trim(),
        newRaw: nextWhole.trim(),
      });
      return nextWhole;
    },
  );

  return { content, count: details.length, details };
}

/**
 * Rewrite links inside an Obsidian .canvas JSON file (both file nodes and text nodes).
 */
export function rewriteCanvasDocument(
  content: string,
  migration: Migration,
  ctx: RewriteContext,
): RewriteResult {
  let parsed: { nodes?: Array<Record<string, unknown>> };
  try {
    parsed = JSON.parse(content) as { nodes?: Array<Record<string, unknown>> };
  } catch {
    return { content, count: 0, details: [] };
  }
  if (!parsed || !Array.isArray(parsed.nodes)) {
    return { content, count: 0, details: [] };
  }

  const details: LinkUpdateDetail[] = [];
  let changed = false;

  for (let idx = 0; idx < parsed.nodes.length; idx++) {
    const node = parsed.nodes[idx];
    if (!node || typeof node !== "object") continue;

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
          newRaw: updated,
        });
      }
    } else if (node.type === "text" && typeof node.text === "string") {
      const textResult = rewriteMarkdownDocument(node.text, migration, {
        ...ctx,
        settings: { ...ctx.settings, includeYamlFrontmatter: false },
      });
      if (textResult.count > 0) {
        node.text = textResult.content;
        changed = true;
        for (const d of textResult.details) {
          details.push({
            ...d,
            linkKind: "canvas-text",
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
    details,
  };
}

function detectJsonIndent(raw: string): string | number {
  const match = raw.match(/\n([ \t]+)"/);
  if (!match) return "\t";
  return match[1];
}

/**
 * Check if a destination string points to oldPath and matches the migrated fragment,
 * and return the rewritten destination string (or null if unchanged/unmatched).
 */
export function rewriteDestination(
  rawDestination: string,
  ctx: RewriteContext,
  migration: Migration,
  markdownSyntax: boolean,
  alwaysKeepFullVaultPath: boolean,
): string | null {
  if (!rawDestination) return null;
  // Never touch external URLs (http:, https:, mailto:, obsidian:, etc.)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDestination)) return null;

  const hashIndex = rawDestination.indexOf("#");
  const rawPath = hashIndex < 0 ? rawDestination : rawDestination.slice(0, hashIndex);
  const rawFragment = hashIndex < 0 ? "" : rawDestination.slice(hashIndex + 1);
  const decodedPath = safeDecode(rawPath);

  if (!pointsToFile(decodedPath, ctx.sourcePath, migration.oldPath, ctx.resolveLinkTarget)) {
    return null;
  }

  let fragment = safeDecode(rawFragment);
  if (migration.kind === "heading") {
    if (!fragment) return null;
    const rewrittenFrag = rewriteHeadingFragment(fragment, migration);
    if (rewrittenFrag === null) return null;
    fragment = rewrittenFrag;
  } else if (migration.kind === "block") {
    if (fragment.trim().toLowerCase() !== `^${migration.oldLabel.toLowerCase()}`) return null;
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
    allFilePaths: ctx.allFilePaths,
  });

  const shouldPercentEncode = markdownSyntax && /%[0-9A-Fa-f]{2}/.test(rawDestination);
  const finalPath = markdownSyntax
    ? shouldPercentEncode
      ? encodePath(nextPath)
      : encodeMarkdownMinimalPath(nextPath)
    : nextPath;
  const finalFragment = fragment
    ? `#${
        markdownSyntax
          ? shouldPercentEncode
            ? encodeFragment(fragment)
            : encodeMarkdownMinimalFragment(fragment)
          : fragment
      }`
    : "";
  const result = `${finalPath}${finalFragment}`;
  return result === rawDestination ? null : result;
}

function formatMigratedSegment(
  existingPart: string,
  oldSegment: string,
  newSegment: string,
): string {
  if (sameHeading(oldSegment, newSegment)) {
    return existingPart;
  }
  const hasRawDecorations = /[*_~`]|\[\[|\]\(/ .test(existingPart);
  return hasRawDecorations ? newSegment : normalizeHeadingText(newSegment);
}

function rewriteHeadingFragment(fragment: string, migration: Migration): string | null {
  if (fragment.startsWith("^")) return null;
  const parts = fragment.split("#").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  const oldPath = migration.oldHeadingPath;
  const newPath = migration.newHeadingPath;

  // 1. Exact full heading-path match (e.g. "Parent#Child")
  if (oldPath && oldPath.length > 0 && parts.length === oldPath.length) {
    const allMatch = parts.every((part, idx) => sameHeading(part, oldPath[idx]));
    if (allMatch) {
      const nextSegs = newPath && newPath.length === oldPath.length ? newPath : [migration.newLabel];
      return parts
        .map((part, idx) =>
          formatMigratedSegment(part, oldPath[idx], nextSegs[idx] ?? migration.newLabel),
        )
        .join("#");
    }
  }

  // 2. Single heading match
  if (parts.length === 1) {
    if (sameHeading(parts[0], migration.oldLabel)) {
      return formatMigratedSegment(parts[0], migration.oldLabel, migration.newLabel);
    }
    return null;
  }

  // 3. Partial trailing chain match (e.g. "Parent#Child" inside deeper tree)
  const last = parts[parts.length - 1];
  if (sameHeading(last, migration.oldLabel)) {
    if (oldPath && oldPath.length >= parts.length) {
      const offset = oldPath.length - parts.length;
      const suffixMatch = parts.every((p, idx) => sameHeading(p, oldPath[offset + idx]));
      if (suffixMatch && newPath && newPath.length >= parts.length) {
        const newOffset = newPath.length - parts.length;
        return parts
          .map((part, idx) =>
            formatMigratedSegment(
              part,
              oldPath[offset + idx],
              newPath[newOffset + idx],
            ),
          )
          .join("#");
      }
    }
    parts[parts.length - 1] = formatMigratedSegment(
      last,
      migration.oldLabel,
      migration.newLabel,
    );
    return parts.join("#");
  }

  return null;
}

function computeNextLinkPath(opts: {
  rawPath: string;
  decodedPath: string;
  sourcePath: string;
  oldPath: string;
  newPath: string;
  markdownSyntax: boolean;
  alwaysKeepFullVaultPath: boolean;
  simplifySelfLinks: boolean;
  allFilePaths: string[];
}): string {
  const {
    rawPath,
    decodedPath,
    sourcePath,
    oldPath,
    newPath,
    markdownSyntax,
    alwaysKeepFullVaultPath,
    simplifySelfLinks,
    allFilePaths,
  } = opts;

  // Case 1: Self-link moving within the same file
  if (!rawPath && oldPath === newPath) {
    return "";
  }

  // Case 2: Link now points into sourcePath itself and user prefers self-link simplification
  if (simplifySelfLinks && newPath === sourcePath && !alwaysKeepFullVaultPath) {
    return "";
  }

  // Case 3: Canvas file node always keeps full vault-relative path
  if (alwaysKeepFullVaultPath) {
    const hadExtension = /\.md$/i.test(decodedPath);
    return hadExtension ? newPath : newPath.replace(/\.md$/i, "");
  }

  // Case 4: Was self-link (#heading), target moved out to another file -> must add path
  if (!rawPath && oldPath !== newPath) {
    if (markdownSyntax) {
      const rel = relativePath(sourcePath, newPath);
      return rel.startsWith("../") || rel.startsWith("./") ? rel : `./${rel}`;
    }
    return shortNameIfUnique(newPath, allFilePaths).replace(/\.md$/i, "");
  }

  // Case 5: Standard cross-file path preservation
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

function shortNameIfUnique(targetPath: string, allFilePaths: string[]): string {
  const baseName = targetPath.split("/").pop() ?? targetPath;
  const duplicates = allFilePaths.filter((p) => (p.split("/").pop() ?? p) === baseName);
  if (duplicates.length <= 1) {
    return baseName;
  }
  return targetPath;
}

export function pointsToFile(
  linkPath: string,
  sourcePath: string,
  targetFilePath: string,
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null,
): boolean {
  if (!linkPath) return sourcePath === targetFilePath;

  const resolved = resolveLinkTarget(linkPath, sourcePath);
  if (resolved) return resolved === targetFilePath;

  const normalized = normalizeLinkPath(linkPath).replace(/\.md$/i, "");
  const targetNoExt = targetFilePath.replace(/\.md$/i, "");

  if (normalized === targetNoExt) return true;

  // Handle relative paths like ./FileA or ../Folder/FileA
  if (linkPath.startsWith("./") || linkPath.startsWith("../")) {
    const resolvedRel = resolveRelativePath(sourcePath, linkPath).replace(/\.md$/i, "");
    return resolvedRel === targetNoExt;
  }

  if (normalized.includes("/")) return false;
  const targetBase = targetNoExt.split("/").pop();
  return normalized === targetBase;
}

function normalizeLinkPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "");
}

function resolveRelativePath(sourcePath: string, relLink: string): string {
  const baseParts = sourcePath.split("/").slice(0, -1);
  const relParts = relLink.replace(/\\/g, "/").split("/");
  for (const part of relParts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (baseParts.length > 0) baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}

/**
 * Check if any link in a markdown or canvas file targets `filePath` (used for backlink pre-filtering).
 */
export function fileHasReferenceTo(
  content: string,
  extension: string,
  sourcePath: string,
  targetFilePath: string,
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null,
): boolean {
  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content) as { nodes?: Array<Record<string, unknown>> };
      if (!parsed || !Array.isArray(parsed.nodes)) return false;
      for (const node of parsed.nodes) {
        if (node.type === "file" && typeof node.file === "string") {
          if (pointsToFile(node.file, sourcePath, targetFilePath, resolveLinkTarget)) {
            return true;
          }
        }
        if (node.type === "text" && typeof node.text === "string") {
          if (fileHasReferenceTo(node.text, "md", sourcePath, targetFilePath, resolveLinkTarget)) {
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
  let match: RegExpExecArray | null;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const inner = match[1];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    const dest = inner.slice(0, destEnd).trim();
    const rawPath = dest.includes("#") ? dest.slice(0, dest.indexOf("#")) : dest;
    if (pointsToFile(safeDecode(rawPath), sourcePath, targetFilePath, resolveLinkTarget)) {
      return true;
    }
  }

  const mdRegex = /!?\[(?:[^\]\\]|\\.)*\]\((<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[1];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(dest)) continue;
    const rawPath = dest.includes("#") ? dest.slice(0, dest.indexOf("#")) : dest;
    if (pointsToFile(safeDecode(rawPath), sourcePath, targetFilePath, resolveLinkTarget)) {
      return true;
    }
  }

  const refRegex = /^\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[1];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(dest)) continue;
    const rawPath = dest.includes("#") ? dest.slice(0, dest.indexOf("#")) : dest;
    if (pointsToFile(safeDecode(rawPath), sourcePath, targetFilePath, resolveLinkTarget)) {
      return true;
    }
  }

  return false;
}

/**
 * Check if a markdown or canvas file contains a link specifically referencing a Target
 * (heading or block id) inside `target.path`.
 */
export function fileReferencesTarget(
  content: string,
  extension: string,
  sourcePath: string,
  targetPath: string,
  kind: "heading" | "block",
  label: string,
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null,
): boolean {
  const matchesDestination = (rawDestination: string): boolean => {
    if (!rawDestination) return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDestination)) return false;
    const hashIdx = rawDestination.indexOf("#");
    if (hashIdx < 0) return false;
    const rawPath = rawDestination.slice(0, hashIdx);
    const rawFrag = safeDecode(rawDestination.slice(hashIdx + 1));
    if (!pointsToFile(safeDecode(rawPath), sourcePath, targetPath, resolveLinkTarget)) {
      return false;
    }
    if (kind === "block") {
      return rawFrag.trim().toLowerCase() === `^${label.toLowerCase()}`;
    }
    if (rawFrag.startsWith("^")) return false;
    const parts = rawFrag.split("#").map((p) => p.trim()).filter(Boolean);
    return parts.some((p) => sameHeading(p, label));
  };

  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content) as { nodes?: Array<Record<string, unknown>> };
      if (!parsed || !Array.isArray(parsed.nodes)) return false;
      for (const node of parsed.nodes) {
        if (node.type === "file" && typeof node.file === "string") {
          const subpath = typeof node.subpath === "string" ? node.subpath : "";
          if (matchesDestination(`${node.file}${subpath}`)) return true;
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
  let match: RegExpExecArray | null;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const inner = match[1];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    const dest = inner.slice(0, destEnd).trim();
    if (matchesDestination(dest)) return true;
  }

  const mdRegex = /!?\[(?:[^\]\\]|\\.)*\]\((<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[1];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    if (matchesDestination(dest)) return true;
  }

  const refRegex = /^\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[1];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    if (matchesDestination(dest)) return true;
  }

  return false;
}

function sameHeading(a: string, b: string): boolean {
  const normA = a.trim().toLocaleLowerCase();
  const normB = b.trim().toLocaleLowerCase();
  if (normA === normB) return true;
  return (
    normalizeHeadingText(a).toLocaleLowerCase() ===
    normalizeHeadingText(b).toLocaleLowerCase()
  );
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function encodePath(value: string): string {
  if (!value) return "";
  return value
    .split("/")
    .map((part) => (part === "." || part === ".." || part === "" ? part : encodeURIComponent(part)))
    .join("/");
}

function encodeFragment(value: string): string {
  if (value.startsWith("^")) return `^${encodeURIComponent(value.slice(1))}`;
  return value
    .split("#")
    .map((part) => encodeURIComponent(part))
    .join("#");
}

function encodeMarkdownMinimalPath(value: string): string {
  if (!value) return "";
  return value
    .replace(/ /g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/#/g, "%23");
}

function encodeMarkdownMinimalFragment(value: string): string {
  return value
    .replace(/ /g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
}

function relativePath(sourcePath: string, targetPath: string): string {
  const sourceParts = sourcePath.split("/").slice(0, -1);
  const targetParts = targetPath.split("/");
  while (sourceParts.length && targetParts.length && sourceParts[0] === targetParts[0]) {
    sourceParts.shift();
    targetParts.shift();
  }
  return [...sourceParts.map(() => ".."), ...targetParts].join("/");
}

export interface ExtractedSubpathLink {
  lineNumber: number;
  linkKind: LinkKind;
  rawLink: string;
  targetPath: string;
  targetKind: "heading" | "block";
  label: string;
}

function resolveAnyFilePath(
  linkPath: string,
  sourcePath: string,
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null,
  allFilePaths: string[],
): string | null {
  if (!linkPath) return sourcePath;
  const resolved = resolveLinkTarget(linkPath, sourcePath);
  if (resolved) return resolved;

  const decoded = safeDecode(linkPath);
  const normalized = normalizeLinkPath(decoded).replace(/\.md$/i, "");

  if (decoded.startsWith("./") || decoded.startsWith("../")) {
    const resolvedRel = resolveRelativePath(sourcePath, decoded).replace(/\.md$/i, "");
    const hit = allFilePaths.find((p) => p.replace(/\.md$/i, "") === resolvedRel);
    return hit ?? null;
  }

  const exact = allFilePaths.find((p) => p.replace(/\.md$/i, "") === normalized);
  if (exact) return exact;

  if (!normalized.includes("/")) {
    const matches = allFilePaths.filter((p) => (p.split("/").pop() ?? p).replace(/\.md$/i, "") === normalized);
    if (matches.length === 1) return matches[0];
  }
  return null;
}

/**
 * Extract all unique vault file paths referenced by a Markdown or Canvas document
 * (used to build and maintain the reverse reference index for fast large-vault updates).
 */
export function extractOutgoingTargetPaths(
  content: string,
  extension: string,
  sourcePath: string,
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null,
  allFilePaths: string[],
): string[] {
  const targets = new Set<string>();
  const addRaw = (rawDest: string) => {
    if (!rawDest || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDest)) return;
    const hashIdx = rawDest.indexOf("#");
    const rawPath = hashIdx < 0 ? rawDest : rawDest.slice(0, hashIdx);
    const resolved = resolveAnyFilePath(safeDecode(rawPath), sourcePath, resolveLinkTarget, allFilePaths);
    if (resolved) targets.add(resolved);
  };

  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content) as { nodes?: Array<Record<string, unknown>> };
      if (!parsed || !Array.isArray(parsed.nodes)) return [];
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
  let match: RegExpExecArray | null;

  const wikiRegex = /!?\[\[([^\]]+)\]\]/g;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const inner = match[1];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    addRaw(inner.slice(0, destEnd).trim());
  }

  const mdRegex = /!?\[(?:[^\]\\]|\\.)*\]\((<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[1];
    addRaw(wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped);
  }

  const refRegex = /^\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[1];
    addRaw(wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped);
  }

  return Array.from(targets);
}

/**
 * Extract every internal `#heading` and `#^block-id` link in a Markdown or Canvas document
 * (skipping code blocks & inline code) for Vault-wide Broken Link Health Check.
 */
export function extractInternalSubpathLinks(
  content: string,
  extension: string,
  sourcePath: string,
  resolveLinkTarget: (linkPath: string, sourcePath: string) => string | null,
  allFilePaths: string[],
): ExtractedSubpathLink[] {
  const results: ExtractedSubpathLink[] = [];

  const pushIfSubpath = (
    rawDest: string,
    rawLink: string,
    linkKind: LinkKind,
    lineNumber: number,
  ) => {
    if (!rawDest || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDest)) return;
    const hashIdx = rawDest.indexOf("#");
    if (hashIdx < 0) return;
    const rawPath = safeDecode(rawDest.slice(0, hashIdx));
    const rawFrag = safeDecode(rawDest.slice(hashIdx + 1)).trim();
    if (!rawFrag) return;

    const targetPath = resolveAnyFilePath(rawPath, sourcePath, resolveLinkTarget, allFilePaths);
    if (!targetPath || !targetPath.toLowerCase().endsWith(".md")) return;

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
          label: parts[parts.length - 1],
        });
      }
    }
  };

  if (extension === "canvas") {
    try {
      const parsed = JSON.parse(content) as { nodes?: Array<Record<string, unknown>> };
      if (!parsed || !Array.isArray(parsed.nodes)) return [];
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
  const inFm = (offset: number) =>
    frontmatterSpan !== null && offset >= frontmatterSpan.start && offset < frontmatterSpan.end;

  let match: RegExpExecArray | null;
  const wikiRegex = /(!?\[\[)([^\]]+)(\]\])/g;
  while ((match = wikiRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const inner = match[2];
    const pipe = inner.indexOf("|");
    const destEnd = pipe < 0 ? inner.length : pipe > 0 && inner[pipe - 1] === "\\" ? pipe - 1 : pipe;
    const dest = inner.slice(0, destEnd).trim();
    const kind: LinkKind = inFm(match.index)
      ? "yaml-wiki"
      : match[1].startsWith("!")
        ? "wiki-embed"
        : "wiki";
    pushIfSubpath(dest, match[0], kind, getLineNumberAt(content, match.index));
  }

  const mdRegex = /(!?\[(?:[^\]\\]|\\.)*\]\()(<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?(\))/g;
  while ((match = mdRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[2];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    const kind: LinkKind = inFm(match.index)
      ? "yaml-markdown"
      : match[1].startsWith("!")
        ? "markdown-embed"
        : "markdown";
    pushIfSubpath(dest, match[0], kind, getLineNumberAt(content, match.index));
  }

  const refRegex = /^(\s{0,3}\[(?:[^\]\\]|\\.)+\]:\s*)(<[^>]+>|[^\s]+)/gm;
  while ((match = refRegex.exec(content)) !== null) {
    if (isInsideSpans(match.index, codeSpans)) continue;
    const wrapped = match[2];
    const dest = wrapped.startsWith("<") && wrapped.endsWith(">") ? wrapped.slice(1, -1) : wrapped;
    pushIfSubpath(dest, match[0].trim(), "markdown-ref", getLineNumberAt(content, match.index));
  }

  return results;
}
