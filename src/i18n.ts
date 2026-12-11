import { LanguageSetting, LinkKind } from "./types";

export type ResolvedLocale = "zh" | "en";

const ZH = {
  pluginName: "智能链接自动更新",
  cmdRebuild: "重建链接迁移索引",
  cmdShowLast: "查看最近一次链接更新详情",
  cmdUndoLast: "撤销上一次链接更新",
  cmdReviewPending: "处理待确认的疑似迁移",
  cmdRepairCurrent: "扫描并修复当前文件中的断链",
  cmdVaultHealth: "全库断链体检与批量修复中心 (Pro)",
  cmdShowLogs: "查看链接更新诊断日志",

  noticeIndexed: "已为 {count} 篇笔记建立链接迁移索引（反向索引已就绪）。",
  noticeNoLastReport: "暂无已执行的链接更新记录。",
  noticeNoPending: "当前没有待确认的疑似迁移。",
  noticeOpenMdFirst: "请先打开一篇 Markdown 笔记。",
  noticeNoBrokenCurrent: "当前文件中未发现可自动唯一修复的断链。",
  noticeUndoDone: "已撤销：恢复 {files} 个文件中的 {links} 处链接。",
  noticeUndoLatestDone: "已撤销最近一次更新：恢复 {files} 个文件中的 {links} 处链接。",
  noticeNoUndo: "当前没有可撤销的链接更新记录。",
  noticeLogsCopied: "诊断日志已复制到剪贴板。",
  noticeProActivated: "Pro 版已成功激活！（授权邮箱：{email}）",
  noticeProDeactivated: "已取消激活，当前已切换为免费版。",
  noticeProInvalid: "激活失败：{error}",

  summaryUpdated: "{files} 个文件中的 {links} 处链接已更新",
  summaryRepaired: "{files} 个文件中的 {links} 处断链已修复",
  modalResultSubtitle: "本弹窗不会自动消失，请核对以下更新明细后手动点击“关闭”。",
  modalMigrationsHeading: "识别到的内容迁移",
  modalDetailsHeading: "各文件更新明细",
  modalFileRenameLabel: "文件重命名/移动：{old} → {new}",
  modalCountBadge: "{count} 处",
  modalLineLoc: "第 {line} 行",
  modalCanvasLoc: "节点 #{line}",
  btnUndo: "撤销本次更新",
  btnClose: "关闭",
  btnViewDetails: "查看清单",
  btnUndoShort: "撤销",
  noticeMoreItems: "… 以及另外 {count} 处更新",

  confirmTitle: "发现 {count} 项疑似迁移（需确认）",
  confirmSubtitle: "由于标题/正文存在微调或为空正文标题，为防误改，请核对后选择要更新的条目。",
  confirmImpact: "影响 {files} 文件 / {links} 处",
  confirmMoreLinks: "… 另有 {count} 处链接",
  btnSkipAll: "全部跳过",
  btnConfirmSelected: "确认更新所选",

  healthTitle: "全库断链体检中心",
  healthSummary: "共扫描 {files} 篇笔记，发现 {total} 处断链（可直接修复 {unique} 处 · 多候选 {ambiguous} 处 · 疑似已删除 {orphaned} 处）",
  healthEmpty: "太棒了！当前知识库未发现失效的标题或块引用链接。",
  healthStatusUnique: "唯一推荐",
  healthStatusAmbiguous: "多个候选",
  healthStatusOrphaned: "未找到目标（疑似已删）",
  healthTargetSelect: "修复为：",
  btnRepairSelected: "一键修复所选 ({count})",
  btnRescan: "重新扫描",

  logTitle: "链接更新诊断日志（最近 {count} 条）",
  logSubtitle: "用于排查为什么某次编辑未触发匹配或查看具体匹配与性能统计。",
  logEmpty: "暂无日志记录。",
  btnCopyLogs: "复制日志",
  btnClear: "清空",

  proModalTitle: "解锁 Smart Link Updater Pro",
  proModalSubtitle: "当前为免费版（Free）。升级 Pro 版可解锁全链接格式、智能模糊确认与全库断链体检中心：",
  proFeature1: "全链接格式：Markdown 相对路径、引用式链接、YAML 属性、Canvas 白板、表格管道符与嵌套标题路径",
  proFeature2: "中置信度智能确认：剪切后微调标题/正文或空标题仍能精准识别并弹窗确认",
  proFeature3: "全库断链体检与一键批量修复中心：无需历史索引即可扫描并修复全库历史断链",
  proFeature4: "多步撤销历史栈（最多 20 批）与优先更新支持",
  btnBuyPro: "前往官网获取激活码",
  btnOpenSettingsActivate: "去设置页输入激活码",

  settingsTitle: "智能链接自动更新设置",
  settingsLicenseHeading: "版本与授权（Free / Pro）",
  settingsCurrentPlan: "当前版本",
  settingsPlanPro: "Pro 专业版（已激活 · {email} · 编号 {keyId}）",
  settingsPlanFree: "Free 免费版（支持 Wiki 链接基础自动更新、持久弹窗与单步撤销）",
  settingsLicenseKey: "Pro 激活码（License Key）",
  settingsLicenseKeyDesc: "粘贴购买后获取的离线签名激活码（SLU1.xxx）或输入服务器激活码并点击激活。",
  settingsLicensePlaceholder: "粘贴 SLU1.xxxx 激活码...",
  btnActivate: "激活 Pro",
  btnDeactivate: "取消激活",
  settingsLicenseApi: "授权验证服务器地址（可选）",
  settingsLicenseApiDesc: "留空则直接本地离线校验签名激活码；若填写你的 VPS 地址，可联网换取离线签名凭证。",

  settingsGeneralHeading: "通用与语言",
  settingsLang: "界面语言 / Language",
  settingsLangDesc: "自动跟随 Obsidian 语言或手动指定中文 / English。",
  settingsAutoHigh: "自动更新高置信度迁移",
  settingsAutoHighDesc: "当唯一块 ID 或标题+正文完全一致地跨文件迁移/同文件改名时，自动更新引用它的链接。",
  settingsPopupMode: "高置信度更新后的提示方式",
  settingsPopupModeDesc: "均不会自动消失，直到你手动点击关闭。",
  settingsPopupModal: "结果清单弹窗（推荐，展示全部明细与撤销）",
  settingsPopupNotice: "持久通知条（右下角不自动消失）",

  settingsProFeaturesHeading: "高级功能（Pro）",
  settingsProBadge: "[Pro]",
  settingsIncludeMd: "支持标准 Markdown 链接与引用式链接",
  settingsIncludeMdDesc: "同步更新 [文本](./笔记.md#标题)、![alt](...) 以及文末 [id]: 路径#标题。",
  settingsPromptMedium: "中置信度疑似迁移弹出确认框",
  settingsPromptMediumDesc: "当空标题迁移或剪切后微调了标题/正文时，弹窗列出候选并由你勾选确认。",
  settingsIncludeYaml: "同步更新 YAML 属性（Frontmatter）链接",
  settingsIncludeYamlDesc: "更新笔记顶部属性栏中的内部链接（如 \"[[文件A#标题1]]\"）。",
  settingsIncludeCanvas: "同步更新 Canvas 白板文件中的链接",
  settingsIncludeCanvasDesc: "更新 .canvas 文件里的文件节点 subpath 与卡片文本内链接。",
  settingsSimplifySelf: "目标移入当前文件时简化为同文件短链接",
  settingsSimplifySelfDesc: "例如当文件 C 中的 [[文件A#标题1]] 所指的标题1移入文件 C 后，简化为 [[#标题1]]。",

  settingsTuningHeading: "索引与匹配参数",
  settingsWindow: "迁移等待时间窗口（秒）",
  settingsWindowDesc: "从一个文件剪切出内容后，等待它粘贴到另一个文件的最长时间。",
  settingsSimilarity: "疑似迁移相似度阈值",
  settingsSimilarityDesc: "触发中置信度确认框所需的最低正文相似度（0.50 - 0.95）。",
  settingsIgnoredFolders: "忽略文件夹（每行一个路径）",
  settingsIgnoredFoldersDesc: "这些文件夹内的笔记变更与链接不会被索引或改写（如 Templates）。",
  settingsRebuild: "重建链接迁移索引",
  settingsRebuildDesc: "清空等待队列并重新扫描库中所有 Markdown 笔记（重建反向引用索引）。",
  btnRebuildNow: "立即重建",

  linkWiki: "Wiki 链接",
  linkWikiEmbed: "Wiki 嵌入",
  linkMarkdown: "Markdown 链接",
  linkMarkdownEmbed: "Markdown 嵌入",
  linkMarkdownRef: "引用式链接",
  linkYamlWiki: "YAML 属性 (Wiki)",
  linkYamlMd: "YAML 属性 (MD)",
  linkCanvasFile: "Canvas 文件节点",
  linkCanvasText: "Canvas 卡片文本",
};

