# WebUI Rewrite 设计定稿 v1（问题识别 · 对齐 · 补全）

> 状态：**用户已于 2026-12-23 确认定稿**，后续修订（F08、F09 与文末 2026-12-25 后验决策）同样为用户确认的定稿基准。
>
> 唯一实现基准：Open Artifacts 画布 **LoRA Manager WebUI 重设计 · 工作台方案** → 新增页面 **「设计定稿 v1」**（`page` id：`final`）。
> 原「界面设计」（画板 01–29）、「设计系统」（System）与「实现路线」页原样保留，供并排对照与 History 追溯。
> 凡原画板与本文件 / F00–F09 画板冲突，以 **F00–F09 + 本文件** 为准；其中 **文末「补充定稿 F09」与「后验决策补记（2026-12-25）」优先级最高**（含用户锁定的右键菜单与新旧 UI 切换红线，覆盖本文早期段落中关于卡片 `Edit metadata…` 入口的提议）。
>
> **【2026-12-25 文案与层级最高基准】**：界面文案、信息层级、视觉节奏与 i18n 纪律以 **[design-principles.md](./design-principles.md)** 及画布新页 **「设计铁律与减法重设计」**（`page` id：`principles`，画板 `P1` / `F10` / `F11`）为最高优先级（次于用户锁定红线，高于 F00–F09 与本文早期段落的界面文案规定）。本文记录的历史问题清单中，部分项后续已修好（销项见 `design-principles.md` §4.A）。

- 画布链接：<http://127.0.0.1:4800/a/art_0mxy23euha0e51f0c5c61ffea>
- 定稿画板：
  - `F00` `FinalTokens.dc.html`：设计基准 Token、字号、色彩、控件、CJK 与键盘/触屏契约
  - `F01` `FinalDetailOverview.dc.html`：【局部已过时，画布标题已标注】现行已验收 Overview 以 Overview 内联编辑版与 `design-qa.md` 为准（1264×884、3 行 context 表、无 `The look`/`Edit metadata` 文字钮；6 格网格与双列 Trigger/Usage 不再作为定稿）
  - `F02` `FinalDetailVersions.dc.html`：Model Detail Versions Tab 定稿（统一工具条、默认 Same base、48×60 竖图、Download+N files、按钮在右列）
  - `F03` `FinalVersionStates.dc.html`：Versions 状态补全（行内进度/错误、骨架/空态、多选模式、Ignore 开启态、VLM 横幅位置）
  - `F04` `FinalEditMetadata.dc.html`：【已作废，仅历史参考】2026-12-25 已撤销，元数据编辑采用 Overview 字段级内联编辑器（画布板内已加撤销横幅）
  - `F05` `FinalBulkCards.dc.html`：顶部吸附批量命令条 + 共享批量菜单（含 Favorite、Copy all syntax 一级项）+ 4 图标卡片 + 触屏单 `…` 按钮
  - `F06` `FinalFilterInspector.dc.html`：352px Filter Inspector 定稿（三态 `✓/−` 标记、`2+ · 1−`、中性 Any/All、分隔线、预设规则、`Show N results →`）
  - `F07` `FinalRules.dc.html`：其余画板（菜单、Dry-run、弹窗浮层、下载、任务/状态、Excluded/Duplicates/移动端）的统一修正契约
  - `F08` `FinalAutoOrganize.dc.html`：Auto-organize 预览定稿（无 DRY RUN 术语、三列对照）
  - `F09` `FinalSettings.dc.html`：Settings 信息架构、原生 Tier A 与经典桥接 Tier B 边界、Save/外链分离与密钥契约

## 0. 范围说明与原则

- **不复刻旧 UI**：旧 UI 仅作为功能与数据语义的参考基准（旧 UI 有而重写漏掉的能力需补齐或明确决策替代）。视觉与交互以 Studio Console 设计语言为基础，追求专业、克制、信息层级清晰。
- **区分三类偏离**：
  1. **实现偏离了良好设计**：实现未按原画板合理的结构做（含自行替换主按钮、漏掉主 CTA/Delete、改变行布局、引入画板外噪声按钮等）→ 修改实现回归定稿。
  2. **画板本身错误、不完整或互相矛盾**：缩放画稿微字号、错误后端契约假设、缺真实交互状态、不同画板画同一组件不一致 → 在定稿 F00–F07 中修正/补全，不盲目按原画板像素实现。
  3. **用户已批准的历史校准（实现是对的，画板过时）**：不回退实现，改定稿记录。

### 已批准的历史校准（保留实现，不回退）
- `404d0c8e`：卡片标题/标签/meta 可读性提升、宽屏 6/7 列与 `display_density`（`default/medium/compact`）列数规则。定稿仅收敛过度字号升档（避免 1600px 后字号无界放大），保留密度与宽屏多列能力。
- `62a6b3850`：卡片标题短底部渐变（≤38%）+ 双层 `text-shadow`（替代原画板 78% 深遮罩）。
- `44643895`：图外 `BASE · VERSION · SIZE` 三固定轨道（SIZE 固定右侧不被省略）、去掉卡片底部多余 icon 按钮。
- `5893afc3`：删除确认弹窗复用已翻译的 `modals.*` 文案键 + Undo toast 倒计时与进度条（因此删除确认文案不采用画板 20 的英文硬编码标题）。
- `5b5fc929` / `73ac29b4`：移除卡片 hover 中的 Edit Metadata 铅笔；移除底部悬浮 BulkActionBar（替代设计见 F05）。
- 原生已实现并超出原画板的合理功能保留并写入定稿：Versions 行内下载进度与 EA 解锁/重试、Versions 多选批量下载、Import 队列错误重试/跳过提示、Stage `Fit/Fill` 与全屏 Lightbox（需降噪收纳）。

---

## 1. 问题识别（实现 vs 设计稿 vs 真实正确性）

### 1.1 Model Detail — Versions Tab（用户点名，画板 26 vs `RichVersionsPanel.vue`）

