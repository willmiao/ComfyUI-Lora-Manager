# WebUI 设计铁律与文案/层级审计（最高优先级）

> 状态：2026-12-25 审计结论与优化设计提案（P1 / F10 / F11 画板已同步到设计画布）。
> 画布页面：**「设计铁律与减法重设计」**（`page` id：`principles`）
> - `P1` `DesignPrinciples.dc.html`：9 条设计铁律（2026-12-25 增补第 9 条动作按钮顺序契约） + i18n 实测账与纪律（**文案、信息层级、视觉节奏的 highest priority**）
> - `F10` `FinalDownloadClean.dc.html`：Download Wizard 三步减法版（取代画板 25 噪声与 F07 M4 冲突文案）
> - `F11` `FinalDialogsClean.dc.html`：Auto-organize / Filter Inspector / Duplicates 减法样板
>
> 配套文档：`design-final-v1.md`（历史拍板与接口契约基准）；图标尺寸、线宽、菜单槽位与语义映射契约见 [`../webui-iconography.md`](../webui-iconography.md)。本文**不推翻任何用户锁定的红线**，只在其骨架内做文案减法、层级梳理与视觉去灰盒。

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

## 1. 用户锁定红线（仅以下两条，2026-12-25 用户明确收窄）

用户于 2026-12-25 明确澄清：**真正红线只有以下两条**。审计与实现中不再把历史上的局部形态偏好、旧画板参数或单测断言当作红线豁免 P1 铁律：

1. **新/旧 WebUI 切换只在 Settings 内**（同步 `lm_ui_next` cookie；不在顶栏或其他入口放置切换开关；经典桥接链接走 `?ui=legacy` 单次桥接且不写 cookie）。
2. **卡片右键菜单不加 `Edit metadata`**（菜单项集合不新增该项；同时 `Open details` 也维持不加，理由不是红线而是铁律 2——单击卡片本身即打开详情，避免重复入口）。

### 1.1 非锁定设计约定（仅作背景约定，可按 P1 铁律迭代，不属于红线）

以下条目此前被误列进红线清单，现降级为普通设计约定或已按铁律更新，后续如需调整直接按 P1 铁律评估即可：

- 顶部批量命令条核心结构保留 `● N selected` + 下拉动作菜单 + `Select all N loaded`；按钮文案已于第二轮精简为 `Actions ▾` 与 `Clear`，并去掉 `Click or drag to select…` 常驻教学句。
- 卡片 2px 选中描边、底部短渐变（≤38%）、批量 checkbox / hover 胶囊、meta 2B 契约（quant chip、`N versions` 链接、HIGH/LOW、usage `· N×`）作为既有交互约定保留；常规重复的 `LORA` 徽标已于第二轮隐藏（保留 DoRA/LyCORIS/Diffusion 等非默认子类型与 UPDATE 信号角标），`card-meta` 文字去 `font-mono`（仅尺寸数字保留 mono）。
- 右键菜单 13px 字号、34px 行高与 6 组分组顺序保留；菜单右上 `Esc to close` 已删除，菜单标题/标签在 Vue 与共享英文中统一句首小写；`Send to workflow` 收为 flyout（子项 `Append`/`Replace`）；编辑仍走 Overview 字段级内联编辑。
- Help / Doctor / App Updates 当前收在 Settings 内（`settings_target=llmProvider` 等桥接参数契约不变）——属于当前阶段工程约定，非锁定红线。
- Download 三步流（`URLs → Review & Version → Destination`）与 `FolderTree.vue` 共用逻辑保留；Prompt / Negative 一键 Send 与 Copy 直达功能不合并（这是铁律 1 的“不砍直达功能”原则，不是视觉豁免——Prompt/参数标签和按钮外框已于第二轮降噪）。
- Auto-organize F08 三列对照/段差色高亮/计数页签、Duplicates 钴蓝主 CTA 与 20s Undo、Delete Folder 非空目录不可逆警告与仅空目录 `restorable` 20s 重建 Undo（行为既定）保留。Settings 1160×780 S-V2 原生外壳与完整六分区 IA 已实装（F09 S1+S2 完成：独立模式显示 5 个页签，插件模式额外显示 ComfyUI Nodes 共 6 个页签）。

---


### 1.2 合入 main 与 i18n 收口节奏（2026-12-25 用户拍板，优先级高于此前 F09 Tier B 桥接假设）
- **全原生完成后才合入 `main`**：新 UI 在全部完成并稳定之前不合入主干，**目标终态不留“部分设置或功能必须跳回旧 UI 才能用”的状态**。因此不再以“跳经典 Settings 的 Bridge 元素”作为合入交付形态。
- **现有 Bridge 的处理节奏（用户拍板）**：现阶段 Settings（About / Library / Organization / ComfyUI Nodes）里已有的跳经典 Bridge 行**本轮保留作过渡可达性**，不在原生替代功能尚未做好时半路砍掉可达性；它们统一列入**合 `main` 前的「全原生收尾」专项**——把还需要的路径/模板/规则等能力在新 UI 原生实现（或明确收敛砍掉无必要的功能项）后，**逐项替代并统一删除跳旧 UI 的 Bridge 行及相关 `settings_target` 过渡依赖**。此前 F09 §4/§6 中把 Tier B Bridge 当作长期终态的描述，按本条执行（合 main 前必须清干净）。
- **i18n 收口延后（2026-12-27 澄清并补全）**：等新 UI **全部完成并稳定后**再统一补全翻译。过渡开发期间，新增或调整的英文文案键**只原地改 `locales/en.json`**，并**照常运行 `scripts/sync_translation_keys.py`** 把新键/改写后的英文值同步到非英 locale 为 `[TODO: Translate]` 占位（满足 `tests/i18n` 全 locale key 集合与占位刷新校验）；**不补非英翻译**，非英语言文件中已有的真译文保持不动，非英界面运行时走 i18n 英文 fallback 显示英文新文案。**2026-12-27 已完成翻译补全**：8 个维护语种（zh-CN、zh-TW、ja、ko、fr、de、es、ru）的 1,075 条 `[TODO: Translate]` 占位全部译为真译文；`he` / `ar` 属社区维护语种，按约定保留占位（详见 §6.14）。
- **合 `main` 本轮范围拍板为 A1（2026-12-25）**：本轮合 `main` 只承诺 **`/loras` 新 UI 本体（含 Settings、About 工具面板）全原生、界面内零跳旧 UI**。顶栏 7 个尚未 Vue 化的非 LoRA 模块整页（Checkpoints、Embeddings、Other、Workflows、Wildcards、Recipes、Statistics）在过渡期保留链接方便对照，**到批次 4 合 `main` 前在新 UI 顶栏暂隐未重做模块入口**，后续逐模块完成新 UI 页面后逐个恢复（批 4 已落地为 `webui/src/app/moduleNavVisibility.ts` 的 `SHOW_CLASSIC_MODULE_NAV`（默认 A1 为 `false`；**2026-12-25 用户临时要求恢复经典模块入口对照，已置回 `true`**，同时作用于桌面与移动顶栏导航）。相应地，这些未原生模块的专属开关与路径（`enable_other_models` / `enable_workflows` / `workflow_path` / `enable_wildcards` / `wildcard_path` / `recipes_path` / `default_other_roots`）**不放进新 UI Settings**，避免原生设置引导用户去跳经典的模块页（ComfyUI Nodes 的 Send-to-Workflow 排除列表不属于这些页面，按原生正常做）。
- **Q2 拍板 A：并行过渡保留切换器（2026-12-25）**：两套 UI 并行一段时间，General 的 `Web UI version`（Studio Console / Classic）切换器（`webui_ui_mode`）、`lm_ui_next` cookie 同步与 `webui_next.py` 的 `ui=legacy` / `ui=exit` 机制保留不删。新 UI 自身界面内不再放任何被动跳旧 UI 的链接，只有用户主动选 Classic 并保存才切回经典；待旧 UI 统一退役时再一并移除。
- **Q2 静默 Beta 过渡补充（2026-12-27 拍板，修订“切换器只放 Settings”为“Settings + 左上角品牌菜单”）**：合入 `main` 后先走**自选式静默 Beta（quiet opt-in）**——默认 `webui_ui_mode` 保持 `legacy`，不上发布 Banner、不上 Update 弹窗卡片、不弹窗、不自动切换，也不做百分比强制灰度。常驻切换入口有两处（同属显式用户主动持久切换，非 Q2 所禁的被动跳旧 Bridge 链接）：① Settings 内原有 `webui_ui_mode` 切换器（Classic 下拉 / 新 UI radio）；② **双端对称的左上角品牌下拉按钮**（Logo + 品牌名 + caret 合并为同一个菜单触发器，整块点击展开菜单，不再跳转 `/loras`——回 LoRAs 走紧邻的 LoRAs 导航项；含 `New UI [Beta]` + 右侧 slide switch 和 `Settings` 项，第一版只做这两项；菜单项用 `role="menuitemcheckbox"` 语义、整行可点、switch 状态只随 `webui_ui_mode` 变化）。菜单内切换选中即调 `POST /api/lm/settings { webui_ui_mode }`（同步 setting + HttpOnly `lm_ui_next` cookie）后跳目标壳对应的当前模块页（双端共享 `resolveUiSwitchTarget` 映射：`/loras/recipes` ⇄ `/recipes` 归一，子路径前缀保留，库页剥除旧 query/hash 并由共享本地偏好恢复排序/文件夹，`/statistics` 保留 `tab`/`days` 等业务参数，未知路径回退 `/loras`；四处入口含品牌菜单与两侧 Settings 统一调用；失败 toast 且不改 switch 显示状态），不用 `?ui=next` / `?ui=legacy` 持久切换。Beta 期无试用横幅/顶栏独立胶囊，因此切回 Classic 也无须额外防回流补偿字段。新 UI 的全局横幅系统（`lib/bannerRules.ts` + `stores/banners.ts` + `components/AppBannerHost.vue`）保留专用于**运维告警**：cache-health（`/ws/fetch-progress` 的 `cache_health_warning` + rebuild）与 version-mismatch（启动比对 shell `data-app-version` 与 `/api/lm/environment`），均为会话级关闭（`persistDismissal: false`）不污染 `dismissed_banners`。文案**全部复用现有已翻译 key**（`common.actions.menu`、`webui.settings.uiModeNext`、`webui.settings.uiModeBeta`、`settings.webuiUiMode.help`、`toast.settings.settingSaveFailed` 等），`locales/` 零改动（既不触发非英 `[TODO: Translate]` 占位，也满足 pytest 全 locale key 集合一致性校验）。待 Beta 反馈收敛正式推（GA）时，再评估新装默认 New UI / 老用户默认翻转与主动推送。

