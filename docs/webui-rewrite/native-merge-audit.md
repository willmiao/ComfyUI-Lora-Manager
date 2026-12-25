# 合 `main`「全原生（零跳旧 UI）」缺口盘点与分批路线图

> 盘点日期：2026-12-25 ｜ 分支：`feature/webui-rewrite` ｜ 方式：**纯只读审计**（未改业务代码、未改 locale 非英文件）
> 上游拍板（用户 2026-12-25，`design-principles.md` §1.2）：
> 1. **新 UI 全部完成并稳定后才合 `main`**，终态不留“某功能必须跳回旧 UI 才能用”的状态。
> 2. **现有 Bridge 在过渡期保留作可达性**，统一列入合 `main` 前的「全原生收尾」专项逐项替代后删除，不半路砍功能可达性。
> 3. **i18n 收口延后**：新 UI 完成并稳定前，新英文键只写 `locales/en.json`（甚至直接英文文案暂用已有键），不跑非英同步、不做非英翻译。

---

## 0. 一页执行摘要（核心数字与四个关键事实）

| 指标 | 实测结果 |
|---|---|
| Vue SPA 实际接管的路由 | **仅 `/loras`**（`py/routes/webui_next.py:36` `PREVIEW_PAGE_PATHS = {"/loras"}`；`webui/src/router/index.ts:13-23` 只有 `/loras` 路由，其余 `*` 重定向到 `/loras`） |
| 顶栏跳经典**整页**导航 | **7 个**（Recipes、Checkpoints、Embeddings、Other、Workflows、Wildcards、Statistics）——全部是经典 HTML 页，Vue 尚无对应页面（`webui/src/app/AppHeader.vue:94-100`） |
| Settings 跳经典的 `<a target="_blank">` 链接元素 | 原 **16 个元素**；Batch 1A 删除 Nodes 的 2 个 S2W Bridge 后，当前剩余 **14 个元素**（10 个 `settings_target` 链接 + 4 个 About 链接）（对应 12 处 `classicBridgeHref` 模板绑定 + 4 个 About `classicModalHref` 链接；共 10 个独立 Bridge testid，另 6 个是模板摘要行的小图标编辑链接 `settings-edit-filename-*` / `settings-edit-pathtemplate-*`） |
| 经典 Settings 控制的后端设置键 | **约 78 个独立键**（另有若干纯动作按钮） |
| Vue Settings 已原生保存的后端键 | **22 个（约 28%）**（另加浏览器本地保存的主题明暗 `theme_mode` 与预设 `theme_preset`） |
| 未原生的后端设置键 | **56 个**（本报告 Part 3 已按后端就绪度与消费方全部归类） |
| 核心 LoRA 页日常交互原生度 | **已 100% 原生**：文件夹栏/右键菜单（全局与卡片菜单均无跳经典）、`ModelDetailSheet` 详情抽屉、下载向导/任务中心、重复项 `?view=duplicates`（`DuplicatesWorkspace.vue`）、移动/批量标签/基础模型/自动整理/文件名模板执行器/AI 补全弹窗全部原生 |
| 后端 REST API 就绪度 | **整体很高**：Doctor（5 个端点）、应用自更新（4 个端点）、手动备份/导入/状态/位置（4 个端点）、Metadata Archive（下载/移除/状态 3 个端点）、目录浏览/新建/校验（3 个端点）、Sidecar 迁移与打开位置（2 个端点）、优先级标签/Base Model 词库均已存在；**少数校验必须在后端补薄校验层**（见 Part 4） |

### 四个最重要的结论
1. **合 `main` 的最大范围变量不在 Settings，而在顶栏 7 个经典模块整页**：今天除 `/loras` 外的页面根本不进 Vue SPA。若要求“用户点任何界面都不能落到旧 UI”，则需要重做 7 个整页（Recipes / Workflows / Wildcards / Statistics 的数据结构与交互和 LoRA 列表完全不同，属数周级独立工程）；若本轮合 `main` 定位是“LoRA 库新体验完整独立、Settings 全原生”，则工程量是**数天级**。这个范围必须先拍板（Part 2 Q1）。
2. **About 里 Help / Doctor / Updates 也不是可有可无的装饰 Bridge**：
   - **Updates（应用自更新）**：升级 LoRA Manager 的官方应用内路径就是经典 `updateModal`，Vue 目前只有“检查模型版本更新”，没有应用自更新弹窗。直接删掉 Bridge 会让纯新 UI 失去应用内升级入口。好消息是后端 4 个自更新 API 已齐备（`py/routes/update_routes.py:151-154`），可做原生自更新面板。
   - **Doctor（诊断/修复）**：后端 5 个端点已齐备（`py/routes/misc_route_registrar.py:30-34`），原生 Doctor 面板主要是 Vue 前端工作。
   - **Help**：公网文档/GitHub 外链本身没问题（也不存在“跳旧 UI”），但应用内帮助页在经典 `helpModal`；可做轻量原生帮助面板（快捷键表 + 公网文档链接）。
3. **“原生开关”必须按真实消费方设计，严防假开关**：
   - 有些键 **Vue 前端直接读取**（如 `mature_blur_level`、`model_name_display`、`card_info_display`、`card_blur_amount` 等，已核实 Vue 代码中确实引用）；
   - 有些键 **由后端 Python 服务生效**（如 `proxy_*` 保存后后端 `downloader.refresh_session()`、`download_backend` / `aria2c_path`、`download_skip_base_models`、`hide_early_access_updates` / `hide_paid_updates` / `price_tracking_enabled` / `price_check_ttl_hours` 均由后端读取）——这类在 Settings 原生保存**同样真实有效**，即使 `webui/src` 里 grep 不到键名；
   - 只有 **两个纯前端经典外观键在 Vue 未实现消费**：`sticky_controls`（Keep Action Bar Visible）与 `showcase_layout`（`gallery`/`vertical` 详情画廊布局）——**建议合 main 前砍除或先给 Vue 实现对应行为，绝不放“点了没反应”的假开关**。
4. **安全/校验不能只做前端**：后端通用 `POST /api/lm/settings` 对模板、路径映射、优先级标签几乎不做校验，甚至不拒 `..`（路径穿越）——原生编辑器落地前应一并补上**薄后端校验层**（或共用 Python 校验函数进通用 `set()` 预检），顺带把原子保存做扎实。

---

## 1. 非 Settings 与页面级跳旧 UI 盘点

### 1.1 顶栏 7 个跳经典的整页导航（`webui/src/app/AppHeader.vue`）
桌面 `<a>` 在 `:314-316`，移动导航在 `:276-281`，条目定义在 `:94-100`：

| 导航项 | 目标 URL（经典模板） | 显隐条件 | Vue 原生状态 | 频次/影响 |
|---|---|---|---|---|
| Recipes | `/loras/recipes`（`recipes.html`） | 常显 | 无 Vue 路由/页面/RecipeModal | 高（点即整页跳经典） |
| Checkpoints | `/checkpoints`（`checkpoints.html`） | 常显 | 无 Vue 路由；`/checkpoints` 不经 SPA | 高（Checkpoint 模型用户常用） |
| Embeddings | `/embeddings`（`embeddings.html`） | 常显 | 无 Vue 路由；`/embeddings` 不经 SPA | 中高 |
| Other | `/other`（`other.html`） | `enable_other_models` 非 false | 无 Vue 路由 | 中 |
| Workflows | `/workflows`（`workflows.html`） | `enable_workflows` 非 false | 无 Vue 路由（`api/workflow.ts` 只是发图到工作流 API 桥） | 开启后高 |
| Wildcards | `/wildcards`（`wildcards.html`） | `enable_wildcards` 非 false | 无 Vue 路由 | 开启后中高 |
| Statistics | `/statistics`（`statistics.html`） | 常显 | 无 Vue 路由 | 中 |

**机制说明**：`runtime.legacyUrl(path)` 只对 `/loras` 追加 `?ui=legacy`（`webui/src/runtime/adapter.ts:151-155`），其他路径原本就由后端返回经典页面，所以顶栏点这 7 项是**整页离开 SPA**。

### 1.2 Settings 内 16 个跳经典链接元素（`AppSettingsDialog.vue`）
所有 `<a>` 均为 `target="_blank" rel="noopener noreferrer"`，URL 带 `?ui=legacy`（不改 `lm_ui_next` cookie），分两类：

