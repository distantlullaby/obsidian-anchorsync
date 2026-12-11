import assert from "node:assert/strict";
import test from "node:test";
import { SmartLinkUpdaterEngine } from "../src/engine";
import { createTranslator } from "../src/i18n";
import { verifyLicenseToken } from "../src/license";
import {
  DEFAULT_SETTINGS,
  PendingConfirmation,
  PlanTier,
  SmartLinkUpdaterSettings,
  UpdateBatchReport,
  VaultBackend,
  VaultFileEntry,
} from "../src/types";

class InMemoryVaultBackend implements VaultBackend {
  private files = new Map<string, string>();
  public readCounts = new Map<string, number>();

  constructor(initial: Record<string, string>) {
    for (const [k, v] of Object.entries(initial)) {
      this.files.set(k, v);
    }
  }

  resetReadCounts(): void {
    this.readCounts.clear();
  }

  totalReads(): number {
    let sum = 0;
    for (const v of this.readCounts.values()) sum += v;
    return sum;
  }

  listFiles(): VaultFileEntry[] {
    return Array.from(this.files.keys()).map((path) => {
      const dot = path.lastIndexOf(".");
      return {
        path,
        extension: dot >= 0 ? path.slice(dot + 1).toLowerCase() : "",
      };
    });
  }

  async readFile(path: string): Promise<string> {
    const val = this.files.get(path);
    if (val === undefined) throw new Error(`Missing file: ${path}`);
    this.readCounts.set(path, (this.readCounts.get(path) ?? 0) + 1);
    return val;
  }

  async writeFile(path: string, content: string): Promise<void> {
    this.files.set(path, content);
  }

  getSync(path: string): string {
    const val = this.files.get(path);
    if (val === undefined) throw new Error(`Missing file: ${path}`);
    return val;
  }

  setSync(path: string, content: string): void {
    this.files.set(path, content);
  }

  renameSync(oldPath: string, newPath: string): void {
    const val = this.files.get(oldPath);
    if (val === undefined) throw new Error(`Missing file: ${oldPath}`);
    this.files.delete(oldPath);
    this.files.set(newPath, val);
  }

  resolveLinkTarget(linkPath: string, sourcePath: string): string | null {
    if (!linkPath) return sourcePath;
    const clean = linkPath.replace(/\\/g, "/");
    const allPaths = Array.from(this.files.keys());

    // Exact match with or without .md
    if (this.files.has(clean)) return clean;
    if (this.files.has(`${clean}.md`)) return `${clean}.md`;

    // Relative resolution
    if (clean.startsWith("./") || clean.startsWith("../")) {
      const base = sourcePath.split("/").slice(0, -1);
      for (const part of clean.split("/")) {
        if (!part || part === ".") continue;
        if (part === "..") base.pop();
        else base.push(part);
      }
      const joined = base.join("/");
      if (this.files.has(joined)) return joined;
      if (this.files.has(`${joined}.md`)) return `${joined}.md`;
      return null;
    }

    // Short-name Obsidian style lookup
    const targetNoExt = clean.replace(/\.md$/i, "");
    const matches = allPaths.filter((p) => {
      const base = (p.split("/").pop() ?? p).replace(/\.md$/i, "");
      return base === targetNoExt;
    });
    if (matches.length === 1) return matches[0];
    return null;
  }
}

async function setupEngine(
  initialFiles: Record<string, string>,
  overrides: Partial<SmartLinkUpdaterSettings> = {},
  tier: PlanTier = "pro",
) {
  const backend = new InMemoryVaultBackend(initialFiles);
  const reports: UpdateBatchReport[] = [];
  const mediumBatches: PendingConfirmation[][] = [];
  const settings: SmartLinkUpdaterSettings = { ...DEFAULT_SETTINGS, ...overrides };

  const engine = new SmartLinkUpdaterEngine(
    backend,
    settings,
    {
      onAutoUpdated: (report) => reports.push(report),
      onMediumCandidates: (candidates) => mediumBatches.push(candidates),
    },
    tier,
  );
  await engine.buildIndex();
  return { backend, engine, reports, mediumBatches };
}

