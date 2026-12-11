import { computeTextSimilarity, normalizeHeadingText } from "./parser";
import { Migration, QueuedTarget, SmartLinkUpdaterSettings, Snapshot, Target } from "./types";

export interface SnapshotDiff {
  removedHeadings: Target[];
  addedHeadings: Target[];
  removedBlocks: Target[];
  addedBlocks: Target[];
}

export interface MatchedMigrationCandidate {
  migration: Migration;
  removedItem: QueuedTarget;
  addedItem: QueuedTarget;
}

function subtractTargets(
  source: Target[],
  other: Target[],
  key: (target: Target) => string,
): Target[] {
  const available = new Map<string, number>();
  for (const target of other) {
    const k = key(target);
    available.set(k, (available.get(k) ?? 0) + 1);
  }
  const result: Target[] = [];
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

function sameHeadingLabel(a: string, b: string): boolean {
  const la = a.trim().toLocaleLowerCase();
  const lb = b.trim().toLocaleLowerCase();
  if (la === lb) return true;
  return (
    normalizeHeadingText(a).toLocaleLowerCase() ===
    normalizeHeadingText(b).toLocaleLowerCase()
  );
}

function sameHeadingPath(a?: string[], b?: string[]): boolean {
  const pa = a ?? [];
  const pb = b ?? [];
  if (pa.length !== pb.length) return false;
  return pa.every((item, idx) => sameHeadingLabel(item, pb[idx]));
}

function sameExactBody(a: Target, b: Target): boolean {
  return a.bodyLength === b.bodyLength && a.bodyHash === b.bodyHash;
}

function isDescendantOf(child: Target, parent: Target): boolean {
  if (!child.headingPath || !parent.headingPath) return false;
  if (child.headingPath.length <= parent.headingPath.length) return false;
  return parent.headingPath.every((p, idx) => sameHeadingLabel(p, child.headingPath![idx]));
}

/**
 * Diff two snapshots of the same file, filtering out in-place body edits
 * so editing a paragraph under `## Heading` doesn't falsely look like a cut.
 */
export function diffSnapshots(prior: Snapshot, next: Snapshot): SnapshotDiff {
  let removedHeadings = subtractTargets(prior.headings, next.headings, (t) => t.identity);
  let addedHeadings = subtractTargets(next.headings, prior.headings, (t) => t.identity);

  // Cancel out in-place body edits on a heading at the exact same headingPath & level
  const consumedAdded = new Set<number>();
  const keptRemoved: Target[] = [];
  for (const rem of removedHeadings) {
    const matchIdx = addedHeadings.findIndex(
      (add, idx) =>
        !consumedAdded.has(idx) &&
        rem.level === add.level &&
        sameHeadingLabel(rem.label, add.label) &&
        sameHeadingPath(rem.headingPath, add.headingPath),
    );
    if (matchIdx >= 0) {
      consumedAdded.add(matchIdx);
    } else {
      keptRemoved.push(rem);
    }
  }
  removedHeadings = keptRemoved;
  addedHeadings = addedHeadings.filter((_, idx) => !consumedAdded.has(idx));

  // For explicit block IDs: if the blockId still exists in the same file,
  // an in-place text edit did NOT move the block out of the file.
  const priorBlockIds = new Map<string, Target[]>();
  for (const b of prior.blocks) {
    const id = b.blockId ?? b.label;
    const list = priorBlockIds.get(id) ?? [];
    list.push(b);
    priorBlockIds.set(id, list);
  }
  const nextBlockIds = new Map<string, Target[]>();
  for (const b of next.blocks) {
    const id = b.blockId ?? b.label;
    const list = nextBlockIds.get(id) ?? [];
    list.push(b);
    nextBlockIds.set(id, list);
  }

  const removedBlocks: Target[] = [];
  const addedBlocks: Target[] = [];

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

/**
 * Check whether `target` still survives in its original file (copy-paste protection).
 * For example, if a user edited File A's `## H1` AND copied the old version to File C,
 * File A still owns `## H1`, so links must stay on File A.
 */
export function targetStillExistsInFile(target: Target, currentSnapshot: Snapshot | undefined): boolean {
  if (!currentSnapshot) return false;
  if (target.kind === "block") {
    return currentSnapshot.blocks.some((b) => b.label === target.label);
  }
  return currentSnapshot.headings.some(
    (h) =>
      sameHeadingLabel(h.label, target.label) &&
      sameHeadingPath(h.headingPath, target.headingPath),
  );
}

/**
 * Match queued removed targets against queued added targets, returning
 * confidence-graded migration candidates without ambiguous false positives.
 */
export function matchMigrations(
  removedQueue: QueuedTarget[],
  addedQueue: QueuedTarget[],
  settings: Pick<SmartLinkUpdaterSettings, "similarityThreshold">,
  getSnapshot: (path: string) => Snapshot | undefined,
): MatchedMigrationCandidate[] {
  const usedRemoved = new Set<QueuedTarget>();
  const usedAdded = new Set<QueuedTarget>();
  const results: MatchedMigrationCandidate[] = [];

  const accept = (
    rem: QueuedTarget,
    add: QueuedTarget,
    migration: Migration,
  ): void => {
    usedRemoved.add(rem);
    usedAdded.add(add);
    results.push({ migration, removedItem: rem, addedItem: add });
  };

  const remBlocks = () => removedQueue.filter((q) => !usedRemoved.has(q) && q.target.kind === "block");
  const addBlocks = () => addedQueue.filter((q) => !usedAdded.has(q) && q.target.kind === "block");

  // 1. Block ID cross-file or move migrations (by unique blockId)
  const blockIds = new Set(remBlocks().map((q) => q.target.label));
  for (const blockId of blockIds) {
    const rems = remBlocks().filter((q) => q.target.label === blockId);
    const adds = addBlocks().filter((q) => q.target.label === blockId);
    if (rems.length !== 1 || adds.length !== 1) continue;
    const rem = rems[0];
    const add = adds[0];
    if (rem.target.path === add.target.path) continue;
    if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path))) continue;

    const sim = computeTextSimilarity(rem.target.bodySignature, add.target.bodySignature);
    const isHigh =
      (rem.target.bodyLength === 0 && add.target.bodyLength === 0) ||
      sameExactBody(rem.target, add.target) ||
      sim >= 0.4;

    accept(rem, add, {
      kind: "block",
      confidence: isHigh ? "high" : "medium",
      reason: isHigh
        ? `块 ID ^${blockId} 跨文件迁移`
        : `块 ID ^${blockId} 跨文件迁移但正文变化较大（相似度 ${Math.round(sim * 100)}%）`,
      oldPath: rem.target.path,
      newPath: add.target.path,
      oldLabel: rem.target.label,
      newLabel: add.target.label,
    });
  }

  // 1b. Same-file block ID rename (same non-empty body, different blockId)
  for (const rem of remBlocks()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength === 0) continue;
    const sameFileRems = remBlocks().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target),
    );
    const sameFileAdds = addBlocks().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target),
    );
    if (sameFileRems.length === 1 && sameFileAdds.length === 1) {
      const add = sameFileAdds[0];
      if (rem.target.label !== add.target.label) {
        accept(rem, add, {
          kind: "block",
          confidence: "high",
          reason: `同文件块 ID 重命名（^${rem.target.label} → ^${add.target.label}）`,
          oldPath: rem.target.path,
          newPath: add.target.path,
          oldLabel: rem.target.label,
          newLabel: add.target.label,
        });
      }
    }
  }

  const remHeadings = () => removedQueue.filter((q) => !usedRemoved.has(q) && q.target.kind === "heading");
  const addHeadings = () => addedQueue.filter((q) => !usedAdded.has(q) && q.target.kind === "heading");

  // 2. Cross-file exact heading + non-empty body migration (High confidence)
  const exactCrossMatches: Array<{ rem: QueuedTarget; add: QueuedTarget }> = [];
  for (const rem of remHeadings()) {
    if (rem.target.bodyLength === 0) continue;
    const normLabel = normalizeHeadingText(rem.target.label).toLocaleLowerCase();
    const matchingRems = remHeadings().filter(
      (q) =>
        normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel &&
        sameExactBody(q.target, rem.target),
    );
    const matchingAdds = addHeadings().filter(
      (q) =>
        q.target.path !== rem.target.path &&
        normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel &&
        sameExactBody(q.target, rem.target),
    );
    if (matchingRems.length === 1 && matchingAdds.length === 1) {
      const add = matchingAdds[0];
      if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path))) continue;
      accept(rem, add, {
        kind: "heading",
        confidence: "high",
        reason: "跨文件剪切迁移（标题与正文完全一致）",
        oldPath: rem.target.path,
        newPath: add.target.path,
        oldLabel: rem.target.label,
        newLabel: add.target.label,
        oldHeadingPath: rem.target.headingPath,
        newHeadingPath: add.target.headingPath,
      });
      exactCrossMatches.push({ rem, add });
    }
  }

  // 2b. Propagate parent subtree migration to child headings (even if a child has empty body)
  for (const parent of exactCrossMatches) {
    const childRems = remHeadings().filter(
      (q) =>
        q.target.path === parent.rem.target.path &&
        isDescendantOf(q.target, parent.rem.target),
    );
    const childAdds = addHeadings().filter(
      (q) =>
        q.target.path === parent.add.target.path &&
        isDescendantOf(q.target, parent.add.target),
    );
    for (const cRem of childRems) {
      if (usedRemoved.has(cRem)) continue;
      const matches = childAdds.filter(
        (cAdd) =>
          !usedAdded.has(cAdd) &&
          sameHeadingLabel(cRem.target.label, cAdd.target.label) &&
          sameExactBody(cRem.target, cAdd.target),
      );
      if (matches.length === 1) {
        accept(cRem, matches[0], {
          kind: "heading",
          confidence: "high",
          reason: `随父标题「${parent.rem.target.label}」一并迁移`,
          oldPath: cRem.target.path,
          newPath: matches[0].target.path,
          oldLabel: cRem.target.label,
          newLabel: matches[0].target.label,
          oldHeadingPath: cRem.target.headingPath,
          newHeadingPath: matches[0].target.headingPath,
        });
      }
    }
  }

  // 3. Same-file heading rename or hierarchy reparenting with identical non-empty body (High confidence)
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength === 0) continue;
    const sameRems = remHeadings().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target),
    );
    const sameAdds = addHeadings().filter(
      (q) => q.target.path === rem.target.path && sameExactBody(q.target, rem.target),
    );
    if (sameRems.length === 1 && sameAdds.length === 1) {
      const add = sameAdds[0];
      const labelChanged = !sameHeadingLabel(rem.target.label, add.target.label);
      const pathChanged = !sameHeadingPath(rem.target.headingPath, add.target.headingPath);
      if (labelChanged || pathChanged) {
        accept(rem, add, {
          kind: "heading",
          confidence: "high",
          reason: labelChanged ? "同文件标题重命名" : "同文件标题层级位置变更",
          oldPath: rem.target.path,
          newPath: add.target.path,
          oldLabel: rem.target.label,
          newLabel: add.target.label,
          oldHeadingPath: rem.target.headingPath,
          newHeadingPath: add.target.headingPath,
        });
      }
    }
  }

  // 4. Cross-file move + rename with identical substantial body (High confidence)
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength < 16) continue;
    if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path))) continue;
    const sameBodyRems = remHeadings().filter(
      (q) => sameExactBody(q.target, rem.target),
    );
    const sameBodyAdds = addHeadings().filter(
      (q) => q.target.path !== rem.target.path && sameExactBody(q.target, rem.target),
    );
    if (sameBodyRems.length === 1 && sameBodyAdds.length === 1) {
      const add = sameBodyAdds[0];
      accept(rem, add, {
        kind: "heading",
        confidence: "high",
        reason: "跨文件迁移并改名（正文内容完全一致）",
        oldPath: rem.target.path,
        newPath: add.target.path,
        oldLabel: rem.target.label,
        newLabel: add.target.label,
        oldHeadingPath: rem.target.headingPath,
        newHeadingPath: add.target.headingPath,
      });
    }
  }

  // 5. Medium-confidence matches (empty heading exact label, or modified body/title above similarity threshold)
  // 5a. Empty headings with exact matching label
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || rem.target.bodyLength !== 0) continue;
    if (targetStillExistsInFile(rem.target, getSnapshot(rem.target.path))) continue;
    const normLabel = normalizeHeadingText(rem.target.label).toLocaleLowerCase();
    const matchingRems = remHeadings().filter(
      (q) =>
        q.target.bodyLength === 0 &&
        normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel,
    );
    const matchingAdds = addHeadings().filter(
      (q) =>
        q.target.path !== rem.target.path &&
        q.target.bodyLength === 0 &&
        normalizeHeadingText(q.target.label).toLocaleLowerCase() === normLabel,
    );
    if (matchingRems.length === 1 && matchingAdds.length === 1) {
      const add = matchingAdds[0];
      accept(rem, add, {
        kind: "heading",
        confidence: "medium",
        reason: "空正文标题跨文件匹配（需确认避免同名误改）",
        oldPath: rem.target.path,
        newPath: add.target.path,
        oldLabel: rem.target.label,
        newLabel: add.target.label,
        oldHeadingPath: rem.target.headingPath,
        newHeadingPath: add.target.headingPath,
      });
    }
  }

  // 5b. Fuzzy similarity matches (non-empty headings with edits during move/rename)
  for (const rem of remHeadings()) {
    if (usedRemoved.has(rem) || !rem.target.bodySignature) continue;
    const isSameFileOnly = addHeadings().some((a) => a.target.path === rem.target.path);
    const candidates: Array<{ add: QueuedTarget; score: number; bodySim: number }> = [];

    for (const add of addHeadings()) {
      if (usedAdded.has(add) || !add.target.bodySignature) continue;
      if (rem.target.path !== add.target.path && targetStillExistsInFile(rem.target, getSnapshot(rem.target.path))) {
        continue;
      }
      const bodySim = computeTextSimilarity(rem.target.bodySignature, add.target.bodySignature);
      if (bodySim < settings.similarityThreshold) continue;
      const labelMatch = sameHeadingLabel(rem.target.label, add.target.label);
      const labelSim = labelMatch ? 1 : computeTextSimilarity(rem.target.label, add.target.label);

      if (rem.target.path === add.target.path) {
        if (!labelMatch || !sameHeadingPath(rem.target.headingPath, add.target.headingPath)) {
          candidates.push({ add, score: bodySim * 0.8 + labelSim * 0.2, bodySim });
        }
      } else {
        if (labelMatch || (rem.target.bodySignature.length >= 10 && labelSim >= 0.35)) {
          candidates.push({ add, score: bodySim * 0.7 + labelSim * 0.3, bodySim });
        }
      }
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    // Avoid ambiguous near-ties
    if (candidates.length > 1 && best.score - candidates[1].score < 0.08) continue;
    void isSameFileOnly;

    const add = best.add;
    const pct = Math.round(best.bodySim * 100);
    const sameFile = rem.target.path === add.target.path;
    accept(rem, add, {
      kind: "heading",
      confidence: "medium",
      reason: sameFile
        ? `同文件疑似标题改名且正文微调（正文相似度 ${pct}%）`
        : `跨文件疑似迁移并有微调（正文相似度 ${pct}%）`,
      oldPath: rem.target.path,
      newPath: add.target.path,
      oldLabel: rem.target.label,
      newLabel: add.target.label,
      oldHeadingPath: rem.target.headingPath,
      newHeadingPath: add.target.headingPath,
    });
  }

  return results;
}