| 位置 / testid | 数量 | 目标（`open` / `settings_target`） | 删除该 Bridge 的前置条件（缺一不可） |
|---|---|---|---|
| About：`settings-open-full` | 1 | `open=settings`（打开经典完整设置弹窗） | **其余所有跳经典 Settings 链接全部清零后**，此链接自动失去存在意义 → 直接删除（无需额外做功能） |
| About：`settings-open-help` | 1 | `open=help`（经典 `helpModal`） | 完成原生 Help 面板，或经拍板改为公网文档链接（见 Part 3 D） |
| About：`settings-open-doctor` | 1 | `open=doctor`（经典 `doctorModal`） | 完成原生 Doctor 诊断面板（后端 5 接口已就绪） |
| About：`settings-open-update` | 1 | `open=update`（经典 `updateModal` 应用自更新） | 完成原生应用自更新面板（后端 4 接口已就绪） |
| Library：`settings-library-model-paths-bridge` | 1 | `open=settings&settings_target=defaultLoraRoot`（经典默认根下拉） | `default_lora_root`（以及 `default_checkpoint_root` / `default_unet_root` / `default_embedding_root`）做成**从真实 roots 列表选择的原生下拉**即可删（注意：经典 `folder_paths` 根列表本身的增删改不在 Settings 弹窗，而在经典文件夹管理界面——见 1.4） |
| Organization 文件名模板行右侧小图标链接：`settings-edit-filename-{lora,checkpoint,embedding}` | 3 个 `<a>`（同一组） | `settings_target=loraFilenameTemplate` / `checkpointFilenameTemplate` / `embeddingFilenameTemplate` | 文件名模板原生编辑字段（`lora` / `checkpoint` / `embedding`）上线后，把行内只读框换成可编辑控件即可一并删除这 3 个小图标 `<a>` |
| Organization 路径模板行右侧小图标链接：`settings-edit-pathtemplate-{lora,checkpoint,embedding}` | 3 个 `<a>`（同一组） | `settings_target=loraTemplatePreset` / `checkpointTemplatePreset` / `embeddingTemplatePreset` | 路径模板原生编辑器（preset 下拉 + custom 模板）上线后换成原生控件并删除 |
| Organization：`settings-bridge-auto-organize-exclusions` | 1 | `settings_target=autoOrganizeExclusions` | `auto_organize_exclusions`（`list[str]` glob 排除列表）原生标签/列表编辑器上线 |
| Organization：`settings-bridge-priority-tags` | 1 | `settings_target=loraPriorityTagsInput` | `priority_tags` 原生优先级标签编辑器上线（含校验） |
| Organization：`settings-bridge-download-rules` | 1 | `settings_target=downloadSkipBaseModelsToggle`（跳过 base models 弹层） | `download_skip_base_models` 原生多选上线（若同时做 `download_root_rules` 原生规则编辑更完整） |
| ComfyUI Nodes：`settings-bridge-s2w-classes` | 1 | `settings_target=sendToWorkflowExcludedClasses` | `send_to_workflow_exclusions` 原生双列表编辑上线（**最简单，通用 POST 直接可存**） |
| ComfyUI Nodes：`settings-bridge-s2w-titles` | 1 | `settings_target=sendToWorkflowExcludedTitles` | 同上，与上一行一起做完原生即可一次删掉 |

> 另：Organization 卡头原生按钮 `Filename template · Preview`（打开根级 `FilenameTemplateDialog` 跑只读 dry-run 预览）和 ComfyUI Nodes 的 `Open ComfyUI settings`（调 ComfyUI 宿主自己的节点设置面板）**都不是跳 LM 旧 UI**，可保留。

### 1.3 已核实「无跳旧 UI」的区域（无需重复排查）
- 文件夹栏与右键菜单（全局菜单 `LibraryView.vue:318-367`、卡片菜单 `modelActions.ts:113-288`）：100% Vue 原生（路由 query 变更或原生弹窗），其中发送到工作流走 API，不跳页面。
- `ModelDetailSheet.vue`：零经典弹窗/页面跳转；`window.open` 只开模型/示例图片原始媒体外链；`LibraryView` 设置链接走原生 `ui.openSettings`。
- 下载向导 `DownloadWizard`、批量结果 `DownloadBatchSummaryDialog`、AI 补全向导 `AgentEnrichSetupDialog`：全原生。
- Settings 里切 `webui_ui_mode`（next ↔ legacy）保存后跳转 `/loras`：属于当前双 UI 切换机制本身（`misc_handlers.py:2048-2051` 同步 cookie），在合 `main` 时按 Part 2 Q2 统一决定去留。

### 1.4 死代码 / 过渡残留 / 易混淆边界
1. **死代码 `buildEnrichSettingsBridgeUrl`**（`webui/src/features/library/agentEnrichRunner.ts:261-263`）：在 `webui/src` 中已**无调用方**（`App.vue:68-71` 已改原生 `ui.openSettings('general', 'llm_provider')`）——可在任意清理提交中安全删除函数与引用测试。
2. **`FilenameTemplateDialog` 的 `openLegacy` 回退**（`webui/src/features/library/components/FilenameTemplateDialog.vue:499-505` → `runtime/bridge.ts:11-17`）：当父组件没绑 `@open-settings` 时兜底 `window.open('/loras?ui=legacy')`；当前两个父挂载（`App.vue` 两个实例、`LibraryView`）都绑了 `@open-settings`，属于**不可达的潜在回退**，可把兜底改为 `emit` 或 `ui.openSettings` 原生打开，删掉 `openLegacy` 调用。
3. **模型根列表增删改不在经典 Settings 弹窗里**：经典 Settings 只有 `default_*_root` 默认根下拉。真正的根列表增删/标签/迁移在经典侧栏的文件夹管理入口（`folder_paths` / `extra_folder_paths`）。盘点 Vue `FolderRail.vue` 根管理时需单独立项确认：若 Vue 侧栏已经能增删根则无需处理；若仍跳经典文件夹管理弹窗，那也是合 `main` 前“模型根管理原生”要覆盖的一块（后端可复用通用 POST + 目录选择 API，但需处理重启生效语义，见 Part 3 C1）。
4. **公网外链 ≠ 跳旧 UI**：CivitAI 模型页、GitHub/Wiki 文档、HF/ModelScope 等公网外链合理保留，不计入桥接清理（Vue 源码里目前甚至没有 GitHub/Wiki 链接，都在经典 Help 弹窗里）。
5. **Vue 不解析经典 `?open=` 参数**：经典 `ALLOWED_OPEN_TARGETS` 白名单仅 `settings` / `duplicates` / `update` / `help` / `doctor`（`static/js/utils/settingsDeepLink.js:9`）。Vue SPA 的深链是 `?model=`（详情）、`?view=duplicates`（重复项）和 `ui.openSettings(section, fieldId)`（设置分区+字段聚焦）。将来外部书签/脚本若带 `?open=...` 访问 Vue `/loras` 会被忽略——收尾时可在 Vue 入口做一次兼容映射（`open=settings` → 原生 Settings，`open=duplicates` → `?view=duplicates`，其余映射到原生面板或丢弃）。

---

## 2. 必须先拍板的两个合 `main` 范围问题

### Q1（决定 10 倍工程量）：顶栏 7 个非 LoRA 模块整页在合 `main` 时的定位

> **【已于 2026-12-25 拍板】选 A1（子选项 A1 暂隐未重做入口）**：本轮合 `main` 只承诺 `/loras` 新 UI 本体（含 Settings 与 About 工具面板）全原生、界面内零跳旧 UI；7 个未重做模块的顶栏链接在过渡期保留方便对照，到批次 4 在新 UI 顶栏暂隐。
- **选项 A —— 分阶段合入（推荐）：本轮合 `main` 承诺“LoRA 新界面（`/loras` 新 UI 本体 + 原生 Settings + 原生 About 工具面板）完全不依赖旧 UI”。**
  对顶栏 7 个尚未重做的模块页有两个子选项：
  - **A1（彻底无经典跳转）**：新 UI 顶栏暂时隐藏尚未 Vue 化的 7 个模块导航入口（用户想用经典模块时通过显式的“经典界面”入口进入），等对应模块 Vue 化后逐个加回。
  - **A2（允许经典多模块并存）**：承认“其他模块页尚未重做”是双 UI 阶段正常产品形态（它们本来就是独立路由，不是从 LoRA 设置跳出去的桥），顶栏导航暂时保持指向各经典模块页，同时 Settings 内部做到 100% 原生无 Bridge。