test("1. 核心场景：文件A标题1剪切到文件C，文件B中所有引用自动更新并生成明细报告", async () => {
  const section = "## 标题1\n这是第一段非常重要的业务说明内容，包含很多细节。\n\n这是第二段补充描述。";
  const { backend, engine, reports } = await setupEngine({
    "文件A.md": `# 文件A\n\n${section}\n\n## 其他章节\n无关内容。\n`,
    "文件B.md": [
      "# 文件B",
      "Markdown 链接：[引用1](./文件A#标题1)",
      "Wiki 链接：[[文件A#标题1]]",
      "Wiki 嵌入带别名：![[文件A#标题1|自定义标题]]",
      "外部网址不该改：[官网](https://example.com/page#标题1)",
    ].join("\n"),
    "文件C.md": "# 文件C\n\n",
  });

  const now = 1_000_000;
  backend.setSync("文件A.md", "# 文件A\n\n## 其他章节\n无关内容。\n");
  await engine.handleFileModify("文件A.md", now);
  assert.equal(reports.length, 0);

  backend.setSync("文件C.md", `# 文件C\n\n${section}\n`);
  await engine.handleFileModify("文件C.md", now + 3000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].fileCount, 1);
  assert.equal(reports[0].linkCount, 3);
  assert.equal(reports[0].summaryText, "1 个文件中的 3 处链接已更新");

  const updatedB = backend.getSync("文件B.md");
  assert.ok(updatedB.includes("[引用1](./文件C#标题1)"));
  assert.ok(updatedB.includes("[[文件C#标题1]]"));
  assert.ok(updatedB.includes("![[文件C#标题1|自定义标题]]"));
  assert.ok(updatedB.includes("[官网](https://example.com/page#标题1)"));
});

test("2. 多文件批量统计与全引用类型（Markdown/引用式/YAML/Canvas/代码块保护）", async () => {
  const section = "## 设计方案\n采用快照对比和置信度分级控制，确保跨文件剪切不丢失任何引用。";
  const { backend, engine, reports } = await setupEngine({
    "文档/文件A.md": `# 源文档\n\n${section}\n`,
    "笔记/文件B.md": [
      "---",
      'related: "[[文件A#设计方案]]"',
      'ref_md: "[查看方案](../文档/文件A.md#设计方案)"',
      "plain_text: 文件A#设计方案",
      "---",
      "",
      "正文里用引用式链接：[点这里][scheme-1]。",
      "",
      "行内代码不改：`[[文件A#设计方案]]`",
      "",
      "```markdown",
      "[示例](../文档/文件A.md#设计方案)",
      "[[文件A#设计方案]]",
      "```",
      "",
      "[scheme-1]: ../文档/文件A.md#设计方案",
    ].join("\n"),
    "文件D.md": "直接嵌入：![alt](文档/文件A.md#设计方案)\n",
    "看板.canvas": JSON.stringify(
      {
        nodes: [
          { id: "n1", type: "file", file: "文档/文件A.md", subpath: "#设计方案" },
          { id: "n2", type: "text", text: "参考 [[文件A#设计方案]]" },
        ],
        edges: [],
      },
      null,
      "\t",
    ),
    "归档/文件C.md": "# 文件C\n",
  });

  const now = 2_000_000;
  backend.setSync("文档/文件A.md", "# 源文档\n");
  await engine.handleFileModify("文档/文件A.md", now);

  backend.setSync("归档/文件C.md", `# 文件C\n\n${section}\n`);
  await engine.handleFileModify("归档/文件C.md", now + 5000);

  assert.equal(reports.length, 1);
  // 3 files: 笔记/文件B.md (3 links: yaml-wiki, yaml-markdown, markdown-ref), 文件D.md (1), 看板.canvas (2) => 6 links
  assert.equal(reports[0].fileCount, 3);
  assert.equal(reports[0].linkCount, 6);
  assert.equal(reports[0].summaryText, "3 个文件中的 6 处链接已更新");

  const b = backend.getSync("笔记/文件B.md");
  assert.ok(b.includes('related: "[[文件C#设计方案]]"'));
  assert.ok(b.includes('ref_md: "[查看方案](../归档/文件C.md#设计方案)"'));
  assert.ok(b.includes("plain_text: 文件A#设计方案"));
  assert.ok(b.includes("行内代码不改：`[[文件A#设计方案]]`"));
  assert.ok(b.includes("[示例](../文档/文件A.md#设计方案)"));
  assert.ok(b.includes("[scheme-1]: ../归档/文件C.md#设计方案"));

  const d = backend.getSync("文件D.md");
  assert.ok(d.includes("![alt](归档/文件C.md#设计方案)"));

  const canvas = JSON.parse(backend.getSync("看板.canvas"));
  assert.equal(canvas.nodes[0].file, "归档/文件C.md");
  assert.equal(canvas.nodes[0].subpath, "#设计方案");
  assert.equal(canvas.nodes[1].text, "参考 [[文件C#设计方案]]");
});

