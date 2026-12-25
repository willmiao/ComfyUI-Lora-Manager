# WebUI 设计铁律与文案/层级审计（最高优先级）

> 状态：2026-12-25 审计结论与优化设计提案（P1 / F10 / F11 画板已同步到设计画布）。
> 画布页面：**「设计铁律与减法重设计」**（`page` id：`principles`）
> - `P1` `DesignPrinciples.dc.html`：8 条设计铁律 + i18n 实测账与纪律（**文案、信息层级、视觉节奏的 highest priority**）
> - `F10` `FinalDownloadClean.dc.html`：Download Wizard 三步减法版（取代画板 25 噪声与 F07 M4 冲突文案）
> - `F11` `FinalDialogsClean.dc.html`：Auto-organize / Filter Inspector / Duplicates 减法样板
>
> 配套文档：`design-final-v1.md`（历史拍板与接口契约基准）。本文**不推翻任何用户锁定的红线**，只在其骨架内做文案减法、层级梳理与视觉去灰盒。

---

## 0. 为什么“只改代码不改设计稿”一定会回潮

本次审计确认：当前界面冗余**有很大一部分是设计稿和修正指令亲手写进规格的**，实现只是忠实照抄：

- **红框里的 `sequential download`**：F07 M4 原文写着 `Footer 左侧显示 N files · X MB · 顺序下载`（`DownloadWizard.vue:426` 照此拼接）。
- **重复的 5 个平台来源**：画板 25 与 F07 M4 要求 `标题 + 副标题支持来源说明`，于是加了 `sourceSubtitle`；而 Step 1 原本就有 177 字符的 `urlHint` 又列了一遍同样 5 个平台。
- **`Unrated (0)`、`Current:` 副标题、`APPEND/REPLACE` + `compatible nodes` 副标题**：均直接出自 F07 M3 明文规定。
- **Auto-organize 的长免责副标题、`replanNote` 重算段落、`Copy Report` 页脚按钮**：F08 画稿本身画在弹窗里（原画稿副标题 `范围：所选模型 · 3 个模型 · 仅供预览…`），实现照画搬运。

因此正确的工作方式就是用户提出的**三向闭环**，缺一不可：

1. **凝练设计铁律并置顶**：作为画板验收与代码评审的硬约束，写明“禁止什么、怎么判定”。
2. **已敲定且合理的实现 → 回写设计稿**：让画板真实反映现行意图，废弃画板明确标死，不让旧画板继续误导施工。
3. **违反铁律的实现/画板 → 按铁律重新设计**：区分「工程契约（保留在代码与注释）」和「界面文案（减法上屏）」。

---

## 1. 用户锁定红线（不因本铁律回退）

以下为用户已拍板或明确冻结的项，审计中**不**当作缺陷上报、实现不得擅自回退：

- 顶部批量命令条形态（`● N selected` + `Bulk Operations ▾` + `Select all N loaded` + `Clear Selection`；提示只在 `count === 0` 时出现）；卡片左上 `LORA/UPDATE`、右上批量 checkbox / hover 胶囊、卡片底部无 icon、hover 时左上徽标让位。
- 卡片 meta 与徽标后验规则（2B 契约：`skip` Ban 图标、quant chip、Group by model `N versions` 链接、HIGH/LOW chip、usage 排序 `· N×`）与单圈 2px 选中描边、底部短渐变（≤38%）。若未来觉得卡片信息过载，需**单独向用户提请改红线**，不在普通批次私改。
- 卡片右键菜单视觉（`--lm-menu-bg`、13px 字号、34px 行高 / 触屏 40px）与贴近经典 6 组的顺序；右键与卡片铅笔**不加** `Edit metadata…`、不加 `Open details`；编辑统一走 Overview 字段级内联编辑器。
- 新/旧 WebUI 切换**只在 Settings 内**（同步 `lm_ui_next`）；Help / Doctor / App Updates 收在 Settings 内（`settings_target=llmProvider` 等桥接参数契约不变）。
- Download 去掉 Summary 确认步（`URLs → Review & Version → [Files] → Destination`，Destination 直接下载）；`FolderTree.vue` 与 Move 共用（29px 行高、240px 上限、sticky 根行、inline New folder）。
- Auto-organize 的 F08 三列对照（文件名+标题副行 | 从 | 到）、去公共根前缀、去 `DRY RUN` 术语、计数页签；执行单步 `Move N files` 不套红色二次确认横幅。
- Delete Folder 无 20s Undo（物理 `rmtree`），必须如实提示不可逆及非模型文件一并删除；Duplicate staged cleanup 主按钮用钴蓝 accent（`doc §2.3` 已批准，因可 20s Undo）。
- Settings 现阶段 480px 过渡弹窗允许存在，完整 F09 六分区 Tier A 作为后续独立工程；F09 原生落点落地前 AI 引导走经典 `settings_target=llmProvider` 桥接。

---

## 2. 八条设计铁律（验收标准）

| # | 铁律 | 硬规则（怎么算违规） | 典型反例 → 正例 |
|---|---|---|---|
| 1 | **默认沉默，动作自明（但不砍直达功能）** | 可见说明文字只允许三处：① 一行 placeholder；② 悬停 tooltip / `?` 图标；③ 当前真实错误或被阻塞时的短原因。禁常驻教学、实现话术、UI 布局指路。**红线补充：减法只减重复文字与完全重复的入口，不拿作用不同的高频直达按钮换“少按钮”**（如 Prompt Send 只发 prompt、Negative Send 只发 negative，必须各自一键直达，不可收进 `…` 菜单合并）。 | `Click a version card to select…`（166 字）→ 卡片可点 + 勾选框自明，规则进 tooltip |
| 2 | **同一事实同屏只出现一次** | 标题/副标题、摘要/列表、徽章/按钮、页签/空态不复述同一信息。状态用勾选、描边、开关、进度条表达，不再文字复读。 | 副标题列 5 平台 + `urlHint` 再列 5 平台；`Krea2 v1.0 · Krea 2` 与高亮卡重复 → 各说一次 |
| 3 | **状态用控件表达，不用横幅旁白** | 锁定用 `disabled` + tooltip 原因，选择用高亮/描边，覆盖用 chip + Reset。禁为解释状态加彩色横幅或常驻脚注；空值用 `—` + 编辑钮，不套灰盒写 `Not set`。 | 蓝横幅 `Model group selected — … variants are locked` → 冲突项置灰 + tooltip |
| 4 | **内部机制与配置键不上屏** | 不出现执行策略、路由参数、后端设置键名、开发话术；清理 `file(s)` / `model(s)` / `item(s)`（27 处）与位掩码数字（`Unrated (0)`）。 | `sequential download`、`Routing root kind:`、`(default rules)`、`example_images_path` → 自然用户语言或仅留 `N files · X MB` |
| 5 | **字阶与 Mono 各归其位，破灰墙** | Mono 只给机器值（哈希、大小、计数、键帽、纯路径），不包标签/状态词/英文整句/CJK。三级字阶：主 13–13.5px/600 `ink`、次 12–12.5px/500 `ink-soft`、辅 11.5px `muted`（底线 11px，禁 9–10px 微字）。连续字段用一张面板 + hairline 分隔，不每行套灰盒；统计用 16–18px 半粗数字 + 小标签。 | `All 220 models loaded` mono 大写、33 处 `font-mono uppercase`、7 个参数灰盒、4 张同形统计卡 → Inter 标签 + 高对比值 |
| 6 | **一个主 CTA，页脚最多两按钮** | 每视图/步骤只有一个实心 accent CTA（带结果数：`Move 12 files`、`Show 218 results`，文字色 `text-accent-ink`）。页脚左侧默认留空或极简 mono 计数，右侧 `Cancel` + 主 CTA；有右上 X 不放底部 `Close`；维护动作收进图标钮或 `⋯`。 | 页脚说明段落 + 4 按钮；`Close` 与 `X` 并存；底部 `Done →`（丢了 `total`）→ 双按钮 + `Show {total} results` |
| 7 | **空态与错误按需出现，不群发** | 空态 = 一句标题 + 最多一个主行动；搜索空结果 ≠ 库为空。约束违反时就地红字报错；同一事件不弹窗 + Toast + Dock 三通道重复通知；`rate_limited` 是 amber 暂停而非红色 `Failed`。 | 0 移动同屏出现 5 次；`No excluded models.` 误报筛选空态；AI 弹窗+toast 同时给 `View report` → 单通道反馈 |
| 8 | **文案只活在一处（i18n 纪律）** | 英文只写 `locales/en.json`；`t(key, params)` **禁止第 3 参内联英文 fallback**。新 key 前先查 `common.actions.*` / `modals.*` / `loras.*`。快捷键提示进 `title` / tooltip；禁硬编码英文（`ACTIVE`/`SELECTED`/`EXCLUDED`/`Model ID`/`Esc to close`）。 | `t('webui.settings.saving', {}, 'Checking…')` 实际显示 `Saving…` → 去 fallback、1 概念 1 key、复用旧键 |