- **选项 B —— 严格全产品 Vue 化后才合 `main`**：把 Checkpoints、Embeddings、Other、Recipes、Workflows、Wildcards、Statistics 全部 Vue 重写（可参数化复用 `LibraryView` 的模型类页面是 Checkpoints/Embeddings/Other 三类，Recipes / Workflows / Wildcards / Statistics 需各自独立实现）。体量约数周级，会显著推迟合入与 i18n 收口。

> 建议：若你的“不留跳旧 UI 状态”主要是指**设置、详情、下载、整理这些操作不再弹回经典设置/经典弹窗**，选 **A1 或 A2**；若你指的是**整个应用所有可见页面全部是新 UI**，那就是 B，需要把 7 个页面作为独立 Epic 单独立项排期。选 A 时请在 A1 / A2 中一并明确顶栏 7 个链接去留。

### Q2：合 `main` 时 `Web UI version`（Classic / Studio Console）切换与经典回退去留
- 目前 `webui_ui_mode` 存在后端 settings + `lm_ui_next` cookie 双通道（Cookie 控制服务端 `/loras` 返回哪个外壳）。
- 选项 **保留自愿切换器**：用户仍可主动切回经典界面（这属于“偏好切换”，不是“功能被迫桥接”）。切换器位置仍只在 Settings（符合红线 1），但文案和 Cookie 逻辑保留。
- 选项 **去掉显式切换器**：合 `main` 后新 UI 即主界面，不再在 Settings 展示“切回 Classic”（经典页仅保留内部/调试 URL `?ui=legacy` 可达或一并下线）。

---

## 3. Settings 56 个未原生后端键 + 动作类能力的分级清单

约定：
- **A 档（后端通用 POST / 现成 API 已就绪，纯 Vue 前端即可，低风险）**
- **B 档（需要补薄后端校验层 + 原生编辑器，中风险/防静默丢弃或路径穿越）**
- **C 档（模型根增删、Sidecar 迁移等有重启或磁盘移动语义的，需谨慎 UX 与沙盒回滚验证）**
- **D 档（工具弹窗：Doctor / Updates / Help 原生替代）**
- **E 档（建议砍除 / 缓做 / 移出常规 Settings 的候选，需拍板）**

### A 档 · 后端已就绪、纯前端即可做原生（建议首批或第二批做）

| 目标分区 / 分组 | 字段（后端键）与控件类型、合法值 | 生效方与即时性 | 备注 / 建议 |
|---|---|---|---|
| General · API / 下载源 | `civitai_host`（Select：`civitai.com` / `civitai.red`，label 键 `settings.civitaiHost.*` 现成已翻译） | 后端下载/CivitAI 请求读取，Vue 也读 | 下拉两值，零校验负担，高频需求 |
| General · Downloads | `download_backend`（Select：`python` / `aria2`）+ `aria2c_path`（文本，仅 `download_backend === 'aria2'` 时显示） | **后端下载器读取生效**（Vue 不直接读也有效） | `aria2c_path` 可用现有 `POST /api/lm/validate-path`（`expect: 'file'`）做失焦校验提示 |
| General · Proxy 卡（新卡） | `proxy_enabled`（Switch）+ 非禁用时显示 `proxy_type`（Select：`http` / `https` / `socks4` / `socks5`）、`proxy_host`、`proxy_port`、`proxy_username`、**`proxy_password`（只写密码 + `proxy_password_set` 胶囊 + 清除按钮）** | **后端保存即 `downloader.refresh_session()` 立即生效，无需重启**（`MH:2040-2045`） | **密码清除用后端特殊哨兵 `{"proxy_password": "__DELETE__"}`**（`MH:2024-2028`）；端口前端限制数字范围。经典也没有“测试代理”接口，原生不硬造，或另加薄测试端点（非必需） |
| General · Backup 卡（新卡） | `backup_auto_enabled`（Switch）、`backup_retention_count`（整数输入，前端 clamp ≥1）+ **动作按钮**：下载备份 ZIP（`POST /api/lm/backup/export` 导出附件）、导入 ZIP 恢复（`POST /api/lm/backup/import` 上传文件）、最近快照与路径展示（`GET /api/lm/backup/status`）、打开备份目录（`POST /api/lm/backup/open-location`） | 自动备份循环实时读配置；4 个备份接口全部现成（`MRR:90-93`） | **两个必做提示**：① `import` 恢复会覆盖磁盘 `settings.json` 但**不重载内存 `SettingsManager`**，UI 必须明确提示“恢复后需重启后端并刷新页面”（弹确认框展示后果）；② 后端 `export` 是导出下载且 `persist=False`（不写入服务器快照列表），原生文案写“导出备份文件”别写“创建快照” |
| Interface · Content / Video / Card 补充 | `mature_blur_level`（Select：`PG13` / `R` / `X` / `XXX`）、`model_name_display`（Select：`model_name` / `file_name`）、`card_info_display`（Select：`always` / `hover`）、`show_version_on_card`（Switch）、`card_preview_cycle_interval`（数字秒输入，正整数） | 均已核实 **Vue `ModelCard` / 详情消费** | label 翻译键全部在 `settings.*` 现成；全部通用 POST 就绪 |
| Interface · Syntax / Footer / 排序 | `lora_syntax_format`（Select：`full` / `legacy`）、`include_trigger_words`（Switch）、`model_card_footer_action`（Select：`example_images` / `replace_preview`）、`card_blur_amount`（数值滑块/步进，默认 8）、`use_new_license_icons`（Switch）、`tag_sort_order`（文本/标签列表字符串） | 均已核实 **Vue 前端消费**（`tag_sort_order` Vue 也读） | `card_blur_amount` 不在 `DEFAULT_SETTINGS` 但后端通用 `set` 接受（默认 8），前端限合理范围（如 0–20） |
| Interface · Layout 补充 | `group_by_model`（Switch） | Vue 读 + 后端也读 | 通用 POST 就绪（放前确认新 UI 下排序/分组联动正常） |
| Library · Default roots | `default_lora_root`（LoRA）、`default_checkpoint_root`（Checkpoint）、`default_unet_root`（Diffusion）、`default_embedding_root`（Embedding）四个下拉 | 只影响后续新下载落点，**不影响扫描器列表、不需重启** | **务必做成下拉而非自由文本**：选项取自现有真实 roots API（`GET /api/lm/loras/roots`、`/api/lm/checkpoints/checkpoints_roots`、`/api/lm/checkpoints/unet_roots`、`/api/lm/embeddings/roots`——具体路径以 `MRG:69` / `checkpoint_routes.py:56-57` 为准），值限定在已配置根内（空值代表默认首选根）。做完即可**删掉 `settings-library-model-paths-bridge`** |
| Library · Version scope / Price / Unknown routing | `version_grouping`（Select：`same_base` / `any`）、`hide_early_access_updates`（Switch）、`hide_paid_updates`（Switch）、`unknown_base_model_routing`（Select：`diffusion_model` / `checkpoint`） | 后端版本查询/路由读取（已核实后端 py 引用这四个键） | 开关虽然 Vue 不直接读，但后端版本接口过滤真实生效；保存后触发列表刷新即可 |
| Library · Price tracking | `price_tracking_enabled`（Switch）+ `price_check_ttl_hours`（整数小时，默认 24） | 后端价格装饰读取 | 开关关闭时小时输入可禁用 |
| Library · Metadata 配置 | `enable_civarchive_api`（Switch）、`enable_openmodeldb_api`（Switch）、`metadata_provider_order`（Select 限定两个合法预设：`civitai_archive_sqlite` / `civitai_sqlite_archive`）、`metadata_refresh_skip_paths`（多行/逗号文本 → 字符串或 `list[str]`） | 后端保存后实时 `update_metadata_providers()` 重新注册 provider（**无需重启**，`MH:2032-2038` + `metadata_service.py:155-190`）；skip 列表后端归一化路径前缀实时读取 | `metadata_provider_order` **必须限定两个合法值下拉**（其它字符串会被后端静默 fallback） |
| Library · Metadata Archive 卡（动作） | `enable_metadata_archive_db`（Switch，或直接由状态决定）+ Archive 状态行（大小/路径，`GET /api/lm/metadata-archive-status`）+ **下载数据库**（`POST /api/lm/download-metadata-archive?download_id=...` + WS `/ws/download-progress` 监听 `metadata_archive_download` 进度）+ **移除数据库**（`POST /api/lm/remove-metadata-archive`） | 下载成功自动启用并更新 provider；移除实时生效（`MH:3752-3837`） | 下载是同步长 HTTP + WS 进度：前端要防重复点击、显示进度阶段，超时给充足余量（或包装成后台任务） |
| Organization / Nodes · 简单列表类 | `skip_previously_downloaded_model_versions`（Switch，`DEFAULT_SETTINGS` 默认 false）；`auto_organize_exclusions`（排除模式列表，后端接受 `list[str]` 或换行字符串并自动 trim/dedup）；`send_to_workflow_exclusions`（原生两个多行文本框，编辑时拆成字符串数组组装 `{ node_classes: [...], title_patterns: [...] }`） | 后端 `set()` 已有归一化或简单存储 | **S2W 两个列表最简单，第一批做完就能立即删掉 Nodes 分区的 2 个 Bridge 行**，ComfyUI Nodes 分区也随之变成纯原生 |
| Library · Other / Workflows / Wildcards 开关（与 Q1 决策联动） | `enable_other_models`（Switch，后端实时 reconcile scanner，`SM:2182-2187`）；`enable_workflows` + `workflow_path`、`enable_wildcards` + `wildcard_path`（保存后 live reconcile） | 后端 `set()` 归一化 + 保存后实时触发对应 scanner reconcile | **是否放进 Settings 取决于 Q1**：如果这几个模块页在新 UI 没有原生页面，把它们开关在 Settings 打开后用户去顶栏又跳经典，体验矛盾——建议跟 Q1 的非 LoRA 模块范围一起决策（若 Q1 选 A1 隐藏模块入口，则这几个开关建议归 E 档移出或折叠到高级区） |