const EN: typeof ZH = {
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
  modalFileRenameLabel: "File renamed/moved: {old} → {new}",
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
  healthSummary: "Scanned {files} notes, found {total} broken links ({unique} auto-fixable · {ambiguous} multi-candidate · {orphaned} orphaned)",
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
  settingsPlanPro: "Pro (Active · {email} · Key {keyId})",
  settingsPlanFree: "Free (Wiki links auto-update, persistent report modal & single-step undo)",
  settingsLicenseKey: "Pro License Key",
  settingsLicenseKeyDesc: "Paste your signed offline token (SLU1.xxx) or server license key and click Activate.",
  settingsLicensePlaceholder: "Paste SLU1.xxxx license key...",
  btnActivate: "Activate Pro",
  btnDeactivate: "Deactivate",
  settingsLicenseApi: "License verification API URL (optional)",
  settingsLicenseApiDesc: "Leave blank for offline ECDSA token verification; or point to your VPS endpoint.",

  settingsGeneralHeading: "General & Language",
  settingsLang: "Language / 界面语言",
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
  settingsIncludeYamlDesc: "Update internal links inside note properties (e.g. \"[[NoteA#Heading]]\").",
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
  linkCanvasText: "Canvas Text Card",
};

export type I18nKey = keyof typeof ZH;

export function resolveLocale(setting: LanguageSetting): ResolvedLocale {
  if (setting === "zh" || setting === "en") return setting;
  try {
    const stored = typeof window !== "undefined" ? window.localStorage?.getItem("language") : null;
    if (stored && stored.toLowerCase().startsWith("zh")) return "zh";
    if (stored && stored.toLowerCase().startsWith("en")) return "en";
    const navLang = typeof navigator !== "undefined" ? navigator.language : "zh";
    return navLang.toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "zh";
  }
}

export function createTranslator(setting: LanguageSetting) {
  const locale = resolveLocale(setting);
  const dict = locale === "en" ? EN : ZH;
  return (key: I18nKey, params?: Record<string, string | number>): string => {
    let text = dict[key] ?? ZH[key];
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
      }
    }
    return text;
  };
}

export function formatLinkKindLocalized(
  kind: LinkKind,
  t: (key: I18nKey) => string,
): string {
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