> 画板自检一句话：**这段文字如果删掉，用户会不会无法完成任务？不会就删；删了会困惑、但一年只看一次 → 进 tooltip。**

---

## 3. i18n 膨胀实测与治理方案

### 3.1 数据（脚本实测 `main` vs `feature/webui-rewrite` worktree）

- `locales/en.json` 叶子键：**2,727 → 3,382**，净增 **+655（+24.0%）**，删除 **0**。
- 新增键中 `webui.*` 占 **616**（`sidebar.*` 18、`header.*` 5、`common.*` 5 等）。`webui.*` 大头：`detail` 183、`download` 71、`library` 69、`duplicates` 57、`folderOps` 50、`bulk` 35、`tasks` 23、`fetchAll` 22。
- `webui/src` 内共 **1,415** 处字面量 `t(...)` 调用：
  - **1,415 / 1,415（100%）传了第 3 参内联英文 fallback**。运行时 `en.json` 覆盖 fallback（`webui/src/i18n/index.ts`），导致两个恶果：① 工程师改 fallback 以为改了文案、实际没生效，于是再建新 key；② 误借现有 key 写新 fallback 直接串文案（下文 3 个真 Bug）。
  - 复用旧 key 的调用 **678（47.9%）**，用 `webui.*` 新键的 **737（52.1%）**。
- **死键与重复**：
  - 零引用死键 **6 个**（全部在 download wizard 旧 subfolder 逻辑残留）：`subfolderLabel`、`subfolderPlaceholder`、`pickFromTree`、`emptyFolderTree`、`newFolderPlaceholder`、`creatingFolder`（均在 `webui.download.wizard`）。
  - 内部完全同值键 **10 组**（如 `Done`、`Clear all`、`Destination`、`Auto-organize…`、`Include` 各有两键）。
  - 与旧库同文/仅大小写标点差异的短文案 **37+ 组**；共享叶子名的通用词键 88 个（`common.actions.*` 已有 21 个全翻译动作键，仍新建 `Done`/`Collapse` 等）。
- **文案形式债**：`file(s)` 类括号复数键 **27** 个（不含 `http(s)`）；`webui.*` 中 >60 字符的长句 **63** 条、>100 字符 **16** 条，Top 3 全是下载向导教学段（177 / 166 / 140 字符）。
- **翻译现状**：`zh-CN` 等非英文 locale 的 `webui.*` 全是 `[TODO: Translate]` 占位并在运行时回退英文，造成中文界面中英混杂（如已翻译的「文件名」旁配英文 `Notes`、`Add tag` 和长脚注）。**减法完成前不启动批量翻译**。

### 3.2 4 步收口计划与量化目标

1. **去双写（代码护栏）**：去掉 `webui/` 内 `t()` 的第 3 参，改 `t(key, params)`；新增 vitest 静态扫描测试（禁止 `t(` 调用出现第 3 个字符串实参 + 禁止模板硬编码 `ACTIVE`/`SELECTED`/`EXCLUDED`）。这一步会立刻暴露所有“fallback 与 `en.json` 不一致”的隐藏串文案点，逐个以正确文案修正 `en.json`。
2. **删与并**：删掉所有被减法砍掉的常驻说明段对应 key、6 个死键；内部 10 组同值键合并；与旧库同文/近义的键改调 `common.actions.*`、`modals.download.*`、`loras.bulkOperations.*` 等已全语言翻译的旧键（删键时同步清理断言旧文案的单测，并清理非英 locale 对应孤儿键）。
3. **翻译门控**：每批英文文案在设计稿（F10 / F11 / 回写后的 F01 等）冻结后再运行 `python scripts/sync_translation_keys.py`；未经减法审计的 `webui.*` 不批量翻译。
4. **量化目标（非硬凑数，以删后测试绿为准）**：616 个 `webui.*` 键第一批净削减目标 **120–170 个**（回到 ~450–495 区间），其中 `webui.download`（含 `wizard` 与 `summary`）71 个键压到 **≤42 个**（砍约 40%）；同时消灭 100% 的内联 fallback 与所有硬编码英文可见词。

---

## 4. 三向对账台账

### A. 已敲定实现正确（或已获拍板）→ 改设计稿对齐

| 项 | 实现现状（正确基准） | 设计稿/文档问题 | 本次处置 |
|---|---|---|---|
| 元数据编辑 | Overview 字段级 Pencil 内联编辑（`/save-metadata` 逐字段保存、`/rename` 改文件名）；右键/卡片无 Edit 入口 | F04 仍在画布自称定稿、sticky note 写用户确认 F04；doc 1.2/§2.4 残留 `Edit metadata` 按钮与批量事务句 | ✅ F04 `canvas.json` 标题加「已作废」、板内顶部加撤销横幅、sticky note 修订；doc 对应句标注作废（本次处理） |
| Overview 布局 | `1264×min(884px,100dvh-48px)` Shell、左栏 `clamp(440px,44vw,580px)`；3 行 context 表（File Name 无扩展名+Size / Location / Base model）；Usage Tips 在 Trigger Words 上方各自全宽；Model Description 折叠 `<details>`；底部扁平哈希/ID 脚条；无 `The look`、无 `Edit metadata` 文字钮、无 Trigger `+ Add` | F01 画板仍画 `1264×828`、580 固定、6 格网格（含 Quantization）、`Edit metadata` 文字钮、`The look`、`Preview uses Example`、`Generated with`、Trigger/Usage 双列；doc 1.2/§2 同步过时 | ✅ 画布 F01 标题标注「局部已过时」并在 F07/doc 指明以现行验收实现与 `design-qa.md` 为准；📋 后续用现行实现重绘干净 F01（`TaskDetailOverview` 可作底稿，去掉 5 Tab/多余 caption） |
| 菜单行高/字号 | `AppContextMenu.vue` CSS 已是 34px / 13px（后验锁定） | F07 M1、F05 仍写 32px / 12px；JS 常量 `MENU_ITEM_HEIGHT = 32`（`AppContextMenu.vue:32`）未同步 CSS | ✅ F07 M1 改为 34/13；代码 JS 常量列入 Batch 1 修 |
| Excluded 右键 | 经典全量菜单原位换 Restore（README 与代码注释明确的落地选择），不加 `Open details` | F07 M6 写 4 项精简菜单（含已禁的 `Open details`） | ✅ F07 M6 已改为按后验与落地实现 |
| Excluded H1 / 退出 | H1 `Excluded models` + 计数，点文件夹退出 Excluded，20s Undo 后留在视图连续恢复 | doc 1.5 / §1 问题清单仍写“H1 还显示 LoRA Library、点目录不退出、恢复后退出” | ✅ doc 加更新注记；📋 搜索（顶栏绑定 vs 行内本地搜索）见 B 类待定项 |
| Task Center 历史 | `stores/tasks.ts` 已 localStorage 持久化 50 条；Pause/Resume 已走 `t()`；弹层 Excluded/Duplicates 入口已补 | doc 1.5 与 F07 M5 仍写“仅存内存”“Pause 硬编码”“侧栏缺 Excluded/Duplicates 入口”；F07 M5 还要求侧栏放 Doctor（违背 Settings 红线） | ✅ doc 加销项注记；✅ F07 M5 Doctor 改为收在 Settings；F07 M5 未做的 `N tasks active` 侧栏卡 / 扫描进度替换 Library ready / `ACTIVITY` 时间标记为“本期不做（保持简版）”（见下） |
| Duplicates 几何/配色 | 候选卡 flex 等分、`Keeping this file`/`Keep instead`、确认清单缩略图+路径+大小、Coral 待删标记、确认主 CTA 钴蓝 | doc 1.5 仍按未修状态描述 | ✅ doc 加销项注记（剩余的保留态三重标注问题列入 B 类优化） |
| Quantization `Q6_K`、卡片 HIGH/LOW、Toast/Dock 位置 | 均按用户已批准后验落地 | F05/F07 局部描述（如菜单 32px、F05 手势提示常驻）与后验有出入 | ✅ F07 M1 已修；doc §0 已声明后验优先，F05 顶部注记指向后验 |