### B 档 · 需「原生编辑器 + 薄后端校验层」（中等工作量，合 main 前必做，否则 Bridge 删不掉）

| 功能 | 原生 UI 形态建议 | 后端现状与必须补的校验 / 避坑点 |
|---|---|---|
| `download_filename_templates`（文件命名模板） | Organization 把现有只读摘要框升级为**3 个可编辑输入框**（LoRA / Checkpoint / Embedding），配 7 个占位符 chips（`{model_name}`、`{version_name}`、`{base_model}`、`{author}`、`{first_tag}`、`{hash_short}`、`{original_name}`）点击插入、示例渲染预览，保留现有原生“Preview”整理按钮 | 通用 POST 保存 dict 已可写，但**后端保存零校验**（`SM:2555-2596` 只解析字符串/dict）。应在后端 `update_settings` 预校验中加分支：**拒绝包含 `/` 或 `\` 的模板、拒绝控制字符、未知 `{...}` 占位符给出明确错误或警告**，失败走原子拒绝（保持整批不写）。渲染端已有文件名清洗兜底（`utils.py:878-972`）。做完即删 3 个 `settings-edit-filename-*` 链接 |
| `download_path_templates`（下载路径模板） | preset 下拉 + custom 输入（与经典 `loraTemplatePreset` 对齐的预设列表），按 `lora` / `checkpoint` / `embedding` 三行（如需 workflow 视 Q1 定） | **安全口子**：后端 `calculate_download_relative_path` 只清洗首尾 `/` 和 `//`，**不拒绝 `..` 或盘符冒号**（`utils.py:765-851`）。后端保存预校验必须拒绝 `..` 段、绝对路径起始、非法文件名字符 `< > : " \| ? *`。preset 列表应从后端下发或前后端共享单一常量源。**做完即删 3 个 `settings-edit-pathtemplate-*` 链接**（详见 Part 4 第 1 条默认值不一致 bug） |
| `base_model_path_mappings`（Base Model → 文件夹名映射） | 键值对表格编辑器（`{baseModel}` 下拉/输入 → 目标文件夹名单行输入，可增删行） | **后端把 value 原样拼进路径**（`download_manager.py:207-208`），`/` 或 `..` 会改变目录层级！后端 `set()` 无校验 → 必须加薄校验：**键非空、值只允许单层安全文件夹名（无 `/`、`\`、`..`、非法字符）** |
| `priority_tags`（优先级标签） | LoRA / Checkpoint / Embedding 三 tab 编辑器；`GET /api/lm/priority-tags` 提供标签词库建议（接口已存在 `MRR:35`）；格式与经典兼容 `canon (alias1\|alias2), tag2` 或友好 chips 序列化 | 后端 parser（`py/utils/tag_priorities.py:35-86`）**静默容忍缺右括号、跳过重复 canonical**；严格校验只在经典 JS `priorityTagHelpers.js:107-152`。把这段校验移植到 Python 放进保存预校验（报缺括号/空 canonical/重复 canonical 具体位置），并在 Vue 内做即时行内反馈。做完删 `settings-bridge-priority-tags` |
| `download_skip_base_models`（跳过下载的 base models） | 带搜索的多选 chips 框（候选词库 `GET /api/lm/base-models`，`MRR:104` 已存在；允许输入候选外名称还是严格限定建议拍板） | 后端 `set()` 已 trim/dedup（`SM:1566-1592`），不校验词库——通用 POST 保存可用；若只存白名单严格校验可做薄校验。**做完即删 `settings-bridge-download-rules`** |
| `download_root_rules`（按 base_model / tag 路由下载根的有序规则） | 按模型类型分组的有序规则卡片列表：`match_type`（`base_model`/`tag`）+ `match` 多值 chips + `root` **下拉（选项严格来自该类型已配置根列表）** + 上移/下移/删除 | **陷阱**：后端 `set()` 会**静默丢弃** root 不在 `folder_paths`/`extra_folder_paths` 里或 base_model 不在词库的规则，却仍返回 `{"success": true}`（`SM:1632-1687`）。原生实现必须：① Vue 严格只让用户选合法根；② **后端加严格预校验，非法 rule 整批拒绝而非静默丢**，否则用户会误以为规则已保存。复杂度高，排在 B 档最后（不与 skip base models 混为一谈，它们是两套不同机制） |

### C 档 · 根目录管理与 Sidecar 存储（重启 / 磁盘迁移语义，放中后段单独批次做）

| 功能 | 后端现状 | 必须处理的坑与 UX |
|---|---|---|
| C1. **模型根列表增删改（`folder_paths` / `extra_folder_paths`）** | 无专用 CRUD 端点，用通用 `POST /api/lm/settings` 保存 dict（`{"loras":[abs...], "checkpoints":[...], "unet":[...], "embeddings":[...]}`）。目录选择/新建/校验 API **已就绪**：`POST /api/lm/browse-directory`、`create-directory`、`validate-path`（`MRR:48-50`） | **三条铁律**：① **独立模式**改 `folder_paths`；**插件模式** ComfyUI 主根来自宿主不可在 LM 乱改，`extra_folder_paths` 仅是 LM 额外可见路径（遵守仓库 AGENTS.md 与 `SM` 结构，UI 必须区分清楚）；② **保存后需重启后端扫描器才生效**（`set()` 不调 `_notify_path_settings_changed`）——UI 必须保存后显示明确的“重启后端生效”横幅，或做一个**薄后端增强**让 `folder_paths`/`extra_folder_paths` 变更也走 `_notify_path_settings_changed` 实时刷新扫描器（更优雅，但需在沙盒实测缓存重建开销）；③ 后端目前只查 `checkpoints∩unet` 重叠，**`extra_folder_paths` 与主根重叠未在通用 POST 路径校验**（`SM:2139-2143`）→ 补重叠预校验防重复扫描。**没有“改根路径时自动把文件搬到新目录”的后端 job**（经典也没有），UI 文案必须写清“添加/移除扫描根”，不要承诺搬移文件 |
| C2. **Sidecar 存储（`sidecar_storage_mode` / `sidecar_storage_path` + 迁移）** | 通用 POST 保存 `sidecar_storage_mode`（`alongside`/`centralized`）和 `sidecar_storage_path` 已就绪（`SM:2164-2169`，保存只刷新预览根、**不搬文件**）；迁移接口 `POST /api/lm/sidecars/migrate` 已就绪（`MH:5364-5419`），打开目录 `POST /api/lm/sidecars/open-location` 已就绪 | 原生流程建议：修改 mode/path → 提示“是否将现有 sidecar 迁移到新位置”（经典同样模式，`SMJ:3730-3768`）→ 确认后调 `/sidecars/migrate`（`{direction: "to_centralized"|"to_alongside"|"relocate_root", force: true, old_root?}`），展示 WS `/ws/fetch-progress` 的 `sidecar_migration_progress` 进度（或转圈等待）与最终统计（`moved` / `skipped` / `conflicts` / `errors`）。注意该 HTTP 调用是**同步长请求**，要给长超时和防重复提交，并在完成后刷新模型数据。集中存储目录若指向仓库内（`sidecar_storage_root` `_root_in_repo`）给出警告 |

### D 档 · About 三个工具链接的原生替代（做完即可删 3 个 About Bridge 链接）

| 原 Bridge | 原生替代方案与后端就绪度 | 建议规模 |
|---|---|---|
| `settings-open-update`（应用自更新 `updateModal`） | **原生「应用更新」弹窗**：后端 4 接口已就绪——`GET /api/lm/check-updates`、`GET /api/lm/version-info`、`POST /api/lm/perform-update`、`POST /api/lm/switch-channel`（`py/routes/update_routes.py:151-154`）。UI 包含当前/最新版本、release / nightly 通道切换、执行更新按钮与更新进度/重启检测。**先读 `static/js/` 里 `UpdateService.js` 确认 `perform-update` 是同步流式/轮询还是执行后重启断连**（实现时核对，沙盒**只测查版本与通道切换请求，绝不执行真实更新安装**） | 中等纯前端工作（后端零新增） |
| `settings-open-doctor`（诊断 `doctorModal`） | **原生「诊断 Doctor」弹窗/抽屉**：后端 5 接口已就绪——`GET /api/lm/doctor/diagnostics`、`GET /api/lm/environment`、`POST /api/lm/doctor/repair-cache`、`POST /api/lm/doctor/resolve-filename-conflicts`、`POST /api/lm/doctor/export-bundle`（`py/routes/misc_route_registrar.py:30-34`）。按经典 Doctor 页信息结构做简洁分组列表（检查项状态、一键修复缓存/解决冲突确认、导出诊断包），环境信息一键复制 | 中等纯前端工作（后端零新增） |
| `settings-open-help`（帮助 `helpModal`） | **原生「帮助」面板**（轻量）：① 当前新 UI 真实生效的快捷键速查表（以代码里的快捷键监听为准）；② 精选官方文档 / GitHub Wiki / Release 公网外链（公网链接完全合规，不跳本地旧 UI）。无需搬运经典 Help 里描述旧 UI 操作的截图段落 | 小工作量纯前端 |

做完 D 档 + 其余所有 Settings Bridge 清零后，`settings-open-full`（Open full settings）直接删除，About 分区最终变成干净的 3 个原生动作行（Help、Doctor、Updates）+ `settings.json` 位置行 + Environment 版本/复制信息。

### E 档 · 建议砍除 / 缓做 / 移出常规 Settings 的候选（请你拍板）

| 项 | 建议 | 理由 |
|---|---|---|
| `sticky_controls`（Keep Action Bar Visible） | **建议砍除（或先给 Vue 接上真实行为再决定）** | 已核实 **Vue `webui/src` 完全不读取**——做成原生开关点了无效果，违反 P1 真实功能原则 |
| `showcase_layout`（`gallery` / `vertical`） | **建议不搬入原生 Settings（或先给 Vue `ModelDetailSheet` 实现 vertical 模式）** | 同上，**Vue 前端未读取**；当前 Vue 详情是固定设计布局 |
| `use_portable_settings`（Portable mode） | **建议移出常规 Settings（或隐藏于高级区并提示需移动配置文件+重启）** | 安装/启动期存储位置开关，普通用户在弹窗里随手一改含义重，容易混淆配置写盘位置 |
| `enable_other_models` / `enable_workflows` / `enable_wildcards` 与 `workflow_path` / `wildcard_path` / `recipes_path` / `default_other_roots` | **与 Part 2 Q1 的非 LoRA 模块范围绑定决策** | 若这些模块页在新 UI 还没有原生页面，Settings 里放开关会引导用户去跳经典的模块页。若 Q1 选 A1（暂时隐藏模块页），这些开关可延后或不放进新 UI Settings；若 Q1 选 A2/B 再按需原生补。注意 `recipes_path` 保存时后端会**自动迁移磁盘目录**（`SM:2158-2163`），做时必须加目录迁移确认提示 |
| `example_images_path` 旁的“批量下载全库示例图”按钮（经典 `exampleImagesDownloadBtn`） | **建议单独作为小增强项排期，不阻塞 Settings Bridge 删除**（S1 的 `example_images_path` 保存本身已经原生） | 这是动作按钮不是 Bridge；它的下载触发与进度在经典里调用特定任务接口，若要保留该一键能力，可在 Library 后续批次用现成下载任务接口加一个小按钮，或合 main 后补 |
| `example_images_download_*`（并发数/尺寸/冷却共 7 个高级键）、`bulk_refresh_*` / `rate_limit_*`（限流与批量刷新参数）、`hash_chunk_size_mb`、`anima_lora_block_remap` | **不进常规 Settings UI（保持默认值 / 高级 JSON 或隐藏配置）** | 这些在 `DEFAULT_SETTINGS` 但**经典 Settings 模板里也没有界面控件**（属于内部调优默认值），无需在新 UI 补界面 |

---

## 4. 审计顺带发现的「现有代码 / 后端」具体问题（建议修复清单）

1. **【数据展示不一致，涉及我们刚写的 S2】路径模板默认值 Python 与经典 JS 不一致**：
   - Python `DEFAULT_DOWNLOAD_PATH_TEMPLATES`（`py/utils/constants.py:321-328`）：`lora`、`checkpoint`、`embedding` **三者默认都是 `'{base_model}/{first_tag}'`**；后端实际下载路径计算 `settings_manager.get_download_path_template`（`py/services/settings_manager.py:2506-2552`）→ `download_manager.py:196` / `utils.py:779` 用的就是这套默认值。
   - 经典 JS `DEFAULT_PATH_TEMPLATES`（`static/js/utils/constants.js:364-378`）写的是 `checkpoint: '{base_model}'`、`embedding: '{first_tag}'`；经典前端加载时合并 JS 默认值，所以经典设置框显示的值和后端未落盘时的真实下载默认值可能不一致。
   - **影响**：我们 S2 在 `AppSettingsDialog.vue` 的只读路径模板摘要里照搬了 JS 常量（`checkpoint: {base_model}`、`embedding: {first_tag}`），当用户从未保存过 `download_path_templates`（后端 `{}`）时，摘要显示的默认值**不是后端真实生效值**。
   - **修法**：在批 1 或模板原生编辑落地时，把 Python 默认值对齐单一事实源（后端 GET settings 直接下发合并默认值后的生效 `download_path_templates`，或前后端共用一致的默认值映射），并同步修正 Vue 摘要回退表 + 测试。
2. **【安全/原子性】模板与路径映射保存零后端校验**：
   - `download_path_templates` 不拒 `..` 与非法文件名字符、`base_model_path_mappings` 不拒 value 中的 `/` 或 `..`、`download_filename_templates` 不拒 `/\`。建议按 Part 3 B 档在 `SettingsHandler.update_settings`（`py/routes/handlers/misc_handlers.py:1989-2055`）的原子预校验阶段新增统一验证函数，**失败返回 `success:false`（或 400 JSON）且整批零写入**（保持我们已经修好的原子语义）。
   - 注意当前错误通道：预校验失败返回 **HTTP 200 + `{success:false, error}`**（`MH:1995-2018`），业务异常（如路径重叠 `ValueError`）冒泡为 **HTTP 500 纯文本**（`MH:2053-2055`）。前端 `saveAppSettings` 已对 `success:false` 抛错（`webui/src/api/lora.ts:490` 已核实），新加的预校验也沿用抛 `ValueError`/预检 `success:false` 统一封装，避免前端拿到非 JSON 报错。
3. **【通用写入口无键名保护】`POST /api/lm/settings` 接受任意 key**（`SettingsManager.set` 直接写 `self.settings[key]`，仅跳过 `RUNTIME_ONLY_SETTING_KEYS`）——键名拼错也会落盘进 `settings.json`。做新字段时键名必须严格对照本文档核对；可选在预校验层加轻量未知键警告或白名单（白名单需注意后端非 `DEFAULT_SETTINGS` 键如 `card_blur_amount`、`hide_early_access_updates` 也是合法持久键，别一刀切只放 `DEFAULT_SETTINGS` 导致误拒！）。
4. **【静默丢弃】`download_root_rules` 与 `metadata_provider_order` 的非法值不报错而是静默修正**（前者 `set()` 丢规则仍返回成功，后者非法字符串静默 fallback 到默认 provider 顺序）——原生 UI 除严格限制选项外，服务端预检应显式拒绝非法输入。
5. **【死代码清理小项】**：`agentEnrichRunner.ts` 的 `buildEnrichSettingsBridgeUrl` 已无调用方可删；`FilenameTemplateDialog.vue` 的 `openLegacy` 兜底在父级均绑了 `@open-settings` 后不可达，可改为直接 `ui.openSettings('general')` 原生兜底以彻底消除该路径上的 `legacyUrl` 引用。
6. **【重启语义提示一致性】**：目前 `example_images_path` 在 S1 原生保存后**不会弹重启提示**，而 `/example_images_static` 静态路由只在服务启动时注册（`py/lora_manager.py:164-171`）——非空路径变更后页面里引用静态路由的地方需重启才能直接访问（虽然 URI/open-mode 处理部分路径）。做批 1 时建议在所有“需后端重启”的字段旁或保存结果里给出统一、克制的一行提示（tooltip 或保存后内联状态，遵循 P1 不做常驻解释段）。

---

## 5. 推荐施工批次（每批独立可测、可提交、不破坏过渡可达性）

> 原则：一批里“先让原生功能上线并验证可用，再删除对应的 Bridge”，**绝不先删 Bridge 再补原生**；所有 Bridge 到合 `main` 前最后一批全部清零。文案新键只进 `en.json` 或复用现成键，不跑非英同步。

### 批次 0（前置 10 分钟级小清理，可并入批 1）
- 修 Part 4 第 1 条路径模板默认值回退（与后端 `DEFAULT_DOWNLOAD_PATH_TEMPLATES` 对齐）并补单测。
- 删死代码 `buildEnrichSettingsBridgeUrl`；把 `FilenameTemplateDialog` 的 `openLegacy` 兜底改为原生 `ui.openSettings('general')`。

### 批次 1（A 档快赢 + 立即可删的 Bridge）——纯前端、无后端新端点
1. General：`civitai_host` 下拉、Downloads 组（`download_backend` + 条件 `aria2c_path`）、Proxy 卡（含 `proxy_password` 只写/`__DELETE__` 清除/`proxy_password_set` 胶囊）、Backup 卡（`backup_auto_enabled`、`backup_retention_count` + 导出 ZIP / 上传 ZIP 导入确认 / 状态与打开目录 4 个现成 API）。
2. Interface：分批融入现有卡片或新增 1–2 张紧凑分组卡（`model_name_display`、`card_info_display`、`mature_blur_level`、`show_version_on_card`、`card_preview_cycle_interval`、`lora_syntax_format`、`include_trigger_words`、`model_card_footer_action`、`card_blur_amount`、`use_new_license_icons`、`tag_sort_order`、`group_by_model`）——遵循 S-V2 收敛视觉（左标签右控件/Switch/Select，避免重蹈大卡片喧宾夺主）。
3. Library：4 个 `default_*_root` 原生下拉（读真实 roots API）→ **完成后删除 `settings-library-model-paths-bridge`**；补 `version_grouping`、`hide_early_access_updates`、`hide_paid_updates`、`unknown_base_model_routing`、`price_tracking_enabled`/`price_check_ttl_hours`、Metadata 4 配置（含严格 2 值 `metadata_provider_order` 下拉、`metadata_refresh_skip_paths`）+ Metadata Archive 状态/下载（WS 进度）/移除卡。
4. Organization / ComfyUI Nodes 简单项：`skip_previously_downloaded_model_versions` Switch、`auto_organize_exclusions` 列表编辑器（完成即删 `settings-bridge-auto-organize-exclusions`）、`send_to_workflow_exclusions` 原生双列表（完成即删 Nodes 分区 2 个 S2W Bridge，`nodes` 分区实现全原生零 Bridge）。
- **验收**：每个新键真写后端且重开 Settings 回显正确；开关确实触发预期后端行为（代理刷新、metadata provider 重建、备份导出下载文件）；原子预校验不被绕过；Vitest/typecheck/经典套件全绿；Bridge 链接删减后键盘 Tab 与焦点管理仍正常。

### 批次 2（B 档 模板与整理规则编辑器 + 薄后端预校验）——补 Python 校验测试
1. 后端：新增 `py/services/` 或 handler 内共用的纯函数校验器（文件名模板、路径模板、路径映射值、优先级标签语法、下载根规则严格校验），接入 `update_settings` 原子预检阶段（带完整 pytest：合法通过、非法整批拒绝不写盘、`..`/非法字符拒绝、规则不静默丢弃）。
2. 前端：文件名模板原生编辑（替换只读框 → 删 3 个 `settings-edit-filename-*`）；路径模板 preset+custom 原生编辑（→ 删 3 个 `settings-edit-pathtemplate-*`）；Base Model 路径映射表；优先级标签编辑器（词库建议 + 校验 → 删 `settings-bridge-priority-tags`）；`download_skip_base_models` 多选（→ 删 `settings-bridge-download-rules`）；最后做 `download_root_rules` 有序规则编辑器。

### 批次 3（C 档 模型根列表管理与 Sidecar 存储迁移 + D 档 原生工具弹窗）
1. C1 根管理面板/对话框（复用 `browse-directory`/`create-directory`/`validate-path`，区分独立 `folder_paths` 与插件 `extra_folder_paths` + 重启横幅或后端实时刷新增强 + 重叠预校验）+ 确认 Vue `FolderRail` 根管理无跳经典文件夹管理弹窗残留。
2. C2 Sidecar 存储模式/路径 + 迁移确认对话框（WS 进度/长请求防重 + 统计结果展示）+ 打开目录。
3. D 档三个原生面板：Doctor（5 个现成 API）、应用自更新 Updates（4 个现成 API，先核对 `UpdateService.js` 更新进度与重启机制）→ 分别删除 `settings-open-doctor` / `settings-open-update`；Help 原生轻量面板或公网文档方案 → 删除 `settings-open-help`。
4. **总清桥闸口**：检查全局 `grep` 确认 Settings 内所有 `classicBridgeHref` / `classicModalHref` / `ui=legacy` `<a>` 清零 → 删除 `settings-open-full`、删除不再使用的 helper 函数。

### 批次 4（按 Part 2 Q1/Q2 决策处理顶栏 7 模块入口与切换器 → 稳定性回归 → i18n 收口 → 合 `main`）
1. 执行 Q1 对顶栏 7 个模块入口的处理（A1 隐藏未重做入口 / A2 保留经典多页导航 / B 的 7 个模块 Epic）。
2. 执行 Q2 对 `webui_ui_mode` 切换器与经典 `ui=legacy` 桥（`webui_next.py`、cookie、Settings `Interface version` 项）的收尾；让 Vue `/loras` 兼容映射或清理外部传入的旧 `?open=` 深链参数。
3. 全功能在纯新 UI 下端到端稳定性回归（含深浅色、多预设、多语言切换现有语种、键盘/焦点/深链、插件模式与独立模式两种部署形态）。
4. **i18n 收口（此时才做）**：冻结文案后统一跑 `scripts/sync_translation_keys.py`、清理既有 `[TODO: Translate]`（本轮 F09/S-V2 积累的 9 个 + 收尾批次新增键）并按要求完成翻译；翻译与棘轮测试全绿。
5. 最终 `typecheck` + Vue 全量 + 经典 JS 全量 + 后端 pytest 全绿，`static/webui` 构建新鲜，向 `main` 提 PR 合入。

---

## 附：推荐立即先跑的最小闭环（批 1 里最划算的第一步）
如果先拍板 Q1/Q2 的小子项不想等，也可以**先开工批 1 中完全不受 Q1 影响的部分**（General 下载源/下载后端/Proxy/Backup + Interface 已确认消费的卡片与语法开关 + Nodes 的 `send_to_workflow_exclusions` 双列表以立即清掉 Nodes 2 个 Bridge + 批次 0 小修复），把 `default_*_root` 等 Library 部分紧接其后。这样第一刀就能删掉至少 2–3 个 Bridge，并让用户日常高频项先在原生落地。

---

## 6. 施工进度追踪

- [x] **审计与 Q1 拍板（2026-12-25）**：审计落盘；Q1 拍板选 **A1**（本轮合 main 只承诺 `/loras` 新 UI 零跳旧 UI，7 个未重做非 LoRA 模块入口于批 4 在新 UI 顶栏暂隐）。Q2（`Web UI version` 切换器与 `ui=legacy` 桥去留）留待批 4 前拍板。
- [x] **批次 0（已落地）**：路径模板摘要默认值回退对齐 Python 后端默认值；删死代码 `buildEnrichSettingsBridgeUrl`；`FilenameTemplateDialog` 兜底改原生 `ui.openSettings('general')`。
- [x] **批次 1A 首批（已落地）**：General `civitai_host`、`Downloads`（`download_backend` + 条件 `aria2c_path`）、`Proxy` 卡（含只写密码与 `__DELETE__` 清除）、`Backups` 卡（自动备份、保留数、导出 ZIP、导入 ZIP 确认+重启提示、打开目录）；ComfyUI Nodes 的 `send_to_workflow_exclusions` 原生双文本域（**已删除 Nodes 分区 2 个 Bridge，Nodes 分区已全原生零 Bridge**）。剩余跳经典 `<a>` 14 个。
- [x] **批次 1A 剩余部分（已落地）**：Interface 新增原生布局/语法/排序控件组（跳过 Vue 未消费的 `sticky_controls`、`showcase_layout` 假开关）；Library 新增 4 个 `default_*_root` 真实 roots 下拉（**已删 `settings-library-model-paths-bridge`**）、Version scope 与价格跟踪、Metadata 提供商顺序/跳过路径/Archive 状态下载移除卡（`enable_metadata_archive_db` 由下载/移除动作后端自动置位）；Organization 新增 `skip_previously_downloaded_model_versions`、`auto_organize_exclusions` 与 `download_skip_base_models`（删对应 2 个 Bridge）。沙盒实测各分区跳经典链接：General 0 / Interface 0 / Library 0 / Organization 1 / About 4（批 2、批 3 已清零）。
- [x] **批次 2（已落地）**：
  - 后端新增 `py/services/settings_validation.py` 并接入 `SettingsHandler.update_settings` 原子预检：文件名模板、路径模板（额外拒绝 `..` 段、绝对/首尾斜杠、`//`）、基础模型目录映射（强制单段安全目录名）、优先级标签（括号配对 + canonical 非空/去重）与下载根规则（非法 `match_type`、空 `match`、未知根模型或不在已配置根内的 `root` 不再静默丢弃，直接返回 `{success:false, error}` 整批零写入）。新增 pytest 单测与 HTTP 原子拒绝测试。
  - Organization 文件名/路径模板改原生行内编辑 + preset 下拉（保存合并保留 `workflow`/`other` 等其它类型键）+ 占位符点击光标插入，删掉全部 6 个 `settings-edit-*` 小图标链接；新增基础模型目录映射表、优先级标签三类型 tab + 词库建议、按类型有序下载根规则编辑器（上移/下移/删除、根下拉仅列已配置根）。**Organization 分区跳经典 `<a>` = 0**。
