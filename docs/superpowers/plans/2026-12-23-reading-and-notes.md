# Synapse 阅读、笔记与科研工作流 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 研究者从论文中选准一段证据，写下含公式的判断，在脉络图中组织关系，回来能核对原文、笔记和保存结果。

**Architecture:** 先核对真实手势，再分别处理文字范围、显示位置、复制与重开。笔记保留可编辑正文，排版只是展示；文件夹定稿复用现有命令与历史协调器，不能由按钮另作业务决定。

**Tech Stack:** Electron 44、React 18、TypeScript、pdfjs-dist 4、SQLite、Vitest、Playwright，开发使用 Node 24。笔记公式共享预览使用 KaTeX，三类编辑面分步接入。选型依据和分发条件见 [ADR-0038](../../adr/0038-note-formula-rendering.md)。

**Spec:** [需求 §5](../../design/2026-12-14_folder-workflow-requirements.md#5-工具栏与状态反馈)、[D7–D10](../../design/2026-12-14_folder-workflow-requirements.md#83-阅读与笔记的决定和未决事项)、[V08h–V08m](../../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景)。本专项是[总计划 §1](2026-12-14-folder-workflow.md#1-分期依赖与停点)中 UX9 之后的本地工作，复用 Task 3、5、6、8、9 和 UX0–UX9 的保护，不重做其余任务。

## Global Constraints

- 适用[总计划约束](2026-12-14-folder-workflow.md#global-constraints)、[项目流程](../../../AGENTS.md#工作流)及[开发指南 §1](../../DEVELOPMENT.md#1-日常命令按场景选入口)。本文只安排任务，不授予实施、探针、安装、桌面操作、用户数据、联网、提交或发布权限。旧反馈用于选样，不恢复已退役功能。
- 工作区现状看交接。先核已验基线与当前差异，区分源码、测试、文档变化；产品或测试变了就复核受影响的结论。不得把上轮规整样本的通过外推为真实论文通过。
- 各批先列合法操作、冲突入口、已接收输入和状态迁移；跨模块、存储与保存按实现级方案独审，获授权后才改。本文的方案选择和尚未批准的观察方法不替代该步骤。只为已确认的要求或可复现的正式入口改产品。
- 源码路径以 `src/renderer/` 为基准。阅读器、图分别指 `features/reader/`、`features/lineage/`；单测和真窗用例分别在 `tests/unit/renderer/`、`tests/e2e/`。列出的现有文件是核查入口，不是要求全部改动。新增文件按单一职责拆分，保留原注释和行数限制。
- 依赖范围遵循[总计划约束](2026-12-14-folder-workflow.md#global-constraints)。不新增网络、遥测、持久化副本或数据库迁移。若验证后确需改变这些约束，先停对应项，提交取舍和影响，按[安全要求](../../security.md)和项目规则另行决策；不得以原型或调试开关进入正式包。

## 1. 交付顺序

| 交付 | 优先解决的任务 | 前置与完成条件 |
| --- | --- | --- |
| A 选准原文 | RW0 → RW1、RW2 | [PDF 统一选区计划](2026-12-28-pdf-selection.md)细化页面、版面分类、页内阅读顺序、手势、选文、绘制和锚点的依赖。RW1 保留原块选字，RW2 负责同栏多段和跨栏接续。先分清错选与错画，V08e、V08i 通过才交付复杂版面选字。 |
| B 记下判断并找回 | RW3；RW4 可独立推进 | RW3 可先用已核正确的片段验证编辑与回跳，最终接 A。RW4 不依赖 WPS 或公式库。先验 R13 的移动和快照导入，再核 D8 图标和 R20 的按钮可用性。分别验 V08j、V08h。 |
| C 公式可读可改 | RW5 → RW6 | 按 D9 验证候选方案，确定排版路线、许可、依赖与安全条件并获准后才接入。阅读器先核 RW3，悬浮笔记先核 V02c。三类笔记分别核 V08k、V08m；[SA1](2026-12-27-editor-core.md) 提供 D10 的实现，RW6.6 做真实输入验收，不等其他架构整理完成。 |
| D 一次完整科研任务 | RW7 | A、B 的操作入口具备后先连续试用，不等正式包。完整 V08l 仍须 A、B、C 同版通过，并按 [RW7](#rw7-同版科研任务验收) 实际走完。 |

按总计划的[批次范围与会话分工](2026-12-14-folder-workflow.md#批次范围与会话分工)选取工作。上表规定各项交付条件，下面规定从局部修复转向连续使用的顺序。每次接续从尚未解决的问题开始，不按任务编号重做。

1. **核实阅读与回查。** RW0 先区分错选与错画，RW1、RW2 从手势核到复制和保存，RW3 用已核准的片段查回原文。遇到偏差，先核鼠标命中、按下授权和原生扩选，再核阅读顺序、选文与灰块，最后核复制、保存与重开回查。只修最先出错的环节；同一模块同类缺陷再次出现时按[设计先行](../../../AGENTS.md#设计先行)重新核对方案，不连续追加补丁。能从列表、图侧和历史回到正确原段，失配不误定位，且没有阻断这条路径的已知缺陷时，转入集成准备。反馈论文、WPS 对照或 D7 裁决未到，不推定一致，也不因此继续扩充相似样本。
2. **核对本地集成条件。** 确定本次选入的改动和仍适用的验证结果，核 RW4 的直接移动、导入、拒绝及三视图定稿，核 RW6 已接入的输入、交稿和重开。缺哪条必要证据就补哪条。获集成授权后固定同一版本，按 [Task 9](2026-12-14-folder-workflow.md#task-9-8-l8同版验收与发布限制) 和适用的 [SA7](2026-12-27-system-architecture.md#9-sa7-同版验收移除旧路径与交付) 组织联验。连续操作和自动化门禁放在同一批，共用检查只跑一轮，不先为每个专项各跑一遍。
3. **连续试用，再集中修复。** 按 [RW7](#rw7-同版科研任务验收) 先走可用的阅读、笔记、脉络图和定稿路径。优先处理丢稿、串篇、误写和历史错误，再处理阻断任务的选字、回查和操作迟滞。其余体验问题按实际影响归并，不因单个边缘样本打断整批。涉及安全和数据完整性的问题立即按原规则处理，不等试用结束。修复后从原操作复验，版本改变时按受影响范围复核，阶段结论只认最终版本的规定门禁。

RW4 可独立推进。公式仍按 RW5 和 [RW6 顺序](#rw6-编辑保存与展示)实施，共享编辑代码由同一执行者维护，阅读器和图侧分别核输入、保存、重开与负例。共享文件先交接再改，依赖接入、旧手势迁移和正式包各守原停点。三类笔记的回读、导出、快照和输入法验证合并到 [RW6.6](#rw66-回读导出与分发验收)。Windows 环境与权限齐备后再核安装、断网使用、字体与许可；未验不阻塞独立的本地试用，也不能据此签收分发。

**单元验收。** 核既有测试，用真实入口新增失败例并核实失败原因，再最小改动、同例复绿、核相邻负例、文档和工单，独审实际差异后由主控验收。失效的旧断言须先说明原义务、替代观察点和不变负例，证明等强替代能检错，独审和迁移授权后才退旧。局部交付与阶段门禁分开；提交按逻辑单元另核授权。

## 2. 选取证据与核实原文

### RW0 复现与对照

**输入：** UI03、UI04、D7，UX0、UX4 的现有单栏与双栏对照。**输出：** 可重复的手势、期望选文、首个偏差及未决语义，供 RW1–RW3 使用。

- [ ] 区分三类材料：规整单栏和双栏作对照；自行生成含变宽字、图注、公式、上下标和两栏错行的可分发小样；另经授权以反馈论文的独立副本复核原场景。不得将受限论文、用户引文、录屏、坐标日志或真实库放进仓库。无授权时仅做前两类，第三类明确未验。
- [ ] 原场景先核双页显示、PDF 缩放 171%、右页双栏、公式（5）附近，再对照同页单页显示、默认与另一缩放、无公式同布局。界面缩放与 PDF 缩放分记。另取首页角标和不同版式的第二篇作反例。不从一张静止截图猜鼠标起止点。
- [ ] 在可用的 WPS PDF 与 Synapse 上用相同材料、起止字、方向和相近可视尺寸操作。记录版本、系统、页码、显示模式、起止字前后文、期望保留与排除的中间文字。跨程序按文字对齐，不能照抄屏幕坐标。无法运行 WPS 时可用用户演示；没有对照就不声称已与 WPS 一致。

| 手势 | 同时验证的反例 |
| --- | --- |
| 行中短选，经过字间空隙，沿原路缩回，停住再继续 | 没回起点不能清空；一个字符的进退不应带出下一行。 |
| 从公式上方拖到下方，反向再做；从公式内、脚注和上标旁起拖 | 不能用整行消失、选中页脚或跳过真实字符来换整齐。公式本身是否有可选文本单独核。 |
| 左右栏各自拖到行尾、栏缝、右下空白，停顿、折返和松手 | 不能在尚未进入对栏时误卷整段。检测非空但错段的中间帧，不只检测空帧。 |
| 沿同栏正文跨段、从左栏末段拖到右栏首段、从更早的段落斜拖到对栏、折回原栏另一段，再反向做；另验同一行横拖、到对栏后继续向下、停在栏缝和短行末尾 | 对照 [V08i 样例](2026-12-28-pdf-selection.md#24-用同一页区分接续与误选)，先标明中间应选与应排除的文字。按 D7 记录起点、离开本栏前最后扫到的字、进入对栏后第一个字、终点和折返后的范围。区分真实命中与原生范围经过的节点。对栏、另一页、独立图注分别验。 |
| 在原标注旁起拖、越过弹出的工具条、松手复制再标注 | 选择模式与普通点击分别验证；停顿出条不改选文，不抢走下方拖动。 |

- [ ] 先人工标出预期文字，再把一次拖动按时间对齐：指针位置 → 实际命中的文字和块 → 浏览器两端 → 校正后的页内区间 → 选中文字与灰块 → 松手后的复制、引文及重开。只保存获准的局部证据。肉眼能见的错误帧即使最后自行恢复也算失败。按键、鼠标和复制结果必须来自同一手势，不能分轮拼接。
- [ ] 在 `tests/utils/pdf-factory.ts` 或相邻独立夹具文件重建最小排版。至少让正确用例与「两端对但中间错」「选文对但多画一块」「停顿后才恢复」能被区分；仓外探针也须用错误预期先证检错。自动化不能扩选时，只能验证计算，不计为原生手势通过。

### RW1 同栏选字与绘制

**入口：** 阅读器 `interact/selection-drag-controller.ts`、`selection-slot-projection.ts`、`selection-events.ts`、`selection-evaluate.ts`、`selection-paint.tsx`，`anchors/pdf-item-geometry.ts`、`annotation-resolve.ts`。保持 [ADR-0019](../../adr/0019-selection-feedback-native-route.md)、INV-37、58、170、179–181。

- [ ] 对同一正文分别使用无公式、行内上下标、独立公式邻行。比较贴字、字隙、行间、反拖至行首、拖动中滚页及松手时首个错误。先红 `selection-drag-gaps.test.ts`、`selection-b1-a3-formula.test.ts`、`selection-b1-a5-superscript.test.ts` 中与实测对应的新增反例；保留真正行首、标点和自然收回。
- [ ] 若端点先错，区分浏览器命中字符、容器空位与释放位置校正，仅修第一次偏离。若文字正确但灰块错，比较字形宽度、行分组和显示矩形；用 `pdf-item-geometry.test.tsx`、`selection-evaluate.test.tsx` 区分错行、叠深及页底空白。不能用隐藏预览、延时或跳过数学符号掩盖错选。
- [x] 按[统一选区计划 P3](2026-12-28-pdf-selection.md#p3-先用原有行为替换重复求解)区分计算和显示时机：同一有效结果不因停顿或松手再算一遍，最后位置变化才更新。以 `selection-flicker.test.tsx`、`selection-drag-toolbar.spec.ts`、`reader-text.spec.ts` 复核即时响应、停顿出条、反拖、松手和重开。区分合法空选区与临时错误，不用保留旧灰块掩盖失效，也不取消保存资格检查。未定位到正式入口的首个错误，不改其他分支。

### RW2 栏间边界与连续引文

**入口：** 阅读器 `interact/selection-column-layout.ts`、`selection-block-layout.ts`、`selection-effective-range.ts`、`selection-evaluate.ts`，`anchors/anchor-serialize.ts`、`annotation-resolve.ts`，`view/ReaderShortcuts.ts`、`AnnotationPopups.tsx`；核 [共享标注模型](../../../src/shared/models/annotation.ts)、INV-142、178、181。

- [ ] 用同一视觉版式分别构造按栏和左右交错的文本顺序。按[页内阅读顺序](2026-12-28-pdf-selection.md#23-页内阅读顺序)分别核对行带、候选栏缝、段块、实际文字及相邻正文能否接续，比较有无公式的差异。以 `selection-column-layout.test.ts`、`selection-block-layout.test.ts`、`selection-b1-u3-slot-column.test.ts` 保留宽标题、图注、单栏词隙、错行、栏缝贴边和真正入栏。几何分段正确但阅读关系缺失时，只改接续判断，不合并原块。
- [ ] **分错块**才比较隔离异常高盒与局部行带分割；**块正确但端点错**才调整锚块投影。先保留原生扩选和现有自绘；若改变间隙求交、跨块授权、停顿时机或需要接管原生选区，先给出原路线失败的同手势对照与替代设计，核 D7、ADR 和不变量后再做。不能一律锁死在起始栏。
- [ ] **核对区间内部。** 例如文字层顺序是「左甲、右甲、左乙」，从左甲选至左乙。比较原生选区、阅读器 Ctrl+C、标注菜单复制、保存引文与重开。对栏文字只能出现在原生范围中。按 [ADR-0019](../../adr/0019-selection-feedback-native-route.md#几何与锚定) 保存各段真实位置，缺任一段的原文或可靠几何都不提供保存入口。不得用包围区间或多次写入代替一条标注。
- [ ] **核实数据和历史。** 先验证旧库升级后既有单段行不变、新版快照逐段往返、异常卷不改业务数据，再接入保存。按 R26 不为旧程序和旧包另做兼容。验证片段与 Markdown 同起点排序，写批注不改锚；新增、删除、撤销重建和重做均按一条记录结算。保留旧实例、异篇与旧回执的拒绝条件。
- [ ] 对照 `reader-shortcuts.test.tsx`、`annotation-anchor.test.ts`、`anchor-item-verify.test.tsx` 和 `selection-twocol.spec.ts`、`selection-b1-red.spec.ts`、`reader-text-crosspage.spec.ts`。V08i 的原块、同栏多段、栏缝、明确入栏、同页重开逐项报告。D7 未定的部分不签收。

**跨行复制（UI04、D7、V08e）。** 原始引文、阅读显示和复制输出分别核实。两个复制入口按 [D7](../../design/2026-12-14_folder-workflow-requirements.md#83-阅读与笔记的决定和未决事项) 处理行界。RW3 的片段开合不参与取字。

- [ ] 对同一段文字分别列出原始页内区间、各行原文和预期输出。比较段内英文折行、中文折行、已有空白、段落、行末连字符和断词；用上下标、分式、编号、短行和交错内容流作反例。用实际页核实相邻保留文字的行带，不能把每个 PDF 文字项、`hasEOL` 或分段锚边界直接当作段落。只有能核实的自然折行才按 D7 处理行末软连字符。有可靠原段但缺排版证据时核原串；同页缺少选文依据时仍不能借用包围范围。
- [ ] 只在复制时派生输出。`ReaderShortcuts.ts` 复用当前有效区间，不依赖工具条；`AnnotationPopups.tsx` 核对原页的标注原段。两处用同一规则，先按获准的阅读范围确定原段，再处理原段之间的行界。缩放重绘、换篇和重开均用本次页层。不把补入的分隔符写入 `quoteText`、`multiAnchor`、上下文、搜索或历史，不按复制结果重新定位。缺段、失配、几何回退不得新增保存资格。保留空选区、非 PDF、输入框、剪贴板拒权和 Escape。
- [ ] **先建立等强保护。** `reader-shortcuts-flow.test.tsx` 核 Escape 后 Ctrl+C；`annotation-parts.spec.ts`、`reader-fragment-journey.spec.ts`、`selection-flow-journey.spec.ts` 核单段、交错、折返和换栏。将复制预期与原始引文分开，分别核对 Ctrl+C 和重开菜单复制的确切字符、原始引文、锚点、位置及显示，不对系统剪贴板实测文本去空白。先证能检出旧粘连、错误分隔、错栏和漏字。核对 [ADR-0019](../../adr/0019-selection-feedback-native-route.md)、INV-37、58，经独审且获得对应迁移授权后，才替换已被决定取代的输出断言。原段、单段与多段存储、同起点、撤销、重开和回查保护不退。若需要改变原始锚或扩大到列表、图侧和导出，先另核数据来源、影响和授权。

**跨段与跨栏（D7、V08i）。** 按 [UI04](../../design/2026-12-14_folder-workflow-requirements.md#ui04-pdf-选字与标注) 选取同一板块中两端之间的完整正文，不按鼠标轨迹摘取局部片段。实施与停止条件以[统一选区计划](2026-12-28-pdf-selection.md#6-实施顺序和逐项验收)为准。先确定每一处接续和选区复用，再验证原段的保存、绘制、回查与撤销，最后接通真实手势。不把全页当作一个板块，不额外引入停留计时或快捷键。图注范围明确、上下正文可唯一接续时，按 D7 越过独立图注续选；归属不明不越过。复制排版使用已确定的范围，不反推选区。示意不能代替真实论文、WPS 对照或原生扩选验收。

## 3. 从阅读到笔记和保存

### RW3 片段笔记与原文回查

**入口：** 阅读器 `view/AnnotationMenu.tsx`、`AnnotationEditorTextarea.tsx`、`AnnotationPopups.tsx`、`panels/FragmentNotesList.tsx`、`ReaderNotesPanel.tsx`。按 R06–R13、UI04、V08f、V08j 验收。

- [ ] 对照 WPS 的单击、双击选词、在已有高亮上开始或结束拖选、弹层出现与取消、复制及修改批注。按「一致、明确保留 Synapse 差异、需 D7 裁决、未验」分类。优先查阻断普通阅读的差异，不移植无关菜单或新功能。
- [x] **从正文拖入已有高亮（UI04、V08e、V08j）。** 按 [ADR-0019](../../adr/0019-selection-feedback-native-route.md#页内层序与标注合成) 区分在标注上按下和拖选途中经过标注。`selection-drag-toolbar.spec.ts` 验证从两侧拖入高亮时命中下方原文，核对灰块、实际选文、系统剪贴板和松手后的单击菜单。原生扩选按 INV-170 在 Linux 私有显示中验证。普通模式直接在色块上按下和选择模式穿透分别由 `selection-b1-red.spec.ts` 与 `reader-fragment-journey.spec.ts` 保护。
- [x] **引文摘要与全文（UI04、D7、V08j）。** 阅读器和图侧共用 `shared/FragmentEntry.tsx`。引文按条目独立展开，保留原文空白和换行，长词在面板内折行。短引文没有多余控件。引文开合按钮与条目定位按钮平级，复用独立控件的定位排除和空格键处理。用组件及真窗核两处的摘要、全文、收回、重挂和 Ctrl＋左键、Enter、空格；不得串条目、打开编辑器、改动批注展开状态或产生历史。与 [P5④](2026-12-28-pdf-selection.md#p5-手势复制与写入一起接通) 联验重开后的实际引文与复制。
- [x] **从 PDF 定位片段（UI04、V08j）。** `ResearchAside` 和 `ReaderNotesPanel` 将本次点击的标注 ID 与序号传给 `FragmentNotesList`。`research-aside.test.tsx` 核对只刷新批注不滚动、再次点击同一标注按最小距离滚回。`reader-fragment-journey.spec.ts` 核对可见条目、视野外条目及滚走后重点击的高亮与引文实字，PDF、标签栏和研究面板外层不动。离页后的滚动位恢复按 INV-34 由 `research-scroll.spec.ts` 单独验证。
- [ ] 使用同页重复句、同段多条记录和两篇同名文献：按原文顺序核片段，核同段次序、页码、原文与自己的判断。修改一条后切到别篇，再按 UI04 从列表和图侧回查。两处手势和键盘入口在 RW6.4 联验；此处核对落到的实际段落与面板滚动位置，不以选中卡片或出现页码代替。对 RW2 的同栏多段和跨栏标注，核实重开、图侧和历史跳转时各段原文及同页色块；按阅读首段定位，不能因右栏较高而跳到右栏。中段失配或历史目标已删时不闪烁错误位置。重开要保留内容，但不恢复已关闭实例的历史。
- [ ] 在 `annotation-editor-ime-guard.test.tsx`、`reader-notes-history.test.tsx`、`reader-save-close-note.test.tsx` 及 `research-scroll.spec.ts`、`reader-notes-first-load.spec.ts` 核组词、真实失焦、继续输入、立即离场、失败保稿和结果核实。回归 UX5 的一笔删除、一笔撤销和其他对象确认。确认实际缺口后按入口拆修改，不改无关编辑器。

### RW4 定稿入口和结构写

**入口：** `app/use-workspace-status.ts`、`folder-work.ts`、`WorkspaceCommands.tsx`、`topic-finalize/folder-command.ts`、`topic-finalize/result-store.ts`；图 `use-lineage-history-shortcuts.ts`、阅读器 `view/ReaderToolbarCommands.tsx`。沿用 R07、R09、R13–R15、R20–R22、D1、D3，保留 INV-91、106、187、198、206。

- [ ] **先验证 R13、D8 的两项操作。** `app/structural-write-gate.ts` 为 `paper-move.ts` 和 `SnapshotImportButton.tsx` 共用入口。只读打开 A、查看存量图、定稿后再开旁篇，分别移动已关闭的 B、导入快照。没有需要定稿的工作时直接操作，不追加定稿或确认。核对文献实际归属、选文件次数、历史版本与定稿请求。移动 A 仍须先真关。普通导航的放行结果不能当作本次检查。
- [ ] 对照 `topic-finalize/switch-gate.ts`、`topic-work-empty.ts` 和 `folder-work.ts`，区分能立即判断的情况和要用 `readFolderWork` 核实的情况。保留待写、未决、失败稿和实际修改检查；历史任一侧或可恢复的重做资格仍在就不放行。异步核实后复查来源、版本、参与操作的当前条件及被移动篇标签。核实失败或条件失效时零移动、零选文件，不自动续做。保留主进程互斥、归属和快照保护。**两项操作通过后，再处理工具栏。**
- [ ] 按 D8 在同一阅读器窗口比较单软盘和叠放的双软盘。两种主题分别核可用和变暗时的轮廓、悬浮名、可用时的键盘焦点、读屏名、当前页快捷键与清空夹历史说明。保留普通保存与定稿不同的忙态，不为辨识而加常驻说明。

| 按当前来源实时判断 | 点击和图页 Ctrl+S 的处理 |
| --- | --- |
| 范围未核实、切换中、退出冻结、定稿执行中 | 沿用原拒绝与忙态，组词保护不变；不重放，不打断已接受操作。 |
| 定稿结果未知或原确认未完 | 保留原号核实，不新开一轮，不重做原写。与「是否尚有工作」的只读核查分开。 |
| 原来源上轮失败，允许显式重试 | 留下处理入口。调序回滚后权威重读成功也不能改判当轮成功；下次显式定稿不重发调序。旧失败不点亮别夹。 |
| 当前夹有正文、图修改、尚未结束的相关写入、有效历史或可恢复重做资格 | 按原命令处理，普通写入中不一概禁用。只剩重做仍可定稿。读写失败不被新成功覆盖。 |
| 双侧为空但资格未明 | 同来源、同版本复用 `readFolderWork`，只读核实失败可重试。迟到或失配不放行，不当成无工作。 |
| 已证无需定稿且无前述处理义务 | 原位暗色、原生禁用；不撤通知、不起忙态、不发定稿、不推进版本。新工作到达即刷新。 |

- [ ] 提取同一结构化判定供三视图和 `requestFolderFinalize` 即时复核，先按来源、代次与历史版本排除过期结果。不得解析界面文字、只看灰点或普通写队列，也不能用通用失败标志代替同来源重试资格。拒绝发生在撤通知和发令之前。图页仍防止浏览器另存；阅读器 Ctrl+S 仍只保存本篇。不改底层空封口的合法调用。
- [ ] **先建等强替代。** `workspace-command-tips.test.tsx` 的文件夹图形改按 D8 验图形与范围；`toolbar-finalize-routing.test.tsx`、`workspace-commands.spec.ts`、`w5-topic-finalize-isolation.spec.ts`、`folder-navigation.spec.ts` 逐题区分空发令与有工作但无普通写。前者加零发令、零清史、版本不变；原路由、冻结、取消、组词、并发、双侧清理和来源隔离用真实工作保住，不能把所有可点断言翻转或跳过。
- [ ] 保留 `folder-finalize-empty-gate.test.tsx`、`folder-finalize-entry.test.tsx`、`workspace-bar.test.tsx`、`paper-move-gate.test.ts`、`w7-snapshot-gate-regular.test.tsx`。复走 `helpers/lineage-t3-journey.ts` 的失败后显式重试与 `w7-snapshot-regular.spec.ts`，再验 V08h。下列只是无工作初态的观察点，还须从原有测试记录核实没有定稿请求和版本变化。

```ts
// 图页已确认无工作，且没有需核实或重试的原操作。
const finalize = win.getByRole('button', { name: '定稿当前文件夹', exact: true })
await expect(finalize).toBeVisible()
await expect(finalize).toBeDisabled()
await win.keyboard.press('Control+s')
await expect(finalize).toBeDisabled()
```

## 4. 公式笔记

### RW5 公式编辑与排版选型

**输入：** [UI05](../../design/2026-12-14_folder-workflow-requirements.md#ui05-笔记公式的编辑与展示)、[D9](../../design/2026-12-14_folder-workflow-requirements.md#83-阅读与笔记的决定和未决事项)、[内容边界](../../security.md#2-内容边界机检csp-断言)、[ADR-0011](../../adr/0011-md-corpus-interface-contract.md)。**输出：** 满足 D9 的离线排版方案、依赖取舍和 RW6 的接入条件。保留各自的正文编辑器，只选一条只读排版路线，不另接可视公式编辑器。

**共用样例。** 选型时用合成正文，接入后在总评、片段批注和独立悬浮笔记中分别复验。从测试 PDF 选取相同的第一句作引文对照，不改写引文。

```text
流量 \(Q=A v\)，其中 A 为断面面积，v 为平均流速，Q 的单位为 \(\mathrm{m^3/s}\)。
\[Q=\frac{1}{n} A R^{2/3} S^{1/2}\]
写法：\\(Q=A v\\) 和 \\[Q=A v\\]；费用 $5 与 $10；$x$、\alpha、A\\B。
对照：\(x_1\) 和 \(x\_1\)；\(50\%+x\) 和 \(50%+x\)。
未知命令 \(\unknown{x}\)，下一式 \(h_0\)；未完成的 \(Q=\frac{A}{
```

| 验证对象 | 正反例与判据 |
| --- | --- |
| 输入与复制 | 分别手写、粘贴、包住选区和在空选区插入。点预览公式改分母 `n` 为 `n_1`。把选区、行内整式、独立整式和整段源码分别复制到空白编辑框，逐字比较粘回的原文。`Q=A v` 与 `\(Q=A v\)` 应得到不同的预览。只检查选区不能证明复制结果。 |
| 符号与转义 | 用上面的正文和 `\frac{\alpha_i^2}{\sqrt{1+\beta^2}}\leq\sum_{j=1}^n x_j^2`、`\int_0^1 \sin x\,\mathrm{d}x` 核 D9 的首版范围。对照引文、两种字面界符、裸命令、金额、上下标和字面下划线。 |
| 完整回显 | `50\%+x` 应看见百分号和后面的 `+x`。对照裸 `%` 后有无换行，不能把只剩 `50` 或缺了 `+x` 的结果当作成功。未知命令、残式和禁用的外链分别核对整式源码，之后的 `\(h_0\)` 仍独立排版。 |
| 长公式 | 两种主题、三档缩放下对照能放下和超出可用宽度的行内、独立公式。字体加载后核对首尾实字、相邻标点、上下标和分数线。若用局部横滚，滚动条不遮字，能放下的公式不必横滚，公式不伸到相邻笔记。 |

**选型与停止条件。**

- [x] 已核对改编材料、字体及声明，采纳 [ADR-0038](../../adr/0038-note-formula-rendering.md)。版本、依赖预算、构建与分发要求只在该 ADR 维护。接入后仍须对照[分发条件](../../adr/0038-note-formula-rendering.md#许可核对与分发条件)复核实际产物。
- [ ] 按[内容与资源限制](../../adr/0038-note-formula-rendering.md#内容与资源限制)核实断网排版和错误回显。区分仓外单式试排、目标 Electron 的实际输入和安装包脱离源码目录后的离线加载。前者不能替代后两者。
- [ ] 不能无损往返、需要修改共享模型、标记旧数据或新增格式版本时停下说明影响。选型、实施和发布分别核权。RW6 各步须按通过独审的方案在获准范围内实施。RW6.1 不依赖排版库，RW6.2 引入依赖须另获授权；计划不授予安装、联网或产品写入权限。

### RW6 编辑、保存与展示

**范围与顺序。** 以 [RW5](#rw5-公式编辑与排版选型) 的停止条件为前提。RW6.1 → RW6.2 → RW6.3 → RW6.4 → RW6.5 → RW6.6。先核 RW3 的总评和批注，再接图侧只读展示与回篇编辑；独立悬浮笔记先核 V02c。各步先跑原保护，再加能识别错误的红例，核实失败原因后才实现，随后同例及原保护复绿。拟新增的文件不是现有入口。下文 `shared/` 为 renderer 内部目录，不是 `src/shared/`。

#### 操作与状态迁移

公式预览只增加展示状态和待选中的源码范围。三类原框按 [SA1](2026-12-27-editor-core.md) 复用输入事件判定和原文选区处理。保存状态、草稿版本、可写条件与历史由原宿主负责，不增加全局编辑器或写队列。

| 操作与条件 | 在哪里判断 | 接受后的处理与拒绝结果 |
| --- | --- | --- |
| 首读、查看、重开 | 原编辑面确认正文归属后 | 显示当前正文。需要排版或显示转义时默认预览；无显示差异的空文和普通总评保留直接输入。首读未就绪沿用原输入门，不把空白当成已读。 |
| 片段回查 | 两处列表按 UI04 在条目上区分定位、编辑与独立控件 | Ctrl＋左键或条目 Enter 只走原锚点定位。普通单击和双击不派发条目定位。展开、收起、拖选和滚动不触发定位或编辑。 |
| 点正文、点公式、键盘进入 | 各面现有可编辑入口；图侧经 RW6.4 进入阅读器 | 预览 → 请求编辑 → 核准进入 → 目标就绪 → 编辑。按 D9 区分键盘选中的条目和公式按钮。按当前对象、正文和范围复核，在对应输入框挂载后一次选中。目标已切换、已删除或文本已改时不对新内容使用旧范围。只读或失败保稿面仍能复制可见原文，不获得写权。 |
| 插入、粘贴、继续输入 | 当前编辑器的输入门与组词状态 | 工具仅在编辑时出现。鼠标按下保焦；键盘在框和插入工具间移动，保留选区，不触发真正离场。组词中不插入、不接管输入法按键；冻结、失效时不修改、不排队重放。已接收的输入与在途写仍由原身份结算。 |
| 复制、缩放、预览失败、字体迟到 | 共享展示层 | 只读原串或重排。不得抢焦、写入、增加历史、点亮灰点或覆盖新稿。公式不可排时整式回显，后续片段继续处理。 |
| 真正失焦、取消、切篇、切图、定稿、关闭 | 原编辑器的失焦和主动交稿入口 | 结束编辑按当前正文显示，不等排版器或把预览当保存成功。原本要求先交稿的操作仍等真实结果；失败或结果未知时保留原稿、定位和处理入口，不以旧回执清除续写。重开不恢复旧选区。 |

#### RW6.1 原串、选区和插入

- [x] `tests/unit/renderer/note-formula.test.ts` 先用 RW5 正反例核原串拼回、转义、相邻同式、中文和非基本多文种平面字符后的范围，以及残式后另起的完整公式。核实首批测试的实际题名和失败原因后，在 `shared/note-formula.ts` 和 `shared/note-formula-edit.ts` 实现纯函数。接口中的 `Span` 按传入串定位，原串与控件坐标分别换算：

```ts
type Span = { start: number; end: number }
type Part = (Span & { kind: 'text'; display: string })
  | (Span & { kind: 'inline' | 'block'; inner: Span })
type Insertion = { value: string; selection: Span }
declare function splitFormula(source: string): Part[]
declare function toTextareaSpan(source: string, span: Span): Span
declare function fromTextareaSpan(source: string, span: Span): Span
declare function insertFormula(source: string, range: Span, kind: 'inline' | 'block' | 'fraction'): Insertion
```

```ts
it('点第二个同式只选表达式，整式复制保留界符', () => {
  const source = String.raw`水💧\(Q\) 与 \(Q\)`
  const parts = splitFormula(source)
  expect(parts.map(p => source.slice(p.start, p.end)).join('')).toBe(source)
  const p = parts.at(-1)!
  if (p.kind !== 'inline') throw Error('缺少第二式')
  expect(p.start).toBe(source.lastIndexOf(String.raw`\(`))
  expect(source.slice(p.inner.start, p.inner.end)).toBe('Q')
  expect(source.slice(p.start, p.end)).toBe(String.raw`\(Q\)`)
})
```

- [x] 一次从左向右识别界符，范围为 UTF-16 半开区间。以传入串为准，不先压空格、换行、反斜杠或截摘要。转义界符只改 `display`；匹配同类闭符，遇到新开符不能吞掉下一式。空式、残式、错配保留原文，不为旧笔记另加标志。按 textarea 的换行规则分别核原串范围和控件选区，CRLF 在控件里只占一位，不按预览文本长度换算。
- [x] 行内、独立插入只加对应界符，不改选区前后正文。分式在式内只加 `\frac{…}{…}`，在普通正文外包行内界符；选中文字进分子，光标落分母，无选区先填分子。对 `AB` 选择 `A` 插入分式，预期 `\(\frac{A}{}\)B`，光标在第二对花括号内。空槽是可保存的源码，不写演示值。已有界符内不再套第二层行内或独立界符。光标落在界符的两个字符之间或选区跨越已有界符时保留原值和选区。纯函数只计算一次替换，不直接改 store。接入编辑器时另核原输入门未接收就不迁移光标。

#### RW6.2 离线排版与复制

- [x] `tests/unit/renderer/note-formula-preview.test.tsx` 和 `tests/security/note-formula.test.ts` 保护拒绝与整式回显，使用真实排版器。按 [ADR-0038](../../adr/0038-note-formula-rendering.md#依赖与构建边界) 核 `package.json`、`package-lock.json`、`electron.vite.config.ts`、`electron-builder.yml`、许可原件及 `npm ls katex commander @electron/asar`。已有依赖不升级，锁定结果变化时先复核。提交时申报依赖和新增测试。
- [x] `shared/note-formula-render.ts`、`shared/NoteFormulaPreview.tsx`、`shared/note-formula.css` 先显示原文，仅在有公式时加载本地排版模块和数学样式。以当前正文片段为单位替换展示节点，卸载或片段已变则丢弃旧任务。命令只开放 D9 所需的数学记号、函数、分组、间距、直立体单位和字面转义，按完整命令分词，不用前缀放行。对未转义的百分号、外链、HTML、宏定义、超限和未知命令核整式回显；先看含宏定义的笔记再看另一条，显示不得依赖先后。错误不得变成可执行标记。接口与拒绝条件示例：

```ts
// 输入已过单式语法和资源检查。host 是脱离文档的临时容器。
let denied = false
render(expression, host, {
  displayMode: part.kind === 'block', output: 'htmlAndMathml',
  throwOnError: true, strict: 'error', maxExpand: 128, maxSize: 12,
  globalGroup: false, macros: Object.create(null),
  trust: () => { denied = true; return false }
})
// denied 或抛错均由调用者显示 source.slice(part.start, part.end)。
```

- [x] `shared/NoteFormulaTools.tsx` 与 `tests/unit/renderer/note-formula-tools.test.tsx` 只处理插入和复制，不接管编辑框的原生选区或 PDF 的 `ReaderShortcuts.ts`。点击时取一次原串：整式按选区所在公式取带界符的原文，整条按调用方传入的正文取值，不从 DOM 或 MathML 反推。复用 `navigator.clipboard.writeText` 和原有失败提示，同步失败或拒绝不显示成功。控件有键盘入口和无障碍名称，不新增保存按钮。
- [x] 共享组件按 INV-61、211 复验 `tests/security/csp-meta.test.ts`、`tests/security/web-preferences.test.ts` 及 UI01 样式测试。字体就绪后核宽窄变化；只有过宽的公式才局部横滚，下标和标点完整。公式外不加字号或字重。排版失败时仍可发出编辑意图。独立入口核实本地资源、字体及压缩后声明，不代表应用已加载预览。

**编辑面接入时联验。** 在 RW6.3–RW6.5 分别核实点击后进入原编辑器，操作插入工具不提前交稿，编辑、交稿不等资源，复制批注不带引文。滚动公式不能触发图平移、编辑或翻页。正式构建、读回与分发按 RW6.6 验收。

#### RW6.3 阅读器总评和片段批注

- [x] **先接总评。** 新增 `reader-note-formula.test.tsx`，先证读取后能点第二个同式、插入工具不触发提前交稿，切篇后迟到回执不移动新篇光标。回归 `reader-notes-panel.test.tsx`、`reader-notes-panel-b3.test.tsx`、`reader-notes-panel-visfb13.test.tsx`、`reader-note-input-gate.test.tsx`、`reader-notes-history-r5-flight.test.tsx` 和 `reader-notes-first-load.spec.ts`。空文和普通文字仍能直接聚焦，初始面不放常驻工具。
- [x] 从 `panels/ReaderNotesPanel.tsx` 拆出 `panels/PaperNoteBody.tsx`，原注释随代码迁移。父件保留 `contentMd` 首读、`useAnnotationDraft`、修订和写入状态。展示取当前 `draft.comment`；编辑不中途重挂输入框。插入经过 `panels/use-reader-note-input.ts` 的 `gate.handleInput`，粘贴仍走 `gate.handlePaste` 和原输入链。真实离开调用 `draft.handleBlur`，切换与关闭保留主动交稿。原图或其他篇的成功回执不能确认本篇。
- [x] **再接片段。** 新增 `annotation-formula.test.tsx`。先验证弹层收到指定选区时只编辑对应 `comment`、取消失败保稿、切换标注不串写；再用同一行中引文与批注都含界符的样例，验证引文不排版且公式发出正确的编辑意图。按 UI04 回查和按 D9 打开原编辑器在 RW6.4 联验。回归 `annotation-editor-ime-guard.test.tsx`、`reader-notes-history.test.tsx`、`reader-save-close-note.test.tsx` 和 `reader-fragment-journey.spec.ts`。保留 `quoteText`、复制引文、标注菜单、原文回查与 V08j 最小滚动约束。
- [x] `panels/FragmentNotesList.tsx` 用 `shared/FragmentEntry.tsx` 先切完整正文再取摘要。普通文字保留原截取规则，不把半个公式送去排版。行定位和公式按钮不嵌套，摘要放不下含公式的批注时可展开。`panels/ResearchAside.tsx` 保留 `locateFragment`。本步用组件测试核实编辑意图，实际进入原编辑器按 RW6.4 验收。
- [x] `view/AnnotationLayer.tsx` 持有当前页编辑目标，`view/AnnotationPopups.tsx` 把有效选区交原 `view/AnnotationEditor.tsx` 和 `view/AnnotationEditorTextarea.tsx`。原添加或改写命令仍直接进编辑。插入经 `draft.applyEdit`；粘贴、组词、框内撤销和 `requestCancel` 原样保留。取消或 Escape 有待写时先 flush，失败不关闭。切另一条之前按原对象交稿，不把焦点离开工具误当取消。

#### RW6.4 从预览进入原编辑器

- [x] **先分开回查与编辑（UI04、D9、V08j/k）。** `FragmentNotesList` 与 `LineageSideFragments` 复用 `shared/FragmentEntry.tsx`。保留列表排序、色点、摘要、失效重读、重试和反向高亮。条目在点击捕获阶段只接 Ctrl＋左键，包含只读、回显源码和已排版的公式；普通公式操作仍由 `NoteFormulaPreview` 截止冒泡。条目与公式按钮分开，Enter 不连发，Space 不触发条目定位，公式按钮保留 Enter 与空格激活。独立控件不参与条目定位。按实际按键和指针状态显示跳转手形，按键时指针不动也更新，失焦复位。不改图卡、AI、PDF 色块和画布操作。
- [x] **迁移原手势。** 先用 `fragment-entry.test.tsx` 和真窗分别核对两处的肯定与否定操作、手形及一次派发。在隔离副本验证旧实现不能通过新入口，再经独审迁移原测试中的触发动作，不降低断言。`reader-notes-panel`、`research-aside`、`annotation-formula`、`annotation-parts-projection`、`lineage-side-panel` 和 `w10-side-fragments` 保留排序、锚、真实夹、重建身份、键盘及更新保护。`reader-text`、`annotation-parts`、`reader-fragment-journey`、`lineage` 和 `note-formula` 真窗保留重开后页码、实字、首块闪烁和只定位不编辑；普通点击公式改为另验进入编辑。保留 AI 不跳转和点击 PDF 标注最小滚动的反例。
- [x] **再接公式编辑。** 用 `note-formula-entry.test.tsx` 核同篇两个相同公式、图侧进入已开与新开篇、切夹拒绝、目标删除、切篇后旧定位返回、切走再重开。旧选择不能在新实例上生效。对已处于 PDF 选择模式、定位期间进入选择模式的批注，验证不打开编辑器、不写入，退出选择模式后不恢复旧选区。回归 `lineage-side-panel.test.tsx`、`anchor-locate.test.ts` 和 `annotation-parts-locate.test.ts`。在 `fragment-entry.spec.ts` 从两处分别激活公式，核实原编辑器的正文、选区与定位次数；图侧单字回查另用同一行第二个相同变量，核实传原页偏移，只闪烁真实标注。
- [x] **切换同页编辑器。** 在 `note-formula-handoff.test.tsx` 从甲的撤销按钮发起反向写，期间点乙公式。允许乙先精确定位一次。`AnnotationLayer` 忙时不领取选择；解除后复核原目标，打开一次。用户另选、目标失效或进入选择模式则取消选择。不改前一写的结果，不把弹层可切换当作篇链已结算。职责见[片段回查与编辑器切换](../../architecture.md#片段回查与编辑器切换)。
- [x] `LineageSideManualNote.tsx` 和 `LineageSideFragments.tsx` 只对所属文献的总评与批注排版。沿用 RW6.3 的摘要和展开方式，保留引文、失效重读和重试，不解释 AI 段。`LineageSidePanel.tsx` 构造编辑目标，`LineagePage.tsx` 沿用当前图已核实的文件夹提示。编辑目标以 `shared/open-paper-bus.ts` 的 `OpenPaperRequest.formulaTarget` 为准；不改跨进程类型，不另建事件或图侧写入口。
- [x] 跨页经 `requestOpenPaperAnchored` → `reader-navigation.ts` 现有核准入口 → `view/ReaderPage.tsx` 的实时事件或挂载补读。不得在核准前开签、写 store 或改变焦点。总评带 `anchor: null`，批注沿用 `quoteAnchorOf`、页内偏移和标注标识。复用 `anchors/open-paper-anchor.ts` 的 `openFromBus` 和 `paperApproval`，不重新广播。阅读器同篇公式不重新开篇，直接复用 `locateAnchor` 和相同的目标消费逻辑。
- [x] 在阅读器内新增 `anchors/formula-entry.ts` 管理当次选择。以本次请求、目标篇实例和权威代为准，最新选择替代未消费旧选择。总评等目标签就绪后调用 `setResearchOpen(true)`、`setResearchTab('notes')`，首读完成再核正文；不能仅凭 `paper` 返回值认定就绪。批注仅在 `exact`、原标注仍在且同页 `AnnotationLayer` 可用时，由该层按对应标注的当前矩形打开原编辑器。保留 INV-42：批注编辑请求在 PDF 选择模式下不接收，定位期间进入该模式即取消，`AnnotationLayer` 设置编辑目标前仍核对 `selectionMode`。不替用户关闭选择模式，不重放被拒绝的操作。定位只到页或篇时保留原定位结果，不在别处弹出编辑器。原文不匹配时仍可按原有入口改写批注。
- [x] 输入框挂载后复核当前会话、目标正文和范围，消费一次并设置选区。用户另选、开始新输入、关闭目标、改变视图或课题，以及读取或定位失败时取消未消费选择，不留下下次重开抢焦的请求。已接收写入不随选择取消。若目录切换、标注定位或原焦点约束冲突，停在入口层报告，不绕过 INV-20、34、198。

#### RW6.5 独立悬浮笔记

- [x] **先验证原生撤销。** 在私有真窗中重开已写入的悬浮笔记，接着键入，再分别在光标处插入和包住选区。`setRangeText` 后 Ctrl+Z 未还原；当前 Electron 的 `document.execCommand('insertText', false, 替换片段)` 触发原框输入事件，一次 Ctrl+Z 还原插入前正文，保留前一段键入与原笔记。正式按钮仍须验证；没有等强路径时停止插入接入，不直接赋值、不改画布撤销。
- [x] **从预览进入正文。** 从 `LineageFloatingNotes.tsx` 拆 `FloatingNoteBody.tsx`。展示取 `retained?.text ?? n.content`，失败稿保留可选取的原串和原处理入口，不开放编辑。正常预览复用 `NoteFormulaPreview`。仅悬浮笔记在公式按钮左键按下时取得内串范围并阻止默认移焦，键盘 Enter、空格各派发一次；滚动条、选区和复制不启动拖动或画线。保留普通首按末尾续写、拖柄、右键与新建复焦；阅读器及详情的点击手势不变。
- [x] **复用编辑交接。** 同一个 `beginEdit` 核准新操作。`use-note-write-handoff.ts` 把可选范围随目标原文交接；无写直接开，甲有写等原链成功，复核意图、图、会话、目标和正文。失败、移焦另选、失效或冻结时不打开乙，不重放。`use-note-edit-session.ts` 只在原框打开时按控件坐标应用一次，续写、空闲写和重开不再使用旧范围。
- [x] **在原框插入和交稿。** 编辑框与 `NoteFormulaTools` 共用失焦边界。悬浮框用单排图标，中文提示与无障碍名称同源，工具名称不混入正文。复制范围随原框 `selectionchange` 更新，包括键盘打开时的首选区。插入前核准当前输入、组词和冻结状态，用 `insertFormula` 计算替换，原生插入只经原 `onChange` → `inputDraft`，接收后才定位槽位。保留自身空闲写期间的 `keepOpen`、组词时的 `settledText` 和 `lineage-note-draft.ts` 原文快照。真正失焦经 `closeEdit`，离场保留 `commitActiveEdit` 和登记的交稿路径。按 R13、V02c 和 INV-150 分开核实未定稿新建空白、定稿后同值空白、用户主动清空与明确删除。
- [x] **局部验收。** 新增 `lineage-note-formula.test.tsx` 和 `lineage-note-formula.spec.ts`，先红后绿。核第二个同式、普通续写、甲到乙成功与拒绝、失败稿、组词、工具内外移焦和空文。私有真窗核实字、键鼠选区、插入后立即撤销、复制粘回、横滚、原行保存与重开。回归 `lineage-floating-note-ui.test.tsx`、`lineage-note-ime-composition.test.tsx`、`lineage-note-handoff.test.tsx`、`lineage-note-focus-boundaries.test.tsx`、`folder-graph-empty-note.test.tsx` 及 `lineage-note-focus-boundaries.spec.ts`、`lineage-note-reopen.spec.ts`、`lineage-notes.spec.ts`。三类联验与分发另见 RW6.6。

#### RW6.6 回读、导出与分发验收

- [x] **保存与回读（INV-106、141、150、187、196–198）。** 复用各入口接入前后的对照。按 `reader-note-request-reconcile.test.tsx`、`reader-comment-receipt.test.tsx` 和 `lineage-note-no-disk.test.tsx` 的原写链，在隔离库用含行内式、独立式、转义和残式的原稿核实失败、重试与迟到回执。区分写入尝试和实际落库，已提交但回执丢失时核实原号，确认回滚后才按原规则重试。切篇、离图、续写和定稿按各自的身份、历史和原稿检查。
- [x] **复制、修改与撤销（V08k 本地部分）。** 沿用 `tests/e2e/note-formula.spec.ts`、`fragment-entry.spec.ts` 和 `lineage-note-formula.spec.ts`。总评、批注和独立悬浮笔记分别核单击、Enter 和空格选中指定公式，比较复制选区、整式和全文后粘回的原文。`annotation-formula-roundtrip.spec.ts` 在原批注框粘回、改分母并撤销。等前面的操作结算后再改一次分母，核实只提交一次、只增加一条对应历史，原标注、引文与锚点不变。重开批注框不再写入。
- [x] **公式预览实字（UI01、UI05、V08a 的笔记部分、INV-61）。** 对照 `theme.test.ts`、`ui01-typography.test.ts` 和 `ui01-reading.spec.ts`。在 Linux 私有真窗用同一段中文，分别经原编辑框键入、插入行内式、独立式和分式，再粘贴转义、残式与长式。两种主题各核界面 100%、110%、125%，阅读器用窄面板，悬浮笔记另对照画布 100% 和 110%。看长式首尾、上下标、分式、首版符号与未排版的原文。普通正文和编辑框沿用 UI01，只有预览中的数学字形和字号例外。换主题、缩放和横滚不生成历史。
- [x] **单篇导出与快照。** `tests/unit/services/note-formula-export.test.ts` 从同夹真实测试库写出并读回文件。报告 `## 笔记` 保留总评原文，多行批注只在首行加四个空格。语料 `## 总评` 保留总评原文，批注逐行缩进，首行带 `[user]`。分别核引文、界符、反斜杠、续行与残式。语料重导按字节比对，报告另核生成时间。独立悬浮笔记不归入单篇导出；快照导入隔离库后按原夹、原篇和各自标识核三类正文。回归 `markdown.report.test.ts`、`corpus.assemble.test.ts`、`corpus.export.test.ts`、`snapshot-floating-notes.test.ts` 和 `corpus-export.spec.ts`。
- [x] **本地构建核对。** 按 [ADR-0038](../../adr/0038-note-formula-rendering.md#接入与分发停点) 核对锁定版本、构建后的改编声明和许可源文件。沿样式中的每条字体引用查找构建产物；相对路径读本地文件，内联数据解码后与原字体逐字节比较。此项不能代替安装后检查。
- [x] **Linux 私有显示下的拼音输入。** 用 Fcitx5 拼音和系统按键在总评、片段批注、独立悬浮笔记中核对真实候选窗、中文确认、主动取消、保留英文原串和续写。组词时停笔不写片段，Ctrl+S 不定稿，点击分式不插入。直接切页时本环境先结束组词再失焦，原框收到的英文终值随原对象保存，重开一致。
- [x] **Linux 私有显示下原生撤销后的续写（D10、V08m，与 V08k 联验）。** [SA1/E1](2026-12-27-editor-core.md#2-e1-阅读器原生撤销与普通续写) 接入后，用同版三类原框分别对照组词中按 Ctrl+Z 与只去掉该键的操作。前者收到明确非组词的 `historyUndo`、恢复组词前正文但没有 `compositionend`；后者正常取消。切回英文输入 `q` 后都在未失焦时按 R05 写入原行，只新增一个正向历史单元。重开不重写，批注的引文和锚点、悬浮笔记的位置不变。见 [INV-212](../../invariants.md)。两项仅覆盖此输入法和显示环境；[V08m](../../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景) 另按平台实测，未产生目标序列时标明未复现，不能代签其他平台或人工桌面。
- [ ] **正式包与同版收口。** 在获准的 Windows 打包环境核 `npm run dist`、安装包冒烟、安装目录中的资源和许可声明。断网且不能访问开发目录时，打开三类笔记，检查实际排版、字体和请求。缺少资源或许可时按 ADR-0038 停止分发。按 RW7 在同一终态核 `verify`、真窗及规定专项。测试、依赖审查、正式包、CI 与发布分别给结论。

按 §1 和[开发指南](../../DEVELOPMENT.md#1-日常命令按场景选入口)在项目根目录串行运行。例如 `npm test -- tests/unit/services/note-formula-export.test.ts` 和私有显示下的 `bash scripts/run-e2e-1024.sh npm run test:e2e -- tests/e2e/note-formula.spec.ts`。每步核题名、数量、原始退出码和失败原因。新增用例先证能识别目标错误；既有断言迁移按项目规则核替代与负例。只有行为或约束变化时才修改相应架构、不变量、安全说明和 ADR。核对工单未结事项，不把已接入当作已验收。

## 5. 真实体验与交付

### RW7 同版科研任务验收

- [ ] **先走不含新公式功能的连续任务。** A、B 的入口可用且具备样本和操作权限时，就从同夹两篇文献开始：选一段证据、写批注、切篇对照、在图上连线、回查原段、定稿，再重开核对文字和关系。记录第一次需要绕行、重复点击、重找位置或等待的操作。用这次结果安排修复，不将局部试用记为 V08l 通过。
- [ ] **完整验收 V08l。** A、B、C 同版通过且样本、操作者和权限具备后，先不提示故障，给操作者的任务只有：「找出论文中解释公式的一段话，标记证据，写下适用条件，和另一篇方法对照，在图上连出关系，再回到原文核实并完成本夹工作。」再按 [V08l](../../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景) 用一次连续操作核对双栏原文、公式笔记、调卡连线、回查、定稿后手动重选异夹和重启结果。不能用分段通过的记录拼成完整验收。按 V08h–V08k 复放各项验收和已知失败样例，V08m 采用 RW6.6 的同版结果；影响输入或保存的改动须先复验受影响路径。
- [ ] **真实桌面与自动化分开。** 常规自动化仍在私有显示串行运行，不在工作桌面跑测试套件。另获授权后，优先由用户亲手走查或提供局部录屏；需要代理前台操作时，先核平台能力、权限、样本与隔离范围，约定时长、停止方式，提前告知并集中完成。只使用独立试用环境，不操作真实库；用户接管或焦点不明即停。不得后台持续录制、覆盖日用剪贴板或默认共享整屏给外部服务。无此权限标明未验。
- [ ] 独立核 V08b 整窗裁切、黑块与空白，V08c 首次开图和连续返回，V08d、V08g 卡位、锚点和线路。保持相同文献、卡数、缩放和布局，比较实字、可操作时刻与最慢一次。用户桌面与私有显示结果分列；首次密集图慢和反复切回慢分别取证，只对已定位的问题另立修复范围。
- [ ] 按[总计划 Task 9](2026-12-14-folder-workflow.md#task-9-8-l8同版验收与发布限制)在同一终态串行完成 `verify`、常规真窗、W2–W8 与实际专项。下例为两项局部验证，沿用该节 `run_logged`。先核资源空闲和本轮日志目录，核实际题名、非零执行数、原码与失败位置；只跑对应范围，未执行不计通过。

```bash
run_logged rw-selection npm test -- tests/unit/renderer/selection-drag-gaps.test.ts tests/unit/renderer/selection-b1-a3-formula.test.ts tests/unit/renderer/selection-b1-a5-superscript.test.ts
run_logged rw-finalize npm test -- tests/unit/renderer/toolbar-finalize-routing.test.tsx tests/unit/renderer/paper-move-gate.test.ts tests/unit/renderer/w7-snapshot-gate-regular.test.tsx
```

- [ ] 证据按「平台和版本、样本及权限、起止动作、预期文字与禁止出现的内容、实际结果、第一处偏差、数据和历史、结论」记录在仓外。区分未测、未复现、失败和通过。自动化、真实手势、WPS 对照、Linux 桌面、Windows、macOS、真实输入法、正式包和远端 CI 各自给结论。未通过项不能被其他平台抵消；验收、提交、推送与发布分别核权。

### 后续独立工作

| 方向 | 进入条件与第一项可验收成果 |
| --- | --- |
| 已有数据的安全与恢复 | 按[独立备份](2026-12-14-folder-workflow.md#backup-独立完整备份与恢复r31)先定义恢复点，在隔离目录断网还原正文、附件与关系。可独立规划，不以同步代替备份。 |
| 多设备与课题组 | 复用[同步专项](2026-12-14-folder-workflow.md#task-10-9-sync远端同步的独立规划r26r30)，先验证单写交接和离线积压。导师只读、共享范围与隐私另立需求，不默认上传。 |
| 文献获取与研究辅助 | 以下是方向建议，并非新增排期：先验证一篇文献从获取、去重到正确入夹；再评估能否让每条分析回指对应引文与人工笔记。人决定笔记观点和图上关系，建议不直接改写成果。外部数据源、模型调用、写作插件与原始实验数据管理分别核需求、安全和授权。 |

本专项不重新设计文献库、图布局或整个编辑器，不引入自动评判论文的服务。重复反馈以可验证的操作和结果归并；已有独立工单的测试设施问题沿原工单处理，不转成产品改造前提。
