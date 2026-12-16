# 架构（architecture）

本文为活文档，描述当前工程现状；按裁剪版 arc42 六组组织。
模块职责的单源在每个源文件的头部规约注释里；跨模块行为不变量的单源在
`docs/invariants.md`；岗位与流程术语（主控/隔离一审/终审/红证/锚定）定义见
invariants.md「术语说明」。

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
    UI["React SPA<br/>features: library · reader · notes · tags · settings<br/>lineage 发展脉络 · workspaces 课题 · ai · recovery"]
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
  SQLite；PDF/派生图表/恢复副本/设置驻受管文件系统。md 语料与 lineage.json
  为确定性投影导出（幂等、golden 锁定）；快照=带递增序号与随机 nonce 的
  加密信封（canonical 序列化仅在固定输入下字节确定，非幂等重放）。
- **课题隔离=库级分目录**（ADR-0018）：每课题一库一文件仓，切换=关旧库重建热换。
- **丢稿防御两道**：退出/关闭无条件握手 flush-first（ADR-0026）+ 恢复副本
  单槽覆写（ADR-0027/0029，慢盘不误判）。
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

阅读器命令入口收口（B6）：`ReaderToolbarCommands` 在目录开关与翻页组之间
渲染工具栏保存、操作层撤销和重做；`ReaderToolbar` 外层改为单排原生横滚轨道。
`useActiveTabCommandState` 通过 `reader-command-state` 的 per-tab 版本号订阅
模块级命令态；订阅建立立即失效一次，避免首帧 layout effect 写点早于 passive
订阅被丢弃。hook 再读 reader/notes store 的活动 tab、PDF、IO 与 U 状态。真相仍驻
`annotation-undo`、`reader-save-coordinator`、`reader-history-commands` 和两个
关闭/退出冻结门；按钮的全局冻结读 closing 只读投影，原命令入口保留
internalDepth 豁免。订阅件不持第二份状态。批注动作行删除局部保存钮，面板保存
钮退役，显式保存统一进入 tab 级 finalize；普通写在途的 saving 显示不当作保存
命令禁用门（INV-106/194）。
finalize 在挂载草稿后经 `reader-close-tab.flushNotesForTab` 复用
`notes.flushNow`；工具栏按钮局部拦截 Space 冒泡，保留原生按钮激活。
关 tab 编排（F-CLOSERETRY-01）：`requestCloseTab` 区分首次 flush 与对话框
重试决策——首次收敛挂载句柄、总评与篇链后，逐篇复查
`annotation-draft-retry` 的离体失败条目并呈报真实失败原因（优先于通用
dirty 文字）；重试决策只投递，由原关闭流程在 flushing 内取本篇可执行身份
快照（K={paperId, annotationId, draftId}，draftId=一次编辑器挂载绑定的
不可复用身份，驻 annotation-draft-retry 叶子；正文快照仍驻草稿注册表），
经批注现有写端逐个消费——常规 `autosaveComment`→篇链→`writeTask`，隔离
档沿 `dispatchCommentSave` 收口不包第二层篇链；每身份本轮至多消费一次、
同身份在途共享该次结果，失效（删除墓碑/写代际/文本代际/课题/tab 实例/
目标缺席）在离体交接、IPC 前与回执作用于 store 前三段核对，只回传身份与
具体原因。重挂由新身份接管，旧身份迟到回执按身份比对忽略；reader.store
的 closeOne/closeAll 同接缝按原实例释放重试身份。叶子不 import
reader.store——tab 实例与标注在场的存活事实由关闭编排注入。

统一撤销历史契约驻 `src/renderer/shared/history` 与 ADR-0034。
共享 registry 是唯一可写历史，并在 reset 前保留已用 generation；领域在
`open` 时固定 redoOrder——reader 操作/文本层取 future 头，lineage 取 redo 尾，
深度固定为 `HISTORY_DEPTH_MAX`。命令结算经 `run` 端口在 lane 入口、prepare
后和 execute 前核对原栈与领域门；领域 settlement 提供反向单元、pending 和
缺失策略。成功路径在单一通知抑制边界移栈、改写载荷、回显领域状态并订阅通
知。默认启动档为 `reader`。批注与总评历史反向写从命令起步捕获 expected 和
权威代际。总评
历史 unit 冻结方向两端行，权威重读不改历史 expected，本命令 undo/redo 成功
回显重锚对向端态。reader 裸写成功回执携带真实 row 和实际覆盖 unit；
persistRaw 只写命令起步快照，等待期新输入保持 pending。普通回显只命中
afterText 等于本次物理写内容的连续 unit；settlement pending 按
scope+unitId 初始化，首项 beforeRow 取反向回显，后续项仅继承已 present 的
前驱 afterRow。批注文本 unit 预留 operationUnitId，普通写消费预留并改绑
实际 comment-edit open.id；同会话合并 replacement 保留 settle 身份，反向写
按该 ID 精确推进无活动会话的关联项。folders/lineage changed 每次推进权威代际，再按需真实重读
已打开篇；结构和解不清历史，旧命令由准入门与条件写裁决，结构冲突等待后复查
并阻断自动收口，只留显式保存；显式权限只在本次 `finalizeTab` 发起的挂载
flush 内部传递，在途失败回执仍作为该次句柄终态，不在同一 flush 自动重试。
操作预写失败返回 `write-failed`，成功命令先
通知文本代际再释放预写句柄。总评权威读按篇登记读取状态：读取中或失败时保留
输入、草稿与冲突并使自动写和显式保存零 IPC；当前成功读取采用实际行或缺行。已有冲突的草稿仅在显式定稿时可用该基线重试。快照确认缺行只清普通写基线，历史 unit 继续保留原端态。权威读取失败后的普通读取确认缺行同样只清普通写基线，历史 unit 继续保留原端态。
入队普通写在队列任务进入 IPC 前复核派发代际，旧任务即使业务正文相同也不提交。
权威读取中发起的普通读直接让位；旧
普通读取、计时器和写回执不得覆盖当前权威值。设置页在打开快照选择对话框前
检查 App 聚合保存状态和 reader 待写。发现未定稿或待写时提示先定稿，用户完成
定稿后重新发起导入。显式 `off` 在重启时选择旧 reader 后端。lineage 沿用原
历史，library 历史由后续批次实施。