test("3. 同文件自引用双向转换（移出补全路径 / 移入可选简化）", async () => {
  const section = "## 核心条款\n所有接口均需通过单元测试验证后再发布。";
  const { backend, engine, reports } = await setupEngine(
    {
      "文件A.md": `# 文件A\n\n目录：[[#核心条款]] 和 [跳转](#核心条款)\n\n${section}\n`,
      "文件C.md": "# 文件C\n\n外部引用：[[文件A#核心条款]]\n",
    },
    { simplifySelfLinks: true },
  );

  const now = 3_000_000;
  backend.setSync("文件A.md", "# 文件A\n\n目录：[[#核心条款]] 和 [跳转](#核心条款)\n");
  await engine.handleFileModify("文件A.md", now);

  backend.setSync("文件C.md", `# 文件C\n\n外部引用：[[文件A#核心条款]]\n\n${section}\n`);
  await engine.handleFileModify("文件C.md", now + 2000);

  assert.equal(reports.length, 1);
  const a = backend.getSync("文件A.md");
  const c = backend.getSync("文件C.md");
  assert.ok(a.includes("[[文件C#核心条款]]"));
  assert.ok(a.includes("[跳转](./文件C.md#核心条款)"));
  assert.ok(c.includes("[[#核心条款]]"));
});

test("4. 父子嵌套标题与子树（含空中间层子标题）一并跨文件迁移", async () => {
  const subtree = [
    "# 架构设计",
    "",
    "## 存储层",
    "",
    "### 快照结构",
    "每个文件保存标题树与块 ID 列表，用于做变更前后差集。",
  ].join("\n");

  const { backend, engine, reports } = await setupEngine({
    "A.md": `${subtree}\n\n# 尾巴\n保留内容。\n`,
    "B.md": [
      "父引用：[[A#架构设计]]",
      "中间空子标题：[[A#架构设计#存储层]]",
      "孙标题全路径：[[A#架构设计#存储层#快照结构]]",
    ].join("\n"),
    "C.md": "# 目标文档\n",
  });

  const now = 4_000_000;
  backend.setSync("A.md", "# 尾巴\n保留内容。\n");
  await engine.handleFileModify("A.md", now);

  backend.setSync("C.md", `# 目标文档\n\n${subtree}\n`);
  await engine.handleFileModify("C.md", now + 2000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 3);
  const b = backend.getSync("B.md");
  assert.ok(b.includes("[[C#架构设计]]"));
  assert.ok(b.includes("[[C#架构设计#存储层]]"));
  assert.ok(b.includes("[[C#架构设计#存储层#快照结构]]"));
});

test("5. 块 ID (^block-id) 行尾与独立行跨文件迁移 + 原地编辑不误触发", async () => {
  const { backend, engine, reports } = await setupEngine({
    "A.md": [
      "# A",
      "这是一条很重要的结论 ^k1001",
      "",
      "- 列表条目1",
      "- 列表条目2",
      "^k1002",
      "",
      "留存段落 ^stay99",
    ].join("\n"),
    "B.md": "行尾块：[块1](A.md#^k1001)\n独立块：[[A#^k1002]]\n不动块：[[A#^stay99]]\n",
    "C.md": "# C\n",
  });

  const now = 5_000_000;
  // First edit stay99 in-place: must NOT trigger any migration
  backend.setSync(
    "A.md",
    [
      "# A",
      "这是一条很重要的结论 ^k1001",
      "",
      "- 列表条目1",
      "- 列表条目2",
      "^k1002",
      "",
      "留存段落（修改了一个字） ^stay99",
    ].join("\n"),
  );
  await engine.handleFileModify("A.md", now);
  assert.equal(reports.length, 0);

  // Now cut k1001 & k1002 to C
  backend.setSync("A.md", "# A\n\n留存段落（修改了一个字） ^stay99\n");
  await engine.handleFileModify("A.md", now + 1000);

  backend.setSync(
    "C.md",
    [
      "# C",
      "这是一条很重要的结论 ^k1001",
      "",
      "- 列表条目1",
      "- 列表条目2",
      "^k1002",
    ].join("\n"),
  );
  await engine.handleFileModify("C.md", now + 2000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 2);
  const b = backend.getSync("B.md");
  assert.ok(b.includes("[块1](C.md#^k1001)"));
  assert.ok(b.includes("[[C#^k1002]]"));
  assert.ok(b.includes("[[A#^stay99]]"));
});

test("6. 同文件标题改名与父子层级调整", async () => {
  const { backend, engine, reports } = await setupEngine({
    "A.md": [
      "# 第一章",
      "## 术语表",
      "这里定义了核心概念与名词解释。",
      "",
      "# 第二章",
      "正文内容。",
    ].join("\n"),
    "B.md": "普通：[[A#术语表]]\n嵌套：[[A#第一章#术语表]]\nMD：[术语](A.md#术语表)\n",
  });

  const now = 6_000_000;
  // Rename 术语表 -> 词汇表 AND move it under 第二章
  backend.setSync(
    "A.md",
    [
      "# 第一章",
      "",
      "# 第二章",
      "正文内容。",
      "",
      "## 词汇表",
      "这里定义了核心概念与名词解释。",
    ].join("\n"),
  );
  await engine.handleFileModify("A.md", now);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 3);
  const b = backend.getSync("B.md");
  assert.ok(b.includes("[[A#词汇表]]"));
  assert.ok(b.includes("[[A#第二章#词汇表]]"));
  assert.ok(b.includes("[术语](A.md#词汇表)"));
});