> **【2026-12-27 清理，取代以上两段中的存储机制】**：上线前清理已移除 `webui_ui_mode` 设置项、`lm_ui_next` cookie 与 `?ui=next/legacy/exit`、`clear_preview`、双端 Settings 切换器、`uiSwitchTarget` 路径映射、`SHOW_CLASSIC_MODULE_NAV`、经典 `?open=` 深链与 `runtime/bridge` 死代码。当前 Beta 自选机制为：唯一偏好 cookie `lm_ui_mode=next|legacy` + `webui_next.py` 的 `DEFAULT_UI_MODE`（当前 `legacy`），双端品牌菜单 “New UI [Beta]” 开关写 cookie 后重载当前页；中间件在 legacy 模式下将 `/recipes` 重定向到 `/loras/recipes`。阶段推进只需改 `DEFAULT_UI_MODE`；旧 UI 退休时删除 cookie 偏好与切换入口，SPA shell 中间件继续保留为唯一页面入口。


## 2. 九条设计铁律（验收标准）

| # | 铁律 | 硬规则（怎么算违规） | 典型反例 → 正例 |
|---|---|---|---|
| 1 | **默认沉默，动作自明（但不砍直达功能）** | 可见说明文字只允许三处：① 一行 placeholder；② 悬停 tooltip / `?` 图标；③ 当前真实错误或被阻塞时的短原因。禁常驻教学、实现话术、UI 布局指路。**直达保留原则：减法只减重复文字与完全重复的入口，不拿作用不同的高频直达按钮换“少按钮”**（如 Prompt Send 只发 prompt、Negative Send 只发 negative，必须各自一键直达，不可收进 `…` 菜单合并）。 | `Click a version card to select…`（166 字）→ 卡片可点 + 勾选框自明，规则进 tooltip |
| 2 | **同一事实同屏只出现一次** | 标题/副标题、摘要/列表、徽章/按钮、页签/空态不复述同一信息。状态用勾选、描边、开关、进度条表达，不再文字复读。 | 副标题列 5 平台 + `urlHint` 再列 5 平台；`Krea2 v1.0 · Krea 2` 与高亮卡重复 → 各说一次 |
| 3 | **状态用控件表达，不用横幅旁白** | 锁定用 `disabled` + tooltip 原因，选择用高亮/描边，覆盖用 chip + Reset。禁为解释状态加彩色横幅或常驻脚注；空值用 `—` + 编辑钮，不套灰盒写 `Not set`。 | 蓝横幅 `Model group selected — … variants are locked` → 冲突项置灰 + tooltip |
| 4 | **内部机制与配置键不上屏** | 不出现执行策略、路由参数、后端设置键名、开发话术；清理 `file(s)` / `model(s)` / `item(s)`（27 处）与位掩码数字（`Unrated (0)`）。 | `sequential download`、`Routing root kind:`、`(default rules)`、`example_images_path` → 自然用户语言或仅留 `N files · X MB` |
| 5 | **字阶与 Mono 各归其位，破灰墙** | Mono 只给机器值（哈希、大小、计数、键帽、纯路径），不包标签/状态词/英文整句/CJK。三级字阶：主 13–13.5px/600 `ink`、次 12–12.5px/500 `ink-soft`、辅 11.5px `muted`（底线 11px，禁 9–10px 微字）。连续字段用一张面板 + hairline 分隔，不每行套灰盒；统计用 16–18px 半粗数字 + 小标签。 | `All 220 models loaded` mono 大写、33 处 `font-mono uppercase`、7 个参数灰盒、4 张同形统计卡 → Inter 标签 + 高对比值 |
| 6 | **一个主 CTA，页脚最多两按钮** | 每视图/步骤只有一个实心 accent CTA（带结果数：`Move 12 files`、`Show 218 results`，文字色 `text-accent-ink`）。页脚左侧默认留空或极简 mono 计数，右侧 `Cancel` + 主 CTA；有右上 X 不放底部 `Close`；维护动作收进图标钮或 `⋯`。 | 页脚说明段落 + 4 按钮；`Close` 与 `X` 并存；底部 `Done →`（丢了 `total`）→ 双按钮 + `Show {total} results` |
| 7 | **空态与错误按需出现，不群发** | 空态 = 一句标题 + 最多一个主行动；搜索空结果 ≠ 库为空。约束违反时就地红字报错；同一事件不弹窗 + Toast + Dock 三通道重复通知；`rate_limited` 是 amber 暂停而非红色 `Failed`。 | 0 移动同屏出现 5 次；`No excluded models.` 误报筛选空态；AI 弹窗+toast 同时给 `View report` → 单通道反馈 |
| 8 | **文案只活在一处（i18n 纪律）** | 英文只写 `locales/en.json`；`t(key, params)` **禁止第 3 参内联英文 fallback**。新 key 前先查 `common.actions.*` / `modals.*` / `loras.*`。快捷键提示进 `title` / tooltip；禁硬编码英文（`ACTIVE`/`SELECTED`/`EXCLUDED`/`Model ID`/`Esc to close`）。 | `t('webui.settings.saving', {}, 'Checking…')` 实际显示 `Saving…` → 去 fallback、1 概念 1 key、复用旧键 |
| 9 | **动作按钮次左主右，DOM 与 Tab 顺序一致** | 对话框页脚与字段原地编辑统一次按钮（`Cancel`）在左、主行动（`Save` / `Confirm` / `Move` / `Apply`）在右；DOM 顺序 = 视觉顺序，禁 `flex-row-reverse` 假翻转，保证键盘 Tab 顺序一致。主按钮着色仍按既有契约（accent 钴蓝 `text-accent-ink` 或已锁定项，本条不改动已锁定配色）。**明确例外**：输入框内联紧凑行末尾紧贴的 `[Create]`/`[Add]` + `×` 关闭图标钮（如 `FolderTree` 新建行）不强翻，纯图标 `×` 关闭钮不算文字 Cancel。 | Model Detail Overview 同页 4 处 `[Save][Cancel]` 与 5 处 `[Cancel][Save]` 并存 → 统一为 `[Cancel][Save]`，新增 `actionButtonOrderContract.test.ts` 静态护栏锁死 |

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
- **翻译现状（历史；2026-12-27 已收口）**：`zh-CN` 等非英文 locale 的 `webui.*` 全是 `[TODO: Translate]` 占位并在运行时回退英文，造成中文界面中英混杂（如已翻译的「文件名」旁配英文 `Notes`、`Add tag` 和长脚注）。**减法完成前不启动批量翻译**。该批占位已于 2026-12-27 为 8 个维护语种全部补译完成，见 §6.14。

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
---

## 6. 全库 P1 铁律审计与三栏台账（2026-12-25 完成，代码已本地提交未 push）

### 6.1 审计范围与边界
- 后端 `py/routes/webui_next.py` 仅对 `/loras` 下发新 Vue SPA；SPA 原生路由只有 `/loras`（`/` 与通配路由 redirect 到 `/loras`），详情、Duplicates、Excluded 都在 `LibraryView` 内通过 query 内嵌渲染，不存在原生 iframe/classic bridge 页面组件。
- 顶栏 Recipes、Checkpoints、Embeddings、Other、Workflows、Wildcards、Stats 以及 Settings 里的 Help/Doctor/Updates/完整设置均为 `<a href>` 或 `window.open` 桥接到经典页面（`?ui=legacy` 单次桥接不改 cookie），**不渲染 Vue DOM**。因此“全量 UI 审计”覆盖的是**新 Vue SPA 的全部原生组件与弹窗/菜单/页签**；经典页面本体不在本轮改动范围。
- 3 个只读审计代理分片静态扫描全部未在 Batch 1–3 覆盖的 `.vue`/`.ts`（含 `en.json` 实值核查与经典共享键引用核查），再由 lead 合并交叉去重、裁决冲突并定点实施。

### 6.2 A 栏：已修复落地的明确违规（本批全部已实装）
- **动作按钮顺序（P1 第 9 条新增铁律，用户拍板“次左主右”）**：
  - 修正 `ModelDetailSheet.vue` 内 4 处 `Save→Cancel` 原地编辑（模型名、版本、`File name`、`Base model`）为 `Cancel` 左、`Save` 右；现 Overview 全部 9 个原地编辑器统一 `[Cancel] [Save]`，DOM 顺序 = 视觉位置 = 键盘 Tab 顺序。全库 `flex-row-reverse` 为 0，弹窗页脚扫描确认其余全部本来就是 Cancel 左主按钮右。
  - 新增静态护栏 `webui/tests/components/actionButtonOrderContract.test.ts`（3 项：全库相邻文字 `Save/Apply/Confirm` 在文字 `Cancel` 之前的违规为 0、禁 `flex-row-reverse`、ModelDetailSheet 每个 `lm-inline-save-btn` 前紧邻 Cancel 文字钮）。输入框尾巴紧凑 `[Create]` + `×` 图标钮作为契约明确豁免。
  - 顺手修掉两个测试基建时序 flake（仅改测试不改生产行为）：`ModelDetailSheet.test.ts` Base 下拉 Escape 用例在首次 Escape 前确保下拉已聚焦展开；`LibraryViewS6.test.ts` 用带 3s 超时上限的 `waitForBodyEl` 条件等待替代异步弹窗打开后的固定 `settle(40)`。
