# 架构（architecture）

本文按 arc42 六组描述现有实现。模块职责见源文件头部规约，跨模块约束、验证方式
及岗位与流程术语见[不变量](invariants.md)。[文档导航](../README.md#文档导航)
另列产品目标和实施计划；提议中的架构决定不代表已经启用的行为。

## 1. 目标与约束

- **目标**：单人使用的本地学术文献管理 + PDF 阅读标注桌面应用；核心功能离线可用；
  AI 能力经伴随进程由用户手动触发（应用自身零 LLM 出网）。
- **技术栈**：Electron 44 + TypeScript 单语言全栈 + React 18 + better-sqlite3（FTS5）
  + pdfjs-dist v4；零 UI 框架以外的运行时重依赖（运行时依赖 6 个，预算 ≤15）。
- **硬约束**（强制面见宪法与 CI）：
  - 安全禁令：sandbox/contextIsolation 双开、renderer 禁 Node/路径、SQL 全预编译、
    CSP 无 unsafe-eval、出网白名单（详见 docs/security.md）。
  - 分层单向：`ipc → services → repos → db`；`renderer → window.api → ipc`。
  - 契约冻结：跨进程类型单源 `src/shared/`；测试/契约/迁移/配置变更须在提交说明申报（原 sha256 锁已退役）。

## 2. 系统边界与方案策略

```mermaid
flowchart TB
  subgraph R["Renderer 进程（沙箱 · 无 Node · CSP 封边）"]
    direction TB
    UI["React SPA<br/>features: library · reader · notes · tags · settings<br/>lineage 发展脉络 · workspaces 课题 · ai"]
    WA["window.api / apiEvents<br/>（contextBridge 白名单桥，逐通道生成）"]
    UI --> WA
  end

  subgraph M["Main 进程（Node 24 · 单实例锁）"]
    direction TB
    REG["ipc/register.ts<br/>zod strict 校验 → Result 信封"]
    SVC["services/<br/>业务用例 · 事务编排"]
    REPO["repos/<br/>db.prepare 参数绑定"]
    DB[("SQLite<br/>WAL + FK + FTS5 触发器同步")]
    PROTO["app-file:// 协议<br/>paperId → file_ref → 前缀校验"]
    FSTORE["file-store<br/>sha256 去重 · 受管目录 · .trash 隔离"]
    HTTP["http-client<br/>白名单 · redirect:error · 20MB 上限"]
  end

  subgraph E["外部（网络全部仅手动触发）"]
    CR["CrossRef"]:::ext
    OA["OpenAlex"]:::ext
    AX["arXiv"]:::ext
    DLG["系统对话框（选 PDF / 保存）"]
    BRW["系统浏览器（openExternalGuarded）"]
    ZC["zcode 伴随进程（tools/ai-sensor CLI——用户启动，应用永不 spawn，INV-21）"]:::ext
  end

  WA == "invoke(channel, req)" ==> REG
  REG --> SVC --> REPO --> DB
  SVC --> FSTORE
  SVC --> HTTP -.-> CR & OA & AX
  SVC == "webContents.send(事件推送)" ==> WA
  UI -- "app-file://paperId（无路径）" --> PROTO --> FSTORE
  M -.-> DLG & BRW
  SVC -.->|"userData/ai-sensor/ 文件协议（ADR-0015/INV-26）"| ZC
  classDef ext fill:#eee,stroke:#999,stroke-dasharray: 5 5
```

关键方案策略（决策全文见 §5 ADR 索引）：

- **结构化记录以 SQLite 为真源**：文献/笔记/标注/脉络等结构化业务数据驻
  SQLite；PDF/派生图表/设置驻受管文件系统。md 语料与 lineage.json
  为确定性投影导出（幂等、golden 锁定）；快照=带递增序号与随机 nonce 的
  加密信封（canonical 序列化仅在固定输入下字节确定，非幂等重放）。
- **课题隔离=库级分目录**（ADR-0018）：每课题一库一文件仓，切换=关旧库重建热换。
- **统一课题历史是唯一生产后端**：常规启动与打包均装配 main 权威历史、
  reader/lineage 适配器和文件夹定稿；不存在 `off`、reader-only 或隔离构建回退
  （ADR-0034）。文件名与测试入口中的 isolation/rollout 不构成运行选档。
- **保存与退出**：编辑期间保留内存草稿，退出或关闭一律握手并先保存（ADR-0026）。
  队列排空不能掩盖未决或失败修改。异常退出后只以已提交数据为准（ADR-0027）。
- **folder↔graph 一一对应=结构性投影**：图身份≡lineage_nodes.folder_id，
  无独立 graphs 表（ADR-0025）。

## 3. 模块结构与关键运行流程

### 3.1 进程与分层

```
Renderer (React SPA, sandbox, 无 Node)
   │ 只经 window.api（preload contextBridge 白名单）
Main (Node)
   ipc/ 薄分发 ──→ services/ 业务用例 ──→ repos/ 数据访问 ──→ db/ (SQLite)
   workspace-layout（数据目录解析）+ data-layer.container（可重建 facade，switch 热换）
   file-store 受管文件   app-file:// 协议   http-client（host 白名单）
shared/ = 两进程共同 import 的唯一契约（类型 + zod 同源，冻结）
```

依赖规则（ESLint + check-quality 双重强制）：

- `renderer → shared`；`renderer ↛ main/preload/electron/node`（glob 含裸目录形式）
- `main → shared`；main 内 `ipc → services → repos → db` 禁跨层：ipc 禁 import repos/db；
  services 禁 import connection/migrations 与 main/ipc；**db 禁反向 import services/ipc
  及一切上层**。方向性规则由 check-quality 按解析后绝对路径强制（ESLint glob
  分不清 `shared/ipc` 契约与 `main/ipc` 层）
- renderer 内 features 域之间禁止互相 import（共享下沉 `renderer/shared`），
  由 check-quality 扫描

应用壳与窗口（main 侧 `windows/` + `bootstrap.ts`）：

- 窗口 bounds 持久化+屏幕夹取（`window-state.ts`）；单实例锁
  （requestSingleInstanceLock）。
- 受控 main 选择（F-TESTSYS-01 T3，仅 Linux 测试链路）：入口在**首次锁前**组装
  资格判定（`controlled-fatal.ts` prepareControlledMain——先平台/打包/显式请求
  判定再读文件；normal=普通用户零行为变化）：requested 且有效才绑定 userData
  （setPath+核对实际路径）、装 fatal 出口（uncaughtException 同步终态
  terminal.json＋fd2＋非零退出；armed.json 三字段身份发布）与对话框策略出口
  （`native-dialog-policy.ts`——受控零原生下探：open/save/非 quit message 消费
  attempt 有界 FIFO 安排（dialog-script.jsonl，未安排/错 kind/重复消费/非法
  脚本/写证失败=violation 独立落盘并抛错），quit 两档 auto/FIFO，errorBox 记
  violation 禁下探；到达边界计数落盘，委托原生出口次数恒 0）；两类前置失败
  分态：资格硬拒（凭据/登记/绑定不符）＝不注册、不申请锁、不触框，仅同步
  stderr＋非零退出；armed 出版失败＝**已注册** uncaughtException 之后发生，
  不再继续申请锁、不触框，落独立 precondition/armed-unpublished 前置终态
  （terminal.json）＋同步 stderr＋非零退出。
  bootstrap 经 `ControlledMainBinding` 取已绑定目录（不再从 env 覆盖、不做旧
  目录迁移），同一出口实例贯穿 dialogs 打桩与 quit 确认；受控 bootstrap 失败
  走 `bootstrap-failed` 终态不弹原生框。只读验证器单源=`controlled-identity.ts`
  （迁自 tests/utils/g0-identity.ts——旧路径仅 re-export）。Windows/打包/裸启
  不装任何受控接缝（平台分流=入口契约，见 tests/utils/e2e-launch.ts 与
  playwright.config.ts 的 Linux-only tsconfig 映射）。
- 启动主题注入链（两主题 light/sepia——B1 暗色退役）：main 同步读 settings
  （读侧迁移退役档 dark/system→light）附 theme query →
  `src/renderer/public/theme-boot.js` 首帧写 dataset.theme（仅合法两值；FOUC
  兜底）→ App effect=运行时单点（两者值一致，载入在途窗不回退——INV-71）。

### 3.2 契约机制（防漂移核心）

```mermaid
flowchart TB
  SRC["API_SURFACE（api-surface.ts，受锁）<br/>channel + Req + Res 一条记录一通道"]
  SRC -->|"infer 推导 z.input"| PA["PreloadApi 类型<br/>preload buildApi() 运行时生成"]
  SRC -->|"infer 推导 z.output"| AH["ApiHandlers 类型<br/>漏/多通道 = 编译错误"]
  SRC -->|"遍历注册"| RG["register.ts<br/>Req safeParse → service → Result"]
  SRC --> EV["EVENT_CHANNELS<br/>单向事件"]
  T1["tests/contracts/api-surface.test.ts<br/>通道唯一/命名/strict"]
  T2["tests/contracts/preload-surface.test.ts<br/>运行时暴露面逐域逐方法对账"]
  SRC -.-> T1 & T2
  PA -.-> T2
```

- `src/shared/ipc/api-surface.ts` 是 IPC 的**单一接线表**：通道名 + Req/Res zod schema。
- preload 按表生成桥（**CJS `.cjs` 输出**——沙箱渲染器不支持 ESM preload；zod 打进
  bundle）；事件桥形状 `PreloadEvents` 与全局声明 `env.d.ts` 同源，禁止两处手写。
- 所有响应 = `{ok:true,data} | {ok:false,error:{code,message}}`；`AppErrorCode`
  封闭枚举；错误可带可选 `reason`（结构化透传，首用=GHOST_FOLDER 询问）。
- CSP 单源：策略只在 `src/main/security/csp.ts`，构建期注入 index.html meta
  （生产 file:// 下 meta 是实际防线），源码 html 禁止手写。
- 契约文件（src/shared、测试、migrations、CI）变更须在提交说明中申报理由。
- 通道名→HTTP 路由天然映射（未来适配层命名约束）：api-surface 通道名
  「域/方法」天然映射 `/api/域/方法`——未来服务端或插件入站接口必须沿用
  同一命名（接线表即路由表；当前无 HTTP 服务，此为预留命名约束）。

### 3.3 数据模型（单迁移基线）

迁移链=基线单件 `026_baseline.sql`（ADR-0030）＋追加 `027`（lineTypeNames
共享键→folder 键数据迁移——B4 D2）与 `028`（deletion_log 七触发器守卫同名
重建）：新库 user_version 直达 28；旧链升级舞步唯一消费者已随批清除；
「迁移不可修改」例外与授权链见 migrate.ts 头注与 ADR-0030。实测基线：
**22 表 + 4 个 FTS5 虚表 + 16 索引 + 59 触发器**（028 为同名重建，计数不变）。

| 域 | 表 |
| --- | --- |
| 文献库 | papers（21 列：folder_id NOT NULL 归属、is_starred 星标、cited_by 缓存三列、impact_factor）、collections（=文件夹，主图 `__main__` 禁删）、tags/paper_tags（域化标签：UNIQUE(folder_id,name)+挂接域守卫触发器+限额 20/6） |
| 阅读与笔记 | annotations（kind 三值 highlight/underline/note；定位器=W3C Web Annotation 思路 quote/prefix/suffix+startOffset/endOffset+rects/sortKey）、notes（paperId 1:1 全文笔记；title 死置空串）、ai_notes（AI 评估笔记，独立表） |
| 发展脉络 | lineage_nodes（paper_id 可空全局部分唯一——可空仅为遗留 DDL 兼容，应用层节点唯一来源=文献入库与移动两路（INV-NEW-1）；x/y/year/month/slot；core_idea/tags=留库死置列不入 DTO）、lineage_edges（UNIQUE(from_node,to_node)；dashed/color/via 视觉线型；from_anchor/to_anchor 钉定锚；kind/sub=留库死置列）、lineage_graph_meta（folder 级 KV：lineTypeNames per-folder 键 `lineTypeNames:<folderId>`——027 迁移，B4 D2）、floating_notes（画布悬浮笔记，无 paper_id） |
| AI 域 | ai_sessions/ai_messages/ai_tasks/ai_task_audit（任务系统）、ai_memory（跨会话记忆）、change_epochs（前缀缓存失效 epoch） |
| 治理与派生 | app_meta（库级身份 KV：owner uuid+设备 token）、deletion_events/deletion_log_guard（删除落账+防复活）、figure_jobs/paper_figures（图表提取派生资产，PNG-only） |

- FTS5 四虚表（papers/notes/annotations/ai_memory）全部 external content + 触发器同步
  （trigram，ADR-0003）。
- 标签唯一源=文献库域（tags+paper_tags）；脉络卡标签行=graph 读面伴生查表。
- pubNo=库级派生不落库（papers.queries PUBNO_ORDER 窗口，过滤不改编号）。
- 迁移只追加受锁；fkOff 重建模式守卫见 INV-123。

### 3.4 关键运行流程

导入全链（路径只存在于 main 侧；事务保证文献+挂接原子）：

```mermaid
sequenceDiagram
  autonumber
  participant UI as renderer ImportDropZone
  participant P as preload
  participant I as ipc/import_
  participant S as import.service
  participant F as file-store
  participant R as papers.repo
  participant D as SQLite

  UI->>P: api.import_.fromDialog({})
  P->>I: invoke("import/from-dialog")
  I->>I: Req zod strict 校验
  I->>S: importFiles(dialog.pickPdfFiles())
  S->>F: storePdfFromPath(path)
  F-->>S: {fileRef, sha256} / DUPLICATE_FILE
  S->>S: extractPdfMeta（标题/DOI/arXiv）+ 落夹建节点单跳
  S->>R: repos.withTransaction(insert + attach)（原子）
  R->>D: db.prepare 参数绑定
  S-->>P: 进度事件推送
  S-->>UI: ImportResult {imported, duplicates, failed}
```

阅读与标注锚定链（renderer 全程无文件路径；窗口尺寸变化=纯函数重算）：

```mermaid
flowchart TB
  A["双击文献 library.openPaper<br/>（open-paper-bus 事件+闩锁）"] --> B["api.reader.open(paperId)"]
  B --> C["reader.service<br/>fileUrl/fileName 组装 + lastReadPage"]
  C --> D["fileUrl = app-file://paperId"]
  D --> E["PdfDocProvider（pdfjs-dist import 白名单五文件之一——INV-16：<br/>静态三件+动态两件）worker ?url；DPR/取消队列"]
  E --> F["TextLayer（--scale-factor 必设）"]
  F --> G["SelectionLayer<br/>划选 → 工具条 → selectionToAnchor 三元组<br/>（锚根=选区所在页盒内 .textLayer；重锚用同一页根）"]
  G --> H["annotation-anchor<br/>quote+prefix+suffix / start-end / rects 三重定位"]
  H --> I["AnnotationLayer<br/>重锚三层编排：项几何 verifyQuoteItem 主链→DOM→存量回退"]
  H --> J["持久化：annotations.repo"]
```

划选链上的文本分区与钳制（[F-SELBLK-01]）：`selection-block-layout` 纯函数
把文本层行盒三级分割成块表（全局水平带净空/字号簇双规则 → 带内竖栏沿既有
栏检测 → 栏内段块同规则；跨缝行/竖排行聚为伪块），拖选会话锚定 mousedown
所在块、跨块越界投影回锚块——单栏页同样生效，页眉/页脚/段块净空不再被误卷。
块分割与授权合同=INV-178；栏几何、闪烁/签名合同沿 INV-142/58 零改。

`ReaderToolbarCommands` 在目录开关与翻页组之间显示「保存本篇」、撤销和重做。
工具栏单排横滚，按钮阻止 Space 冒泡但保留原生激活。只有保存本篇和阅读器 Ctrl+S 经
`finalizeActiveTab` 处理当前篇。上方的[文件夹定稿](#图正向写与文件夹定稿)是独立操作，
不绑定阅读器 Ctrl+S。撤销和重做不从当前篇的局部栈选目标。
`useActiveTabCommandState` 订阅 `reader-command-state` 按篇发布的版本号，订阅时立即
刷新以覆盖首帧写入，再读 reader、notes 的活动篇、PDF、写入与未确认状态。订阅不复制
业务状态。呈现层读取冻结状态，命令入口仍保留内部收口豁免。普通写在途只显示保存中，
不阻止用户主动保存（INV-106、194）。收口挂载稿后，`flushNotesForTab` 复用
`notes.flushNow`，等待篇链结束并核对结果。灰点只读该篇 `unfinalized`，自动保存、
换篇和切换视图均不清除；主动确认只覆盖本次修订。

`requestCloseTab` 先处理本篇挂载稿、总评和篇链。重复关闭返回同一个 Promise。
批注和总评分开报告写入结果。明确失败时显示原因，结果不明时提示重试以核实原请求；
两者均留页保稿。关页收口已闭合文本单元。`useAnnotationDraft` 在失焦时读取目标篇的
关页状态和控制器的保存状态。仅当本篇关页处于 `error` 且总评处于 `failed` 时，
总评失焦不重试写入。用户选择重试后回到 `flushing`，选择留下后恢复普通失焦保存。
批注仍按原流程结束编辑会话（INV-50）。

写入已确认后，若本篇尚有未主动确认的修改，提醒关闭会结束本次打开的撤销、重做。
取消不移除标签或历史，主动确认且没有新编辑则不再询问。
`TabBar` 在关闭许可回调中移除标签，再按原实例提交关页边界。关闭活动篇时先将
活动项置空，再从原位置向右、向左分别由近到远核实同夹候选。没有可用同夹篇就回
当前夹文献库，不临时激活异夹标签。关闭后台篇不改活动项；等待时已离页或另选目标，
旧回包不再切页。

批注编辑器卸载后，正文留在草稿注册表，`annotation-draft-retry` 以
`{paperId, annotationId, draftId}` 记录失败身份（F-CLOSERETRY-01）。`draftId`
只对应一次挂载。主动保存固定本篇起步时已有正文的失败身份。明确写入失败可重试；
两次传输均无结果时，只能先用原请求号和冻结载荷核实。已提交则按原号取回结算单元，
未达且已登记取消才可提交当前稿。核实后仍有新修订时，旧回执不能代替新稿的确认。
核不清就保留原请求、正文和灰点；另一条批注的成功不改变该结果。已成功且无正文的
旧身份不阻断保存。首次关闭只呈报离体错误，用户选择重试后重新取本篇身份快照。

两条路径均复用 `dispatchCommentSave`，不套第二层篇链；同一身份本轮至多消费一次，
在途共享，结束时整篇复查。在离体交接、IPC 前与回显前三次核对课题、实例、目标、
墓碑、写代际与文本代际。失效身份不得重放，只能按原号核销未确认的请求（ADR-0034
决策 12）。关闭编排提供实例与目标在场的事实，重试模块不反向引用 `reader.store`。
重挂用新身份，`closeOne` 和 `closeAll` 按原实例释放。

#### 统一课题历史与 reader 写入

常规构建唯一启用统一课题历史。`src/main/composition/topic-history-assembly.ts`
无条件装配 main 协调器、reader/lineage 适配器、删除清除端口和 IPC；装配缺件
直接失败，不降回旧后端。main 协调器唯一持有权威 past/future、版本、课题代际、
请求账本和连续确认水位；renderer 经 `src/renderer/shared/history` 的命令端口与
单调投影访问，不另建可写课题栈。决策与领域载荷见 ADR-0034。

`topic-history/start` 只读返回会话、快照和已连续确认的末号 H。renderer 首次绑定从 H+1
取号，本地确认起点为 H；不得按历史版本或栈深推号，不得越过未确认缺口。已观察终态按
连续前缀确认。课题换代使旧代请求失去核账资格，不把内存账本持久化为跨重启待办。

正向历史写、撤销、重做与局部文本和解在接纳时从 `library.store` 取得已核实的活动范围，
与原实例一起固定在请求中。来源未核实不取新号。同号只核对原件并返回原结果，不按当前夹
改签。新号登记后，协调器用 `active-folder-scope.ts` 的 `requireCurrent` 检查课题、会话代、
夹和切夹序号。`folder-history-scope.ts` 按文献实夹或图归属核对两侧历史和可恢复的重挂资格，
不把请求自身在途当成拒因。正逆向命令在领域等待前后和写事务内复核，提交前再核实际结算
及替换单元。和解在命令队列内核对原件、目标与实例，需要判读端态时在事务内比对库行和回执，
读事务成功返回后才允许改动历史（INV-207）。这些检查不替代普通写、结构操作或显式定稿的检查。

课题撤销取 `past` 尾，重做取 `future` 头。两侧有效单元合计受
`TOPIC_HISTORY_CAPACITY` 限制（INV-202）。`HISTORY_DEPTH_MAX` 及按领域选择
`redoOrder` 属于局部或低层历史，不能用图侧旧重做栈的尾部解释课题重做。
命令在入链、准备和实际执行时核对栈顶、权威代际与领域门；事务成功才结算并发布，
拒绝、失败或过期未派发不移栈。批注和总评正向写绑定来源标签实例。批注正文保存时，
main 在事务内核对课题、篇和标注身份，只替换当前行的正文，撤销前值取事务实读行；
同值 `no_change` 不写库、不造历史项。删除和逆向写仍按严格前值校验，重建时按新实体
身份同步改指。栈顶依赖的标注尚有未核实的正文请求时，不执行该顶，也不跳到更早的
操作。普通回显只认领本次物理写对应的连续单元，旧回执不得覆盖等待期的新输入。

总评和批注在输入框内撤销或重做时，宿主先返回物理写结果。已有历史关联且实际
派出和解时，回执另带本次和解的完成信号。`reader-text-run.ts` 在原篇写链中等待
它完成，下一笔写不能越过前一笔的版本重试和关联回填。连续按键仍可入队；无关联
时不额外等待。和解失败不把已落库的正文报成写入失败（INV-23）。

folders/lineage 结构变化先推进权威代际，再按需重读已打开篇。结构和解不清
历史；旧命令由栈顶、版本、条件写和代际门裁决。逆向必须匹配当前方向的
expectedUnitId 与 expectedHistoryVersion，且不命中已删实体或已截止实例；
不匹配即拒绝，零业务 SQL、栈不动、不跳项，生产路径没有“丢弃当前栈顶”出口。
正式删除与实例边界只经 §3.4 的生命周期清除移除完整单元。

标注的普通新增、更新、删除和总评的 `notes.save` 必须提供写前条件 `expected`。
省略或格式错误时，IPC 返回 `INVALID_REQUEST`；直接调用服务也会在写库前拒绝。
主进程在同一事务内核对课题、文献、目标身份和端态，再执行写入。`row: null`
明确要求目标不存在：创建时可据此新增；普通删除标注时若确实缺行，仍返回成功。
总评只提供 `notes.get` 和 `notes.save`。清空正文或撤销首次写入保留原记录，
以便重做仍能核对原行。删除文献仍级联清理总评。

总评与批注权威读取按篇登记状态：读取中或失败时保留输入、草稿和冲突，自动写
与显式保存不得绕过该门。已有冲突只能在显式定稿中沿冻结基线处理；权威缺行
只清普通写基线，历史单元保留原端态。权威读取优先于旧普通读取、计时器和写回执。
普通写进入 IPC 前复核代际。总评保存完成会话绑定和必要的原号核实后，
先复查接纳时的权威代，再判断是否需要提交。
代际已变时不取新号、不写入，保留草稿供用户重试。设置页导入快照前检查 App 聚合
保存状态与阅读器待写；存在未定稿或待写时要求先定稿，再由用户重新发起导入。

#### 图正向写与文件夹定稿

画边、改边、换端、删边、线型与色行名、悬浮笔记增删改、拖放重排和删节点级联
都经统一课题历史提交。renderer 在图写链中冻结手势载荷。main 在同一 SQLite
事务内核对课题、声明的图和实际业务行。`scopeId` 与载荷中的 `folderId` 一致，
只能说明请求自洽。主进程还要核实文件夹存在，按 INV-94 核对受影响实体的归属，
再判断是否同值或执行写入。归属不符时拒绝整个命令，不写业务行，不改变历史。

主进程核对预期端态和受影响的完整集合后，原子提交多实体变更，生成正向和逆向
端态。合法同值命令返回 `no_change`，不写库。精确恢复保留约定的实体 id、用户字段
和恢复时戳。回显须通过同图、同会话、结构代和定稿边界检查，不能用旧载荷覆盖
较新输入或权威重读。

每张图的 `lineage-topic-forward` 是正向命令唯一 owner，原请求只留原图命令槽，
不复制进普通 Q、恢复载荷或第二份全局账本。会话以 `forwardWrite` 投影
null/pending/unknown/unsent/rollback/conflict/reload，并区分 create/text/
structure。接纳后先保护本笔；同笔 idle 续写、输入法组词和已落位拖放保留，
未决或失败时禁止同图无关新编辑，逆向 unknown 同样阻止新正向写。甲笔记交接
到乙笔记时先等待甲的真实结果，只有成功且图、代际、epoch 和用户意图仍有效
才打开乙。

正向传输结果未知时只能显式“重试原操作”；逆向结果未知时只能重按原方向。
两者都沿用原请求号、载荷和来源身份，可能首次执行。普通排空、反向按键和退出握手
不能代发请求。确认提交时若结构代已变，拒绝旧回显并重新读取原图；提交前的重读不能
证明最终图态。已确认回滚后的
显式重试才使用新请求号并保留原业务基线。条件冲突不得 upsert 或静默覆盖；
文字与创建失败保留可复制草稿，已知失败可经确认放弃并重读，未知结果不能放弃。
结构明确失败后经 keyed reconcile 恢复权威图态，重读失败保留“重新读取”，不得
永久保留乐观结果，也不得在恢复后偷偷补做删除。新建空笔记仍是独立实体并保留
两步撤销；创建成功前不开放正文，失败留在原位置且不自动抢焦。

保存本篇只结束本篇的批注合并、清本篇局部重做和相符修订的 U，保留撤销。
保存动作本身不清课题历史两侧；提交新修改仍按既有规则使重做失效。单图收口
只处理本图。文献库、阅读器和脉络图的「定稿当前文件夹」及图页 Ctrl+S 都经
`requestFolderFinalize` 调用 `runTopicGlobalFinalize`。图页三种模式和悬浮笔记框内同样生效。
范围未核实、正在换夹、组词、退出或定稿时不另起命令。普通写在途不禁用定稿。
定稿前固定来源、篇实例、图会话、修订以及在途结果；执行中暂停新编辑，已接收的输入仍由
原写链处理。悬浮草稿随原图交接。各篇分别等待批注和总评结果，全部结束后再查一次全局
离体稿，避免先完成的篇误报另一篇在途稿失败。旁夹只读标签和存量图不参与清理。
本轮失败、修订变化、实际未决工作或无法核实归属时不定稿，保留已提交的修改和未完成的稿。

`finalize-folder` 只带原来源和预期历史版本，不含切换目标。主进程在接纳和队列执行时
用 `requireCurrent` 核实来源，执行时复用 `assertStackOwnership` 检查两侧和可恢复的重挂
资格。会话、版本、连续确认末号 N−1、其他请求和故障检查通过且来源独占时，才同步清两侧、
结束重挂资格、递增一次版本并发布，不重写业务行。渲染端核对原号、提交版本、权威投影和
本地连续确认，成功后只清原夹实例和修订仍相符的 U；重新选夹不能沿用旧夹的定稿结果。
定稿边界后的迟到业务回执按当前权威行判读：行在则回显当前整行，确定缺席则
不复活；回显未确认时保留原封口向量，沿同代原请求核账，不重新捕获或换号。

#### 历史生命周期清除与实例边界

历史单元可携带 `entityDeps` 与 `sourceInstance`，可信值由 main 在事务内按实读
行和实际回显身份重建；renderer 声明不作清除判据。协调器的
`evict(generation, cause)` 是唯一清除口，只有 `delete-entities` 与
`expire-scope` 两类授权原因。选顶、领域 admit 前后和最外层事务结算面共用
同一匹配器，命中已删实体或截止实例即终态拒绝并回滚本次业务写；不清请求账本、
已提交终态或确认水位。实际栈或重挂资格变化才推进版本并发布
`topic-history/evicted`，renderer 只接受同代较新快照。

papers/folders 删除在每库组合根绑定 `history-delete-footprint.repo.ts`。删除事务
在第一条 DELETE 前实读并冻结实体键，最外层事务成功返回后同步 evict，早于文件
清理、结构通知和 IPC 回执；未找到、守卫拒绝或事务失败不登记清除。删除键在
本 main 代际永久拒绝复活相关历史单元，finalize 不解禁，换代随会话废弃。
evict 或发布一致性异常置 historyFault 终态锁，阻止新的受影响历史写，但已提交
账本仍可按同号核账；已完成的业务删除不伪称回滚。

`topic-history/scope-boundary` 只接受阅读器的真关闭请求。原 tab 从 store 移除后，
客户端提交其课题、会话代、篇 id、原实例和边界号。取消、写失败留页、课题切换或
内部回退不提交。主进程按 reader 域、`paper` 键和来源实例清除两侧命中单元及重挂
资格，不登记永久实体键。同篇重开和图历史不受影响。图正向与逆向命令仍携带原图
实例，不存在图替换请求。

同一范围串行交接，不同关闭实例分别记账。传输耗尽后保留原 `boundaryId` 和原载荷，
下次同范围交接先续试，不重跑关页、不置全局锁。主进程按边界号幂等返回已提交结果，
淘汰异常按历史故障处理。权威代际切换后丢弃旧代待确认记录，不跨重启续试。

#### 普通写的来源与目标

`createServices` 在每次装库时将活动范围与本库仓储交给 `folder-write-access.ts`。
它只读主进程已核实的范围，不调用 `resolve` 自动选夹。文献、标注和总评按篇查夹，
挂接标签同时核对篇和标签，图对象按已存实体及连线的新旧端点核实。写前条件、事务和
历史请求仍由各自入口检查。原夹失效时保留悬浮笔记的改存或放弃流程，归属不符不能
按永久冲突丢弃队首。见 [ADR-0036](adr/0036-active-folder-scope.md#写入时核实归属)、INV-208。

增强在出网前核实文献，回写成功或失败结果前再核原范围和篇。手动快照导入读完文件后
复核原范围，不按当前夹拆分卷内数据。

文献库把已核实的当前夹作为单个文件和目录根层文件的导入目标。主进程分别核实来源和
目标夹是否存在，一级子目录仍按目录名归档。选择文件、扫描目录后及每篇写入前都复核
原范围。离开文献库或重新挂载导入组件不解除本次导入的忙态。

逐篇写入时若来源失效，立即停止后续导入。已有文献入库时，主进程仍通知文件夹和图刷新，
为已入库篇建立图表提取任务。失败回执保留原错误码和原因，告知已导入的篇数，以
`IMPORT_PARTIAL` 标明部分入库，不发送正常完成的 `done` 进度。原发起方即使已经离页，
也会显示提示并通知图表提取桥检查待办任务；不自动重试导入。

#### 结构写、快照导入与文献移动

菜单与拖放通过 `paper-move.movePaperToFolder` 发起移动。先查该篇的阅读器标签：
只要标签仍在，就提示先关闭。切到另一篇、保存或定稿都不代替关闭。真正关闭后须重新发起，
不自动移动。

标签已关闭的移动与快照导入共用 `structural-write-gate.ts`：核夹中、切夹待回执或核实
出错时拒绝。既有退出脏、两域 U、打开篇 laneDepth 未落定，或 `topicSwitchGateVerdict()`
未通过时同步阻断。导入被拦时不打开文件对话框、不调用 import；移动被拦时不发移动 IPC、
不重载列表、不改选。两者都不自动定稿或重试。移动还由主进程独立检查 `lineagePending`
（INV-91）和原篇归属，目标夹可以不同。

导入期间不另设全库互斥门，正确性由同进程 SQLite 事务、事务内端态裁决和
INV-132 防复活承担。applied 且非 noop 的导入在提交后依次广播
folders.changed→lineage.changed；noop 不广播。导入不增减课题历史单元、不换
课题代或定稿边界。逆向意图冻结 reader/图结构代，派发前过期则取消原请求号，
提交后过期只跳过旧 UI 回显，不重发 SQL；权威顶或版本不符仍按拒绝处理，不移栈、
不跳项。删除登记与快照防复活同时生效，不能借导入重建已清除实体的历史。

元数据增强与该篇的手动编辑互斥。编辑窗打开时不能发起增强；增强未结束时不能重复发起或打开该篇编辑窗。限制按文献生效，不因切篇、详情面板重挂或导出结束而解除。增强成功或失败后才释放。

library.updateMeta 提交后双播（F-STRUCTGATE-01 ②）：非空补丁在事务内先实读
papers 行，P=论文可写七列差集（`library-meta-diff` 单源）、N=已有节点年月实变
组键；仅 (P∨N)∧提交成功在回执前依次双播 folders.changed→lineage.changed——空
补丁、同值无差异、拒绝与失败零写零广播（通知在事务/finally 之外）。渲染收口：
抽屉面板沿 catalog 既有失效沿计数 bump reloadKey 重读权威详情（不订
lineage.changed、不绑 library.load）；同篇编辑窗以开窗基线承载弹窗身份/表单初值/保存 diff，抽屉恒显最新权威详情，关闭、保存、换篇与清选释放基线（INV-187）。

W10 数据单源投影（F-UNDOHIST-02）：星标跨页与元数据展示一致均为「即时改动＋
投影失效重读」，提交面不变，不参加文件夹定稿与统一撤销（2026-11-29 产品裁决），
零业务历史记录。星标：renderer 内 `paper-star-write` 单源结算两入口的星标意图
（冻结课题+paperId+意图修订、每手势一次同步派发、旧意图结论不落值、需核实时经
library.detail 读 isStarred），并按本窗按键通知两个接收面——库行/菜单经
`library-star-projection` 只合并命中键（不在结果中新建行、不整表重载），图卡/
侧板经 `lineage-star-projection` 对既有 entry 相符 paperId/nodeId 只更新
isStarred（图读交付只合并碰撞星标字段、经原 writeback 准入；零结构双播）。已
挂载侧板重读：全文笔记经已确认写回显的行级差判据发按篇失效后重用 notes.get；
片段经 reader 回显只读比较投影发按篇失效后重用 listAnnotations。图侧论文信息：
结构桥 folders.changed 到达时 paperInfoStore 对已缓存键失效重读（F-only 只读
口）；引用预览 DrCitation 仅挂载期间消费同一事件重读；元数据编辑窗开窗基线语义沿承。

#### 首次加载课题清单、课题切换与全局历史命令

启动或重载时先显示窗口外壳。`workspace.store` 只采纳最近一次清单请求的结果。
清单首次加载成功前，侧栏全部禁用；失败可重试。清单就绪后，`App` 通过
`workspaces.folderContext` 的 `resolve` 核实实际装配的课题和当前夹，再向阅读器历史
提供课题 ID，挂载业务页面、跨页导航和课题历史快捷键。核夹失败时显示原因，允许重试
或进入课题管理重新选库。窗控、退出和后台任务不等待首屏。已有清单的刷新失败不卸载
页面或丢弃输入。引导态按 INV-87 判定。

`active-folder-scope.ts` 只在主进程内按课题记忆成功进入的文件夹 ID。页面重载、
同次运行切回课题都重新查库；没有记忆或原夹已删除时，核实 `__main__` 所指的真实夹。
完整退出后不恢复记忆。查询异常不是删除证明。`select` 比较实际课题、会话代、
来源夹和切夹序号，再查目标夹；带篇时还查实际归属。详见
[ADR-0036 的已采纳部分](adr/0036-active-folder-scope.md#主进程决定当前文件夹)和 INV-204。

`folder-navigation.ts` 串行处理选夹、进图、回库、打开文献、切换旧标签与定位。
请求只说明目标，不能在核实前广播、激活标签或公开目标正文。普通连续选择保留最新
意图；已受理的选择按主进程实际结果结算，不显示中间夹。回执不明只核实现值，不重发。
离页、退出冻结或切库取消未发动作。`library.store` 同时公布当前夹、普通查询和定位；
图页只同步已核范围，不预载其他图。删夹、目录失效和原夹消失后的处置只触发重核。

普通列表只查当前夹。加载中或失败后，旧行、详情和拖放不能继续操作。课题卡显示
整课题篇数，文件夹行显示该夹篇数；引导态总数探针和删除预检不是普通查询。

`FilterBar` 的搜索框默认查当前夹。切到「课题检索」时，`library.store` 另存输入、排序、
年份、分页位置和选中篇，不带夹内标签。`TopicSearchResults` 仅向 `library.list` 提交
去掉首尾空白后的非空词，按返回的总数分页。检索沿用标题和作者匹配，至少三个字符时
还匹配摘要。结果只显示定位信息，所属夹名来自共享目录。普通详情隐藏并保留原输入，
不接收检索结果。清空或退出检索恢复普通列表和原选择，详见 INV-209。

三个业务视图共用 `ViewHost` 上沿的 `WorkspaceBar`，路径只读，按当前课题与已核实的
`ctx.folderId` 查目录名，不跟随检索选中项。引导态、课题管理和设置不显示该栏。
文献库在栏中提供历史和定稿；阅读器在栏中定稿，有文档时在原工具排操作历史，
空页、加载和失败时由上沿补足历史入口。图页沿用原工具排的历史和定稿位置。
按钮在悬停、聚焦时显示名称和本页有效的快捷键。原选图、课题管理、模式入口保留。

`useWorkspaceStatus` 分开显示当前夹的本地写入和定稿状态。`useFolderPaperWrites` 按原篇
实例读写入进度，`draft-io-state` 只通知变更，`tabIoIssue` 区分结果待确认和明确失败。
`peekDetachedDraftFailures` 查看离体稿，不清重试资格或接纳新的代际基线。挂载中的失败稿
仍按编辑器自己的状态报告，不能由另一条批注的写成功解除。选区标注、删除和逆向命令
分别查询原实例保留的请求，普通在途与未收到结果分开显示。选区层卸载时释放对应读口。
图侧只读原会话、写队列和悬浮草稿。问题常显来源和处理入口，写入完成不清灰点。
同一篇的详细原因在通知中显示时，工作区只列篇名、状态和处理入口；通知撤下后由原篇行显示原因。
图上的撤销或重做被拒后，离图仍提示原方向、原因和返回原图的入口，不将其当作普通保存重试。

夹状态不沿用旧成功回执，也不用灰点、打开数量或图中已有内容判断。新会话没有工作时无需
定稿；有待处理的写入、实际修改或任一侧历史时显示未定稿。非零版本的双侧空投影若没有
相符封口，按来源和版本只读复核重挂资格，失败可重试。状态显示不能代替离夹时的独立检查。

图页有工作区上沿时，`WorkspaceBar` 只在当前夹已定稿且有成功回执时，用回执全文替代
「已定稿」短标签。新修改使夹状态变化时立即撤下全文，不在工具栏下方增减一行或预留空行，
因此画布和已选控制点不随成功提示移动。其他定稿结果仍在图页工具栏的横向滚动区外独立
显示，与写入告警分开。没有工作区上沿的独立图页由该结果行一并显示成功回执。

双击、回车、右键菜单和检索结果详情中的打开操作都经 `requestOpenPaper` 提交篇和夹，
只在统一导航核准后进入。取消不清选择，就地定稿后须手动重选。
阅读器保留异夹标签标题，不展示其正文。三个视图定稿期间，`useAppNavigation` 在取消
原导航前拒绝切换业务视图和课题，包括进入没有活动篇的阅读器。文献库仍能进入设置，
快照导入在结构写入口单独检查未决定稿。`useFinalizeInputGuard` 只挡新手势，不通过卸载
或强制失焦结束原编辑。
定稿结束后不重放点击。正常切换时，侧栏只恢复当前夹的原活动篇；显式点旧标签时
重新核实归属。加载、定位和历史回显都不能激活过期实例。

同夹换页立即交接原输入，不清历史；组词或无法安全交接时留在原处。跨夹与跨课题共用
`checkDeparture`。`folder-work.ts` 先查已接收的输入、写入和命令。除阅读器和图以外，
还检查增强、导入和库中即时写。标签改名和改色属于同一次保存，批量删除从首笔到末笔
连续登记；星标交错时等原有的结果核实结束。移动、静默删除及确认后的删除等待写回执，
列表重读不算新的写入。`Dialog` 将键盘焦点限制在最上层对话框内，避免确认时选到背后的
文件夹。删除文献在级联确认后仍复核最初的范围和目标篇。

来源操作结束后，通过只读 `workspaces.folderWork` 核实来源及可选目标。
`folder-history-scope.ts` 按实际篇和图逐项核对历史两侧，沿前驱关系核重挂资格，
另查非终态请求。混入异夹工作、来源不明或查询失败时拒绝。同一次同步判定内，
核实范围和历史归属可以共用刚查到的文件夹和文献归属，但每条历史的载荷仍要核对。
异夹 `select` 在交换前重新查库，不沿用 `folderWork` 的结果。排队后、进入事务和
业务写入后的结算各自重新核实（INV-206、INV-207）。

只有没有剩余工作才直接进入。仍有在途、失败稿或结果未知时，提示等待或回原处核实；
有实际修改、历史或可恢复的重做资格时，说明范围与后果并允许取消。导航不自动重试、
不代为定稿，也不保留待切目标。用户[定稿当前文件夹](#图正向写与文件夹定稿)后手动重选。
移动和快照另查结构写凭证；即使历史为空，定稿执行中或结果未核实也不放行。

在课题管理页选择其他课题或提交「创建并切换」后，`App` 在切换完成前拒绝
通过侧栏或跨页事件离开课题管理页，提示正在切换，不保留这次导航请求。
创建课题及随后刷新清单也属于这次操作。切换被拦截、取消、补核留页或失败后，
用户可以重新选择页面；成功时由新页面接手。单独刷新清单、改名不限制离页。

选卡和创建即切均先检查来源夹，再按需确认，调用 `prepareWorkspaceSwitch`。
准备段等待总评、批注、阅读器写链、各图的队列与在途写、已派发的正向写和
悬浮笔记草稿。保存失败、结果未知或待权威重读时留在原课题，保留输入。未定稿
标记和普通历史错误不单独算作待写内容。准备不能重入，也不与定稿并行。准备后再次核实来源夹和确认水位，期间新增的工作仍须处理。

写入完成后还要核对当前页面分配的历史请求是否已连续确认。关闭最后一篇可以
移除历史单元，但不代表对应请求已确认。若只差确认，原页面补发确认并用
`topic-history/start` 核实主进程记录，不重交业务写。此次不发切换请求；
核实成功后提示重新选择目标，已创建的课题可直接选卡。没有欠确认时不增加
通信或点击。核实失败或有未决操作时保留原状态，处置见 ADR-0034 决策 13。

只有 `switch` 成功才由 `afterSwitch` 清理渲染层内存并重载页面。主进程只在
实际装配的课题 ID 改变时更换历史代际。装配失败时旧库可能已关闭，磁盘指针
也可能已指向目标；再选回原课题可以重载页面而不换代。准备或切换失败均不
提前清除历史、草稿或 focusSet。

Ctrl+Z、Ctrl+Shift+Z、Ctrl+Y 由 App 唯一 keymap 派发；输入框保留原生文本
撤销，IME 组词和已消费事件先于 preventDefault 放行，不回退旧域快捷键。
三个视图的 `WorkspaceHistoryButtons` 用 `useTopicToolbarHistory` 取方向状态，
与键面共用 `global-history-surface` 的同一上下文和入场槽。定稿期间不接受新逆写，
只允许并入已接收的命令或按原号核账。命令在第一次 await 前捕获 workspace、reader epoch、起步 tabs 与可见
图身份并同步占槽：同向 running 领取共享执行，同向 unknown 由原域 owner 核账，
反向遇未决安全拒绝，不读新顶、不另发写。新 reader 命令在起步和读顶后分别检查
原标签是否仍可用。`flushing`、`confirm`、`error` 只冻结正在关闭的目标篇；
读顶前已冻结的命令不会因等待时取消关页而恢复执行。各视图工具栏和执行入口都要求
原实例仍在，且与历史记录携带的 `sourceInstance` 一致。lineage 顶要求当前可见
同图同会话，离图或错图零写拒绝。

逆向成功由 main 严格栈顶/版本与生命周期准入共同保证；拒绝时栈不动，不能
借保存或定稿绕过原命令。仅 committed 且非零写的命令触发一次定位：reader 沿
原篇锚点，lineage 沿原图实体，定稿边界后的迟到回执只结算不导航。按钮状态
从同一课题投影、入口在途和域冻结态派生，不持第二份 past/future。

### 3.5 域结构速览

**lineage（发展脉络图，第四视图）**

- 渲染域 `src/renderer/features/lineage/`：
  - 时间线=纵向「年+月」DOM 布局（TimelineYears；`.month-frame>.tl-row>.tl-card`
    砖砌网格；capacity.ts 容量公式纯函数族 N=⌊(W+72)/200⌋/M=⌊(W+72−100)/200⌋/
    奇行相位 100/数组序贪心分行/index↔(row,col) 双射；W=归一化内容盒宽
    readFrameContentWidth 单源；〔F-LANEGRID-01 B4〕月标骑框线布局=FRAME_PAD_
    TOP/BOTTOM 38 上下对称（capacity.ts 五常量单源，CSS 交叉锁防漂移）、
    顶锚解封（自动边首选锚可经帧顶带接驳）；月框 border-box 最小宽 577px+
    配套四约束
    （`.tl-content` min-width calc(577px+140) 边层铺满/空图
    `:not(:has(.month-frame))` 守卫不铺/`.tl-card` flex-shrink:0 不压缩/
    `.timeline` overflow-x:auto 横向滚动）——ADR-0028/INV-169）。
  - 连线层=EdgeOverlay 双层 svg（可见层+命中层 z4）+ `routing/` 纯函数族
    （chain 编排+grid 车道表+allocate 分配器+finalize 终门+occupancy 段级
    占用；六态构线器 direct→h-slip→detour→band→outer-ring 与槽位/残余/
    detour/外圈机制已随 F-LANEGRID-01 车道网格退役删除——ADR-0023/0024
    走线面由 docs/design/2026-11-19_lane-grid-rerouting.md 接替，砖砌网格
    布局面沿承）。全网一张车道网格统一分配所有边（跨月跨年不切换坐标体系，
    网格随布局派生；网格耗尽按边序叠加不扩大图域）；自动路径只含水平与垂直
    段；坐标集封闭=采样电平 ∈ 锚坐标集 ∪ 车道表坐标集（INV-SLOTGRID-02；
    车道表单源=grid.ts buildLaneTable 五族：锚道/间隙道/边侧道/外区带/帧顶
    底带）。任两非豁免平行段间距 ≥8px（LANE_PITCH 单源 grid.ts——INV-112）；
    同道跨距重叠→overlapSpans 段级登记+overlapExempt 豁免或同锚错峰桩区
    消解。障碍集恒=实卡∪月标注∪年份头三源并集（chain.ts allObstacles
    单源；空卡位区非障碍）。自动路径（allocate 搜索段+首末外法线桩）经
    finalize 的 r=6→3→0 最终采样净空门，三档均碰障则
    clearance='blocked'、d=''，可见/命中两层及编辑手柄、警示、虚影均撤销，
    按边提示一次，布局重算自动重试；selected 保留以便净空恢复后手柄回归，
    边数据不删，blocked 无几何元数据节点保留 data-anchors，占用发布跟随
    边数据而非路由成功（INV-79）。overlap 只豁免线-线段级重合
    （overlapSpans 登记），不豁免线-卡相交；manual-override 同过终门
    （R2-C3）：障碍集=第三方卡∪月标注∪年份头（源/目标卡全链豁免——与穿卡
    警示 crossCardSegments 单源语义对齐），碰第三方障碍=blocked 显式态，
    承接旧 via 与重排后非法 via；新 via 写入由提交门 edge-via-commit.ts
    统一拦截（拖顶点/拖段含自动线物化/双击加点/菜单删点与重置走线四口
    单点收敛——非法松手即回弹：零写零撤销单元零 dirty+toast；via=null
    清除免门直写回自动路由）。
  - 交互=use-edge-edit 调线态机+useDrawLine 画线+12 锚吸附
    （钉定锚体系）/ card-drag-grid 拖拽算术落点 /
    drag-autoscroll 四会话统一自动滚动（INV-154）；调线拆件〔F-EDGEDBL-01〕=
    edge-edit-session-model（状态/端口模型）+use-edge-via-gestures（工作折线
    与 via 的双击/顶点/段手势——宿主仍持状态机、坐标 ref、会话解绑/重连）+
    use-edge-hit-gestures（线身双击手势短时凭据）。线身双击责任=同一边一次加点：
    唯一双击分派驻命中 svg 局部事件层（path 不重复分派——首拍零位移物化后第二拍
    换靶落新增顶点柄时 path 级分派不在冒泡路径）；该手势凭据只在首拍来自已选线身
    且提交门接受∧store 实际前进时建立，第二拍（落新增柄或仍落线身）被其消费并采纳
    已提交结果，不再写第二点；非此手势的既有方柄/端柄/SVG 空白/跨边串不转发；真实
    拖动/中断/换图换工具作废凭据；一次手势至多一个编辑单元（INV-80）。
  - 悬浮笔记=LineageFloatingNotes + use-note-open-press 首按手势 +
    use-note-edit-session 编辑会话。新交互要求 edit/select、无活动 IO、无
    forwardWrite/reverseUnknown，且未处于退出冻结或冲突询问中；已打开编辑器在自身 idle
    提交和 IME 组词期间保留，idle 只提交正文不关编辑器，合成期不写中间片段。
    新建先在原位置形成独立空实体，创建写成功且原意图仍有效才开放正文；
    甲→乙交接由 use-note-write-handoff 等待甲的真实结果，失败不打开乙。
    跨图交换前由 `lineage-note-navigation` 比对当前编辑会话与定稿时的首次捕获。
    符合 INV-150 的空行只结束编辑，不产生删除；普通收口若产生新写就留在来源图。
    收口同步撤销编辑身份，图页重绘不能用旧显示值恢复提交权限。
    `lineage-note-draft` 在内存中保留未交接的正文及原图身份。回页时不依赖磁盘
    副本，旧写成功也不清除后续输入（包括清空）。失败后退出编辑态，保留可复制的
    文本；已知失败可显式重试或确认放弃并重读，未知结果只允许核实原操作。
    创建复焦许可只认原创建动作、真实成功 id 和仍有效的会话意图，取消、迟到、
    失败或重试不得冒领新焦点；完整许可与取消矩阵见 INV-201。
  - 会话与写路径：lineage-session-registry 按 folder 持有图态、Q/F、U、focusSet
    和会话代际；lineage-session-lane 串行执行命令，lineage-idle-scheduler 管
    1.5s idle，lineage-session-loader 提供 keyed 单飞读与权威和解，lineage.store
    只是活动会话投影。`shared/models/lineage-edit.ts` 是普通队列动作和草稿快照的
    类型与校验单源。`lineage-io-phase` 按队列和在途任务判断普通 IO，
    离场时还检查草稿。此判据不代表课题命令已解决；`lineage-topic-forward` 另以
    每图命令槽持有原请求和 forwardWrite。
    `lineage-session-closeout` 共用一次排空/和解，但局部 finalize 与全局 closeout
    分清清账权，空 drain 不代替本笔结果。拖拽两态交接、残稿重挂和后台会话都
    按原 folder/sessionGeneration 归属，迟到回执经 writeback admission 准入。
  - 撤销/重做：生产入口统一走 §3.4 的全局课题历史，main 权威栈替代图页私有
    可写栈。图适配器仍复用 `lineage-history-commands` 的可逆端态和 main
    `lineage-history-unit` 精确恢复原语；逆向拒绝不移栈、不跳项，也没有生产
    单顶丢弃出口。删除实体与旧实例单元只能经生命周期 evict 清除。
    `WorkspaceHistoryButtons` 与全局快捷键消费同一命令面，保存重试不等于定稿。
- main 域 `services/lineage/` 提供边守卫单口 upsertEdge 七校验（自环/悬空
  端点/跨图/重复边/成环/via/端点锚，INV-27）、floating-notes 与精确恢复
  原语；`services/history/lineage-topic-*` 在统一历史事务内重验实际图态并
  生成正逆端态。`repos/lineage.repo(.rows)`、`lineage.write-guards.ts` 与
  `repos/lineage-history.repo` 负责参数化读写、month/slot 归一和精确恢复。
- 排序契约=lineageOrder 唯一纯函数（shared/models/lineage.ts，三消费面禁双实现）。
- AI 可读导出=corpus 会话第六件套 lineage.json（递归 alphabetical 键序，golden 锁定）。

**workspaces（课题隔离）**

- ADR-0018 库级分目录：`userData/workspaces/<课题 id>/` 各含 synapse.db+files/
  （完全隔离——去重/FTS/备份天然按课题）；课题指针=userData/workspace.json。
- main 装配=`workspace-layout.ts`（数据目录解析）+`data-layer.container.ts`
  （可重建 facade：switch=关旧库→重建→热换，busy 串行守卫）。
- legacy-fresh 双态启动：全新首启不建 workspaces/（库在 userData 根），二启
  迁移入 workspaces/default。
- `WorkspacesPage` 管理课题列表、新建、行内改名与选卡。切换准备与补确认见
  [首次加载课题清单、课题切换与全局历史命令](#首次加载课题清单课题切换与全局历史命令)；默认课题引导态见 INV-87。

**ai-sensor（AI 伴随进程域）**

- ADR-0015 文件协议：`userData/ai-sensor/`（pending 任务/status.json 心跳/
  corpus-ai 产物/archive 账本）；工具侧=`tools/ai-sensor/` CLI；**应用永不 spawn**
  （INV-21）；observe 通道六态判定。
- 回灌事务性=清面+重插单篇事务（INV-67）；渲染消费=脉络侧板 AI 评估只读展示
  （LineageSideAiNotes——AI 显示单面，INV-105）+设置页 zcode 联动。

**AI 会话与记忆域（services/ai/）**

- ai-context：L1/L2 前缀注入面⊆epoch 集合 10 物理表（EPOCH_TABLES 单源；
  ctx_ver 前进⇒前缀缓存失效——INV-J）。
- ai-tail：尾段四个组成部分（消息窗/召回/文献展开/代理结果）恒现算，不入
  前缀缓存（INV-131）；isAgentEnvelope 识别谓词单源（INV-130）。
- ai-tasks：任务系统 dispatch+memory.create 写入围栏（跨锚 source_task_id
  同锚不变量——INV-128）。
- ai-memory-search：MATCH 与 LIKE 两路大小写同折叠（INV-127）。

**figure 域（图表提取）**

- `figure-tasks.service`（代际三守卫：token 在册+paper 在场+sha 同代）+
  `figure-store.service`（figure_jobs/paper_figures 两表；PNG 魔数守卫；
  24 上限；内容寻址 figures/<paperId>/<digest>.png）。
- 渲染消费=shared/figures/FigureExtractor（pdfjs import 白名单五个文件之一，
  动态 import）+PaperInfoSection 只读展示（app-file figure 分支协议取数）。

**脉络图内存草稿与退出**

- `lineage-note-draft` 按原图保留未交接的正文。停笔 1.5 秒可提交安全正文，继续输入
  会重新计时；失焦按原规则交接。普通队列、草稿和未决命令不另存磁盘。应用不创建、
  扫描或改动旧恢复目录，不提供载入或清理入口（ADR-0027、INV-160）。
- 离场交接按原实例处理，写失败或原行缺失时不以队列空代替成功。重挂时先识别失败稿，
  原行存在才按原 id 继续编辑；原行缺失且有非空残稿时，允许以新 id 经普通队列写入。
  该来源在代码中称 `recovery-replay`，不读文件，不补记用户历史。回显只覆盖本次
  乐观端态或事务确认的原行。原写完成不清后续输入，普通重试不清 redo/U。
- 只有普通队列中的笔记 upsert 因 `CONFLICT/GHOST_FOLDER` 被拒才询问改存或放弃。
  同一失效夹内的笔记 upsert 一起处理，异夹和删除动作不受影响。发生冲突的本轮
  不签定稿，下一次显式定稿重新核对（INV-165）。
- 关闭握手=main 状态机：窗口 close 一律 preventDefault + flush-first，clean
  回执才自动销毁，仍脏或超时只请求确认；取消经 quit-flush-abort 解冻，原窗口
  和数据库连接继续接受写入（ADR-0026/INV-22）。`before-quit` 不得关库；
  `window-all-closed` 先执行 shutdown 再 app.quit，应用级退出由 `will-quit`
  调用同一幂等 shutdown，实际关库一次，启动失败的 app.exit(1) 不走正常退出。
  强制退出不表示未知原操作已取消，也不产生跨重启自动重交。

**snapshot 域（快照导出/导入）**

- `services/snapshot`：TABLE_SPECS 十表导出（B4 起恒携带活行与删事件全集）；
  导入三段闭环=先活行按 id upsert（LWW）再按 deletion_events 的 deleted_at
  代际判定删事件（三类写点单调守卫——删事件/恢复点/普通写 updated_at SQL
  标量；INV-132 修订），本地缺席行防复活过滤（跨卷序列一致）；id 不复用；
  history-unit 原 id 恢复为受控例外（ADR-0032）。导入落地后（applied 且
  非 noop，事务提交后、回执前）service 层双播 folders.changed→
  lineage.changed（W-C X-IMP——渲染侧缓存失效）。

**enrich 域**：CrossRef 被引数缓存（单调增长语义，INV-28）；含金量供给
（venue-tier 档位）。

## 4. 部署与横切约定

### 4.1 本地 verify 与 CI 的质量关卡

本地 `npm run verify` 依次执行 quality → tickets → lint → typecheck → test →
build，与 CI 的共有检查同口径，不含 e2e 和覆盖率。局部交付、阶段收口和集成的
验证边界见[开发指南 §1](DEVELOPMENT.md#1-日常命令按场景选入口)。

`test` 调用 Vitest 2.1.9。`vitest.config.ts` 以 `fileParallelism: Boolean(CI)`
控制并发：非 CI 环境为 false，逐文件串行且保持文件隔离，以降低本地内存峰值；
CI 环境为 true，启用 Vitest 文件并行，不另设第二份测试配置。

- quality 多段：占位/乱码/跨域/行数分级（repo≤300·组件≤250·CSS 450·测试件
  ≤500 物理行＋存量锁定清单 [scripts/test-len-locks.json](../scripts/test-len-locks.json)，
  锁现值只许降不许升，见 F-TESTLEN-01）/分层
  方向解析/同值双常量棘轮/CSS 字号+色值 token 负锚（AST inline 色规则驻
  eslint.config.js——quality 6b 段哨兵防回退）/CSS var() 语义锚/src 模型代号
  负锚/e2e 截图负锚/节点唯一来源负锚词表/src-main 冲突替换式删除负锚。
- tickets：工单号一致性/绑定对账/已裁决域对账（规则 6 以 ROADMAP 退役页
  `### P7-X：` 锚段集为已裁决域；done 票的 file 指向已删除文件时降级为
  note 观测——机制退役遗留定位符不卡 CI）。
- 独立快跑入口：`npm run lint:model-names`。CI 在 windows-latest 上于共有检查
  之外另跑单测覆盖率、首屏 chunk 边界、`npm audit --omit=dev --audit-level=high`
  和 [dep-change] 提交尾注检查；e2e 覆盖 reader-text 专项、Playwright 全量及
  `scripts/run-history-e2e.mjs --group all` 的十格历史套件。workflow 中保留的
  `SYNAPSE_UNDO_ROLLOUT=off` reader 步骤与“历史显式档”只是测试入口名称和
  覆盖装置，不是生产选档；实际生产解析与装配始终只有统一课题历史。
- e2e 证据链（F-TESTSYS-01 ④批升门）：reader/full 两轮 PW 步后即时取件、
  历史十格逐格取件（run-history-e2e.mjs 经 SYNAPSE_CI_E2E_EVIDENCE_STAGING
  装配）进作业级暂存根（一次性，随作业环境处置）；末位取件完整性检查逐枚
  核回执（collected 且 publishable；历史步成功须恰 10 格回执且零 not_run），
  独立判红；上传门＝always() 且存在可发布轮，完整性红时仍上传其他已核叶
  ——「已核证据包」artifact 保留 7 天，含逐轮摘要与首败指针，构建前失败
  （无 PW 轮）不传；旧 failure() 全根上传（playwright-artifacts）退役。
- 受保护面（tests/shared/migrations/CI/检查脚本）变更须在提交说明中申报
  理由（原 sha256 锁与测试面指纹门已退役，凭申报与 diff 审查承载）。

### 4.2 工单与骨架期机制

`tickets/registry.ts` 既维护状态，也决定部分测试是否执行。`scripts/check-tickets.mjs`
按行解析，核对入口文件、测试绑定和 `ROADMAP` 的裁决标题。缩短摘要不能改变这些字段、
状态或守卫。是否需要建票、何时派工见[项目工作流](../AGENTS.md#工作流)及[完成定义](../AGENTS.md#完成定义)。
下图只描述[领工单流程](DEVELOPMENT.md#2-领工单流程弱模型)，不是所有改动的必经步骤。

```mermaid
flowchart TB
  subgraph LOOP["单人 + AI 领单循环"]
    RG2["tickets/registry.ts<br/>工单状态控制面"]
    SPEC["源文件头五层规约<br/>= 自包含任务书"]
    IMPL["实现者只改工单文件"]
    GD["guardedDescribe(ticketId)<br/>open → skip · done → 激活<br/>未知工单号当场炸"]
    RG2 --> SPEC --> IMPL --> GD
    GD -->|"人类审查 git diff 后更新状态"| RG2
  end
  subgraph GATES["关卡（verify 与 CI 共有检查同口径）"]
    Q["quality:占位/乱码/跨域/行数/分层方向"]
    T["tickets:工单号一致性 + done 残留占位即红"]
    V["lint → typecheck → test → build"]
  end
  GD --> GATES
  GATES -->|"红 = 返工，禁放宽断言"| IMPL
```

- 该领单流程中，指定骨架文件的头部规约说明行为、接口、架构、生命周期与测试依据。
- 未完成实现=占位桩（调用即抛，工单 done 即删）或 UI 占位（`data-ticket` 徽标）。
- guardedDescribe 工单号必须与测试文件 import 的被测文件绑定（check-tickets
  第 5 关，防挂错块永久 skip）。

### 4.3 构建与原生绑定

better-sqlite3 13（N-API 版）：同一份 `prebuilds/<platform>-x64.node` 绑定
（linux-x64/win32-x64 等随 npm 包直发）跨 Node/Electron ABI 通用，双运行时无需
切换。Electron 42 起 npm 包无 postinstall：二进制首次 require 懒下载已前置到
npm ci 阶段。完整环境事实（Node 24 锁定等）=AGENTS.md「环境事实」单源。
打包：`npm run dist` NSIS（详见 DEVELOPMENT §7）。

### 4.4 安全边界（纵深，由外向内）

```mermaid
flowchart TB
  L1["① 出网：http-client 白名单 3 host + redirect:error + 20MB 上限"]
  L2["② 外链：shell-guard 拒 localhost/私网/IP 字面量/带凭据<br/>will-navigate 拒（唯一例外=同 URL 重载）· setWindowOpenHandler deny · 权限最小放行（仅 clipboard-sanitized-write）"]
  L3["③ 进程：sandbox + contextIsolation 双开 · nodeIntegration 双关<br/>preload 白名单桥，零 ipcRenderer 泄漏"]
  L4["④ 内容：CSP 双通道（构建 meta + dev 头）无 unsafe-eval<br/>connect-src 'self' app-file:（受管文件取数通道）"]
  L5["⑤ 数据：SQL 全参数绑定 + escapeFtsQuery<br/>app-file:// paperId 白名单 → 受管根前缀校验<br/>renderer 零路径 · 写盘仅经系统对话框"]
  L1 --> L2 --> L3 --> L4 --> L5
```

细节与机检锚=docs/security.md。

## 5. 架构决策索引（ADR）

决策正文位于 `docs/adr/`，记录背景、候选、决定及其后果。尚无独立正文的编号以
表中注记为准。查阅时核对正文的状态和替代范围；提议不改变已生效的约束。

| 编号 | 主题 | 正文单源 |
| --- | --- | --- |
| 0001 | Electron 单语言（纯 TypeScript 全栈） | docs/adr/ |
| 0002 | pdf.js 库 API 路线（非 embed/自绘替换） | docs/adr/ |
| 0003 | FTS5 触发器同步外部内容表（trigram） | docs/adr/ |
| 0004 | 工单注册表与受锁机制（registry+locks） | docs/adr/ |
| 0005 | 版本钉选向训练数据倾斜（版本以 package.json 为单源） | docs/adr/ |
| 0006 | Electron 升级门（prebuild 矩阵核查先行） | docs/adr/ |
| 0007 | 已登记取舍与地雷（登记性地雷在册） | docs/adr/ |
| 0008 | notes.store 五模块级结构维持分布式状态机（不坍缩） | docs/adr/ |
| 0009 | 零依赖性质测试（固定种子手写攻击序列） | docs/adr/ |
| 0010 | **永久空号**（预留位已实装，编号不复用） | — |
| 0011 | md 语料接口契约（导出六件套——幂等 sha 口径；v1 五件套+lineage.json 第六件=INV-77） | docs/adr/ |
| 0012 | 引文图数据模型（自动引文网络图维持不做） | docs/adr/ |
| 0013 | 备份/恢复姿态（不做自动机制+手动指引） | docs/adr/ |
| 0014 | lineage 图数据模型（人工策展时间树） | docs/adr/ |
| 0015 | AI 笔记回灌与伴随进程文件协议 | docs/adr/ |
| 0016 | 闲时会话预裁决表 | docs/adr/ |
| 0017 | 三阶段流程为默认运行模式（ai_sensor 通道域随批新立） | docs/adr/ |
| 0018 | 课题（Workspace）隔离=库级分目录 | docs/adr/ |
| 0019 | 划选反馈原生路线（自绘并集层） | docs/adr/ |
| 0020 | 应用改名与 userData 目录迁移 | docs/adr/ |
| 0021 | 文件夹单归属×脉络图绑定 | docs/adr/ |
| 0022 | 草稿导入链退役 | docs/adr/ |
| 0023 | 走线候选位分配=后处理槽位分配（走线面已由 F-LANEGRID-01 车道网格接替——docs/design/2026-11-19_lane-grid-rerouting.md；槽位机制删除） | docs/design/2026-10-06_f-route02-design.md |
| 0024 | 砖砌网格布局+五态走线正统化（布局面沿承 INV-SLOTGRID-01；五态走线面已由 F-LANEGRID-01 车道网格接替） | docs/design/2026-10-07_f-slotgrid01-design.md |
| 0025 | DB 契约冻结（folder↔graph 投影/NOT NULL/app_meta/标签域化） | docs/design/2026-10-08_f-dbcamp01-design.md |
| 0026 | 关闭入口无条件握手与退出关库顺序 | docs/adr/（细节=docs/design/2026-10-18_f-visfb64-design.md） |
| 0027 | 停止脉络图磁盘恢复副本读写 | docs/adr/ |
| 0028 | 时间线布局最小宽度（577px 地板） | 仓外档案区 scripts-audits/20261019-fvisfb67-impl/closeout-drafts.md（自标 ADR 草案——正式正文未建档，如需正式化须补立正件） |
| 0029 | 旧恢复副本慢写治理（已退役） | 仓外档案区 scripts-audits/20261020-nightb/recoV01/（design-v2.md+design-final-r3.md） |
| 0030 | 迁移链基线压缩（001–025 并单件 026） | 仓外档案区 scripts-audits/20261020-snapclean01/design-v2-final.md |
| 0031 | zod 3→4 安全升级 | docs/adr/ |
| 0032 | 两域保存/撤销核心（定稿≠落库·IO/U 分轴·per-folder 会话） | docs/adr/ |
| 0033 | 脉络模式、聚焦生命周期与工具栏 | docs/adr/ |
| 0034 | 统一课题历史（main 权威栈、两域适配、生命周期与文件夹定稿） | docs/adr/ |
| 0035 | Linux 真窗测试使用私有窗口管理器 | [ADR-0035](adr/0035-linux-e2e-window-manager.md) |
| 0036 | 已采纳当前夹核实、回退、进入判定及写入归属与来源夹定稿；页面交接仍为提议 | [ADR-0036](adr/0036-active-folder-scope.md) |
| 0037 | Linux 真窗测试目录的排他移存方式；真实轮自动处置尚未启用 | [ADR-0037](adr/0037-linux-g0-exclusive-move.md) |

跨模块不变量=docs/invariants.md（「什么必须永远成立」；ADR 记「为什么」）。

## 6. 质量目标、已知风险与术语

**质量目标**

- `npm run verify` 全绿=合并门槛（共有检查与 CI 同口径——CI 另跑覆盖率、
  e2e、依赖审计与证据完整性检查）；收尾 push 后以 CI conclusion 复核（完成定义条款）。
- 覆盖率门槛：全局 70 / repos 85 / renderer 逻辑层 60（改 vitest.config.ts 须提交说明申报）。
- e2e 断言「看得见」=真实文本+计算样式（INV-06）；e2e 禁截图比对（INV-64）。
- 测试面单调性：契约面只增不减，有意收紧须用户裁决（INV-63）。

**已知风险与遗留**

- 登记性地雷与已接受取舍=ADR-0007；开放工单面=tickets/registry.ts（open 项）。
- CI 虚拟屏 1024×768 与本地 1280×800 不同构：新 e2e 用例凡 boundingBox+mouse
  拖拽/点击须先滚动锚定；双端拖拽用例须种子级同月共视设计（AGENTS.md 环境事实）。
- CI 合成输入栈无原生文本选区扩展：选区类 e2e 的选区产生一律走程序化写
  （INV-170②）。
- VMware 本地 e2e 偶发失败三族（输入事件/几何/窗口状态——FLK-01/02/03）：
  全天同一标准，红即红，
  非确定失败单现复跑定绿按通则（立案票 F-E2EFLK-01 承接根治）。

**术语**

主控/隔离一审/终审/红证/锚定/负锚/欠账等岗位与防线术语的定义单源=
docs/invariants.md「术语说明」；文档写作规范=AGENTS.md。
