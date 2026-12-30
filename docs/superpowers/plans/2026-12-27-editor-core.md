# Synapse 三类笔记编辑内核 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 同一段输入在总评、片段批注和独立悬浮笔记里按同一原则处理；先解决阅读器原生撤销后普通续写不按停笔提交的问题。

**Architecture:** 共用原输入框的事件判定、原文选区换算和工具焦点边界。每个编辑会话仍由原宿主持有准入、草稿、提交和历史，不新增编辑器实例、全局状态或计时器。输入被本地接受不等于数据库提交成功。

**Tech Stack:** Electron 44、React 18、TypeScript、Vitest、Playwright，Node 24。沿用原生 textarea 和现有公式组件。

**Spec:** [D10](../../design/2026-12-14_folder-workflow-requirements.md#83-阅读与笔记的决定和未决事项)、[R05–R13](../../design/2026-12-14_folder-workflow-requirements.md#2-保存关页与撤销)、[V08m](../../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景)；本篇是[系统计划 SA1](2026-12-27-system-architecture.md#1-实施顺序与验收归属)的实现方案。产品验收归 [RW6.6](2026-12-23-reading-and-notes.md#rw66-回读导出与分发验收)。

## Global Constraints

- 服从[总计划约束](2026-12-14-folder-workflow.md#global-constraints)、[项目规则](../../../AGENTS.md#工作流)和[开发指南 §1](../../DEVELOPMENT.md#1-日常命令按场景选入口)。本篇不授予实施、真实桌面、用户库、安装或发布权限。先裁定 R05 差异的处理范围；规划通过不等于解除停点。
- 目标版本使用 `IDLE_FLUSH_MS`（1 500 ms），继续输入重排；不加最长等待或猜测组词结束的延时。保留 INV-23、106、141、150、187、189–193、196–198、211。源码路径相对 `src/renderer/`，`shared/` 不是跨进程目录。测试路径相对仓库根。
- 既有断言不改。新行为先用原入口核红；等价迁移先在隔离副本证明反例会失败。每批先核版本、文件行数和后述邻接用例，再按原题名复验、独审实际差异。只在获准后按批次本地提交，测试变更单列理由。原路径与新路径不得同时消费一次事件。

---

## 1. 先分开事件事实和业务决定

**E1 修复的问题。** 总评和批注共用 `useAnnotationDraft`、`TextController` 和 `TextUnitMachine`。只传字符串时，原生撤销已还原正文却未发出 `compositionend`，后到的普通字仍被当成组词片段。独立悬浮笔记在明确非组词输入时复位。三个框都能显示续写，验收仍须分别检查原行和历史。现行边界见 [INV-212](../../invariants.md)，平台复验归 [RW6.6](2026-12-23-reading-and-notes.md#rw66-回读导出与分发验收)。

**取舍。** 不拦截 Ctrl+Z，不在按键或 `beforeinput` 中提前交稿，此时原框还可能含拼音。也不让共享层看到任意 `false` 就把候选串当成阅读器终稿。统一判读原生事件，按宿主已证实的结束条件结算。保留阅读器局部值历史和悬浮框原生文本撤销；不以一个共同的 Ctrl+Z 处理器替代两者。

| 操作及前提 | 最早判定入口 | 已接收的内容与状态迁移 |
| --- | --- | --- |
| 打开、换篇、换标注、重开同篇 | 原目标和实例；总评仍经首读准入 | 只处理本实例输入。旧篇尾事件不写新篇，不消费新篇读回的正文。 |
| `compositionstart`、中间 `input` | 原框已准入；冻结时不接新组 | 原宿主保留组词前值。中间态可显示，停笔不提交片段；已有在途写照原身份完成。 |
| 候选中快捷键、点工具 | 原生事件和当前有效组；工具执行点再判 | 不拦输入法，不派发课题撤销或定稿，不插入、不延后重放。不能把按下某个键本身当成取消。 |
| 终值输入与正常 `compositionend` | 由原框已接收的值和原组判定 | 阅读器整组按原规则成一步；同值取消不造业务历史。悬浮仍用 `settledText`，不为同值取消另启一次保存。 |
| 原生 `historyUndo` 恢复组词前值、没有结束事件 | 下面 E1 的同目标、明确非组词、已接收条件 | 先接收还原的正文，再结束本组一次。下一次普通输入重新准入；局部撤销只退这次续写。 |
| 旧组、冻结拒绝、未标明 `isComposing` | 原准入规则；缺字段不能作结束依据 | 不把被拒绝的输入、过期草稿或仍在组词的文本假定为终值。原组已接收的内容仍按原收口路径处理。 |
| 失焦、切页、退出 | 输入框和本组工具内部移焦不算离开；外部仍由原宿主处理 | 记录平台先确认、取消还是仍在组词。悬浮框显式关闭保留 INV-191/192 的当下值与快照对齐，不能用停笔规则代替。不能安全交接则留在原处。 |

**不扩大产品决定。** 本次不要求把纯取消期间的编辑序号、灰点、待写索引一律回滚；这会误清已有工作。验证的是中间片段不落库、同值不增加业务历史及后续输入可提交。遇到原生撤销后正文不同于组词前值、跨实例无法归属或平台只提供未标明状态的输入，保留现有保护，若实际阻断 D10 则据实报未通过，不能靠猜测字符串结束组词。

## 2. E1 阅读器原生撤销与普通续写

**对象。** 新建 `shared/note-input.ts`。修改 `features/reader/state/{reader-text-unit,reader-text-controller}.ts`、`features/reader/interact/use-annotation-draft.ts`、`features/reader/panels/{use-reader-note-input.ts,PaperNoteBody.tsx}`、`features/reader/view/{AnnotationEditor,AnnotationEditorTextarea}.tsx`；悬浮框 `features/lineage/FloatingNoteBody.tsx` 只换事件读取口，不改复位范围。`TextController` 已靠近文件上限，判定放文本单元，不把状态机复制进控制器。

- [x] **先锁定两个阅读器入口。** 新增 `tests/unit/renderer/reader-native-undo.test.tsx`、`tests/unit/renderer/annotation-native-undo.test.tsx`，共用 `tests/utils/note-input-events.ts`。总评按 `reader-note-raw-requeue.test.tsx` 的 `makeApiStub`、`openRawWorld`、假钟与 `dispose` 建立真实库。批注用 `annotation-editor-units-world.tsx` 的 `setupWorld`、`renderEditor`、`textarea`、`clickUndo` 和 `teardownWorld`，另外沿用 `reader-comment-receipt.test.tsx` 核真实提交。不要给接近行数上限的测试件加长用例。

```ts
// 测试助手；React act、Vitest 和 IDLE_FLUSH_MS 从已有夹具的同一来源导入。
function nativeInput(el: HTMLTextAreaElement, text: string, inputType: string, isComposing: boolean) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text)
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, isComposing }))
  })
}
function start(el: HTMLTextAreaElement) {
  act(() => { el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
}
```

```ts
// w 是 mode: 'reader' 的 RawWorld；测试中真实提交初稿后才计数。
w.mount(); await w.tick(0)
w.typeInto('你好'); await w.tick(IDLE_FLUSH_MS)
expect(w.dbNote()).toBe('你好')
const n = w.topicPayloads().length
const el = w.body()
start(el)
nativeInput(el, '你好shui', 'insertCompositionText', true)
await w.tick(IDLE_FLUSH_MS)
expect(w.topicPayloads().length).toBe(n)
expect(w.press({ key: 'z', ctrlKey: true, isComposing: true })).toBe(false)
nativeInput(el, '你好', 'historyUndo', false) // 不派发 compositionend
nativeInput(el, '你好q', 'insertText', false)
await w.tick(IDLE_FLUSH_MS - 1)
expect(w.dbNote()).toBe('你好')
await w.tick(1)
expect(w.dbNote()).toBe('你好q')
expect(w.topicPayloads().slice(n).map(x => x.contentMd)).toEqual(['你好q'])
```

```ts
// 批注：夹具检验交稿与局部撤销；不能以回调次数替代实库、引文和锚点核实。
const { onAutosave } = renderEditor()
const el = textarea(), base = el.value
start(el)
nativeInput(el, base + 'shui', 'insertCompositionText', true)
await idle()
expect(onAutosave.mock.calls.length).toBe(0)
nativeInput(el, base, 'historyUndo', false)
nativeInput(el, base + 'q', 'insertText', false)
await idle()
expect(onAutosave.mock.calls.map(c => c[0])).toEqual([base + 'q'])
await clickUndo()
expect(textarea().value).toBe(base)
```

- [x] **核红。** 运行下方 E1 命令。预期两个原框已显示 `q`，旧实现停笔却未提交，不能用导入失败或零执行代替。另测同值取消后先停笔、再续写；只取消时核无新增业务历史和无片段提交，不把无变化请求误算为物理写。
- [x] **抽取同步事件读取。** `readNoteInput` 只在原 `onChange` 内读取值，不缓存事件、不订阅全局按键、不依赖 `isTrusted` 判产品行为。`isComposing` 保留三种取值。共享层不读业务 store。

```ts
type NoteInput = { value: string; inputType: string | undefined; isComposing: boolean | undefined }
function readNoteInput(e: React.ChangeEvent<HTMLTextAreaElement>): NoteInput {
  const raw = e.nativeEvent as Partial<InputEvent>
  return { value: e.currentTarget.value, inputType: raw.inputType, isComposing: raw.isComposing }
}
function restoredByNativeUndo(input: NoteInput, base: string | null): boolean {
  return base !== null && input.isComposing === false && input.inputType === 'historyUndo' && input.value === base
}
```

- [x] **只在原控制器确认接收。** `TextUnitMachine` 增 `restoredByUndo(input: NoteInput): boolean`，在组内调用上面的纯判据并使用现有 `composeBase`。`TextController.edit` 保留退出、关闭、同值检查，向内部调用者返回是否通过原准入且值已接收；拒绝返回 false，同值已在当前控制器中可返回 true，不重复推进修订。增加 `acceptNativeInput(input: NoteInput, paste: boolean): boolean`，返回值仅表示本次应结束原组，不表示写入。通过 `useAnnotationDraft` 在同一个闭包接原 `pasteRef` 与准入判定；普通 `applyEdit(string): void` 及程序化插入不伪造原生事件。检查直接调用方和类型测试，不强改既有夹具或外部端口。

```ts
// TextController 的拟增方法；先判读原组，再经 edit 更新 value，返回后才走结束处理。
acceptNativeInput(input: NoteInput, paste: boolean): boolean {
  const restored = this.machine.restoredByUndo(input)
  const accepted = this.edit(input.value, { paste })
  return accepted && restored && this.value === input.value && this.machine.isComposing()
}
```

- [x] **总评接线。** `useReaderNoteInput` 让原生输入和 `handleInput(string)` 共用 `staleGroupActive`、`groupActiveOn`、`checkAdmission` 及原组的 `hadInput` 处理。原生入口捕获当前组、篇、控制器；只有同组经前述方法判定需结束，才同步复用该组的 `handleCompositionEnd()`，同时解除控件冻结和处理本组延后外部值。旧篇 `compositionend` 清旧组但不转发新篇的规则不变。下一次普通输入不得借旧组许可。不得直接改 React 显示值来伪造确认。
- [x] **批注接线。** `AnnotationEditor` 把原生输入传给对应草稿，`AnnotationEditorTextarea` 在原生还原和正常结束时调用同一结束函数，既复位工具的组词标记，又只结束该控制器当前组一次。不能只改工具布尔量。保留 Esc 的 `requestCancel`、失败不闭层、键盘局部历史和原框焦点。阅读器两处均核已结束且未起新组时重复 end 不再调度；不让旧结束事件替新目标交稿。
- [x] **悬浮框接线。** `readNoteInput(e).isComposing === false` 仍调用 `resetCompose()`，不限定 `inputType`，缺字段不复位。`use-note-edit-session.ts` 的 `settledText`、`keepOpen`、关闭与节点卸载复位保持原状。`lineage-note-ime-composition.test.tsx` T5 的无 `inputType` 路径不能退化。
- [x] **同版复验。** 正常确认整组一步、普通取消、明确 false 与缺字段、旧篇尾事件、同篇权威重读、冻结拒绝、局部撤销只撤 `q`、组词中点击工具无插入。原件回执不可清新稿；若现有准入与复位语义冲突，停在接线层，不改保存层或取消输入法保护。按第 4 节核真实输入后，E1 可独立交付，不能等待选区重构才修复。

```bash
npm test -- tests/unit/renderer/{reader-native-undo,annotation-native-undo}.test.tsx
npm test -- tests/unit/renderer/{reader-note-input-gate,reader-notes-history,annotation-editor-ux,annotation-editor-ime-guard,lineage-note-ime-composition,reader-note-request-reconcile,reader-comment-receipt,lineage-note-no-disk}.test.tsx
```

## 3. E2 复用选区和工具边界，不替换撤销引擎

**前置。** E1 已通过原入口复验。先冻结 E1 的可独立交付结果。现有 `shared/note-formula-edit.ts`、`NoteFormulaTools` 与 `NoteFormulaPreview` 继续负责公式字符串、按钮和预览，不重写排版器。

- [x] **先核对照。** `note-formula.test.ts` 核 CRLF、反斜杠和范围。`reader-note-formula.test.tsx`、`annotation-formula.test.tsx`、`lineage-note-formula.test.tsx` 核同式第二处、工具内保焦、拒绝不重放、复制、局部撤销。在隔离副本分别去掉原串换算、强制选第一式，原断言均检出错误，不重复加用例。
- [x] **抽出原框纯运算。** 在 `shared/note-textarea.ts` 集中原框到源码的范围读取、原串返回控件坐标、内部焦点判断。`Insertion`、`fromTextareaSpan`、`toTextareaSpan` 和 `insertFormula` 均复用原模块。共享函数不执行写、激活或改焦点。

```ts
function sourceSelection(source: string, field: HTMLTextAreaElement): Insertion['selection'] {
  return fromTextareaSpan(source, { start: field.selectionStart, end: field.selectionEnd })
}
function staysInside(root: HTMLElement, next: EventTarget | null): boolean {
  return next instanceof Node && root.contains(next)
}
```

- [x] **移走视图之间的依赖。** 保留阅读器专用的 `features/reader/interact/use-formula-textarea.ts` 受控更新和单次选择；`PaperNoteBody` 与 `AnnotationEditorTextarea` 使用同一范围及焦点判断。把 `matchTextLayerKey(e: KeyboardEvent): 'undo' | 'redo' | 'save' | null` 原样迁到 `features/reader/interact/text-layer-key.ts`，两处直接引用，避免总评导入批注视图。`AnnotationEditor`、`AnnotationPopups` 等直接从 `shared/note-formula.ts` 引用 `AnnotationFormulaTarget`，删除旧转出口。迁移原注释和使用者，不留双入口。
- [x] **保留悬浮框专用操作。** `FloatingNoteBody` 保留 `createFocus.editorRef`。键盘初选的 `selectionchange` 只记录控件坐标，展示时用当前草稿换算。`execCommand('insertText')` 与原生 `onChange` 同次接收，只有对应节点收到相符正文才用 `controlSpan` 将插入结果换回控件选区。无原生输入事件时不补写，不改画布撤销。阅读器仍使用局部文本历史。共享函数不接收图或阅读器 store。
- [x] **复验并退出旧路径。** 同批替换全部调用，核对旧导入和新文件引用。真窗核实公式点击、Enter、空格激活、转义、跨篇锚、粘回、插入后立即撤销、工具内外移焦、失败保稿及冻结。按第 4 节在 Linux 私有显示下用 Fcitx5 拼音复验三类原框的 V08m。若需撤回，仅撤回 E2 自身，不撤回已核实的 E1。

```bash
npm test -- tests/unit/renderer/note-formula.test.ts tests/unit/renderer/{reader-note-formula,annotation-formula,lineage-note-formula,note-formula-entry,note-formula-handoff,note-formula-tools}.test.tsx
bash scripts/run-e2e-1024.sh npm run test:e2e -- tests/e2e/{note-formula,annotation-formula-roundtrip,fragment-entry,lineage-note-formula,lineage-note-focus-boundaries}.spec.ts
```

## 4. 交还 RW6.6 的验收证据

以下勾选对应 E1 的本地验收。E2 改动焦点判断后，另用同版三类原框复验了本节的真实输入与停笔对照。两次真实输入验收均限于 Linux 私有显示与 Fcitx5 拼音，不代替其他平台或正式包，范围见 [RW6.6](2026-12-23-reading-and-notes.md#rw66-回读导出与分发验收)。

- [x] 经授权在独立试用环境逐框复放 V08m；真实输入法、系统按键、候选窗、原生输入顺序、可见文字、原行和历史一起核。只用合成样本，隔离用户库、词库、配置、缓存、显示、会话总线及剪贴板。沿项目受控入口，按机型分别记录，不用旧副本、模拟输入、未形成组词的按键或人工失焦代签。
- [x] 从已落库且写入结清的同一原稿开始。对比有无原生撤销时的停笔结果，先核预期终值而不是只比较数据库与界面彼此相同。续写一次的实际改动恰一笔、对应原身份和一个正向单元；重开不再写；取消不新增无变化历史。记录平台吞键或自动结束的真实分支。无法取得目标序列标明未复现。
- [x] 再核上一笔迟到时续写仍在、原号核实不重复、失败重试、原文锚和图中位置不变。保存接口、原模型、导出格式、快照、课题历史协调器均不改。行为及跨模块约束变化时同批维护 `docs/architecture.md`、`docs/invariants.md`、原工单和 RW6.6 对应条目；不要提前将 V08k、Windows 或 RW7 勾成完成。