- **详情 / Examples 导入 / 创作者与动作菜单**：
  - `ExampleImportDialog.vue`：删与 Dropzone/Destination 重复的副标题 `importSubtitle`（同步清理死键）；阻塞正文去掉 `example_images_path` 配置键名与重复指路（`en.json` 值更新）；队列头 `N files ready/selected`（还有 `1 files` 病句）+ 每行 `Ready` 文字 + 底部 `N files · size` 三重计数收敛为**仅底部汇总一次**（新增 `importSummaryOne` 保证 `1 file · …` 单数正确），`ready` 行保留勾选图标不再重复 `Ready` 词；错误汇总删除只有错误文本无文件名的重复 `<ul>`（改为仅一行准确单复数的计数标题 `1 file could not be imported.` / `2 files…`，每行文件名旁保留对应完整错误与 `title`）；不支持格式跳过与导入错误汇总括号复数全部拆 `One` 单数键对；按钮/标签/错误/路径值等 `lm-t-micro`(10px)/`lm-t-meta`(10.5px) 提升到 `lm-t-xs`(11.5px)。
  - `ModelDetailSheet.vue` 非 Showcase 区：导入成功 toast `example(s)` 拆单复数键对；文件重命名空名校验与非法字符校验从 `inlineEdit.ts` 硬编码英文改走已翻译键 `toast.models.filenameCannotBeEmpty` 与 `settings.filenameTemplates.validation.invalidChars`，`'Save failed'` 兜底改 `t('webui.metadata.saveFailed')`；触发词建议里的 9.5px 全大写 `CLASS TOKEN` 胶囊改新键 `webui.detail.classTokenLabel`（`Class token`，去 `uppercase`）；Examples 页工具栏筛选按钮/导入按钮/空态与过滤清除按钮字号提到 `lm-t-xs`；Examples 缺目录横幅文字改短事实 `importBlockedTitle`（`Example images folder not set` + 右侧 `Open Settings` 自明）。
  - `ExampleActionsMenu.vue`：`Unrated` 状态文字去掉 `font-mono`。`CreatorPickerPopover.vue`：删头部重复 `{count} in library` 计数、删 `Create “X”` 行尾重复的 `New creator` 小徽章、常驻快捷键脚注移入搜索框 `title`（共享 `modals.model.metadata.*` 的 `en.json` 值一律未改，footer 10.5px 升 `var(--lm-fs-xs)`）。
- **批量 / 确认 / 量化 / 评分 / 节点选择 / 下载批次汇总弹窗**：
  - `BulkTagsDialog.vue`：`bulkTagsLabel` 改为干净 `Tags`（键盘提示 `Press Enter or comma to add` 移到输入框 `title`）；chip 删除硬编码 `:aria-label` 改新键 `removeTagAria`；汇总 `en.json` 改 `{count} models · {tags} tags` 去 mono；标签 chip、输入框、建议 chip 去掉非必要 `font-mono` 并统一字阶。`BulkBaseModelDialog.vue`：副标题 `model(s)` 改 `{count} selected` 并提到 `lm-t-xs`，空态去 `press Save` 指路改 `No matching base models`。
  - `ModelConfirmDialog.vue`：删标题与正文之间重复的 `model-confirm-count` 灰盒（`{count} models will be deleted`），数量并入主按钮 `Delete {count} models`（新键 `bulkDeleteConfirmCta`，`count===1` 回退普通 `Delete`），删除/批量删除/排除三个标题改用 SPA 句首小写新键 `confirmDeleteTitle`/`confirmBulkDeleteTitle`/`confirmExcludeTitle`（不动经典共享 `modals.*` 标题值，保留正文风险警告与锁定按钮配色）。删死键 `confirmBulkCount`。
  - `DeleteFolderDialog.vue`：`excludedLine`/`notEmptyTitle` 去 `file(s)` 改冒号计数式；共享 `sidebar.folderRoot.notEmpty*` 与 `sidebar.deleteFolderResult.successWithFiles` 的三处 `(s)` 改用新的 SPA 键（`rootNotEmpty`/`rootNotEmptyExcluded`/`deletedWithFiles`）；副标题去掉重复的 `this action cannot be undone` 与重复 20s Undo 句（风险警告只留正文一处，`aria-describedby` 目标仍非空）；`excludedHint` 去侧栏指路话术。
  - `QuantizationPopover.vue`：`MANUAL OVERRIDE` 大写 mono 徽章改为 `Manual override` 常规字体，删 `quant-manual-hint` 常驻说明段并把保护机制说明移到徽章 `:title`。
  - `ModelRatingPopover.vue`：删 `Unrated (0)` 的 `(0)` 位掩码显示；删非混合态重复的 `Current: …` 副标题（选中态 ring 已自明，混合态仍显示 `Multiple values`）；硬编码默认标题 `'Preview rating'` 改新键 `webui.rating.title`（`Content rating`），删死键 `webui.rating.currentLabel`。
  - `NodeSelectorPopover.vue`：删重复的 `Select target node · N compatible nodes` 副标题（`headerTitle` 与列表已自明），修 `Send to all 1 nodes`（`nodes.length===1` 时用新键 `sendToSingle` = `Send to node`），节点元行与徽章字号提至 `lm-t-xs`；删死键 `compatibleNodesCount`。
  - `DownloadBatchSummaryDialog.vue`：删底部与右上 X 重复的 `Close` 按钮（保留左侧 `Copy report` + 右侧主 `Retry…`），删每行错误里的 `Failed:` 前缀重复（同行已有 `Failed` 状态标签）。
  - `modelActions.ts` / `bulkActions.ts`：硬编码 `disabledReason`（`'Unavailable in standalone mode — use Copy syntax'` 等）统一走 i18n（`bulkActions` 内用别名 `translateMenu` 避免遮蔽注入的 `t` 参数），`webui.workflow.unavailableStandalone` 值精简为 `Unavailable in standalone mode` 去掉菜单指路。
- **库壳 / FolderRail / 顶栏 / App 任务与错误本地化（`LibraryView` / `FolderRail` / `AppHeader` / `App.vue` / `TaskCenterPanel` / `updateChecks.ts`）**：
  - 排序菜单标题 `webui.library.sortBy` 值从 `SORT BY` 改 `Sort by`；`header.search.optionsHint` 去布局指路后半句（改 `Keep at least one field selected`），Search options 弹层删掉右侧重复的 mono `Search In:` 标签，左侧标题改用句首小写新键 `webui.search.optionsTitle`（避开共享的 `'Search Options'`）。
  - 修 6 个 `webui.*` toast `(s)` 文案（updates/cleanup/favorite/bulk updates）与 `FolderRail` 2 处 `(s)`（`updatesChecked`/`dropToMoveHint`）为无 `(s)` 且对任意数字通顺的冒号计数格式；`toast.models.selectedAdditional`（`Selected N additional model(s)`）在“全选已加载”时本身文案也不准确，且选择与顶部计数已用控件表达状态（P1-3），直接删掉该多余 `toast.success`。
  - `toast.undo.deletedBulk`（共享 `item(s)`）与已有的 `webui.bulk.deletedToastCount` 合并统一为单键调用，`deletedToastCount` 值改 `Deleted models: {count}`。
  - 清除 `updateChecks.ts` 硬编码 `version(s)` 与 `LibraryView` 任务 detail `${n} update(s)`（改新键 `gateBecameFree`/`gateNewGate`/`countShort`）；清除 3 个示例图同步 toast 里漏网的 `track progress in Tasks` / `progress in Tasks` 布局指路；库空态 `emptyBody` 去掉“从经典 UI 扫描”指路改为 `Download a model to get started.`，`noResultsBody` 精简为一句。
  - 把原本绕过 `t()` 的**纯硬编码英文**全部本地化：任务标题/详情（Check model updates / Favoriting / Unfavoriting / Refreshing / Skipping / Resuming metadata / Adding / Replacing tags / Setting base model / content rating，以及 `App.vue` 的示例下载暂停/恢复 detail）与错误兜底（Update check failed、Operation failed、Could not save node exclusion、example download/sync start failed、undo/restore failed、folder resolve/scan/operation 等失败兜底）共新增 33 个必要翻译键；另外 `App.vue` 的“设置读取失败”错用了 `saveFailed` 键（显示成“保存失败”），已改用新键 `webui.settings.loadFailed`（`Could not load settings`），并把 `webui.settings.saveFailed` 值病句 `Could not save setting` 修正为 `Could not save settings`（核实经典 0 引用）。
  - `AppHeader.vue` 顶栏导航 tooltip 去掉硬编码英文 `— classic UI` 后缀；Logo `aria-label` 和主导航 `aria-label` 本地化（新增 2 个新 `header.*` 键）；`LibraryView` 的面包屑/网格/Excluded 网格 3 处硬编码英文 `aria-label` 本地化（Excluded 网格复用已有 `webui.excluded.menuItem`），`bulk-select-all` 硬编码 tooltip 复用已有 `webui.bulk.*` 键。
  - 字阶小修：`TaskCenterPanel` 历史时间 `text-[10px]` 升 `lm-t-xs`；`FolderRail` 内联根选择 `<select>` 与 `folder-inline-error` 错误提示从 10px 升 `lm-t-xs`。另用正则扫描全库 `(s)` 字面，把最后两处真实上屏的 `agentEnrich.skippedSources` 和 `resultSkippedSummaryOnly`（核实经典 0 引用）一并改成无 `(s)` 短句。

### 6.3 B 栏：红线豁免与冲突裁决（初版口径 → 第二轮按“仅两条真红线”重审）

- **当前真正生效的红线只有两条**（见 §1）：① 新旧切换只在 Settings；② 右键不加 `Edit metadata`。初版把 Show­case、卡面徽标、`AppContextMenu` 的 `Esc to close`、批量命令条形态等列作“锁定红线”，属于对历史局部反馈的过度叠加——**该口径已被用户于 2026-12-25 明确纠正并推翻**。
- 初版据此豁免的项里，除符合铁律本身设计原则的部分外，其余均已在**第二轮（见 §6.6）按铁律落地优化**：删掉了 `Esc to close`（菜单右上快捷键小字与测试锁已同步移除），Showcase 左栏做视觉降噪（去 `SHOWCASE` 眉题、`← / →` 脚注、参数小灰盒与大写 mono 标签，Prompt/Negative 直达按钮去方框但保留一键直达），隐藏常规重复 `LORA` 角标并去掉 `card-meta` 的 `font-mono`，批量条改为 `Actions ▾`/`Clear` 并删常驻框选教学句，`ModelConfirmDialog` 删除按钮经核实原本就用 `danger-solid` token 无需改动。
- 仍保留不动的非违规约定：右键菜单不加 `Open details`（因单击卡片即开详情，属铁律 2 而非红线）、34px/13px 菜单行高字号、可逆操作钴蓝与不可逆物理删除危险红的色彩语义、Settings 的 Doctor/Help/Updates 桥接工程参数。

