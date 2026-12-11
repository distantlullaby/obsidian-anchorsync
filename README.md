# AnchorSync (Smart Link Updater)

> **Automatically update Wiki, Markdown, YAML, and Canvas links when cutting headings or `^block-id` blocks to another note—or renaming headings in place.**

Website: [https://anchorsync.microglowclub.com](https://anchorsync.microglowclub.com)

---

## Why AnchorSync?

Native Obsidian automatically updates links when you rename or move a **file**, but **does not** update links pointing to **headings (`#Heading`)** or **blocks (`#^block-id`)** when you cut and paste content from Note B to Note C—leaving Note A's links pointing to an empty spot.

AnchorSync solves this with structural snapshots, a reverse link index, confidence grading, a persistent diff modal, and one-click undo.

---

## Features (Free vs. Pro)

### Free Tier
- Cross-file cut & paste migration and same-file heading rename for **Wiki links (`[[...]]`) and Wiki embeds (`![[...]]`)**
- Explicit **block ID (`^block-id`)** cross-file migration
- **Persistent Summary Modal** (never auto-closes until you click Close) listing every modified file, line number, and before/after diff
- Single-step **Undo**, custom ignored folders, and diagnostic log viewer

### Pro Tier (Paid License)
- **All link formats**: Standard Markdown relative links & embeds (`[text](./note.md#heading)`), Markdown reference-style definitions (`[id]: path#heading`), **YAML Frontmatter properties**, **Obsidian `.canvas` files**, table escaped pipes (`\|`), and nested `#Parent#Child` paths
- **Medium-confidence confirmation modal**: Safely catches moved sections even when the heading/body was slightly edited or the heading has an empty body
- **Vault-wide Broken Link Health Center**: Scans your entire vault for historical broken `#heading` and `#^block-id` links (even those created before installing AnchorSync) and batch-repairs them
- **Multi-step Undo history** (up to 20 batches)

---

## Disclosures (Obsidian Developer Policies)

1. **Paid Features / Licensing**: Core Wiki-link migration features are free. Advanced features (Markdown/YAML/Canvas formats, fuzzy confirmation, Vault Health Center, multi-step undo) require a paid Pro license key, available at [https://anchorsync.microglowclub.com/#pricing](https://anchorsync.microglowclub.com/#pricing).
2. **Network Usage**:
   - AnchorSync runs **100% locally** on your vault. Your notes, headings, and links are **never** uploaded or transmitted to any server. There is **zero** client-side telemetry.
   - Network requests occur **only** when you manually click **Activate Pro** in settings using a server key (connecting to `https://anchorsync.microglowclub.com/api/license/activate` to exchange for a signed offline token). Signed `SLU1.*` tokens verify completely offline using WebCrypto ECDSA P-256.

---

## Installation

### From GitHub Release / BRAT
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](../../releases).
2. Place them into `<YourVault>/.obsidian/plugins/smart-link-updater/`.
3. Enable **AnchorSync** in Obsidian → **Settings → Community plugins**.

*(Or install via the **BRAT** plugin using this repository URL.)*

---

## 中文说明

**AnchorSync** 解决 Obsidian 中「把文件 B 里的 `#标题` 或 `^块ID` 剪切到文件 C 后，文件 A 里的引用链接不会自动更新」的痛点：

- **免费版**：支持 Wiki 链接与嵌入的跨文件标题/块 ID 迁移、同文件改名、不自动关闭的明细弹窗、单步撤销、忽略文件夹与诊断日志。
- **Pro 专业版（付费激活码）**：支持标准 Markdown 相对路径链接、引用式链接、YAML 属性、`.canvas` 白板、中置信度微调确认框、全库历史断链体检与批量修复中心、20 步撤销栈。
- **隐私与联网说明**：所有索引均保存在本地内存中，绝不上传笔记内容；仅在设置页手动输入服务器激活码时连接 `https://anchorsync.microglowclub.com` 校验授权，支持 `SLU1.*` 离线签名激活。

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```