### B. 违反铁律 → 按优先级优化设计与实现

#### Batch 1（已完成 2026-12-25，落地结果见本节末「Batch 1 落地记录」）

**B1.1 Download Wizard（以 F10 画板为准）** — 主文件 `webui/src/features/download/components/DownloadWizard.vue`

| 位置（当前） | 删掉 / 改掉的文案与 key | 改为 |
|---|---|---|
| 头部 `:1114-1116` | `webui.download.wizard.sourceSubtitle`（71 键中删） | 删除整行副标题 |
| Step 1 `:1173-1181` | `webui.download.wizard.urlHint`（177 字符） | 输入框加 label `Model URLs` + 右侧 info 图标 tooltip（平台列表 + `One source family per batch`，tooltip 文案 1–2 个精简 key）；placeholder 改为两行 URL 示例（替换 `urlPlaceholder` 文案，不新增键）。混源错误仍在输入框下红字 |
| Step 1/底部 footer | 底部 `Close` 按钮（有右上 X） | 改 `Cancel`（复用 `common.actions.cancel`）或保留 `Close` 时去掉底部右 X 重复感——按 F10：底部 `Cancel`（`common.actions.cancel`）+ `Next`（`common.actions.next`），Review/Dest 用 `Back`（`common.actions.back`） |
| Review `:1196-1198` | `versionMultiHint`（166 字符） | 删除常驻段落；多版本直接点选 + 勾选框（`title` 可放极简 tooltip） |
| Review 模型卡 `:1212,1214-1223,1239-1242` | 裸 URL 行、`Include` 文字 label、展开列表上方的 `selectedVersionSummaryLabel` 行 | 标题旁 ↗ 外链图标（`href` 指向 `rawUrl`、`:title="rawUrl"`）；`Include` 改纯 switch（`aria-label` 保留可访问名，复用现有键）；删掉列表上方摘要行（折叠时列表不可见，才把选中摘要显示在折叠头里） |
| 版本卡 `:1295-1298` | 每张卡副行重复的 `v.baseModel` 与 `N files` 灰字堆叠 | 组头写一次底模（若组内版本底模不一致才在版本行显示）；版本行只留 `名称` + 右侧 mono `大小`（+ 条件性 `In library` 绿字） |
| Files `:1323,1372-1374,1428-1429` | `fileMultiHint`（140 字）、`groupDiffusionHint`/`groupModelHint` 蓝横幅、`omittedFilesNote` 常驻句（可保留一句精简版或移 tooltip） | 删 `fileMultiHint`；组锁定直接 disabled + `title` 原因（或仅在被锁定项 hover 时出现 tooltip，不再弹 `dl-routing-lock-hint` 蓝横幅）；非权重文件省略提示压缩成短 tag 或并入底部 mono 汇总，去掉 `file(s)` |
| Destination `:1472-1473,1498,1552-1574` | 开关下路径副标签、`<select>` 的 `:disabled="useDefaultPath"`（根选择被禁用属功能退化）、树根 `Root folder` 占位蓝条与下拉重复、`Target preview` 标题、`Routing root kind:` 空值标签、`(default rules)`、`dl-routing-lock` 说明、页脚重复汇总 | **【用户 2026-12-25 拍板】① `Model root` 下拉独立成行且始终可见可选（开启 Use default download path 也不禁用）**，默认路径只在所选 root 下套用路径模板；**② 目标预览只到目标文件夹（不含文件名与扩展名，末尾 `/` + 文件夹图标明示目录）**，多 job 目录不同时按各 job 实际目录分行，完整绝对目录放 `title`；开启默认路径时隐藏子目录树，关闭时展开共用 `FolderTree`（树内不再放第二个根下拉），点树目录自动关开关。契约：默认路径 + 自选 root 时请求体传 `model_root` + `use_save_dir_as_root: true`（后端 `download_manager.py:2321-2325` 与经典 `baseModelApi.js:1710` 已支持；现 `downloadWizard.ts` 已传 `model_root`，补传 `use_save_dir_as_root` 即可） |
| Footer `:426,1582` | `sequentialDownload`、`footerSummaryText` 在 Destination 重复 `1 file · 218 MB` | 删 `sequentialDownload` 键；`N files · X MB` mono 汇总只在 Review（或 Files 多选时）显示，Destination 左侧留空 |
| 死键 | `webui.download.wizard.{subfolderLabel,subfolderPlaceholder,pickFromTree,emptyFolderTree,newFolderPlaceholder,creatingFolder}` 等 6 个零引用键 | 从 `locales/en.json` 与所有 locale 删除（先确认无动态拼接引用并跑测试） |

**B1.2 文案与状态串键真 Bug（同批修，随测试固化）**

1. **AI 引导 busy 按钮显示 `Saving…` 而非 `Checking…`**：`AgentEnrichSetupDialog.vue:141` 调 `t('webui.settings.saving', {}, 'Checking…')`，locale 覆盖后变成 `Saving…`。改用真正表示检查中的已翻译键或修正 `en.json` 专属 key；同时该弹窗 `recheckFailed` 把 `:110` 那句错误原样再显示一遍且用 `text-ink` 灰字 → 错误框改 `text-danger` 且只显示具体失败原因；标题 `Set up AI Provider for AI enrichment` 去掉重复的 AI（如 `Set up AI provider`）。
2. **Excluded 筛选无结果误报 `No excluded models.`**：`locales/en.json` 的 `webui.excluded.empty` 覆盖了代码 fallback `No excluded models match this view.`。拆两个 key（库为空 vs 筛选无结果），禁止共用。
3. **Versions 空筛选第二句无条件出现**：`RichVersionsPanel.vue:706-709` 在 `All` 模式下也显示 `No versions match the current base model filter.`。按 `filterMode` 条件只显示一句对应原因。
4. **限流被映射成红色 `Failed`**：`webui/src/lib/wsProgress.ts:115` 把 `rate_limited` 设为 `status='error'`，与报告弹窗 `Metadata fetch paused — rate limit` 矛盾。给任务增加 `paused`/`rate_limited` amber 语义态（或复用 paused 态 + amber detail），不冒充失败。
5. **`clearCompleted` 清空失败/取消历史**：`webui/src/stores/tasks.ts:202` 直接 `history.value = []`。改为只过滤掉 `completed`（失败/取消保留）；Dock 的 `Clear done` 与 TaskCenter 的 `Clear completed` 统一复用一个 key（如 `common.actions.*` 现有合适键或单一 `Clear finished`）。
6. **Model Description 首次无法添加**：`ModelDetailSheet.vue:588-592,5103` 在描述为空时 `v-if="showModelDescription"` 隐藏整个 `<details>`，用户永远无法给空描述模型添加首条 Model Description。空描述时仍渲染可编辑入口（如 `Add model description` ghost 行）。
7. **菜单 JS 高度常量与 CSS 不一致**：`AppContextMenu.vue:32` `MENU_ITEM_HEIGHT = 32` → 改为 34（与锁定 CSS 一致，影响虚拟高度/视口 clamp 计算）。