### 6.4 C 栏：拍板清单（全部 8 项已拍板并落地）
1. **[第二轮已落地]** 右键/批量菜单共享 Title Case 标签（如 `Link Model`、`Delete Model`、`Append Tags`、`Replace Tags`、`Manage Excluded Models`、`Set Content Rating`、`Send to Workflow (Append)/(Replace)`）：这些 `loras.contextMenu.*`/`modals.*` 键与经典 UI 共享且已有非英译文。两个选择：**(a) 保持现状**（保留肌肉记忆与全部现有译文，建议）；**(b) 直接把共享 `en.json` 英文值改句首小写**（新旧 UI 同步变 sentence case，不损失现有译文，只需同步少量断言英文标题的单测）。不建议为它们另建几十条 `webui.*` 键导致译文全部变 `[TODO: Translate]`。
2. **[第二轮已落地]** `FolderRail` 新建/重命名文件夹内联行按钮：只靠 Enter 提交、Esc 或失焦 100ms 自动丢弃草稿，新手不易发现且有误丢草稿风险。建议按 P1-9 紧凑豁免加一行内 **`[Create]`（或 `[Save]`）+ `×` 图标关闭钮**（参考 `FolderTree` 新建行，侧栏宽度足够，按钮在容器内不会触发误 blur 丢弃）。也可选 `[Cancel]` + `[Save]` 双文字钮。
3. **[第二轮已落地]** Quantization 弹层页脚按钮（`[Reset to Auto] [Cancel] [Save]`，`Reset to Auto` 在无手动覆盖时常驻 disabled）：选项 A 保持常驻可发现性（现状）；选项 B 无 `quantization` 时隐藏 `Reset to Auto` 并在右按钮组加 `ml-auto` 保持 Cancel/Save 右对齐（符合 P1-6“页脚最多两按钮”，需改对应单测）。
4. **[第二轮已落地]** `example-access` 弹窗脚注与标题：底部 `footerNote`（`Remote examples are still viewable...` 安抚脚注）是否删除、卡片标题 `Import Your Own`（共享 `modals.*`）是否改用新 SPA 键 `Import examples`（句首小写、无赘词）与标题 `Local example images`（注：新键非英会暂时 `[TODO: Translate]`）。建议执行删除脚注 + 标题精简。
5. **[第二轮已落地]** Examples 空态主按钮样式：顶部常驻 `Send to workflow`（实心 `bg-accent`）与空态中央 `Import examples`（实心 `bg-accent`）同时出现。按 P1-7 可把空态 `Import examples` 改为描边 `bg-accent-soft text-accent` 次级强调（保留一键直达功能不减），或认定“空态主行动优先”保留现状。建议把空态 `Import examples` 降为次级软底按钮。
6. **[收尾已落地]** `check-updates` 首次确认弹窗正文（`webui.updates.confirmBody` 目前 2 句长句，第二句是真 API 请求量风险）：建议保留风险事实但压成一句 `First check queries all tracked models on CivitAI (may make many API requests).`。
7. **[收尾已落地]** 后端 `py/services/model_file_service.py` 返回的 `model file(s)` 字符串（约 950/956 行）：前端预检 `not_empty` 分支已用自己的干净 SPA 文案，但若真实执行删除被后端拒绝且前端直接显示 `res.error` 兜底时会露出后端原串。后端字符串与经典 UI 及路由测试共用，是否一并改成冒号计数式（如 `Model files still inside folder: {count}...`）需你点头后再动后端与相关测试。
8. **[收尾已落地]** 剩余 `lm-t-meta` 小标签与筛选/排序标签大小写：`loras.controls.*`（`Model Types`、`File Size` 等 Title Case 共享键）若要改句首小写需新 SPA 键（非英暂为 `[TODO: Translate]`）；部分组件仍有 `lm-t-meta`(10.5px) 小标签（可统一再提一档到 `lm-t-xs`，属低优先级视觉微调）。建议与第 1 项一起在翻译批次前一次性拍板。

### 6.5 i18n 数字、非英影响与验证结果
- **内联 fallback 继续大幅下降**：3 参 `t()` 棘轮预算从 Batch 3 后的 **736 收紧到精确的 677**（相对开工前约 1,415 处累计减少 **738 处**，护栏测试 `toBeLessThanOrEqual` 只降不升）；全库字面 `t('key')` 在 `en.json` 中 **0 缺失**；`webui/src` 中已无真实上屏的 `(s)` 括号复数字面（剩余正则命中全为 `http(s)`、`decodeURIComponent(s)` 等代码/协议标识符）。
- **i18n 键数如实变化（上涨而非下降）**：本批为原硬编码英文与正确单复数新增了 33+11+2+5 ≈ **51 个**必要键，删掉 **14 个**零引用废弃键（`importSubtitle`、`importQueueReady`、`importQueueSelected`、`importReady`、`confirmBulkCount`、`currentLabel`、`compatibleNodesCount` 等），`en.json` 总叶子 `3359 → 3401`（+42），`webui.*` 从 `591 → 631`。上涨原因是把原来绕过 `t()` 的英文串纳入翻译目录、以及英文单复数拆对，**不再为了凑低键数复用不准确文案**。
- **非英语言影响（请知悉）**：所有新键非英 locale 按官方 `sync_translation_keys.py` 规则标为 `[TODO: Translate]`（未擅自翻译），因此在非英文界面下这批新键（含几个新弹窗标题 `Delete model`/`Content rating`、新任务标题与错误兜底、原已有英文硬编码的串）目前显示英文占位直到你决定启动翻译；已有翻译的旧键全部复用未动。
- **验证结果**：`npm run typecheck` **0 错误**；前端 `vitest` 全量 **122 个文件 / 1060 个测试全部通过**（新增第 9 条按钮顺序护栏 3 项，修复 2 处测试时序 flake 后连续多轮全绿）；后端 `tests/i18n/test_i18n.py` **23/23 通过**；`npm run build` 已更新 `static/webui/`（构建时间晚于全部源码）。隔离沙盒 8210（已关闭清理）Playwright **7/7 检查通过**（Search options 单标题与干净提示、Bulk Tags 干净标签与 `2 models · 0 tags` 无 `(s)`、Notes 与 File name 原地编辑 Cancel 在 Save 左侧实测坐标验证与点击 Cancel 关闭、空文件名错误显示 `File name cannot be empty`、评分弹窗 `Content rating`/`Unrated` 无 `(0)` 无 `Current:` 副标题）并逐张目检深色截图。
### 6.6 第二轮：按“真红线仅两条”放开豁免后的优化（2026-12-25 完成并本地 commit，未 push）
- **红线清单写回事实**：§1 重写为**只有两条真红线**（新旧切换只在 Settings；右键不加 `Edit metadata`），其余 8 条原“红线”降级到 §1.1 非锁定约定；铁律 1 行内的“红线补充”改叫“直达保留原则”，避免术语混用。
- **右键菜单与共享英文大小写**：
  - 删除 `AppContextMenu` 右上 `Esc to close` mono 小字（同步更新单测断言），删掉死键 `webui.menu.escToClose`；`LibraryView` 批量右键菜单不再传重复的 `:title`（去掉与批量条重复的 `N selected` 菜单头行）。
  - `modelActions.ts` 把平铺的 `Send to Workflow (Append)/(Replace)` 收进 `Send to workflow` flyout（复用已翻译键 `uiHelpers.nodeSelector.append` / `replace` = `Append`/`Replace` 作为子项，子项 `id`、testid `card-menu-send-append`/`send-replace` 与 select 派发完全不变）。
  - 核实 `scripts/sync_translation_keys.py` 的 `_resolve_leaf()` **只刷新 `[TODO: Translate]` 占位、真实译文永不重写**，故直接把 **69 个共享 `en.json` 英文值**原地改为句首小写（覆盖 `loras.contextMenu.*`、`loras.bulkOperations.*`、`modals.bulkAddTags` 的 Append/Replace、`globalContextMenu` 的 Manage excluded / Group by model、`header.filter.modelTypes`、`loras.controls.sort` 的 Date added/File size 等排序标签、`Rebuild cache`、`All types`、`modals.exampleAccess` 的标题/导语/`Import examples` 等；保留 `CivitAI`、`LoRA`、`LoRAs`、`AI` 专有词大小写），`modelActions.ts` 内 `fallback` 字段同步更新。sync 后实测 `zh-CN` 的 `删除模型`、`追加标签` 等真译文原样未变，**新旧 UI 英文同步变干净而中文等译文零损失**。
- **卡片与库顶批量条**：常规重复 `LORA` 徽章隐藏（`v-if="showSubtype && subtype.badge !== 'LORA'"`，保留 `DoRA`/`LYCORIS`/`Diffusion` 等特殊子类型与琥珀 UPDATE 芯片）；`card-meta` 与版本链接去 `font-mono` 改 `font-sans`（`card-meta-size` 尺寸数字单独加回 `font-mono tabular-nums`）；批量条触发钮改新键 `webui.bulk.actionsMenu`（`Actions`）、`Clear Selection` 共享值改 `Clear`、删 `bulk-inline-hint` 常驻框选教学元素与死键 `webui.bulk.hintInline`（`webui.bulk.actionsMenu` 是本轮唯一新增的键，非英暂为 `[TODO: Translate]`）。
- **Showcase 左栏视觉降噪（不砍任何功能与直达语义）**：
  - 去掉左上角 `SHOWCASE` 眉题（位置计数 `01 / 10` 右对齐保留，死键 `webui.detail.showcase` 删除）与右下角纯装饰快捷键提示 `← / →`（`detail-stage-nav-hint` 移除）。
  - 全大写英文标签值改自然句首小写（`webui.*` 独占键）：`PROMPT→Prompt`、`NEGATIVE→Negative`、`{count} EXAMPLES→{count} examples`、`{count} CUSTOM→{count} custom`、`STEPS/SAMPLER/SEED/SIZE→Steps/Sampler/Seed/Size`、`EXAMPLE→Example`；Caption 与 `Example` 标、来源胶囊去掉 `font-mono uppercase` 和模板里的 `.toUpperCase()`（Custom 来源复用已有 `modals.model.samplingPresets.custom` = `Custom`）。
  - 参数小灰盒去掉边框与背景底色，改成干净的内联 `Label: value` 参数对（label 用 Inter `lm-t-xs` 灰字，数值保留 `font-mono`），右侧保留发送参数图标钮。
  - `Prompt` / `Negative` 的 Send 与 Copy 四个按钮去掉方框边框改为无边框轻图标钮（保留全部 testid、点击处理与一键直达行为）；`Fill/Fit` 切换胶囊去 `font-mono uppercase`。
