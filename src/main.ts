import {
  App,
  MarkdownView,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  getLanguage,
  requestUrl,
} from "obsidian";
import { SmartLinkUpdaterEngine } from "./engine";
import { I18nKey, createTranslator } from "./i18n";
import { activateLicense, verifyLicenseToken } from "./license";
import {
  DiagnosticLogModal,
  LinkUpdateResultModal,
  MigrationConfirmModal,
  ProUpgradeModal,
  VaultHealthCheckModal,
  showPersistentResultNotice,
} from "./modals";
import {
  DEFAULT_SETTINGS,
  LanguageSetting,
  LicenseVerificationResult,
  PendingConfirmation,
  ResultPopupMode,
  SmartLinkUpdaterSettings,
  UpdateBatchReport,
  VaultBackend,
  VaultFileEntry,
} from "./types";

class ObsidianVaultBackend implements VaultBackend {
  constructor(private app: App) {}

  listFiles(): VaultFileEntry[] {
    return this.app.vault.getFiles().map((file) => ({
      path: file.path,
      extension: file.extension,
    }));
  }

  async readFile(path: string): Promise<string> {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (
        leaf.view instanceof MarkdownView &&
        leaf.view.file?.path === path &&
        leaf.view.editor &&
        typeof leaf.view.editor.getValue === "function"
      ) {
        return leaf.view.editor.getValue();
      }
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      throw new Error(`File not found: ${path}`);
    }
    return this.app.vault.read(file);
  }

  async writeFile(path: string, content: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      throw new Error(`File not found: ${path}`);
    }
    await this.app.vault.modify(file, content);
  }

  resolveLinkTarget(linkPath: string, sourcePath: string): string | null {
    const resolved = this.app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath);
    return resolved ? resolved.path : null;
  }
}

export default class SmartLinkUpdaterPlugin extends Plugin {
  settings: SmartLinkUpdaterSettings = { ...DEFAULT_SETTINGS };
  engine!: SmartLinkUpdaterEngine;
  licenseStatus: LicenseVerificationResult = { valid: false, tier: "free" };

  private timers = new Map<string, number>();
  private inFlight = new Set<string>();
  private pendingRetry = new Set<string>();
  private activeResultModal: LinkUpdateResultModal | null = null;
  private isReady = false;
  private lastActivePath: string | null = null;

  t = (key: I18nKey, params?: Record<string, string | number>): string => {
    return createTranslator(this.settings.language, getLanguage())(key, params);
  };