##### Batch 1 落地记录（2026-12-25 已完成代码实现与浏览器验证，未提交 commit）

- **下载向导（`DownloadWizard.vue` / `downloadWizard.ts` / `lora.ts` / 后端）**：
  - Step 1 去副标题与 `urlHint` 段落，`Model URLs` label + info 悬停/焦点 tooltip（来源列表 + 一行规则 `One source family per batch`），placeholder 两行 URL 示例；底部只留 `Cancel` + `Next`（右上 X 保留）。
  - Review 去教学段、裸 URL 行（改标题旁 ↗ 图标）、`Include` 文字（改 switch 外观的原生 checkbox，测试选择器与语义不变）；折叠时才显示选中摘要，展开显示版本列表 + `Change`/`Collapse`；同组底模只在标题下写一次（混底模才逐行显示）；版本行 1 列排列；Footer 汇总只写 `N files · X MB`。
  - Files 去掉 `fileMultiHint` 段落与蓝横幅锁定说明（锁定原因改放禁用卡片 tooltip，`dl-select-all-group` 保留为轻量次级行），`omittedFilesNote` 去掉 `file(s)`。
  - **Destination**：`Model root` 下拉独立成行、默认路径开启也永不禁用；默认路径开启时在**所选 root** 下套用模板（`/download/routing` 新增可选 `version_info` 入参并返回 `resolved_subfolder`，后端抽出纯函数 `calculate_download_relative_path` 与实际下载共用同一套模板解析；下载请求体补传 `use_save_dir_as_root: true`），关闭时显示共用 `FolderTree`（根行显示真实根名而非 `Root folder`）；目标预览只到目录（末尾 `/` + 文件夹图标，无文件名/扩展名、无 `Target preview`/`Routing root kind`/`(default rules)`/锁机制说明）；页脚不再重复汇总；`routing.disabled` 真实错误保留一行红字。
  - **顺手修复 `Model 3057909` 标题根因**：后端 `get_civitai_versions` 现附带 `modelName`/`modelType`，前端 `resolveModelTitle` 读取它并支持 `/models/<id>/<slug>` URL 第三段 slug。
- **7 个文案/状态 Bug 处置结果**：
  1. AI 引导弹窗：标题 `Set up AI provider`、删 `setupHelp` 段落、busy 复用 `extension.status.checking`（`Checking...`）、重查失败只显示一次短句并用 `text-danger`。
  2. Excluded 空态：`excludedSearch` 非空时显示新 key `webui.excluded.emptyMatch`，不再误报“没有已排除模型”。
  3. Versions 空筛选：第二句 `No versions match the current base model filter.` 只在 `filterMode !== 'all'` 时渲染。
  4. 限流状态：新增终态 `TaskStatus = 'rate_limited'`（`FINISHED_STATUSES` 包含它），`wsProgress.ts` 不再映射成 `error`，Task Dock / History 用 amber `Rate limited` 显示（`webui.tasks.rateLimited`），报告弹窗 `paused — rate limit` 行为不变。
  5. **Clear 按钮文案（实现差异说明）**：`clearCompleted()` 原本清理全部 finished 任务且有 5 组单测锁定该语义（避免失败卡片无限堆积在 Dock）；因此保留清理行为，把 Dock `Clear done` 与弹层 `Clear completed` 统一改为复用 `webui.tasks.clearCompleted` 且值改为真实语义 **`Clear finished`**（删除 `clearDone` 键），承诺与行为一致且消除一键两文案。
  6. Model Description 为空：不再整块隐藏，Overview 显示一行 `Model Description` + `Add` 文字按钮直接展开内联编辑器（有内容但等于版本描述时仍不重复展示）。
  7. `AppContextMenu.vue` `MENU_ITEM_HEIGHT` 32 → **34**（与锁定 CSS 一致）。
- **i18n 与防膨胀护栏**：
  - `en.json` 原地行级编辑 + `scripts/sync_translation_keys.py`（只留 `[TODO: Translate]`）：总叶子 `3382 → 3369`（净 -13），`webui.*` `616 → 601`，`webui.download` `71 → 55`，其中 **`webui.download.wizard` 压到 39 个**（达成 ≤42 目标）。共删 19 个废弃/死键（含 6 个 wizard 零引用死键），补 6 个必要短文案/动作键，同时补齐了原先只靠 fallback 的 `header.filter.merges`、`uiHelpers.workflow.noGenParamsTargets` 两个 `en.json` 缺失键。
  - `DownloadWizard.vue` 与 `AgentEnrichSetupDialog.vue` 的 `t()` 第 3 参 fallback **清零**（含 `versionBadges` 一并去掉）。
  - **测试基建根因修复**：webui 单测此前不加载 `en.json` 导致 `t()` 只能吃内联 fallback（这正是 100% fallback 的温床）。现 `webui/tests/setup.ts` 在 `beforeEach` 将真实 `en.json` 注入 `i18nState.fallback`，6 个自定义 `setI18nMessagesForTests('en', {})` 的测试文件显式传入 `enCatalog` fallback，让单测与生产运行时一致。
  - 新增 `webui/tests/i18n/i18nGuardrails.test.ts`：① 所有字面量 `t('key')` 必须存在于 `en.json`（当前 0 缺失）；② 全库 3 参 `t()` 计数棘轮只降不升（当前基线 **1354**）；③ Batch 1 核心两个文件保持 0 fallback。
- **验证结果**：`npm run typecheck` 0 错；`vitest` 全量 **1041/1041 通过**；后端 pytest（i18n、routing handler/manager、download_manager_basic、version handler）全过并新增 `version_info` 预览、`use_save_dir_as_root`、`modelName` 断言；`npm run build` 已更新 `static/webui/`。在 `/tmp` 隔离沙盒（端口 8210，已关闭清理）用 Playwright 跑通 **25/25** 浏览器检查并截图目检（dark/light、tooltip 悬停、Root 在默认路径下切换至第二根目录且预览与线上 `/download-model` 请求体 `model_root` + `use_save_dir_as_root:true` 一致）。Showcase 未动。

#### Batch 2（已完成 2026-12-25，落地结果见本节末「Batch 2 落地记录」）：F11 重灾区按样板落地

- **Auto-organize（`AutoOrganizeDialog.vue`）与 Filename Template（`FilenameTemplateDialog.vue`）**：
  - Auto-organize：**保留路径段差色高亮**（用户明确喜欢）——继续用现有 `computeDirSegmentHighlights`（`autoOrganizePreview.ts:96` 前后缀比对）结果 `currentHighlight` / `targetHighlight`，仅把样式调轻：变动段 From 用 `text-amber`（`#F0C68E`）、To 用 `text-accent`（`#A8C2FF`）600 字重，未变段压暗为弱灰 `text-subtle`（约 `#7D8692`）400 字重、`/` 分隔符用更淡 `text-faint`，不加底色块或胶囊。删 `Scope: {scope} · {count} models` 的 `Scope:` 前缀与双 `models`（副标题直接 `All models` 或 `{count} selected`）；删 `previewNotice` 及 warning 分支对同一句话的 `noticeText` 重复（`Issues` 页签数字 >0 时染 amber 即可）；删页脚 `replanNote`（挪到刷新钮 `title`）；`Refresh Preview` 改工具栏图标钮、`Copy Report` 收进 `⋯` 菜单（或仅在有失败/已完成时出现）；页脚只留 `Cancel` + 主按钮 `Move {count} files`（替代 `No Moves to Apply` 长按钮时，0 移动用 `Move 0 files` disabled 或保持禁用但文案短 `Nothing to move`——推荐页签与一句空态已表达，主按钮 disabled 写 `Move 0 files` 或保留短禁用文案，最终冻结时统一）。全局排除规则那行折叠为 `⋯` 菜单里的 `Exclusions…` 查看项或单行 muted 标签（不叠 4 层灰条）。
  - Filename Template：去掉 `Will rename / Skipped / Failed / Total` 4 张同形统计卡与 footer `Files keep metadata in place · {scopeText}`，复用 Auto-organize 的 `Moves/Skipped/Issues` 页签 + 三列对照骨架（issues 单独页签不混排在移动行后）。