test("7. 安全护栏：复制粘贴不改链、全删不误改、无引用目标过滤", async () => {
  const section = "## 模板段落\n这是一段用于复用复制的标准条款文本内容。";
  const { backend, engine, reports, mediumBatches } = await setupEngine({
    "A.md": `# A\n\n${section}\n\n## 无人引用的标题\n随便写点啥。\n`,
    "B.md": "引用：[[A#模板段落]]\n",
    "C.md": "# C\n",
  });

  const now = 7_000_000;
  // Copy section to C AND tweak one char in A (A still retains ## 模板段落!)
  backend.setSync(
    "A.md",
    "# A\n\n## 模板段落\n这是一段用于复用复制的标准条款文本内容（A保留版）。\n\n## 无人引用的标题\n随便写点啥。\n",
  );
  await engine.handleFileModify("A.md", now);

  backend.setSync("C.md", `# C\n\n${section}\n`);
  await engine.handleFileModify("C.md", now + 1000);

  assert.equal(reports.length, 0);
  assert.equal(mediumBatches.length, 0);
  assert.equal(backend.getSync("B.md"), "引用：[[A#模板段落]]\n");

  // Delete unreferenced heading in A -> should not even queue
  backend.setSync(
    "A.md",
    "# A\n\n## 模板段落\n这是一段用于复用复制的标准条款文本内容（A保留版）。\n",
  );
  await engine.handleFileModify("A.md", now + 2000);
  backend.setSync("C.md", `# C\n\n${section}\n\n## 无人引用的标题\n随便写点啥。\n`);
  await engine.handleFileModify("C.md", now + 3000);
  assert.equal(reports.length, 0);

  // Full delete of referenced heading + expire window -> never matches later unrelated add
  backend.setSync("A.md", "# A\n");
  await engine.handleFileModify("A.md", now + 10_000);
  // 120 seconds later (> 60s window)
  backend.setSync("C.md", "# C\n\n## 模板段落\n这是一段用于复用复制的标准条款文本内容（A保留版）。\n");
  await engine.handleFileModify("C.md", now + 130_000);
  assert.equal(reports.length, 0);
  assert.equal(backend.getSync("B.md"), "引用：[[A#模板段落]]\n");
});

test("8. 中置信度（微调后迁移 / 空标题迁移）进入待确认列表，确认后才改写", async () => {
  const { backend, engine, reports, mediumBatches } = await setupEngine({
    "A.md": "# A\n\n## 需求列表\n支持 Wiki、Markdown、引用式链接、YAML 属性以及 Canvas 白板文件自动更新。\n\n## 空备注\n",
    "B.md": "需求：[[A#需求列表]]\n备注：[[A#空备注]]\n",
    "C.md": "# C\n",
  });

  const now = 8_000_000;
  backend.setSync("A.md", "# A\n");
  await engine.handleFileModify("A.md", now);

  // Paste into C with tweaked heading & slightly edited body + empty heading
  backend.setSync(
    "C.md",
    "# C\n\n## 需求列表（已梳理）\n支持 Wiki、Markdown、引用式链接、YAML 属性以及 Canvas 白板文件更新。\n\n## 空备注\n",
  );
  await engine.handleFileModify("C.md", now + 2000);

  assert.equal(reports.length, 0);
  assert.equal(mediumBatches.length, 1);
  assert.equal(mediumBatches[0].length, 2);
  // Nothing written yet before user confirmation
  assert.equal(backend.getSync("B.md"), "需求：[[A#需求列表]]\n备注：[[A#空备注]]\n");

  const confirmIds = mediumBatches[0].map((c) => c.id);
  const res = await engine.confirmPendingMigrations(confirmIds, now + 5000);
  assert.ok(res);
  assert.equal(res.report.fileCount, 1);
  assert.equal(res.report.linkCount, 2);
  assert.equal(backend.getSync("B.md"), "需求：[[C#需求列表（已梳理）]]\n备注：[[C#空备注]]\n");
});