隔离课题历史（W2–W5，F-UNDOHIST-02）只在显式隔离构建
（`HISTORY_ISOLATION_BUILD`＋`SYNAPSE_USER_DATA`＋非打包＋rollout 非 `off`）装配：
main 协调器唯一持有 W1 权威历史（past/future/版本/代际/请求账本），IPC 面仅
start/submit/snapshot/acknowledge/cancel 五通道（`src/shared/history/topic-
isolation-surface.ts`）。W9① 总评（全文笔记）普通写在隔离档经 paper-note-save 正向命令落库（载荷冻结正文与物理 expected；main 沿 notes.save 同一严格条件写体，同值与缺行空文 no_change 零项零造行，首写撤销=更新同 ID 空行），局部 Ctrl+Z/重做逆写独走原裸写体并派发总评目标的局部和解；独立批注删除（W9③）在隔离档经 reader/annotation-delete strict 正向命令（冻结整行 expected、事务内严格比对非空实读行、删后核缺席），undo 从冻结业务行重建得新 UUID、redo 严格删最新重建行，凡重建按类型化改指器同提交改指两侧（详见 ADR-0034 决策 13/14）。脉络图独立边编辑载荷族（W9④：画边/改标签/设或清 via/换端/独立删边五子型）在隔离档经各子型 strict 正向命令落库——renderer 在图 lane 既有 per-graph owner 槽冻结手势载荷（画边 UUID 意图捕获一次，身份键剥离 edgeId），main 侧事务内实读实际行/图再验并从实际行合成变更，复用既有 service 单边守卫与 history-unit 同体精确恢复（原 id/createdAt＋恢复时戳），换端只改被抓端锚并清 via、同值 no_change 零写；回显按端态分派（删除后不选替代物），只停五子型 B8 pushHistory（详见 ADR-0034 决策 15）。既有边线形/颜色与色行名（W9⑤）在隔离档经 edge-style/line-type-names strict 正向命令落库：前者只允 dashed/color 变动（missing/语义不符拒绝，其余字段从实际行保持，逆向=④ edge-update 同体）、后者按本夹六行 before/after 归一比较整批替换（缺配置=默认六行、非普通 folders.rename，deps 含 graph-meta 实键——删夹足迹整项清除拒恢复旧 meta），回显三道门单源 topicEchoAdmitted，两族定位只结算不导航，只停这两命令的 B8 pushHistory（详见 ADR-0034 决策 16）。悬浮笔记三子型（W9⑥：建/改正文坐标/删）在隔离档经各子型 strict 正向命令落库——写点按显式来源语境分派（用户创建/编辑/拖动/菜单删除入隔离链；卸载残稿按捕获原会话身份结算至多一次；恢复重放走既有 B8 链不生成第二条用户记录；纯读图/再水化零业务项），接纳段同步乐观投影＋P2 动作引用认领（回执不加一同一修订、只有真实成功 id/链终态可喂复焦），owner 槽在途占用时提交等前驱不丢稿，逆向经 history-unit 同体精确恢复同 graph note id，定位只结算不导航，只停已接形状的 B8 pushHistory（详见 ADR-0034 决策 17）。拖放重排复合项（W9⑦）在隔离档经 slot-reroute strict 正向命令整组落库——落位冻结先于 dragEnd（原 entry 数据：月组全体原 slot 完整性见证/新序/应清 via 边两端完整值，dragId=手势身份），main 事务内重算核对同年月成员与全部变化帧 manual via 边（集合与每行）后按有效 slot delta 与 via 帧清一次写（正/逆/重各一次外层事务，undo 恢复冻结原 slot/via、不再跑 UI 清线启发式），接纳段乐观投影、回显一次应用全部 touched 并按载荷 nodeId 同图定位实际拖卡，只停已接落位的 B8 push（详见 ADR-0034 决策 18）。删节点级联复合项（W9⑧）在隔离档经 remove-node strict 正向命令整组落库——renderer 冻结节点/级联边/同帧存留 via 边三不重叠集合（与 B8 集合定义同一纯函数单源），main 事务内实读邻接闭包重验（集合与每行、INV-88 当前 paper→folder）后按「存留边 via 清→级联边显式删＋缺席核验（不依赖 FK CASCADE）→节点删」一次写；undo 反序精确恢复（原 id/恢复时戳/一文献一节点/无环守卫在 history-unit 同体），接纳段乐观投影、回显按端态分派、W8 定位恢复的原节点（不存在不假选邻居），只停已接删除手势的 B8 push；文献、PDF、批注、星标全程原样（详见 ADR-0034 决策 19）。按构建档与入口分清三个保存面：常规构建与逐篇保存
（reader 各入口=本篇 finalizeTab、图页保存钮=单图 finalize）遵循 ADR-0032 的
「显式保存清 redo/U、undo 保留」，本波零改动；逐篇正向提交的自然清 future
仍由 W1 pushForward 承担；隔离档独有的课题全局定稿（`finalize-topic`）只经
图工具栏主保存钮（隔离档定稿面：title/sr-only=「定稿课题」＋清双侧说明，
可用性不依赖图 ready/Q/U——无脏 IO 也能显式定稿清两侧；W11 片 F 起主保存
取代原 W5「定稿课题」薄钮旁路，不再两钮并存）与图页及悬浮笔记框 Ctrl+S
（同一命令、同一单飞）触发：main 守卫（活跃会
话、期望版本、**严格确认水位=N−1**、无本命令外未终态请求、无发布故障）全
通过后同一同步段清两侧、撤销 W4 重挂资格并递增版本；renderer 组合根
（`src/renderer/app/topic-finalize/`）单飞状态机按参与者端口收口——reader
flush-only 段单源=`reader-finalize-port`（finalizeTab 重构复用，逐篇路径行为
不变）；lineage 只收口不清账体=`lane.closeout`（普通写/flush 在途排队等待，
历史命令在途拒绝；未载入且零待办放行）+`lineage-closeout-port`；悬浮笔记交
接先行（fire/残留入队并更新捕获修订基准）；在途意图登记
=`topic-finalize-intent-registry`（请求号分配即登记、**响应终态观察+投影重读
尝试完毕**释放——重读失败不阻塞释放，确认失败造成的水位落后由 main 严格确
认水位门兜底；取消核账未知不释放）。定稿成功登记**定稿边界**
（`topic-finalize-boundary`：generation+sealedVersion+finalizeRequestId）——
迟到业务回执（reader create/redo、W3 图回显）按**当前权威业务行**判读与取
值（旧回执仅用于定位 ID 与触发回显；回显时点经 main 权威行通道核对——撤销
后重做的行仍在库必须回显）：行存在=按验证后的当前权威整行回显（正文、锚等
全部字段取当前行，不用旧载荷）；行不存在=已撤销判空（不复活）。comment 与
总评（paper-note）关联按**原
提交的已提交版本**对封口版本双向守卫（两域清理同点收拢=
`topic-finalize/association-boundary.ts`，总评侧 W11 片 F 起随成功封口即时清理）：清理侧判旧移除＋**登记入口拒绝门**
（定稿清理后的旧 comment/总评后置步骤不得重新登记）；边界后新提交保留。丢回执或权威回显未确认冻结
**首次封口向量与已知提交版本**；恢复核对时同号重放若已确认回收
（request-reclaimed）则按已知提交版本确认（不依赖重放）；committed 后须完成
权威快照核对（消费快照刷新投影）与连续确认才建凭证并按首次封口向量清参与
者 U（核对 workspace/paperId/instanceId/修订）；收口
与封口复核 quit 冻结与课题切换准备（与 `workspace-switch` 互斥拒并发）；
`.lg-toolbar-shell` 槽内独立只读结果行承载定稿终态呈现（零写 lineage store
三字段）；常规构建不注册命令、无 W5 文案。