- **原拍板项一并落地**：`FolderRail` 内联新建/重命名行加紧凑 `[Create]`（`settings.directoryPicker.create`，重命名用 `Save`）+ `×` 取消钮（按钮 `@mousedown.prevent` 防输入框失焦，`×` 调 `closeFolderInline(true)`，符合 P1-9 紧凑豁免）；`QuantizationPopover` 在无手动/无量化信息时隐藏 `Reset to Auto` 并给右组 `ml-auto` 保持 2 按钮右对齐；`example-access` 弹窗删底部 `footerNote` `<p>`（共享键保留给经典弹窗）并把标题、导语、`Import examples` 标签改为句首小写干净值（改共享值同步去 fallback）；Examples 空态 `detail-empty-import` 由实心钴蓝改为软底描边次级样式（单屏主色收敛）。（附：`ModelConfirmDialog` 删除按钮检查后本来就用 `bg-danger-solid` token，无需改。）
- **验证**：Vue 侧 `typecheck` **0 错**，`vitest` 全量 **122 文件 / 1060 测试通过**；经典 JS 套件用 worktree 官方 `vitest.config.js` 实测 **284 文件 / 2768 测试通过**（确认 69 个共享英文值改动对经典 UI 零回归）；后端 `tests/i18n/test_i18n.py` **23/23 通过**。`static/webui` 已重新构建且比所有源码新。沙盒 8210 Playwright **10/10** 检查通过并逐张目检截图：常规 `LORA` 徽章消失、`card-meta` Inter 字体、右键菜单句首小写无 `Esc to close`、点开 `Send to workflow` flyout 显示 `Append`/`Replace`、批量条显示 `Actions` 与 `Clear` 且无教学提示、Showcase 无眉题无箭头提示 `10 examples`/`Fill`/`Prompt` 标签与 0 边框参数/图标、侧栏 `Create` + `×` 可见且点 `×` 关闭不建目录。棘轮预算进一步从 **677 收紧到精确 664**。`en.json` 总叶子现为 **3,399**，`webui.*` 叶子 **629**。
### 6.7 最终收尾：C 栏剩余第 6–8 项（2026-12-25 完成并本地 commit，未 push）
- **第 6 项（`check-updates` 首次确认正文）**：`webui.updates.confirmBody` 值改为一句 `First check queries all tracked models on CivitAI (may make many API requests).`（保留首次查询范围与 API 请求量风险事实，去掉重复解释句），`LibraryView.vue` 调用处去掉第 3 参 fallback，内联 fallback 棘轮预算进一步收紧到精确的 **663**。
- **第 7 项（后端 `model file(s)` 错误串）**：`py/services/model_file_service.py` 的 `not_empty` 拒绝错误三种分支全部改为冒号计数格式，1 和任意 N 都语法通顺且无 `(s)`：`Folder still contains model files: {count}; delete or move them first`、`Folder still contains model files: {count} ({excluded_count} of them excluded); delete or move them first`、`Folder still contains model files: {count}, all excluded from the library; un-exclude or delete them first`。保留原测试关心的 `'excluded'` / `'1 of them excluded'` 子串；`test_model_move_handler.py` 的 mock 串同步更新，并在 `test_model_file_service.py` 的四个 `not_empty` 用例里新增 4 条 `"model file(s)" not in result["error"]` 防回潮断言。未改经典侧栏自己的 `sidebar.folderRoot.*` 共享模板键。
- **第 8 项（`lm-t-meta` 10.5px 残留与排序筛选大小写）**：排序与筛选共享 Title Case 标签（`Model types`、`File size` 等）已在第二轮 69 个共享值中句首小写；本轮把 `webui/src` 内 8 个 `.vue` 文件里最后 **19 处** `lm-t-meta`（10.5px，低于 P1-5 的 11px 底线）全部替换为 `lm-t-xs`（11.5px）。目前 `lm-t-meta` 仅剩 `main.css` 里的 CSS 类定义，Vue 模板与渲染 DOM 中为 **0** 使用。
- **验证**：Vue `typecheck` **0 错**、`vitest` 全量 **122 文件 / 1060 测试通过**；后端 pytest `test_model_file_service.py` + `test_model_move_handler.py` + `test_i18n.py` 共 **138 项全部通过**；`npm run build` 重建 `static/webui`（0 个源码比产物新）。沙盒 8210 浏览器实测（已关闭沙盒）：确认框显示新单行正文且 Cancel 在 Check updates 左侧（截图目检通过，点 Cancel 未触发请求），Move 弹窗标签清晰且渲染 DOM 中 `.lm-t-meta` 数量为 **0**。
### 6.8 第三轮路线执行：Theme 收口包与 Settings F09 Stage S1（2026-12-25 完成，本地 commit 未 push）
- **Theme 收口包（commit `41765221` 等本地提交，未 push）**：
  - 修复了预设主题“半接线静默失效”的真实缺口：`theme.ts` 原本就读 `lora_manager_theme_preset` 并写 `<html data-theme-preset>`，但新 UI 样式表没有预设规则（经典 5 套预设 `nord`/`midnight`/`monokai`/`dracula`/`solarized` 只定义了 `--color-*` 等经典变量）。现用脚本解析 `static/css/tokens/colors.css` 各预设的浅/深变体 OKLCH 色值精确转 sRGB hex，生成独立的 `webui/src/styles/theme-presets.css`（`@import` 于 `main.css`），用高优先级 `:root[data-theme='light'|'dark'][data-theme-preset='...']` 选择器映射约 34 个核心 `--lm-*` 表面/线条/文字/accent 变量；生成时程序化校验 accent 与 accent-ink 对比度（全部 ≥4.62）以及 muted 与 surface 对比度（≥4.63）。封面玻璃胶囊等 on-art 变量维持原设计不随预设变化。
  - `ui` store 新增 `setThemePreset`（写 localStorage + 应用属性，切明暗模式保留预设）；新建可复用组件 `ThemePresetPicker.vue`（Default + 5 预设共 6 张色板缩略卡，label 复用已翻译的 `header.theme.default` 等键），同时挂在**顶栏 Theme 下拉**（点击色卡不立即关闭菜单可连续试色）和 **Settings Interface 分区**，刷新后预设保持。顶栏 Theme 下拉宽度调为 `252px`，共享 `header.theme.presets` 英文值改句首小写 `'Theme presets'`（真译文保留）。
  - 浅色模式首轮视觉巡检：Library、Detail Showcase、右键菜单、Settings 在 light 及 Nord/Midnight 预设下均截图目检干净可读；预设矩阵 8/8 通过（含刷新持久化验证）。
- **Settings F09 Stage S1（按用户拍板范围：外壳 + General/Interface/Library 目录 + About）**：
  - **外壳与契约**：960×680（窄屏自适应，`min-[960px]:` 左 190px 竖导航，`<960px` 折叠为横向滚动 pill 条且触控高 ≥40px），左导航**只显示已实装的 4 个分区**（`settings.nav.general` / `interface` / `library` / `about` 已翻译键），绝不放 Organization / ComfyUI Nodes 空占位页签（这两个页签随 S2 加入）。顶栏含跨分区搜索框（匹配 label 与字段 id，下拉结果点击或回车跳分区、聚焦目标控件并短暂 accent 环高亮）、`settings.json` 位置图标按钮（调用已有 `POST /api/lm/settings/open-location`，返回路径时尝试复制到剪贴板）与关闭钮。z-index 提至 `z-[200]` 保证从详情弹窗内打开也在最上层。
  - **草稿与键盘可访问性**：底部 `[Cancel] [Save changes]`（Cancel 左主右）+ 左下 `N unsaved` 计数（`webui.settings.unsavedCount`）；跨分区切页保留草稿；脏草稿按 Cancel、Esc 或点遮罩弹二级放弃确认框（`role="alertdialog"`），二级 Esc 只关确认框、确认放弃则不保存关闭。Tab 焦点陷阱（二级确认打开时陷阱收拢在确认框按钮内）；打开默认聚焦搜索框（深链有 `fieldId` 时聚焦指定字段），关闭焦点归还顶栏齿轮。设置打开期间对话框捕获非输入态 `R/B/D` 及 `Ctrl+A` 不穿透到背景，且 `LibraryView.onGlobalKeydown` 守卫新增 `ui.settingsDialogOpen` 双保险。
  - **General**：Web UI 版本 radio（保留红线入口，仅当 `webui_ui_mode` 真变化时后端写 Cookie 并跳干净 `/loras`；普通字段保存不跳页）；语言下拉（复用 `AVAILABLE_LOCALES`，保存后 `await loadI18n(...)` 响应式热切换不刷新页面）；CivitAI / Hugging Face 密钥写时密码框（不回显明文，`civitai_api_key_set`/`huggingface_api_key_set` 显示已翻译的 `Configured` 徽标，留空绝不放进 POST patch，且绝不把明文密钥写进 `ui.settings` store）；原生 AI provider 区（7 个 preset provider + `custom` 标签复用 `settings.aiProvider.providerOptions.*`，切 provider 预填默认 `llm_api_base` 并拉 `GET /api/lm/llm/models?provider=` 填充 `<input list>` + `<datalist>` 模型建议同时允许手输任意模型名，`llm_api_key` 写时）。label 复用已翻译 `settings.*` 键（10 个对应英文 label 值顺带句首小写，中文真译文保留，经典 2768 JS 测试全过）。
  - **Interface**：主题 Mode 三选（Light/Dark/Auto）与 `ThemePresetPicker` 属于 localStorage 本地即时预览偏好（不进 `settings.json` Save 草稿，不触发 `unsaved`）；服务端草稿字段含 `display_density` 下拉与 `show_quantization_on_card`、`blur_mature_content`、`show_only_sfw` 复选框。保存成功后 `POST /api/lm/settings` 合并更新 store 并尽力调 `fetchSettings` 同步 `llm_configured` 等派生布尔，普通保存直接关弹窗。
  - **Library 与 About**：Library 提供原生 `example_images_path` 输入（mono 路径字、placeholder 复用原键；后端校验不合法时返回具体原因显示在底部常驻可见的 `app-settings-error` 并自动切回 Library 分区）。About 展示 `/api/lm/version-info` 版本号与 5 个 action row：完整经典设置、Help、Doctor、Updates 四个 `<a target="_blank" rel="noopener noreferrer">` Bridge `<a>` 行（脏表单 `Save` 置灰时也完全可点）+ `settings.json` 位置行（mono 显示完整路径并触发打开/复制）。
  - **原生深链打通（消除跳经典弹窗痛点）**：`ui` store 新增 `openSettings(section, fieldId)`（通过递增 `settingsNavRequest.seq` 支持已打开时二次定位）。库内下载示例缺目录提示、`ExampleImportDialog` 的 Open settings、`ModelDetailSheet` 缺目录横幅与导入弹窗按钮全部改为 `ui.openSettings('library', 'example_images_path')`（详情横幅直达后自动落到 Library 分区并聚焦目录输入框）；`App.vue` 中 `AgentEnrichSetupDialog` 的“去配置”CTA 按 F09 定稿改从 `window.open` 经典 URL 切换为 `agentStore.closeSetup()` + `ui.openSettings('general', 'llm_provider')`；顶栏齿轮固定 `ui.openSettings('general')`。