**实现偏离设计：**
- **工具条结构完全不同**：画板 26 是一根统一的凹陷工具条（左：`Ignore updates` **滑动开关** + 竖分隔 + `Same base|All` 分段控件；右：单个 accent 描边 `View local versions`）。实现 [RichVersionsPanel.vue:294-362](../webui/src/features/detail/components/RichVersionsPanel.vue#L294) 把 `Same base|All` 散在最左，右侧摆了 **4 个同权重描边按钮**（`Select versions`、`View local versions`、`Ignore model` 文字按钮而非开关、`Refresh`），折行后视觉噪声很大。
- **默认筛选与过滤不一致**：实现 `filterMode` 默认 `'all'`（`RichVersionsPanel.vue:46`），画板默认高亮 `Same base`；经典 `ModelVersionsTab.js` 默认读 `version_grouping`（默认 `same_base`）。`filterRichVersions`（`updateChecks.ts:40-41`）用 `===` 严格比较 `baseModel`，未像经典那样 trim + 忽略大小写。
- **行内几何错位**：画板缩略图为 **48×60 竖图**、操作按钮在**右列文字下方与标题左对齐**；实现缩略图为 `size-12`（48×48 **正方形**裁掉竖图头身），操作按钮放在**缩略图下方整行**（`pt-2`）导致按钮从缩略图左边缘起排、行高虚增。标题用未声明 token 的 `text-sm`（14px），meta 用 `text-xs`（12px sans），而画板层次是紧凑标题 + mono 参数行（定稿取标题 13px、meta mono 11px）。
- **多文件版本丢失主 `Download` 按钮**：`versionDownloadMode`（`inlineVersionDownloads.ts:42-46`）对 `fileCount > 1` 一律返回 `'files'`，模板里用 `v-else-if` 使多文件版本**只显示 `3 files` 而隐藏主 `Download`**。画板 26 第 1 行和经典行为都是主 `↓ Download`（直接下主权重文件）+ 次 `3 files`（进 Wizard 选文件）**并存**。
- **On-site-only 行状态错误**：画板为灰 `On-site only` 徽章 + **禁用的 `Download`** + `View on CivitAI ↗`（禁用态说明原因）；实现直接隐藏 Download，只给 `Open on CivitAI` + `Ignore version`（`version-ignore` 按钮无行条件过滤，在所有行都渲染；且选择多选模式下 `Delete`/`Ignore` 仍显示在勾选框旁，定稿已要求多选模式隐藏它们）。
- **徽章与文字细节**：`richVersionBadges`（`updateChecks.ts:44-53`）标签全部写死英文未走 `t()`；已在库版本仍叠加 `Early Access` 徽章；`free` 徽章在 `badgeClass` 里落到 `default` 灰色（应为绿色成功）；`On-site` 与画板 `On-site only` 不一致；缺经典已有的 EA 倒计时（`earlyAccessEndsAt` 数据已返回但 UI 未用）；非 EA 付费版本不显示 Buzz 价格；Current 徽章应为实心钴蓝。
- **按钮对比度 Bug**：`Download` 与 `Download selected` 用 `bg-accent` + **`text-white`**（Dark `#95B3FF` 浅蓝底配白字对比度严重不足），应用 `text-accent-ink`（`#081020`）。`Delete` 用中性灰边框而非 `btn-d` 红软底。
- **VLM（View local versions）耦合问题**：VLM chip 永远在 `All versions:` 文案上，且 `vlmBaseModel` 只看全局 `version_grouping` 而不看 Versions 面板当前的 `Same base|All` 选择（经典按面板当前过滤传入）；VLM chip 清除按钮 `aria-label` 误写为 `Clear search`（[LibraryView.vue:2895]）。定稿明确 VLM chip 放在**返回网格后的活动筛选标签条**（画板 26 画在 Showcase 下方属于示意图，不进详情左栏）。
- **画板 26 自身问题（已在 F02/F03 修正）**：
  - 画板 26 把 Sheet 画成了 `1020px` 宽、左 Showcase 392px（38.4%），而画板 03 是 `1264×828`、左 580px（45.9%）——切换 Tab 会导致 Sheet 变窄跳动。定稿统一 **所有 Tab 共用 `1264×828` Shell + 580px 固定左 Showcase**。
  - 画板 26 缺多选模式、行内下载进度/错误、骨架屏、空筛选态、加载错误重试态——定稿 `F03` 已全部补齐。

### 1.2 Model Detail — Shell 与 Overview / Showcase / Examples（画板 03/11/12/14/15）

- **Focus Sheet 尺寸**：System 与画板 03 均明确为 **`1264×828`**（1440 视口左右留 88px、上下 36px，圆角 20）；实现 [ModelDetailSheet.vue:2136](../webui/src/features/detail/ModelDetailSheet.vue#L2136) 是 `w-[min(1400px,...)] h-[min(880px,...)]`（几乎铺满屏幕，留 24px 边），失去 Focus Sheet 悬浮层级。定稿 F01 回归 `min(1264px, calc(100vw-64px))` × `min(828px, calc(100vh-64px))`。
- **主操作栏错配（重大功能缺失）**：画板 03 主按钮是实心钴蓝 **`Send to ComfyUI`**、次按钮 `View on CivitAI`、星、复制 icon、编辑 icon，最右 **`Delete` 危险图标钮**。实现把 **`Copy LoRA syntax`** 做成了唯一主色 CTA，**完全没有模型 Send to ComfyUI 按钮**（只有 Lightbox 里的发图片按钮），也**完全没有 Delete 模型按钮**（`…` 菜单里只有 Copy path / Copy file name / Copy SHA256 三项）。Tags 行也漏了画板 03 的 **`+ Add tag`**。定稿 F01 全部恢复并保留清晰的 `Edit metadata` 文字按钮（因卡片铅笔已移除，详情页入口要醒目）。~~同时右键菜单补充 `Edit metadata…` 入口~~ **【已作废，见文末 2026-12-25 后验决策：卡片右键明确不加 `Edit metadata…`，编辑统一走详情 Overview 字段级内联编辑器】。**
  - *【2026-12-25 后续更正】`Send to ComfyUI`、收藏、许可证、Delete、Tags `+ Add tag` 已落地；`Edit metadata` 文字按钮已改为标题/各字段旁 Pencil 就地编辑（见上行后验决策），头部不再放 `Copy syntax` 与 `More` 按钮。*
- **Showcase Preview 重复卡片**：画板核心规则「Preview 是一种角色，同一来源只出现一次」。实现 `showcaseItems` 把 Preview 和全部示例直接拼接，若 Preview 引用 Example 01，胶片带前两张是同一张图（实测截图已复现：首格 ★ 与第二格 `01` 完全重复，计数也变成 `11`）。定稿按 `previewSourceExample` 去重胶片带、Stage 计数仍基于真实示例数（或 Preview 角色单独映射并明确计数口径，实现时按 `10 examples` 计数不膨胀）。
- **Stage 与胶片带形状**：默认 `stageFit` 实现为 `fit`（留模糊灰边）而画板默认 `cover`（可保留 Fit/Fill 切换但默认 cover）；Stage 左上徽章实现为圆角胶囊 `★ PREVIEW`，画板是 `r7` 矩形 + 眼睛图标 + `Preview`；胶片带实现是 `76×54` 横图（还加了左下序号角标），画板是 **`64×64` 方图** r10、激活 2px 蓝边 + 光晕、角标圆形蓝底星、`+` 虚线方块内只有加号无 `ADD` 文字。定稿 F01 对齐。
- **Overview 文件元数据网格出现空格**：实现 2 列网格放了 **7 个格子**（多塞了一个 `Model ID`），右下角第 8 格为空缺色块（实测截图可见灰色空格）；且 Version ID 在网格和底部 footer 重复出现。~~定稿 F01 网格严格 **6 格**~~ **【已被已验收 Overview 取代】**：现行为一张 context 面板内的 **3 行 hairline 字段**（File name 去扩展名 + Size / Location / Base model）+ 底部扁平 SHA256/AutoV3/Model ID/Version ID 脚条，不再用 6 格灰盒或 Quantization 格（定量与出处见 `design-qa.md`）。
- **Overview 缺 Notes、Usage tips 不可交互**：画板 03 有独立 `Notes` 卡（实现只在抽屉里有，Overview 完全没有）和带 `+` 的 Usage tips 区；实现 Overview 的 Usage tips 只是死文本（空态只显示 `No usage tips saved`）。定稿 F01 在 Overview 补回 Notes（支持就地编辑保存 `notes`）和 Usage tips 预设添加入口。
- **Examples Tab 网格**：画板 12 是 **3 列正方形（1:1）**卡片；实现 [ModelDetailSheet.vue:3497+] 是 2 列 `aspect-[3/4]` 大竖卡；来源徽章 `CIVITAI/CUSTOM` 位置、`Import examples` 放在 Tab 栏右侧等也与画板不符（实现放在内容区右上）。
- **示例与导入入口问题**：
  - 点击 `Open Settings`（示例目录未配置的拦截框）目前调 `openLegacy('/loras', { newTab: true })` 在**新浏览器标签打开普通库首页**而不是设置弹窗（`ModelDetailSheet.vue:1396-1399`）；画板 15 要求的导入按钮未配置目录时的禁用+提示也未实现。
  - 导入队列实现缺画板 13 的图片尺寸信息（或者定稿舍弃尺寸标注——定稿建议轻量读取 `objectURL` 尺寸显示，或明确保留 `ext · size` 并在画板补全上传中/失败/重试/跳过格式状态）。

### 1.3 Filter Inspector、Library 工具栏与移动端（画板 02/17/18/08/17）

- **网格被停靠筛选面板挤压**：`.library-grid` 用**视口媒体查询**算列数，而 Inspector 占掉 352px。实测 1440 视口同时开 232 侧栏 + 352 筛选面板后网格容器只有约 790px 宽，却仍排 **5 列 145px** 小卡（1280 视口时甚至 **5 列 113px**）；画板 02 明确画了 Inspector 停靠时 **4 列**。定稿改为**按网格容器宽度算列数**，低于阈值时 Inspector 改为带遮罩的浮层抽屉。
- **Inspector 浮层缺遮罩**：`<1024px` 时 `max-lg:fixed inset-y-0` 覆盖顶栏且无 backdrop，可误点背后卡片、点外部关不掉。
- **FilterInspector 视觉与交互细节**（已纳入 F06）：
  - 三态只靠颜色区分（违反 Board 10/18 的“不只靠颜色”）：缺 `✓`/`−` 标记、缺 `aria-pressed`、chip 无 tooltip（locale 里已有 `tagLogicAny`/`tagLogicAll` 和各 License `*Tooltip` 已翻译键未接线）。
  - 标签计数写成 **`0/0`**（无单位难懂，用户截图中已困惑），画板 18 是 `2+ · 1−`。
  - `Any|All` 分段控件用了蓝色 accent 激活填充（画板为中性石墨轨道，遵循 One accent per view）；chip 内计数没用 mono（System 规定计数用 mono）；未选中 chip 文字过亮几乎白，include chip 文字应为冰白 `#DCE8FF`。
  - 区块之间无 1px 分隔线、标题全大写带 `tracking-wide`（中文「标签」「基础模型」被加字距）；`More permissions` 掉到第二行且无 Chevron；预设 `+ Save current` 位置三套不一、删除确认态只显示一个歧义的 `!`；底部按钮是 `Done` 而非 `Show {total} results →`；搜索框无放大镜、缺 `noTagMatches` / `noBaseModelMatches` 空结果提示。
- **活动筛选 chips**：`Type: locon` 原始枚举值、`License: noCredit` 原始驼峰键直接上界面；`Search`/`Type` 等 chip 缺 include 蓝调；`Clear all` 漏清 `recursive` 导致 `Direct files only` chip 清不掉；所有 chip 关闭按钮 `aria-label="Clear search"` 误标；`Clear all` 位置不固定；数量容器固定 `w-[5ch]` 过万溢出。
- **Header 与 Browse 控件**：
  - 标题栏多出一个可见的 `Fetch` 按钮（与 More 菜单里的 Fetch all 重复，画板标题行只有 Refresh / Bulk / Download / More）。
  - Subtype 下拉缺 `All Types` 清除项与菜单头；Updates 按钮缺画板 17 的分段 caret 下拉菜单（内含 Only show updates 和 Check for updates）。
  - 导航在 `≤920px` 直接 `display:none` 且无汉堡菜单（手机用户完全无法去 Recipes/Checkpoints/Stats），`≤620px` 还把品牌名与 Bell 通知都藏了（画板 08 保留品牌与 Bell 并加 44px 汉堡菜单）。
  - 标题行右侧画板的 Settings / Help / Doctor 已由后续决策收敛：**顶栏只保留 Settings 齿轮（打开设置弹窗）**，新旧 UI 切换只在 Settings 内部；Help / Doctor / App Updates 在 Settings 内以经典桥接 action row 提供（详见 F09）。
- **触屏卡片胶囊重叠**：`@media (hover:none)` 强制常驻 4 图标胶囊（115px 宽），在 178px 宽手机卡片上与左上 `LORA + UPDATE` 徽章重叠约 **58px**，按钮热区只有 26px。定稿 F05 改为右上角单个 32px 视觉 / 44px 热区的 `…` 菜单按钮（点击打开与右键相同的上下文菜单）。
- **目录管理（FolderRail）**：新建/重命名在目录存在于多个根下无脑取 `candidates[0]`（可能操作错根目录）；View options 漏 `Show empty folders`（新建空目录刷新即丢，未接 `loras_showEmptyFolders` / `unified-folder-tree`）；与 Board 17 的 `Show empty folders` 缺数据源项对应。

### 1.4 菜单、弹窗与浮层（画板 16/19/20/21/22/23）

- **菜单原语 `AppContextMenu`**：行高 36px（画板 31px，定稿统一 32px）、字号 12.5px（定稿 12px）；`disabledReason` 把整句长句放在右侧导致文字截断，且 `disabled:pointer-events-none` 让 `:title` tooltip 永远不显示；子菜单无 250ms hover 宽限；`title` 头部渲染为全大写蓝色 mono。
- **批量菜单 `Copy all syntax` 在 standalone 下不可达**：它被塞进 `Send to workflow` 子菜单（`bulkActions.ts:44-49`），而 `Send` 父项在 standalone 下 `disabled` 导致子菜单打不开（画板把 Copy all syntax 作为独立一级项正是为了降级兜底）。已在 F05 改为一级项。共享菜单还缺 `Download examples` 的 `Force` 入口；`Clear selection` 与红色 `Delete` 在同一组无分隔线。
- **全局菜单缺失**：网格空白处右键没有 `preventDefault()`，直接弹浏览器菜单（画板 16 专门设计了 Global menu）。
- **Link / Node / Quant / Rating 浮层**：`RatingPopover` 5 个按钮因 `basis-16` 在 248px 宽度里折成 **3+2 两行**（定稿改 5 等分网格单行）；`QuantizationPopover` Save 用 `bg-accent text-white`，Manual 提示颜色不对，画板预设漏 `Q6_K`（实现有 Q6_K 是对的，画板补上）；`NodeSelectorPopover` 把节点信息挤在一行且**从不显示 `comfyClass`**（画板是色条 + 双行结构），底按钮无数量；`LinkSourceDialog` 只在提交时解析 URL（无输入时实时 `Parsed` 提示）、平台列表硬编码且不请求 `/model-sources`、允许任意 http(s) URL 到后端才 400。
- **Dry-run 弹窗缺失项**：
  - **严重后端 DTO Bug（AutoOrganize）**：后端 `result.to_dict()` 计数只在 `summary.{total,success,skipped,failures}` 中（`py/services/model_file_service.py:150-160`），而 [AutoOrganizeDialog.vue:49-56](../webui/src/features/library/components/AutoOrganizeDialog.vue#L49) 与 `runApply` 读不存在的顶层 `success_count`/`total`/`failure_count`——**预览汇总永远显示 `0 of 0`，部分应用失败也显示绿色成功并关弹窗**；冲突明细在 `results` 里而 UI 只遍历 `planned_moves`。打开时不自动预览，底部又多一层红色 `Confirm move` 确认横幅。
  - **文件名模板 dry-run 与删除文件夹弹窗完全未实现**（后端接口已有）。画板 23 对 `delete-folder` 的契约还写错了：`not_empty` 只在有模型文件（含隐藏被排除模型）时触发，杂文件会随目录一起删除；**文件夹是 `shutil.rmtree` 永久删除，没有 20s Undo**（画板写“重建目录撤销”是错的）。已在 F07 按后端真实契约定稿。

### 1.5 Token、色彩对比度、任务、下载、Excluded、Duplicates（System 与各画板）

- **色彩/表面 Token 混乱**：Dark `--lm-surface` 实际是 `#0c0f13` 而 System 色卡写 `#11151A`；`#232932` 在 System 标为 elevated 但实现和画板都当强边框用。System 里状态色文字写的 hex（`#45A576`）和实际渲染文字的 hex（`#2f7b54`）不同。定稿 F00 给出 Dark/Light 统一语义色表与状态色前景/软底配对。
- **硬编码暗色专用色导致浅主题不可读**：
  - `text-red-300`（`EditMetadataDrawer.vue` 8 处、`LinkSourceDialog.vue:262`）在浅底 `#fbfaf7` 上对比度约 1.9:1；
  - `text-amber-200` / `text-amber-300`（`LinkSourceDialog.vue:213-215`）在浅底几乎隐形；
  - Dark `--lm-danger: #c98e93` 浅粉背景下用 `bg-danger text-white`（`DuplicatesWorkspace.vue:523,626`）对比度只有约 2.6:1。
- **中文上套 mono + 大写 + 字距**：全项目 71 处 `font-mono uppercase tracking-*`（43 处直接包 `t()`），其中 **14 处现在已经把中文**（`触发词`、`文件名`、`位置`、`基础模型`、`搜索选项` 等）用 JetBrains Mono 加 `0.1em+` 字距渲染；System 明确禁止中文加字距、规定 Mono 只用于机器事实。定稿 F00 给出全局 `:lang()` CSS 兜底 + 区块标题/字段标签改 Inter 的规则。
- **Edit Metadata Drawer（画板 22 本身也需重构）**：实现还额外偏离了画板 22（画板画的是紧凑 chip 流 + 同行输入框，实现改成了每个触发词一整行 3 个箭头按钮；画板 CivitAI 行显示真实 URL，实现却写成静态 `View on CivitAI` 副标题配 Relink 按钮；画板量化与评分并排且标签是干净的 PG/PG13/R/X/XXX，实现堆叠并加 `1 PG / 4 R` 位掩码数字）。更严重的数据丢失 Bug 已在上一轮审计核实：usage_tips 丢 `strength_min/max` 与自定义键、改 Creator 复用旧头像、rename 关闭抽屉丢草稿且文件名写死 `.safetensors`、Save 不 flush 未提交标签/触发词、关闭无确认且脏计数矛盾、保存错误横幅藏在滚动区顶部、44/48 个 key 未翻译、`webui.detail` 里混入 55 个重复点号垃圾键。定稿 `F04` 以专业宽模态重构替代画板 22（保留一次 diff 保存优势，补齐功能与事务契约）。
- **Download Wizard**：步骤流与画板不一致且多出一个纯重复的 `Summary` 步（定稿改为 `URLs → Review & Version → [Files] → Destination`，在 Destination 直接下载）；步骤指示器是纯文字 `1. URL` 而非画板的圆圈步骤条；Destination 缺已选摘要条、与 Move 共用 `FolderTree` 的承诺未实现（画的是 144px 高平铺列表）；确认列表 `jobTargetPreview()` 所有行显示同一个目录路径（按各 job 实际目录解析即可）——**【2026-12-25 用户拍板】预览“只返回目录、不含文件名与扩展名”正是目标行为，不补文件名；且 Use default download path 下 `Model root` 必须始终可选（现行 `:disabled="useDefaultPath"` 限制需放开）**；成功计数用蓝色 `text-accent` 而非绿 `text-success`。
- **Task Dock / Task Center**：`TaskDock.vue` 硬编码英文 `'Resume'/'Pause'`；画板 24 有“Bulk 出现时 Dock 上移”的旧注已过时；Task Center 历史仅存内存（画板标 `PERSISTED CLIENT-SIDE`），错误文字用灰色非语义色。侧栏状态弹层缺 `Excluded` / `Find duplicates` 快捷入口（两个功能在 SPA 早已原生实现却藏在 More 菜单深处）。
- **Excluded 视图**：顶栏搜索框仍在写普通库 `q` 参数，在 Excluded 界面打字毫无效果（画板 27 顶部就是 `Search excluded models…`）；点击左侧文件夹不退出 Excluded 模式；H1 还显示 `LoRA Library`；右键菜单把正常卡的全部操作都留在 Excluded 卡上（还留下从未被赋值的死 `excludedMenu` 代码）。定稿保留了实现里“恢复后留在当前视图支持连续恢复 + Undo toast”的优点并写进 F07 契约（替代画板“恢复一次就退回主库”的旧文案）。
- **Duplicates**：候选卡固定 210px 宽横向溢出（画板为 flex 等分）；`Original` 标签写死给数组第 0 项 `idx === 0`（换了保留项也不变）；标记按钮永远写 `Keep`（应为 `Keeping this file` / `Keep instead`）；确认弹窗清单只打印一串纯 mono 路径（画板是缩略图 + 文件名 + 路径 + 大小）；待删标记珊瑚色（画板）与红色（实现）不一致，定稿 F07 采用 Coral 区分“可恢复暂存”与永久危险红，Undo toast 文案清理 `file(s)` 括号并保持 bottom-center 不与 Dock 冲突。

---

## 2. 定稿相对原画板的关键优化决策汇总（实现时照此执行）

1. **统一 Shell 几何**：所有 Model Detail Tab 共享同一个居中 Focus Sheet（圆角 20，`--lm-sheet` 背景）和固定左 Showcase 宽度（切换 Tab 不改变 Sheet 或左栏宽度）。**【尺寸更新】**已验收桌面尺寸为 `min(1264px, …) × min(884px, 100dvh-48px)`，左栏 `clamp(440px, 44vw, 580px)`（上限 580px），取代早期 `1264×828` / 固定 580px 写法。`<768px` 手机才切全屏单栏布局，平板 768–1023px 保留更宽适配。
2. **字体与 Mono 分工**：界面标题/区块标题/字段标签/正文全部用 Inter；JetBrains Mono 只用于大小、哈希、ID、计数、键帽和机器常量。任何 `t()` 中文/日文/韩文环境全局关闭 `letter-spacing` 与 `text-transform: uppercase`。新增专用 token：`--lm-fs-detail:22px`（详情 H1）、`--lm-fs-dialog:17px`（弹窗 H2，取代过小的 15px `h2` 或做语义区分）、`--lm-fs-section:13.5px`（区块标题）、`--lm-fs-label:12px`。卡片标题保留已批准的可读大小（默认 13.5px，`weight` 定稿用 600）与短底部渐变。
3. **一个视图一个主 CTA**：详情页主 CTA 是 `Send to ComfyUI`（`text-accent-ink`），`Copy syntax` 收为 icon 按钮；Duplicate cleanup 主确认按钮也采用钴蓝 accent（因为 staged delete 可 20s Undo），而永久性的「放弃修改 Discard」「Delete Model」用固定深红 `#A94752` 白字。普通确认弹窗按钮高 34px（弹窗内紧凑行内按钮可用 30–32px）。
4. **元数据编辑（替代画板 22）**：~~采用 1040×880 宽模态，入口从卡片右键菜单 `Edit metadata…` 与详情页按钮进入~~ **【已被后验决策取代：实际落地为详情 Overview 字段级内联编辑器，`EditMetadataModal` 已移除；卡片右键与卡片铅笔均不提供 `Edit metadata…`】。**~~保留单次批量 `save-metadata` 优势；文件名改动并入 Save 事务~~ **【实际落地为逐字段内联保存 `/save-metadata`（保存前 flush 当前编辑器草稿），文件名改动走独立 `/rename` 接口】**；Relink/外链不叠第二层弹窗也不让基线漂移吞草稿。
5. **批量模式（用户拍板：批量命令条暂不调整）**：保持当前已提交的顶部 `● N selected` + `Bulk Operations ▾` 单菜单按钮 + `Select all N loaded` + `Clear Selection` 形态，不加吸附/一键按钮；保留菜单含 Favorite；仅修 `Copy all syntax` 在 standalone 下藏在禁用 Send 子菜单不可达的 Bug 及共享菜单视觉规范（~~行高 32px、12px 字号~~ **按后验锁定为 34px / 13px**、禁用原因 tooltip 可用）；Toast 和 Task Dock 固定 `bottom:20px`（已生效）。

### 用户 4 项拍板记录（2026-12-23）
1. 批量命令条暂不调整（见上条）。
2. ~~Edit Metadata 采用 F04 宽模态与右键菜单 `Edit metadata…` 双入口~~ **【已被后续用户决策撤销：改为 Overview 内联编辑，卡片右键与铅笔不放入口；F04 画板仅作历史参考】。**
3. 同意 Download Wizard 去掉 Summary 确认步（`URLs → Review & Version → [Files] → Destination`，Destination 直接下载）。
4. 同意 Delete folder 本期不改后端，按无 20s Undo 的不可逆物理删除提示。
6. **Dry-run 语义**：Auto-organize 与文件名模板属于“预览即确认审查”的批量移动，采用单步 `Apply N moves`（预览页本身已是审查界面，不再套红色二次确认横幅，但**执行中锁定与部分失败持久展示**）；Delete Folder 是永久物理删除且无 20s Undo，必须明确红色不可逆确认文案并如实展示所有非模型文件也将被删除。

### 补充定稿 F08（2026-12-23）：Auto-organize 预览修订

用户反馈原预览不清晰且询问是否遵循设计。结论：**更新设计后按 F08 实现**（F08 画板 `FinalAutoOrganize.dc.html` 加入画布「设计定稿 v1」页，取代画板 23 左侧预览与 F07 M2 中冲突的 Auto-organize 外观）：

1. **移除界面 `DRY RUN` 术语与徽章**（Filename Template 预览弹窗中的 `DRY RUN` 徽章一并移除）；API 参数 `dry_run: true` 仅保留在代码层。正常预览下「仅供预览，尚未移动文件」并入副标题一行，不再叠蓝色提示框。
2. **三列对照表（文件名 | 从目录 | 到目录）**：第一列突出真实文件名（v4/v5 等同名模型可区分）+ 下方灰色模型标题副行；去掉公共根目录前缀并统一显示在表上方一次；目录按 `/` 分段折行避免劈开文件夹单词，完整绝对路径放在悬停 tooltip。
3. **页签数字即统计**：去掉与页签重复计数的大统计卡，保留已翻译的 Moves / Skipped / Issues 三个带计数页签；规则行展示 `模板 → 实际示例目录`；0 移动时保留清晰的「没有可应用的移动」禁用按钮与原因横幅。

---

### 补充定稿 F09（2026-12-25）：Settings 信息架构、原生范围与桥接契约

画板：`FinalSettings.dc.html`（画布「设计定稿 v1」页 F09，位于 F08 右侧 `x=1560, y=4740`，`1800×1160`），**新增画板，未改动 F00–F08 与旧画板**。F09 取代本文 1.3 节「Settings 后续 Roadmap」留白说明与临时 `AppSettingsDialog` 的拼装形态。

1. **外壳与布局标尺**：弹窗宽 `min(960px, 100vw - 40px)`、高 `min(680px, 100vh - 48px)`、r16；左侧竖导航宽 `188–196px`（6 分区），右侧内容独立滚动。顶栏含设置项搜索框（跨分区关键字搜索、回车跳转并高亮）、`settings.json` 所在位置图标按钮与关闭按钮。
2. **六分区信息架构（沿用经典 `settings` 导航，降低迁移成本）**：
   - **General**：Web UI version（明确标注「界面版本」，避免与 Interface 外观页签混淆）、语言、CivitAI / HF 密钥（只写不回显）、**AI Provider (BYOK)**（`llm_provider`、模型 combobox 走 `/api/lm/llm/provider-models`、`llm_api_base`、写时 `llm_api_key`；它是右键 AI 元数据补全「去配置」CTA 的原生落点）。
   - **Interface**：主题、`display_density`、`show_quantization_on_card`、NSFW/SFW、`card_preview_cycle` 与间隔、`card_info_display`、新 License 图标。
   - **Library**：`example_images_path` 原生可编辑（示例导入/同步拦截框 Open settings 的直接修复落点）、`optimize_example_images` 等；多模型根路径表只读展示 + 经典修改桥接。
   - **Organization**：文件名模板摘要 + 打开原生 Filename Template 弹窗、Auto-organize 开关；复杂 `download_root_rules` 编辑器桥接。
   - **ComfyUI Nodes**：仅插件模式显示（standalone 隐藏整区）。
   - **About**：版本号与 Help / Doctor / App Updates / settings.json 位置 / 完整经典设置五个 action row。
3. **Save 草稿与外链桥接严格分离**：底部 `Cancel / Save changes`（34px，按 Rule 9 取消在左、主操作在右）只作用于表单字段；跨分区切换保留草稿并累计 `N unsaved`；脏草稿按 Esc / 点遮罩弹二级放弃确认（二级确认 Esc 只关确认框）。Help / Doctor / Updates / 经典设置跳转全部是即时打开的 Bridge row（外链图标 + 「新标签打开 · 不改变当前 Web UI 版本」副说明），**不进 Save 草稿语义**。实现侧分阶段推进：**Stage S1 与 Stage S2 均已于 2026-12-25 实装落地，F09 完整六分区 IA 现已交付**（视觉经 S-V2 重设计为 `1160×780` 原生外壳 + 分组卡片左标签右控件双栏 + 224px 图标/分组/底部 `settings.json` 侧栏卡）。S1 包含 General（界面版本/语言/密钥/原生 AI provider）、Interface（主题 Mode 与 6 预设迷你窗口色卡/密度/开关）、Library 的 `example_images_path` 与 About 的 5 个 action row；S2 补齐 Library 其余原生项（`auto_download_example_images`、`optimize_example_images`、`example_images_open_mode` 及按模式条件显示的 `example_images_local_root`/`example_images_open_uri_template`）+ 多根只读表与路径 Bridge、Organization（文件名模板与路径模板 mono 摘要及逐行经典直达编辑链接 + 原生 `FilenameTemplateDialog` 全库整理预览入口 + `unsorted_fallback_*` 原生项 + 自动整理排除/优先级标签/下载跳过 Bridge）、插件模式专属 ComfyUI Nodes（原生打开 ComfyUI 设置协议与反馈 + Send to Workflow 排除 Bridge）；独立模式左导航 5 区，插件模式满 6 区。
4. **Tier B 保留经典桥接**：多根 `folder_paths` / `extra_folder_paths` 增删与迁移、复杂 `download_root_rules`、优先级标签管理、高级节点排除表继续桥接 `?ui=legacy&open=settings`（单次渲染经典设置弹窗，**不清 `lm_ui_next` Cookie**，不视为切换 Web UI 按钮）。支持可选 `&settings_query=<关键词>`（经典打开设置弹窗后自动填入 `settingsSearchInput` 并触发搜索）与 `&settings_target=<控件 id>`（滚动到指定控件并聚焦，如 `llmProvider`，不受界面语言影响），随后从 URL 清除参数。画板/组件中 Tier B 一律画成 Bridge row，不画假原生输入框。
5. **保存、密钥与 Cookie 契约**：统一走 `POST /api/lm/settings` 原子校验，任一字段非法则整批拒绝且不写 Cookie。密钥字段后端不回传明文，只返回 `civitai_api_key_set` / `huggingface_api_key_set` / `llm_api_key_set`；同时返回非敏感布尔 **`llm_configured`**（与 `LLMService.is_configured()` 同规则：模型非空、需 key 的 provider 有 key、`custom` 等无默认地址的 provider 有 base）。仅当 `webui_ui_mode` 实际变化时，后端同一响应 `Set-Cookie` 写/清 HttpOnly `lm_ui_next`，前端随后跳干净 `/loras`。
6. **i18n、可访问性与窄屏**：分区/字段 label 优先复用已全语言翻译的 `settings.*`、`common.*` key，仅壳层新增文案用 `webui.settings.*`。`role="dialog" aria-modal="true"`、Tab 焦点陷阱、打开聚焦搜索/首项、关闭焦点归还顶栏齿轮；z-index ≥ 150；设置打开期间屏蔽背景 R/B/D/Ctrl+A 快捷键。容器宽 `<960px` 时左竖导航折叠为顶部横向滚动 pill 条，触控目标 ≥ 40px。

---

### 后验决策补记（2026-12-25，优先级高于 F00–F08 中的冲突描述）

1. **用户锁定红线（任何后续实现不得回退）**：
   - 卡片右键与卡片头部铅笔**一律不加** `Edit metadata…`（卡片右键也不加 `Open details`，左键直接打开详情；编辑统一走详情 Overview 字段级内联编辑器）。此条覆盖本文 1.2、§2.4 与「用户拍板记录」第 2 条早期的 F04 右键入口表述。
   - 新/旧 Web UI 切换**只放在 Settings 内**（新 UI 齿轮弹窗与经典 Settings 内的同一 `webui_ui_mode` 开关，均同步 HttpOnly `lm_ui_next`）；其他位置不放 Leave preview / Switch to classic / `?ui=exit` 入口。
   - 顶部批量命令条结构、卡片左上 `LORA/UPDATE`、右上批量 checkbox / hover 胶囊、卡片底部无 icon 保持冻结；批量提示仅在 `bulkMode && count === 0` 时显示一行短内联文案（`count ≥ 1` 消失）。
   - 右键菜单视觉采用独立抬升菜单底色 `--lm-menu-bg`、13px 整数菜单字号、34px 行高（触屏 40px）、清晰分组线与蓝调悬停；分组顺序贴近经典 6 组（`33d52c1c`：单卡 Metadata/links → flat Workflow Append/Replace → Examples & preview → Attributes → Organize → Exclude/Delete；Excluded 原位换 Restore；批量 Metadata → Workflow → Attributes → Download → Organize → Clear → Delete；全局维护/入口/底部 Group by model 三组）。
2. **AI 元数据补全（`Enrich Metadata with AI`）菜单契约**：
   - **始终显示**：放在单卡组 0 `Link Model ▸` 之后（经典位置，工作流分割线之前），图标 `WandSparkles`；批量放在批量菜单 Metadata 组（Skip/Resume metadata refresh 之后）。
   - **Disabled 只看来源门控（与经典一致）**：模型未链接外部模型来源 → disabled，tooltip 复用 `toast.contextMenu.enrichNeedsSource`（提示先 Link Model → Link to Model Source）；来源平台不支持补全（如 TensorArt，`supports_enrichment: false`）→ disabled，tooltip 复用 `toast.contextMenu.enrichUnsupportedSource`。支持平台：Hugging Face、ModelScope（`modelscope` / `modelscope-ai`）、OpenModelDB；URL/平台解析复用与 `/api/lm/model-sources` 一致的规则并兼容旧 `hf_url`。
   - **LLM 未配置时不灰死、可点击**：来源支持但 `llm_configured` 为 false 时保持可点击，右侧浅提示 `Setup…`；点击（执行前实时 `GET /api/lm/settings` 复核）弹出带主按钮 **「去配置 AI Provider」** 的引导弹窗（说明配置保存后回本标签即可运行），主按钮在新标签打开 `?ui=legacy&open=settings&settings_target=llmProvider`（F09 S1 原生 AI provider 已落地，“去配置 AI Provider”主按钮已改为打开原生 Settings General 的 AI provider 区并聚焦 `llm_provider`）。不用被动 toast 当唯一反馈，也不在菜单项上画常驻红/黄警告徽章。
   - **执行与进度**：已配置时调用 `POST /api/lm/agent/execute/enrich_hf_metadata {model_paths}`，复用现有 `/ws/fetch-progress` hub 接收 `type:'agent_progress'` 帧映射到 **Task Dock 非阻断任务卡**（进度条、当前文件名、`Cancel` 调 `POST /api/lm/agent/cancel`（后端已由空壳 stub 升级为真实协作式取消：模型间检查 cancel event，跑完当前模型即停止剩余队列并广播 `status:'cancelled'`，前端点击后仅进入 `Cancelling…` 并等 WS 终态落定）、失败 `Retry`）；后端 400（LLM 未配置）兜底同样弹出去配置引导；完成/失败/取消如实更新任务态并失效列表缓存、提示结果 toast。批量仅对支持补全的来源子集执行，若部分选中项被跳过在 toast 如实说明。
3. **卡片 meta 与徽标补全规则（2B 契约）**：
   - `skip_metadata_refresh === true` 在左上徽标组尾部显示一个约 16–18px 高的 `Ban` 小图标 chip（tooltip 复用已翻译的 `modelCard.badges.skipRefresh`），不整卡压暗。
   - 卡片 quant chip 显示条件为 `model.quantization && settings.show_quantization_on_card !== false && !showVersionsLink`。
   - **Group by model（`showVersionsLink`）**：保留 `BASE · VERSION · SIZE` 三轨道，仅用 `N versions` 链接替换 VERSION 段（点击进入 VLM），BASE 与 SIZE 保留；分组模式隐藏 quant chip 与 HIGH/LOW（组内可能混合量化/配对，与经典 `ModelCard.js` 分组语义一致）。
   - **HIGH/LOW**（非分组且 `auto_tags` 含 `'HIGH'`/`'LOW'`）：在 VERSION 文字前渲染最多 2 个紧凑 chip，默认密度显示 `HIGH`/`LOW`，`medium`/`compact` 密度缩写 `H`/`L` 并带完整 title；用低饱和冰蓝 / 青绿软底而非红绿。
   - **usage_count**：仅当排序键以 `usage` 开头且 `usage_count` 为数值时，在 meta 右侧追加 `· N×`（`tabular-nums`、tooltip `modelCard.usage.timesUsed`），其余排序不显示。
   - **Hover 徽标让位确认为有意设计**：hover 显示右上操作胶囊时左上徽标组淡出避免窄卡重叠（移开即恢复），覆盖 F05 旧批评，后续审计不再作为缺陷上报。
   - **选中态单圈高亮**：移除封面内叠 `inset-0 border-2` 层，统一用封面 `box-shadow: 0 0 0 2px var(--lm-accent)` 一圈干净 2px 描边，消除 ~3px 双圈重影。
4. **任务结果卡生命周期与 Fetch 报告联动**：
   - 带 `actionLabel` 且已注册 action handler 的结果型任务卡（Auto-organize `Summary`、Fetch 报告 `View report`）**不进入 3.5s / 8s 自动移出 Dock 计时**（仍归档到 History；用户可手动 X 或 `Clear done` 清除，action handler 对 History 中仍存在的结果保留，与 Retry handler 规则一致）。`TaskCenterPanel` 的 Active / History 行同样渲染 action 按钮。
   - Fetch all metadata 的报告数据存放于全局 Pinia 内存缓存（最近 5 次有界缓存，**不写 localStorage** 避免大失败清单撑爆配额），`MetadataFetchSummaryModal` 提升到全局挂载（`App.vue`），读取全局 modal 开关与报告引用：页面内失败仍自动弹一次；离开路由后回来可从 Task Dock / Task Center 的 `View report` 重新打开。
   - 报告数据来源同时接 HTTP 返回与 `/ws/fetch-progress` 终态帧（`completed` / `cancelled` / `rate_limited` 帧已带 `failures` 与计数），两者幂等合并；归一化函数显式按 `status` 字段判断取消/限流（WS 帧的 `success` 是成功计数整数而非布尔）。失败明细超前端上限截断时 CSV 注明截断。
5. **F07 M4 `FolderTree.vue` 抽取修订（Download Destination 与 Move 共用）**：
   - 抽轻量展示型受控树组件（`FolderTree.vue`），**不**直接复用侧栏 `FolderRail`。复用 Move 弹窗已有的 `expanded` 集合 + 仅遍历展开节点的扁平化逻辑：可展开 caret、行高 **29px**、滚动区 max-height **240px**、根行随树滚动（2026-12-31 取消 sticky）、截断行带完整相对路径 `title`。
   - Download Destination 与 Move 共用同一棵 `<FolderTree>` 渲染结构（根行 + 可折叠节点行）；因后端 unified tree 接口本身返回跨根合并的相对目录树，点树节点仍沿用 Download 既有的 `resolveFolderOnDisk(rel)` 解析物理目录并优先当前 root（保留竞态守卫），选中高亮按 `subfolderClean` 相对路径同步。
   - 保留手动 `Subfolder` 输入框并与树双向同步：手动输入/回车合法相对路径后自动展开其祖先节点并高亮；`+ New folder` 在树内当前选中节点（或根）下方插入 **inline 新建行**（与侧栏 inline 新建一致的 Enter 保存 / Esc 取消），不另弹 modal 或大块独立表单。
   - **视觉 Token 收口**：`FilterInspector.vue` 内写死的 `text-xs` 全部收编为 `.lm-t-*` / 对应 `--lm-fs-*` token（保持 28px chip 高度），并清理 `bridge.ts` 零调用的 `exitPreview` / `exitPreviewUrl` / `legacyDetailUrl` / `openLegacyDetail` 导出与 `FolderRail` 无监听者的 `lm:open-duplicates` 死派发。