- **Filter Inspector（`FilterInspector.vue`）→ F11-B**：
  - 删硬编码英文 `{{ activeCount }} ACTIVE`、`{{ filters.baseModels.length }} SELECTED`、输入框内 `Enter · max 30`；Base model 计数改为仅在 >0 时显示的 muted 数字（或直接省略）；预设删除 `×?` 改为二次点击变明确 `Confirm` 按钮态。
  - Tags 标签旁 `0+ · 0-`：0 时隐藏，非零用短计数或保留 `+N / −M` 但附 tooltip（不再写难懂的 `0+`）。
  - 预设 chip 云（实测沙盒 14 个预设铺满首屏）→ **【用户 2026-12-25 拍板】只内联展示前 3 个预设 chip（长名省略号截断）+ `More ▾` 下拉收纳其余全部预设 + 标签行右侧 `Save current`**（F11-B 已更新为该形态）。
  - 底部 `Done →` 改为全宽主 CTA `Show {total} results →`（组件已接收 `total?: number` prop 但从未使用，直接接上，补 i18n 复用/新键）。`FilterInspector.vue` 写死的 `text-xs` 继续收进 `.lm-t-*` token（保持已定的 28px chip 高度）。
- **LinkSourceDialog（`LinkSourceDialog.vue:244-375`）**：
  - 删 mono 蓝眉题 `CIVITAI / CIVARCHIVE` / `MODEL SOURCE` 三层复读与模型名副标题堆叠，标题直接 `Link source`（或现有 `linkCivitaiTitle` 一句）+ 目标模型名一行。
  - 警告框 6 行自我重复（粗体结论 + `This is a potentially destructive operation` + 4 bullets，其中 hash 重复两遍、`May have other unintended consequences` 零信息）压缩为 **1 行加粗结论 + 最多 2 条具体后果**，优先复用已翻译 `modals.relinkCivitai.*` 风险键。
  - 删 `Supported providers` 下 5 个长得像可点 chip 的纯展示 `<span>`（输入框 placeholder 已给格式；识别后在输入框旁显示单一平台状态）；删 `linkNoAiEnrichment`（在粘贴链接框里解释后端 AI 补全策略，放到结果提示或 tooltip）。
- **Duplicates（`DuplicatesWorkspace.vue`）→ F11-C/D**：
  - 去三重保留标注（图上 `Keep` 角标 + 底部 `Original`/`Copy` + 整宽 `Keeping this file` 按钮）与 `Original` 错贴任意保留项的语义 bug：保留信号 = 2px accent 描边 + 左上圆形勾，整卡可点切换保留（保留按钮可访问名 `Keep this file`，未保留卡 hover 浮轻提示）；删除 `Original`/`Copy` 文本行与底部整宽状态按钮。
  - 删卡片完整 `file_path` mono 行（保留父目录尾段一行，全路径进 `title`）；`Default keep` 改 `Reset keep`；12 位哈希改 8 位弱灰 mono + `title` 全哈希。
  - 底栏删 `nothingMarkedSummary` 长句与 `cleanupSafetySubline`（`Safety invariant` 内部话术）；确认弹窗安全/Undo 信息合并进副标题一句（`Each group keeps 1 file · Undo within 20s`），删 `confirmSafetyNote` 蓝框、`footerNote`（`Library refreshes after cleanup`）与 busy 态 `Moving to staged delete…`（统一 `Cleaning up…`）。主 CTA 保持已拍板的钴蓝 accent（不改深红）。清理 `file(s)`/`group(s)` 括号复数。
  - 页头灰色摘要卡改与普通库一致的 H1 行（`Find duplicates` + 一行 mono 统计 + 右侧 `Refresh` 与返回图标链接），与 Excluded 共用页头骨架。

- **Excluded 搜索（已拍板）**：`AppHeader.vue` 顶栏搜索在 Excluded 模式正常显示并绑定 Excluded 搜索词（不再隐藏顶栏框），删除 `LibraryView.vue` 在横幅下多占一条工具带的行内搜索+排序行，排序改放 H1 行右侧紧凑下拉。

##### Batch 2 落地记录（2026-12-25 已完成代码实现与浏览器验证，未提交 commit）

- **Auto-organize（`AutoOrganizeDialog.vue`）**：
  - **段差色高亮保留**（`computeDirSegmentHighlights` 原逻辑未动）：变动段 From `font-semibold text-amber`、To `font-semibold text-accent`（600），未变段 `font-normal text-subtle`（压暗弱灰），`/` 分隔符 `text-faint`。实测浅色主题下 `text-amber` 由 CSS 变量自适应为深琥珀（`rgb(153,97,25)` on `#F4F2ED` 对比度约 5:1），深/浅色均清晰。
  - 副标题去掉 `Scope:` 前缀与双 `models`，直接显示 `All models` 或 `{count} selected`（复用 `loras.bulkOperations.selected`）。删除 `previewNotice`、`issuesWarning` 横幅重复句与页脚 `replanNote`/`resultStateNote` 说明段（`Issues` 计数 >0 时仅数字染琥珀）。刷新改工具栏 `RefreshCw` 图标钮（保留 `auto-organize-preview` testid 与快捷键可达），`Copy report` 收进 `⋯` 菜单（Escape/外部点击关闭，Escape 不误关弹窗，菜单项保留原 testid）。全局排除规则压成单行弱灰文字；页脚只留 `Cancel` + 钴蓝 `Move {count} files`（0 移动时禁用显示 `Move 0 files`）。实施后结果保留一行短状态（apply warning 截断 + title）。
- **Filename Template（`FilenameTemplateDialog.vue`）**：删 `Will rename / Skipped / Failed / Total` 4 张同形统计卡与页脚 `Files keep metadata in place` 说明；统一为 `Moves / Skipped / Issues` 计数页签（`Issues` 单独成页不混排，>0 数字琥珀）+ 三列 From/To 预览骨架 + 刷新图标钮；页脚只留 `Cancel` + 钴蓝 `Rename {count} files`（新建 `webui.folderOps.filenameTemplate.renameCount` 干净句首小写键，**不改**经典 UI 共用的 `modals.filenameTemplateConfirm.renameCountButton`）。副标题计数改 `Files: {count}` / `Folders: {count}` 消除 `folder(s)` 括号复数。纯浏览器右键 FolderRail 子目录 → `Apply filename template to this folder` 实测打开预览通过。
- **Filter Inspector（`FilterInspector.vue`）→ F11-B（用户拍板）**：
  - 预设区严格改为 **前 3 个预设 chip（96px 省略号截断）+ `More ▾` 下拉收纳第 4 个及以后全部预设 + Presets 行右侧 `Save current`**（下拉只读项应用后自动关闭、Escape/外部点击关闭，每项仍可 `Confirm` 二次确认删除；`Save current` 去掉 `+` 前缀）。浏览器实测 5 个预设时内联恰好 3 个 chip，下拉 2 项且下拉矩形完全落在面板边界内（`w-48` 右对齐修正后验证 `menuL >= 面板内容左缘` 且 `menuR <= 面板右缘`）。
  - 删 `N ACTIVE` / `SELECTED` 胶囊、输入框 `Enter · max 30`；Base model 计数只在 >0 时显示弱灰数字；`0+ · 0-` 0 时隐藏、非零显示 `+N / −M` 并附翻译 tooltip（新键 `webui.filter.tagCountsTooltip`）。**F06 三态 tag 循环、石墨 Any/All 分段器与 28px chip 高度全部保留**。
  - 底部 `Done →` 改为全宽钴蓝主 CTA `Show {total} results`（接上此前未用的 `total` prop；无 total 时 `Show results`）。
