# Synapse 文件夹工作流与数据保护 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 取消脉络图磁盘恢复副本，保留可靠的本地保存和单篇关闭语义，将定稿与浏览边界收窄到文件夹，以课题只读检索代替混合浏览，为后续单写同步划清接口。

**Architecture:** 保留每课题一库、一套主进程历史协调器和统一的提交次序。由主进程核实文件夹归属，所有进入请求在改变页面之前做同一判定；检索结果与可编辑列表分离。同步是独立工程，不成为本地保存的前提。

**Tech Stack:** Electron 44、TypeScript、React 18、better-sqlite3 / SQLite FTS5、Zod、Vitest、Playwright；开发以 Node 24 为准。

**Spec:** [需求 R01–R31、UI01–UI05、决策及待决定事项 D1–D10、验收 V01–V12（含 V08a–V08m）](../../design/2026-12-14_folder-workflow-requirements.md)

## Global Constraints

- 需求正文决定目标和验收；本计划安排先后，不记录运行进度。执行 [AGENTS.md](../../../AGENTS.md#文档) 与 DevTroupe 工作流。续接先核 `.zcode/dev-troupe/folder-workflow/CURRENT.md` 的基线、授权和下一项；缺交接按[开工规则](../../DEV-SETUP.md#6-首会话开工)处理。复选框用于提取任务，不凭勾选、历史报告或任务编号重派工作。
- D1–D3、D8–D10 及 R01–R26 是已确认的本地需求。实施方案须按现有入口细化并独审，获准后才实施。新冲突只暂停受影响的步骤。D4–D6 不阻塞本地版本；[D7–D10](../../design/2026-12-14_folder-workflow-requirements.md#83-阅读与笔记的决定和未决事项) 分别约束 PDF 选字和复制、定稿入口、公式写法和三类笔记的输入法行为。D7 的选文和跨行复制按 [RW2](2026-12-23-reading-and-notes.md#rw2-栏间边界与连续引文) 分项推进；WPS 手势对照另核。D9 不指定排版库；选型、许可与接入条件见 [RW5](2026-12-23-reading-and-notes.md#rw5-公式编辑与排版选型)。路径以仓库根为基准；拟新增项不是现有实现。
- 除 [ADR-0038](../../adr/0038-note-formula-rendering.md#依赖与构建边界) 单独获准的笔记公式排版依赖外，不新增依赖。不降低 Electron 隔离；renderer 仅通过 `window.api`，共享契约单源在 `src/shared/`。SQL 预编译绑定，FTS 使用 `escapeFtsQuery`。本地批次不新增网络请求、服务端、后台同步、密钥迁移或数据库迁移。
- 源文件 ≤500 行、repo ≤300 行、renderer 组件 ≤250 行、测试件 ≤500 物理行；存量行数锁只降不升，拆分时连带迁出对应注释。一个文件一个主要写入者。
- 既有测试是合约。与新产品规则互斥、只保护退役内部实现的断言按 [AGENTS 测试纪律](../../../AGENTS.md#测试纪律)逐项审核。先建等强替代再迁移；不得删减负例、跳过测试或放宽守卫。旧断言、共享面、脚本和锁文件未经相应裁决不得改。新行为先红后绿，等价重构先核特征及反例。
- 正常退出、失败留稿、结果未知核实、历史调用身份、课题隔离、总评先读后写和输入法保护贯穿所有批次。没有真实生产路径的防御性扩展，不进入实现。

---

## 1. 分期、依赖与停点

| 阶段 | 可交验的结果 | 前置条件 |
| --- | --- | --- |
| L0 基线 | 现状证据、未验事项和旧合约逐项归类 | 开发前核对当前树，不套用旧验收结论 |
| L1 运行期保护 | 编辑契约、保稿和磁盘载入逻辑分开 | L0；保留无盘保稿依据 |
| L3b 总评与 #29 调序 | 保存结果可核实，结构写回滚由原真窗入口验证 | 分别按 Task 2、Task 3 串行执行；不依赖磁盘恢复退役 |
| L2 磁盘恢复退役 | 停止全部副本读写，移除专用入口，不清理存量文件 | 按 Task 4 逐项验证保留义务，不整体删除混合测试 |
| L3 其余本篇生命周期 | 关闭、单篇确认、灰点提示和历史按实例一致 | 接续总评修复；与 L2 不并写共享退出面 |
| Task 6 前置：治理与保存试点 | G 收窄工单维护面，P 验证退出和切课题共用的写入等待与复查 | L1–L3；G → P。P 不改退出与切换各自的失败决定，不是新定稿入口 |
| Task 6（L4–L5）文件夹工作流 | R16：文献库只显示当前夹。打开、写入、撤销和定稿使用同一归属 | G、P 完成或对非必要简化有明确保留结论；先验证未经允许不能跨夹，再启用来源夹定稿与成功切换。执行 D1、D2 |
| Task 7（L6）课题检索 | R17–R19：只读定位，打开结果复用 Task 6 的进入流程 | Task 6 交付当前夹查询和统一导航；不重新实现文件夹选择或定稿 |
| Task 8（L7）工具栏 | 三个视图共用文件夹定稿，阅读器另保留本篇保存 | Task 6 的命令、Task 7 的检索范围、Task 5 的本篇状态；先按[工作区布局](../../design/2026-12-14_folder-workflow-requirements.md#工作区布局整体界面改造)区分公共和页内操作，执行 D3，不在此批迁移目录 |
| Task 9（L8）同版验收 | 同一版本核验本地功能和交付要求 | 本地批次全部集成，未验项目分列 |
| [测试系统专项](#测试系统专项linux-真窗单轮收尾) | Linux 真窗按轮保存证据，回收已核实的测试环境，分开核验遗留轮次 | 固定 Task 9 本地基线后、UI01 前独立实施。按 G0.5 验收本轮自动清理与会话检查 |
| 整体界面改造与专项验收 | UI01 目录、视图与控件，UI02 卡片、直接操作和占槽走线，集中视检 | 接续测试系统专项。原型只作参考，不代替真实应用验收 |
| [交互修复与联合验收](#交互修复与联合验收) | UX0–UX8 分批解决操作迟滞、年月定位、拖卡与连线、选字、标注删除及界面问题；UX9 同版验收 | 接续集中视检；先记录未改版的真实操作。原有局部验收不替代 V08a–V08g |
| [阅读与笔记专项](2026-12-23-reading-and-notes.md#1-交付顺序) | 从选字、回查和定稿进入本地集成，按连续科研操作的结果安排后续修复 | 接续 UX9 的本地基线，不把 V08e 当作 V08i 的结论。RW0–RW7 的依赖、独立交付条件与未决项只在专项中维护。 |
| [系统架构优化](2026-12-27-system-architecture.md) | SA1 统一编辑内核，SA2–SA6 分步简化草稿、回执、应用判定、图历史及进程接线，SA7 核对集成 | 从 RW6.6 暴露的 R05 差异进入，SA1 交回 RW6.6 验收；不等待 RW7、Windows 或同步工程才开始。其余整理按各自依赖选择，不成为 RW6.6 的前置条件。 |
| Task 10（SYNC）独立同步工程 | 单写交接、离线补传、最新状态重建、手动交换退出条件 | 按 D4–D6 分项核实，另需网络与安全决策及实施授权 |
| BACKUP 独立备份工程 | 完整备份、离线恢复与误删恢复能力 | 按 D4、D6 确认恢复范围与权限，不依赖同步服务，不阻塞本地验收 |

取消「全部文献」属于建立单一当前夹的工作，不以后续检索界面为前提。任务可分别评审，
但 Task 6–8 必须合并验收：不得发布旧入口仍可绕过、主进程仍全课题清史或检索替代尚未提供的版本。
不引入长期双轨或发布开关。子步骤用 `T6.1` 等带任务号的标识；同步工作只用 `SYNC-` 前缀。

### 批次范围与会话分工

一个**交付单元**解决一个能单独验收、拒收或回退的问题。一次**实施批**围绕一条完整操作路径，连续交付多个相邻单元。基线、反例、实现、回归、文档与审查都是该单元的工作，不各算一项。独立验收以能回答一个验收问题为准，不按命令、平台数或报告份数计数。

**开批与续做。** 先说明本批要让用户从哪里开始、完成什么操作、用什么结果验收。按需求、权限和依赖选取这条路径上尚未交付的相邻单元，不预设数量。条件满足就连续推进；一项受阻，继续不依赖它的已授权工作。按[单会话任务量](../../../AGENTS.md#工作流)为独审、返工、验收和交接留出空间，必要时在完整单元之间收口。

**从局部验证转入集成。** 先核对已有结果是否适用于当前版本。只为尚未满足的验收要求、正式入口可复现的问题或会改变处理决定的疑点补测。路径上的已确认缺陷已处理、必要检查已有结论后，不再追加相似样本，转入累计差异和集成条件核对。缺材料、平台或授权的项目标明未验，只暂停依赖它的结论。集成前核对暂存、未暂存和新增文件各自的用途、依赖与验证依据；归属不明的改动不混入交付，也不自行还原。阶段验收按 [Task 9](#task-9-8-l8同版验收与发布限制) 与适用专项执行。

| 负责人 | 一次交付的工作与交接条件 |
| --- | --- |
| 主控 | 选定本批成果、顺序、验收条件和每个文件的写入者。裁决冲突，安排测试时段，维护或明确委托现行说明和工单，核实际差异、原始结果与未验范围。小改可直接做。 |
| 调研岗、规划岗 | 只查会改变方案的事实。互不依赖的只读问题并行查，返回入口、证据和影响。已有适用方案直接复用；有实质取舍时由规划岗比较。复杂行为先核真实入口与相邻声明，列允许、拒绝、已接收操作及状态迁移。 |
| 执行岗 | 一名执行者负责一个完整单元或一组同类小改。接收需求、基线、可写路径、负例和停点。先验原保护，核实红例的失败原因，再做最小改动、同例复绿、相邻回归和自检。回传差异范围、命令、题名与数量、原始退出码、证据位置和未结项。 |
| 独立审核岗 | 规划审核检查前提与验收条件；实施审核对照实际差异和证据，逐单元给结论。同一单元的新增测试与实现一起审。共用资料只核一次，后续只复核变化、相互影响与证据缺口；同一问题补证或返工续原实例。 |

按任务所需能力和已有绑定选岗。已有明确改法和断言的小改可合并派发；需要设计反例、判断跨模块时序或保护数据时，选能独立完成这些判断的执行者。调研与审核可在其他单元实施期间读取已固定的版本，不能把仍在改动的文件当作审查依据。主控提供本批共用的基线和证据位置，各岗只回传与本项有关的结果，不重复制作全仓快照或转贴整份日志。

**派工与验证。** 按[项目流程](../../../AGENTS.md#工作流)和 DevTroupe 的角色绑定派工。跨模块异步、共享契约、保存、历史、结构写、安全和数据保护仍须实现级规划独审通过、单独授权、独立实施审查和主控验收。旧断言迁移、先验替代再退旧等前置独审不后移。局部验证按[开发指南 §1](../../DEVELOPMENT.md#1-日常命令按场景选入口)执行。共享文件串行交接，重型测试同一时刻只由一方运行。主控核实同版定向证据，不重复跑已覆盖的用例。末项审核可一并核对本批合并差异；有跨项影响时补验有关入口。阶段门禁由主控在同一终态统一执行，局部结果不能替代。获本地提交授权后按逻辑单元显式列文件，不夹带其他工作。

**示例：文件夹切换。** G、P 后，同批依次做 T6.1 核夹与列表、T6.2 进入判定、T6.3 写入归属。通过「进入限制」验收后继续 T6.4 来源夹定稿、T6.5 完整切换。两次验收不另计任务；前一验收未过，不先开放切换。G、P 和 T6.1–T6.5 仍属同一阶段，分步交付以相应检查为准；Task 6 完整切换做阶段级验证，Task 9 另做全产品同版联验。

## 2. L0：锁定工作基线与合约差异

**输入：** 当前未提交树及本计划的 `folder-workflow/CURRENT.md` 交接。历史资料只作证据索引，旧任务的暂停清单不是本计划的入口。**输出：** 可复核的起点、保留/替换/退役清单及分批写入范围。

- [ ] 主控核对 `git status --short --branch`、`git diff --stat`、`git diff --cached --stat` 和 `git ls-files --others --exclude-standard`。记录受影响文件的起点指纹，保留上轮未提交成果；不覆盖、重置或把仓外迁移候选整体复制回来。
- [ ] 将真实保存失败、结构写回滚、调线锚点、标题栏环境、总评先读后写、首次编辑焦点和真关闭列为保留项。#29 以原路径的拖拽与真实回执为准，不拿恢复替换旅程代证。旧恢复弹窗、释放计数与接管按 R23–R26 处理。局部结果不能替代 Task 9。
- [ ] 逐项核对 `tickets/registry.ts` 中 `F-UNDOHIST-02`、`F-DRAFTQUIT-01`、`F-RECOV-03`、`F-NOTEREADY-01`、`F-NOTEFOCUS-01`、`F-EDGEDBL-01`、`F-UNDOHIST-ALLTYPES-01`、`F-UNDOHIST-STALETOP-01` 的剩余义务。恢复确认条文案票按功能退役处理，不标成已实现。新增行为由主控按项目规则登记，不在规划阶段改票。
- [ ] 先读 [开发指南](../../DEVELOPMENT.md)、[架构](../../architecture.md)、[不变量](../../invariants.md) 和 ADR-0026、0027、0032、0033、0034。下表中的冲突未裁决时只做基线，不改断言。任何新发现的真实互斥都停在受影响批次报告。

| 当前约束或测试 | 实施边界与验收要求 |
| --- | --- |
| INV-156–175 中磁盘专项、`tests/unit/services/recovery-files.test.ts` 的高版本保留及孤儿目录清理 | 按 R24 撤销旧扫描、提升与递归清理，不增加升级删除实现；以不访问、不改动旧文件验证保护。共享运行期义务逐项保留，不整段删除。 |
| INV-50、106、141、187；`tests/e2e/w7-close-isolation.spec.ts` 的关页文案 | R08 改关页确认文字和按钮。R21 保留原灰点和显示判据，只改悬浮提示和无障碍名称。保留保存、取消、失败、重开和同实例清史断言。 |
| INV-182、195–198；`tests/unit/renderer/switch-gate-isolation.test.ts:153,192–199,285` | 打开页、换实例、有图内容不再单独构成未定稿。保留真实新修订、仅重做侧、失败、忙碌和迟到回执的拒绝测试。 |
| `tests/unit/main/topic-history-finalize.test.ts`、W5/W6 真窗 | 由课题全清改为当前夹定稿；版本、连续确认、幂等、重挂资格、混夹隔离、真实页面和数据库均要验证。 |
| `tests/unit/renderer/folder-nav.test.tsx`、`tests/e2e/library-explorer.spec.ts` 等 | Task 6 锁定当前夹列表、回退及不可跨夹编辑，Task 7 再验证跨夹只读检索与进入。保留排序、标签、导入、定位及真实文字断言。 |

## 3. 保存、写入失败和磁盘恢复退役（R05–R08、R10、R15、R23–R26）

### Task 1: L1 先迁出仍然在用的逻辑

**文件与接口：** `src/shared/recovery/schemas.ts` 的 `WriteAction`、`NoteDraftSnapshot` 及对应校验迁至拟新增 `src/shared/models/lineage-edit.ts`，按实际消费者保留类型与校验，禁止复制两份。`src/renderer/features/lineage/` 下 `recovery-clean-lifecycle.ts` 的 `hasUnsettledWrites` 迁到现行写状态模块，供 `lineage.store.ts` 的离场保存使用。

- [ ] 以 `tests/unit/renderer/lineage-note-draft-leave-residue.test.tsx` 的 A1、B1b、B1b-2、B4、B8 和 `lineage-forward-retry.test.ts` 为基线；新增真写入场景：无磁盘服务时离页、写失败、回页输入更新正文、旧回执到达。核对新稿仍在、原篇原图正确、数据库最终只出现确认后的内容。
- [ ] 拆开 `lineage-note-draft.ts` 的内存残稿与磁盘载入，核对 `use-note-draft-restore-ctl.ts`、`lineage-session-lane.ts` 和 `lineage-note-draft-identity.ts`。现有 `recovery-replay` 也可能承接同进程非空残稿，先证实来源，保留实际需要的入队与不重复记历史语义，不把它改成新的普通用户动作。
- [ ] 保留 `lineage-write-queue.ts` 的串行、失败停留、冲突处理，保留 `needsReload` 的权威重读和输入法组词保护。把编辑中、已交接、在途、明确失败、结果未知、更新稿、已结算逐项对照进程内稿件身份。新稿不能被旧写结算清除。
- [ ] 复测 `tests/unit/renderer/quit-flush.test.ts`、`lineage-forward-exits.test.tsx`、`workspace-switch-multi-folder.test.ts`。纯迁移不制造假红；若运行期来源无法证明，暂停该分支的删除。

### Task 2: L3b-r3 总评保存的未决请求与同轮失败

**目标：** R07、R15、V04。先解决本篇写入已确认却不能继续定稿、已提交后再点保存被拒绝两种问题。与图恢复功能解耦。下面的版本同时包含首次异步前捕获和同轮判定，不能退回只在总评模块中改请求号的做法。

**范围：** `src/renderer/features/notes/` 的 `notes-topic-write.ts`、`notes.persistence.ts`、`notes.write-host.ts`、`notes.store.ts`，按职责拆出私有请求与本轮结果件。`src/renderer/app/topic-finalize/{finalize-coordinator,participants}.ts` 负责全局轮次。`src/renderer/features/reader/state/` 的 `reader-save-coordinator.ts`、`reader-finalize-port.ts`、`reader-close-tab.ts`、`reader-text-controller-model.ts`、`reader-text-controller.ts` 以及同域 `interact/use-annotation-draft.ts`、`panels/ReaderNotesPanel.tsx` 负责传参及错误归因。既有 `reader-close-tab.ts` 是跨域转接口；不扩白名单。保留主进程和共享 IPC、确认水位、定稿门、图域和灰点规则。局部文本逆写保留条件写和真实回显，缺行空稿按下文 V02a 处理。原测试只迁移 V02a 中与当前修订结算冲突的一项。

- [ ] **先验基线。** 按本地交接的历史证据指针核对 L3a 的探针、原日志、`test-matrix.tsv` 和 `confirm-contracts.log`，不在原件上运行。以当前工作树复核受影响的预写、结构、关页、退出、切换测试。按 §8 的 `run_logged` 在隔离副本执行。例如：

```bash
run_logged l3b-before npm test -- tests/unit/renderer/reader-toolbar-note-retry.test.tsx tests/unit/renderer/w9-paper-note-isolation.test.tsx tests/unit/renderer/reader-save-coordinator.test.ts tests/unit/renderer/topic-finalize-participants.test.tsx tests/unit/main/topic-history-coordinator.test.ts tests/unit/main/topic-history-finalize.test.ts
```

- [ ] **先写能失败的测试。** 拟新增 `tests/unit/renderer/reader-note-request-reconcile.test.tsx`、`tests/unit/renderer/reader-note-finalize-round.test.tsx`，必要时拆私有夹具。复用 `tests/utils/w4-isolation-fixture.ts` 的真实协调器和迁移 SQLite；核实注入命中、真实 UI 按钮、物理写与业务历史，不把桥调用次数当作 SQL 写次数。正常、明确回滚应保持通过；未达和丢回执应先在下列业务断言失败。不能把旧版有缺陷的请求序列写成永久期望。

```ts
// 观测字段与 L3a 一致：本篇终态先采样，再单独执行全局定稿。
expect(saved.writes).toBe(1)
expect(saved.past).toBe(1)
// 本批旧文本观察点由 UX6 按 R21 迁移；不能仅凭没有成功提示认定落库。
expect(saved.display).not.toContain('已保存')
expect(saved.rendererUnsettled).toBe(false)
expect(saved.ack).toBe(maxSent)
expect(outcome.outcome).toBe('success')
```

- [ ] **冻结并核实原操作。** 按课题代、篇、打开实例保存一笔未决原件。接纳时冻结身份、输入修订、权威读取代和历史上下文；篇链实际执行时按已结算的前驱基线冻结 `expectedRow`、正文、`requestId`、`unitId`。同修订并发共享，异篇独立。普通写和命令前预写共用核实逻辑，不将预写再次排入自己的篇链。实现前逐项核下表和相邻声明。

| 当前状态与输入 | 结果与下一步 |
| --- | --- |
| 空闲，接纳编辑 | 进入篇链；先处理同身份的未决前驱，再写当前修订。首次传输失败只用原号原件重交一次。 |
| 两次都未取得终态 | 保留原请求、待写稿、未确认标记和全局未决意图；本次篇级等待返回失败，不无限等待，不自动换号。 |
| 下次独立保存、卸载收口或后稿入链 | 先用原号原件调用既有底层 `cancel` 核实。不能直接用会先确认回收、只返回布尔的 `cancelTopicHistoryRequest`。 |
| 确认未达或未派发，已登记取消 | 观察原终态，按连续前缀确认，再允许新号存当前稿。原工具栏测试中只有 submit 被拦截，取消可达；不得改掉卸载和下次显式保存各取新号的断言。 |
| 已提交 | 取消响应不含结算行。先不确认回收，用原号原件 `submit` 复领真实 `settledUnit`，核身份和提交版本，按原路径一次登记关联、回显及确认。同修订不重复写。 |
| 无变化、明确回滚或拒绝 | 无变化按写前预期和权威回读核对。缺行空稿按 V02a 只确认相符修订；明确失败仍算本次失败，独立重试沿用原业务前提，不能降低条件写要求。 |
| 核实失败、仍未知、未登记或缺可信结算 | 留原件与意图，不新取号，不用正文相等推断已提交；确认通信单独失败时保留可补确认的终态，不把已提交改判为回滚。 |
| 续写、换实例、换代、结构变化 | 先结原稿再按新修订独立处理。同字新修订也不由旧回执清除。旧实例不回填新实例；换代不复用旧请求；保留原权威代、结构冲突及预写起步票据。 |

- [x] **总评回到空文（R05–R08、R11、R13、R21、V02a）。** 在未决请求和同轮失败规则下，先用 `tests/unit/renderer/reader-note-empty.test.tsx` 区分原稿确认与后来又输入的稿件。验证误清同字新修订会失败，独审通过后才把 `w9-paper-note-isolation.test.tsx` 中没有后续输入的缺行空稿改为确认后清待写；保留零造行、零历史、重读与重试保护。`ReaderNotesPanel` 和 `use-annotation-draft` 使停笔、失焦、卸载及命令预写沿原入口核实空稿。`notes-topic-request`、`notes.persistence`、`notes.write-host` 按 [ADR-0034 决策 14](../../adr/0034-unified-undo-history.md#决策) 区分空稿确认、真实行与过期回执。`text-history-echo` 和 `reader-text-run` 仅为有缺行证明的局部清空单元恢复正文。缺证不得放宽逆写，不能以改导航、屏蔽失败或写入空行替代确认。用 `tests/e2e/reader-note-empty.spec.ts` 核实连续切篇、局部撤重、续写及两篇回读；与 Task 5 的主动保存、T6.3 的已有行保护联验。
- [ ] **区分一次操作内的多次检查与后一次用户重试。** 在 renderer 内按原身份记单调失败序号。普通新全局定稿通过入口门并排除 `unknownFlight` 后，在 `phase = 'capturing'`、发布忙态及首次 `await ensureTopicHistorySession()` **之前**同步记录当前序号 `cut` 和涉及身份，涵盖打开篇、在途及未打开的待写篇。与稍后捕获的身份合并。忙碌返回、已有定稿待核实均不另抓稿。本篇显式保存也在准入后、通知与第一次等待之前取起点。仅直接调用未传起点时才在收口入口取默认值。
- [ ] 将本轮起点贯穿 `settleParticipants` → `flushAllNow`、逐篇 `flushTabForFinalize` 和未开篇 `flushNotesForTab`，以及 `flush`、`flushNow`、`persistNow`。在等待已有任务后和实际派发前复查。普通写或预写实际失败、核实未决时，先按原身份记失败再发布、释放；成功不抹掉本轮已发生的失败。未通过结构门且根本没尝试写不是这一轮的写失败；保留后续显式入口依法复核一次。没有实例不得编造身份。末次检查遍历本轮涉及身份，不能只看最新 pending。

```ts
// 单个参与者的本轮判据；不能代替已有修订、权威版本和在途检查。
const failedThisRound = (lastFailure: number, cut: number): boolean => lastFailure > cut
```

- [ ] 挂载句柄沿 `TextFlushOptions`、`writeNow`、`ports.persist` 第四参、`onAutosave` 第六参（第五参仍为 attempt）、`ReaderNotesPanel`、`notes.store.persistNow` 第四参传可选起点。无参和批注原有调用形状不变；超行先拆件。总评待核实或保存失败不能一概报作「标注写失败」。不改变退出、普通卸载、关页及切换各自的重试语义。
- [ ] **复测并独立审核。** 除四格外，覆盖取消也断线、复领回执再断、同字续写、旧实例迟到、跨篇、离体及重挂、局部关联可逆、预写、结构门。专测捕获期在途写失败后环境恢复、全局首阶段失败后再次检查：本轮没有额外业务尝试、零封口，下一次独立操作才可成功。核对确认连续、原错误可见和重试唯一写。复跑原基线、类型与质量检查；主控更新 INV-197、ADR-0034 决策 14 及相关工单。不得把本项通过当成整套关页或文件夹定稿验收。

### Task 3: #29-r1 调序回滚与退出真窗

**范围：** 仅 `tests/e2e/lineage.spec.ts` 的 T3、相关导入和头注，拟新增 `tests/e2e/helpers/lineage-t3-journey.ts`、`lineage-t3-observe.ts`。原件净减，新件各不超过 500 物理行。禁止改产品、其他用例、共享助手、检查脚本或行数锁。原始红证和独立正控见历史交接中 L0 的 #29 证据，不直接回填仓外候选。

- [ ] 从原入口取得基线。保持用例名称、守卫、慢例配置、独立种子、1024×768、`SYNAPSE_E2E_QUIT_AUTOCONFIRM=0`。保留真实重复画边拒绝文字、两边、零保存错误、零 `edge-draw` 和全部旧通道零到达；安装与实际断言都包含 `lineage/patch-node`。
- [ ] 乙卡即时滚动至横向末端、纵向居中，重取乙和根卡坐标，核可视及命中。乙中心拖至根左四分之一处，落点避开两轴边缘滚动带。核「置 入」、无横滚及实际顺序甲乙根，不运行时换点。只在本例隔离库用固定 SQL 触发器中止调序事务，核触发条件与回滚，不伪造返回值。
- [ ] 第一笔在委托前扣留，核乐观序与库、双栈版本，点定稿后先忙而不封口。放行后核真实同号同代 `failed/rolled-back`、可见操作失败、权威重读恢复原序。已和解不留假错误，本次定稿仍失败；下一次显式定稿才成功，不重发原操作。
- [ ] 第二笔同代新号再次真实回滚，只对随后原图读取持续注入错误。核失败实字和「重新读取」。复用 L2a 的可信点击与只读标记判据，严格核首次读失败 → 点击标记 → 唯一第二次读失败；定稿拒绝、无新封口、告警保留。使用真实脏态推送而非固定睡眠。
- [ ] 复用 `quitInterceptTwoState`。两次关闭使用不同帧号，各自同号 `stillDirty=true` 回执先于确认且未超最短期限，取消同号中止、留一窗，确认后才归零。Linux 核受控对话框和零原生委托，Windows 沿原路径。核最终库态、仅调序/定稿/调序三次业务提交。失败清理不算退出证据；先放闸，再按逆序恢复观测和移除本例触发器。
- [ ] 仓外分别撤触发器、撤读取故障、可信点击前多读，核各自目标断言失败；改后仍从原 T3 入口运行，检查非零执行、退出码和邻接回归。切勿以独立正控代签原入口。

```bash
run_logged t3-after bash scripts/run-e2e-1024.sh npm run test:e2e -- tests/e2e/lineage.spec.ts -g 'T3 重复加边拒绝' --workers=1 --retries=0
```

### Task 4: L2 停止磁盘恢复读写，保留运行期保护

**分批前提：** 以 R23–R26 为准。先复核 L0 合约索引、L1 迁移及 L2b 真窗，再拆分实现范围并独立审核。既有测试数据不构成正式版升级清理需求；不新增旧格式解析或删除服务。

- [ ] 先按 V09、V10 新增隔离目录启动与重启测试。对空根和混合旧目录登记实际访问与前后文件身份、内容；先在旧实现证明存在扫描、写入或提升，再核新版本不启用任何磁盘恢复读写。不能只看最后文件不存在。保留应用数据根正常迁移，不为旧恢复文件追加专用操作。
- [ ] 保留同进程非空残稿在原笔记缺席时按新 ID 进入普通队列的路径，不因 `recovery-replay` 名称删除。保留单次写入、不重记用户历史、失败留队、互斥、权威重读、撤销失败分流、输入法和退出复核。L2b 只证受控单笔自动保存来源，不证明自然用户路径、失败留队或显式保存。
- [ ] `tests/e2e/lineage-b5-toolbar.spec.ts` E07、`lineage-conflict-stale-exit.spec.ts` E08 后半优先沿单笔来源做真实失败与重试；保留 E08 前半历史拒绝对照。`lineage-conflict.spec.ts` C1/C2 用受控时序构造原夹已删除的冲突，不代表用户能在定稿中从目录删夹。核改存与放弃、本轮不签成功，以及有工作时再次显式定稿。没有工作时按 [RW4](2026-12-23-reading-and-notes.md#rw4-定稿入口和结构写) 验证不发空命令。C3 先证同一已删除夹内双笔同时待写；若确无可验证的无槽双笔来源，按裁决改用真实组件、普通队列和 SQLite 联验，核三联判据、只询问一次、两个身份、可见正文和库态，明示缺少该格真窗证据。先建立替代验证，再迁原断言。不得拿单笔或模拟成功替代。
- [ ] 同批移除 `src/main/bootstrap.ts` 的旧 `startupScan`、`src/main/ipc/recovery.ts`、`src/main/services/recovery/` 专用服务与 `src/shared/ipc/api-surface.ts`、`src/preload/index.ts` 的 `recovery` 四接口。删除失去消费者的恢复专用类型和调度、接管、释放路径，保留编辑模型单源。旧文件一律不处理，包括临时文件和已移除课题目录。
- [ ] 移除 `src/renderer/app/RecoveryBarHost.tsx`、`src/renderer/features/recovery/` 及图恢复载入。`quit-flush.ts`、`ViewHost.tsx`、`workspace.store.ts` 只撤副本回调。仅关闭 `topic-history/scope-boundary` 的图替换请求，主进程、共享校验与 preload 同步；保留 reader 真关闭、原实例、幂等续试及日常图操作来源身份。手动快照、密钥、AI 任务恢复、普通写确认不变。
- [ ] `tests/contracts/{api-surface-closure,api-surface,preload-surface,preload-isolation-surface}.test.ts` 保持精确闭合，独立证明旧域不可达。复核 W7 两种启动条件、跨域历史存续、删篇删夹、关页和快照；`tests/e2e/recovery*.spec.ts` 等混合件逐项保留非磁盘义务，核 `tests/utils/history-e2e-manifest.ts` 与 `scripts/test-len-locks.json`，不放宽门槛。回写 ADR-0027、0026、0032、0034 及相关不变量；恢复条文案工单只可按功能退役结算。

## Task 5: §4 L3 保存本篇、真关闭和统一历史（R05–R08、R11–R13）

**文件与接口：** `src/renderer/features/reader/state/reader-save-coordinator.ts` 的 `finalizeTab(paperId)` 继续负责本篇；`reader-close-tab.ts` 的 `requestCloseTab` 决定关页许可；`src/renderer/features/reader/view/TabBar.tsx` 的 `scopeHandover` 在真关闭后提交原实例；`src/main/services/history/topic-history-eviction.ts` 继续按域、来源实例和实体依赖移除，不改为按裸文献 ID 删除。

- [ ] 先核 `tests/unit/renderer/close-tab-flush.test.tsx`、`reader-toolbar-save-race.test.tsx`、`tests/unit/main/topic-scope-boundary.test.ts`。新增 A/B/图交错、A 位于重做侧及延迟关闭回执后重开 A；核对其他操作的标识、顺序及数据库内容。不得让后续撤销去重开 A。
- [ ] `src/renderer/features/reader/view/CloseTabDialogHost.tsx` 在自动保存已确认且尚未主动确认时展示 R08 的实际后果；写失败显示原错误，未知结果先核实。只浏览、主动保存后无新编辑或夹定稿已覆盖时免询问。同步核对 `close-tab-flush.test.tsx`、`reader-text.spec.ts`、`reader-scroll.spec.ts`、`w7-regular-env.ts` 中的原文与按钮，不改变原关闭、取消和失败处置义务。
- [ ] `src/renderer/features/reader/view/TabBar.tsx` 保留 `tab.unfinalized`、`tab-dirty-dot` 和样式，按 R21 只更新 `title` 与 `aria-label`，两处复用同一提示常量。先在 `tests/unit/renderer/tab-dirty.test.tsx` 补提示断言，原灰点存在性、自动保存后仍在、显式保存清除、新修订不被旧回执清除的测试不删。真窗复核 `tests/e2e/reader-text.spec.ts` 并在 L7 核悬浮文字。同步核正 INV-50、106、141、187 及 ADR-0034 中关页传输耗尽后的续试语义，不把它改成全局锁。
- [ ] 固定关闭许可、当前标签移除、其他标签激活和原实例清史的关系。真正关闭才清本次实例；撤销定位在执行和显示时均核同一实例。关页后选中哪一篇由 L5 的同夹规则处理，不引入第二条激活路径。
- [ ] 按 R08 迁移 `tests/e2e/w7-close-isolation.spec.ts` 的文案和按钮断言，保留「取消不清、确认后 B 可撤、重开 A 数据在且旧撤不可用」；补 `tests/e2e/reader-close-draft-retry.spec.ts` 的失败后重试结果。例：

```ts
// 在 w7-close-isolation 既有测试的关闭叉点击后，使用现有 win、TITLE_A。
await expect(win.getByText('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。', { exact: true })).toBeVisible()
await win.getByRole('button', { name: '取消', exact: true }).click()
await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toHaveCount(1)
```

**出口：** V02–V04；本篇保存成功仍能撤销，关闭后才结束这次实例。单篇保存不会使夹定稿自动通过。更新 INV-106、141、187、195–198 和 ADR-0032/0034 的相关语义。

## Task 6: §5 L4–L5 当前文件夹、导航与定稿（R01–R04、R06、R09–R16）

**交付条件：** 一个课题内只有当前夹可浏览正文和编辑。主图对应一个真实文件夹，不代表全库。切换前按 D1 判断来源夹的工作，切换后库、图、阅读器指向同一范围。Task 7 只调用本任务交付的进入流程，不负责消除混合浏览。

**为什么先做 R16。** 旧库的默认查询没有 `folderScope`。从「全部文献」先后双击分属两夹的文献，走 `PaperRow` → `PaperList` → `library.store.openPaper` → `requestOpenPaper`，不经过 `FolderNavRows` 的点击选夹检查。两篇总评都能提交；撤销后新写会清掉另一夹的重做。要取消的是这条编辑路径，不是支持多夹同时编辑。保留旧路径作为回归反例，不为其另建分夹历史栈。

**实施顺序：** G 治理 → P 共用保存试点 → T6.1 核夹与普通列表 → T6.2 进入判定 → T6.3 写入归属 → 验收点「进入限制」 → T6.4 来源夹定稿 → T6.5 验收点「完整切换」。先不清史验证进入限制，再验证成功定稿与切换。不能把临时禁用合法操作、测试专用开关或先清掉历史当作通过。

**简化标准。** 每段说明正式入口、现有保护、新实现取代的旧判定及保留原因。核对谁可改变业务事实、哪些调用点需同步维护、哪些负例能识别错误；不以删行数或测试数为目标。一个课题一套业务历史是约束，不另建分夹栈。保留输入框局部撤销、统一提交顺序、原请求核账、会话代与原实例保护。已解决的首屏清单、图命令归属、课题补确认等只回归，不按旧稿重做。

### G 工程治理与工单减负

- [ ] 先核[项目规则](../../../AGENTS.md)、[开发指南](../../DEVELOPMENT.md)、README 导航与本计划的实际差异，落实小改动按影响验证、无新义务不造票、复杂变更独审、阶段收口跑完整门禁。核 `.github/workflows/ci.yml` 实际触发条件，不改工作流。用局部提示和新增 IPC 各走一次规则，确认前者无重复审批，后者仍有严格契约和负例。已落地的条款只核实和提交。
- [ ] `tickets/registry.ts` 先取 `F-TESTSYS-01`、`F-UIRES-03` 的已完成记录作样本。按 `scripts/check-tickets.mjs` 的行级解析规则，只改已完成票的摘要。先核已有 `tickets/archive/`、Git 历史和被引用的 ADR、INV；摘要保留问题、结论、未结义务、稳定指针。已有档案有缺时只归档不可丢失的事实，不把原始日志或机器路径搬进仓库。样本验证后再按同样条件分批处理其余历史过长、事实重复的已完成票，无法证明无损的逐项保留。不一刀切按长度截断，不把未验写成已完成。
- [ ] 对照改前版本逐票比较 `id/file/area/owner/status`、顺序、总数、开放票全文和激活集合；不改 `guardedDescribe`、`isTicketDone`、`// b3:`、ROADMAP 的 `### P7-X：` 标题和任何行数锁。核 `tests/utils/e2e-userdata-sweep.ts` 与 `tests/e2e/global-setup.ts` 的实际引用，只更正仍称已接线的失效说明，保留纯函数、负例与禁止跨轮清扫。工单门禁、引用或历史原件无法核验时停该条，其他独立项可继续。

```bash
run_logged governance-quality npm run quality:check
run_logged governance-tickets npm run tickets:check
run_logged governance-sweep npm test -- tests/unit/e2e-userdata-sweep.test.ts
```

### P 退出和切库共享保存步骤（R06、R10、R14、R15、R25）

**触发链。** 编辑后正常退出走 `src/renderer/app/quit-flush.ts:runQuitFlush`；通过既有切换门后，切课题走同目录 `workspace-switch.ts:prepareWorkspaceSwitch → runPrepare`。两处都要等待挂起图与阅读器写入再查净。目前相同的等待顺序写了两份。只合并能证明等价的部分，不改外部签名、调用时序或最终决定。

- [ ] 先读 ADR-0026、0034、INV-22、35、163、187、197 及上述两个入口、`workspace-switch-ack.ts`、`use-save-aggregates.ts`。逐项核对总评、批注、离体稿、图命令、退出冻结、补确认和定稿互斥。先以两条真实入口锁定等待、拒绝和恢复对照，不用新内部函数是否被调用替代结果断言。

| 条件 | 退出 | 切课题 |
| --- | --- | --- |
| 总评、挂载批注和悬浮笔记入队 | 留在原入口，`runQuitInternal` 只豁免原同步调用。句柄返回非 clean/saved 要记入最终风险；异常仍按退出桥处置 | 原入口先过定稿与准备互斥；批注句柄拒绝或失败即留页，不继续切库 |
| 没有挂载的悬浮笔记句柄，或有拖拽、在途图写和打开篇写链 | 同一等待段；不自动重试失败稿，不把队列空当成功 | 同左，等待完成仍须复查真实状态 |
| 所有写已查净 | 无额外风险才给干净回执；超时、仍脏或不明保留取消和风险确认 | 仍核连续确认；补确认成功也留页重选，已建课题保留，只有真实 switch 成功才清内存并重载 |

- [ ] 推荐在 `src/renderer/app/` 抽一个无 UI、无独立存储的内部模块，拟名 `pending-writes.ts`。保持原来的 await 顺序与拒绝传播；不包住调用方的整段冻结，不合并退出和切库的最终决定，不让同夹离场、保存本篇、文件夹定稿都走全量保存。以下为内部边界示例，导入沿调用者已有模块：

```ts
export async function drainPendingWrites(): Promise<void> {
  if (!hasNoteDraftFlushHandle()) await settleNoteDraftResidual()
  await Promise.all(lineageRegistry.sessions().map(entry => lineageRegistry.awaitDragSettle(entry.key)))
  lineageRegistry.cancelAllIdle()
  await Promise.all(lineageRegistry.sessions().filter(entry => ioUnsettled(entry.data)).map(entry => entry.lane.save()))
  await awaitLineageForwardWrites()
  await Promise.all(useReaderStore.getState().order.map(id => laneDrain(id)))
}
```

- [ ] 等待结束后在原调用处同步查最新状态。拟共用 `hasPendingWrites(): boolean`，查全部总评 `pending/saveFailed`、阅读器批注失败和未决草稿、全部图 IO、命令与悬浮笔记草稿。退出额外保留本轮句柄失败；切库查净后紧接补确认检查。不要用只扫描打开标签的展示状态替代全量末查，不因只有灰点要求退出确认。抽出异步函数会改变微任务交错，若会漏掉等待期间的新输入，改为仅共享同步判定或保留原实现并记录反例。
- [ ] 原件、改后同题比较。实际冻结一笔挂起图或阅读器写，断言两个入口都不会提前完成；释放后分别核结果、数据和历史。原有特征测试已绿时，用仓外隔离副本单点取消等待或漏掉一个待写来源，确认相应负例会红，再还原同题绿；不为制造红例先改正式实现。补测退出取消后能续写、在途补确认只执行一次、失败不清史，真实切库检查 `tests/e2e/workspace-switch-ack.spec.ts`、`workspaces.spec.ts`，退出检查 `lineage-quit-restart.spec.ts`。核失败/在途真实文本。未证明等价不强抽，不引入通用流程引擎。

```bash
run_logged pilot-before npm test -- tests/unit/renderer/quit-flush.test.ts tests/unit/renderer/quit-flush-bridge.test.ts tests/unit/renderer/quit-flush-busy.test.ts tests/unit/renderer/quit-flush-multi-folder.test.ts tests/unit/renderer/quit-flush-reader-lane.test.tsx tests/unit/renderer/workspace-switch.test.ts tests/unit/renderer/workspace-switch-multi-folder.test.ts tests/unit/renderer/workspace-switch-ack.test.ts tests/unit/renderer/workspace-switch-ack-negative.test.ts tests/unit/renderer/app-shell-workspace-flush.test.tsx
```

P 验收后再接 T6.1。只共用代码时保持 R10 与课题切换的外部行为不变。若 G 或 P 中某个纯简化方案无收益或不等价，保留原实现并明确不采用的理由；不得把未解决的数据保护问题当作可跳过的简化。

**每步的测试约束：** 先跑原入口基线，再让新增用例在原实现因目标行为失败，改后同题复绿。旧测试迁移逐项写明原义务、替代观察点、未变负例和授权依据，独审并先建等强保护。按打开页数判工作、要求先去图页定稿课题、主图回全库、关闭后自动选异夹邻篇、多夹同时可编辑等前提与目标互斥；不据此批量删除断言。检查 `tests/unit/renderer/switch-gate-isolation.test.ts` 和 W6 两档的真实失败、待写、在途和重做反例。授权范围看本任务交接，不明确时停在该项。

### T6.1 确定当前夹，移除混合浏览（R02、R03、R16、D2）

- [ ] **先锁定原入口。** 用同课题甲夹 A/B、乙夹 C 和另一个课题的同名夹。记录首次普通列表请求、主图回库、删当前夹与目录失效回退的实际 `folderScope`。在 `tests/unit/renderer/` 的 `folder-nav.test.tsx`、`library-store-scope-clear.test.ts`、`lineage-page-goto.test.tsx` 中核对。新增反例先见无范围请求、错误列表或旧正文，再改实现。没有可复现的故障不补推测性通道。
- [ ] **先审接口，再改动。** 对照 [ADR-0036 提议](../../adr/0036-active-folder-scope.md)、生效的 ADR-0018、0021、0032–0034 与 INV-35、87、88、93、195–198。逐项列出受影响的共享定义、主进程、桥、调用者、精确形状测试和负例，独审后在同一批迁移。`src/shared/history/{topic-contract,topic-isolation-surface,topic-forward-unit-base}.ts` 为跨进程定义入口，严格校验并推导类型。下面是拟议的范围值，不是现有 API 或页面写权凭证。

```ts
const folderContextSchema = z.object({
  workspaceId: z.string().min(1), generation: z.string().min(1),
  folderId: z.string().min(1), folderEpoch: z.number().int().nonnegative()
}).strict()
type FolderContext = z.infer<typeof folderContextSchema>
```

- [ ] **A：先验范围契约和实际装配。** 首选 `src/shared/history/folder-context.ts` 定义严格请求与结果，`src/shared/ipc/api-surface.ts` 经具名 `workspaces.folderContext` 暴露 `resolve` 与 `select`。`src/main/bootstrap.ts`、`src/main/composition/topic-history-assembly.ts` 取实际装配、绑定课题和活动会话代；服务通过 `folders.findById`、`papers.folderIdOf` 查当前库。保留 `start()` 只读且不改形状，范围不是写权或定稿证明。严格核验请求、成功回包和调用身份，查 `tests/contracts/{api-surface,api-surface-closure,preload-surface}.test.ts` 及 `tests/types/api-assembly.type-test.ts`。复用已有候选前先核差异、基线、拒绝反例和独审；不按档案整树覆盖。
- [ ] **A：记忆不等于权限。** 仅本次应用运行按课题记住成功选择的夹 ID。重载、同进程切回均查实；新代重新绑定，旧代身份不能复用。重启、无记忆或确认原夹消失时实查 `MAIN_GRAPH_ID`，不按名称、首项或空串猜。查询异常不算缺行。目标带篇时核实际归属，按完整来源上下文比较后才切换；只有真实不同夹或结构回退才推进序号。改名、刷新、同夹重选不推进。重复通知不重复回退。核查失败不展示待核正文，提供原因和重试；保留窗控、退出及坏库失败后的课题回选。
- [ ] **B：接入并撤掉旧决定。** 课题清单就绪 → 核实活动夹 → 同步发布范围和普通查询 → 加载该夹。已核范围是库查询、图挂载和进入意图的依据，页面不再各自猜主图或把 `folderScope` 当写权。显式选夹、右键进图、图选择器与侧板回库先保留原切换检查，核成才改变选择和视图；图选择后走侧栏回库也必须一致。删夹回执和目录失效只触发重核，若用户已选走不得抢回。禁止为了让图页通过而预热所有图或删除原保护。遇到真实入口需要 T6.2 的共同判定才能闭合时，先独审必要的前置接线，不提前开放清史。
- [ ] **B：连续选夹。** 同一时刻只提交一笔普通选择，仍接纳后续点击并合并为最新意图，不能禁用正常快切。首笔已改变主进程范围但未回包时，点回来源夹不算同项空操作。先核真实新范围，再对最新目标重判，按新序号串行提交；不展示中间夹、不发其普通查询、不提前广播。结果不明只核现值，不重发旧请求；若后选目标已失效，说明最后核实的实夹，不伪称仍在最初夹。离页、定稿、退出、切库时不缓存旧导航供日后重放。
- [ ] **限定普通查询。** 在 `src/renderer/features/library/` 的 `library.store.ts`、`LibraryPage.tsx`、`FolderNav.tsx`、`FolderNavRows.tsx`、`useFolderDelete.ts` 及 `src/renderer/features/lineage/LineagePage.tsx` 通过同一选夹入口处理首入、返回和回退。移除「全部文献」行及隐式全库回退。未核实夹不发普通列表请求；范围变化时旧行、详情、右键菜单、拖放和迟到响应不能继续打开或改写对象。已有清单的同范围刷新失败不卸载页面或丢输入。保留当前夹筛选、排序、标签、导入和引导态，保留合法全课题计数及只读查询能力。

```ts
// 针对普通列表的首次请求和主图回库分别断言；核实当前夹前另断言调用次数为零。
expect(firstQuery.folderScope).toEqual({ kind: 'folder', folderId: 'folder-a' })
expect(firstQueryAfterReturn.folderScope).toEqual({ kind: 'folder', folderId: MAIN_GRAPH_ID })
```

- [ ] **迁移旧观测点。** 查 `tests/e2e/{workspaces-l2-fixture.ts,library-explorer.spec.ts,folders-crud.spec.ts,lineage-disk-free-startup.spec.ts}` 及 `libraryTotal` 的调用者。区分整课题篇数与当前夹篇数：前者在课题管理页核真实数值，后者检查当前夹及可见文献，不把全课题计数偷换为夹内计数。保留空库引导、无盘保护、切库回读和真文字断言。先建等强对照，未经裁决的旧断言不能直接改。

- [ ] **C：真实入口验收。** 清单未到、夹未核、夹失败、重试成功及同夹刷新失败分别取证。允许 INV-87 引导态的独立总数探针及删夹预检；不能把普通列表退回 `all`。先验证来源实字，再检查移动后原夹不混列、目标夹能读回，删夹后按真实主图回退，幸存夹内容未删。真窗验证同进程切回、页面重载和完整退出后再启三种情况；主图改名、同名异课题、清单改序不能改变归属。
- [ ] 在真实文件夹行点击入口扣住第一笔 `select` 回执，模拟主进程已切乙，此时点回甲，另测点丙或重复目标。核第二笔来源是乙及其新序号；最终选中、请求和列表实字一致，中间夹零提前打开、广播、普通列表与业务写。先在旧产品观察混列或请求范围错误，再以隔离副本单点拒绝第二次点击校验交错测试，恢复同题转绿。保留旧列表成功和失败迟到、旧菜单与拖放、失效通知交错、结果不明、切课题后不重放的负例。受控延迟不是正式故障概率证据。
- [ ] 迁移 `lineage-page-goto.test.tsx` 时，除纯计划分支外，挂载真实侧板点按钮，在广播时观察查询和选中，而不是测试自己重写 `setQuery → selectPaper → requestOpenLibrary`。`lineage-switch-gate.test.tsx` 的拒绝零副作用仍保留；相关跳转载荷复用类型，保留页码、`annotationId`、缺省锚及显式 `null` 的不同含义。夹具只共用相同造数，不全局默认核夹成功。不能用错误目录、禁用合法点击或测例预先定稿来让旧旅程通过。

### T6.2 在进入目标前统一判定（R03、R04、R06、R10、R14、D1、D2）

拟在 `src/renderer/app/folder-navigation.ts` 提供 `requestFolderNavigation(target)`。目标包括课题、目标夹和可选的篇、定位、标签实例；返回 `entered | cancelled | blocked | failed`。调用者提交进入意图，不先广播、选中、激活或切视图。主进程核实目标实际归属，调用方传来的夹名、列表项和缓存都不是授权。`src/renderer/app/topic-finalize/folder-verdict.ts` 只作判定，不负责写入。

| 起态和操作 | 结果与下一状态 |
| --- | --- |
| 未核清来源、目标或会话，或目标无效 | 保持原选择和输入，说明原因；不展示异夹正文，不提前发布打开事件。 |
| 同项重选；同夹换篇、换图或换页 | 重选不定稿。离开编辑处立即尝试保存，不等待防抖。保留原对象写入身份；输入或组词无法安全保留时留在原处。换页不是真关闭。 |
| 跨夹或跨课题，有未完成输入、在途写、失败稿或未知结果 | 等待已接收的操作或交回原入口处理，再按真实结果重判。本轮失败不自动重试后继续切换。 |
| 跨夹或跨课题，已查净且没有剩余工作 | 复核目标后直接进入，不发空定稿。仅浏览、打开页数、存量图或单独灰点均不算工作。 |
| 来源夹有未确认业务修改、有效撤销、仅重做或仍可恢复的重做资格 | 提示先定稿，结束本次请求。保留原查询、选择、标签、输入和历史。不发定稿命令，不保留待切目标。 |
| 定稿、课题切换或退出中再次操作 | 不并发发起冲突命令，不缓存导航待重放；已接收输入按原身份处理。退出按 R10，取消退出不丢稿。普通连续选夹不同于这类冲突，按 T6.1 处理。 |
| 定稿后用户手动选择目标 | 视为新的进入请求，重新检查来源工作和本次目标。目标已移走、删除或失效则不进入，不按同名对象跳转，不恢复已结束的历史。 |
| 进入成功 | 一次发布一致的库、图和阅读器范围。旧标签可保留但不能查看正文或编辑；旧回执不能激活旧目标或确认新稿。 |

- [ ] 在拟新增 `tests/unit/renderer/folder-verdict.test.ts` 覆盖上表，并在真实 App 验证未获准时零提前广播、零目标激活、零异夹正文和业务写。判定必须区分同夹离场、等待、拒绝、提示先定稿和直接进入。以统一入口替代 `topic-work-empty.ts` 的开页和存量图判据、`switch-gate.ts` 的分散导航决定；拆开结构写前置条件，不能把移动、删除和快照保护一并撤掉。旧保护只在替代生效且负例通过后退出，不长期双判。
- [ ] D1 需由主进程按实核来源提供有效历史和仍可恢复的重做资格事实，渲染层补充已接收的输入与未完成命令。先核 `topic-history-finalize.test.ts` 的「双侧为空、资格仍在」以及 `topic-scope-boundary.test.ts` 的关页摘资格对照。不能只读 `past/future`、工具栏亮灭、灰点或凭据表原始大小作结论。历史版本、请求连续确认末号、切夹序号和打开实例各有用途，不相互代替。
- [ ] 在 `App.tsx`、`ViewHost.tsx`、`useViewBridges.ts` 和 `view-flush.ts` 组合入口。沿现有注入方向接线，检查 `src/renderer/shared/open-{paper,lineage,library}-bus.ts` 的发送、暂存与消费，不让先广播再拦截成为第二条路径。根据下表逐项核对，先测再改。

| 入口 | 要保留或改变的行为 | 定向回归（相对 `tests/`） |
| --- | --- | --- |
| 文献库 `FolderNav`、`PaperList`、`PaperRow`、`DrActions`、详情和菜单 | 选夹、双击、回车、右键进图、打开详情前按相同归属判断。列表加载和失败时不允许旧行继续操作。 | `unit/renderer/folder-nav-switch-gate.test.tsx`、`unit/renderer/library-store-switch-gate.test.tsx`、`e2e/library-explorer.spec.ts` |
| 脉络 `nav-graph-picker.tsx`、`LineageSidePanel.tsx`、`LineagePage.tsx` | 选图、侧板定位和图回库复用同一入口，主图只回主图文件夹。图域按 R13 处理正文，导航按 R14 检查交接结果。按 V02c 验证真实失焦、回库与目录往返；保留未定稿回收、清空原文、在途拒绝和后选优先。 | `unit/renderer/active-folder-return.test.tsx`、`folder-graph-empty-note.test.tsx`、`folder-graph-depart-clear.test.tsx`、`e2e/lineage-note-focus-boundaries.spec.ts` 目录往返与 N4 |
| 阅读器 `reader.store.ts`、`reader-store-load.ts`、`tab-dirty.ts`、`TabBar.tsx`、`anchor-locate.ts` | 新开、复用、重试、切旧标签和定位均先核目标。真关活动篇只选同夹有效邻篇，否则回当前夹库；关闭非活动篇不改当前项。历史定位不重开已关闭实例。 | `unit/renderer/reader.store.test.ts`、`unit/renderer/close-tab-flush.test.tsx`、`unit/renderer/w8-reader-history-locate.test.tsx`、`e2e/w8-wrong-graph-isolation.spec.ts` |
| `workspace-switch.ts`、`workspace.store.ts`、`WorkspacesPage.tsx`、`quit-flush.ts` | 选卡和创建即切在来源夹处置后仍须全量保存和补确认检查。切课题被拦时核本次课题页提示、原夹和失败处置办法，不能以此前选图提示代替。取消不删除已建课题，补确认后不自动续切。成功才清内存并重载；装配失败不能承诺原连接仍可用。 | `unit/renderer/workspace-switch-multi-folder.test.ts`、`unit/renderer/workspace-switch-navigation.test.tsx`、`e2e/workspaces.spec.ts` #69–71、`e2e/workspace-switch-ack.spec.ts` |

### T6.3 核实写入归属，验证单一可编辑夹（R01–R03、R11–R14）

**先落实 R13、R14 的入口限制，再核其余写入。** 先跑下列两组基线和受影响的旧合约。按 V02a、V02b、V03a、V06a 建立替代观察点，证明能识别错误并独审后再迁移旧项。不能用改弱断言或测试专用放行代替行为变更。

- [ ] **总评只编辑正文。** 移除 `notes/remove` 的共享声明、请求校验、IPC、服务和无生产调用的仓储删除方法。核对实际预加载接口、主端注册和类型闭合。原来用删除制造端态漂移的测试改在夹具数据库造数，保留真实失败、重试和回读。保留正文清空、首写撤销后同 ID 空行、文献级联删除与快照；不改标注、图笔记删除。首次写入前回到空文的确认与局部撤重见 [Task 2](#task-2-l3b-r3-总评保存的未决请求与同轮失败)，不能用已有行的清空代替。
- [ ] **移动前先关篇。** 菜单和拖放都在 `paper-move.ts` 首次等待前经 `structural-write-gate.ts` 读取目标篇的真实标签。标签还在就提示先关闭；不得自动关页、保存、移动或重放。真关后重新操作仍走原全量检查。`move-paper.spec.ts` 分开验证未关篇拒绝、其他篇有工作时的原拦截和关后合法移动，保留数据库归属、节点、边和目标列表实字。不设计移动后给原标签换身份的流程。
- [ ] **增强与离夹。** `usePaperDetailActions.ts` 按篇记录正在增强的文献，`DrActions.tsx` 和编辑入口共用；开始后禁止本篇元数据编辑与重复增强，结束或失败只释放本次操作。切篇、面板重挂和导出结束不解锁原篇。核实增强、标签连续写、元数据、星标、结构写、导入和手动快照等入口，已有保护直接复用；漏项接入 `folder-work.ts` 的在途检查。开始交换后拒绝新的冲突操作，已接收的操作留在来源处理，未完成或结果不明不换夹。保留同夹离场保存、快速连选和失败重试，不引入跨夹补写或合并策略。
- [ ] **保留入口的主端实核。** `src/main/services/history/` 下的 `topic-history-domain-admission.ts`、`topic-history-domain-runner.ts`、`reader-topic-adapter.ts`、`lineage-topic-adapter.ts` 在接纳和事务写前复核实际业务行、会话代、夹和原实例。沿用图节点、连线和悬浮笔记的真实归属检查。阅读器 `scopeId` 是文献标识，不是夹。新意图过期则拒绝，原号同载荷只核原结果，不改签来源。不要把在途请求自身当作拒绝写入的原因。
- [ ] 按 INV-196 逐项核 `src/shared/ipc/schemas.ts`、`reader.service.ts`、`notes.service.ts` 及调用者。标注普通写和总评保存缺 `expected` 须拒绝且零写。明确预期缺行与省略条件不同，保留冲突、合法请求的原拒因和标注明确缺行时的幂等删除。核 `tests/unit/services/reader-conditional-write.test.ts`、`tests/contracts/schemas.test.ts` 和 `tests/e2e/w10-side-fragments.spec.ts`。
- [ ] 核对图普通写和库即时写的实际来源，后者不加入撤销。移动、删除、拖放导入和手动快照按实际来源与合法目标执行，不能一概禁止跨夹目标。结构写仍独立检查依赖失效和导入互斥，保留原有失败处置。移动和快照导入是否需要定稿按 R13、D1 判断，由[专项 RW4](2026-12-23-reading-and-notes.md#rw4-定稿入口和结构写)落实。`structure-events.ts` 收到通知后核实真实变化，不把通知当作切夹成功；删当前夹按 R16 回退。保留原图失效时的改存或放弃、进度回写、提取及导出。
- [ ] 检查 `src/main/ipc/topic-isolation.ts`、`src/preload/topic-isolation.ts`、`src/renderer/shared/history/topic-history-client.ts` 与共享模型是否一致。保留只读、无载荷的 `start()` 和精确回包、同代首次从已连续确认的末号加一取号、旧号核账、严格解析及坏桥负例。不能用历史版本代替请求号。同代重载、旧页失效与回执缺失先核已有保护和真实触发链，再决定是否需要新增页面交接协议，不默认立为前置工程。

**验收点「进入限制」：不借助清史证明独占。** 在隔离副本先跑下面两组的原版基线，再补新测。使用 §8 的 `run_logged`，按实际涉及的文件扩充，核对执行题名。W6 两档和 W7 快照入口按现有专项入口另核。

```bash
run_logged t6-entry-before npm test -- tests/unit/renderer/workspace-initial-load.test.tsx tests/unit/renderer/folder-nav.test.tsx tests/unit/renderer/library-store-scope-clear.test.ts tests/unit/renderer/lineage-page-goto.test.tsx tests/unit/renderer/reader.store.test.ts
run_logged t6-guard-before npm test -- tests/unit/renderer/switch-gate-isolation.test.ts tests/unit/renderer/paper-move-gate.test.ts tests/unit/renderer/w7-snapshot-gate-regular.test.tsx tests/unit/main/topic-history-finalize.test.ts tests/unit/main/topic-recovery-eviction.test.ts
```

- [ ] 同夹读写和无工作直入均可用；有工作时验到提示、取消或失败，核对来源的数据库、选择、历史顺序、重做与重挂资格不被误改。不要求此时完成成功定稿。用原来从「全部文献」打开两夹两篇的路径验证旧入口已消失，再从旧标签、菜单、定位和移动后的旧行尝试绕行。仅断言按钮消失不够。
- [ ] 在 `tests/unit/main/folder-history-scope.test.ts` 注入异夹、假归属、过期和甲→乙→甲旧请求，检查错误目标零业务写、零历史变化。若正常入口仍能产生两夹有效工作，停在产生它的最早入口修正。未经独审确认「进入限制」，不启用新的清史行为。
- [ ] 按 V02b 分开验证写入与已有历史。W8 真窗在原图分别保有撤销、重做记录时提交另一图的修改，核实拒因、两图实库、界面和两侧历史，再用真实按键操作原图。W7 的旧请求沿用删除或重启前的来源与实例，核实删除结果、旧命令不复活数据和幸存项可用。
- [ ] W7–W9 单测用真实结算单元构造混合历史，只验证遇到异夹栈顶不越过、关页和删除不误清。核对实例、依赖、顺序、版本、在途回执与重挂资格。正常写和逆写在单夹验证。先证明能识别错写、跳顶和误清并独审，再退掉要求两夹都能写入的旧前提；不为造数据绕过生产校验。

### T6.4 只结束来源夹的工作（R06、R09–R15、D1）

- [ ] **先测后改。** 当前 `TopicHistoryStack` 新写清空重做侧，`runFinalizeSettlement` 清空课题历史和重挂资格，`captureParticipants` 捕获整个课题。以 `tests/unit/main/topic-history-finalize.test.ts`、`tests/unit/renderer/topic-finalize-{participants,races,late-echo}.test.tsx` 建立仅重做、仅有效重挂、异夹混入、在途失败、旧回执与新稿交错的反例。
- [ ] 按 R15、V06，定稿开始时在公共编辑入口暂时拒绝新编辑，不排队补做。`src/renderer/app/topic-finalize/` 的 `participants.ts`、`finalize-coordinator.ts`、`association-boundary.ts`、`result-store.ts` 固定来源、参与者实例、修订与已接收的操作，等待后复查。悬浮笔记草稿由原图一起处理，不另设定稿流程。保留挂起编辑、离体总评、批注、正逆向和失败稿的检查。本轮失败、归属不明或另夹仍有未决工作则保稿，不以显示页、灰点或打开数量代替判定。退出和课题切换继续全量检查。
- [ ] `topic-history-{state,stack,finalize,eviction,settlement}.ts` 继续使用一套课题顺序、版本、容量与连续确认。定稿前复核会话、来源、预期版本、请求前缀、未决命令及发布故障。无法证明独占就拒绝，不改变任何夹的历史或资格。成功只结束来源夹双侧和关联资格，不重写业务数据。新写、逆向、局部和解、容量截断和重挂不能误伤异夹。真实删除、真关页仍按依赖及原实例处理。
- [ ] 调用方与协议同步替换 `finalize-topic` 的全清语义，不并存两套命令。用户主动定稿：等候保存 → 核实参与者 → 提交来源夹定稿 → 核实结果与连续确认 → 留在原处。定稿不接收导航目标，不续办切换。未知结果只核首次请求，不能分配新号重复定稿；已提交的业务写不因另一笔失败而回滚。若原件已失且无法证明结果，暂停编辑、定稿和切换，允许重试核实；仍不明时按 R10 明示风险、允许取消或退出重启，不跳号、不代确认、不自动重交。

### T6.5 验证完整切换，处理未读主图误拦

- [ ] 在来源夹清史受限后，复测「先访问另一空图 → 回库修改标题或年月 → 定稿」的可达等价路径，不恢复已删除的全库入口。区分从未读写的空图与真实在途、已读失效、失败和残稿。只在仍有误报时修正结构失效的产生处；不得在定稿端跳过所有主图或忽略 `needsReload`。旧组合若已被上游阻断，记录证据，不为它另补逻辑。
- [ ] 复用 `tests/e2e/folder-navigation.spec.ts`，同版复验 V01–V06：从库、图、标签和定位验证直接进入、被拦、取消、定稿失败和成功后手动重选。核实文字、实际归属、数据、历史及进入次数。仅剩重做也须先定稿；目标失效、迟到请求和旧标签不能误入。回归 `move-paper.spec.ts`、`workspaces.spec.ts`、W6 选夹、W7 快照、W8 定位。检索入口随 Task 7 接入后再跑 V05、V07。

**验收点「完整切换」：用户能完成切换。** 导航不代用户定稿，定稿成功不自动切换。手动重选时按当前事实判断，同夹不要求定稿，跨夹无工作不发空定稿。真关页、移动、快照、取消退出、失败保稿和同课题回选均保持原保护。核对 INV-35、87、88、93、182、187、195–198、201–203 及受影响 ADR，记录技术决定的实际生效范围。只有同时通过两个验收点，才能把统一导航交给检索和工具栏使用。

- [ ] 同一最终版本按 §8 运行完整 `npm run verify`、上述应用真窗及受影响历史组，至少核 W5 定稿、W6 两档、W7 删除与快照、W8 定位；命令为 `node scripts/run-history-e2e.mjs --group w5` 等，逐组串行，用各自同版干净副本避免争用排他建包根。若全组都受影响，改用一次 `--group all`，不与单组重复。核实用例名、正反例、退出及留置证据。归纳旧判定实际删除范围、保留的保护和未验项。Task 6 收口不等于已完成 Task 7–9 或具备发布条件。
- [ ] 相邻简化只随真实触点处理，不把独立重构变成前置依赖。`topic-history-eviction.ts` 可评估复用 `removeUnitsWhere` 的结果，但须先证明先算后装、异常零半改、两侧保序、仅资格命中与零命中版本语义均不变。`tab-dirty.ts` 旧撤重投影仍有 INV-194 和 `reader-command-state.test.tsx` 约束，只有先迁移真实订阅、冻结和保存义务并独审后才可退役；不删文本历史。无必要则保持不变。

## Task 7: §6 L6 课题检索与结果进入（R17–R19、D3）

**输入：** Task 6 已提供当前夹列表、真实归属校验和统一进入流程。这里只增加定位，不再负责移除「全部文献」，不改变活动夹或复制切换规则。复用 `FilterBar.tsx`、`src/shared/models/paper.ts` 的 `LibraryQuery` 和 `src/main/db/repos/papers.queries.ts`。不改 PDF 页内搜索，不建新索引。

- [ ] **先测查询。** 拟新增 `tests/unit/renderer/topic-search.test.ts`。默认查当前夹；课题检索去首尾空白，空词不请求全课题。保留排序、年份和输入上限，移除夹内标签条件；沿现有标题、作者及至少三个字符时的摘要匹配。切换范围、换词或换课题时废弃旧请求；新查询从第一页开始，下一页使用同次查询的偏移和 `total`，不得覆盖原夹列表。

```ts
// 拟新增 src/renderer/features/library/topic-search.ts；仅供只读检索，不写普通列表的 query。
export function buildTopicQuery(base: LibraryQuery, raw: string, offset: number): LibraryQuery | null {
  const search = raw.trim()
  if (!search) return null
  return { search, sort: base.sort, year: base.year, offset, limit: base.limit, folderScope: { kind: 'all' } }
}
const local: LibraryQuery = { sort: 'added_desc', limit: 50, offset: 0, tagIds: ['tag-A'], folderScope: { kind: 'folder', folderId: 'A' } }
expect(buildTopicQuery(local, '  ', 0)).toBeNull()
expect(buildTopicQuery(local, 'abc', 0)?.tagIds).toBeUndefined()
expect(buildTopicQuery(local, ' abc ', 50)?.offset).toBe(50)
expect(local.folderScope).toEqual({ kind: 'folder', folderId: 'A' })
```

- [ ] **只读结果。** `LibraryPage.tsx` 在课题检索态显示独立的 `TopicSearchResults.tsx`（拟新增），不复用可编辑的详情或普通列表命令。空态 → 查询中 → 结果、无结果或失败可重试。只展示定位信息和所属夹，不预览正文，不允许星标、编辑、标签、移动、删除、拖放或批量写。清空或退出检索恢复原夹、原筛选和选择。
- [ ] **进入结果。** 双击、回车、右键和详情入口只提交 T6.2 的目标，进入前复核课题和实际归属。本夹遵守 R06，异夹遵守 R14；切换被拦或取消时保留检索词和选中项。用户主动定稿不打开检索结果，再次打开时按新请求核实归属。
- [ ] **交验。** 拟新增 `tests/e2e/topic-search.spec.ts`，按 V05、V07 验证同名跨夹、快速换词、超首批分页、空查询、换课题迟到响应、取消与成功进入。检查真实标题与所属夹、相应数据库和历史不被查询改动。回归 `library-explorer.spec.ts`、`folders-crud.spec.ts`、`reader-search.spec.ts` 和 Task 6 的导航用例。

## Task 8: §7 L7：工具栏和可见反馈（R20–R22）

**输入：** Task 5 的本篇保存与灰点、Task 6 的来源夹定稿命令、Task 7 的只读检索与范围选择。文献库、阅读器和脉络图共用「定稿当前文件夹」，不各自计算参与者。图页 Ctrl+S 调此命令，阅读器 Ctrl+S 只保存本篇；检索态不得把结果所在夹当作当前夹。

**与整体界面改造的分界：** 本批负责 R20–R22 的命令、作用域和失败处理。阅读器和图页路径只读，不新增课题或文件夹选择器。文献库去独立状态栏、开关位置、全局保存文案和两档字号由[交互修复](#交互修复与联合验收)承接，不能借此移除公共命令或重复实现保存。V08 只验收命令和反馈，最终呈现另验 V08a。[专项 RW4](2026-12-23-reading-and-notes.md#rw4-定稿入口和结构写) 先核实无工作时移动和快照导入不依赖空定稿，再调整 R20 的定稿图标与禁用条件。Task 8 不重复实施，原有命令和保护仍须回归。

**文件：** `src/renderer/shared/ui/SaveStateButton.tsx`，`src/renderer/features/reader/view/{ReaderToolbarCommands,TabBar}.tsx`，`src/renderer/features/lineage/{LineageSaveButton,LineageToolbar,lineage-finalize-ui}.tsx`，文献库 `FilterBar.tsx`，`src/renderer/app/use-save-aggregates.ts`。

- [ ] 在 `tests/unit/renderer/reader-toolbar-commands.test.tsx`、`toolbar-finalize-routing.test.tsx`、`ui-iconify-buttons.test.tsx` 锁定本篇保存与夹定稿各自的无障碍名和行为；本篇命令不触发文件夹清史。输入框、非编辑区、悬浮笔记和组词期验证快捷键冲突。
- [ ] 复用图标和保存状态组件，分离本地写入、文件夹定稿与未来远端状态。沿用 Task 5 的灰点、R21 提示和逐篇确认判据；不得用灰点推断待写或整个文件夹的定稿状态。失败与结果不明有可见文字、原对象及处理入口，不依赖悬浮。未交付同步前不显示虚假云端状态。
- [ ] V08：用私有窄视口验证悬浮、键盘聚焦、禁用、错误提示、文字不截断。断言提示已真实渲染，不只看 `title`、隐藏辅助文本或坐标；核看实际截图后才作美观结论。回归 `tests/unit/renderer/save-state-button.test.tsx`、`reader-toolbar-key-routing.test.tsx`。同批更新 ADR-0033、INV-106/187/198 和用户入口说明。

```ts
// 真实阅读器窗口：确认两个不同后果的操作可区分。
const save = win.getByRole('button', { name: '保存本篇', exact: true })
await expect(save).toBeVisible()
await save.hover()
await expect(win.getByRole('tooltip')).toContainText('保存本篇')
await expect(win.getByRole('button', { name: '定稿当前文件夹', exact: true })).toBeVisible()
```

## Task 9: §8 L8：同版验收与发布限制

- [ ] 先核 V01–V10。按 [V02d](../../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景) 检查总评起步待写稿和反向写各自的条件，前后分别跑受影响核心测试；阶段中只选定向集。不改现有环境隔离或预算，Linux 任何重活均在项目目录配置 Node 24 后用本机统一测试保护入口串行运行。`TEST_GUARD` 由执行环境指向该入口，`EVIDENCE` 指向新建的仓外证据目录。禁止绕过保护入口或并行争用，退出码及报告完整性都要核实。

```bash
set -euo pipefail
: "${TEST_GUARD:?需指定本机统一测试保护入口}" "${EVIDENCE:?需指定本次仓外证据目录}"
run_logged() {
  local name="$1" rc=0; shift
  "$TEST_GUARD" "$@" >"$EVIDENCE/$name.log" 2>&1 || rc=$?
  printf '\nEXIT=%s\n' "$rc" >>"$EVIDENCE/$name.log"
  return "$rc"
}
# 示例：按所在批次单独执行；每次用新的日志名，基线与终态不能覆盖。
run_logged close-before npm test -- tests/unit/renderer/close-tab-flush.test.tsx tests/unit/main/topic-scope-boundary.test.ts
```

- [ ] 在同一版本重走完整旅程：普通列表只有当前夹 → 课题检索只列定位信息 → 尝试打开异夹结果被拦，检索仍在 → 主动定稿来源夹，验证未自动打开 → 手动重选结果 → 目标夹实际可用。另核清空搜索、主图回库、删夹回退、关闭邻篇、只剩重做和在途失败。不得拿 Task 6 的内部验证代替这组联验。
- [ ] 主控逐条执行下列命令。真窗前核实可用槽位，结束后核用例、每次启动的退出证据和[本轮收尾结果](../../DEVELOPMENT.md#受控真窗槽位的核验与释放)。核日志内真实退出码、非零执行数、目标无跳过和每个历史组的结果。`verify` 已含全量单测，不叠跑全量单测。失败由本会话处理并简记，不用定向通过替代整轮，也不因收尾异常改写测试结果。

```bash
run_logged verify npm run verify
run_logged app bash scripts/run-e2e-1024.sh npm run test:e2e
run_logged history node scripts/run-history-e2e.mjs --group all
```

- [ ] 主控核对暂存、未暂存、新增文件、工单、引用、UTF-8、行数、禁用占位标记和 `git diff --check`。按 [AGENTS 文档规则](../../../AGENTS.md#文档)核对需求、计划与实际交付；现状、约束和已生效决定在对应行为批次更新，不把待办写进历史路线图。旧测试替换逐一记录原义务、新入口和理由。
- [ ] 本机验收、Windows 真窗与输入法、正式包、远端 CI 分列。未获授权不提交、推送或发布。允许推送后核实 CI 最终结果；任何未执行项均明确列出，不把本规划视为已交付代码。

## 测试系统专项：Linux 真窗单轮收尾

**范围。** `F-G0RECLAIM-01` 执行[开发指南 §1 的目标与启用条件](../../DEVELOPMENT.md#真窗自动回收的目标与启用条件)。G0 是本次签发的测试目录，T2 是启动账本，T3 是每次启动登记和用例审计。只接 Linux 普通应用轮及历史每格；不把历史组当一轮。本机普通轮与历史每格由父层按 [INV-199](../../invariants.md) 和[逐轮核验规则](../../DEVELOPMENT.md#受控真窗槽位的核验与释放)在结束时自动处置，不从下一轮接管。存量处置另核授权。`F-G0BUDGET-01` 单列；不改准入、不在轮内删文件，不动产品、用户数据、旧恢复文件、构建根、显示目录或其他轮次。

### G0.1 先确定证据与处置边界

- [ ] `tests/utils/g0-finish.mjs` 及同名 `.d.mts` 只接受父层本次创建的 `RoundContext`。保存原命令、原退出码与信号、原判读、证据缺口、目录检查和处置结果，分别报告。用 `tests/unit/tools/g0-finish.test.ts` 分别核成功与失败：原判读不改变处置资格，审计不完整不得删除，其余安全条件任一不满足都须留置。

```ts
type Check = { passed: boolean; complete: boolean; persisted: boolean; bound: boolean; idle: boolean; interrupted: boolean }
function decide(c: Check) {
  if (c.interrupted || !c.persisted || !c.bound || !c.idle) return 'retain'
  return c.complete ? 'reclaim' : 'quarantine'
}
```

- [ ] `passed` 来自原判据，`complete` 要求应执行题非空、无非预期缺题、首败及所有尝试可对账、全例按原规则封账；守卫跳过不计通过。`persisted` 表示现存原件、缺口说明和清单已独立落盘复读。原本未封账与复制失败不同：前者至多隔离，后者不得移存。`bound`、`idle` 分别由 G0.4 证明归属和停用；任何未知按未证实处理。中断只留现场，不自动续办。
- [ ] 实施前核对 [ADR-0037](../../adr/0037-linux-g0-exclusive-move.md)、使用授权与目标环境的 Linux 排他移存能力。使用系统 `python3 -I` 标准库，以目录描述符调用 `renameat2(RENAME_NOREPLACE)`，不安装包、不改应用依赖。未获准或能力不可用时禁止真实处置，不以普通 `rename`、先查再移、复制后删除替代。

### G0.2 在审计前结束本例应用

- [ ] 在 `tests/unit/tools/g0-case-exit.test.ts` 先复现业务先失败、应用仍在且审计缺退出。将 `tests/utils/e2e-launch.ts` 的句柄登记与退出观察拆到 `controlled-case-exit.ts`，随迁注释和原保护。兑现即缓存进程、PID 和真实退出观察，按用例 ID、框架重试号、attemptId 登记，覆盖迁移、重启、同库多开与首窗重试，不能只记最后一次启动。未取得句柄的超时、晚到、补杀和重试仍归启动器。
- [ ] `controlled-case.ts` 的自动夹具在 `finally` 先结束本例仍持有的实例，已退出不再调用，在关只等原操作；关闭返回不等于进程退出。与 `controlled-attempt.ts` 共用有界等待，给附件留时间；先观察退出，再在本例仍有效时采 `after-close`，最后收集并封账。验证双重关闭、拒绝、超时、重试串账、迟到退出不补封。核 `testInfo.status/errors` 和首败原文，清理失败另记，不吞违规、不覆盖业务错误。
- [ ] `fatal-probe-driver.ts` 的直接启动在取得子进程时登记，确认文件失败也走有界收尾。保留 `e2e-fatal-paths.spec.ts` 各自的终态、退出码和原生调用观察，不造 T2 行。`helpers/lineage-quit-restart-observe.ts` 在原强退点记录 T4C-05 至 08、T4N-01 的用例、实例、信号意图、发出结果与实际退出，同库重开是新尝试。超时杀、清理杀、只发信号、错 PID 或错误实例均不得认作预期强退。
- [ ] 核 `tests/e2e/lineage-note-focus-boundaries.spec.ts` 和 `helpers/lineage-t3-journey.ts`：不测确认的路径用已有自动确认，测取消或确认的题只在相应动作前排应答，保留放行和消费断言。失败清理不猜次数。`w7-snapshot-{isolation,regular}`、`reader-history-snapshot`、`snapshot-structure-events`、`corpus-export` 各 `.spec.ts` 通过 `controlled-dialog.ts` 分次安排 Linux 应答，保留 Windows 原安装时机与累计计数。不改业务断言或为已退役题补逻辑。
- [ ] 先红后绿核 `tests/unit/tools/g0-dialog.test.ts` 与实际用例：拒绝阶段中断没预排，首次消费后中断没第二份，取消恰消费指定应答，多排仍报 `script-remaining-unused`。错种类、原生下探、读写失败和余量仍判红，不以清空队列消除缺证。
- [ ] `F-QUITHAND-03` 只改 `lineage-note-focus-boundaries.spec.ts` 的应用级退出取消观察。发出 `win.evaluate` 不表示渲染进程已完成订阅；参考 `F-QUITHAND-02`，以 `await win.evaluateHandle` 返回不等待帧的对象，确认首帧与取消监听都已注册，再安排取消并调用原 `app.quit()`。注册失败不触发该动作；只取首帧，在首次取消到达当时固定请求号对，不用迟到首帧补齐。退订、释放句柄不覆盖原错。保留非空、同号、正文、重试写入与最终关库断言，不改产品、超时或其他用例。仓外隔离延迟注册，旧顺序须能漏帧、新顺序在注册前不得发起退出；核缺帧、反序、错号和注册失败仍红，再跑原真窗及相邻退出用例。若已就绪仍漏帧，停止该项并保留现场。

### G0.3 普通轮和历史每格共用父层收尾

- [ ] `tests/utils/g0-evidence.mjs` 建立 `RoundContext`：父层在仓外私有档案中排他建本次目录，绑定项目实路径及设备号、inode、父进程身份、一次性调用号、原参数和旁槽快照。子层只收本次关联号，不能指定源槽、移存目标或批准。历史另记组 UUID、格、输出叶和父层 T2 身份，T2 的 `hostPid` 此时不是 G0 owner。`tests/e2e/global-setup.ts` 仅对 `issued=true` 句柄关联实际 G0 和 T2 轮号、槽名、签发者、目录签名和回执身份，原 `retain` 后记结果和 CLI 码；不导出 nonce，不把复用句柄或日志当处置权。
- [ ] 普通轮在 `scripts/run-e2e-1024.sh` 对 `npm run test:e2e` 这一路接入。保留 [ADR-0035](../../adr/0035-linux-e2e-window-manager.md) 的取消、等待和内外码规则。在私有会话真正退出、读取内码与取消标志后，先固定原返回码，再同步调用一次 `finishRound(context)`。分别记内码、外码、可获的信号和缺失项，不能由 137 推断强退。未签发、`--list`、通用命令、诊断、CI 及非 Linux 不处置。管理器、worker、reporter 和 owner 不负责移存。
- [ ] **历史接入停点。** 按[开发指南 §5](../../DEVELOPMENT.md#5-排错)核对 `history-e2e-runner-core.mjs` 的 `cleanEnv` 与 `history-e2e-runner.test.ts` 的负例：父层试验开关和轮次凭据不得传入，桌面、显示与语言环境必须保留。任一不符先停止接入，不得擅改继承规则或让父环境中的轮次字段成为本格凭据。
- [ ] 核对通过后，在 `scripts/run-history-e2e.mjs` 装配 `tests/utils/history-e2e-runner-core.mjs` 及同名 `.d.mts` 的独立收尾接口。清理父环境前排除 CI 和显式 CI 暂存。每格父层创建上下文；显示包装仅回传内外码和取消事实，不二次收尾。保持 `endRound`、子码、父摘要、同步 CI 取件的顺序。非零保留原码和 `not_run`；零只运行既有判读一次。两路取得最终格结果后、返回或启动下一格前等待同一 `finishRound`。异常保留原异常，不以收尾结果覆盖。
- [ ] 依 [INV-200](../../invariants.md) 保存当次摘要及原始输入、审计附件、启动账本、尝试登记与原始终态、对话框记录、首败及必要诊断；历史逐格另存 `pw.json`、子码、父摘要和判读。`first-failure-reporter.ts` 在首败落盘时即按轮保全，重试转绿不覆盖；核实际轮号、首败指针与附件，无首败不认旧档。对账键为题目/重试、G0/attemptId、T2/launchId/attempt；双向核 PID、退出及各自预期。直接启动单独对账。`latest`、账本汇总、采样输出均不能单独作证。
- [ ] 回收异常单报，不改测试、包装、格结果或 CI 取件。单格失败仍按原码首错即停。仅目录留置、证据已保全时下一格照常核准入。若唯一原件仍可能被覆盖，禁止再启动；已过格保持通过，未启动格记未运行，历史组按启动前证据目录故障返回 1，不得报全组通过。此条件只保护尚无独立副本的原件，不把 reporter 警告等同于格失败。
- [ ] 原件与缺口清单写入本轮 `evidence/`，与整槽目标 `environment/` 分离，目录 0700、文件 0600，按描述符读取、排他写、同步文件及目录、复读摘要。原始私有回执不外传。归档父目录由受信调用方固定，不能位于槽内或可被轮转的目录。仅传调用号推导交接位置，核父子关系与排他记录；交接缺失或重放不产生处置权。
- [ ] `tests/unit/tools/g0-evidence.test.ts` 和 `g0-runner.test.ts` 核错轮、旧首败、重试转绿、账本缺项、`app-exit-unconfirmed`、伪造环境、内零外非零、缺内码 94、格判读红而子码零、子码非零、CI 取件失败和下一格启动顺序。对比原件另有副本与只剩可变缓存两路，核当格原码、整组状态和下次启动次数。

### G0.4 只移动核实过的整槽，完整结束后按清单清理临时环境

- [ ] 先在隔离夹具实现 `tests/unit/tools/g0-storage.test.ts`，不得传入实际槽根。经 G0.1 批准后由 `scripts/g0-storage.py` 封装 Linux 目录操作，`tests/utils/g0-inspect.mjs` 负责验证；不提供扫描接管或指定任意源路径的命令。复用 `g0-identity.ts` 常量和 `g0-owner.ts` 签名，不用活凭据验证器重新激活已收口的轮次。
- [ ] `bound`：由可信父层上下文推导本轮唯一槽，核属主、权限、设备号与 inode、`grant.json`、`retained.json`、owner 的 PID/启动时刻/启动标识和凭据已失效。逐项核根、tmp、xdg、attempts、登记的 profile 与允许共用关系。清单限深限量，核目录身份、文件类型、内容和硬链接全在树内；未知来源、越界、替换或挂载即停。不得把预算扫描的文件名豁免用作处置权限。
- [ ] `corpus-export.spec.ts`、`lineage-topic-node.spec.ts` 和 `zcode-link.spec.ts` 的独立导出目录与模拟主目录不属于 profile。保持原位置、隔离和全部业务断言，用测试助手在新建时随本例记录目录签名、轮号、题号和重试号。父层仅认可本轮 tmp 的直接子目录，不认前缀、不接管已有目录、不与 profile 或别例共用。登记或核验失败只影响目录判断。先用隔离根核实未登记、错轮、替换及越界均留置，再跑原题和普通强退轮，核真实文件与渲染文字，非受控入口行为不变。
- [ ] `idle`：核 owner、全部登记进程和受控子进程确已停止；另查同用户进程的打开描述符、工作目录、根、可执行文件、映射及 Unix 套接字和挂载。按对象身份核，排除本次检查自己固定的句柄。签发前由父层记录既有外部进程的受限类别，核对系统启动标识、PID、启动时间、外部 cgroup 和本次检查 cgroup，均一致才排除对应类别。无基线、身份不明、同组及子组、新增受限或可见占用不能放行；不硬编码名单。用隔离进程与受限样本对照，确认同名换新、映射或监听仍能拦截。无法证明停用则不处置。
- [ ] 对预期强退，在发信号前绑定实例、profile、锁链接原文、对应临时目录及套接字的实际身份，收尾核真实信号、残留对象和停用证据。只读取链接本身，不跟随、不凭 `SingletonCookie` 或 `SingletonSocket` 名称放行。普通路径拒绝链接，越界链接、伪造配对、无来源套接字和无确认的退出均不得进入成功回收。
- [ ] `finishRound` 先对账并留证，再判定。移动前重验当前目录与清单、停用状态、旁槽及证据；写意向并同步，在同一文件系统排他移存整槽。复核目标身份、内容、原槽已空和旁槽未变。`quarantine` 只移存、不删除；`reclaim` 仅在复核通过并留存凭据原件和处置记录后，按描述符对照清单逐项移除本轮 `tmp` 和 `xdg`。不可递归盲删，不删证据。更名后异常保留目标及实际进度，不反向覆盖、不按原槽名重试。
- [ ] 用 `g0-process.test.ts` 的隔离根对照成功、完整业务首败、包装非零与未封账。先证明旧策略会保留完整失败轮的临时环境，且只改建议不能代替实际回收。核失败原码、首败原文、启动账本、签发和收口回执仍可读，临时目录已删除，原槽可复用且旁槽不变；未封账仍不删。等强保护通过独审后才迁移旧的完整失败隔离观察点。
- [ ] 验证目标已存在（含空目录和竞争创建）、跨盘、异物、复制或同步失败、移动前后替换、中断和删除中途失败。核源/目标实物、证据可读、旁槽不变、二次执行被拒和真实已释放空间；仅移出槽位不能报已回收磁盘。

### G0.5 验收、启用与存量核验

- [ ] 沿用 Task 9 的 `run_logged`，分步用 `npm test -- <实际文件路径>` 核上述新件及 `tests/unit/` 下 `g0-{owner,identity}`、`e2e-launch-policy{,-late}`、`e2e-controlled-platform`、`main/e2e-dialog-policy`、`e2e-result-archive`、`tools/{history-e2e-runner,ci-e2e-evidence}` 各 `.test.ts`。改前改后核题名、数量、失败原因和退出码；不扩大存量行数锁。先隔离负例再真实入口，Linux 重活在保护入口内串行。
- [ ] 先在隔离根实测移动与删除，再在仓外独立副本启用本轮父层的一次性内存授权。私有显示核普通成功、原强退和直接启动，受控触发业务失败、未封账、未用应答和中断，核首败不变。历史至少连续两格，核逐格独立归档、合格槽可复用、旁槽不变。不以全部留置、仅测纯函数或改写旧证据替代。
- [ ] `node scripts/g0-round.mjs close` 仅按本项目实路径和当前会话标识的摘要查收尾记录。验证无测试、跨项目、跨会话、重用原槽、缺回执、错轮、失败和重复检查，不重删、不启动测试。每次会话结束前检查，失败由本会话处理并简记，不按次数自动扩大验证或立案。
- [ ] 通过独立实施审查和主控验收才同批切换执行入口、`AGENTS.md`、INV-199、`docs/DEVELOPMENT.md` §1/§5 和 `docs/DEV-SETUP.md` §5，核架构索引、INV-200 与工单。复审实际启用差异，同一终态沿 Task 9 跑 `verify`、应用和历史 `--group all`，核所有原结论、自动收尾回执、证据和复用。异常不得宣布启用成功；保全现场，停止后续处置。
- [ ] 存量只在另获授权后按已确认清单逐项核原件、项目、两种轮号、目录身份、占用和缺口。用户知悉缺口仍明确点名废弃时，按 [INV-199](../../invariants.md) 和[逐轮核验规则](../../DEVELOPMENT.md#受控真窗槽位的核验与释放)人工处置。复核原槽释放、旁槽不变、临时目录已删除和原件仍可读。不得补封、按名称接管、批量清扫或从移存批准推导删除权限。此操作不代替自动回收的停用证明和启用验收。

## 整体界面改造与专项验收（Task 9 之后）

按[工作区布局与 UI01、UI02](../../design/2026-12-14_folder-workflow-requirements.md#工作区布局整体界面改造)分两批实施。每批先核对实际入口、实现方案与测试合约，再独审和核对实施授权。保留隔离、保稿、失败、重试和在途保护；不为退役入口建立兼容分支。

1. **UI01：先打通目录和引导。** 将 `Rail`、`WorkspacesPage` 和 `FolderNav` 的课题与文件夹操作归入文献库目录。复用 Task 6 的进入判定和 Task 8 的公共命令。先验证引导态可选课题、可新建或重命名，清单和核夹失败可重试或回选；核实展开、右键和跨课题确认不会提前切库或泄露正文。用顶部新建按钮走查宽窄两种布局，核对软件图标、同字重选中态和键盘可达性。
2. **UI01：再替换入口。** 证明目录能进入目标图、回库并保持正确归属，阅读器与图页的只读路径无切换入口。复用 T6.2 的 V02c 和在途保护，不为目录单列笔记规则。替代路径和等强保护经过验证与独审后，逐项撤下主导航的课题管理入口、独立管理页和图页文件夹选择器，保留年月定位。若引导无出路、退化为未核实范围或丢失重试入口则停止。按生效范围更新 INV-87 和架构说明。
3. **UI01：调整常规界面的配色与字体。** 第 2 项的图页选夹入口替换验收后，按[常规界面的配色与字体](../../design/2026-12-14_folder-workflow-requirements.md#常规界面的配色与字体)执行。先用同一批文献、窗口尺寸和缩放档位记录改前实字与可见行数，再依次调整：
   - **文字颜色。** 核对 `theme.css`、`theme-shell.css`、`workspace-bar.css`、课题目录、文献列表、阅读器和图页控件。先分开文字、图标、选中底色和焦点边框的颜色，尤其检查继承 `currentColor` 的图标。不得全局改写强调色，误改主按钮、标签、连线、告警或禁用状态。
   - **字体和字号。** 依 INV-11、39、61、71 核对两种主题、系统字体回退和 `--fs-*` 的实际使用位置。保留字标字体、用户缩放档位、PDF 页列补偿和画布独立缩放。全软件文字收敛由 UX6 实施，以 UI01 两档常规字为准；保留字号与颜色单一来源、主题切换和缩放检查。
   - **间距与验收。** 根据真实渲染调整行高、内边距、列宽和截断，不能靠放大全页或要求用户调高缩放解决。对照 `shell-rail.spec.ts`、`workspace-directory.spec.ts`、`library-explorer.spec.ts` 和 `ui-scale-viewport.spec.ts`，在 1024×768 和宽窗核对两种主题、三档缩放下的实字、焦点、篇数、列表密度、笔记和总评。发现字形裁切、必要操作不可达、列表密度明显下降或 PDF 缩放被改变时，先修正再验收。按生效范围同步主题说明和不变量。
4. **UI02：区分线型选择和手势。** 对照 [ADR-0033](../../adr/0033-lineage-mode-focus-toolbar.md) 和 INV-80、83、145、149、177，先明确可见锚点、卡身、已有线与手柄、空白、笔记和聚焦按钮的操作范围。保留连续建边、分线型记色、重复拒绝和逐笔取消，不再以线型选中状态独占画布。验证两笔间可直接操作其他对象，按下后经过其他区域不切换手势，失焦、组词和保存期间的保护不减。
5. **UI02：先核对卡片文字与尺寸。** 对照 UI02 专项验收第 4 项，分开调节界面缩放和画布缩放，核对标题、期刊、编号、标签与年月文字。UX6 使用统一字号，不为画布另定档位。若需改变卡片边界，先统一布局、命中、锚点和避障使用的尺寸，再验证落槽和走线；不能只放大文字或靠缩小画布消除重叠。
6. **UI02：先确定占槽数据与历史，再改预览。** 核对 `capacity.ts`、`drag-session-geometry.ts`、`TimelineMonthFrame.tsx`、`card-drag-grid.ts`、`lineage-topic-slot-intent.ts` 和 `lineage-topic-slot-reroute.ts`。按 [INV-75、98、100、140、145、185、186 和 INV-SLOTGRID-01](../../invariants.md) 区分保留与替换项。按月保存奇偶行容量基准和实际格号；自动组不把旧序号断档当作手动空位。`slot-grid.ts` 和 `month-slots.ts` 是跨进程计算依据。先以 UI02 的丙落右槽例验证真实写入、原位不写、冲突拒绝、撤销重做、重载与窄窗横滚。同步核对涉及槽位的增删、移动、年月变化及读回路径。再用同一套槽位定义驱动扩框、新行整排候选、逐槽命中和最终落位。若预览与落位不符、空位丢失或仅因收放侧栏而改位，停止迁移。
7. **UI02：按落位后的实际几何核对连线。** 对照 INV-79、119、186 和 W9⑦，保留锚点、实卡及年月避障、布局稳定后重算的保护。用空槽穿线后放卡、邻卡让位、下方月份位移、两端不动但路径受阻、同月无关手调线作正反例。重算显示路径与改变手调折点分开判断；需修改的折点与本次落槽共同提交、回滚及撤销重做。不能用整月清折点或只检查被拖卡的相连边替代。用 `lineage-ui02-obstacles.spec.ts` 核实落槽前后的可见路径和数据库读回，另验换位后原锚仍可用于下一笔。
8. **UI02：先验替代路径，再撤旧模式。** 在 `lineage-ui02-slots.spec.ts`、`lineage-ui02-obstacles.spec.ts` 和 `lineage.spec.ts` 的 T9、跨行插入及候选槽用例基础上，实拖核对末行已满与未满时，月框扩展的同时新行已出现且可选，拖影、自动滚动、让位、落位与框外回弹正确。按第 6、7 项的新观察点复核占槽和走线，不重复迁移已替换的断言。逐项核对依赖旧模式或线型独占的入口与测试。先建等强测试、证明能识别错误并独审，才可迁移被新决定替代的断言和撤下三模式入口。按生效范围同步更新架构、ADR 和不变量。

**集中视检。** 第 8 项完成后、联合验收前，用同一版文献库、阅读器和脉络图的真实窗口对照美观性。重点与用户讨论配色、主要功能的强调方式，以及图标、符号和色块如何区分操作与状态。默认保留已验收的排版和布局，按确认结果调整。各项实施期间仍须及时处理文字裁切、遮挡和操作不可达的问题。

## 交互修复与联合验收

**范围。** 按[需求 §5](../../design/2026-12-14_folder-workflow-requirements.md#5-工具栏与状态反馈)与[§9 验收场景](../../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景)交付。先以 UX0 留齐改前证据，再按[批次范围与会话分工](#批次范围与会话分工)组合已获准的工作：

- **从文献库到图再返回。** 同批核 UX1 年月定位、UX2 公共响应与回图、UX3 拖卡与连线。UX2 只改已定位的瓶颈，UX3 单独复现；拖线、卡框和回图复用边界明确后，同批接 UX8 自动线间距。共用数据和视口，逐项隔离变量，不用全局变快证明手势问题已解决。
- **从阅读到标注和面板操作。** UX4 单独复现拖选，和 UX5 删除标注、UX6 文字样式、UX7 面板布局同批安排。UX5–UX7 可在其他项等证据时推进，UX7 的最终排版以 UX6 为准。
- **UX9 联验。** 依赖所有相关项通过。无复现或需新裁决只停对应项，不把未解决的项目计为通过。

**每批的共同步骤。** 路径以 `src/renderer/` 为基准，图页、阅读器分别指其 `features/lineage/`、`features/reader/`，单测和真窗默认在 `tests/unit/renderer/`、`tests/e2e/`。列出的测试是核查入口，不代表已经覆盖。每项沿 §1 和 [Task 9](#task-9-8-l8同版验收与发布限制) 的 `run_logged` 留存日志。按真实影响完成方案与独审，另核实施权限。跨模块、异步、保存和历史先写明接纳、拒绝、已接收操作及状态迁移。先跑受影响基线；用下列操作写红例并核实错因，最小修改后同例复绿、回归邻接路径、独审实际差异。与目标冲突的旧断言逐条说明原义务、新观察点及保留负例，等强替代能检错并独审通过、获迁移授权后才退旧。若非单纯退役的内部实现或存在冲突，停该项请用户裁决。按生效范围同步架构、不变量、相关 ADR 和工单，按逻辑单元另核本地提交授权。不使用真实用户库或 PDF 做复现。

### UX0 操作基线（UI03、V08c）

- [ ] 固定版本、隔离数据、显示方式、窗口尺寸、主题、界面与画布缩放。用短列表、长列表、单栏及双栏样例和同卡数的无边图、带跨年月线的长图。先验证夹具正常，记录卡数、边数和窗口实际大小。普通测试用受保护的私有显示；开发版与构建版、私有显示与真实桌面分别注明。与用户交互有关的桌面复核需单独安排，不能把虚拟显示结果当作用户桌面结论。
- [ ] 从未进图的文献库开始，走查筛选、切页、阅读器翻页与选字；再初进图、平移、拖卡、连线，按 V08c 往返后重测先前操作。每条路径分开记录冷启动和连续返回，保留逐次耗时、典型值和最慢值。至少在同条件下重复三次返回；从点击到首次可见变化、可响应下一次输入、图形稳定分别计时。记录长任务和掉帧发生区间，不以平均 CPU、启动日志告警、按钮变色或单个请求次数判因。
- [ ] 按结果分流：进图前也慢，先核公共输入、主线程任务、提交与绘制；仅回图慢或进图后才慢，做 UX2 的对照；只有特定手势异常，做 UX3、UX4。开发版独有、构建版独有和平台差异均保留，按实测主耗时一次改变一个因素。不关安全隔离、不放宽资源限制；证据不足时不先改 GPU 参数、重写页面或套缓存。

### UX1 年月定位只滚动画布（UI02、V08b）

- [x] **验证标签与末端。** `nav-timeline-index.tsx` 的年份首月及单月经 `requestFrameScroll` 到 `timeline-nav-sync.ts`。按 [UI02](../../design/2026-12-14_folder-workflow-requirements.md#ui02-脉络图直接操作) 在长图中分别核实月标签、月框、缩放后内容底边和画布可视内框。月框顶边贴顶会裁掉标签上缘；缩小画布后，仅按布局滚动上限定位会在末月下方留下大块空白。
- [x] **核实两项替代预期。** `timeline-nav-sync.test.tsx` 和 `lineage-month-scroll.spec.ts` 按月标签真实上沿而非月框顶边定位。80% 缩放时末月不强求贴顶，核对实际内容底边、保留的上文和手动滚动余量。验证目标月、标签实字和上下边缘、卡片及视口高亮。保留非零初始位置、边框、重复点击、缺月、消费清理、重挂不重播及 `activeFrameKey` 上报。
- [x] **只改导航触发的纵向定位。** 按 INV-34 只写 `.timeline.scrollTop`，用含画布变换的矩形差换算界面缩放，同时受实际内容底边和容器滚动范围约束。不缩短布局盒，不改手动滚动、横向位置和缩放。实点年份、中间月、末月、未定月并往返，分开核实宽窄窗、界面及画布缩放。验证 `.timeline` 以外的 `main`、文档、顶栏与两侧面板不动，保留 `reader-scroll.spec.ts` 的独立负例。

黑块与整窗裁切按 V08b 另核。上述定位回归不能代替真实桌面验证，未复现时不推定原因。

### UX2 全局响应与同图返回（R03、R06、R11、UI03、V08c）

- [ ] 沿 `app/useAppNavigation.ts`、`app/view-flush.ts`、`app/ViewHost.tsx`、`LineagePage.tsx`、`use-active-graph-projection.ts`、`use-capacity-layout.ts`、`use-lineage-routes.ts` 分段计时。在 UX0 的同卡对照中分列离场交稿、图数据读取、`folders.list`、挂载、测宽、`buildSnapshot`、`planRerun` 模式及 `routeAll` 次数与耗时。INV-182 同图复用不免除 INV-183 图名清单首读。用 `lineage-b2-remount-refetch.test.tsx`、`lineage-route-stress.spec.ts` 证明数据复用和画面响应是两个判据。
- [ ] 若瓶颈在通用交互、离场、读取或布局，先用相同输入和一个无关操作的对照，定位到具体多余的调用、订阅或布局，再为这一处独立设计、验证。不得跳过交稿、缩短失败等待、禁用快速切换或把隐藏图页当作活动图。若页面常驻成为必要方案，须另审可见性登记、快捷键、历史定位与离场生命周期，不能只给页面加 `hidden`。
- [ ] 首次进图和重挂都慢时，分开计构表、逐边分配与最终净空检查。跨月长线的主要耗时在交点搜索时，按 `routing/lane-search.ts` 的末桩约束减少无效扩展，不限制最终拐数。用 `lineage-route-search.test.ts` 手推等长并列和占用迫使长绕的路径，保留原金标、完整搜索、占用溢出和全表回退的顺序。与改前同一快照逐边核对全部路由字段。
- [ ] 重挂仍重复全算且同图快照确能命中时，按 [INV-210](../../invariants.md) 复用最近一次完整结果。区分独立全算和保留部分旧线的重排，后者可能改变锚占用，不能用于重挂。命中也须向空画布首次发布；未命中不预画旧线。保留拖拽挂起与终局重算、同图工具和聚焦、原图在途写与需要重读时的权威结果。
- [ ] 用 `lineage-route-remount.test.tsx`、`lineage-rerun.test.ts`、`lineage-routing-outer.test.ts` 和压力真窗对比同图命中与独立冷算的实际路径、命中和锚占用。覆盖空图、改线、移动、侧栏、缩放、重新读图、换同名夹、切库和在途失败。按 UX0 逐次复测，分列首次进图、增量改图后首次返回和不再改图的连续返回，确认没有把等待转移到下一次点击。未复现、没有可量收益、几何不符或破坏隔离即停，不用平均值掩盖反复长停顿。

### UX3 拖卡与连线反馈（UI02、V08d）

- [ ] 用 `lineage-ui02-direct.spec.ts`、`lineage-ui02-slots.spec.ts`、`lineage-anchor-consistency.spec.ts` 在长短图复现。控制有无线型、缩放和已滚动位置，连续从卡中央、卡内近边非锚点、显示锚点、星标、线柄、空白处起手。先区分没有启动、拖影不跟随、误进画线、松手回弹和写入后回滚。采集按下、移动、松手和实际恢复位置，不能只在松手后断言。
- [ ] 核 `use-timeline-press.ts`、`card-drag-session.ts`、`use-timeline-orchestration.ts`、`useDrawLine.ts`、`CardAnchorDots.tsx` 与 `DrawAnchorHint.tsx`。按证据修最早错误入口，保留按下时决定手势、5 屏幕像素拖动阈值和原月约束。提示、按下、移动吸附、松手使用相同坐标和可见点身份，区分可拖卡身、可用点、实际命中点及预览线。先证是否因错帧、过期提示或每次移动全图量测导致，不盲目扩大吸附区、延长等待或移除布局保护。
- [ ] 以 `lineage-ui02-gestures.test.tsx`、`lineage-ui02-drag.test.tsx`、`lineage-drawline.test.tsx` 验证快速连续两笔、拖过其他对象、取消、重复及误触零写；真窗实拖验槽位、线端、重开、撤销重做，复核 INV-80、83、109、119、145、185、186。若要改变现有命中范围或手势分工，先确认再迁移。

### UX4 PDF 拖选稳定性（UI04、V08e）

本项保留规整样本和原生手势的基础保护。复杂排版下的页内阅读顺序、同栏多段、明确入栏、跨行复制和笔记回查由[专项 RW0–RW3](2026-12-23-reading-and-notes.md#rw0-复现与对照)负责，不在此另做分类或复制实现。V08e 同时核对拖动过程和按 D7 确认的复制结果，两组证据均须保留；V08i 另核跨段与跨栏的中间文字。

- [ ] 同类故障先设计再实现。以 `selection-flicker.test.tsx`、`selection-drag-controller.test.ts`、`selection-twocol.spec.ts` 为基线。用合成单栏和双栏文献记录真实鼠标经过字隙、行尾、行间、栏界、反拖和静止半秒的中间帧；对齐指针、原生选区两端、自绘灰块、工具条出现时间和原文位置。区分灰块消失、非空但跳行、弹层变化、整页重绘。程序化选区仍作逻辑对照，不能代替原生拖选；平台不扩展原生选区时单列未验。
- [ ] 核 `interact/selection-drag-controller.ts`、`selection-slot-projection.ts`、`selection-events.ts`、`selection-evaluate.ts`、`selection-paint.tsx` 和 `view/text-layer.css`。对照字符、容器空隙、其他文本块的端点投影，分开验证修正回写、帧合并、停顿和松手校正。根据首个错误帧确定修复点；不默认取消停顿工具条、不用延时隐藏选区掩盖错误。
- [ ] 断言停驻非空选区连续稳定、同行单向移动不突然反跳、自然缩回可清空。核复制原文、标注读回、反拖、双栏不串栏、缩放与无关页不闪。保留 INV-37、58、142、170、178 和既有输入保护；无实测帧不能认定已解决。

### UX5 删除单条标注免确认（R11–R13、UI04、V08f）

- [ ] 在 `reader-comment-receipt-actions.test.tsx`、`w9-annotation-delete-isolation.test.tsx` 及 `tests/unit/main/w9-annotation-delete-journey.test.ts` 区分旧确认断言和真实写保护。菜单、编辑器分别实点，记录对话框次数、物理写、历史项及撤销恢复的批注。删除前仍要核实前值和未决批注；用旧实现弹出确认作为红例，不将自动点确认当作免确认。
- [ ] `interact/annotation-delete-isolation.ts` 仅退役普通标注删除的确认步骤和对应专用应答。先核对编辑器未提交草稿的现行处置，若移除确认会无提示丢稿，停该路径先定处理规则。保留忙态去重、实例与代际校验、失败和未知结果的原号核实。按 INV-23、196 和 ADR-0034 复验撤销、重做、关页、切换以及文献删除仍需确认；不得关闭全局对话框审计。

### UX6 全软件文案与文字样式（R20–R22、UI01、UI02、V08a）

- [ ] **先整理文案和写入反馈。** 逐域清点 `shared/save-status.ts`、`app/use-workspace-status.ts`、`WorkspaceBar.tsx`、阅读器笔记与 `AnnotationEditorActions.tsx`、`lineage-write-executor.ts`、设置、AI 预算及主进程对话框。以公共命令和领域文案模块作唯一来源，跨进程复用才放 `src/shared/`，不新增依赖。覆盖静态字面、拼接、通知、标题、提示和无障碍文本；不对渲染结果或用户数据做全局字符串替换。先证明旧版会输出 R21 禁用语，再核成功路径静默、按钮名称仍在、失败与未知仍能定位和重试。
- [ ] **再统一排版。** 从 `shared/theme.css` 的公共变量出发，以按钮、说明性文字两档为源，整合各域样式、行内样式、标题、原生表单默认、`strong` 和图内文字。可先试 14/13 px，实字核对后定值，不能将试值视为用户已选定。以 `theme.test.ts`、`ui01-typography.test.ts`、`lineage-timeline.test.tsx` 及 `ui01-reading.spec.ts`、`lineage-ui02-card.spec.ts` 核常规文字在所有状态下的计算字重 400，禁用额外字号、伪粗体和图内特例。笔记正文和编辑中的源码仍执行 UI01；仅公式预览内部的数学排版由[专项 RW6](2026-12-23-reading-and-notes.md#rw6-编辑保存与展示)按 UI05 核对。保留可读性、长词换行、卡框命中、列表密度与 PDF 缩放；尺寸无法兼容时先报告取舍，不能暗设第三档。
- [ ] 在 `save-state-button.test.tsx`、`workspace-bar.test.tsx`、`reader-toolbar-note-retry.test.tsx` 中用真实回执、落库、灰点、状态和重试结果替代仅依赖成功字样的观察点。分别覆盖成功、保存期间新改、失败、未知和文件夹定稿。保留 R08 关页确认、R10 退出选择及 R21 灰点原义；同步核对 INV-39、61、71、106、111、187、198。

### UX7 文献库与面板布局（UI01、V08、V08a）

- [ ] **标签可单独先修。** `features/tags/TagDropdown.tsx` 和 `tag-dropdown.css` 目前无条件叠放 `.lib-dd-fade`。在 `tag-filter-multi.spec.ts` 用短列表与真正溢出的长列表，先用截图和末行实字证明遮挡，再用真实滚轮核对滚动位置、末行勾选和编辑。优先去掉常驻遮罩，保留列表自身滚动、固定头尾、筛选和删除保护；若长列表仍不滚动再查滚轮落点，不将遮挡等同于滚轮失效。
- [ ] **先接命令再撤独立栏。** 在 `app/ViewHost.tsx`、`app/WorkspaceBar.tsx`、`app/WorkspaceCommands.tsx` 与 `features/library/FilterBar.tsx` 分离当前归属、命令和异常显示。先在现有工具区验证收起目录、检索和切换失败时的真实范围，撤销、重做、夹定稿状态和返回原篇或原图处理都能触达，再撤文献库独立栏及占高。不要删除共享订阅、隐藏错误或为另两页重复命令。迁移 `workspace-commands.spec.ts`、`workspace-directory.spec.ts`、`folder-graph-entry.spec.ts` 对旧容器的依赖，保留未核实范围前无正文。
- [ ] **开关和页签同侧。** `view/ReaderToolbar.tsx`、`ReaderPageView.tsx` 让右面板开关贴页面最右端，工具溢出时独立可见。`LineagePaneToggles.tsx` 与图页单排工具栏分别核对左导航、右详情的同侧关系。先对照 `reader-toolbar-sidebar-toggles.test.tsx`、`lineage-pane-controls.test.tsx`、`ui-scale-viewport.spec.ts` 和 `lineage-sidebar.spec.ts`：开合前后、宽窄窗、缩放、键盘焦点和提示，核图文不遮挡、不出现重复开关。若改变 ADR-0033 单排工具布局的已定边界，先确认替代决定。

### UX8 自动线优先隔一条空道（UI02、V08g）

- [ ] 在 `lineage-occupancy.test.ts`、`lineage-allocate.test.ts` 先构造等拐点且等价的可行候选。用横向与纵向的五道三线、窄走廊、途中有障碍的假空道、端点相触、垂直相交、无共同跨度与手调线作正反例。观察共同跨度内实际分配的段和中间道可用性，不以两线距离或路径数量单独代替。
- [ ] 核 `routing/occupancy.ts`、`allocate.ts`、`chain.ts`、`rerun.ts` 及 `src/shared/lineage/routing/grid.ts`。保留 `LANE_PITCH`、硬冲突和避障；只在可选的并行重叠段中比较中间道能否贯通且未被占用。先在同等可行、同拐数和路径代价相当的候选中减少贴邻跨度；若仍不能覆盖宽松例，再据反例裁定长度取舍。不把 8 改成 16，不覆盖手调线，不另加一轮全图搜索。核实首段错峰、直连和中段各自适用范围，保持确定性。
- [ ] `lineage-route-slots.spec.ts`、`lineage-ui02-obstacles.spec.ts`、`lineage-route-stress.spec.ts` 对照实际线路、折点读回、锚命中、拥挤退让与 UX2 同图返回。回归 INV-79、112、117、119、185、186 和 ADR-0034 决策 19，撤销重做不丢位，不改无关手调线；出现新增断线、穿卡或明显性能退化不得交验。

### UX9 同一终态联合验收

- [ ] 按 UI01–UI04、V01、V04、V05、V07、V08 及 V08a–V08g 走真实连续路径。宽窄窗、两种主题、三档界面缩放，图内另验缩小、默认、放大；核操作前、过程中、结束后的实字与位置，复测 UX0。按 UI01 检查普通窗口连续重开、移窗、调整宽高与最大化还原，分开记录系统缩放和界面缩放。核对每项实测、未验和阻断，不能以不同版本通过记录拼接或用真窗截图代替性能测量。
- [ ] 按 Task 9 和[开发指南 §1](../../DEVELOPMENT.md#1-日常命令按场景选入口)在同一终态串行跑 `verify`、常规真窗和历史全组，逐项核退出码、题名、真实执行数、首败与回收结果。不另跑全量单测。Linux、Windows、macOS 字体与真窗、真实输入法、正式包、性能走查和远端 CI 分列，未验不代签。确认提交、推送和发布权限之前只交付本地结果。

## Task 10: §9 SYNC：远端同步的独立规划（R26–R30）

**前提：** 按[需求 §8.2](../../design/2026-12-14_folder-workflow-requirements.md#82-同步与备份的决定和未决事项)区分已定原则与尚缺的决定。优先评估私有部署，未确定实际服务商。正常交接、离线积压和原设备遗失分开验证。未解决对应前置问题或缺少独立授权，不接入真实服务或预埋联网逻辑。现有 `src/main/services/snapshot/export-snapshot.service.ts` 输出结构数据和 PDF 引用，`import-snapshot.service.ts` 做跨库合并，两者都不是同步或整库恢复协议。

| 批次 | 设计和验证任务 | 准入结果 |
| --- | --- | --- |
| SYNC-0 数据与权限 | 在 ADR 中明确账号、课题与设备身份，业务表与原件清单、保留期限、密钥与撤销、初次绑定多份旧库、断网/遗失设备处理。核 `src/shared/constants.ts`、`src/main/http/http-client.ts`、`src/renderer/features/settings/DataCategory.tsx` 及 `docs/security.md` 的本地承诺。 | 先通过隐私、联网与出网域名决策，再单独授权；未启用同步的本地用户不受影响。 |
| SYNC-1 单写交接 | 隔离模拟服务验证编辑权代次、同账号竞争、过期请求和只读旁路；覆盖直接写、导入、删除、后台任务。持权设备离线可写，联网后补传；正常交接时停止接收新编辑，保存并上传至确认位置后交接，新设备追平后才可写。 | 未交接时其他设备不因断网或超时取得写权；交接后拒绝旧设备迟到请求。D5 的遗失接管与未上传内容处置未定前不冻结协议。 |
| SYNC-2 完整初始化 | 核 `src/main/services/import_/file-store.ts`、`src/main/workspace-layout.ts` 和 `src/main/db/repos/snapshot.repo.ts`，建立一致的数据起点、文件清单、内容摘要与后续变更起点。首次重建在隔离目标校验后再启用，不复制运行中的 SQLite 单文件。 | 新设备离线能打开实际 PDF、批注与图，漏件可续传；已有同内容原件不重复上传。 |
| SYNC-3 同事务增量 | 先列全写入矩阵，包括不进撤销历史的业务写。事务内登记稳定操作标识、顺序、数据归属与变更；提交后发送，确认后才回收。撤销、重做、删除、移动各按最终变化登记，不上传输入草稿、按键或撤销栈。 | 模拟回滚、提交后崩溃、断网、乱序、重复投递、丢回执、删除后重放。V11：所有端业务数据与文件一致，读端和旧写者均不能提交。 |
| SYNC-4 手动交换退出条件 | 按 R26、D4 核对 `SyncKeySection.tsx`、`SnapshotImportButton.tsx` 与当前用户的原件、密钥。开发期不另做旧包兼容。 | V11 验证新设备能重建最新业务状态和 PDF 后，再单独决定是否退役手动交换；不得把同步完成当作备份完成。 |

## BACKUP 独立完整备份与恢复（R31）

按 D4、D6 单独设计，不等待同步服务，也不把同步协议当备份格式。先明确恢复点保留、内容清单、密钥与原件保护、恢复目标及覆盖确认；核对 [ADR-0013](../../adr/0013-backup-restore-posture.md) 的现行手动边界后再决定实现。用 V12 断网验证完整恢复、缺件拒绝和删除前后恢复点的区别。无法验证完整性、可能覆盖原库或需要未经授权的密钥处置时停止。恢复不能自动接管同步编辑权。

## 10. 需求覆盖索引

| 需求 | 主责批次 | 交验场景 |
| --- | --- | --- |
| R01–R04 | Task 6：当前夹与实际归属 | V01、V02b、V05 |
| R05–R08 | Task 1、2、5；Task 6 接离页与关页后的选择 | V02–V04、V10 |
| R09–R15 | Task 2–6：写入结果、退出、历史和来源夹定稿；P 验证 R10、R14、R15 的全量等待与各自处置；T6.3 先落实 R13、R14 的入口限制；T6.4 只定稿来源夹，T6.5 验证手动重选；Task 7 复用 R14；RW4 按 R13、D8 核实移动和快照导入的定稿条件 | V01–V06、V10；V02a 总评已有行清空、缺行空稿确认与局部撤重、V02b 异夹拒写与混合历史保护、V02c 悬浮笔记结束编辑与定稿、V02d 总评立即撤销与重开、V03a 先关后移、V06a 增强与离夹、V08h 只读后移动和快照导入；另核删除和导入保护 |
| R16 | Task 6（T6.1）：进程内按课题恢复、重启回主图、主图回库、删夹回退和取消混合浏览 | V01、V05、V06、V09，Task 7 联验 V07 |
| R17–R19 | Task 7：只读课题检索与结果进入 | V05、V07 |
| R20–R22，D1、D3、D8 | Task 5 保留灰点语义；Task 8 统一命令；UX6 静默成功、UX7 迁移操作入口；[RW4](2026-12-23-reading-and-notes.md#rw4-定稿入口和结构写) 调整夹定稿图形和准入，保留 Task 3 失败重试和 Task 6 范围保护 | V04、V05、V06、V08、V08a、V08h |
| §5 UI01、UI02 | [整体界面改造与专项验收](#整体界面改造与专项验收task-9-之后)建立目录、图内手势和落槽；[交互修复](#交互修复与联合验收) UX1 年月定位、UX3 拖卡与连线、UX6 两档文字、UX7 面板及标签、UX8 自动线间距；RW4 核对图标 | V08a、V08b、V08d、V08g、V08h；UX9 另回归 V01、V04、V05、V07、V08 |
| §5 UI03，R03、R06、R11 | UX0 操作基线、UX2 按实测优化公共交互和同图返回，UX9 同版对照；RW7 核对真实往返 | V08c、V08l |
| §5 UI04，R11–R13、D7 | UX4 真实拖选、UX5 只撤单条 PDF 标注的二次确认；[RW0–RW3](2026-12-23-reading-and-notes.md#rw0-复现与对照) 核对原块、同栏多段、跨栏、复制和笔记回查；[PDF 统一选区计划](2026-12-28-pdf-selection.md)细化显示、版面分类、页内阅读顺序、选区复用与分组回查；[RW6.4](2026-12-23-reading-and-notes.md#rw64-从预览进入原编辑器) 联验阅读器与图侧的片段回查和公式编辑互不误触；保留 Task 6 写入归属保护 | V08e、V08f、V08i、V08j；公式编辑对照 V08k |
| §5 UI05，R05–R13、D9 | [RW5–RW6](2026-12-23-reading-and-notes.md#rw5-公式编辑与排版选型) 分别核总评、片段批注和独立悬浮笔记的默认预览、源码编辑、保存与重开；[RW7](2026-12-23-reading-and-notes.md#rw7-同版科研任务验收) 联验阅读、图与文件夹 | V08k 分三类核对，与 V08a 对照数学字形和字号边界；V08l 只认同版完整科研任务，不以先期试用替代 |
| D10、R05、R06、R11、UI05 | [SA1](2026-12-27-editor-core.md) 负责三类原框的共同输入机制；[RW6.6](2026-12-23-reading-and-notes.md#rw66-回读导出与分发验收) 负责原生输入和公式联验 | V08m、V08k、V02c；保留 V08l 同版前提 |
| R05–R15、R20–R25 的架构整理 | [SA2–SA7](2026-12-27-system-architecture.md#1-实施顺序与验收归属) 在上述入口保持行为等价，原任务继续负责产品验收 | V02–V06a、V08、V08h、V09、V10；按影响回归，不重复实施 P，不豁免 Task 9 |
| R23–R26 | Task 1、4：保留运行期和手动交换能力，不处理旧副本 | V09、V10 |
| R27–R30 | Task 10（SYNC-0 至 SYNC-4）；涉及 R26 的替代须先满足 D4 | V11：同步、交接、最新状态重建 |
| R31 | [BACKUP 独立完整备份与恢复](#backup-独立完整备份与恢复r31)，不以同步为前提 | V12：离线恢复、误删与独立恢复点 |
