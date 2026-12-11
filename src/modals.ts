import { App, Modal, Notice, TFile } from "obsidian";
import { I18nKey, formatLinkKindLocalized } from "./i18n";
import {
  HealthFixSelection,
  LinkUpdateDetail,
  Migration,
  PendingConfirmation,
  UpdateBatchReport,
  VaultHealthItem,
  VaultHealthReport,
} from "./types";

export type Translator = (key: I18nKey, params?: Record<string, string | number>) => string;

function formatMigrationTarget(path: string, label: string, headingPath?: string[]): string {
  if (!label) return path;
  if (headingPath && headingPath.length > 1) {
    return `${path}#${headingPath.join("#")}`;
  }
  return `${path}#${label}`;
}

/**
 * Persistent result modal shown after high-confidence (or confirmed) updates.
 * Never auto-closes; stays open until the user explicitly clicks Close.
 */
export class LinkUpdateResultModal extends Modal {
  private reports: UpdateBatchReport[] = [];
  private backdropBlocker = (evt: MouseEvent): void => {
    const target = evt.target as HTMLElement | null;
    if (target && target.classList.contains("modal-bg")) {
      evt.stopPropagation();
    }
  };

  constructor(
    app: App,
    initialReport: UpdateBatchReport,
    private t: Translator,
    private onUndoBatches: (batchIds: string[]) => Promise<void>,
    private onDidClose?: () => void,
  ) {
    super(app);
    this.reports.push(initialReport);
  }

  appendReport(report: UpdateBatchReport): void {
    this.reports.push(report);
    this.render();
  }

  onOpen(): void {
    this.modalEl.addClass("slu-modal");
    this.containerEl.addEventListener("click", this.backdropBlocker, true);
    this.render();
  }

  onClose(): void {
    this.containerEl.removeEventListener("click", this.backdropBlocker, true);
    this.contentEl.empty();
    this.onDidClose?.();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();

    const allDetails: LinkUpdateDetail[] = [];
    const allMigrations: Migration[] = [];
    for (const r of this.reports) {
      allDetails.push(...r.details);
      allMigrations.push(...r.migrations);
    }

    const grouped = new Map<string, LinkUpdateDetail[]>();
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
      text: this.t("summaryUpdated", { files: fileCount, links: linkCount }),
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("modalResultSubtitle"),
    });

    if (allMigrations.length > 0) {
      contentEl.createEl("h4", { text: this.t("modalMigrationsHeading") });
      const ul = contentEl.createEl("ul", { cls: "slu-migration-list" });
      for (const m of allMigrations) {
        const li = ul.createEl("li");
        if (m.kind === "file") {
          li.createSpan({
            text: this.t("modalFileRenameLabel", { old: m.oldPath, new: m.newPath }),
          });
        } else if (m.kind === "block") {
          li.createSpan({
            text: `${m.oldPath}#^${m.oldLabel} → ${m.newPath}#^${m.newLabel}`,
          });
        } else {
          const oldStr = formatMigrationTarget(m.oldPath, m.oldLabel, m.oldHeadingPath);
          const newStr = formatMigrationTarget(m.newPath, m.newLabel, m.newHeadingPath);
          li.createSpan({ text: `${oldStr} → ${newStr}` });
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
        if (file instanceof TFile) {
          void this.app.workspace.getLeaf(false).openFile(file);
        }
      });
      headerEl.createSpan({
        cls: "slu-badge",
        text: this.t("modalCountBadge", { count: items.length }),
      });

      const listEl = groupEl.createDiv({ cls: "slu-detail-list" });
      for (const item of items) {
        const itemEl = listEl.createDiv({ cls: "slu-detail-item" });
        const metaRow = itemEl.createDiv();
        metaRow.createSpan({
          cls: "slu-badge",
          text: formatLinkKindLocalized(item.linkKind, this.t),
        });
        const locLabel = item.linkKind.startsWith("canvas")
          ? this.t("modalCanvasLoc", { line: item.lineNumber })
          : this.t("modalLineLoc", { line: item.lineNumber });
        metaRow.createSpan({ cls: "slu-badge", text: locLabel });

        const diffRow = itemEl.createDiv({ cls: "slu-diff-line" });
        diffRow.createSpan({ cls: "slu-old-link", text: item.oldRaw });
        diffRow.createSpan({ text: "  →  " });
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
      cls: "mod-cta",
    });
    closeBtn.addEventListener("click", () => this.close());
  }
}

