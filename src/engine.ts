import { getFeatureFlags } from "./license";
import { diffSnapshots, matchMigrations } from "./matcher";
import { computeTextSimilarity, createSnapshot, normalizeHeadingText } from "./parser";
import {
  RewriteContext,
  extractInternalSubpathLinks,
  extractOutgoingTargetPaths,
  fileReferencesTarget,
  rewriteCanvasDocument,
  rewriteMarkdownDocument,
} from "./rewriter";
import {
  FeatureFlags,
  FileBackup,
  HealthFixSelection,
  LinkUpdateDetail,
  Migration,
  PendingConfirmation,
  PlanTier,
  QueuedTarget,
  SmartLinkUpdaterSettings,
  Snapshot,
  Target,
  UndoRecord,
  UpdateBatchReport,
  VaultBackend,
  VaultHealthCandidate,
  VaultHealthItem,
  VaultHealthReport,
} from "./types";

export interface EngineCallbacks {
  onAutoUpdated?: (report: UpdateBatchReport, undoRecord: UndoRecord) => void;
  onMediumCandidates?: (candidates: PendingConfirmation[]) => void;
  onNotice?: (message: string) => void;
}

export class SmartLinkUpdaterEngine {
  private snapshots = new Map<string, Snapshot>();
  /** Reverse reference index: targetFilePath -> Set of sourceFilePaths that link to it */
  private reverseRefs = new Map<string, Set<string>>();
  /** Outgoing refs cache for canvas files (since canvas files don't live in markdown snapshots) */
  private canvasOutgoingRefs = new Map<string, string[]>();

  private removedQueue: QueuedTarget[] = [];
  private addedQueue: QueuedTarget[] = [];
  private pendingConfirmations: PendingConfirmation[] = [];
  private undoHistory: UndoRecord[] = [];
  private suppressUntil = new Map<string, number>();
  private batchSeq = 0;
  private diagnosticLogs: string[] = [];
  private features: FeatureFlags;

  constructor(
    private backend: VaultBackend,
    private settings: SmartLinkUpdaterSettings,
    private callbacks: EngineCallbacks = {},
    initialTier: PlanTier = "free",
  ) {
    this.features = getFeatureFlags(initialTier);
  }

  updateSettings(settings: SmartLinkUpdaterSettings): void {
    this.settings = settings;
  }

  setPlanTier(tier: PlanTier): void {
    this.features = getFeatureFlags(tier);
    if (this.undoHistory.length > this.features.maxUndoHistory) {
      this.undoHistory = this.undoHistory.slice(-this.features.maxUndoHistory);
    }
  }

  getFeatureFlags(): FeatureFlags {
    return this.features;
  }

  private getEffectiveRewriteSettings() {
    return {
      includeMarkdownLinks: this.settings.includeMarkdownLinks && this.features.markdownLinks,
      includeYamlFrontmatter: this.settings.includeYamlFrontmatter && this.features.yamlFrontmatter,
      includeCanvas: this.settings.includeCanvas && this.features.canvasFiles,
      simplifySelfLinks: this.settings.simplifySelfLinks,
    };
  }

  getSnapshots(): ReadonlyMap<string, Snapshot> {
    return this.snapshots;
  }

  getReverseIndexStats(): { indexedNotes: number; trackedTargets: number } {
    return {
      indexedNotes: this.snapshots.size,
      trackedTargets: this.reverseRefs.size,
    };
  }

  getPendingConfirmations(): PendingConfirmation[] {
    return [...this.pendingConfirmations];
  }

  getUndoHistory(): UndoRecord[] {
    return [...this.undoHistory];
  }

  getLatestReport(): UpdateBatchReport | null {
    if (this.undoHistory.length === 0) return null;
    return this.undoHistory[this.undoHistory.length - 1].report;
  }

  getDiagnosticLogs(): string[] {
    return [...this.diagnosticLogs];
  }