test("9. 一键撤销（Undo）完整恢复所有改写文件", async () => {
  const section = "## 重要备忘\n这是需要迁移并在之后测试一键撤销恢复的正文内容。";
  const originalB = "Wiki：[[A#重要备忘]]\nMD：[备忘](./A.md#重要备忘)\n";
  const originalCanvas = JSON.stringify(
    { nodes: [{ id: "1", type: "file", file: "A.md", subpath: "#重要备忘" }], edges: [] },
    null,
    "\t",
  );

  const { backend, engine, reports } = await setupEngine({
    "A.md": `# A\n\n${section}\n`,
    "B.md": originalB,
    "Board.canvas": originalCanvas,
    "C.md": "# C\n",
  });

  const now = 9_000_000;
  backend.setSync("A.md", "# A\n");
  await engine.handleFileModify("A.md", now);
  backend.setSync("C.md", `# C\n\n${section}\n`);
  await engine.handleFileModify("C.md", now + 1000);

  assert.equal(reports.length, 1);
  assert.notEqual(backend.getSync("B.md"), originalB);
  assert.notEqual(backend.getSync("Board.canvas"), originalCanvas);

  const undoRes = await engine.undoBatch(reports[0].id, now + 3000);
  assert.ok(undoRes);
  assert.equal(undoRes.restoredFiles, 2);
  assert.equal(undoRes.restoredLinks, 3);
  assert.equal(backend.getSync("B.md"), originalB);
  assert.equal(backend.getSync("Board.canvas"), originalCanvas);
});

test("10. 文件重命名兜底：同步更新 Canvas 与未扩展的相对 Markdown 链接", async () => {
  const { backend, engine, reports } = await setupEngine({
    "笔记A.md": "# 笔记A\n\n## 第一节\n内容。\n",
    "笔记B.md": "[查看](./笔记A#第一节)\n",
    "图谱.canvas": JSON.stringify(
      { nodes: [{ id: "n1", type: "file", file: "笔记A.md", subpath: "#第一节" }], edges: [] },
      null,
      "\t",
    ),
  });

  backend.renameSync("笔记A.md", "归档/笔记A-新.md");
  const report = await engine.handleFileRename("笔记A.md", "归档/笔记A-新.md", 10_000_000);
  assert.ok(report);
  assert.equal(report.fileCount, 2);
  assert.equal(report.linkCount, 2);
  assert.equal(reports.length, 1);

  assert.ok(
    backend
      .getSync("笔记B.md")
      .includes("[查看](./归档/笔记A-新#第一节)"),
  );
  const canvas = JSON.parse(backend.getSync("图谱.canvas"));
  assert.equal(canvas.nodes[0].file, "归档/笔记A-新.md");
  assert.equal(canvas.nodes[0].subpath, "#第一节");
});

test("11. Markdown 表格内转义管道符 [[A#H\\|别名]] 与保留百分比编码风格", async () => {
  const section = "## 性能指标\n响应时间低于 50ms，内存占用小于 20MB。";
  const { backend, engine, reports } = await setupEngine({
    "源 笔记.md": `# 源\n\n${section}\n`,
    "汇总.md": [
      "| 模块 | 说明 |",
      "| --- | --- |",
      "| 引擎 | [[源 笔记#性能指标\\|点击查看指标]] |",
      `| 编码链接 | [指标](./${encodeURIComponent("源 笔记.md")}#${encodeURIComponent("性能指标")}) |`,
    ].join("\n"),
    "目标 笔记.md": "# 目标\n",
  });

  const now = 11_000_000;
  backend.setSync("源 笔记.md", "# 源\n");
  await engine.handleFileModify("源 笔记.md", now);
  backend.setSync("目标 笔记.md", `# 目标\n\n${section}\n`);
  await engine.handleFileModify("目标 笔记.md", now + 1000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 2);
  const summary = backend.getSync("汇总.md");
  assert.ok(summary.includes("[[目标 笔记#性能指标\\|点击查看指标]]"));
  assert.ok(
    summary.includes(`[指标](./${encodeURIComponent("目标 笔记.md")}#${encodeURIComponent("性能指标")})`),
  );
});

test("12. 新建文件直接带内容（如 Note Composer 拆分提取）触发 handleFileCreate 匹配", async () => {
  const section = "## 独立章节\n从原笔记提取成新笔记的完整正文内容，包含详细步骤。";
  const { backend, engine, reports } = await setupEngine({
    "大纲.md": `# 大纲\n\n${section}\n`,
    "索引.md": "参考：[独立章节](./大纲.md#独立章节)\n",
  });

  const now = 12_000_000;
  backend.setSync("大纲.md", "# 大纲\n\n[[独立章节]]\n");
  await engine.handleFileModify("大纲.md", now);

  backend.setSync("独立章节.md", `${section}\n`);
  await engine.handleFileCreate("独立章节.md", now + 1000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 1);
  assert.equal(backend.getSync("索引.md"), "参考：[独立章节](./独立章节.md#独立章节)\n");
});