按键清除与拒绝复活（G 批，F-UNDOHIST-02）随隔离档装配：单元可选 `entityDeps`
（类型化实体键，单源=`src/shared/history/topic-entity-deps.ts`，forward 与
inverse 两端引用键并集判整单元）与可选 `sourceInstance`（来源实例身份；经请
求契约必填字段传输，reader/lineage 生产接线分别随 W7d/W7c 落地）。生产适配器
在事务内以实读/回显身份重建可信 deps（W2=paper+实际 annotation id、重建改指
新 UUID；W4=paper+annotation+comment 同 id；W3=graph+node、节点有 paperId 加
paper）；renderer 指定 deps 不作清除判据。清除只经协调器
`evict(generation, cause)` 同步单口（领域执行体迁
`src/main/services/history/topic-history-domain-runner.ts`，协调器薄转发）：
`delete-entities` 只收 main 删除事务实读键（双侧稳定过滤＋摘相交重挂资格＋
登记会话内永久拒绝键，换代废弃、finalize 不解禁）；`expire-scope` 只收旧实
例边界（按来源实例身份等值匹配＋该实例记入截止集，不登记永久实体键——同篇
重开/新图会话的新单元永不被旧边界命中，撤销正常可用）。三次准入（选顶、领
域 admit 前后、最外层事务结算面）共用同一匹配器，命中即终态 rejected（稳定
reason `history-entity-missing`/`history-instance-expired`）零 SQL，事务内
命中回滚零残留；实际变化才 version+1 并同同步段发布，请求号账本/已提交终态
/确认水位不清，重复事件无第二次副作用。清除同步段登记后发隔离单向事件
`topic-history/evicted`（generation+version 严格 schema；无实体自由清除接
口，main 侧发送口=`sendTopicHistoryEvicted`）；renderer 订阅件
`src/renderer/shared/history/topic-lifecycle-client.ts` 仅同代且较新才拉现
有权威快照并按投影单调 refresh（迟到/重复事件不覆盖新版本，未绑定不自动
bind；常规构建零通道、订退成对）。