- [x] **批次 3（已落地）**：
  - Library `Model paths` 增加 `Manage folders` 原生弹窗（`ModelRootsDialog`：`POST validate-path` 校验后添加、删除、checkpoint/unet 重叠拦截；standalone 写 `folder_paths`、插件模式只写 LM 自有 `extra_folder_paths` 不动宿主根；保存后明确提示重启服务生效）。
  - Library 新增原生 `Sidecar storage` 卡（`sidecar_storage_mode` / `sidecar_storage_path` 纳入统一草稿保存、打开目录、`Migrate sidecars` 二次确认弹窗带迁移结果统计展示）。
  - About 删除 `Open full settings`（`settings-open-full`），将 Help / Doctor / Updates 改为 3 个原生弹窗：`HelpDialog`（代码核实的真实快捷键 + 官方公网文档链接）、`DoctorPanelDialog`（真实 5 项诊断、环境信息与复制、只读 ZIP 支持包导出、重建缓存/修重名文件二次确认）、`AppUpdateDialog`（真实只读版本与更新检查、release/nightly 选择、切换通道与执行更新均需二次确认，成功后用户手动 Reload）。
  - 清理 `classicModalHref` 与 `bridgeNewTabHint`。**Settings 弹窗内 `<a>` 标签总数实测 = 0（全分区）**，子弹窗打开期间 Settings 全局键盘监听不抢占 Esc/快捷键。