export function showPersistentResultNotice(
  app: App,
  report: UpdateBatchReport,
  t: Translator,
  onOpenDetails: () => void,
  onUndo: () => Promise<void>,
): Notice {
  const frag = document.createDocumentFragment();
  const wrapper = document.createElement("div");
  wrapper.className = "slu-persistent-notice";

  const title = document.createElement("div");
  title.style.fontWeight = "600";
  title.style.marginBottom = "4px";
  title.textContent = t("summaryUpdated", {
    files: report.fileCount,
    links: report.linkCount,
  });
  wrapper.appendChild(title);

  const previewLimit = 4;
  const lines = report.details.slice(0, previewLimit).map(
    (d) => `• ${d.sourceFile}:${d.lineNumber}  ${d.oldRaw} → ${d.newRaw}`,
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
  const notice = new Notice(frag, 0);
  void app;
  return notice;
}

export class MigrationConfirmModal extends Modal {
  private selectedIds = new Set<string>();

  constructor(
    app: App,
    private candidates: PendingConfirmation[],
    private t: Translator,
    private onConfirm: (selectedIds: string[], skippedIds: string[]) => Promise<void>,
  ) {
    super(app);
    for (const c of candidates) {
      this.selectedIds.add(c.id);
    }
  }

  onOpen(): void {
    this.modalEl.addClass("slu-modal");
    const { contentEl } = this;
    contentEl.empty();

    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("confirmTitle", { count: this.candidates.length }),
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("confirmSubtitle"),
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
        if (checkbox.checked) this.selectedIds.add(item.id);
        else this.selectedIds.delete(item.id);
      });

      const m = item.migration;
      const targetText =
        m.kind === "block"
          ? `${m.oldPath}#^${m.oldLabel} → ${m.newPath}#^${m.newLabel}`
          : `${formatMigrationTarget(m.oldPath, m.oldLabel, m.oldHeadingPath)} → ${formatMigrationTarget(m.newPath, m.newLabel, m.newHeadingPath)}`;
      label.createSpan({ text: targetText });

      topRow.createSpan({
        cls: "slu-badge",
        text: this.t("confirmImpact", {
          files: item.affectedFilesCount,
          links: item.affectedLinksCount,
        }),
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
        diff.createSpan({ text: "  →  " });
        diff.createSpan({ cls: "slu-new-link", text: d.newRaw });
      }
      if (item.previewDetails.length > 4) {
        previewEl.createDiv({
          cls: "slu-summary-subtitle",
          text: this.t("confirmMoreLinks", { count: item.previewDetails.length - 4 }),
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
      cls: "mod-cta",
    });
    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      const selected = Array.from(this.selectedIds);
      const skipped = this.candidates
        .map((c) => c.id)
        .filter((id) => !this.selectedIds.has(id));
      await this.onConfirm(selected, skipped);
      this.close();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Vault-wide Broken Link Health Check & Batch Repair Center Modal (Pro feature).
 */
export class VaultHealthCheckModal extends Modal {
  private selectedMap = new Map<string, number>();

  constructor(
    app: App,
    private report: VaultHealthReport,
    private t: Translator,
    private onApplyFixes: (report: VaultHealthReport, selections: HealthFixSelection[]) => Promise<void>,
    private onRescan: () => Promise<VaultHealthReport>,
  ) {
    super(app);
    this.initSelections();
  }

  private initSelections(): void {
    this.selectedMap.clear();
    for (const item of this.report.items) {
      if (item.status === "unique" && item.candidates.length > 0) {
        this.selectedMap.set(item.id, 0);
      }
    }
  }

  onOpen(): void {
    this.modalEl.addClass("slu-modal");
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();

    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("healthTitle"),
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("healthSummary", {
        files: this.report.scannedFiles,
        total: this.report.totalBroken,
        unique: this.report.uniqueCount,
        ambiguous: this.report.ambiguousCount,
        orphaned: this.report.orphanedCount,
      }),
    });

    if (this.report.items.length === 0) {
      contentEl.createDiv({
        cls: "slu-summary-subtitle",
        text: this.t("healthEmpty"),
      });
    } else {
      const grouped = new Map<string, VaultHealthItem[]>();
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
          if (file instanceof TFile) {
            void this.app.workspace.getLeaf(false).openFile(file);
          }
        });
        headerEl.createSpan({
          cls: "slu-badge",
          text: this.t("modalCountBadge", { count: items.length }),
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
              if (cb.checked) this.selectedMap.set(item.id, 0);
              else this.selectedMap.delete(item.id);
              updateRepairBtnLabel();
            });
          }

          const statusKey: I18nKey =
            item.status === "unique"
              ? "healthStatusUnique"
              : item.status === "ambiguous"
                ? "healthStatusAmbiguous"
                : "healthStatusOrphaned";
          const statusBadge = topRow.createSpan({
            cls: `slu-badge slu-status-${item.status}`,
            text: this.t(statusKey),
          });
          void statusBadge;
          topRow.createSpan({
            cls: "slu-badge",
            text: formatLinkKindLocalized(item.linkKind, this.t),
          });
          topRow.createSpan({
            cls: "slu-badge",
            text: item.linkKind.startsWith("canvas")
              ? this.t("modalCanvasLoc", { line: item.lineNumber })
              : this.t("modalLineLoc", { line: item.lineNumber }),
          });

          const rawRow = itemEl.createDiv({ cls: "slu-diff-line" });
          rawRow.createSpan({ cls: "slu-old-link", text: item.rawLink });

          if (item.candidates.length === 1) {
            const c = item.candidates[0];
            const suffix = c.similarity < 1 ? ` (${Math.round(c.similarity * 100)}%)` : "";
            const destStr =
              item.targetKind === "block" ? `${c.path}#^${c.label}` : `${c.path}#${c.label}${suffix}`;
            rawRow.createSpan({ text: "  →  " });
            rawRow.createSpan({ cls: "slu-new-link", text: destStr });
          } else if (item.candidates.length > 1) {
            const selectRow = itemEl.createDiv();
            selectRow.style.marginTop = "4px";
            selectRow.createSpan({
              cls: "slu-summary-subtitle",
              text: this.t("healthTargetSelect") + " ",
            });
            const select = selectRow.createEl("select");
            item.candidates.forEach((c, idx) => {
              const suffix = c.similarity < 1 ? ` (${Math.round(c.similarity * 100)}%)` : "";
              const optText =
                item.targetKind === "block"
                  ? `${c.path}#^${c.label}`
                  : `${c.path}#${c.label}${suffix}`;
              const opt = select.createEl("option", { text: optText, value: String(idx) });
              if ((this.selectedMap.get(item.id) ?? 0) === idx) opt.selected = true;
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
      cls: "mod-cta",
    });
    const updateRepairBtnLabel = () => {
      repairBtn.textContent = this.t("btnRepairSelected", { count: this.selectedMap.size });
      repairBtn.disabled = this.selectedMap.size === 0;
    };
    updateRepairBtnLabel();

    repairBtn.addEventListener("click", async () => {
      repairBtn.disabled = true;
      const selections: HealthFixSelection[] = [];
      for (const [itemId, candidateIndex] of this.selectedMap.entries()) {
        selections.push({ itemId, candidateIndex });
      }
      this.close();
      await this.onApplyFixes(this.report, selections);
    });

    const closeBtn = actions.createEl("button", { text: this.t("btnClose") });
    closeBtn.addEventListener("click", () => this.close());
  }
}