- **顺手修掉的两个真实工程缺陷（均有测试锁死）**：
  1. **后端批量保存部分写入**：`py/routes/handlers/misc_handlers.py` `update_settings` 原本在写入循环里边校验边 `self._settings.set()`，若 payload 前面的键合法、后面的 `example_images_path` 路径校验失败，前面的键已被提前写入。现拆成**先全量预校验、全部通过后再统一写入**两阶段循环（保持原响应 JSON 与状态码不变、保持 Cookie 只在成功后写）。新增后端单测断言混合非法批次 `set_calls == []` 且原始数据不变。
  2. **前端保存后残留假 `1 unsaved`**：浏览器目检截图发现清空目录保存再重开后显示 `1 unsaved`（尽管输入框为空）。根因是脏比较基线 `baseline` 用了非响应式 `let` 变量，`computed(unsavedCount)` 在保存后 `draft` 数值未变时不重新求值，缓存了保存前的 `1`。改为 `ref` 包 `baseline`（赋值 `baseline.value = {...draft}` 必定触发重算），并补防回潮单测。
- **验证与指标**：Vue `typecheck` **0 错**，`vitest` 全量 **124 文件 / 1076 测试全部通过**（新增 `ThemePresetPicker.test.ts` 与 13 项 `AppSettingsDialogS1.test.ts`，更新原弹窗测试与详情深链测试）；按钮顺序护栏 `actionButtonOrderContract` 全过（`Cancel` 在 `Save changes` 前、无 `flex-row-reverse`）。后端 pytest（settings handler、agent enrich settings、settings manager、i18n）**160 项全部通过**（含新增原子拒绝测试）；经典 UI JS 套件 **284 文件 / 2768 测试全部通过**。`static/webui` 已重新构建（0 源码比产物新）。沙盒 8210 浏览器实测：S1 端到端 **10/10 通过**（960×680 尺寸、真后端目录校验拒绝与合法保存持久化、跨分区草稿与二级 Esc、搜索下拉、820px 横向 pill、详情深链定位聚焦在详情上层）+ 清空保存重开零脏徽章复测通过，沙盒设置已恢复原值，沙盒已关闭。3 参内联 fallback 棘轮**维持在 663 未升**；仅新增 **4 个**壳层键（`webui.settings.saveChanges` / `unsavedCount` / `discardTitle` / `discardConfirm`）非英暂为 `[TODO: Translate]` 待翻译批次，未擅自翻译。
### 6.9 Settings S-V2 视觉升级（2026-12-25 设计稿经用户拍板后实装）
- **背景与流程**：S1 上线后用户反馈“有些小、不够好看”，要求先出设计稿。先在画布新页 **「Settings 视觉重设计（提案）」**（`settings-v2`，6 张 1440×900 高保真画板 + 4 张说明便签，`Artifact check` 0 问题）出稿并附尺寸/P1 对照表；用户通过选项**四项全选推荐方案**：① 尺寸 `1160×780` 大弹窗；② 分组卡片 + 左标签右控件双栏对齐；③ 侧栏图标 + 分组小标题 + 底部信息卡；④ 采用迷你窗口主题预览卡 + Bridge 行去掉副文案。随后才按定稿改代码。
- **实装内容与数据/契约保持不变（仍只显示 S1 已实装的 4 个页签，不提前放 S2 空页签）**：
  - **外壳**：弹窗 `960×680 → 1160×780`（圆角 20px、`shadow` 加深、遮罩加 `backdrop-blur-[2px]`、z-index 200）。顶栏 68px 图标砖 + 搜索框 + 文件夹位置钮 + 分隔线 + 关闭钮。
  - **侧栏**：外包 `<aside>`、内层纯 `<nav>`（窄屏 `<nav>` 为横向 row 避免竖排撑高；移动端隐藏分组字与底部卡）。桌面 224px：两组分组小标题（`webui.settings.groupWorkspace` = `Workspace`、`groupLibraryMaintenance` = `Library & maintenance`）+ 4 个带图标按钮（active 左侧 3px accent 竖条 + 软底描边）+ 底部独立卡片（`settings.json` 行点击调 `open-location`、mono 截断路径、`LoRA Manager` 与短版本 `vX.Y.Z` 分离排布不粘连；完整 hash 版本号显示在 About 右上角）。
  - **General**：3 张分组卡（`Interface & language`、`API keys`、`AI provider`），行结构统一为 `label 196px 左列 + 控件自适应右列`（窄屏自动 `flex-wrap`）。版本切换改内嵌分段选择器（保留 `ui-mode-next`/`ui-mode-legacy` testid 与原翻译 label）；原生 select 改 `appearance-none` + 紧贴右侧的 Lucide 箭头（定宽容器对齐）；三个密钥密码框加内嵌眼睛图标切换显隐（仅显隐草稿、绝不预填已存明文）和绿点 `bg-success/12 text-success` Configured 胶囊；AI Provider 4 行（Provider、Model 带 datalist、API key、API base URL）整齐排列，全部一屏装下无需滚动。
  - **Interface**：`ThemePresetPicker` 非 compact 版升级为**迷你窗口预览卡**（顶栏 accent 点 + accent 侧栏选中条 + 卡片矩形 + 右下 accent 按钮胶囊，随当前明暗模式取预设色板色值；compact 版仍用于顶栏 Theme 菜单不变）；Theme Mode 改为 Light / Dark / Auto 3 张带小窗预览的卡（Auto 用左右半屏拼接）；底部“Display density + 3 个开关”排为 **2×2 双列卡片网格**，复选框升级为 `role="switch"` 的 22×38 拨动开关，Interface 整屏同样完整装下不滚动。
  - **Library**：原生 `example_images_path` 卡片改为 42px 高路径框（前置 Folder accent 图标 + 有值时右内嵌清空 × 按钮 `settings-example-path-clear`），后端路径校验失败时输入框 `border-danger` 描边并在底部固定区显示具体错误原因。
  - **About 与 Bridge 减法**：Bridge 行改为单行列表（34px 圆角图标砖 + 标题 + 右侧外链图标），去掉每行重复的“新标签打开”副文案（改放 `<a :title="bridgeNewTabHint">` tooltip）；5 行含 `settings.json` 路径行；**干净状态下 About 底部只渲染右对齐 `Close` 按钮**（`app-settings-close-footer`，不再渲染永远灰死的 Save；若从别的分区带了脏草稿切到 About 则正常显示 Cancel + Save changes）。
  - **底部与规则**：左侧 `N unsaved` 改带琥珀圆点的胶囊字、错误横幅常驻可见，`Cancel` 在左 `Save changes` 在右不变；密钥不回填、不进 store、空输入不进 payload、原子保存与 Cookie 契约全部原样保留。
- **验证**：Vue `typecheck` 0 错，`vitest` 全量 **124 文件 / 1079 测试全部通过**（新增 Switch/眼睛显隐/干净 About 只出 Close/内嵌清空 × 3 组单测，同步更新 Bridge tooltip 断言；按钮顺序护栏全过），3 参棘轮仍锁在 **663**。沙盒 8210 真后端实测 **7/7 通过**（1160×780 尺寸实测、General 与 Interface 卡片完整落在脚栏上方且 `scrollHeight <= clientHeight`、侧栏底部卡与纯 nav 按钮数、浅色 About 单行 Bridge 与 Close-only、真后端保存持久化、820px 横向 pill）。截图目检修掉了切片残留的孤立 `>` 字符与侧栏长 hash 版本粘连。新增 **4 个**分组/卡片小标签键走官方 `sync_translation_keys.py` 留 `[TODO: Translate]` 待翻译批次（连同 S1 的 4 个壳层键共 8 个非英待翻），中文已译键未动。
### 6.10 Settings F09 Stage S2（2026-12-25 完成，本地 commit 未 push）
- **范围与视觉**：沿用 S-V2 已拍板视觉（分组卡、左标签右控件、Switch、单行 Bridge + tooltip、非表单页签干净态只出 `Close`）。左导航按两组分组补齐 F09 六分区 IA：`Workspace`（General、Interface）与 `Library & maintenance`（Library、Organization、ComfyUI Nodes、About）。**ComfyUI Nodes 仅插件模式出现**（`ui.standalone` 为真时页签、对应分区面板、`fieldIndex` 搜索项及深链请求全部屏蔽并回退到 General）；独立模式左导航 5 项，插件模式 6 项，窄屏 `<960px` 横向滚动 pill 自动适配 5–6 项（800px 实测通过）。
- **Library 其余原生项与多根只读表**：
  - 修正 S1 `example_images_path` 的 label：改用真正对应它的已翻译键 `settings.exampleImages.downloadLocation`（`Download location`；S1 误借的 `localRoot` 实为 `example_images_local_root` 的 label，现物归原主）。
  - 新增 5 个原生字段进统一 Save 草稿：`auto_download_example_images` 与 `optimize_example_images` 拨动 Switch；`example_images_open_mode` 下拉（`system` / `clipboard` / `uri_template`，label 复用 `openModeOptions.*`），并严格对齐经典 `updateExampleImagesOpenSettingsVisibility` 的显隐规则：非 `system` 时显示 `example_images_local_root` 文本输入，`uri_template` 时再显示 `example_images_open_uri_template`（mono 输入）。`fieldIndex` 只索引当前可见的条件字段，避免搜索跳转聚焦不存在元素。
  - 模型根只读表：调已有 `fetchLoraRoots()`（`/api/lm/loras/roots`）渲染真实 roots 的 mono 路径列表（截断行带完整路径 `title` 与右侧数量计数），下方放指向经典默认根目录选择器的 Bridge 行（label 用 `settings.sections.folderSettings` = `'Default roots'`，`settings_target=defaultLoraRoot` 不重复标题）。