删除入口接线（W7a，F-UNDOHIST-02）只随隔离档装配：足迹 repo
（`src/main/db/repos/history-delete-footprint.repo.ts`，静态预编译按根实读）
在组合根 assemble 闭包内为当次课题库同一 db 创建；边界件
（`src/main/services/history/history-delete-boundary.ts`＋键构建半件
`history-delete-footprint-keys.ts`）把实读行转不可变冻结键并惰性绑定协调器
代次，papers/folders 两 delete 在删除事务内第一条 DELETE 前实读、最外层
事务成功返回后无 await 立即 evict（早于 PDF 隔离/图表清理/结构双播/删除
IPC 返回）；NOT_FOUND/闸拒/事务失败零清零登记。evict 抛错=historyFault 进
程级终态锁（协调器内三面复核：入口新请求未登记拒绝、领域执行面/事务准入对
已入队未提交请求登记拒绝终态零 SQL、已提交账本同号核对不受锁影响；
resumePublish 不解），删除事实与双播照常。冻结键域语义与副作用矩阵见
ADR-0034 生命周期；常规根零创建零 prepare 零通知。

关页作用域过期（W7d，F-UNDOHIST-02；单相协议——R3 裁决三相
reserve/commit/cancel 不做）只随隔离档装配：reader 域 submit 契约（W2
annotation-create、W4 comment-save 正向请求与 undo/redo 逆向信封）增必填
`originInstance`（=TabState.instanceId，strict schema 拒绝缺省；意图创建时
绑定、冻结载荷携带、同号同载荷不变；lineage 正向与逆向信封同由图链 lane
携带图会话身份——lineage 正向必填随 W7c 落地，作用域清除见下条）。main 领域执行件
（`topic-history-domain-runner.ts`）在 admit/事务终检把意图身份映射进准入
视图——已截止实例的迟到意图终态拒绝 `history-instance-expired` 零 SQL——
并在结算面把该身份登记为单元 `sourceInstance`。真关闭点=store 移除后的
commit：TabBar 隔离编排器经 `requestCloseTab` 的 F6 可选收尾回调完成交接
（回调异常不改变已通过的关闭结果——记日志＋置 renderer 侧 historyFault
锁；TabBar 对同一次隔离成功不重复 close，boolean 语义零改动，常规档零变），
经幂等 invoke `topic-history/scope-boundary` 提交边界（契约单源=
`src/shared/history/topic-scope-boundary.ts` 严格判别联合）。main 服务
（`src/main/services/history/topic-scope-boundary.ts`）同步段核课题与会话
代际（不匹配 stale 零清除）后按来源实例等值走 `expire-scope`（双侧清除＋
摘重挂资格＋实例入截止集，不登记永久实体键），按 boundaryId 幂等记账：同
号丢回执重放返回原终态，不重跑匹配、不删后来同篇新单元。renderer 客户端
（`src/renderer/shared/history/topic-scope-boundary.ts`）同 scope 串行交
接、同 boundaryId 重试（耗尽=本轮 failed 返出＋保留待确认记录——每个尚未
确认的关闭动作按实例分账保存完整冻结提交载荷（原 boundaryId＋closedInstance
等全元组），同 scope 未决记录按入队顺序逐个独立续试至终态、终态摘除该条；
同一关闭动作（完整身份元组精确匹配）按原载荷同号续试，绝不复用旧号发新实
例载荷——新入队请求先行持久化，任何一轮提前失败（含在途续试耗尽/传输异常）
都保住本轮关闭的完整载荷，传输恢复后各实例边界独立收口互不丢弃；迟到终态
（任何回执）只摘自身条目，响应处理内零代际剪枝；换代随会话消亡（代际剪枝
单点=权威当前代绑定切换观察口，丢弃严格更旧代条目）——良性降级，旧单元残
留可撤；不置全局锁）。留页（U=1「否」）、flush
失败留下、B8 常规路径、
全关循环
（closeAll）与课题切换零调用该通道；跨图单元不受 reader 边界清除；evict
抛错沿 F1 同型置进程级 historyFault 锁。

恢复替换作用域过期（W7c，F-UNDOHIST-02；复用同通道单相协议）只随隔离档
装配：lineage 正向 node-move 请求增必填 `originInstance`（=entry.sessionGeneration
字符串形，图链 lane 意图创建时绑定入冻结对象——重试沿原冻结件不换身份；
逆向信封沿 W7d 携带同一身份，同身份即清除匹配键）。成功界线=实际
`registry.replace`（R4 裁决）：replace 前（取消/预检失败/死夹/过代）零清双
侧保持；replace 后 takeOver 失败=「已替换、槽待接管」——清除保持、槽按既
有规则重试、不回装旧历史；「已 replace 但回执未知」沿 boundaryId 同号查/补
commit，禁止重跑整次 replace 当重试。隔离档恢复载入端口
（`src/renderer/features/lineage/recovery-topic-replace.ts`，生产宿主经
`loadPayloadIsolated` 可选成员装配——常规档 undefined，B8/off 原同步端口与
load→onLoaded→save 顺序零改动）：载入前捕获目标图旧 entry 身份→原宿主
loadPayload（applyRecoverySession 内 registry.replace 真实换代）→registry
旧/新 entry 引用鉴别真实换代（载入体抛错不误判未替换，按实际 entry 身份收
口）→换代确认经 `topic-history/scope-boundary` 提交
`{domain:'lineage', scopeId=folderId, closedInstance=旧图会话身份}`→等待权
威收口→按原序 onLoaded/takeOver；端口返回 false=替换未发生，零清、条回可
重试。shared 边界契约沿 domain 判别联合扩展 lineage 域成员，main 边界服务
把请求 domain 传入 `expire-scope`（两域同一匹配算法：来源实例等值＋scope
防呆，双侧＋摘资格＋旧会话入截止集，不登记永久实体键；无旧 entry=无实例身
份可判，保守零清）。reader 域单元（同夹篇/批注/comment）因域限定保持；其
他图两侧顺序/资格/水线原样；W1 课题 sessionGeneration 不动；
discardLoadedSession 与弃会话 replace（registry.replace 通用方法）不挂清除。