/**
 * Non-intrusive Pro upgrade prompt shown when a Free user invokes a Pro-only feature.
 */
export class ProUpgradeModal extends Modal {
  constructor(
    app: App,
    private t: Translator,
    private purchaseUrl: string,
    private onOpenSettings: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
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
      cls: "mod-cta",
    });
    settingsBtn.addEventListener("click", () => {
      this.close();
      this.onOpenSettings();
    });

    const closeBtn = actions.createEl("button", { text: this.t("btnClose") });
    closeBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class DiagnosticLogModal extends Modal {
  constructor(
    app: App,
    private t: Translator,
    private getLogs: () => string[],
    private onClear: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("slu-modal");
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    const logs = this.getLogs();

    const banner = contentEl.createDiv({ cls: "slu-summary-banner" });
    banner.createDiv({
      cls: "slu-summary-title",
      text: this.t("logTitle", { count: logs.length }),
    });
    banner.createDiv({
      cls: "slu-summary-subtitle",
      text: this.t("logSubtitle"),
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
      new Notice(this.t("noticeLogsCopied"));
    });

    const clearBtn = actions.createEl("button", { text: this.t("btnClear") });
    clearBtn.addEventListener("click", () => {
      this.onClear();
      this.render();
    });

    const closeBtn = actions.createEl("button", { text: this.t("btnClose"), cls: "mod-cta" });
    closeBtn.addEventListener("click", () => this.close());
  }
}
