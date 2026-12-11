export type TargetKind = "heading" | "block";

export type ConfidenceLevel = "high" | "medium";

export type ResultPopupMode = "modal" | "persistent-notice";

export type LanguageSetting = "auto" | "zh" | "en";

export type PlanTier = "free" | "pro";

export type LinkKind =
  | "wiki"
  | "wiki-embed"
  | "markdown"
  | "markdown-embed"
  | "markdown-ref"
  | "yaml-wiki"
  | "yaml-markdown"
  | "canvas-file"
  | "canvas-text";

export interface SmartLinkUpdaterSettings {
  language: LanguageSetting;
  autoUpdateHighConfidence: boolean;
  promptMediumConfidence: boolean;
  resultPopupMode: ResultPopupMode;
  includeMarkdownLinks: boolean;
  includeCanvas: boolean;
  includeYamlFrontmatter: boolean;
  simplifySelfLinks: boolean;
  migrationWindowSeconds: number;
  similarityThreshold: number;
  ignoredFolders: string[];
  licenseToken: string;
  licenseApiUrl: string;
  purchaseUrl: string;
}

export const DEFAULT_SETTINGS: SmartLinkUpdaterSettings = {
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
  purchaseUrl: "https://anchorsync.microglowclub.com/#pricing",
};

export interface LicensePayload {
  keyId: string;
  email: string;
  plan: "pro";
  issuedAt: number;
  expiresAt: number | null;
  maxDevices: number;
}

export interface LicenseVerificationResult {
  valid: boolean;
  tier: PlanTier;
  payload?: LicensePayload;
  error?: string;
}

export interface FeatureFlags {
  tier: PlanTier;
  markdownLinks: boolean;
  yamlFrontmatter: boolean;
  canvasFiles: boolean;
  mediumConfidencePrompt: boolean;
  vaultHealthCenter: boolean;
  maxUndoHistory: number;
}

export interface Target {
  kind: TargetKind;
  path: string;
  /** Exact label: heading text (without #) or blockId (without ^) */
  label: string;
  /** Heading level (1..6) for headings */
  level?: number;
  /** Hierarchical heading path from root heading to this heading, e.g. ["Parent", "Child"] */
  headingPath?: string[];
  /** Explicit block id without ^ */
  blockId?: string;
  /** Fast 64-bit hash of full normalized section/block body (for exact match without storing huge strings) */
  bodyHash: string;
  /** Character length of normalized body */
  bodyLength: number;
  /** Capped normalized body snippet (up to 400 chars) for fuzzy similarity matching */
  bodySignature: string;
  /** Exact structural identity within a file snapshot */
  identity: string;
  /** 1-based start line in file */
  lineNumber: number;
}

export interface Snapshot {
  path: string;
  headings: Target[];
  blocks: Target[];
  /** Normalized outgoing target file paths referenced by this file (for reverse index) */
  referencedPaths: string[];
}

export interface QueuedTarget {
  target: Target;
  queuedAt: number;
}

export interface Migration {
  kind: TargetKind | "file";
  confidence: ConfidenceLevel;
  reason: string;
  oldPath: string;
  newPath: string;
  oldLabel: string;
  newLabel: string;
  oldHeadingPath?: string[];
  newHeadingPath?: string[];
}

export interface PendingConfirmation {
  id: string;
  migration: Migration;
  removedItem: QueuedTarget;
  addedItem: QueuedTarget;
  affectedFilesCount: number;
  affectedLinksCount: number;
  previewDetails: LinkUpdateDetail[];
}

export interface LinkUpdateDetail {
  sourceFile: string;
  lineNumber: number;
  linkKind: LinkKind;
  oldRaw: string;
  newRaw: string;
}

export interface UpdateBatchReport {
  id: string;
  createdAt: number;
  fileCount: number;
  linkCount: number;
  summaryText: string;
  migrations: Migration[];
  details: LinkUpdateDetail[];
}

export interface FileBackup {
  path: string;
  before: string;
  after: string;
}

export interface UndoRecord {
  id: string;
  createdAt: number;
  report: UpdateBatchReport;
  backups: FileBackup[];
}

export type VaultHealthStatus = "unique" | "ambiguous" | "orphaned";

export interface VaultHealthCandidate {
  path: string;
  label: string;
  headingPath?: string[];
  similarity: number;
}

export interface VaultHealthItem {
  id: string;
  sourceFile: string;
  lineNumber: number;
  linkKind: LinkKind;
  rawLink: string;
  targetKind: TargetKind;
  oldTargetPath: string;
  oldLabel: string;
  status: VaultHealthStatus;
  candidates: VaultHealthCandidate[];
}

export interface VaultHealthReport {
  scannedFiles: number;
  totalBroken: number;
  uniqueCount: number;
  ambiguousCount: number;
  orphanedCount: number;
  items: VaultHealthItem[];
}

export interface HealthFixSelection {
  itemId: string;
  candidateIndex: number;
}

export interface VaultFileEntry {
  path: string;
  extension: string;
}

export interface VaultBackend {
  listFiles(): VaultFileEntry[];
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  /** Resolve a link path (without #fragment) from sourcePath to a vault file path if known */
  resolveLinkTarget(linkPath: string, sourcePath: string): string | null;
}