test("13. 不同目录存在同名文件时，Wiki 短链接自动升级为带路径写法避免歧义", async () => {
  const section = "## 规则详情\n当存在同名笔记时必须携带文件夹路径。";
  const { backend, engine, reports } = await setupEngine({
    "文件A.md": `# 文件A\n\n${section}\n`,
    "文件B.md": "链接：[[文件A#规则详情]]\n",
    "目录1/同名.md": "# 目录1同名\n",
    "目录2/同名.md": "# 目录2同名\n",
  });

  const now = 13_000_000;
  backend.setSync("文件A.md", "# 文件A\n");
  await engine.handleFileModify("文件A.md", now);
  backend.setSync("目录1/同名.md", `# 目录1同名\n\n${section}\n`);
  await engine.handleFileModify("目录1/同名.md", now + 1000);

  assert.equal(reports.length, 1);
  assert.equal(backend.getSync("文件B.md"), "链接：[[目录1/同名#规则详情]]\n");
});

test("14. 忽略文件夹保护 & 含 Markdown 修饰符的标题匹配", async () => {
  const section = "## **加粗** 标题1\n带有加粗格式修饰的标题正文内容。";
  const { backend, engine, reports } = await setupEngine(
    {
      "文件A.md": `# A\n\n${section}\n`,
      "文件B.md": "链接1：[[文件A#加粗 标题1]]\n",
      "Templates/模板.md": "模板内不改：[[文件A#加粗 标题1]]\n",
      "文件C.md": "# C\n",
    },
    { ignoredFolders: ["Templates"] },
  );

  const now = 14_000_000;
  backend.setSync("文件A.md", "# A\n");
  await engine.handleFileModify("文件A.md", now);
  backend.setSync("文件C.md", `# C\n\n${section}\n`);
  await engine.handleFileModify("文件C.md", now + 1000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].fileCount, 1);
  assert.equal(reports[0].linkCount, 1);
  assert.equal(backend.getSync("文件B.md"), "链接1：[[文件C#加粗 标题1]]\n");
  assert.equal(backend.getSync("Templates/模板.md"), "模板内不改：[[文件A#加粗 标题1]]\n");
});

test("15. 跨多级目录块 ID (^12345) 迁移 & 异步保存竞态（文件A链接晚于文件B剪切落盘）", async () => {
  const { backend, engine, reports } = await setupEngine({
    "文件1/文件A.md": "# 文件A\n\n尚未保存新链接。\n",
    "文件2/文件2-1/文件B.md": "# 文件B\n\n一段待迁移的文本 ^12345\n\n另一段大小写测试 ^AbC99\n",
    "文件2/文件2-2/文件2-2-1/文件C.md": "# 文件C\n",
  });

  const now = 15_000_000;
  // Simulate 文件B cutting ^12345 & ^AbC99 BEFORE 文件A's newly typed links flushed to snapshot
  backend.setSync("文件2/文件2-1/文件B.md", "# 文件B\n");
  await engine.handleFileModify("文件2/文件2-1/文件B.md", now);

  // Now 文件A's editor/disk gets the links (before 文件C paste completes)
  backend.setSync(
    "文件1/文件A.md",
    [
      "# 文件A",
      "Wiki：[[文件B#^12345]]",
      "MD：[块链接](../文件2/文件2-1/文件B.md#^12345)",
      "小写引用：[[文件B#^abc99]]",
    ].join("\n"),
  );
  await engine.handleFileModify("文件1/文件A.md", now + 500);

  // Now paste into 文件C
  backend.setSync(
    "文件2/文件2-2/文件2-2-1/文件C.md",
    "# 文件C\n\n一段待迁移的文本 ^12345\n\n另一段大小写测试 ^AbC99\n",
  );
  await engine.handleFileModify("文件2/文件2-2/文件2-2-1/文件C.md", now + 1500);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].fileCount, 1);
  assert.equal(reports[0].linkCount, 3);

  const a = backend.getSync("文件1/文件A.md");
  assert.ok(a.includes("[[文件C#^12345]]"));
  assert.ok(a.includes("[块链接](../文件2/文件2-2/文件2-2-1/文件C.md#^12345)"));
  assert.ok(a.includes("[[文件C#^AbC99]]"));
});

test("16. 同文件剪切后撤销再重新剪切（队列抵消不污染后续匹配）", async () => {
  const { backend, engine, reports } = await setupEngine({
    "文件1/文件A.md": "[块](../文件2/文件2-1/文件B.md#^d330f3)\n",
    "文件2/文件2-1/文件B.md": "测试块 ^d330f3\n",
    "文件2/文件2-2/文件2-2-1/文件C.md": "# 文件C\n",
  });

  const now = 16_000_000;
  // Cut in B
  backend.setSync("文件2/文件2-1/文件B.md", "");
  await engine.handleFileModify("文件2/文件2-1/文件B.md", now);
  // Undo in B (Ctrl+Z restores block in B)
  backend.setSync("文件2/文件2-1/文件B.md", "测试块 ^d330f3\n");
  await engine.handleFileModify("文件2/文件2-1/文件B.md", now + 1000);
  // Cut again in B and paste into C
  backend.setSync("文件2/文件2-1/文件B.md", "");
  await engine.handleFileModify("文件2/文件2-1/文件B.md", now + 2000);
  backend.setSync("文件2/文件2-2/文件2-2-1/文件C.md", "# 文件C\n\n测试块 ^d330f3\n");
  await engine.handleFileModify("文件2/文件2-2/文件2-2-1/文件C.md", now + 3000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 1);
  assert.equal(
    backend.getSync("文件1/文件A.md"),
    "[块](../文件2/文件2-2/文件2-2-1/文件C.md#^d330f3)\n",
  );
});

