# 安全设计（security）

对照 Electron 官方 Security Checklist 落地；机检项在 CI，人检项在文末审查清单。

## 1. 进程隔离（机检：tests/security/web-preferences.test.ts）

- `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`、`webviewTag: false`、`navigateOnDragDrop: false`、`nodeIntegrationInWorker: false`、`allowRunningInsecureContent: false`、`experimentalFeatures: false`（九旗——main-window.ts 单源）
- preload 仅经 contextBridge 暴露白名单方法：常规 `api` 由 `API_SURFACE` 生成，拖拽文件和课题历史分别经专用桥 `apiDrag`、`apiHistoryIsolation`。桥名中的 Isolation 不代表测试开关。页面拿不到 `ipcRenderer`，也不能指定任意通道。
- devTools 仅开发模式

## 2. 内容边界（机检：CSP 断言）

- 只加载本地内容（打包产物 / dev server）；`will-navigate` 阻止（唯一例外=同 URL 重载——课题切换 location.reload）；`setWindowOpenHandler` 一律 deny；权限请求最小放行清单仅 `clipboard-sanitized-write`（其余全拒）
- CSP：`default-src 'self'; script-src 'self'; worker-src 'self' blob:(pdf.js); style-src 'self' 'unsafe-inline'; img-src 'self' app-file: data: blob:; font-src 'self' data:; connect-src 'self' app-file:(受管文件协议，阅读器取数通道); object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`
- 无 unsafe-eval；无 iframe 嵌套内容
- 笔记正文一律按不可信文本处理。总评、批注和独立悬浮笔记分别传入正文，不扫描 PDF、引文、自动评估或整个页面。共享预览只将通过[单式检查](adr/0038-note-formula-rendering.md#内容与资源限制)的表达式交给本地排版器，拒绝宏定义、外链、外部资源、HTML 和样式命令。失败回显带界符的原文，不记录原文或排版异常内容。悬浮笔记只在当前聚焦的原输入框执行纯文本 `insertText`。复制只向剪贴板写当前原串，不读取剪贴板；粘贴仍由原编辑框接收。不扩展权限或 CSP。见 `tests/security/note-formula.test.ts`、INV-211。

## 3. IPC 与注入防护（机检：契约/单测）

- 通道全显式注册；请求 zod `.strict()` 校验（未知字段拒绝）；类型保护不得删除
- 主进程经 `register.ts` 的调用处理器校验请求。常规推送按 `api-surface.ts` 的事件清单在 preload 接收侧 `safeParse`，畸形帧告警并丢弃，订阅保持。退出握手丢帧的超时及复位见 INV-22、82。
- 课题历史只开放 `src/preload/topic-isolation.ts` 的具名方法与可退订的淘汰通知。主进程通过 `src/main/ipc/topic-isolation.ts` 和共享严格契约核验请求及结算数据；`start` 返回该活动代的快照和已连续确认的末号，不暴露请求账本，也不接受调用端指定的确认起点。通知在主进程发出前和 preload 交付前校验。原号重试不免除身份、载荷及业务条件检查，详见 [ADR-0034](adr/0034-unified-undo-history.md)。
- SQL 全预编译参数化；FTS 输入经 `escapeFtsQuery`（注入向量集在 tests/unit/db/fts.test.ts）
- renderer 永不接触文件路径；`app-file://` 只接受 paperId（字符白名单）→ 查库 → `path.resolve` + 受管根前缀校验（攻击向量集在 tests/unit/protocol）；响应 ACAO 头仅对 Origin='null' 或 localhost/127.0.0.1 回显（未命中静默不加头）
- 例外（登记）：`export` 响应里的 `filePath` 是用户刚在系统保存对话框里选的路径，main→renderer 方向回显用于 UI 反馈，不构成注入向量（schemas.ts `exportResSchema`；受信边界清单见 INV-07）
- 写盘路径仅两来源：main 侧系统对话框（dialogs.ts）+ 拖拽 File 经 preload webUtils 解析（`apiDrag` 单口；路径串不出 preload 堆，fromPaths 通道对 renderer 隐藏）
- 受控测试接缝（F-TESTSYS-01 T3，仅 Linux＋未打包＋显式 G0 凭据在场才装配）：受控 main 消费的测试输入只有三类——G0 已验凭据（`SYNAPSE_G0_*`，三方对账=controlled-identity 单源）、attempt 登记文档（`<root>/attempts/<id>.json`，0600 单链、创建签名对账）、对话框 FIFO（`dialog-script.jsonl`，固定结构/有界 16 行/固定名）。三者都是 main 进程读的私有普通文件，**不是 renderer 的第三种输入**：renderer 的输入面不变（IPC 通道清单零新增、schema 零放宽），「私有路径只交给 main 侧对话框出口」不变。受控模式下 native-dialog-policy 零原生下探——open/save/非 quit message 只消费 attempt FIFO 安排（未安排/错 kind/重复消费/非法脚本/余量未用/写证失败=violation 独立落盘，不默认取消不默认成功）、quit 确认只走 auto 档或 FIFO、errorBox 记 violation 不下探；普通用户/打包/Windows legacy 不装任何受控接缝（prepareControlledMain 判 normal=零盘读零注册，原错误框与锁时序保留）。资格硬拒（凭据/attempt/绑定不符）出口=仅同步 stderr＋非零退出，不触锁、不触框、不注册
- 出网重定向一律不跟随（`redirect: 'error'`）：白名单外 3xx 目标零请求，防 SSRF/开放重定向

## 4. 外链与网络

- `shell.openExternal` 只经 `openExternalGuarded`（https + 拒绝 localhost/私网/IP 字面量/带凭据 URL）
- 出网仅 3 个白名单 host（CrossRef/OpenAlex/arXiv，清单单源=src/shared/constants.ts），http-client 强制校验；超时 + 退避 + 礼貌 UA
- 零遥测零分析；核心功能离线可用；Settings 页披露网络行为与诊断

## 5. 供应链

- `package-lock.json` 入库，`npm ci` 冻结安装。直接运行时依赖共 7 个（better-sqlite3、katex、pdfjs-dist、react、react-dom、zod、zustand），预算 ≤15，版本精确固定。Electron 在 devDependencies 精确固定版本，随构建进入产物。
- KaTeX 的浏览器模块不导入命令行依赖。锁定版本、字体、压缩后声明和安装目录按 [ADR-0038](adr/0038-note-formula-rendering.md#依赖与构建边界) 分别核实。
- 依赖变更需 `[dep-change]` 提交尾注（CI 检查）；新依赖需 ADR；CI `npm audit --omit=dev --audit-level=high`
- Actions 钉主版本
- Electron 44.4.3（当期支持线，升级门流程见 ADR-0006；44 于 2027-03-02 出支持线，打包发布前复核）

## 6. 数据

- PDF 视为不可信输入：仅在沙箱 renderer 的 pdf.js 中解析，main 只做字节搬运（魔数校验）
- 本地数据（SQLite + 受管文件）在 userData；无云上传；sha256 去重兼作完整性指纹

## 审查清单（人检，提交前过一遍）

- [ ] 无新增出网 host / 无绕过 http-client 的 fetch
- [ ] 无 renderer 持有路径/Node API
- [ ] 新 IPC 通道走了 api-surface（而非裸 ipcMain.on）
- [ ] 错误消息不含堆栈/内部路径（跨 IPC 只传 Result）