- **LinkSourceDialog（`LinkSourceDialog.vue`）**：删 mono 蓝眉题与模型名多层副标题（保留一句标题 + 一行模型名）；6 行自重复警告压为 1 行粗体结论 + 1 条具体后果（hash/触发词，无 `May have other unintended consequences`）；删 5 个假 provider chip 和 `linkNoAiEnrichment` 段落，URL 识别后只在标签行右侧显示单一平台名（如 `CivitAI`）。浏览器实测通过。
- **Duplicates（`DuplicatesWorkspace.vue`）→ F11-C/D**：
  - 单信号保留态：保留项为 accent 描边（`ring-2 ring-accent`）+ 左上圆勾（`dup-keep-badge`），候选卡为真实 `<button aria-pressed="...">`（可访问名 `Keep this file`）整卡点击切换保留，未保留项 hover 浮出轻提示；删除图上/底部 `Original`/`Copy` 行、整宽 `Keeping this file` 状态按钮与 `Marked` 徽章。
  - 文件路径只显示尾部短路径（全路径进 `title`），哈希缩为 8 位弱灰 mono（`title` 全哈希）；`Default keep` 改 `Reset keep`（`Keep all` 常态切换）。
  - 底栏左侧只留 `"{count} marked · {bytes}"` 中性计数 mono（修掉 `1 files`），右侧主 CTA 保持拍板的钴蓝 accent + `text-accent-ink` + 20s Undo staging 流程不变。
  - 确认弹窗副标题一句 `Keep 1 file per group · Undo within 20s`，删 `confirmSafetyNote` 蓝框与页脚说明，busy 统一 `Cleaning up…`（清掉 `Moving to staged delete…`）；`verifyMismatch`/`verifyFailedGroups` toast 括号 `file(s)`/`group(s)` 一并清除；页头灰色摘要卡改为干净 `<h1>` `Find Duplicates` + mono 统计行（`Groups: {groups} · Extra copies: {copies} · …` 消除单数 `1 groups`），并在 `LibraryView.vue` 隐藏 Duplicates 模式下多余的外层页头行（修掉两个 Refresh 并存）。
- **Excluded 搜索（用户拍板）与页头**：
  - `excludedSearchDraft` 提升到 `ui` store 共享；`AppHeader.vue` 顶栏搜索在 Excluded 模式正常显示并直接绑定该 draft（输入框 testid 切为 `excluded-search-input`，隐藏不适用的高级搜索字段开关，Ctrl/Cmd+F 与 Esc 清理均聚焦/清理该框），**完全不写入路由 `q`**（原 `q=alpha` 隔离用例在组合挂载 `AppHeader + LibraryView` 后通过）。
  - `LibraryView.vue` 删除原蓝色说明横幅与行内搜索/排序行，排序下拉（`excluded-sort-select`）与 `Back to library`（`excluded-back`）收进外层 H1（`Excluded models` + 计数徽章）右侧操作组，右侧继续保留 `Refresh`；卡片右键原位 Restore/琥珀预览/20s Undo 不动。
- **i18n 与护栏变化（Batch 2）**：
  - 新增 10 个 `webui.*` 或 `moveCount` 新键、更新少量 `webui.*` 值，删除 **19 个**不再引用的 `webui.*` 废弃键（`en.json` 叶子从 Batch 1 后的 3369 降至 **3360**，`webui.*` 从 601 降至 **591**，相比重写初期 616 累计净减 25）。
  - **重要边界**：`modals.autoOrganizePreview.*` 与 `modals.filenameTemplateConfirm.*` 中不再被新 SPA 使用的键（`previewNotice`/`replanNote`/`copyReport` 等）**被经典旧 UI（`static/js/AutoOrganizePreviewModal.js`、`filenameTemplateScope.js`）引用**，已核实全部保留、未删未改值，其他语言同样保留其译文。官方 `scripts/sync_translation_keys.py` 正常跑完，`tests/i18n/test_i18n.py` 23/23 通过。
  - 本批 5 个核心弹窗组件（AutoOrganize / FilenameTemplate / FilterInspector / LinkSource / DuplicatesWorkspace）的 `t()`（及 `tAo`/`tFt`）内联英文 fallback 已剥离 178 处；全库 3 参 `t()` 棘轮预算从 Batch 1 的 **1354 收紧至精确的 1198**（只降不升），`t()` 字面键 0 缺失。
- **验证结果**：`npm run typecheck` 0 错；`vitest` 全量 **121 文件 / 1046 测试全过**（含更新后的行为断言与更严格测试文案对齐）；`npm run build` 已更新 `static/webui/`（构建产物时间晚于全部源码）。在 `/tmp` 隔离沙盒（8210，已关闭）用 Playwright 验证 Filter（预设 3+More 及边界矩形）、Auto-organize 段高亮深浅双色、Filename Template 纯右键菜单打开、Link 警告与平台标签、Duplicates 单信号切换/确认框/钴蓝 CTA、Excluded 顶栏搜索隔离 URL `q` 与过滤空态（深色截图 + Excluded 浅色截图）全部通过并逐张目检。Showcase 未动，未 commit。

#### Batch 3（已完成 2026-12-25，落地结果见本节末「Batch 3 落地记录」）：任务/通知/弹层/Overview 层级与硬编码收口

- **TaskDock / TaskCenter / Fetch 报告 / Toast**：
  - TaskDock 与 Bell 弹层互斥（打开 TaskCenter 时 Dock 折叠成胶囊），统一清理按钮文案；卡片内删 `` `${handled} handled` `` 重复计数，`Running`/`Paused` 不套 mono；卡内按钮字号从 `lm-t-meta`（10.5px）提到 ≥12px；任务标题硬编码 `'Library scan'`/`'Metadata fetch'`/`'Fetching metadata'`（`wsProgress.ts:93,126`、`App.vue:135-140`）改走 `t()`。
  - Fetch 报告 `MetadataFetchSummaryModal.vue`：副标题 `reportSubtitle` 不再复述统计卡数字（只留一行范围或状态短语）；5 张统计卡改 4 卡或 5 列消除第 6 格空位；遮罩 `bg-black/55` 改 `var(--lm-overlay)`；限流只保留一处提示。失败/取消/限流不再“自动弹报告 + 12s `View report` toast（点击重开已打开的弹窗）+ Dock `View report`”三通道齐发（保留自动弹窗或一条 action toast + Dock 持久入口二选一，全成功只给一条简短完成 toast 不带 `View report` 空报告入口）。启动/超时 toast 删除 UI 布局指路话术（`progress appears in Tasks`），进度条本身已在 Dock 可见。
  - Toast：mono `(20s)` 文字倒计时与底部进度条二选一（推荐只留进度条）；`Notifications`/`Dismiss notification` 硬编码英文本地化。