- [x] **批次 4 已拍板 A1 部分（已落地）**：新增 `webui/src/app/moduleNavVisibility.ts` 的 `SHOW_CLASSIC_MODULE_NAV = false`，在 `AppHeader.vue` 的单一 `navItems` computed 同时过滤桌面与移动导航，暂隐 7 个非 LoRA 经典模块入口（沙盒实测顶栏 `text: "LoRAs", links: ["/loras?ui=next"]`）。非 LoRA 专属开关不进新 UI Settings 保持不变。模块直接 URL 仍可访问以便有意对照；后续模块 Vue 化或需临时恢复对照链接时改 `SHOW_CLASSIC_MODULE_NAV` 即可。
- [x] **Q2 已拍板 A（2026-12-25）**：两套 UI 并行过渡一段时间。General 的 `Web UI version`（Studio Console / Classic）切换器（`webui_ui_mode`）、`lm_ui_next` cookie 同步与 `webui_next.py` 的 `ui=legacy` / `ui=exit` 参数机制**全部保留不删**。用户主动选 Classic 并保存可切回经典；Settings 内被动跳旧 UI 的链接已清零。
- [x] **自更新开发仓库保护（2026-12-25，已落地）**：`UpdateRoutes._self_update_block_reason` 在 `perform-update` 和 `switch-channel` 最前端拦截以下情况并返回 **HTTP 403 `{success:false, error}`**（不触碰任何 git/文件 I/O）：① `LORA_MANAGER_DISABLE_SELF_UPDATE=1`（或 true/yes/on）环境变量；② 有效 Git 仓库处于非 `main`/`master` 分支（如开发分支 `feature/*`）；③ 存在未提交的已跟踪源码改动（`repo.is_dirty(untracked_files=False)`）。正常用户安装（干净的 main/master、detached release tag、ZIP 安装）不受影响。`AppUpdateDialog` 显示安装方式行（`Git · 分支 · hash` 或 `ZIP package`），收到该保护错误后禁用 Update / Switch 按钮防止重复点击。新增 pytest 与 Vue 测试覆盖。
- [x] **完整新 UI：7 个非 LoRA 模块一次性全原生落地（2026-12-25，拍板完整方案先行、完成前不合 main）**：
  - **路由与并行外壳**：`PREVIEW_PAGE_PATHS` 扩充为 8 个原生页面路径（`/loras`、`/loras/recipes`、`/checkpoints`、`/embeddings`、`/other`、`/workflows`、`/wildcards`、`/statistics`），均走原有 opt-in 机制（`lm_ui_next` cookie 或 `?ui=next`）。未 opt-in 访问这些 URL 仍由经典模板响应，`?ui=legacy` 单次绕过与 General 的 `Web UI version` 切换器原样保留（Q2 A 并行）。`tests/routes/test_webui_next.py` 已改为锁定这 8 路径白名单，并参数化实测每条路径的“未 opt-in 走经典 / `ui=next` 走 SPA / 已 opt-in 加 `ui=legacy` 走经典且不清 cookie”。
  - **顶栏**：`moduleNavVisibility.ts` 的 `NATIVE_MODULE_ROUTES` 映射全部 8 个模块 key → 路由名；`AppHeader.vue` 桌面与移动菜单对已注册模块渲染内部 `<RouterLink>`，高亮随当前路由变化，隐藏兜底开关 `SHOW_CLASSIC_MODULE_NAV=false`。新 UI 顶栏跳经典 `<a>` = 0（沙盒实测 8 个链接 href 全部为 8 条原生路径）。
  - **共享基元**：新增 `webui/src/components/shared/ModulePageShell.vue`（页头/搜索/筛选插槽/顶部细进度条/骨架/错误/空态）与 `MediaCard.vue`（封面比例/NSFW 模糊/徽标/标签/hover 操作层不遮挡卡片点击），复用既有 `ModelCardSkeleton.vue`。
  - **模型库家族（Checkpoints / Embeddings / Other）**：`webui/src/api/modelModules.ts` + 共享参数化引擎 `webui/src/features/models/ModelFamilyView.vue` 与 3 个薄入口视图；目录树侧栏（`FolderTree` 适配 dict tree）、子类型 pills（checkpoint/diffusion_model 与 VAE 等 other 子类型）、base_model/tag 多选筛选、Favorites/Excluded/Unexclude、分页排序；自绘轻量详情 Sheet（`/metadata` + `/model-description` + `/versions` 版本下载、预览图轮播与上传/URL 换封面、tags/notes/NSFW/base_model/描述保存且全部传对 `prefix`、懒算 SHA256、`rename`/`move`/`exclude`/`delete` + Undo、批量标签/底模/移动/删除）；Other 的 `enable_other_models` 关闭引导卡与 `noPaths` 引导卡完整实现。
  - **Workflows**：`api/workflows.ts` + `WorkflowsView.vue`（`enable_workflows`/`workflow_path` 原生引导与配置、文件夹侧栏、搜索/排序/tags/base_model/Favorites/Excluded、卡片收藏与一键复制/下载 JSON、`send-to-comfy` 仅非 standalone 显示）；详情弹窗 `Overview`（名称/tags/备注/modelDescription 编辑保存、换预览、重命名去扩展名、移动到目标绝对目录、排除、强确认删除）+ `Nodes & models`（node_classes / model_refs 可视化）+ `Workflow JSON`（只读查看、复制、下载、带 `base_sha256` 的在线 JSON 编辑保存与 409 冲突提示）。**按后端已知缺陷不给 Workflow 提供删除 Undo**（`pending_delete_handler` 缓存恢复不识别 `workflow` 类型）。
  - **Wildcards**：`api/wildcards.ts` + `WildcardsView.vue` + 详情/激活设置/手动目录面板 3 个子组件（按仓库现有模型化通配符管理器实现，非文本行编辑器——后端无在线保存文本接口）：启用/路径引导、搜索资源名或 effective keys、格式/激活徽标、一键 Activate/Deactivate、批量激活/停用、导入本地 `.zip/.txt/.yaml/.yml/.json` 文件（接通用 `/import` 接口，经典 UI 此前未接）、手动目录 `manual.entries` 与 `runtime_conflicts` 只读查看；详情弹窗 keys 列表过滤 + `/entries` 值分页浏览 + `__key__` 引用复制（`reference_problem` 禁用提示）+ 前端随机抽值预览 + Source 只读原文；激活设置 namespace/aliases 实时 `__ns/key__` 预览与 409 `conflicts` 详情展示。
  - **Recipes**：`api/recipes.ts` + `RecipesView.vue`（层级文件夹侧栏、收藏/base_model/LoRA 可用性/Has workflow/排序/标签 include-exclude 筛选与分页、Scan/Refresh、卡片 x/y LoRA 可用徽标与收藏星/发送 syntax、批量删除）；详情弹窗标题/tags/source_path/favorite 白名单保存、Prompt 编辑保存合并完整 `gen_params`、Strip `<lora:>` 复制、参数网格、Resources 状态与 CivitAI 外链、Share 分享图导出与本地 JSON 导出、删除确认与 Undo；两步导入弹窗（上传图片或 URL/本地路径 → `/analyze-*` → 确认 name/tags/LoRA/重复提示 → `/save` 严格 FormData JSON 序列化字段）。不直接改 `recipes_path`（避免触发后端整目录自动迁移）。
  - **Statistics**：`api/stats.ts` + `StatisticsView.vue` 与零依赖内联 SVG 图表组件（Donut、堆叠柱状、多折线面积图、横向柱、sqrt/log10 散点）5 个 tab（Overview / Usage Analysis / Collection / Storage / Insights），修复经典页 Usage Rate/Unused Models 漏算 `unused_embeddings` 的口径瑕疵；Insights 按 `statistics.${key}.title/description/suggestion` 带参翻译。
  - **Settings Library 同步原生开放**：新增 `Module libraries` 卡（`enable_workflows`、`enable_wildcards`、`enable_other_models` 三个原生开关与 `workflow_path`、`wildcard_path` 两个路径输入，纳入统一草稿保存与搜索索引），对应顶栏 `settingKey` 入口随原生开关自动显示。
  - **测试与真实沙盒验证**：Vue `typecheck` 0 错；全量 Vue Vitest **150 文件 / 1252 全过**（i18n 字面量 key 检查通过、3 参棘轮 ≤663 不变、按钮顺序契约通过）；经典 JS **284 文件 / 2768 全过**；相关 pytest **151 全过**；`check_webui_build.mjs --verify` 通过（46 个构建文件）；`en.json` 新增 `modulePages` 下 275 个键（2 空格原地插入，未跑非英同步）。沙盒 8210 在 `/tmp` 隔离目录造真实扫描数据（LoRA 4、Checkpoint 5、Embedding 4、VAE 2、Workflow 3、Wildcard 3、Recipe 3）实测：顶栏 8 链接全部原生 SPA 切换、8 个模块 URL 直接硬刷新仍由 SPA 渲染、所有页 `<a href*="ui=legacy">` = 0、无 `modulePages.` 未解析键、label 字号全部 ≥11px 且无横向溢出；通配符真实激活→查值→停用还原、6 类详情封面点开与 Esc 关闭、工作流 JSON 查看、统计 5 tab 切换均通过且 0 未捕获异常；测后沙盒设置已通过 API 还原并关闭沙盒。截图存于 `/tmp/lm-audit-shots/full-ui/`。
  - **E2E 中修掉的真 UI 问题**：`MediaCard` hover overlay 外层原为 `absolute inset-0` 且 `@click.stop`，透明态也会拦截封面点击导致点图片打不开详情；已改为外层 `pointer-events-none` 仅占右上角，内层按钮容器 `pointer-events-auto`。