快照导入前置门与竞态防线（W7b，F-UNDOHIST-02；R5/R6 裁决落地）前置门
部分随隔离档行为变化：跨域结构写前置门公式随 F-STRUCTGATE-01 收敛为
`structural-write-gate.ts` 单点（`structuralWriteBlocked`=B8（quitDirty/
两域 U/任一打开篇 laneDepth>0）∨ `topicSwitchGateVerdict()!=='pass'`——
同步只读现态、不 toast、不结算任何轴），App 组合根快照导入与
`paper-move.movePaperToFolder`（菜单/行 drop/容器 drop 共用链——INV-91
renderer 侧移动前置门）共用同一公式——常规构建与显式 off 经 switch-gate
单点短路零变化（W6 门件复用：第零级空课题豁免→busy→blocked）；
SnapshotImportButton 次序与文案零改，快照侧被拦=零 importFromFile 零文件
对话框（INV-07）、仅一次「请先定稿保存，再导入快照」不自动定稿；移动侧
被拦=一次「请先定稿保存，再移动文献」提示、零移动 IPC、零列表重载、零
改选，不自动保存，显式定稿后须重新发起（main 侧 lineagePending 互斥独立
兜底不动）。互斥口径（R5）：不新增互斥门、`topic-snapshot-admission.ts`
不创建——导入期间不保证整体互斥，正确性由同进程同步 SQLite 事务串行＋事
务内端态裁决＋INV-132 防复活承担。应用面对 W1 协调器零接触（F-UNDOTEST-01①
现状锁）：applied 非 noop 双播沿 folders→lineage（noop 先返零双播零版本动
作），不增减 W1 单元、不换课题代；触及/未触及、预写后逆写前、逆写提交后
回显前四时点（F3）以真实 SQLite 格锁端态裁决（A 权威顶逆写拒绝零 SQL、B
未触及可撤、C 过期冻结意图取消原号零逆写〔renderer 篇链闸＋main admit 排
队两径〕、D 迟到回执不覆盖且结构 epoch 推进先于旧回执交付〔F7〕，W4
comment/W2 重做/W3 node 三旁路）。R6 薄补丁=`topic-isolation-commands.ts`
（reader 逆向派发紧前复核结构代，过期未派发 cancel 原号；提交后仅跳过旧
UI 上下文）与 `lineage-topic-isolation-lane.ts`（目标图回显与该图事务前准
入同口径——请求号 submit 内分配，跳过即零账目缺口）；不重发 SQL、不构造
W1 快照代次。F4 跨切片格锁 W7a 删除→拒绝表→导入含该实体行快照的防复活
与拒绝表双生效。

library.updateMeta 提交后双播（F-STRUCTGATE-01 ②）：非空补丁在事务内先实读
papers 行，P=论文可写七列差集（`library-meta-diff` 单源）、N=已有节点年月实变
组键；仅 (P∨N)∧提交成功在回执前依次双播 folders.changed→lineage.changed——空
补丁、同值无差异、拒绝与失败零写零广播（通知在事务/finally 之外）。渲染收口：
抽屉面板沿 catalog 既有失效沿计数 bump reloadKey 重读权威详情（不订
lineage.changed、不绑 library.load）；同篇编辑窗以开窗基线承载弹窗身份/表单初值/保存 diff，抽屉恒显最新权威详情，关闭、保存、换篇与清选释放基线（INV-187）。

W10 数据单源投影（F-UNDOHIST-02）：星标跨页与元数据展示一致均为「即时改动＋
投影失效重读」，提交面不变，不参加课题全局定稿与撤销（2026-11-29 产品裁决），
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

