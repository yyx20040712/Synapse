# Synapse 系统架构优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让每项编辑、写入和恢复决定有明确的负责人，修复组词撤销后续写未按时提交的问题，减少同一规则在不同入口各自实现的次数。

**Architecture:** 保留 Electron 进程隔离、按课题装配、现有数据表和统一课题历史。共享原框事件、草稿状态变更入口、普通回执处理及文件夹工作事实；业务模块决定写什么、能否补发和怎样离开。先交付最小的用户可见修复，再按证据选择等价整理，不做全系统替换。

**Tech Stack:** Node 24、Electron 44、React 18、TypeScript、Zustand、Zod、SQLite / better-sqlite3、pdfjs-dist 4、KaTeX、Vitest 和 Playwright。沿用仓库锁定版本。

**Spec:** [需求 R01–R26、UI01–UI05、D1–D3、D8–D10、§9 验收](../../design/2026-12-14_folder-workflow-requirements.md)、[实施总计划 §1](2026-12-14-folder-workflow.md#1-分期依赖与停点)、[阅读与笔记专项](2026-12-23-reading-and-notes.md#1-交付顺序)。本篇是实施建议，不记录执行进度，不授予实施、外部操作或发布权限。现状以[架构](../../architecture.md)、[不变量](../../invariants.md)、[安全要求](../../security.md)与同版代码、测试为准。

## Global Constraints

- 执行[项目流程](../../../AGENTS.md#工作流)、[总计划约束](2026-12-14-folder-workflow.md#global-constraints)和[开发指南 §1](../../DEVELOPMENT.md#1-日常命令按场景选入口)。先核已有结论及适用版本。跨模块状态、保存、历史、共享契约、结构写或安全边界须实现级规划独审、单独授权、独立实施审查和主控验收。发现现行约束冲突，停受影响部分并报告原文、路径和后果。
- 不新增依赖、数据表、迁移、常态磁盘草稿、联网、遥测或第二套请求账本。保留 `renderer → window.api → IPC` 及已有具名桥、`ipc → services → repos → db`。不放宽隔离、CSP、URL、路径、参数绑定和 `escapeFtsQuery` 要求。跨进程定义只在 `src/shared/`，渲染器内部复用放 `src/renderer/shared/`。
- 文件 ≤500 行、repo ≤300 行、renderer 组件 ≤250 行、测试件 ≤500 物理行。拆出第二职责时同迁注释；不扩大存量行数锁，不用删注释腾位置。一个写入面同一时间只有一个实现者。已有测试先保留，不为抽取新接口改旧断言。迁移须按[测试纪律](../../../AGENTS.md#测试纪律)先建立等强保护、证明能检错并独审。
- 以下文件路径默认从仓库根算。`R/` 表示 `src/renderer/`，`M/` 表示 `src/main/`，`T/` 表示 `tests/unit/renderer/`。代码段为拟议变更或测试体，不是现有 API 说明。命令在仓库根执行；示例使用 Bash 花括号展开。本机按全局规则配置 Node 24 和资源保护入口，重活、私有显示及其测试串行，完整日志与原始退出码留在仓外。

---

## 1. 实施顺序与验收归属

**先解决已发生的问题。** R05 要求普通文字停笔 1.5 秒提交。阅读器总评与批注在原生撤销漏发组词结束通知后，能显示新字却不按时写入。它与公式按钮无关。其他任务是减少维护成本的提案，不是已证实的故障或性能收益。SA0 先核范围；SA1 的 E1 是第一项产品变更。没有理由为了整理目录而推迟它。

| 单元 | 前置 | 交付与可否单独停止 |
| --- | --- | --- |
| SA0 基线与边界 | 当前交接和版本可核 | 确定本批改动入口、原有负例、停止条件，复用已有测试；不单独提交空壳。 |
| SA1 编辑内核 | SA0，R05 差异处理已获准 | [E1 事件与续写、E2 选区与焦点](2026-12-27-editor-core.md)。E1 独立可验，E2 不得延误 E1。实现归本项，真实输入与分发归 RW6.6；接入不等待 RW7。 |
| SA2 总评草稿 | SA0；若与 SA1 同批，先结清 E1 基线 | 待写集合和面板投影一次变更；不改变保存节拍、合并和重试。可独立停止。 |
| SA3 写入与恢复 | SA0；与 SA2 共用阅读器写入回归，合批时先 SA2 | 只合并普通回执中等价的步骤，保留各对象是否重试的决定。撤销、定稿和冲突处理不顺带迁移。 |
| SA4 应用协调 | SA0；若已采用 SA2/SA3，使用其终态 | 结构写只查一次同一同步段内的篇写链，共享历史事实而非放行结论。退出与切库继续使用总计划 P。 |
| SA5 图历史内部依赖 | SA0；与 SA3 的真窗验证串行 | 通用结算构造不再依赖具体画边模块。无数据变更、无行为变更，可单独合入。 |
| SA6 进程及外围模块 | SA0，按下文逐项选取 | 修正具体接线重复；没有证据的模块只保留约束与受影响时的回归入口。与 SA1–SA5 无强制先后。 |
| SA7 同版集成 | 本次获准选入的各单元已独立交付 | 核实没有双入口、版本串用或保护退化。与 Task 9、RW7 复用同一终态的合格结果，不代替平台、真实体验与分发验收。 |

SA1 是 [RW6.6](2026-12-23-reading-and-notes.md#rw66-回读导出与分发验收) 中 R05 续写问题的唯一实现入口；RW6.6 先提供失败样本，改后再验收，并非先要求它通过。SA2–SA6 不阻塞 D7、反馈论文、Windows 试用和备份设计，也不据此扩大这些工作的权限。

### 按实际入口组合实施批

按总计划的[批次范围与会话分工](2026-12-14-folder-workflow.md#批次范围与会话分工)选择有依据且已授权的单元。下表给出可连续交付的范围，不新增前置依赖，也不重做已验项。SA0 是每批的准备工作，SA6c 是按影响选取的回归范围，两者都不单独计作实现成果。

| 批次目标 | 同批顺序与执行责任 | 保留的验收边界 |
| --- | --- | --- |
| 从原框输入到保存回执 | 先交付 SA1/E1。E2 在 E1 复验后按需接续；总评执行者按 SA2 → SA2b 收拢待写变更与只读查询，再接 SA3 的普通回执。 | E1 不等后续整理。SA2 的在途、失败和实库对照通过后才进 SA2b。SA3 逐入口核对，不合并各自的重试与定稿决定。 |
| 从文件夹判定到主进程接线 | SA4 用已选入的保存终态；SA5 独立验证图历史。可在同批接 SA6a 多窗广播、SA6a 拖拽导入、SA6b 设置读取。每个执行者负责其入口的反例、产品修改和定向回归。 | 图历史与结构写分别审查，拖拽单核路径与隐藏桥。多窗对照和窗口遍历是一个单元，设置磁盘对照和解析是一个单元。只选 SA6 时共三项实现，不把测试与联合验收另算三项。 |
| 同一版本能否完成连续操作 | 按 [SA7](#9-sa7-同版验收移除旧路径与交付) 把替代路径、连续任务和规定门禁安排在一次集成批中。 | 核实每项的实际结果和适用版本。未选项不记完成，局部通过不等于系统已验收。 |

## 2. 职责和数据流

### 2.1 现有入口与目标边界

| 哪个问题 | 保留的事实来源 | 优化后其他模块怎么使用 |
| --- | --- | --- |
| 哪个课题、文件夹、文献或图可以接收操作 | `M/data-layer.container.ts` 当前课题资源；`M/services/history/active-folder-scope.ts` 和领域实读行；renderer 的 `library.store` 只提供已核实来源 | 接受前核来源，等待后重查。旧操作携原身份结算，不借当前选中项改签；主进程仍独立校验。 |
| 什么内容是用户本次输入 | 各原框及其编辑会话；共享事件只读事实 | 按 D10 接受、拒绝或继续组词。预览、选区、滚动、主题和工具内移焦不产生独立交稿。 |
| 用户还在改哪一版 | 总评 `notes.store`、批注 `TextController` 与卸载残稿、图 `use-note-edit-session` 与 `lineage-note-draft` | 每个目标各自保留当前草稿、原提交快照和最近实读基线；允许正常连续输入，不为共享代码建立第二个全局 store。 |
| 某次写入有没有发生 | `M/services/history/topic-history-coordinator.ts` 的课题代际和请求号，`topic-history-domain-runner.ts` 的事务结果 | 客户端处理原号、原载荷及回执；数据库已提交、界面已刷新、确认已送达是不同事实。请求账本不跨进程重启重放。 |
| 写入哪些列、怎么恢复 | `reader-topic-note.ts`、`reader-topic-annotation-save.ts`、`lineage-topic-floating-note.ts`（均在 `M/services/history/`） | 总评按文献和预期行，批注从事务内当前标注取锚和引文，悬浮笔记核图归属、坐标和原行。仍由原服务、repo 和表执行。 |
| 哪个操作可以撤销 | 输入框局部编辑历史；框外由主进程持有课题历史 | 保留 `originInstance`、顺序、版本与实体依赖。阅读器局部逆写成功后按关联与课题历史和解，不把和解失败误报为物理写失败。 |
| 能否导航、关页、退出或定稿 | 各对象提供已有待写、在途、失败与未决事实；应用层决定范围和动作 | `R/shared/save-status.ts` 只派生显示。灰点不是数据库写入凭证，空队列不证明操作成功。不同范围不共用一个 `isSaved`。 |

### 2.2 保存、恢复和异步边界

每次异步等待都区分三件事：用户现在在看的文本、已经交出去的文本、数据库最近确认的文本。例如已确认 8、发出 10、又输入 12。10 成功只推进基线，12 仍待写；若用户后来又改回 10，也要核修订，不能用字符串相等代替确认。下表是各宿主必须保持的行为，不要求把它们改成同一个枚举。

| 事件或结果 | 可以做 | 不可以做 |
| --- | --- | --- |
| 停笔、失焦、离场或显式交稿 | 原宿主按 R05–R08 捕获目标、实例、修订、用户正文和写前条件；重入只复用同一次操作 | 靠切页或等待把旧写归到另一篇；把一次编辑器关闭等同于删除或定稿 |
| 尚未送出、在途续写 | 区分未派发和真正提交；保护已接收的写，按原链处理后稿 | 阻止合法快速输入；把第二次同字编辑误作同次重入 |
| `committed` 或 `no_change` | 前者按实读结果推进；后者核同值或初始缺行空稿，不造物理写、时间戳或正向历史 | 旧回执清后稿；把逆向已达目标时的零写移栈当成普通正向无变化 |
| 明确未送达或已回滚 | 保留可处理原稿，按原入口显式重试及重新核准；图已确认回滚才按原基线取新号 | 自动无限重试、覆盖冲突或假报本轮成功 |
| 传输结果未知 | 同会话按原号原载荷核实，可能首次执行。总评普通提交保留同号补传一次及下次写前先核实；批注保留原件、同注解合并与先核实；图正向只允许显式重试原操作 | 换号盲写、把新稿塞进原请求、靠退出或普通排空代发图命令、重启重放 |
| 冲突、过期或提交后回显失效 | 保护原稿、区分拒绝与已提交待重读，重查原对象；图结果未知不能放弃，已知失败按现有确认流程处理 | 将重读旧值视为写成功、用 upsert 复活缺失目标、按当前屏幕替换旧身份 |
| 保存本篇、夹定稿、退出 | 本篇只确认相应修订；夹定稿等来源参与者结清才清两侧历史；退出按 R10、R25 复核并允许取消 | 一篇失败回滚其他篇已成功修改；清旁夹或后来编辑；把运行期草稿当成异常退出备份 |

### 2.3 不采用的替代方案

- 不把三张表合并成通用笔记表。已有总评清空保留行，首次写前清空可不建行，批注清空不删标注，悬浮空文按 R13 的新建、定稿与主动清空分别处置。
- 不在客户端再建全局串行队列。按篇、按图的写入顺序与主进程的课题历史结算解决不同问题。不要以一把全局锁替代来源检查、局部历史和同笔续写。
- 不把所有编辑器套入一个生命周期组件。可复用行为优先放进无业务状态的函数；只有同一事实确有多个写点时才收回写权限。没有重复的业务分支不先抽象。

## 3. SA0 基线、选择与回退

- [ ] 从 [README](../../../README.md#文档导航) 核当前需求、对应任务、前后任务和交接。在仓外保留本批原件、暂存/未暂存/新增清单和可复核校验值。先确认用户已有工作不被覆盖；新文件同名、基线变化或其他会话仍在写同一面时暂停该面。
- [ ] 用下方各项的真实测试入口记录改前行为。入口表至少含：操作发起者、接纳点、等待前身份、回包处置、原稿持有者、失败后的合法操作。对照按钮、键盘、失焦及离场。正式路径已有拦截就不假设失效。不要为架构整理新建长期日志或生产诊断。
- [ ] 每个等价整理先证明旧实现通过，再在隔离副本引入文中指定的单一错误，确认原断言失败；还原并核原件一致。已有保护够用不加重复测试。新增行为先红后绿。验收不仅看数量，还看题名、落库、历史、回执、实字和不应发生的调用。
- [ ] 每个单元独立审查、验证和回退。审核同一问题时把新增保护、实际替换和回归结果放在一起，给出相对本单元起点的差异；合批再核各单元结果有无变化。需先独审的旧测试迁移和替代路径仍先审后退，同一终态不留两套活动逻辑。未提交时只从本批核实过的原件恢复本批文件且先排除并发修改；已提交时另核回退权限。不得重置整树、倒退用户库或删除原测试来回退。不能等价替换就保留原路径，记录原因并停止该项。

## 4. SA2 总评待写状态只有一个变更入口

**依据。** `R/features/notes/notes.store.ts` 的 `pendingEdit` 决定待写篇集合和遍历顺序，`NoteDraft.pending` 是界面镜像。`notes.write-host.ts` 也直接增删集合；`notes-authoritative-load.ts` 另行拼草稿。改动目标是减少独立写点，不删除不同用途的版本、读基线和草稿。总评用既有 `saveSoon`、`notes.persistence.ts`、`TextUnitMachine`，不合并不同触发来源的计时器。

- [ ] **核旧保护。** 运行下方总评组。以 `notes.store.test.ts` 的在途续写、`reader-note-empty.test.tsx` 的首写前清空、`reader-note-request-reconcile.test.tsx` 的同字新修订为对照。隔离副本使旧回执无条件清待写，须检出后稿失去保护；单独只清界面或只清集合时核 `flushAllNow` 的参与者与界面一致。若缺此观察点，用 `T/notes.store-flush-beat.test.ts` 的现有夹具加下例，先用对应错误验证。不加长受锁的 `notes.store.test.ts`，不导出私有集合。

```ts
// 使用原套件的 beforeEach / afterEach、真实库和提交记录。
setupWorld(['pending-pair'])
const pid = world.pids[0]!
const read = () => useNotesStore.getState()
await loadBaseline(pid)
read().edit(pid, { contentMd: '新稿' })
expect(read().noteByPaper[pid]?.pending).toBe(true)
await read().flushAllNow()
expect(read().noteByPaper[pid]?.pending).toBe(false)
expect(repos.notes.findByPaper(pid)?.contentMd).toBe('新稿')
expect(world.submitCallsArr.length).toBe(1)
await read().flushAllNow()
expect(world.submitCallsArr.length).toBe(1)
```

- [ ] **收回集合写权限。** `notes.store.ts` 的 `setDraft(paperId, patch, readOk?)` 继续一次发布首读投影及正文。将 `edit`、`markSaved`、等值清待写、反向写后仍有差异等产生真实转换的调用改经同一内部函数。`notes.write-host.ts` 只接收变更函数与 `hasPending` 查询，不再接收可写的 `Set` 和触碰记录 `Map`。保留只更新基线、保存时间、在途标记或冲突标记的入口，它们不自动取得更改待写资格。

```ts
// 拟在 store 闭包内定义；patch 的其他字段由原分支显式提供，不统一清失败或读冲突。
type PendingChange = 'edit' | 'different-after-reverse' | 'clear'
function changePending(paperId: string, action: PendingChange, patch: Omit<Partial<NoteDraft>, 'pending'>) {
  const pending = action !== 'clear'
  if (pending) {
    pendingEdit.add(paperId)
    const touched = touchedFields.get(paperId) ?? {}
    if (action === 'different-after-reverse' || patch.contentMd !== undefined) touched.contentMd = true
    touchedFields.set(paperId, touched)
  } else {
    pendingEdit.delete(paperId)
    touchedFields.delete(paperId)
  }
  setDraft(paperId, { ...patch, pending })
}
```

- [ ] **保留条件检查。** 只在原 `edit` 处推进 `lastEditedAt` 和 `editSeq`；同值空稿确认须同时匹配捕获修订与实际正文。旧回执、裸预写、先前已提交的回显不得清后稿。`notes-authoritative-load.ts` 只在读回时按当前 pending 判定保留或采纳，不直接改变待写资格；首读 `readOk`、结构冲突、重读失败与迟到回执仍按 INV-04、141、196 处理。`resetEditStateForTests` 继续整体清理。若原有镜像写与集合有可观察分歧，先按正式入口定性，不把它悄悄当作等价迁移。
- [ ] **验收。** 在参与者扫描、重新加载、失败重试、卸载残稿和后稿同字场景中核正文、待写、真实请求与修订；同一批无额外写、无新计时、无更改遍历顺序。非测试的 `pendingEdit.add/delete` 仅在变更函数中；若要触碰共享结构或文件超限，先把该职责迁到同目录 `notes-pending.ts`，不引入新 store。

```bash
npm test -- tests/unit/renderer/{notes.store,notes-store-b3,notes.store-flush-beat,notes-structure-closeout,notes-authority-history,notes-persistence-expected-capture}.test.ts
npm test -- tests/unit/renderer/{reader-note-empty,reader-note-detached-residual,reader-note-request-reconcile,reader-note-raw-failure,reader-note-raw-requeue,reader-note-first-epoch,reader-note-prior-epoch}.test.tsx
bash scripts/run-e2e-1024.sh npm run test:e2e -- tests/e2e/reader-note-empty.spec.ts
```

### SA2b 总评只读事实，不让应用层重写草稿判据

**前置。** 先通过 SA2 的在途续写、失败和实库对照。`R/app/pending-writes.ts`、`R/app/topic-finalize/topic-work-empty.ts` 和 `participants.ts` 对待写或失败反复组合，捕获本轮参与者与 `folder-finalize-state.ts` 的离体稿检查则还要算在途。不要把这两个问题合并成一个布尔量。

- [ ] 在 `R/features/notes/notes-work.ts` 用类型导入 `NoteDraft`，只接收调用时已有的快照，不读全局 store、不缓存、不派发。第一项回答是否还有待处理的稿，第二项回答这一篇是否须参加本轮核实。原有 `pendingEdit` 不向应用层暴露。

```ts
type NoteWork = Pick<NoteDraft, 'pending' | 'saving' | 'saveFailed'>
export function hasNoteDraftWork(note: NoteWork): boolean {
  return note.pending || note.saveFailed
}
export function participatesInNoteFlush(note: NoteWork): boolean {
  return note.saving || hasNoteDraftWork(note)
}
```

- [ ] 原位替换相同谓词。保留原遍历范围、已关篇判断、`captureRoundIdentities` 和等待后的重新读取。打开标签的灰点、原号待核实、读权限及跨夹归属另判；不改 `tab-dirty.ts` 的仅待写投影。若判据不足以覆盖原调用，不向它追加范围参数或上层决策。
- [ ] 先用只算打开篇、去掉在途项、失败后自动补发的隔离反例核原保护。`reader-note-finalize-round` 的同轮失败不补写，`folder-finalize-source` 的旁夹只读不阻断，`quit-flush-reader-lane` 的后台写须等结清。校验应用层原先相同的谓词不再各写一遍，每个入口的业务结果不变。

```bash
npm test -- tests/unit/renderer/{reader-note-finalize-round,reader-note-detached-residual,folder-finalize-source,quit-flush-reader-lane,v08h-finalize-toolbar-empty}.test.tsx
```

## 5. SA3 普通回执共用机制，重试权限留在原对象

**边界。** `R/shared/history/topic-history-client.ts` 已统一取号、观察响应、刷新投影与连续确认。复用这些函数；不把提交、原件保留、取消、重读、和解和定稿都塞进一次 `save()`。`M/services/history/topic-history-coordinator.ts` 仍按代际、同号同载荷返回原结果或同一在途结果；`topic-history-domain-runner.ts` 仍按领域排队、事务内复核，事务成功返回后才更新内存历史。

- [ ] **先锁顺序。** `T/topic-history-client.test.ts` 核乱序到达不越缺号确认、确认传输失败不反改业务提交；总评核前驱已提交但回执丢失，批注核同注解同修订合并与离体失败，图核未送达与已提交两种同号处理。在隔离副本将确认失败当成数据库回滚，或让图排空自动重发，原失败/历史断言须检出。
- [ ] **只选相同后缀。** 首批只迁 `R/features/notes/notes-topic-request.ts` 的 `writeNoteViaTopic` 正常提交、`R/shared/history/topic-comment-client.ts` 的 `submitPreparedTopicAnnotationCommentSave`、`R/features/lineage/lineage-forward-request.ts` 的 `submitForward`。在 `topic-history-client.ts` 内导出下列窄函数，使用现成 `ClientState` 和 `SubmitResponse`。保留两个原等待点；不额外包一个 async 函数，不提前发确认。返回 `null` 只表示响应的当前代与原会话不同，不是数据库回滚。

```ts
export function observeOrdinaryReply(session: ClientState, response: SubmitResponse): Promise<void> {
  return observeAndRefresh(session, response).catch(() => undefined)
}
export function confirmOrdinaryReply(session: ClientState, response: SubmitResponse): Promise<boolean> | null {
  if (response.currentGeneration !== session.generation) return null
  return acknowledgeReady(session).catch(() => false)
}
// 批注接线示例：保留原分支解析 settledUnit，另两处分别沿用原抛错和返回值。
await observeOrdinaryReply(prepared.session, response)
const ack = confirmOrdinaryReply(prepared.session, response)
if (ack === null) return failure('stale')
await ack
```

- [ ] **按调用方验证再替换。** 上述容错只限原本就允许投影刷新、连续确认随后补齐的普通路径。不得包住 `submit`、业务结果解析或同号核账。`ack` 为 false 不代表已经确认，严格定稿仍须检查连续水位。保留原 `unrecorded`、原件删除时机、`committedVersion`、实际行与 `no_change` 处理。先核总评，再批注，再图；每处原位替换，不增加跨域直接导入。
- [ ] **不机械推广。** `reclaimOriginal`、批注回执核实及核销、撤销重做、局部和解、定稿凭证和切库补确认各有不同的失败/版本条件，本批不迁。若抽取只增加转发、不能实际移除重复的代际和确认判定，或改变微任务先后影响退出与续写，保留当前路径，不再叠一层包装。
- [ ] **验收。** 按同一次用户动作比较提交序列、请求号、会话、载荷、物理写次数、回显值、历史版本与双栈。已提交丢回执不可重复写，回滚后的显式重试不得冒充原成功，未知不得确认或放弃，跨代迟到不清新代。按第 2 节失败矩阵逐项核值，不以一个布尔返回值作证。

```bash
npm test -- tests/unit/renderer/{topic-history-client,lineage-forward-retry,lineage-forward-structure,folder-history-source}.test.ts
npm test -- tests/unit/renderer/{reader-note-request-reconcile,reader-note-reverse-confirm,reader-comment-receipt,reader-comment-receipt-detached,reader-comment-receipt-order,reader-comment-receipt-session,lineage-note-no-disk,lineage-forward-exits,folder-finalize-source}.test.tsx
npm test -- tests/unit/main/{topic-history-coordinator,topic-history-reconcile,topic-history-finalize,topic-history-projection}.test.ts
```

## 6. SA4 应用层消费事实，不替业务层决定写入

**入口。** `R/app/folder-work.ts` 的 `hasPendingEditWork()` 已检查所有打开篇的 `laneDepth`。`structural-write-gate.ts` 的 `readImmediate()` 在同一同步段又经 `b8Blocked()` 检查一次。`topic-finalize/folder-verdict.ts`、`topic-finalize/folder-work-check.ts` 与结构写门对两类历史资格的判断相同，收到事实后的动作不同。

- [ ] **先核边界。** 在 `T/readonly-structural-move.test.ts` 的真实移动套件内核查只读旁篇、重开目标和等待后新增在途三种情形。已有同等用例直接复用；缺间隙用例才加入下例，从 `R/shared/tab-write-lane.ts` 导入 `enqueueTabTask`，在隔离副本去掉回包末查应红。旁篇不是待移动篇，不混用必须先关篇的拒绝理由。

```ts
openReadOnly(SIDE)
const inspectFlight = await holdInspect()
const blockedWrite = deferred()
const lane = enqueueTabTask(SIDE, () => blockedWrite.promise)
try {
  inspectFlight.release()
  await inspectFlight.flight
  expect(move.mock.calls.length).toBe(0)
  expect(stubApi.library.list.mock.calls.length).toBe(0)
} finally {
  blockedWrite.release()
  await lane
}
expect(move.mock.calls.length).toBe(0)
```

- [ ] **只删同一时点的重复检查。** `b8Blocked` 保留 `readSaveAggregates()` 的退出脏、阅读器和图未定稿事实；篇写链深度只经 `hasPendingEditWork()`。不得替换成范围更大的 `hasPendingNavigationWork()`。保留起步、回包两个独立的 `readImmediate`，不缓存业务快照，不去掉来源、版本、移动目标、凭证和主进程事务内复核。同步更新 B8 注释和未用导入。
- [ ] **统一历史事实。** 在 `R/app/topic-finalize/folder-verdict.ts` 新增纯谓词，给上述三个入口用；避免从结构写门反向导入。不可把两个谓词合并成全局放行决定。空结果、核实失败、冻结、旁夹工作和免查询凭证仍归各入口。

```ts
export function hasFolderHistory(work: FolderWork): boolean {
  return work.hasHistory || work.hasRecoverableRemount
}
```

| 同一次现查 | 跨夹导航 | 文件夹定稿资格查询 | 移动或快照导入 |
| --- | --- | --- | --- |
| 有在途 | 先结清 `settle` | 暂不可判 `unavailable` | 拒绝，不排队 |
| 只剩历史或可恢复重做 | 需要确认 `confirm` | 有工作 `work` | 拒绝，用户定稿后重发 |
| 两者均空 | 仍核实际修改及目标 | 按版本与本地工作决定 | 仍核来源、在途、重开与业务条件 |

- [ ] **保留范围差异。** 同夹切页不走跨夹定稿，保存本篇只确认相应修订。`topic-finalize/participants.ts` 和 `finalize-coordinator.ts` 仍冻结来源夹参与者、等待后台写并查离体稿。退出和切库复用已落地的 `pendingWriteSteps()` 同步生成器与 `hasPendingWrites()`；不重做总计划 P，不提前展开任务或加等待层。退出要继续核余项并允许取消；切库失败留在原课题，不能偷偷切换。若后续需要增加参与者，优先扩展原模块对外查询和交稿口，不再让应用层读取内部可写集合。
- [ ] **验收。** 检查确认、拒绝与切换的真实调用数、最后位置、是否误清历史、是否必须手动重选。反例覆盖只读旁篇放行、旁篇在途拒绝、仅可恢复重做、回包时范围已变、退出等待后仍有稿。

```bash
npm test -- tests/unit/renderer/{folder-verdict,readonly-structural-move,paper-move-gate-isolation}.test.ts
npm test -- tests/unit/renderer/{w7-snapshot-gate-isolation,v08h-finalize-toolbar-empty,folder-finalize-source,quit-flush-reader-lane}.test.tsx
```

## 7. SA5 图历史结算不依赖画边模块

- [ ] **前置与反例。** `M/services/history/lineage-topic-edge.ts` 的 `settlementUnit` 被悬浮笔记、调序、删节点及样式复用。先核下方主端正逆向测试。隔离副本丢掉 `inverse` 或把图和笔记实体依赖丢一项，`w9-floating-note` 的真实撤重或依赖断言须红；不为迁一个函数另写一套历史。
- [ ] **迁移不改算法。** 将构造函数连同说明迁到同目录 `lineage-topic-settlement.ts`，消费者 `lineage-topic-{edge,floating-note,slot-reroute,remove-node,style}.ts` 直接引用。只迁通用构造；样式复用边的实体判断和逆向执行仍按真实依赖导入。`lineage-topic-ownership.ts` 继续负责实读归属，不合并到新件，不借机改类型或 SQL。

```ts
export function settlementUnit(selected: TopicHistoryUnit, keys: TopicEntityKey[],
  forward: TopicHistoryUnit['forward'],
  inverse?: { undo: TopicHistoryUnit['forward']; redo: TopicHistoryUnit['forward'] }): TopicHistoryUnit {
  return { ...selected, entityDeps: { forward: keys, inverse: keys }, forward,
    ...(inverse === undefined ? {} : { inverse }) }
}
```

- [ ] **验收。** 不保留 `edge` 转出口。无传入逆载荷时保留原值。依赖键、原实例、原图、原 ID、时间戳、同值与缺行行为不变。主端事务内核实来源、业务行、正逆向结算和删除足迹；成功返回后才推进历史。失败仍零残留，不以重建库或清历史回退。

```bash
npm test -- tests/unit/main/{w9-edge,w9-edge-reject,w9-graph-style,w9-floating-note,w9-slot-reroute,w9-remove-node,lineage-history-folder-ownership,lineage-history-folder-ownership-remount,topic-history-rework-guards}.test.ts
```

## 8. SA6 进程边界和其他业务模块

### SA6a 组合根及预加载接线

- [ ] `M/bootstrap.ts` 的导入进度、语料导出、文件夹变化和图变化分别遍历全部窗口。先核 `tests/unit/main/w2-rework-bootstrap.test.ts`、`tests/unit/main/lineage-disk-free-bootstrap.test.ts` 与 `tests/unit/services/import-snapshot-events.test.ts`。补足多窗观察时用隔离窗口替身，捕获两窗的实际通道与载荷；漏第二窗、颠倒双播、重放重复广播均须检出。缺少对照时只保留现状。
- [ ] 如确能减少接线，仅将同一遍历迁为 `bootstrap.ts` 内的局部函数，仍由每个有类型的回调发送，保留窗口集合获取时点、错误传播和顺序。退出握手、终止退出及窗口状态仍只发原窗口。头注把 CSP 写在 IPC 注册前，现代码先注册普通及历史 IPC，再应用 CSP，均在建窗前。触及此段先核对安全约束并更正说明，不借整理调换启动顺序。

```ts
function eachAppWindow(send: (win: BrowserWindow) => void): void {
  for (const win of BrowserWindow.getAllWindows()) send(win)
}
// 原进度回调内，e 继续由原端口提供类型。
eachAppWindow(win => win.webContents.send(EVENT_CHANNELS.importProgress, e))
```

- [ ] 独立核 `src/preload/index.ts` 的 `buildDrag`。只将 `ipcRenderer.invoke` 的通道字面量改取 `API_SURFACE.import_.fromPaths.channel`，不把隐藏方法暴露到普通桥。路径仍由 `webUtils` 解析，无有效项或超过 100 个时零调用。用错误通道、暴露隐藏方法作反例，保留独立的常量断言。若需改共享 API、响应形状、CSP 或安全测试，停下另审。

```bash
npm test -- tests/contracts/preload-surface.test.ts tests/unit/preload/drag-import.test.ts tests/unit/ipc/{make-handler,workspace-live-services}.test.ts
npm test -- tests/unit/main/{w2-rework-bootstrap,lineage-disk-free-bootstrap}.test.ts tests/unit/services/import-snapshot-events.test.ts tests/security/{web-preferences,csp-meta,shell-guard}.test.ts
```

### SA6b 设置的同源解析

- [ ] `M/services/settings.service.ts` 中启动主题和异步整份设置都执行 JSON 解析、旧主题迁移及 schema 判定。只共享纯解析；`readThemeSync` 保持同步不写，`readSettings` 失败时仍返回同一 `DEFAULTS` 对象供 `get` 判断是否补写。`readContactEmail` 不是整份设置读取，不改变其单字段容错。现有迁移函数只接收本次解析的新对象。

```ts
function parseSettingsText(raw: string): AppSettings | null {
  const value: unknown = JSON.parse(raw)
  migrateLegacyTheme(value)
  const parsed = appSettingsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
// 保持两个原调用者的 try/catch：同步用解析值的 theme 或 DEFAULTS.theme，异步用解析值或 DEFAULTS。
```

- [ ] 在 `tests/unit/services/settings-theme-boot.test.ts` 和 `tests/unit/ipc/settings.test.ts` 先核合法、旧主题、损坏和缺文件。用只改同步或只改异步的错误迁移验证能发现差异。两边合法配置的主题一致，启动不写文件，异步默认补写时机与网络诊断次数不变。若不能省去重复解析或需更改旧格式策略，不实施。

```bash
npm test -- tests/unit/services/settings-theme-boot.test.ts tests/unit/ipc/settings.test.ts
```

### SA6c 其他模块的保留边界与进入条件

以下不是重写清单。仅当上面改动影响对应入口，或同条件复现真实问题时，运行对应检查。表中测试为 `tests/` 下的实际路径。新增跨域能力或需要改变既有契约时先另定范围，不能按本表直接实施。

| 模块和现有负责人 | 应保留的边界与验收触发点 | 观察入口 |
| --- | --- | --- |
| 主进程装配、课题切换 | `M/bootstrap.ts` 和 `M/data-layer.container.ts` 按访问取得当前课题服务。切库后原句柄不复用，切库失败不退回旧实例伪装成功。 | `unit/services/workspace.test.ts`、`unit/ipc/workspace-live-services.test.ts` |
| 进程契约与安全 | `src/shared/ipc/api-surface.ts` 统一接线；普通请求、事件、拖拽、历史具名桥各有边界。`M/http/http-client.ts` 网络白名单与 `M/security/shell-guard.ts` 外链校验分开。 | `types/api-assembly.type-test.ts` 随 typecheck；`unit/http/http-client.test.ts` 和 SA6a 安全组 |
| 文献库、标签、检索和导入 | 当前夹与检索定位分开；标签筛选不改工作范围。`M/services/import_/import.service.ts` 按文件提交，删除互斥、失败释放、保留成功部分；增强补空不改成覆盖。 | `e2e/tag-filter-multi.spec.ts`、`e2e/import-to-folder.spec.ts`、`unit/services/import-delete-mutex.service.test.ts`、`unit/services/import-partial.test.ts`、`unit/services/enrich.service.test.ts` |
| PDF、图表、脉络图呈现 | `R/app/ViewHost.tsx` 保留按需装配；阅读缓存、图表提取、受管协议分别管理生命周期。按实际篇、指令和归属验结果，不共享活动 PDF 对象，不放宽选字、锚点和位置保护。 | `unit/renderer/pdf-document-cache.test.ts`、`unit/services/figure-tasks.test.ts`、`unit/protocol/app-file-figures.test.ts`、`e2e/figure-extract.spec.ts`、V08b–V08g、V08i/j |
| 导出、语料、快照 | `M/ipc/export_.ts` 已共享输出构造。语料逐篇回执和快照事务不同；快照真实提交后才双播。导出与交换不替代恢复、同步或备份。 | `unit/ipc/export-clipboard.test.ts`、`unit/services/note-formula-export.test.ts`、`e2e/corpus-export.spec.ts`、`e2e/snapshot-structure-events.spec.ts` |
| 研究辅助和设置 | `M/services/index.ts` 装配各域。课题记忆、上下文缓存、当前输入、全局设置不共用生命周期；不新增外部调用或自动发送正文。 | `unit/services/ai-sensor.service.test.ts`、`unit/services/ai-context.service.test.ts`、`unit/services/ai-tail.service.test.ts`、`e2e/settings-categories.spec.ts` |
| 性能与构建 | 首屏、首次开图与重复返回分开。同数据、窗口、主题和缩放核首次可见、可操作、稳定及最慢一次。实测有退化才沿 UX0、UX2 定位；不凭模块数猜瓶颈。 | [总计划 UX0](2026-12-14-folder-workflow.md#ux0-操作基线ui03v08c)、[开发指南](../../DEVELOPMENT.md#1-日常命令按场景选入口)、构建后 `node scripts/check-first-screen-chunk.mjs` |

## 9. SA7 同版验收、移除旧路径与交付

**本批交付。** 获得集成授权后，主控固定已选入的实现、测试和构建输入，核实各单元的交付结论仍适用。一次回答三个问题：替代后是否只剩正确入口；连续操作是否保留正文、归属和历史；同一终态是否通过规定门禁。三者分别给结论，不因其中一项完成就中断本批。仅验收时不派产品实现，也不预设要删代码。

- [ ] **并行只读核查。** 调研岗按下表分工，返回仍可达的入口、原有负例、证据位置和会改变结论的差异。能复用的同版结论只核适用性，不逐文件重新审查。原有职责未减少、应退的旧入口仍可达或出现新双写时，该项不计完成。

| 只读范围 | 必须能核实的结果 |
| --- | --- |
| SA1–SA3：输入、待写与回执 | 三类原框共用事件判定；待写资格只有一个变更入口，SA2b 的待处理与在途参与不混用；相同回执后缀不再手写，特殊确认、原号核实和重试限制仍在。 |
| SA4–SA6：应用判定、图历史与进程 | 同一时点只查一次篇写链，回包仍重查；非边操作不因通用结算依赖画边；多窗广播与单窗通知分开，拖拽未增加通道或隐式访问，设置共用解析而不改变写盘时机。 |

- [ ] **主控核连续任务。** 以需求 §9 的 A/B/C 文献为准：同夹边写边切、回到原文、在图中编辑同笔并续写、回到阅读器局部撤销、框外按课题撤销、主动保存本篇、定稿后手动重选异夹。对照原号未决、失败重试、读回旧稿、迟到回执、只剩重做、快照重读、关闭后重开、取消退出。按真实文字、原行和历史核对，不能用按钮状态代替。与 [Task 9](2026-12-14-folder-workflow.md#task-9-8-l8同版验收与发布限制) 的检索、受拦、定稿和手动重选联验共用符合条件的记录；有缺口就补相应操作，不拼接不同版本。V08m 由 RW6.6 签，V08l 仍须 RW7 的完整同版科研任务。
- [ ] **按阶段选命令。** 各实现单元做对应定向回归、`npm run typecheck`、受影响文件 lint 与实际入口验证；受影响的现行架构、INV、ADR 索引和工单随实现回写。涉及计划或工单时核 `npm run quality:check` 和 `npm run tickets:check`。一个逻辑单元一份变更，授权提交前核范围、保护文件申报和明确路径，不能夹带已有工作。
- [ ] **主控串行执行门禁。** 先核版本和测试资源。下列为项目入口，实际按总计划 Task 9 的 `run_logged` 和开发指南保护、留证。SA7、Task 9、RW7 所需的相同门禁在同一终态只执行一轮，按各自验收范围引用；各专项独有的场景仍须另验。`verify` 已含单测，不叠跑全量单测；首屏检查不是 `verify` 的组成部分。门禁失败保留首因并按影响复验，零执行、跳过、被杀和未验不算通过。每会话核本轮收尾，遗留环境不跨轮处理。

```bash
npm run verify
node scripts/check-first-screen-chunk.mjs
bash scripts/run-e2e-1024.sh npm run test:e2e
node scripts/run-history-e2e.mjs --group all
node scripts/g0-round.mjs close
```

- [ ] **独审与裁决。** 审核岗核对选入单元的实际差异与分项结论、连续任务记录、各组实际执行数、失败原文、退出码及收尾回执。主控逐项判通过、失败或未验。证据缺口补给原审核实例；确认缺陷后，先定位受影响入口，另核修复方案与授权，再把补测、修复和复验交给同一执行者。改动使原结论失效时重新核对受影响路径，阶段通过须有修复后同一终态的完整门禁结果。其他独立项可继续。
- [ ] **分发与后续。** Linux 私有显示、用户真实桌面、输入法组合、Windows 正式包、macOS、远端 CI 各自给结果。Windows 依 [ADR-0038](../../adr/0038-note-formula-rendering.md#接入与分发停点) 核安装后断网且无源码目录时的实际字体、改编和许可；旧包或 Linux 构建不代签。提交、推送、合并与发布分别核权。SYNC 与 BACKUP 沿总计划独立设计，本计划不引入离线同步队列、恢复文件或数据迁移。