- [ ] **后续待办（非本轮阻塞项，待用户验收完整新 UI 后迭代）**：
  - 按用户验收反馈迭代各新模块细节（更高阶的经典锦上添花项如 Hash 重复清理向导、完整 DownloadWizard 对 VAE/Embedding 类型映射修正、工作流 LoRA 引用深度匹配、Recipes 缺失 LoRA 一键批量下载联动等）。
  - 后端小修候选（需用户拍板后单独提）：在 `pending_delete_handler._MODEL_TYPE_GETTER_NAMES` 补上 `workflow`，恢复 Workflow 删除后的缓存一致 Undo 能力；Wildcards 若需“在线编辑文本写回文件 / 服务端随机展开”需另增后端接口；Statistics 若需 7/30/90 天时间范围切换需后端 timeline 接口支持 `days` 参数。
  - 待并行期结束正式退役旧 UI 时，再移除 `Web UI version` 切换器、`lm_ui_next` 预览分流中间件与 `bridge.ts` / AppHeader 内残留经典链接分支及经典 `static/js`/`templates` 死代码。
  - i18n 非英同步与翻译收口（按用户指令延后到 UI 稳定后统一执行官方脚本与翻译）。
  - **仍只在 mock/沙盒 Cancel 验证、未在真实磁盘实测的维护操作**：`doctor/repair-cache`、`doctor/resolve-filename-conflicts`、`sidecars/migrate` 真实移动文件（`perform-update` / `switch-channel` 在正常安装形态上的真实执行同样未在本仓库实跑，但开发分支保护已在沙盒实测生效）。