- **Organization 分区**：
  - **文件名模板摘要卡**：LoRA / Checkpoint / Embedding 三行 mono 模板值（空模板显示 `Keep original` 而非难懂空框），每行右侧配一个小号图标 Bridge `<a>` 直达经典对应 `loraFilenameTemplate` / `checkpointFilenameTemplate` / `embeddingFilenameTemplate` 输入框聚焦编辑。卡头右侧原生按钮（label 复用已翻译的 `webui.folderOps.filenameTemplate.title` = `Filename template · Preview`）启动原生 `FilenameTemplateDialog`：通过新增的 `ui.filenameOrganizerOpen` 在 `App.vue` 根级挂载全库 scope 实例（`folderPaths`/`filePaths` 为空时自动全库 dry-run 预览，绝不直接改名）；为避免弹窗嵌套层级冲突先关闭 Settings 再于 `nextTick` 打开——**若 Settings 有脏草稿则先弹二级放弃确认（确认放弃后才打开，绝不静默丢草稿）**。整理弹窗自身的 `Change in Settings` 按钮已接回 `ui.openSettings('organization')`。
  - **下载路径模板摘要卡**：按与经典一致的默认回退（`{base_model}/{first_tag}`、`{base_model}`、`{first_tag}`）解析 `download_path_templates`（兼容 dict 与 JSON 字符串）显示三类生效模板 mono 摘要，每行右侧 Bridge 直达 `loraTemplatePreset` / `checkpointTemplatePreset` / `embeddingTemplatePreset`。复杂路径模板语法与 preset 编辑保持桥接，不重写一套易错的模板校验器。
  - **自动整理轻量原生项与规则 Bridge**：原生 `unsorted_fallback_enabled` Switch + `unsorted_fallback_folder` 输入（未开启时输入框禁用），保存只提交变化的键；下方 3 个 Bridge 行分别用 `settings_target=autoOrganizeExclusions`、`loraPriorityTagsInput`、`downloadSkipBaseModelsToggle` 精准跳到对应经典控件。所有 `settings_target` 均满足经典的 `^[A-Za-z][A-Za-z0-9_-]{0,80}$` 正则并在经典模板/宏中存在对应 DOM id，`ui=legacy` 单次桥接不改 `lm_ui_next` cookie 且完整保留查询参数（已在浏览器新标签实测验证）。
- **ComfyUI Nodes 分区（仅插件模式）**：经典此区本身就不是后端表单，而是调 ComfyUI 前端节点设置。新增 TypeScript 桥接模块 `webui/src/lib/comfySettingsNavigation.ts`（移植经典 `comfySettingsNavigation.js` 的同源 `opener` 消息 → `BroadcastChannel` 现有 ComfyUI 标签页发现（含正确 `targetTabId`）→ `lm_open_settings=1` 新标签打开三段协议），在分区卡中提供原生 `Open ComfyUI settings` 按钮并在旁边用真实状态胶囊显示已翻译的成功/失败反馈（`openSucceeded` / `openFailed`）；下方 `Send to Workflow` 卡提供 `sendToWorkflowExcludedClasses` 与 `sendToWorkflowExcludedTitles` 两个 Bridge 行。
- **i18n 与验证指标**：
  - S2 复用了大量已翻译 `settings.*` label，仅新增 **1 个**壳层键 `webui.settings.keepOriginal`（非英 `[TODO: Translate]` 待翻译批次）；12 个共享英文 label 值句首小写（经脚本校验测试零硬编码断言，`sync_translation_keys.py` 后中文真译文原样保留）。
  - Vue `typecheck` **0 错**；`vitest` 全量 **126 文件 / 1090 测试全部通过**（新增 `AppSettingsDialogS2.test.ts` 9 项场景测试与 `comfySettingsNavigation.test.ts` 2 项协议测试，更新 S1 导航测试）；按钮顺序护栏全过，3 参内联 fallback 棘轮仍锁 **663**。经典 UI JS 套件 **284 文件 / 2768 测试全部通过**。
  - 沙盒 8210 浏览器 E2E **9/9 通过**（独立模式 5 页签与模拟插件模式 6 页签、`uri_template` 条件输入显隐、Switch 真后端保存持久化、真实模型根只读表、Bridge 真实新标签 URL 捕获验证 `ui=legacy` + `open=settings` + `settings_target` 透传、原生整理预览弹窗接力在顶层运行、800px 五 pill、ComfyUI Nodes 原生打开协议与反馈胶囊），整理预览只跑 dry-run 未做任何文件重命名，沙盒配置已恢复、沙盒已关闭。
### 6.11 Interface 主题收敛（方案 A 色球胶囊行）实装（2026-12-25，本地 commit 未 push）
- **起因与定稿**：用户看 S-V2 后指出 Appearance 与 Theme 区（3 张模式大预览卡 + 6 张迷你窗口大色卡，约 430px）过于喧宾夺主、挤压真正的界面显示设置，且干净态 `Save changes` 实心亮 accent 色块过大。先出 3 个收敛方案画稿（画布专页 `interface-compact`：A 色球胶囊行、B 三段式色票色带、C 下拉+Popover，均不带跳旧 UI 桥接元素），用户拍板选 **方案 A**。
- **实装细节**：
  - `ThemePresetPicker.vue` 非紧凑版（仅 Settings Interface 用）改为**单行 6 枚色球胶囊**（`grid-cols-6 gap-2`，窄容器 `<860px` 自动 3 列）：左为 22px 双色球（预设 `ground` 圆底 + 2px `surface` 描边 + 右下角 10px `accent` 小圆点），右为预设名（12.5px），选中仅 `border-accent-border bg-accent-soft` + accent 字色与小勾，去掉大卡片、预览插画与厚重外发光环。顶栏 Theme 菜单的 compact 色卡完全未动。
  - `Interface` 的 Appearance 改为同一分组卡第一行的内联分段器（Sun/Moon/Monitor 小图标 + `Light / Dark / Auto` 文案，`data-testid="settings-theme-{light,dark,auto}"` 与 `aria-pressed` 契约不变，明暗本地即时预览不改服务端脏草稿）；第二行为 6 枚预设色球胶囊。整张主题卡高度实测 **<170px**（原主题+外观两大块约 430px，缩约三分之二），Interface 整页在脚栏上方完整装下无滚动。
  - 下方新增原生 `Display & content` 3×2 网格卡：原有 `Display density` 紧凑下拉 + 4 个原开关（量化角标、NSFW 模糊、仅 SFW），并利用腾出的空间原生补齐两个 `ModelCard.vue` 真实读取的开关字段 **`autoplay_video_previews`**（label 复用已翻译键 `settings.videoSettings.autoplayVideoPreviews`，句首小写为 `'Autoplay video thumbnails'`）与 **`card_preview_cycle`**（label 复用 `settings.cardPreview.cycleOnHover`，句首小写为 `'Cycle example images on hover'`），一并接入统一 Save 草稿、搜索索引与脏计数。
  - **干净态 `Save changes` 去亮紫**：未修改（或保存中）时用中性 `bg-surface-2 text-muted border-line` 弱对比灰底灰字；仅当 `isDirty` 时点亮 `bg-accent text-accent-ink` 实心主按钮。按钮 DOM 次序仍是 `Cancel` 左 `Save changes` 右。
- **i18n 纪律**：本轮**零新增键**，只把上述 2 个共享英文 label 在 `en.json` 原地句首小写（测试引用 0 处），**未运行 `sync_translation_keys.py`**，**所有非英 locale 文件零改动**（验证 `git status locales/` 仅 `en.json`）；3 参 fallback 棘轮仍锁 **663**。
- **验证**：`typecheck` 0 错，Vue 全量 **126 文件 / 1092 测试全部通过**（新增 Option A 布局与新开关保存、干净/脏态按钮样式 2 组测试，原主题测试与色卡测试原样通过）；经典 UI 套件 **284 文件 / 2768 测试通过**。沙盒 8210 浏览器实测 **4/4 通过**（干净 Save 中性灰底、Midnight 深色下 6 色球同一行且主题卡 <170px 整页不滚、点 Nord 切换实时预览并触发草稿后点亮 accent Save、浅色 Default 下显示正常；脏修改经 Cancel + 放弃确认还原，未写沙盒设置；本地主题改动仅在隔离测试浏览器 context 内）。沙盒已关闭，`8201`/`5174` 未动。
### 6.12 Batch 0 + Batch 1A 实装（2026-12-25，本地 commit 未 push）
- **依据与范围**：先产出全原生缺口审计文档 `docs/webui-rewrite/native-merge-audit.md`（commit `f80fa5dd`），用户拍板「本轮范围 A1」与「先做批 0 + 批 1A（无争议高频字段，优先做 Nodes 全原生）」。
- **批 0 小修与死代码清理**：
  - 修正 S2 路径模板摘要回退表 `DEFAULT_PATH_TEMPLATES`：与后端 Python `DEFAULT_DOWNLOAD_PATH_TEMPLATES` 对齐为 `lora` / `checkpoint` / `embedding` 三者均 `'{base_model}/{first_tag}'`（之前误沿用经典 JS 的 `{base_model}` / `{first_tag}`，后端 `get_download_path_template` 未落盘 dict 时实际用 Python 值）。
  - 删除无调用方的死代码 `agentEnrichRunner.ts` 中的 `buildEnrichSettingsBridgeUrl`（跳经典 `llmProvider` 的 URL 构造器）。
  - `FilenameTemplateDialog.vue` 中 `openSettings()` 在无监听父组件时的兜底从 `openLegacy('/loras', { newTab: true })` 改为原生 `uiStore.openSettings('general')`，删除 `openLegacy` 引用；同步更新 `FilenameTemplateDialog.test.ts`（无监听时打开原生 Settings 且不跳经典；有监听时仅 emit 且不重复弹原生 Settings）。