  clearDiagnosticLogs(): void {
    this.diagnosticLogs = [];
  }

  private log(message: string): void {
    const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    this.diagnosticLogs.push(`[${time}] ${message}`);
    if (this.diagnosticLogs.length > 80) {
      this.diagnosticLogs.shift();
    }
  }

  isIgnoredPath(path: string): boolean {
    if (!this.settings.ignoredFolders || this.settings.ignoredFolders.length === 0) {
      return false;
    }
    const normalized = path.replace(/\\/g, "/");
    return this.settings.ignoredFolders.some((folder) => {
      const clean = folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (!clean) return false;
      return normalized === clean || normalized.startsWith(`${clean}/`);
    });
  }

  private updateReverseRefs(sourcePath: string, oldRefs: string[], newRefs: string[]): void {
    for (const target of oldRefs) {
      const set = this.reverseRefs.get(target);
      if (set) {
        set.delete(sourcePath);
        if (set.size === 0) this.reverseRefs.delete(target);
      }
    }
    for (const target of newRefs) {
      let set = this.reverseRefs.get(target);
      if (!set) {
        set = new Set();
        this.reverseRefs.set(target, set);
      }
      set.add(sourcePath);
    }
  }

  /**
   * Build lightweight snapshots & reverse link index for all markdown and canvas files.
   */
  async buildIndex(): Promise<number> {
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
      if (this.isIgnoredPath(file.path)) continue;
      if (file.extension !== "md" && file.extension !== "canvas") continue;
      try {
        const content = await this.backend.readFile(file.path);
        const refs = extractOutgoingTargetPaths(
          content,
          file.extension,
          file.path,
          (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
          allFilePaths,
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

    this.log(`索引建立完成：${mdCount} 篇笔记，反向引用目标 ${this.reverseRefs.size} 个`);
    return mdCount;
  }

  async handleFileCreate(path: string, now = Date.now()): Promise<UpdateBatchReport | null> {
    if (this.isIgnoredPath(path)) return null;
    const lower = path.toLowerCase();
    if (!lower.endsWith(".md") && !lower.endsWith(".canvas")) return null;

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
        allFilePaths,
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

  async handleCanvasModify(path: string): Promise<void> {
    if (this.isIgnoredPath(path) || !path.toLowerCase().endsWith(".canvas")) return;
    try {
      const content = await this.backend.readFile(path);
      const allFilePaths = this.backend.listFiles().map((f) => f.path);
      const oldRefs = this.canvasOutgoingRefs.get(path) ?? [];
      const newRefs = extractOutgoingTargetPaths(
        content,
        "canvas",
        path,
        (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths,
      );
      this.canvasOutgoingRefs.set(path, newRefs);
      this.updateReverseRefs(path, oldRefs, newRefs);
    } catch (err) {
      console.error("SmartLinkUpdater: failed to index canvas", path, err);
    }
  }

  handleFileDelete(path: string): void {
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

  async handleFileRename(oldPath: string, newPath: string, now = Date.now()): Promise<UpdateBatchReport | null> {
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
      if (item.target.path === oldPath) item.target.path = newPath;
    }
    for (const item of this.addedQueue) {
      if (item.target.path === oldPath) item.target.path = newPath;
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
          allFilePaths,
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

    const fileMigration: Migration = {
      kind: "file",
      confidence: "high",
      reason: "文件重命名或移动",
      oldPath,
      newPath,
      oldLabel: "",
      newLabel: "",
    };

    const result = await this.applyMigrationsBatch([fileMigration], now);
    this.reverseRefs.delete(oldPath);
    if (result && result.report.linkCount > 0) {
      this.callbacks.onAutoUpdated?.(result.report, result.undoRecord);
      return result.report;
    }
    return null;
  }

  async handleFileModify(path: string, now = Date.now()): Promise<UpdateBatchReport | null> {
    if (this.isIgnoredPath(path)) return null;
    const lower = path.toLowerCase();
    if (lower.endsWith(".canvas")) {
      await this.handleCanvasModify(path);
      return null;
    }
    if (!lower.endsWith(".md")) return null;

    const suppressedUntil = this.suppressUntil.get(path) ?? 0;
    const content = await this.backend.readFile(path);
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const refs = extractOutgoingTargetPaths(
      content,
      "md",
      path,
      (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
      allFilePaths,
    );
    const next = createSnapshot(content, path, refs);
    const prior = this.snapshots.get(path);
    this.snapshots.set(path, next);
    this.updateReverseRefs(path, prior?.referencedPaths ?? [], refs);

    if (suppressedUntil > now || !prior) {
      return null;
    }

    const diff = diffSnapshots(prior, next);

    const summarizeTargets = (list: Target[]) =>
      list.map((t) => (t.kind === "block" ? `^${t.label}` : `#${t.label}`)).join(", ");

    if (
      diff.removedHeadings.length > 0 ||
      diff.removedBlocks.length > 0 ||
      diff.addedHeadings.length > 0 ||
      diff.addedBlocks.length > 0
    ) {
      this.log(
        `检测到修改 ${path} | 移除:[${summarizeTargets([...diff.removedHeadings, ...diff.removedBlocks])}] 新增:[${summarizeTargets([...diff.addedHeadings, ...diff.addedBlocks])}]`,
      );
    }

    const sameTargetInSameFile = (a: Target, b: Target): boolean => {
      if (a.kind !== b.kind || a.path !== b.path) return false;
      if (a.kind === "block") {
        return a.label.toLowerCase() === b.label.toLowerCase();
      }
      return a.identity === b.identity;
    };

    for (const target of [...diff.removedHeadings, ...diff.removedBlocks]) {
      const cancelIdx = this.addedQueue.findIndex((q) => sameTargetInSameFile(q.target, target));
      if (cancelIdx >= 0) {
        this.addedQueue.splice(cancelIdx, 1);
        this.log(`同文件抵消移除队列：${target.path} ${target.kind === "block" ? `^${target.label}` : `#${target.label}`}`);
      } else {
        this.removedQueue.push({ target, queuedAt: now });
      }
    }

    for (const target of [...diff.addedHeadings, ...diff.addedBlocks]) {
      const cancelIdx = this.removedQueue.findIndex((q) => sameTargetInSameFile(q.target, target));
      if (cancelIdx >= 0) {
        this.removedQueue.splice(cancelIdx, 1);
        this.log(`同文件抵消恢复队列（撤销/回贴）：${target.path} ${target.kind === "block" ? `^${target.label}` : `#${target.label}`}`);
      } else {
        this.addedQueue.push({ target, queuedAt: now });
      }
    }

    return this.evaluateQueues(now);
  }

  expireQueues(now = Date.now()): void {
    const cutoff = now - this.settings.migrationWindowSeconds * 1000;
    this.removedQueue = this.removedQueue.filter((q) => q.queuedAt >= cutoff);
    this.addedQueue = this.addedQueue.filter((q) => q.queuedAt >= cutoff);
  }

  async hasIncomingReferences(target: Target): Promise<boolean> {
    const sources = this.getCandidateSourceFiles([target.path]);
    for (const file of sources) {
      const content = await this.backend.readFile(file.path);
      if (
        fileReferencesTarget(
          content,
          file.extension,
          file.path,
          target.path,
          target.kind,
          target.label,
          (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        )
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Use the reverse reference index to narrow file reads strictly to files referencing `targetPaths`.
   */
  private getCandidateSourceFiles(targetPaths: string[]): Array<{ path: string; extension: string }> {
    const effective = this.getEffectiveRewriteSettings();
    const candidatePaths = new Set<string>();
    for (const tp of targetPaths) {
      candidatePaths.add(tp);
      const referrers = this.reverseRefs.get(tp);
      if (referrers) {
        for (const src of referrers) {
          candidatePaths.add(src);
        }
      }
    }

    const result: Array<{ path: string; extension: string }> = [];
    for (const file of this.backend.listFiles()) {
      if (!candidatePaths.has(file.path)) continue;
      if (this.isIgnoredPath(file.path)) continue;
      if (file.extension === "md" || (effective.includeCanvas && file.extension === "canvas")) {
        result.push(file);
      }
    }
    return result;
  }

  async evaluateQueues(now = Date.now()): Promise<UpdateBatchReport | null> {
    this.expireQueues(now);
    if (this.removedQueue.length === 0 || this.addedQueue.length === 0) {
      return null;
    }

    const matched = matchMigrations(
      this.removedQueue,
      this.addedQueue,
      this.settings,
      (p) => this.snapshots.get(p),
    );

    if (matched.length === 0) {
      this.log(
        `队列暂无匹配（待认领移除 ${this.removedQueue.length} 项，待配对新增 ${this.addedQueue.length} 项）`,
      );
      return null;
    }

    for (const m of matched) {
      this.log(
        `匹配成功 [${m.migration.confidence}]：${m.migration.oldPath}#${m.migration.oldLabel} → ${m.migration.newPath}#${m.migration.newLabel}（${m.migration.reason}）`,
      );
    }

    const highMatches = matched.filter((m) => m.migration.confidence === "high");
    const mediumMatches = matched.filter((m) => m.migration.confidence === "medium");

    let latestReport: UpdateBatchReport | null = null;

    if (highMatches.length > 0 && this.settings.autoUpdateHighConfidence) {
      const consumedRem = new Set(highMatches.map((m) => m.removedItem));
      const consumedAdd = new Set(highMatches.map((m) => m.addedItem));
      this.removedQueue = this.removedQueue.filter((q) => !consumedRem.has(q));
      this.addedQueue = this.addedQueue.filter((q) => !consumedAdd.has(q));

      const batch = await this.applyMigrationsBatch(
        highMatches.map((m) => m.migration),
        now,
      );
      if (batch && batch.report.linkCount > 0) {
        latestReport = batch.report;
        this.log(`已自动更新：${batch.report.summaryText}`);
        this.callbacks.onAutoUpdated?.(batch.report, batch.undoRecord);
      } else {
        this.log("高置信度匹配未找到需要更新的链接（或属于 Pro 格式），已跳过改写。");
      }
    }

    const allowMedium = this.settings.promptMediumConfidence && this.features.mediumConfidencePrompt;
    if (mediumMatches.length > 0 && allowMedium) {
      const newConfirmations: PendingConfirmation[] = [];
      for (const m of mediumMatches) {
        const preview = await this.previewMigration(m.migration);
        if (preview.details.length === 0) continue;

        this.removedQueue = this.removedQueue.filter((q) => q !== m.removedItem);
        this.addedQueue = this.addedQueue.filter((q) => q !== m.addedItem);

        const uniqueFiles = new Set(preview.details.map((d) => d.sourceFile));
        const pending: PendingConfirmation = {
          id: `confirm-${++this.batchSeq}-${now}`,
          migration: m.migration,
          removedItem: m.removedItem,
          addedItem: m.addedItem,
          affectedFilesCount: uniqueFiles.size,
          affectedLinksCount: preview.details.length,
          previewDetails: preview.details,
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

  async previewMigration(migration: Migration): Promise<{ details: LinkUpdateDetail[] }> {
    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const candidateFiles = this.getCandidateSourceFiles([migration.oldPath]);
    const effectiveSettings = this.getEffectiveRewriteSettings();
    const details: LinkUpdateDetail[] = [];

    for (const file of candidateFiles) {
      const content = await this.backend.readFile(file.path);
      const ctx: RewriteContext = {
        sourcePath: file.path,
        settings: effectiveSettings,
        resolveLinkTarget: (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths,
      };
      const result =
        file.extension === "canvas"
          ? rewriteCanvasDocument(content, migration, ctx)
          : rewriteMarkdownDocument(content, migration, ctx);
      details.push(...result.details);
    }

    return { details };
  }

  async confirmPendingMigrations(
    ids: string[],
    now = Date.now(),
  ): Promise<{ report: UpdateBatchReport; undoRecord: UndoRecord } | null> {
    const idSet = new Set(ids);
    const selected = this.pendingConfirmations.filter((c) => idSet.has(c.id));
    this.pendingConfirmations = this.pendingConfirmations.filter((c) => !idSet.has(c.id));
    if (selected.length === 0) return null;

    const batch = await this.applyMigrationsBatch(
      selected.map((s) => s.migration),
      now,
    );
    if (batch && batch.report.linkCount > 0) {
      this.callbacks.onAutoUpdated?.(batch.report, batch.undoRecord);
      return batch;
    }
    return null;
  }

  dismissPendingConfirmations(ids: string[]): void {
    const idSet = new Set(ids);
    this.pendingConfirmations = this.pendingConfirmations.filter((c) => !idSet.has(c.id));
  }

  async applyMigrationsBatch(
    migrations: Migration[],
    now = Date.now(),
  ): Promise<{ report: UpdateBatchReport; undoRecord: UndoRecord } | null> {
    if (migrations.length === 0) return null;

    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const targetPaths = Array.from(new Set(migrations.map((m) => m.oldPath)));
    const candidateFiles = this.getCandidateSourceFiles(targetPaths);
    const effectiveSettings = this.getEffectiveRewriteSettings();

    const backups: FileBackup[] = [];
    const allDetails: LinkUpdateDetail[] = [];
    const activeMigrations = new Set<Migration>();

    for (const file of candidateFiles) {
      const originalContent = await this.backend.readFile(file.path);
      let currentContent = originalContent;
      const fileDetails: LinkUpdateDetail[] = [];

      const ctx: RewriteContext = {
        sourcePath: file.path,
        settings: effectiveSettings,
        resolveLinkTarget: (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths,
      };

      for (const migration of migrations) {
        const res =
          file.extension === "canvas"
            ? rewriteCanvasDocument(currentContent, migration, ctx)
            : rewriteMarkdownDocument(currentContent, migration, ctx);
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
          allFilePaths,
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
          after: currentContent,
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
    const report: UpdateBatchReport = {
      id,
      createdAt: now,
      fileCount,
      linkCount,
      summaryText: `${fileCount} 个文件中的 ${linkCount} 处链接已更新`,
      migrations: Array.from(activeMigrations),
      details: allDetails,
    };

    const undoRecord: UndoRecord = {
      id,
      createdAt: now,
      report,
      backups,
    };
    this.pushUndoRecord(undoRecord);

    return { report, undoRecord };
  }

  private pushUndoRecord(record: UndoRecord): void {
    this.undoHistory.push(record);
    while (this.undoHistory.length > this.features.maxUndoHistory) {
      this.undoHistory.shift();
    }
  }

  async undoBatch(
    batchId?: string,
    now = Date.now(),
  ): Promise<{ restoredFiles: number; restoredLinks: number } | null> {
    if (this.undoHistory.length === 0) return null;
    const index = batchId
      ? this.undoHistory.findIndex((u) => u.id === batchId)
      : this.undoHistory.length - 1;
    if (index < 0) return null;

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
        allFilePaths,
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
      restoredLinks: record.report.linkCount,
    };
  }

  /**
   * Scan the entire vault (or a single file if `onlySourcePath` is passed) for broken
   * `#heading` and `#^block-id` links—works even for historical broken links created
   * BEFORE the plugin was ever installed.
   */
  async scanVaultBrokenLinks(onlySourcePath?: string): Promise<VaultHealthReport> {
    if (this.snapshots.size === 0) {
      await this.buildIndex();
    }

    const allFiles = this.backend.listFiles();
    const allFilePaths = allFiles.map((f) => f.path);
    const effective = this.getEffectiveRewriteSettings();

    const filesToScan = allFiles.filter((f) => {
      if (onlySourcePath && f.path !== onlySourcePath) return false;
      if (this.isIgnoredPath(f.path)) return false;
      return f.extension === "md" || (effective.includeCanvas && f.extension === "canvas");
    });

    const items: VaultHealthItem[] = [];
    let itemSeq = 0;

    for (const file of filesToScan) {
      let content: string;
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
        allFilePaths,
      );

      for (const link of links) {
        const targetSnap = this.snapshots.get(link.targetPath);
        if (!targetSnap) continue;

        if (link.targetKind === "block") {
          const exists = targetSnap.blocks.some(
            (b) => b.label.toLowerCase() === link.label.toLowerCase(),
          );
          if (exists) continue;

          const candidates: VaultHealthCandidate[] = [];
          for (const snap of this.snapshots.values()) {
            if (snap.path === link.targetPath) continue;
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
            status:
              candidates.length === 1
                ? "unique"
                : candidates.length > 1
                  ? "ambiguous"
                  : "orphaned",
            candidates,
          });
        } else {
          const normLabel = normalizeHeadingText(link.label).toLocaleLowerCase();
          const exists = targetSnap.headings.some(
            (h) =>
              h.label.trim().toLocaleLowerCase() === link.label.trim().toLocaleLowerCase() ||
              normalizeHeadingText(h.label).toLocaleLowerCase() === normLabel,
          );
          if (exists) continue;

          // 1. Exact heading name candidates across the vault
          const exactCandidates: VaultHealthCandidate[] = [];
          for (const snap of this.snapshots.values()) {
            if (snap.path === link.targetPath) continue;
            for (const h of snap.headings) {
              if (
                h.label.trim().toLocaleLowerCase() === link.label.trim().toLocaleLowerCase() ||
                normalizeHeadingText(h.label).toLocaleLowerCase() === normLabel
              ) {
                exactCandidates.push({
                  path: snap.path,
                  label: h.label,
                  headingPath: h.headingPath,
                  similarity: 1,
                });
              }
            }
          }

          // 2. If no exact match exists, check high-similarity headings (e.g. slightly renamed)
          let candidates = exactCandidates;
          if (candidates.length === 0) {
            const fuzzy: VaultHealthCandidate[] = [];
            for (const snap of this.snapshots.values()) {
              for (const h of snap.headings) {
                const sim = computeTextSimilarity(link.label, h.label);
                if (sim >= 0.65) {
                  fuzzy.push({
                    path: snap.path,
                    label: h.label,
                    headingPath: h.headingPath,
                    similarity: sim,
                  });
                }
              }
            }
            fuzzy.sort((a, b) => b.similarity - a.similarity);
            candidates = fuzzy.slice(0, 5);
          }

          const status =
            candidates.length === 1 && candidates[0].similarity === 1
              ? "unique"
              : candidates.length > 0
                ? "ambiguous"
                : "orphaned";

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
            candidates,
          });
        }
      }
    }

    const report: VaultHealthReport = {
      scannedFiles: filesToScan.length,
      totalBroken: items.length,
      uniqueCount: items.filter((i) => i.status === "unique").length,
      ambiguousCount: items.filter((i) => i.status === "ambiguous").length,
      orphanedCount: items.filter((i) => i.status === "orphaned").length,
      items,
    };

    this.log(
      `断链体检完成：扫描 ${report.scannedFiles} 个文件，发现 ${report.totalBroken} 处断链（唯一推荐 ${report.uniqueCount}，多候选 ${report.ambiguousCount}，疑似已删 ${report.orphanedCount}）`,
    );
    return report;
  }

  /**
   * Apply user-selected fixes from a VaultHealthReport atomically per file.
   */
  async applyHealthFixes(
    healthReport: VaultHealthReport,
    selections: HealthFixSelection[],
    now = Date.now(),
  ): Promise<{ report: UpdateBatchReport; undoRecord: UndoRecord } | null> {
    const itemMap = new Map(healthReport.items.map((i) => [i.id, i]));
    const bySourceFile = new Map<string, Migration[]>();
    const seenPerFile = new Map<string, Set<string>>();

    for (const sel of selections) {
      const item = itemMap.get(sel.itemId);
      if (!item) continue;
      const cand = item.candidates[sel.candidateIndex];
      if (!cand) continue;

      let seen = seenPerFile.get(item.sourceFile);
      if (!seen) {
        seen = new Set();
        seenPerFile.set(item.sourceFile, seen);
      }
      const key = `${item.targetKind}:${item.oldTargetPath}:${item.oldLabel}->${cand.path}:${cand.label}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const list = bySourceFile.get(item.sourceFile) ?? [];
      list.push({
        kind: item.targetKind,
        confidence: "high",
        reason:
          item.targetKind === "block"
            ? `体检修复：块 ID ^${cand.label} 位于 ${cand.path}`
            : `体检修复：标题「${cand.label}」位于 ${cand.path}`,
        oldPath: item.oldTargetPath,
        newPath: cand.path,
        oldLabel: item.oldLabel,
        newLabel: cand.label,
        newHeadingPath: cand.headingPath,
      });
      bySourceFile.set(item.sourceFile, list);
    }

    if (bySourceFile.size === 0) return null;

    const allFilePaths = this.backend.listFiles().map((f) => f.path);
    const effectiveSettings = this.getEffectiveRewriteSettings();
    const backups: FileBackup[] = [];
    const allDetails: LinkUpdateDetail[] = [];
    const appliedMigrations: Migration[] = [];

    for (const [sourceFile, migrations] of bySourceFile.entries()) {
      const original = await this.backend.readFile(sourceFile);
      const ext = sourceFile.toLowerCase().endsWith(".canvas") ? "canvas" : "md";
      let current = original;
      const fileDetails: LinkUpdateDetail[] = [];

      const ctx: RewriteContext = {
        sourcePath: sourceFile,
        settings: effectiveSettings,
        resolveLinkTarget: (lp, sp) => this.backend.resolveLinkTarget(lp, sp),
        allFilePaths,
      };

      for (const mig of migrations) {
        const res =
          ext === "canvas"
            ? rewriteCanvasDocument(current, mig, ctx)
            : rewriteMarkdownDocument(current, mig, ctx);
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
          allFilePaths,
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

    if (allDetails.length === 0 || backups.length === 0) return null;

    const id = `health-fix-${++this.batchSeq}-${now}`;
    const report: UpdateBatchReport = {
      id,
      createdAt: now,
      fileCount: backups.length,
      linkCount: allDetails.length,
      summaryText: `${backups.length} 个文件中的 ${allDetails.length} 处断链已修复`,
      migrations: appliedMigrations,
      details: allDetails,
    };
    const undoRecord: UndoRecord = {
      id,
      createdAt: now,
      report,
      backups,
    };
    this.pushUndoRecord(undoRecord);
    this.log(`全库体检修复完成：${report.summaryText}`);
    this.callbacks.onAutoUpdated?.(report, undoRecord);
    return { report, undoRecord };
  }

  /**
   * Convenience wrapper: repair uniquely matched broken links in a single file.
   */
  async repairBrokenLinksInFile(
    sourcePath: string,
    now = Date.now(),
  ): Promise<{ report: UpdateBatchReport; undoRecord: UndoRecord } | null> {
    const health = await this.scanVaultBrokenLinks(sourcePath);
    const uniqueSelections: HealthFixSelection[] = health.items
      .filter((i) => i.status === "unique")
      .map((i) => ({ itemId: i.id, candidateIndex: 0 }));
    if (uniqueSelections.length === 0) return null;
    return this.applyHealthFixes(health, uniqueSelections, now);
  }
}