- **Overview / Versions 纯文案与 CSS 字阶（不动 Showcase 几何红线）**：
  - 删常驻机制/快捷键句：`renameDiskNote`（`Renames the file on disk through the dedicated rename action.`）、`notesShortcutHint`（移 Save 按钮 `title`）、`examplesHint`（`CivitAI sync and custom imports share one gallery.`）；`noExamplePathHint` 去掉 `example_images_path` 键名改自然语言；Examples 空态删复述按钮句的 `noExamplesBody` 只留短标题+按钮；`Word Suggestions` + `45 words found` 合并为 `Suggestions (45)`；触发词空建议删掉后半句教学；Usage 空态不用灰盒写 `Not set`（改行内 `—` + Pencil）。
  - 修 `ModelDetailSheet.vue:6020` `.lm-ov-root h2` scoped 样式把所有 h2 强压成同字号同色（覆盖 `Usage Tips` / `About` 原有层级）；正文 13.5px 与 11.5px 断层统一；`File Name`/`Base Model` Title Case 与 sentence case 混用统一为 sentence case；`Model ID`/`Version ID` 硬编码英文改 `t()`；底部 4 个 18px 复制图标收敛（哈希行内 hover 显示复制，或合并为一行点击复制）。
  - Versions：工具条 `View all local versions` accent 描边降为普通文字链/次级钮（不抢主 CTA）；版本行 `Ignored` 徽章 + `Ignore` 按钮并存改为行 opacity 0.55 + `…` 菜单 `Unignore`；`Newer Version` 用琥珀文字而非灰框 chip（与 `Downloaded`/`Ignored` 拉开层级）；`Update` 徽章不在作者行与 Versions Tab 同时重复出现（保留 Versions Tab 或作者行一处，倾向保留 Tab 徽标避免详情页头过载——此项细节可在实施前给用户看对比图拍板）。
  - **Showcase 参数区（7 个灰盒、`Current preview` 宽按钮、4 个 Prompt 方钮、左下 `All examples` 与 `← / →`）**：因用户曾指示“不要大动 Showcase 区域”（`design-qa.md`），**仅提出可选减法建议，需用户单独点头再动**；默认批次只改超小字号（9–10px 提至 ≥11px）。
- **Status Popover / AppSettingsDialog**：
  - 侧栏状态卡与弹层：触发条 `N models · size` 去掉 `font-mono` 改 Inter `tabular-nums`；弹层头 `LIBRARY` mono 大写改 Inter `Library`（加右上 X），删掉与触发条重复的第二个 `Library ready` 绿点行；3 个 `bg-ground` 灰盒改无边框 3 列统计带（16px 半粗数字 + 11.5px Inter 标签，标签去 `font-mono uppercase`）；`Model weights on disk (excludes previews)` 脚注移 `title` 并清理死键 `sidebar.libraryDetails.sizeNote`；底部 3 个等宽描边灰盒按钮改菜单式无框行（32–34px 行高、左图标 + 文字）。Doctor 保持只在 Settings（后验红线）。
  - `AppSettingsDialog.vue`：删 `uiModeNextDesc`/`uiModeLegacyDesc` 复述标题的描述句与 `fullSettingsHint` 第三层重复；Help / Doctor / Updates 外链改 F09 规定的 Bridge row（带 `ExternalLink` 图标 + “新标签打开 · 不改变当前 Web UI 版本”副说明），并与表单草稿分区（不因 `Save` 灰死让用户误以为外链也不可用）。
- **全局 Token / Mono / 字号清理**：33 处静态 `font-mono uppercase`（11 处包 `t()`）清零；修 `main.css` CJK 兜底漏掉非 `.font-mono` 的 `tracking-*`（如 `PROMPT` 的 `font-sans tracking-[0.04em]`）和 CSS 类 `.lm-hash-kind` 的 `text-transform:uppercase`；`LibraryView.vue` `MODELS` / `RESULTS` / `All {count} models loaded` 去 mono uppercase；228 处 `text-xs` 与 140 处 `text-[Npx]` 在触及的组件内优先收编为 `--lm-fs-*` / `.lm-t-*`（不搞一次性全库大重写，随各批次触碰组件顺带收口）。

##### Batch 3 落地记录（2026-12-25 已完成代码实现、浏览器验证并本地提交，未 push）

用户外出期间授权由主代理按文档倾向判断小分歧并合理本地提交。Batch 1/2 已先行本地提交（`ed068791` docs、`0f2ca5e7` feat，均未 push/pull/rebase）。

- **判断拍板项处理**：`Update` 徽标按文档倾向**只保留 Versions 页签处**（移除作者行 `detail-update-chip` 重复胶囊）；**Showcase 100% 零 diff**（核查 Showcase 内无 `9–10px` 字号，故连字号微调也无需改）；**卡面徽标契约豁免**（`ModelCard.vue` 5 处 `font-mono uppercase` 徽标不动）；Doctor 保持只在 Settings（状态弹层不加 Doctor，Settings 中保留并改 Bridge row 样式）。
- **任务 / Bell / Toast / Fetch 报告**：
  - `ui.taskCenterOpen` 提升到 `ui` store，AppHeader Bell 与 TaskDock 实现**双向互斥**（打开 Bell 弹层时 Dock 折叠为胶囊；展开 Dock 时关闭 Bell TaskCenter，浏览器实测双向均通过）。TaskCenter `Clear` 与 Dock 统一为 `webui.tasks.clearCompleted`（`Clear finished`）。
  - TaskDock 卡片按钮 `lm-t-meta` → `lm-t-sm`（≥12px，单测非空断言验证 `font-sans` 与 `lm-t-sm`），`Running`/`Paused` 改 `font-sans`，进度数字保持 mono tabular-nums；删去 `wsProgress.ts` 中冗余的 `` `${handled} handled` `` 细节文本。硬编码 `'Library scan'` / `'Metadata fetch'` / `'Fetching metadata'` / examples sync 标题（`wsProgress.ts` 与 `App.vue`）全部改走 `t()`（新增 3 个短任务标题键）。
  - `MetadataFetchSummaryModal.vue`：副标题改为不重复统计卡数字的短范围/状态短语（`reportScope` 等），5 张统计卡改 `sm:grid-cols-5` 单行五列消除第 6 空格，遮罩 `bg-black/55` 改 `bg-[var(--lm-overlay)]`，限流提示只留一处。
  - 通知通道收敛（`LibraryView.vue` `onFetchAllMetadata`）：全成功只发一条简短 `Metadata updated` toast（**不带 `View report` 按钮、不自动弹窗**）；失败/取消/限流**只自动打开报告弹窗 + 保留 Dock 持久 `View report` 入口**，删掉 12s 竞争 warning toast；启动 toast 去掉 `progress appears in Tasks` 布局指路话术，超时提示去掉 `track progress in Tasks` 指路句（保留服务端仍在运行的事实）。
  - `ToastHost.vue`：删可见 mono `(Ns)` 文字倒计时（只留底部进度条与悬停暂停），保留非跳秒 `sr-only` 提示避免 live region 刷屏；`Notifications` 复用 `header.actions.notifications`，`Dismiss notification` 与 sr-only 自动关闭提示本地化（新建 `webui.toasts` 命名空间 2 个键）。
- **Overview / Versions（`ModelDetailSheet.vue` / `RichVersionsPanel.vue`）**：
  - 删 `renameDiskNote`、`examplesHint`、`noExamplesBody` 复述句；`notesShortcutHint` 移入 Save 按钮 `title`；`noExamplePathHint` 改为不含 `example_images_path` 键名的自然语言（同步更新 `en.json` 值并清理调用处旧内联 fallback）；Usage 空态改为无边框行内 `—` + Pencil（点击仍走原 `startInlineEdit('usage')`）；触发词建议合并为单个 `Suggestions ({count})` 标题并精简空建议文案。
  - 修复 CSS：删去 blanket `.lm-ov-root h2` 一刀切覆盖，`Usage Tips`/`Trigger Words`/`Notes` 一级节标题统一 13px 而 `About`/`Model Description` 保持次级层次；Overview 正文统一 13px；`File Name`/`Base Model` 用新 `webui.detail.fileNameLabel`/`baseModelLabel` 句首小写键（不改经典 UI 共享的 `modals.model.metadata.fileName`）；`Model ID`/`Version ID` 改用 `t()` 且去 mono/uppercase；`.lm-hash-kind` 去 `uppercase`；哈希/ID 行的 4 个大复制图标改为行 `hover`/`focus-within`/键盘 focus-visible 时显现（剪贴板 handler 与 testid 全保留）。
  - Versions：`View all local versions` 降为普通文字链；忽略行改为 `opacity-[0.55]` + `⋯` 菜单里的 `Ignore`/`Unignore`（同一 `setVersionUpdateIgnored` handler，Escape 关菜单还原焦点不误关详情、外部点击关闭，不再有 `Ignored` 徽章 + 常驻 `Ignore` 按钮并存）；`Newer Version` 改 `text-amber` 纯文字（无灰底胶囊）。B 组已核实并避开经典 UI 仍引用的 `modals.model.*` 键。