- **General 新增原生字段（全部进统一草稿与原子 Save，搜索索引只索引当前可见条件项）**：
  - `Interface & language` 卡新增 `CivitAI host` 下拉（`civitai_host`：`civitai.com`/`civitai.red`，复用 `settings.civitaiHost.*` 已翻译 label）。
  - 新增 **`Downloads` 卡**：`download_backend` 下拉（`python`/`aria2`），`draft.download_backend === 'aria2'` 时展开 `aria2c_path` mono 路径输入。
  - 新增 **`Proxy` 卡**（未开启时收起为一行 Switch，无多余卡头高度）：`proxy_enabled` Switch 开启后展开 `proxy_type`（HTTP/HTTPS/SOCKS4/SOCKS5）、`proxy_host`、`proxy_port`（`w-[160px]` 紧凑框）、`proxy_username` 与只写 `proxy_password`（眼睛显隐切换 + `proxy_password_set` 绿点 Configured 胶囊 + **`Clear saved` 按钮**）。`proxy_password` 不进自动 `SECRET_FIELDS` 循环：单独跟踪草稿与 `proxyPasswordCleared` 标志——非空发送原密码，点 `Clear saved` 时显示琥珀提示并在保存时发送后端专用哨兵 **`'__DELETE__'`**；保存后本地同步 `proxy_password_set`。后端 `set()` 保存即调 `downloader.refresh_session()` 实时生效，无需重启。
  - 新增 **`Backups` 卡**：`backup_auto_enabled` Switch、`backup_retention_count`（`type="number"`，注意 Vue `type="number"` 的 v-model 会自动转数字，后端 payload 显式 `parseInt` 并用 `Number.isFinite` 判断 clamp `>=1`、**不能用 `||` 假值兜底否则把合法的 `0` 变默认值 `5`**——这是新单测抓到的真 bug 并已修；脏比较也按 `Number()` 数值比较避免字符串 `'1'` 对数字 `1` 误判脏）；展示真实快照数（`GET /api/lm/backup/status`）；三个动作走新建的 `webui/src/api/maintenance.ts`（复用现有后端 API、不动 Python 代码）：`Export backup`（`POST /api/lm/backup/export` 拿 blob 按 `Content-Disposition` 文件名触发浏览器下载）、`Import backup`（选 `.zip` 文件后弹二级确认框：**Cancel 左 Confirm 右、琥珀框明确警告覆盖范围与恢复后需重启服务并刷新页面**；确认后 raw `application/zip` 上传 `POST /api/lm/backup/import`；Esc 与 Tab 陷阱优先级都高于底层 Settings，取消不发任何请求）、打开备份目录图标钮（`POST /api/lm/backup/open-location`）。内联反馈用绿/红字显示成功或错误信息。
- **ComfyUI Nodes 分区全原生零 Bridge**：原 Send to Workflow 下两个跳经典 Bridge `<a>` 替换为两个原生多行 `textarea`（`s2w_node_classes` / `s2w_title_patterns` 草稿 ref，支持换行或逗号分隔）。保存时**合并成单个真实后端键 `send_to_workflow_exclusions = { node_classes: [...], title_patterns: [...] }` 整体提交**（绝不把伪键名发给接受任意键的通用 POST，绝不只传一半导致另一数组被清空），`baselineS2W` 单独做基准比较。完成后 Nodes 面板 `<a>` 跳经典链接数为 **0**，footer 因含表单字段恢复正常 `Cancel` + 柔和干净态 `Save changes`。Settings 内跳经典 `<a>` 元素总数由 **16 降至 14**。
- **i18n 纪律**：复用已有翻译键覆盖绝大部分 label；仅新增 **4 个**英文壳层键到 `locales/en.json`（`clearSaved`、`proxyPwdWillClear`、`backupImportRestartNote`、`backupRestoredRestart`，均 2 参 `t`），另把 5 个 proxy `settings.proxySettings.*` 共享 label 值句首小写（替换前均验证测试 0 引用）。**未运行 `sync_translation_keys.py`，所有非英 locale 文件零改动**；3 参棘轮维持 **663**。
- **验证**：Vue `typecheck` 0 错，全量 `vitest` **128 文件 / 1103 测试全部通过**（新增 `AppSettingsDialogBatch1A.test.ts` 8 项场景测试与 `maintenance.test.ts` 3 项 API 测试，更新 S2 Nodes 与 FilenameTemplateDialog 测试，按钮顺序护栏全过）；经典 JS 套件 **284 文件 / 2768 测试全部通过**；后端 Python 零改动。沙盒 8210 真后端浏览器 E2E **6/6 通过**（CivitAI host 下拉、代理密码真实写入后 `proxy_password_set=true` 且 API 不回明文、`Clear saved` 真实发 `__DELETE__` 后 `proxy_password_set=false`、点击 Export 在浏览器捕获到真实非空 `.zip` 下载、Import 选文件后 Cancel 关闭且零 `/backup/import` 请求、模拟插件模式 Nodes 面板 `<a>` 数量为 0 且 S2W 真写后端无伪键名）。测试后已恢复沙盒原代理与 S2W 设置（经 GET 复核确认），沙盒已关闭，`8201`/`5174` 未动。
### 6.13 Library 页头精简（方案 H-A）与主题色票结论的画布引用（2026-12-25，本地 commit 未 push）
- **画布来源**：Open Artifacts 画布 **LoRA Manager WebUI 重设计 · 工作台方案**（artifact id `art_0mxy23euha0e51f0c5c61ffea`，本地 daemon 链接 <http://127.0.0.1:4800/a/art_0mxy23euha0e51f0c5c61ffea>）：
  - Library 页头：新页 **「Library 页头精简提案」**（`page` id：`library-header`，链接 <http://127.0.0.1:4800/a/art_0mxy23euha0e51f0c5c61ffea#page=library-header>），含现状对照 `LibraryHeaderNow.dc.html`、入选方案 `LibraryHeaderHA.dc.html`（H-A 单行全合一，画布标题与便签已标注“已拍板实装”）及 `LibraryHeaderHAStates.dc.html` 四状态稿（其余候选 H-B/H-C 画板仍留页内供对比参考）。
  - 主题预设色票：§6.11 后用户复审决定**维持现行方案 A 色球不改代码**；画布 **`interface-compact`** 页已移除方案 B、C 及后续试画的替代色票 A1–A3 画板（及对应便签），仅保留现行方案 `InterfaceCompactA.dc.html`（页名已改为「Interface 主题预设（维持现行方案 A）」，链接 <http://127.0.0.1:4800/a/art_0mxy23euha0e51f0c5c61ffea#page=interface-compact>）。
- **已落地代码与画稿的增量差异（实现为准）**：
  - 提交 `5cb2bc15`：删除左下角 `folder-status-card` 状态卡（弹层 Rescan/Duplicates/Excluded 与页头 Refresh 和 `⋯` 菜单完全重复）；搜索快捷键键帽去掉 `w-[42px]` 定宽改自适应 `px-1.5`，文案改 `Ctrl+F`（Mac `⌘F`）。
  - 提交 `d891d435` + `8710d8f1`：按 H-A 将 27px H1 与面包屑合并为单行位置栏，随后按用户要求**去掉面包屑后的 `N models` 与 `xxx GB`**（LibraryView 不再请求 `collection-overview`）；Excluded 模式复用同一行容器。
  - 提交 `d76f8a19`：位置栏改为 **sticky**（`top:0`，实色 `var(--lm-ground)` 全宽遮罩，实际吸顶高 49px；`selection.bulkMode` 与视口 `≤1280px` 退出吸顶）；filter chips 不吸顶，有窄化筛选时面包屑后显示紫色小圆点提示；进度条并入栏底且**首次冷加载不显示**（骨架承担首屏反馈），轨道两端与内容网格严格对齐；删除 `App.vue` 写死 `top-[104px]` 的左缘悬浮恢复 `>` 浮标，统一为栏内 28×28 无边框 `PanelLeft` 恢复按钮。验证：webui `vitest` **133 文件 / 1144 测试通过**，构建与沙盒 Chrome 滚动/收起侧栏实测通过。

### 6.14 i18n 翻译补全（2026-12-27，合入 main 前收口）
- **范围**：`locales/en.json` 中 `webui.*` 以及为 Studio Console 新增/改写的旧命名空间键共新增 1,076 条（`webui.*` 1,020 条 + `sidebar.*` 22、`header.*` 19、`modals.*` 6、`common.*` 5、`toast.*` 2、`uiHelpers.*` 1、`settings.*` 1）。此前 `webui.support.note` 已有真译文，剩余 **1,075 条**在 8 个维护语种（`zh-CN`、`zh-TW`、`ja`、`ko`、`fr`、`de`、`es`、`ru`）中均为 `[TODO: Translate]` 占位。
- **结果**：8 个维护语种各补全 1,075 条翻译（合计 **8,600 条**，均按 `docs/i18n-translation-guidelines.md` 的 R1–R9、术语表与各语种既有译文风格；占位符、`<lora:>` 等字面语法、禁用字符列表、主题预设名与品牌/模型类型名保持原样）。8 个维护语种 locale 的 `[TODO: Translate]` 计数归零；`he` / `ar` 为社区维护语种，按约定不代为翻译，仍保留占位并在运行时回退英文。
- **同步规则澄清**：原 §1.2 中“过渡期不运行 `scripts/sync_translation_keys.py`、非英 locale 零改动”是 agent 的误读；本意是**照常同步但只生成 `[TODO: Translate]` 占位、不补非英翻译**，让新键满足全 locale key 集合一致校验并可由英文 fallback 正常显示。§1.2 已改写澄清。
- **验证**：`locales/{zh-CN,zh-TW,ja,ko,fr,de,es,ru}.json` 每个文件精确 1,075 行值替换（diff 仅值，不改键结构/缩进）；占位符逐个与 `en.json` 比对一致；`pytest tests/i18n` **59/59 通过**；`python scripts/sync_translation_keys.py --dry-run` 无待同步项；`grep -c "TODO: Translate"` 维护语种全部为 0。