切换定稿门（W6，形态 A）只随隔离档装配：三类用户切换共用单一判定点
`topicSwitchGateVerdict`（`src/renderer/app/topic-finalize/switch-gate.ts`，
纯同步谓词）——常规构建与显式 off 在此单点短路（零门装配、原行为零变化）；
隔离档第零级空课题豁免（`topic-work-empty.hasNoFinalizableWork`：reader
tab/总评待写/脉络会话〔按可定稿内容与待写承载判——启动期物化零内容
`__main__` 会话不算〕/悬浮笔记草稿/在途历史意图五类全空 ∧ W1 投影两侧零
有效单元→直接 pass 不要求凭证）；此后 flight 在途=busy、凭证失配/缺失=
blocked（第零级→busy→blocked 优先序）。挂点三面各一行守卫：库页选夹/去文
献库共用 folderScope 值级键守卫（同值豁免=同夹重选原语义零触）；右键进图=
组合预检（本次导航终态两维：目标图≠当前活动图 ∨ folderScope 值级将变，
任一变化＝进入门判定——非无条件拦，仅 verdict=busy 或 blocked 才拦，常规
档、第零级豁免命中、有效凭证放行均照常；同图且同夹沿原语义豁免）；图页 picker 与挂载效应共用图键守卫（同图重选豁免、
同图挂载短路保持其前；恢复载入后异图首次挂载同按门拦——被拦留在恢复图，定
稿入口同页可达）；课题卡与新建即切经 `workspace.store.switchTo` 可选 `gate`
注入（幂等之后、dirty 确认之前；被拦返回 false 零副作用）。文案三常量由各
wrapper 自持（kind=info，不做参数穿透）；内部收口不消费门：删夹回退、
folders.changed 选中夹消失回退、reconcile fallbackToMain、
applyRecoverySession 恢复载入、open-lineage/open-library 总线消费。W6c 清史
时机：`prepareWorkspaceSwitch` 单一入口内部判档（B8/off 档清史原位=原行为
逐位不变；隔离档跳过），release 保持 prepare 成功后、switch IPC 前的现位；
清史两行迁出为 `clearAllMemoryHistoryForSwitch`，ViewHost 仅在隔离档经
`switchTo` 可选 `afterSwitch` 注入，于 switch 成功后、reload 前执行（store
层 try/finally 保证 reload 必达）。失败窗三段边界：拒绝窗零库副作用可重试；
半程窗（assembleInto 抛）按档分写：隔离档清史未执行〔afterSwitch 仅成功
路径〕→历史保留（历史保留≠库连接保留）；B8/off 档 prepare 内已清史→历史
不保留；两档均不保证旧库句柄可用（不新增回滚机制）；成功窗
reload 后旧代随 main newSession 换代失效；再次切换仍经同门——当前课题无可定稿对象（第零级豁免）时直接放行，否则须先定稿。