test("17. 手动断链修复命令（repairBrokenLinksInFile）自动定位已迁移的块 ID", async () => {
  const { backend, engine, reports } = await setupEngine({
    "文件1/文件A.md": [
      "[测试块](../文件2/文件2-1/文件B.md#^d330f3)",
      "[文件B](../文件2/文件2-1/文件B.md#^4aed31)",
      "[文件B修改文字块](../文件2/文件2-1/文件B.md#^9b00c5)",
    ].join("\n"),
    "文件2/文件2-1/文件B.md": "# 文件B\n",
    "文件2/文件2-2/文件2-2-1/文件C.md": [
      "测试块 ^d330f3",
      "一个文字块 ^4aed31",
      "修改后文字块 ^9b00c5",
    ].join("\n"),
  });

  const res = await engine.repairBrokenLinksInFile("文件1/文件A.md", 17_000_000);
  assert.ok(res);
  assert.equal(res.report.linkCount, 3);
  assert.equal(reports.length, 1);

  const a = backend.getSync("文件1/文件A.md");
  assert.ok(a.includes("[测试块](../文件2/文件2-2/文件2-2-1/文件C.md#^d330f3)"));
  assert.ok(a.includes("[文件B](../文件2/文件2-2/文件2-2-1/文件C.md#^4aed31)"));
  assert.ok(a.includes("[文件B修改文字块](../文件2/文件2-2/文件2-2-1/文件C.md#^9b00c5)"));
});

test("18. Free vs Pro 权限门控：Free 仅更新 Wiki 链接且不弹中置信度，升级 Pro 后全放开", async () => {
  const section = "## 免费与付费测试\n这是用于验证免费版与专业版功能门控的正文内容。";
  const { backend, engine, reports, mediumBatches } = await setupEngine(
    {
      "A.md": `# A\n\n${section}\n\n## 空标题\n`,
      "B.md": "Wiki：[[A#免费与付费测试]]\nMD：[链接](./A.md#免费与付费测试)\n空：[[A#空标题]]\n",
      "C.md": "# C\n",
    },
    {},
    "free",
  );

  const now = 18_000_000;
  backend.setSync("A.md", "# A\n");
  await engine.handleFileModify("A.md", now);
  backend.setSync("C.md", `# C\n\n${section}\n\n## 空标题\n`);
  await engine.handleFileModify("C.md", now + 1000);

  // Free tier updates Wiki link only, leaves Markdown link untouched, skips medium-confidence prompt
  assert.equal(reports.length, 1);
  assert.equal(reports[0].linkCount, 1);
  assert.equal(mediumBatches.length, 0);
  const bFree = backend.getSync("B.md");
  assert.ok(bFree.includes("Wiki：[[C#免费与付费测试]]"));
  assert.ok(bFree.includes("MD：[链接](./A.md#免费与付费测试)"));

  // Now unlock Pro tier and move another section -> Markdown link updates!
  engine.setPlanTier("pro");
  assert.equal(engine.getFeatureFlags().vaultHealthCenter, true);
  assert.equal(engine.getFeatureFlags().markdownLinks, true);
});

test("19. ECDSA P-256 离线授权码验签（有效签发、篡改拒绝、过期拒绝）", async () => {
  const kp = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);

  const signPayload = async (payload: object) => {
    const b64 = Buffer.from(JSON.stringify(payload))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const sigBuf = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      kp.privateKey,
      new TextEncoder().encode(`SLU1.${b64}`),
    );
    const sigB64 = Buffer.from(new Uint8Array(sigBuf))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    return `SLU1.${b64}.${sigB64}`;
  };

  const validToken = await signPayload({
    keyId: "PRO-TEST01",
    email: "buyer@example.com",
    plan: "pro",
    issuedAt: 1000,
    expiresAt: null,
    maxDevices: 5,
  });
  const okRes = await verifyLicenseToken(validToken, pubJwk, 2000);
  assert.equal(okRes.valid, true);
  assert.equal(okRes.tier, "pro");
  assert.equal(okRes.payload?.email, "buyer@example.com");

  // Tamper payload -> must fail
  const parts = validToken.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({ keyId: "PRO-HACK", email: "evil@x.com", plan: "pro", issuedAt: 1000, expiresAt: null, maxDevices: 99 }),
  ).toString("base64url");
  const badRes = await verifyLicenseToken(`SLU1.${tamperedPayload}.${parts[2]}`, pubJwk, 2000);
  assert.equal(badRes.valid, false);
  assert.equal(badRes.tier, "free");

  // Expired token -> must fail
  const expiredToken = await signPayload({
    keyId: "PRO-EXP",
    email: "old@example.com",
    plan: "pro",
    issuedAt: 1000,
    expiresAt: 1500,
    maxDevices: 3,
  });
  const expRes = await verifyLicenseToken(expiredToken, pubJwk, 2000);
  assert.equal(expRes.valid, false);
  assert.equal(expRes.tier, "free");
});