  async onload(): Promise<void> {
    this.settings = Object.assign(
      {},
      DEFAULT_SETTINGS,
      (await this.loadData()) as Partial<SmartLinkUpdaterSettings> | null,
    );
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
          new Notice(msg);
        },
      },
      this.licenseStatus.tier,
    );

    this.addSettingTab(new SmartLinkUpdaterSettingTab(this.app, this));

    this.addCommand({
      id: "rebuild-link-migration-index",
      name: this.t("cmdRebuild"),
      callback: () => void this.rebuildIndex(true),
    });

    this.addCommand({
      id: "show-last-link-update-report",
      name: this.t("cmdShowLast"),
      callback: () => {
        const latest = this.engine.getLatestReport();
        if (!latest) {
          new Notice(this.t("noticeNoLastReport"));
          return;
        }
        this.openResultModal(latest);
      },
    });

    this.addCommand({
      id: "undo-last-link-update",
      name: this.t("cmdUndoLast"),
      callback: () => void this.undoLatest(),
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
          new Notice(this.t("noticeNoPending"));
          return;
        }
        this.presentMediumCandidates(pending);
      },
    });

    this.addCommand({
      id: "repair-broken-links-in-file",
      name: this.t("cmdRepairCurrent"),
      callback: () => {
        void (async () => {
          const activeFile = this.app.workspace.getActiveFile();
          if (!activeFile || activeFile.extension !== "md") {
            new Notice(this.t("noticeOpenMdFirst"));
            return;
          }
          const res = await this.engine.repairBrokenLinksInFile(activeFile.path);
          if (!res) {
            new Notice(this.t("noticeNoBrokenCurrent"));
          }
        })();
      },
    });

    this.addCommand({
      id: "vault-broken-link-health-center",
      name: this.t("cmdVaultHealth"),
      callback: () => void this.openVaultHealthCenter(),
    });

    this.addCommand({
      id: "show-link-updater-logs",
      name: this.t("cmdShowLogs"),
      callback: () => {
        new DiagnosticLogModal(
          this.app,
          this.t,
          () => this.engine.getDiagnosticLogs(),
          () => this.engine.clearDiagnosticLogs(),
        ).open();
      },
    });

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && (file.extension === "md" || file.extension === "canvas")) {
          this.scheduleModify(file.path, 350);
        }
      }),
    );

    this.registerEvent(
      this.app.workspace.on("editor-change", (_editor, info) => {
        if (this.isReady && info.file instanceof TFile && info.file.extension === "md") {
          this.scheduleModify(info.file.path, 300);
        }
      }),
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        const nextPath =
          leaf?.view instanceof MarkdownView && leaf.view.file ? leaf.view.file.path : null;
        if (this.isReady && this.lastActivePath && this.lastActivePath !== nextPath) {
          const prev = this.lastActivePath;
          const pendingTimer = this.timers.get(prev);
          if (pendingTimer !== undefined) {
            window.clearTimeout(pendingTimer);
            this.timers.delete(prev);
          }
          void this.processModify(prev);
        }
        this.lastActivePath = nextPath;
      }),
    );

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (this.isReady && file instanceof TFile && (file.extension === "md" || file.extension === "canvas")) {
          void this.engine.handleFileCreate(file.path);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile) {
          this.engine.handleFileDelete(file.path);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile) {
          void this.engine.handleFileRename(oldPath, file.path);
        }
      }),
    );

    this.app.workspace.onLayoutReady(() => {
      void this.rebuildIndex(false).then(() => {
        this.isReady = true;
      });
    });

    this.registerInterval(
      window.setInterval(() => {
        this.engine.expireQueues();
      }, 5000),
    );
  }

  onunload(): void {
    for (const timer of this.timers.values()) {
      window.clearTimeout(timer);
    }
    this.timers.clear();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.engine.updateSettings(this.settings);
  }

  async activateProKey(rawKey: string): Promise<LicenseVerificationResult> {
    const deviceId = this.getStableDeviceId();
    const { token, result } = await activateLicense(
      rawKey,
      this.settings.licenseApiUrl,
      deviceId,
      async (url, body) => {
        const res = await requestUrl({
          url,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          throw: false,
        });
        return { status: res.status, json: (res.json ?? {}) as Record<string, unknown> };
      },
    );
    if (result.valid && token) {
      this.settings.licenseToken = token;
      this.licenseStatus = result;
      this.engine.setPlanTier("pro");
      await this.saveSettings();
      new Notice(this.t("noticeProActivated", { email: result.payload?.email ?? "Pro" }));
    } else {
      new Notice(this.t("noticeProInvalid", { error: result.error ?? "Invalid" }));
    }
    return result;
  }

  async deactivateProKey(): Promise<void> {
    this.settings.licenseToken = "";
    this.licenseStatus = { valid: false, tier: "free" };
    this.engine.setPlanTier("free");
    await this.saveSettings();
    new Notice(this.t("noticeProDeactivated"));
  }

  private getStableDeviceId(): string {
    const key = "slu_device_id";
    try {
      const existing = this.app.loadLocalStorage(key) as string | null;
      if (existing) return existing;
      const generated = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
      this.app.saveLocalStorage(key, generated);
      return generated;
    } catch {
      return "obsidian-device";
    }
  }

  async rebuildIndex(showNotice: boolean): Promise<void> {
    const count = await this.engine.buildIndex();
    if (showNotice) {
      new Notice(this.t("noticeIndexed", { count }));
    }
  }

  async openVaultHealthCenter(): Promise<void> {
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
      () => this.engine.scanVaultBrokenLinks(),
    ).open();
  }

  openProUpgradeModal(): void {
    new ProUpgradeModal(this.app, this.t, this.settings.purchaseUrl, () => {
      new Notice(this.t("settingsLicenseKeyDesc"));
    }).open();
  }

  private scheduleModify(path: string, delayMs = 350): void {
    const existing = this.timers.get(path);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const timer = window.setTimeout(() => {
      this.timers.delete(path);
      void this.processModify(path);
    }, delayMs);
    this.timers.set(path, timer);
  }

  private async processModify(path: string): Promise<void> {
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

  private presentUpdateReport(report: UpdateBatchReport): void {
    if (this.settings.resultPopupMode === "persistent-notice") {
      showPersistentResultNotice(
        this.app,
        report,
        this.t,
        () => this.openResultModal(report),
        () => this.undoBatches([report.id]),
      );
      return;
    }
    this.openResultModal(report);
  }

  private openResultModal(report: UpdateBatchReport): void {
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
      },
    );
    this.activeResultModal = modal;
    modal.open();
  }

  private presentMediumCandidates(candidates: PendingConfirmation[]): void {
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
      },
    );
    modal.open();
  }

  private async undoBatches(batchIds: string[]): Promise<void> {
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
      new Notice(this.t("noticeUndoDone", { files: totalFiles, links: totalLinks }));
    }
  }

  private async undoLatest(): Promise<void> {
    const res = await this.engine.undoBatch();
    if (!res) {
      new Notice(this.t("noticeNoUndo"));
      return;
    }
    new Notice(
      this.t("noticeUndoLatestDone", {
        files: res.restoredFiles,
        links: res.restoredLinks,
      }),
    );
  }
}

class SmartLinkUpdaterSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: SmartLinkUpdaterPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const t = this.plugin.t;
    const isPro = this.plugin.licenseStatus.tier === "pro";

    containerEl.empty();

    // --- License / Plan Section ---
    new Setting(containerEl).setName(t("settingsLicenseHeading")).setHeading();

    const planDesc = isPro
      ? t("settingsPlanPro", {
          email: this.plugin.licenseStatus.payload?.email ?? "Pro",
          keyId: this.plugin.licenseStatus.payload?.keyId ?? "-",
        })
      : t("settingsPlanFree");

    new Setting(containerEl)
      .setName(t("settingsCurrentPlan"))
      .setDesc(planDesc)
      .addButton((btn) => {
        if (isPro) {
          btn.setButtonText(t("btnDeactivate")).onClick(async () => {
            await this.plugin.deactivateProKey();
            this.display();
          });
        } else {
          btn
            .setButtonText(t("btnBuyPro"))
            .setCta()
            .onClick(() => {
              this.plugin.openProUpgradeModal();
            });
        }
      });

    if (!isPro) {
      let draftKey = "";
      new Setting(containerEl)
        .setName(t("settingsLicenseKey"))
        .setDesc(t("settingsLicenseKeyDesc"))
        .addText((text) => {
          text.setPlaceholder(t("settingsLicensePlaceholder")).onChange((val) => {
            draftKey = val;
          });
        })
        .addButton((btn) => {
          btn
            .setButtonText(t("btnActivate"))
            .setCta()
            .onClick(async () => {
              const res = await this.plugin.activateProKey(draftKey);
              if (res.valid) this.display();
            });
        });

      new Setting(containerEl)
        .setName(t("settingsLicenseApi"))
        .setDesc(t("settingsLicenseApiDesc"))
        .addText((text) =>
          text
            .setPlaceholder("https://api.yourdomain.com")
            .setValue(this.plugin.settings.licenseApiUrl)
            .onChange(async (val) => {
              this.plugin.settings.licenseApiUrl = val.trim();
              await this.plugin.saveSettings();
            }),
        );
    }

    // --- General & Language ---
    new Setting(containerEl).setName(t("settingsGeneralHeading")).setHeading();

    new Setting(containerEl)
      .setName(t("settingsLang"))
      .setDesc(t("settingsLangDesc"))
      .addDropdown((dropdown) =>
        dropdown
          .addOption("auto", "Auto")
          .addOption("zh", "简体中文")
          .addOption("en", "English")
          .setValue(this.plugin.settings.language)
          .onChange(async (value) => {
            this.plugin.settings.language = value as LanguageSetting;
            await this.plugin.saveSettings();
            this.display();
          }),
      );

    new Setting(containerEl)
      .setName(t("settingsAutoHigh"))
      .setDesc(t("settingsAutoHighDesc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoUpdateHighConfidence)
          .onChange(async (value) => {
            this.plugin.settings.autoUpdateHighConfidence = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("settingsPopupMode"))
      .setDesc(t("settingsPopupModeDesc"))
      .addDropdown((dropdown) =>
        dropdown
          .addOption("modal", t("settingsPopupModal"))
          .addOption("persistent-notice", t("settingsPopupNotice"))
          .setValue(this.plugin.settings.resultPopupMode)
          .onChange(async (value) => {
            this.plugin.settings.resultPopupMode = value as ResultPopupMode;
            await this.plugin.saveSettings();
          }),
      );

    // --- Pro Features ---
    new Setting(containerEl).setName(t("settingsProFeaturesHeading")).setHeading();
    const proLabel = (label: string) => (isPro ? label : `${t("settingsProBadge")} ${label}`);

    const addProToggle = (
      name: string,
      desc: string,
      getVal: () => boolean,
      setVal: (v: boolean) => void,
    ) => {
      new Setting(containerEl)
        .setName(proLabel(name))
        .setDesc(desc)
        .addToggle((toggle) =>
          toggle.setValue(isPro && getVal()).onChange(async (value) => {
            if (!isPro) {
              toggle.setValue(false);
              this.plugin.openProUpgradeModal();
              return;
            }
            setVal(value);
            await this.plugin.saveSettings();
          }),
        );
    };

    addProToggle(
      t("settingsIncludeMd"),
      t("settingsIncludeMdDesc"),
      () => this.plugin.settings.includeMarkdownLinks,
      (v) => {
        this.plugin.settings.includeMarkdownLinks = v;
      },
    );

    addProToggle(
      t("settingsPromptMedium"),
      t("settingsPromptMediumDesc"),
      () => this.plugin.settings.promptMediumConfidence,
      (v) => {
        this.plugin.settings.promptMediumConfidence = v;
      },
    );

    addProToggle(
      t("settingsIncludeYaml"),
      t("settingsIncludeYamlDesc"),
      () => this.plugin.settings.includeYamlFrontmatter,
      (v) => {
        this.plugin.settings.includeYamlFrontmatter = v;
      },
    );

    addProToggle(
      t("settingsIncludeCanvas"),
      t("settingsIncludeCanvasDesc"),
      () => this.plugin.settings.includeCanvas,
      (v) => {
        this.plugin.settings.includeCanvas = v;
      },
    );

    new Setting(containerEl)
      .setName(t("settingsSimplifySelf"))
      .setDesc(t("settingsSimplifySelfDesc"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.simplifySelfLinks).onChange(async (value) => {
          this.plugin.settings.simplifySelfLinks = value;
          await this.plugin.saveSettings();
        }),
      );

    // --- Tuning & Index ---
    new Setting(containerEl).setName(t("settingsTuningHeading")).setHeading();

    new Setting(containerEl)
      .setName(t("settingsWindow"))
      .setDesc(t("settingsWindowDesc"))
      .addSlider((slider) =>
        slider
          .setLimits(10, 300, 10)
          .setValue(this.plugin.settings.migrationWindowSeconds)
          .onChange(async (value) => {
            this.plugin.settings.migrationWindowSeconds = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("settingsSimilarity"))
      .setDesc(t("settingsSimilarityDesc"))
      .addSlider((slider) =>
        slider
          .setLimits(0.5, 0.95, 0.05)
          .setValue(this.plugin.settings.similarityThreshold)
          .onChange(async (value) => {
            this.plugin.settings.similarityThreshold = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("settingsIgnoredFolders"))
      .setDesc(t("settingsIgnoredFoldersDesc"))
      .addTextArea((text) =>
        text
          .setPlaceholder("Templates\nArchive")
          .setValue(this.plugin.settings.ignoredFolders.join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.ignoredFolders = value
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("settingsRebuild"))
      .setDesc(t("settingsRebuildDesc"))
      .addButton((button) =>
        button.setButtonText(t("btnRebuildNow")).onClick(() => {
          void this.plugin.rebuildIndex(true);
        }),
      );
  }
}