全局命令与成功后定位（W8，F-UNDOHIST-02）只随隔离档装配：输入框外 Ctrl+Z
与重做双键（Ctrl+Shift+Z、Ctrl+Y）由 App 组合根注册的唯一 keymap
（id=`topic-history-global`，`src/renderer/app/topic-history/global-history-shortcuts.ts`）
派发——editable 判定沿 keymap 单源（`isEditableTarget`），IME 组词与已消费
事件守卫先于 preventDefault；reader/lineage 两域键位在隔离档让位
（ReaderShortcuts 不注册三条 B8 键、lineage 钩子 z/y 在任何 preventDefault
前返回），常规档 B8 原路由零变化，所有业务视图非
编辑区可发起（主控裁决 R12）。[W11 片 U] 隔离档 reader/lineage 两工具栏的
撤销/重做钮与键面同头：按钮经组合根单一装配面
（`topic-history/global-history-surface.ts`——命令上下文单源＋
`runGlobalHistorySurface` 同一入场槽，在途槽语义零复制）派发，不触 B8 域命令
入口、不建第二可写头或每控件 flight；disabled/busy=课题级方向可执行态
（`use-topic-history-toolbar.ts`——同代只读投影派生顶＋原冻结〔quit/recovery/
conflict〕／同向未决核账路径〔保持可点，不双禁〕／无可见图·无原 tab·错图如实
禁用门，订阅面=投影变更＋入口在途＋冻结事件＋两域 store；不另持 past/future）。
常规档按钮照旧 B8 命令态与 undoActiveTab/store undo/redo（负锚不动）。命令体
（`global-history-command.ts`）在第一
次 await 前同步占域无关在途槽：同向 running 领取共享执行、同向 unknown 走域
owner 原号核账、反向遇未决安全拒绝（零写/栈不动/不重发/不读新顶）、无未决
正常读顶——消灭取顶前快照窗竞态与双 unknown 互锁，混合未决按同向优先逐键
解卡；首次 await 前捕获 workspace/epoch/起步 tabs/可见图身份。reader 顶经
`topic-reverse-top.ts` 冻结读顶＋`prepareTopicHistoryReverseFromTop` 变体
（paperId 取 `scopeId[0]`，W2 原入口签名与 empty 语义不变）沿共享执行体
（`topic-reader-reverse.ts`）执行；lineage 顶经图冻结身份过
`isolationHistoryFromTop` 前置门（归属/新代/isActive/pageVisible 全部先于
悬浮草稿提交等写副作用）入既有图 lane。成功后定位：仅「committed 且 reason
无 `TOPIC_HISTORY_COMMITTED_ZERO_WRITE` 标记」触发一次（判读单源
`topic-locate-eligibility.ts`，去重键=(generation,requestId)）；reader 沿
locateAnchor 单入口（INV-20）按篇与锚点跨页定位（`OpenPaperAnchor` 增
startOffset 并经 openFromBus 透传，闩锁按同一请求单次消费）；总评单元（W9①）的回显经 reader/notes 组合端口回喂 notes 权威基线与显示值采纳——不塞 tab.annotations、新草稿在场只更新基线不覆盖输入，定位=原篇篇级 `anchor:null`（不捏造批注锚）；独立删除单元（W9③）undo apply=重建实回显行（真实新 id；回执滞后窗按当前权威行判读，已重删实体判 none 不复活）、redo apply=remove 重建 id，定位按方向取本方向删前行锚且 annotationId 不传（不闪已删 rect）；图侧本图幂等
选中（focusSet add＋selectedNodeId 双置位）＋仅越界滚动 `.timeline`
（`ensure-node-visible.ts`，与选中独立可关，INV-34）；被定稿覆盖的迟到回执
经 `topic-finalize-boundary` 判读只结算不导航。W4 零写移栈与真写的 reason
分断语义见 ADR-0034 决策 10 W8 增补；协议总锚见 INV-198。e2e=
`tests/e2e/w8-global-history-isolation.spec.ts`＋`w8-graph-scope-isolation.spec.ts`，
runner=`scripts/run-history-e2e.mjs --group w8`（历史 e2e 单一串行入口：排他
建包根按固定布局构建隔离档，test 体首条启用守卫，常规构建 skipped 零启动）。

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
  - 悬浮笔记=LineageFloatingNotes（交互门四源：edit∧select∧无活动 IO 在途〔inflight!==null〕
    ∧非 recovery 冻结——INV-149）+use-note-open-press 首按手势 ref（[F-NOTECLICK-01] 单击
    既有笔记在 pointerdown 开编辑，紧随的壳体 mousedown 默认移焦被消费 preventDefault 一次
    并把首按 caret 放到内容末尾；浏览器实际命中 textarea 时放行原生 caret）+use-note-edit-session
    编辑会话 hook（恰一编辑会话、会话收口单点 closeEdit；idle 到期提交正文不关编辑器；
    输入法合成期不提交——被拦截的只是壳体 mousedown 默认动作，真正 blur/打断仍走会话收口）
    +lineage-note-draft 草稿注册族（草稿四落定 INV-150；内容快照是草稿状态的数据单源，
    恢复副本 draft 字段直读）+lineage-note-draft-settle 未收口草稿残留的出口。
  - 创建写复焦（[F-NOTEFOCUS-01]/INV-201）：许可状态机 Ø/Q/W/A 驻 use-note-create-focus
    （useNoteEditSession 持有——只在菜单创建动作的接纳回调置位）；原写链经
    note-create-write-receipt 发布最小事实（覆盖/drain/成功/失败/CONFLICT/remap/链结算，
    链实例标识关联 drain 与末端，executor 笔记分支回报真实 saved.id），UI 在所属链
    result.then(settle,settle) 同步段消费凭据并对重挂节点 focus 恰一次；六类取消判别落点
    与「只清许可不代提交」见 INV-201。冻结广播=command-freeze-events 可退订多订阅
    （reader 消费面仅改登记方式，通知语义不动）。
  - 会话与写路径（B4-B）：lineage-session-registry（per-folder 会话注册表——数据面单源）
    →lineage-session-lane（每 folder 一条串行写命令链；1.5s idle-flush 的 timer 排布、取消
    与到期分发=lineage-idle-scheduler）→lineage-write-queue（暂存队列、融合、drain、串行链
    ——upsert 同 id 整替、patch-node 字段级融合；单条动作落库与实体回显
    =lineage-write-executor）+recoveryScheduler（恢复副本）；lineage.store=活动会话的投影
    薄壳（公开动作转发）。注册表的拆件：单一写路径与活动投影=lineage-session-projection；
    改键=lineage-session-rekey；ghost remap 落库后的会话终态=lineage-session-remap（二者经
    lineage-session-core 契约读写注册表内部面）；keyed graph 单飞读=lineage-session-loader；
    异步回写的身份准入=lineage-writeback-admission；IO 未落定判据=lineage-io-phase；后台
    结构事件的全 registry 失效=lineage-folder-reconcile。
  - 撤销/重做（B4-B）：编辑单元 recorder=lineage-session-ops（十入口接线=lineage-edit-commands、
    悬浮笔记三操作=lineage-note-ops；历史项=受影响实体的可逆命令对，构造与历史栈纯函数
    =lineage-history-commands）；undo/redo=先 drain 再经 `lineage/history-unit` 在 main 单事务
    内执行反向写（lineage-history-unit）；过期历史项的标记与丢弃出口=lineage-history-stale
    +LineageStaleHistoryDrop；保存/撤销/重做命令状态=lineage-command-state-model（经
    use-lineage-command-state 供 LineageSaveButton 与 LineageHistoryButtons 消费）；快捷键
    =use-lineage-history-shortcuts；拖拽落位写的两态桥接=lineage-session-drag（注册表侧）
    +card-drag-registry（useCardDrag 的非 React 部分）。
- main 域 `services/lineage/`（边守卫单口 upsertEdge 七校验：自环/悬空端点/
  跨图/重复边/成环/via/端点锚校验拒——INV-27；多父放行、kind 恒 'manual'；
  floating-notes.service；撤销/重做的反向写=lineage-history-unit.service——一个 repo 事务
  内写前核对语义指纹、校验归属图并过最终图守卫，纯图守卫=lineage-history-guards）+
  `repos/lineage.repo(.rows)`+`lineage.write-guards.ts`（month/slot 归一+lineTypeNames
  校验）；精确恢复原语=`repos/lineage-history.repo`。
- 排序契约=lineageOrder 唯一纯函数（shared/models/lineage.ts，三消费面禁双实现）。
- AI 可读导出=corpus 会话第六件套 lineage.json（递归 alphabetical 键序，golden 锁定）。

**workspaces（课题隔离）**