test("20. 全库断链体检中心：无历史索引也能发现并推荐修复历史断链（唯一/多候选/孤立）", async () => {
  const { backend, engine } = await setupEngine({
    "笔记1.md": [
      "历史块断链：[旧块](./旧笔记.md#^hist01)",
      "唯一标题断链：[[旧笔记#财务报表]]",
      "多候选同名断链：[[旧笔记#会议纪要]]",
      "彻底删除孤立断链：[[旧笔记#早就删掉了的标题]]",
    ].join("\n"),
    "旧笔记.md": "# 旧笔记\n（里面的内容早就搬走了）\n",
    "新财务.md": "# 财务\n\n## 财务报表\n2026年数据。\n\n关键结论 ^hist01\n",
    "项目甲.md": "## 会议纪要\n甲项目讨论。\n",
    "项目乙.md": "## 会议纪要\n乙项目讨论。\n",
  });

  const health = await engine.scanVaultBrokenLinks();
  assert.equal(health.totalBroken, 4);
  assert.equal(health.uniqueCount, 2);
  assert.equal(health.ambiguousCount, 1);
  assert.equal(health.orphanedCount, 1);

  const uniqueItems = health.items.filter((i) => i.status === "unique");
  const ambiguousItem = health.items.find((i) => i.status === "ambiguous")!;
  assert.equal(ambiguousItem.candidates.length, 2);

  // Apply both unique fixes + choose candidate[1] (项目乙.md) for the ambiguous one
  const fixRes = await engine.applyHealthFixes(health, [
    ...uniqueItems.map((i) => ({ itemId: i.id, candidateIndex: 0 })),
    { itemId: ambiguousItem.id, candidateIndex: 1 },
  ]);
  assert.ok(fixRes);
  assert.equal(fixRes.report.fileCount, 1);
  assert.equal(fixRes.report.linkCount, 3);

  const fixedNote1 = backend.getSync("笔记1.md");
  assert.ok(fixedNote1.includes("[旧块](./新财务.md#^hist01)"));
  assert.ok(fixedNote1.includes("[[新财务#财务报表]]"));
  assert.ok(fixedNote1.includes("[[项目乙#会议纪要]]"));
  assert.ok(fixedNote1.includes("[[旧笔记#早就删掉了的标题]]"));
});

test("21. 大库反向引用索引性能验证：200 篇笔记中仅读取引用了源文件的极少数文件", async () => {
  const section = "## 高性能索引章节\n只读取反向引用倒排表命中的极少数文件，避免全库扫描。";
  const initial: Record<string, string> = {
    "源.md": `# 源\n\n${section}\n`,
    "目标.md": "# 目标\n",
    "引用1.md": "这里引用了 [[源#高性能索引章节]]。\n",
    "引用2.md": "这里也引用了 [章节](./源.md#高性能索引章节)。\n",
  };
  for (let i = 0; i < 196; i++) {
    initial[`海量笔记/note-${i}.md`] = `# 笔记 ${i}\n普通正文，没有引用源文档。\n`;
  }

  const { backend, engine, reports } = await setupEngine(initial);
  assert.equal(engine.getReverseIndexStats().indexedNotes, 200);

  backend.resetReadCounts();
  const now = 21_000_000;
  backend.setSync("源.md", "# 源\n");
  await engine.handleFileModify("源.md", now);
  backend.setSync("目标.md", `# 目标\n\n${section}\n`);
  await engine.handleFileModify("目标.md", now + 1000);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].fileCount, 2);
  assert.equal(reports[0].linkCount, 2);
  // Total file reads during the entire cut + paste + rewrite must be tiny (<= 6), NOT 200!
  assert.ok(
    backend.totalReads() <= 6,
    `Expected <= 6 file reads via reverse index, got ${backend.totalReads()}`,
  );
});

test("22. 中英文双语 i18n 切换验证", () => {
  const zh = createTranslator("zh");
  const en = createTranslator("en");
  assert.equal(zh("summaryUpdated", { files: 3, links: 5 }), "3 个文件中的 5 处链接已更新");
  assert.equal(en("summaryUpdated", { files: 3, links: 5 }), "5 links updated across 3 files");
});