- **状态弹层 / Settings / 全局 mono-CJK**：
  - 侧栏状态弹层（`FolderRail.vue`）：触发条计数文字去 mono；标题 `Library`（更新 `sidebar.libraryDetails.title` 值，核实经典 UI 0 引用）+ 右上 X 关闭钮（`folder-status-details-close`）；删第二个 `Library ready` 绿点行；3 个灰盒改为无边框三列统计带（16px 半粗数字 + 11.5px Inter 标签）；`onDiskNoteShort` 脚注改放 `On disk` 行 `title`；底部 3 个动作改为 32px 无边框左图标菜单行（保留原 handler/disabled/testid，不加 Doctor）。`Find duplicates` 沿用现有键。
  - `AppSettingsDialog.vue`：删 `uiModeNextDesc`/`uiModeLegacyDesc` 与 `fullSettingsHint`（新旧切换开关保留在 Settings 内）；Full settings / Help / Doctor / Updates 改为 4 个 F09 标准 Bridge `<a>` 行（左图标 + 标题 + 副说明 + 右 `ExternalLink`，`target=_blank rel=noopener noreferrer`，在脏表单 `Save` 灰死时依然可点），副说明统一短句 `Opens in a new tab · keeps current interface`（已对照 `webui_next.py` 桥接逻辑确认不改变当前界面版本的描述真实准确）。
  - `LibraryView.vue`：`library-count` 去 `font-mono uppercase`（`webui.library.models`/`results` 值改 `models`/`results`），底部加载状态标签去 mono uppercase；`ExampleImportDialog` 5 处与 `NodeSelectorPopover` 1 处非卡面标签去 mono/uppercase（`importDestination`/`importQueueReady`/`importQueueSelected` 值同步改句首小写）。
  - `main.css`：补 `html[lang^="zh"|"ja"|"ko"] [class*="tracking-"] { letter-spacing: normal; }`（浏览器实测非 mono `tracking-[0.04em]` 元素在 `zh-CN` 下 `letter-spacing: normal`）。
- **i18n 与 fallback 收敛**：
  - 本批新增 **11** 个短文案键（含新建 `webui.toasts` 子对象 2 键），更新 **10** 个 `webui.*`/`sidebar.*` 英文值（全部确认经典 UI 0 引用或不共享），删除 **12** 个零引用废弃键（11 个 `webui.*` + 1 个 `sidebar.libraryDetails.sizeNote`，删前做完整 dotted key + `t('leaf')` 短键 + 经典 UI 引用自检，0 误删）。保留 `modals.model.triggerWords.suggestions.*` 等经典 UI 仍在引用的键。`en.json` 总叶子 `3360 → 3359`（`webui.*` 维持 591）。已跑官方 `scripts/sync_translation_keys.py`（只留 `[TODO: Translate]`），后端 `tests/i18n/test_i18n.py` 23/23 通过。
  - 用带自动整文件备份和切口括号不变量断言的安全剥离器批量清理了 Batch 3 组件内联 fallback（含 `ModelDetailSheet.vue` 312 处、`RichVersionsPanel.vue` 57 处），并把测试基建 `tests/components/fixtures.ts` 的 `resetI18n()` 改为真实 `enCatalog` fallback。全库 3 参 `t()` 棘轮预算从 Batch 2 的 **1198 收紧到精确的 736**（单批 -462，相对最初约 1415 已减少约 679 处），字面 `t()` 键 **0 缺失**。
- **验证结果**：`npm run typecheck` 0 错；`vitest` 全量 **121 文件 / 1057 测试全部通过**（含 B3 新增的互斥、字号、预设与去三通道测试）；`npm run build` 已更新 `static/webui`。沙盒 8210（已关闭清理）Playwright 17/17 检查通过并逐张目检了 TaskDock/Bell 互斥截图、Fetch 报告弹窗、Toast 纯进度条、状态弹层、Settings Bridge 行、Overview（含 Showcase 完整保留与哈希行）截图。

#### 需用户拍板的小分歧（不擅自二选一）

1. ~~Excluded 搜索框位置~~ **【已拍板 2026-12-25】**：复用顶栏全局搜索绑定 Excluded 搜索（`AppHeader.vue` 在 Excluded 下显示顶栏输入框并绑定 Excluded 查询；删掉 `LibraryView.vue` 独立行内搜索条，排序控件收进 H1 行右侧紧凑下拉）。
2. ~~Filter Inspector 预设区~~ **【已暂定 2026-12-25】**：前 3 个预设 chip + `More ▾` 下拉 + `Save current`（已更新 F11-B 画板）。
3. **Showcase 上下文参数区是否微调**（待用户拍板，**默认保持完全不动**；注意用户已指出 Prompt Send 与 Negative Send 作用不同、不可收进菜单，故候选方案改为**零功能退化版**——只去边框盒、不减按钮）：① 参数小灰盒横滑条去边框改一行文本流（参数值全保留，发送参数图标保留）；② `PROMPT` / `NEGATIVE` 的 **Send 与 Copy 两组 4 个直达按钮全部原位保留、一键直达**，仅把带框方盒改为无边框图标钮（hover 出底色）并把标签改 sentence case `Prompt` / `Negative`；③ `Current preview` 可保留为无框状态小标签（非禁用灰按钮）或保持原样。

---

## 5. 防止再次漂移的工作机制

1. **画板严格分层“可见 UI”与“工程注释”**：今后画板里只画用户真正看得见的像素。DTO 字段、`dry_run` 参数、路由键、测试断言要求写在画板**外部的注释卡/底部契约带**（本次 F10 底部即示范），绝不画进弹窗副标题、提示框、页脚脚注——F07/F08 的噪声正是把工程注释画进了 UI 里。
2. **三向对账即时落笔，拒绝删除线考古**：
   - 实现偏离好设计 → 改实现；
   - 画板过时/错误（实现已验收或用户拍板新方案）→ **当次会话就更新画板与文档**，被推翻的旧板在 `canvas.json` `title` 与板内首屏同时标「已作废 / 局部已过时」，不只在长文档末尾追加补丁段落；
   - 每次补充后验决策时，同步搜一遍正文中被推翻的旧句（如 F04 在 doc 头部列表、§1.2、§2.4、画板 sticky 四处出现，单改一处就会继续误导）。
3. **i18n 三道自动闸（随 Batch 1 落地）**：
   - vitest 静态扫描 `webui/src`：拦截 `t()` 第 3 参、拦截模板内可见英文大写硬编码胶囊（白名单仅 `PG`/`PG-13` 等已约定缩写与机器常量）；
   - 新增孤儿 key 检查脚本/测试（扫描 `webui.*` 是否在 `webui/src` 中被引用，含 `labelKey` 间接引用白名单），新 PR 出现未引用 key 直接报错；
   - `pytest tests/i18n` 保证删键后各语言目录一致。
4. **每批交付必做减法前后对比截图**：同 viewport、同数据夹具、dark/light（中文 `zh-CN` 额外验一张，检查 mono 中文与未翻译英文混杂）对比截图并记录可见文案字符数变化；减法批次验收指标不仅是“像不像画板”，还包括**可见说明文字行数与字数确实下降**。