- ADR-0018 库级分目录：`userData/workspaces/<课题 id>/` 各含 synapse.db+files/
  （完全隔离——去重/FTS/备份天然按课题）；课题指针=userData/workspace.json。
- main 装配=`workspace-layout.ts`（数据目录解析）+`data-layer.container.ts`
  （可重建 facade：switch=关旧库→重建→热换，busy 串行守卫）。
- legacy-fresh 双态启动：全新首启不建 workspaces/（库在 userData 根），二启
  迁移入 workspaces/default。
- 渲染域=WorkspacesPage 管理页（卡片列表/新建/行内改名/点卡切换；dirty 确认→
  IPC switch→location.reload）；默认课题引导态（三条件判定+升格三路，INV-87）。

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

**recovery 域（恢复副本）**

- ADR-0027：单一 main recovery 服务+`<userData>/recovery/<wsId>/` 单槽覆写+
  RECOVERY_REGISTRY 类型注册表（shared/recovery/schemas.ts）；takeOver 超越
  （token+epoch 双校验）；epoch 删除屏障。
- ADR-0029 never-settle 治理：常态写永不因超时取消/判败；renderer 双阈值看门狗
  （T_slow=10s 降级呈现/T_stuck=60s 逻辑弃置+ghost 迟到对账）；main serialize 链
  per-key save 深上界 D_max=8；三档 chip（缓慢/未确认/不可用）。文件面保证：
  每（工作区,类型）单槽覆写；tmp 写全后 rename 原子替换；槽文件 0600；
  持久性=进程崩溃级（不承诺掉电）。关闭握手=main 状态机（close 一律
  preventDefault+flush-first；超时降级 confirm；取消经 quit-flush-abort
  解冻帧+bridge 有界复位——ADR-0026/INV-22）。
- renderer 调度器（`src/renderer/features/lineage/recovery*`）：recoveryScheduler 只留
  token/gen 与组合装配；单槽写面派发（300ms trailing 节流、单飞、最新快照合流）
  =recovery-dispatch；触发面、订阅/状态读面与装配入参契约 RecoverySchedulerInit
  =recovery-scheduler-triggers；recoveryEntry 的呈现态与两端端口契约类型（RecoveryUiState/
  SchedulerPorts/RecoveryEntryHost）=recovery-entry-model（纯类型件，entry 原名再导出）。
  同批拆件：owner 状态机=recovery-owner（裁决回执准入=recovery-owner-decision）；clean/
  drain/release/workspace reset=recovery-clean-lifecycle；降级与探针编排
  =recovery-probe-controller；恢复决策流=recovery-restore-flow；宿主装配
  =recovery-host-ports；确认框文案=recovery-decision-view。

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
build，与 CI 的共有检查同口径，不含 e2e 和覆盖率。

`test` 调用 Vitest 2.1.9。`vitest.config.ts` 以 `fileParallelism: Boolean(CI)`
控制并发：非 CI 环境为 false，逐文件串行且保持文件隔离，以降低本地内存峰值；
CI 环境为 true，启用 Vitest 文件并行，不另设第二份测试配置。

- quality 多段：占位/乱码/跨域/行数分级（repo≤300·组件≤250·CSS 450·测试件
  ≤500 物理行＋存量锁定清单 scripts/test-len-locks.json——F-TESTLEN-01，62 件
  锁现值只许降不许升）/分层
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

- 每个文件头部五层规约（行为/接口/架构/生命周期/文化）=自包含任务书。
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

决策正文=`docs/adr/`（背景/候选/裁决/后果+随件修订记录）。未建正件的编号其
决策单源在注记列。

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
| 0026 | 关闭入口无条件握手化 | docs/adr/（细节=docs/design/2026-10-18_f-visfb64-design.md） |
| 0027 | 恢复副本统一管理 | docs/adr/ |
| 0028 | 时间线布局最小宽度（577px 地板） | 仓外档案区 scripts-audits/20261019-fvisfb67-impl/closeout-drafts.md（自标 ADR 草案——正式正文未建档，如需正式化须补立正件） |
| 0029 | 恢复副本常态写 never-settle 治理 | 仓外档案区 scripts-audits/20261020-nightb/recoV01/（design-v2.md+design-final-r3.md） |
| 0030 | 迁移链基线压缩（001–025 并单件 026） | 仓外档案区 scripts-audits/20261020-snapclean01/design-v2-final.md |
| 0031 | zod 3→4 安全升级 | docs/adr/ |
| 0032 | 两域保存/撤销核心（定稿≠落库·可逆历史·per-folder 会话——B4） | docs/adr/ |
| 0034 | 统一撤销历史契约与 reader 装配（共享栈/registry/run/reader 条件写） | docs/adr/ |
| 0035 | Linux 真窗测试使用私有窗口管理器 | [ADR-0035](adr/0035-linux-e2e-window-manager.md) |
| 0036 | 页面写入权限、当前文件夹与定稿范围（提议） | [ADR-0036](adr/0036-active-folder-scope.md) |

跨模块不变量=docs/invariants.md（「什么必须永远成立」；ADR 记「为什么」）。

## 6. 质量目标、已知风险与术语

**质量目标**

- `npm run verify` 全绿=合并门槛（共有检查与 CI 同口径——CI 另跑覆盖率与
  e2e）；收尾 push 后以 CI conclusion 复核（完成定义条款）。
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
