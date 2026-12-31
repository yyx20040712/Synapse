# 开发指南（DEVELOPMENT）

面向两类读者：人类作者 与 领工单的 AI。AI 请先读 `AGENTS.md`。

## 1. 日常命令（按场景选入口）

| 场景 | 入口 | 判据与边界 |
| --- | --- | --- |
| 定向测试：纯逻辑、IPC 契约、安全策略、repo/service、组件交互 | `npm test -- <实际测试文件路径...>`；类型另跑 `npm run typecheck` | 契约见 `tests/contracts/`，安全见 `tests/security/`，真实 SQLite 事务见 `tests/unit/services/folders-delete-domain.test.ts`；组件交互在 jsdom 测用户可读状态（如 `tests/unit/renderer/split-pane.test.tsx`） |
| 全量 Vitest | `npm run test` | 非 CI 默认用 1 个 worker 串行执行测试文件，文件间仍相互隔离；CI 沿用 Vitest 默认并行度 |
| 阶段收口、集成 | `npm run verify` | quality → tickets → lint → typecheck → 全量 Vitest → build；不含真窗、覆盖率和依赖审计 |
| Linux 常规真窗：跨进程行为、真实页面、窗口 | `bash scripts/run-e2e-1024.sh npm run test:e2e` | 后台私有 1024×768 Xvfb 和 Openbox，独立 D-Bus 和私有 XDG/TMP，不占用户桌面。`test:e2e` 自带 build，只跑 `app`；跑后查 `test-results/round-summary-latest.json` 和 `test-results/first-failure-latest/`（下一有首败轮替换，见 §5「查首败与重试」） |
| 专项：显式历史回归 | `node scripts/run-history-e2e.mjs --group w2`（w3…w8 单选同式）或 `--group all`（W2–W8 单一串行入口，Linux 内部逐 PW 调用自套 `run-e2e-1024` 包装）；`npm run test:e2e:all` 显式含 `probe` project | 默认构建不启动历史用例；`app` project 内历史用例默认跳过，跳过不按通过计；入口排他建包根 `.e2e-history-builds/`（已存在即使为空即停、退出码 3，失败/中断留置按名人工处置），每格证据在 `test-results/history-e2e/<runId>/<组档>/`（判据见 §5「历史 e2e 串行入口」） |
| CI e2e 证据取回（Windows CI 门，无需本地命令） | 推送 `main` 或创建、更新 PR 时按 `.github/workflows/ci.yml` 运行；只推开发分支不触发。取回=GitHub Actions run 页下载 artifact `e2e-evidence-verify-<run_id>-<attempt>`（保留 7 天） | artifact=已核证据包：reader/full/历史各轮经即时取件＋末位完整性检查后才上传（构建前失败无 PW 轮则不传）；包内含逐轮小摘要与首败指针（INV-200），成功轮仍可能有首败（retryPass 面——首败档绝不改写为通过） |
| Windows 安装包验证 | `npm run dist` → `npm run smoke:installer -- --installer <安装包路径> --check-resources` | 核对同版安装、进程存活、资源与卸载（§7），不发布；升级和断网使用另验 |

开发模式（HMR）：`npm run dev`。

按交付范围选择验证，不给任务另建分级台账：

- 只读调查说明依据与未验项。纯文档检查引用、机器标题、UTF-8 和差异；涉及工单、治理规则或计划时跑 `npm run quality:check`、`npm run tickets:check` 并核对受影响的机器输入。样式改动核真实渲染、文字与交互，不能以源码推断画面。
- 局部实现先跑对应测试，按影响加类型、lint、相邻回归和真实入口验证；核心模块修前修后分别核对。新增测试须能识别目标错误。共享协议、存储、跨模块异步和数据保护还要覆盖真实调用者、失败路径及已有安全反例。计划点名的强制验证不因改动小而免除。
- 上述结果支持授权范围内的本地分步提交。阶段指计划中约定的、可独立交验的行为集合，不等于每个中间提交。阶段收口或集成对同一终态跑一次 `npm run verify`，不叠跑全量 `npm run test`，再按计划验证专项和真窗。同版已验证的结果可以复用，改动后复核受影响面，不能拿不同版本拼成同版通过。

各轮（含真窗）串行。核对实际执行文件、题名、数量和结果，零执行不算通过。

将标准输出和标准错误写入日志，命令结束后立即把原始退出码记入日志。`verify`
以日志中记录的退出码为准。只对已写完的日志用 `grep`、`head`，避免管道提前关闭
导致测试父进程过早退出；筛选结果不能代替退出码。

Xvfb 只用于 Linux Electron 真窗，内层命令和外层会话都成功才算通过。Windows、
`npm run verify` 和 Vitest 不套此包装：额外重定向 TMP 可能让 Vitest 中的 T1
专项私有根路径超过 67 个 UTF-8 字节。

### 受控真窗槽位的核验与释放

**本项目会话结束前执行 `node scripts/g0-round.mjs close`。** 发起命令已在每轮结束时清理，`close` 只读当前项目和会话的回执，重复执行不会重删，也不触发测试。无需手工登记轮号。退出码 `0` 表示没有待处理轮次（含未跑真窗），不表示测试通过；`1` 表示有遗漏或核验失败，`2` 表示参数错误或 Linux 下没有会话标识。不接受指定路径、会话或槽号。非 Linux 不使用此槽位机制。

失败由发起会话核实，按影响定向修复、复验，简记失败项、处理结果和未解决的问题。已定位并解决的偶发失败不写长报告，不按出现次数触发重跑、开票或更改测试规则。原始失败和退出码保留；收尾状态与测试结论分别报告。

G0 是 Linux 真窗每轮使用的测试目录。签发时排他新建槽，不接管已有目录。普通轮和历史每格由父层[按轮留证](#linux-真窗单轮证据)并自动收尾，不等会话结束或下一轮启动。子进程可复用同轮凭据，没有独立处置权。

跑前可执行 `node scripts/g0-round.mjs status app`，历史组用 `node scripts/g0-round.mjs status --group w7`（按需换为其他组或 `all`）。这是独立的只读检查，不启动测试、不占槽、不建档、不读取旧槽内容。

- `slots` 按组清单计所需格数 `needed`，不假定中途能移存。`free` 是空槽名数，`shortage` 是缺口；目录异常或不可读时两者为 `null`。`disk` 只查专用盘与系统临时盘的余量门槛，不做槽内用量统计。
- `visibility` 只报告本次能识别的同用户非僵尸进程数 `examined` 和各类读取缺口 `unavailable`。`status`、`fd`、`locations`、`maps` 分别对应进程状态与属主、描述符、工作目录等位置、内存映射，`tables` 对应套接字表与挂载表。缺口可重叠，不能相加当作进程数。检查本身未完成时为 `null`。
- `status` 退出码 `2` 表示参数错误；依次报告 `1`（槽或盘状态未知、平台不支持）、`3`（空槽不足或低盘）、`4`（进程可见性受限或未知）。`0` 表示此次未见障碍。预检不代替正式签发、预算复检或轮后核验；`4` 不一定阻止清理，受限进程按下节的本轮记录逐项判断。

**用户点名废弃的旧测试环境。** 用户已知旧轮缺证或系统可见性受限，仍明确指定原轮并要求直接删除时，由主控按该次清单逐项人工处理，不要求补齐旧审计或证明所有桌面进程均可见。先在保护入口内核对原项目、轮号和目录实物，检查测试进程及可见占用；身份不符、仍在使用或越界即停。排他移存并复核后只删除所指定环境的 `tmp`、`xdg`，保留原始结果、回执和尝试登记。不改写原判读或停用核验，不把这次授权用于同名新槽、其他轮次或默认自动处置。

不得批量清空、按时间过期、认领未知轮次、解除预算或终止其他任务。上述授权不含历史建包根、显示包装目录、其他临时目录、旧恢复文件、用户数据库、PDF、快照、密钥或备份。各类目录仍按其本来规则处理。

### Linux 真窗单轮证据

本机 `bash scripts/run-e2e-1024.sh npm run test:e2e` 和 `node scripts/run-history-e2e.mjs --group …` 的每个执行格分别留证。CI、显式 CI 取件暂存、`--list`、其他包装命令和非 Linux 不接入。普通轮等私有显示会话真正退出并固定内外码；历史格等子进程退出码和原判读确定后、下一格启动前再收尾。判读和 CI 取件均不重跑。

`[G0 单轮留证]` 报告 `callId` 和证据目录。仓外根为 `~/synapse-archive/scripts-audits/g0-rounds/`；有 `ZCODE_SESSION_ID` 时，按项目实路径和会话号的摘要分组到 `sessions/<摘要>/<调用号>/evidence/`，否则在 `<调用号>/evidence/` 留证，不从其他会话推断结果。`slot: null` 表示未核实归属，不表示没有占槽。会话号、调用号和槽名都不授予清理权。

`request.json` 记录原命令、项目、父进程和已有槽的身份；`issued.json` 关联本次新签发的 G0 和启动账本两种轮号，历史格的账本由历史入口而非签发者创建。`issued.json`、`retained.json` 分别记录签发和收口时回执的身份与摘要，不传递凭据。`outcome.json` 保留原码、可观察的信号、取消和原判读。目录和文件分别限本用户读写（0700、0600），不得上传原始私有回执。

先看 `checks.json` 的 `gaps`（原始缺口）和 `errors`（留证错误），再按 `manifest.json` 复核原件。轮摘要的 `evidence.complete` 不代表每个首败附件都已保存。父层按 [INV-200](invariants.md) 核对整轮附件额度。因额度不足略过的附件在 `gaps` 中逐件列出首案哈希、附件名、字节数和当时余额。用哈希查 `first/<哈希>/case.json` 和错误正文。原档标记 `omitted-round-cap` 的附件没有存储指针，不从当前路径补读；后续存下的小附件仍须核对。

附件超限不打断进程对账。用例审计记录工作进程 `workerPid`，包括首败和重试。父层核对签发者、工作进程、应用启动与实际退出；直接启动使用自身退出记录，不补造启动账本。历史入口的父进程还要继续运行，不算本格应退出的签发者。进程记录能完整对应时，`checks.json` 列出本轮要检查的 `pids`。这份名单不证明已停用，也不能消除附件缺口。超限轮的 `decision.json` 仍记 `check.complete: false`，按[处置条件](#真窗自动回收的目标与启用条件)至多移存隔离，不删除临时环境。

应用 profile 按尝试登记。独立导出目录、模拟主目录和旧根监测哨兵由 `newCaseDirectory` 在创建时绑定到本轮、用例与重试号。本机 Linux 受控真窗每次调用 `_electron.launch` 前也用它新建独立的 `artifactsDir`，重启和重试不共用。未登记的目录不按名称认领。

`decision.json` 记录处置前的判定。`check.bound` 表示整槽归属核实，`check.idle` 表示停用核实，`storage.tree` 是清单摘要。`recommendation` 为 `retain` 时不执行自动处置，不生成 `result.json`；其他建议不代表执行成功，实际结果查同一调用目录下的 `result.json`。原判定留置、经用户点名后人工清理的，`close` 核实移存后的目录身份、原回执与剩余内容，不改写原判定，不按槽名重试。

未封账不补封；原件本来就缺失、证据复制或复读失败、目录核验失败分开记录，均不改当轮结论。只有下一格可能覆盖尚未独立保全的唯一原件时才停止启动：已过格保留通过，未启动格记未运行，历史组按启动前证据故障返回 1。

### 真窗自动回收的目标与启用条件

**本机 Linux 受控入口默认启用。** 本轮父层在签发前记录已受限的外部进程。仅当系统启动标识、PID、启动时刻、外部进程组和检查进程组均不变，且受限类别与原记录一致时，原有受限项不单独阻断。检查可见的句柄、位置、映射、套接字与挂载，不按进程名跳过；新增受限、同组、身份不明和登记进程未退出都不能放行。没有本轮记录时严格核验，不从磁盘恢复豁免。

1. 用例无论成功或失败都先结束自己启动的应用，等待实际退出后再审计。故障模拟保留原有终止方式。只为实际需要的对话框安排应答；未消费、退出缺证和其他违规仍按原判据报告，不补封或忽略。
2. 先保存可复核的命令、退出码、轮摘要、用例审计、启动账本、首败和必要诊断。历史组按格保存原件。沿用上节身份、占用、凭据失效、同盘移存和复核要求。预期强退须核对具体用例、启动身份与终止信号；特殊对象须能证明来源、类型及已停止使用，不跟随符号链接，不凭文件名放行。
3. **已完整结束**：不论用例成功还是失败，证据存妥并核实归属、停用后，排他移存整槽，复核后按清单删除该轮的 `tmp` 和 `xdg`，不保留整套临时环境。保留原判读、退出码、首败、回执、尝试登记和独立证据。**审计不完整**：只有原始证据和缺口已保存、归属及停用另有充分证明时才可移存隔离，不删除。**中断或无法证明安全**：原位保留并报告原因。处置异常单列，不改测试结果。
4. 新测试不接管存量。用户点名废弃的旧测试环境按[逐轮核验规则](#受控真窗槽位的核验与释放)单独处理。移存批准不等于删除批准；非测试数据和其他目录不在回收范围内。

父层使用一次性内存凭据和固定目录描述符调用系统 `python3 -I`。移存前后重验本轮目录、原件、进程占用和旁槽，按 [ADR-0037](adr/0037-linux-g0-exclusive-move.md) 在同一文件系统排他换名。执行中断时只记录已完成的动作，不按原槽名重试。槽名释放、解除引用的文件块和磁盘余量分别计算。

## 2. 领工单流程（弱模型）

1. `tickets/registry.ts` 找 `open + weak` 工单；打开工单文件——**头部五层规约即任务书**。
2. 找到对应测试（规约头「文化层」写了路径），先读测试再写实现。
3. 只改该文件。实现完成后删除 `unimplementedObject` / 占位 JSX / `NotImplementedError`。
4. `npm run verify` 绿 → 停下等人类审查。**禁止**：改测试、改 shared、改配置、加依赖、顺手做别的工单。
5. 人类更新 registry 状态（`open → done`）→ 该工单测试自动激活 → 提交。

## 3. 本仓库惯用法速查（防幻觉）

- **取数据**：`import { api, unwrap } from '../../api/client'`；`await unwrap(api.library.list({...}))`，失败抛 `ApiClientError`（catch 后 toast）。
- **Result 形状**：service 内抛错（`DomainError` 带 code），`register` 统一折叠；renderer 永远拿 Result。
- **新 IPC 通道**：主桥更新 `src/shared/ipc/api-surface.ts` 和对应域的 `ipc/schemas.ts`、`ipc/ai-schemas.ts` 或 `models/` 校验；独立历史桥的共享契约在 `src/shared/history/`。共享面变更须在提交说明中申报。
- **SQL**：`db.prepare('... WHERE id = ?').run(id)`；FTS 匹配串必须 `escapeFtsQuery(userInput)`。
- **多表写入**：service 层组合多条写入必须 `repos.withTransaction(() => {...})` 包裹
  （attach 失败整体回滚，防「failed 的文献已入库且 sha 被占用」半写状态）。
- **时间/ID**：`new Date().toISOString()` / `crypto.randomUUID()`。
- **样式**：颜色一律 `var(--accent)` 等主题变量（theme.css）；Tailwind 只用于布局类（flex/p-2/text-sm）。
- **zod**：一律 `.strict()`；带默认值字段在 z.input 侧可省略。
- **片段/标注排序**：一切排序消费 `sortByDocumentOrder`（`@shared/annotation-order`，
  INV-24 单源——禁字符串字典序比较）；「页码:序号」字符串仅显示用。
- **笔记保存状态显示**：`deriveSaveStatus`/`detectSaveFailed` 在
  `renderer/shared/save-status.ts`（单一推导点；消费方禁本地另推）。
- **Toast 在 .ts（非组件）消费**：`import { showToast } from '.../shared/ui/toast-store'`
  （组件才走 Toast.tsx 再导出——typecheck 拦 .ts import .tsx 一向；反向由评审承载）。
- **锚点跳转**：一切「跳到某标注」经 `locateAnchor`（reader/anchor-locate.ts，
  INV-20 单入口三层防线 exact/page/paper）——禁各写降级。
- **不要**：axios/dayjs/lodash/immer——用原生 fetch/Date/展开运算符/Zustand set。

## 4. 覆盖率门槛（现状；改 vitest.config.ts 须在提交说明申报）

- 全局（lines/statements/functions/branches）：≥70
- repos 层：≥85
- renderer 逻辑层（.ts，非组件）：≥60；`.tsx` 组件不纳入，由 e2e 覆盖

## 5. 排错

- 内存不足（OOM）：保留失败日志和退出码，先查可用内存和并发任务，排除资源
  争用后从定向测试恢复，不原样重跑全量。
- Vitest 报 window 未定义：renderer store 测试须先 `vi.stubGlobal('window', { api: 桩 })` 再动态 import。
- Linux 真窗启动失败：按 [DEV-SETUP §5](DEV-SETUP.md) 核对工具和私有目录。
  Xvfb 只提供显示，最大化和还原由本轮 Openbox 执行。窗口管理器未就绪或异常
  退出时检查包装的错误信息和内外退出码，不改用宿主桌面或裸 Xvfb 重跑。
  历史回归入口已逐次调用包装，不再外套。正常退出时包装停止本轮 Openbox 并
  清理本轮私有目录；SIGKILL 等强杀可能留置 `/tmp/run-e2e-1024.*`，按 INV-199
  记名人工核对处置。
- e2e 的 `SYNAPSE_USER_DATA` 是一次性 mkdtemp 目录，用例级不回收；跨轮自动清扫
  已退役（INV-199）：be57caef 时期「每轮 e2e 启动删 /tmp synapse-* 陈旧目录」的
  调用不再执行。24h/前缀纯函数与其合约测试原样保留于 tests/utils/e2e-userdata-sweep.ts
  （现无调用方）；`/tmp` 历史遗留需人工核对后手动清理。
- `node scripts/run-test-round.mjs` 跑固定的无 Electron 专项并在全部使用者退出后
  回收本轮目录（缺校准记录则退出 4 并保留，见 DEV-SETUP「一次性测试轮入口」）。
  本机 Linux 真窗包装和历史各格的 G0 收尾见[单轮证据](#linux-真窗单轮证据)。
  Vitest、未经过包装的普通命令和跨轮目录不属于 G0 自动清理范围。
- Windows 预期强退（F-WINEXIT-01）：T4N-01 和 T4C-05 至 08 只对要终止的业务实例使用
  `launchForKill()`。当前 Playwright 在 Windows 上默认启动命令外壳。
  `tests/utils/windows-writer-launch.ts` 只在本次平台启动中将匹配本例目录、程序与完整参数的调用
  换成同参直启。首窗必须确认启动句柄、主进程号和数据目录都对应本例，才可开始业务操作。
  强退仍由原句柄发信号并核实真实退出，不按诊断进程号另行终止。升级 Node 或 Playwright 后
  复核这组用例，参数或身份不符时停报，不能用关窗或仅外壳退出替代。
- 受控 Linux 启动链（F-TESTSYS-01 T3，2026-12-03 交付）：Linux 执行时 CLI
  globalSetup 在 T2 外层轮 early return 之前经 `tests/utils/g0-owner.ts`
  签发/复用 G0 轮（部分/错误字段硬拒；`--list` 收集模式不签发；签发失败=直接
  红，不回落 legacy），envPatch（SYNAPSE_G0_*＋TMPDIR/TEMP/TMP/XDG）贯穿
  worker；每次真实 launch 经 `tests/utils/controlled-attempt.ts` 排他创建
  attempt 目录＋profile（userData），spawn 前二次核验，受控字段最后盖回
  （extraEnv 不得篡改 G0/T3/TMP/XDG）。受控 main（`src/main/controlled-fatal.ts`
  ＋`native-dialog-policy.ts`，仅 Linux＋未打包＋显式凭据）消费 G0 三方对账、
  发布 armed/terminal 协议文件。Linux 按实际开框动作分别安排应答；测试取消或确认时
  在动作前排入指定选择。失败清理可以为同一受控实例恢复启动器的自动确认，不清空
  既有队列；未消费、错种类、写证失败和原生下探仍记违规。Windows 的记录桩必须在
  检查零次调用前安装，同一组动作保留累计计数。
  `tests/utils/controlled-case.ts` 的自动夹具（`@playwright/test` 的 tsconfig 精确映射，
  仅 Linux 生效）在用例收尾时处理本次重试中已取得句柄的应用，先关闭尚未关闭的实例，
  已在关闭中的不重复请求。有界等待真实退出，再采样、收集并附 `t3-case-audit`。
  关闭返回或发出终止信号都不能替代退出事实。缺退出、缺必要证据或有违规时不封账，
  原业务首败保留，后到的账本行不补封。`fatal-probe-driver.ts` 的直接启动单列，
  确认文件发布失败也等待退出，不伪造 T2 行。预期强退的 `g0-expected-kill` 附件
  分列本次实例的意图、发送结果和实际退出，不能仅凭 `phase=killed` 判为预期强退。
  本机单轮留证时，意图还记录发信号前登记的 profile、锁链接原文、临时目录及该进程
  持有的监听套接字身份。同库重开可能清除旧链接。收尾不跟随链接，只核对仍在的成套
  原件；观察失败、身份不符或只剩部分对象时留置，不补证、不清锁。
  以上受控接缝不改变 Windows、打包或裸启行为。`SYNAPSE_T3_COST_PROBE=1` 时
  五阶段采样（before-profile/before-spawn/first-window/after-close/
  owner-retained），CLI 收口输出 `T3_PILOT_RETAIN` 行。准入按 [INV-199](invariants.md)
  核对实测占用和可用空间。单槽或合计占用达到上限即拒绝新工作；两盘余量低于
  各自下限才拒绝，等于下限可通过该项。已启动的进程不会因此被终止。
- 历史 e2e 串行入口（F-TESTSYS-01 T4 ③-B）：`node scripts/run-history-e2e.mjs
  --group wN|all` 是 W2–W8 的唯一显式入口（旧七个 run-wN-isolation-e2e.mjs 已
  撤）。选择协议单值=`SYNAPSE_HISTORY_E2E_CELL`（清单 10 组档之一）＋
  `SYNAPSE_HISTORY_E2E_RUN_ID`（入口自生成 UUID）；半套、旧 `SYNAPSE_Wn_*_E2E=1`
  启用位、非法 CELL/RUN_ID 一律报错零启动。排他建包根
  `<仓根>/.e2e-history-builds/` 非递归 mkdir，已存在（即使为空）首次 build 前
  即停（退出码 3）；成功只写 `<根>/<runId>/{isolation,regular}`，入口
  （main/preload/renderer）齐备后才写私有包再启动；runner 对建包根无递归删除
  权、不认领上轮——失败/中断留置并报非零，下一轮前由创建者核对证据后按名
  释放（INV-199 的 T1/G0 回收权限不变，历史入口不接入任何跨轮回收）。每格
  证据（pw.json、子码、T2 执行轮）在 `test-results/history-e2e/<runId>/<组档>/`，
  PW 输出叶=`test-results/run-<runId>-<组档>`。判据不写第二本账：所选文件均出
  现、本档按原业务断言 passed、反档守卫 skipped、T2 账本有真实 `outcome=ok`
  行、Linux 逐题 `t3-case-audit` 有自有 ok 行且尝试键与本轮账本双向一致；
  缺报告/启用题全跳/缺证非零，首败保留组/档/标题/子码/证据路径。每格轮摘要
  随格落盘（外部父轮完整摘要收口，成功与失败格都收口——失败格摘要缺证只追加
  进诊断、不改子码透传）：reporter exit 摘要步把当次 RoundSummaryInput 编码后
  原样快照到 `test-results/round-summary-input-latest.json`（Buffer 附件显式
  标记为 base64 形态，父层读回恢复 Buffer——附件判读与子层直构同判），父层在
  轮 end 后核对 runId、覆盖父层才知字段（子码/round-end 内码/本格轮目录）后
  复用同一 buildRoundSummary 把完整摘要写进该格
  `test-results/history-e2e/<runId>/<组档>/round-summary-latest.json`——快照缺
  失/形状非法/轮号不符记 reason 不采用（不造假摘要）。构建和 PW 子环境由
  `history-e2e-runner-core.mjs` 的 `cleanEnv` 过滤：剥离父层 `SYNAPSE_*`、`CI`、
  `PW_*` 和 `T4_LEGACY_EVIDENCE`，保留桌面、显示与语言环境。只给隔离构建加
  `SYNAPSE_BUILD_HISTORY_ISOLATION=1`。PW 由本格另注入历史组档、启动账本、
  `PW_RUN_STAMP=<runId>-<组档>` 和报告位置，不继承父层 G0 凭据。本机逐格留证时，
  父层只另传本格新建的 `SYNAPSE_E2E_CALL_ID`，不传处置权限。Linux 仍由
  [私有显示包装](adr/0035-linux-e2e-window-manager.md)重建显示和总线，不回落宿主桌面。
  包装只回传原值；`history-e2e-runner-cell.mjs` 结束账本、写父摘要，按原顺序取件和判读。
  `history-e2e-runner-core.mjs` 等本格收尾后才决定是否启动下一格。
- e2e 启动统一走启动器 `tests/utils/e2e-launch.ts`（[F-TESTSYS-01 T2]）：常规档
  与隔离/常规负向各私有档共用同一生命周期策略——launch 无句柄段 30s 到界直抛
  （迟到实例恰补杀一次，不重试；平台默认 180s 握手后备在位，其迟到拒绝写
  `late-fail` 行留证；kill 返回值=信号是否发出而非退出确认：SIGKILL 返回 true
  写 `late-kill` 行=已发出 SIGKILL、未确认进程退出，SIGKILL 返回 false 写
  `late-kill-unconfirmed` 行=信号未发出、保留已知 PID，句柄已失效（退出后
  process() 抛 TypeError）同写 `late-kill-unconfirmed`）；firstWindow 有句柄段
  30s 到界杀自己的实例，确认退出后同 userData 恰重试一次，再次超时走红；
  确定性启动失败不重试。受控重试复用逻辑启动号，不复用前次的环境对象和
  `attemptId`。`LAUNCH-HANG-RETRY` 表示进入重试分支，是否实际发起第二次启动
  还须核对该启动号的尝试与结果行。应用退出后不再查询框架句柄（Playwright 的
  dispatcher 随进程退出销毁——退出观察只用兑现瞬间缓存的一次性句柄/PID）。
  各档产物口径不变：常规=`out/main/index.js`＋context 60s 默认超时；私有档=历史
  入口（`scripts/run-history-e2e.mjs`）按固定布局构建的
  `.e2e-history-builds/<runId>/<档>` cwd＋`args:['.']`＋rollout＋DOMContentLoaded
  等待。e2e 代码不得再直接调 `_electron.launch`（新启动面一律走 `launchSynapse`）。
- 启动事件与轮记录（T4 守卫验收与 T5 汇总的取证面）：每次尝试在实际调
  `_electron.launch` 之前写 `launch_attempt` 行、结束时写 `launch_outcome` 行
  （单调耗时/已知 PID/退出状态）；每次逻辑启动带跨进程唯一的 `launchId`
  （会话前缀＋进程内序号——两个独立进程绑同一父轮不再同号），尝试与结果经
  （runId, launchId, attempt）唯一关联，同一逻辑启动的策略重试共用同一
  launchId。应用进程退出（显式 close、worker teardown 关闭、崩溃）由启动器
  兑现即武装的退出观察写 `app-exit` 结果行：带退出阶段 `phase`
  （killed=信号终止，信号优先于一切 close 起源／close=测试体显式关闭——close
  已调用且栈可归因测试帧／worker-teardown=平台收尾关闭——仅当 close 已调用且
  栈可归因 Playwright 内核帧，只作栈归属标签／unknown=优雅退出但不可归因：无
  close() 调用观测，或 close 已调用但无可归因帧——探针实测 worker teardown
  （服务端关闭）与显式关闭/应用自退共用同一客户端事件面，且 stackTraceLimit=0
  等栈缺失场景首帧不可得，来源不可归因即如实记未知；close 起源=首次 close()
  调用栈帧归属，之后不再取栈，证据标注非控制流）与 `sinceOkMs`
  （ok 落盘到退出的单调毫秒）。worker 被强杀导致退出未确认时，
  轮收口补写 `app-exit-unconfirmed` 行；SIGKILL 下钩子不执行——由仍存活的父层
  扫描账本判缺证（`scanLedgerLaunches` 的 missingOutcome/missingExitEvidence 进
  `round-end.json` 的 extra）——不静默、不冒充已交付。
  轮所有权与执行/收集区分（执行轮零启动的口径）：执行轮一律由父层显式创建
  （`round-start.json` 恒带 `mode:'execute'`——账本在=执行轮）。裸 CLI
  （`npm run test:e2e`）由 globalSetup 在 worker spawn 前后成轮，runId/账本路径
  经 `SYNAPSE_LAUNCH_LOG_DIR/RUN_ID` env 贯穿 worker——单次执行=一份贯穿
  CLI/worker 的关联轮；历史 e2e 串行入口 `scripts/run-history-e2e.mjs` 逐格
  创建执行轮（每格一个 PW 调用一个轮，round 目录在该格证据目录内），spawn 前
  经 env 下发轮身份，CLI 收尾后由 runner 扫描账本并写 end——子 CLI 经 env 绑
  定父层轮，不另成轮。
  收集模式（`playwright --list`）不产生任何轮记录；零启动证明只能来自真实执行
  轮（start/end/mode=execute 齐全、attempts=0）。落盘
  `test-results/run-launchlog-<runId>/`；runId 来源：父层 env
  （`SYNAPSE_LAUNCH_RUN_ID`）→ worker 自铸（T1 observed 槽写入路径已禁用——
  仅凭 env 无回执/身份核验不得写 T1 槽，`SYNAPSE_T1_*` env 现设不生效，
  归属校验与归档回收契约属 T4）。判读口径（`summarizeRound`）：start/end/锚三者
  轮号一致、账本在场可读、行尾完整、逐行事件身份合法（缺 launchId/attempt、
  孤立 outcome、重复键一律拒绝；追加走 O_APPEND 无 O_CREAT——账本不存在即
  报错，不静默重建），才可判读；不完整永不报 attempts 数（null——缺证不能当
  0）。目录名带 `run-` 前缀，随既有 test-results 修剪保号。
- 查首败与重试（F-TESTSYS-01 ②批，2026-12-04；INV-200）：真实执行轮（默认
  入口与 wave2 专用诊断配置共用同一 reporter 薄壳）结束时落两份产物——
  `test-results/first-failure-latest/`（首败档）与
  `test-results/round-summary-latest.json`（轮小摘要，schema
  `synapse-e2e-round-summary/1`）。用法：
  1. 从 `first-failure-latest/manifest.json` 的 runId/platform/group/test/retry
     找 case（目录名=完整存档键 SHA-256，仅路径安全；可读身份在 case.json），
     先读 `error.txt`/`errors.json`（PW 原始 message/stack/value——无窗 thrown
     value 无 message 时仍保留 value，不从 HTML 报告反取），再读
     `attachments/`（白名单=error-context、`text/*`、`application/json`；
     trace/zip、视频、PDF 等不收集）。
  2. `case.json` 的 `lastStage` 是 Playwright 最后一个带错误的 steps 标题路径
     （不从错误词猜阶段）；`pageSnapshot=absent` 只表示没有页面快照证据，
     不抹掉错误正文；error-context 读取失败或超限略过时为 `unknown`。
  3. 摘要 `cases` 四分类：firstPass=首次即过；retryPass=首败后框架重试绿
     （首败档仍在，绝不改写为 firstPass）；failed=最终未过；
     notRunOrMissingEvidence=收集到但无 result／同键记录冲突／身份不全——
     缺证不得报验收通过。expected（预期失败）与 skipped 独立计数。
  4. T2 数字：`launch.attempts`／`launch.firstWindowRetries` 来自启动轮账本
     （(runId,launchId,attempt) 去重；firstWindowRetries 只数结构化
     `firstwindow-timeout-retry`，与 PW 的 `framework.retryAttempts` 独立、
     永不相加）。`launch.complete=false` 或值为 `null` 是缺证不是 0；外部父轮
     （历史 e2e 串行入口逐格包裹）的子 CLI 摘要因 end 归父层而为 null，父层原
     摘要仍是 T2 依据。
  5. latest 是缓存：无首败轮保留旧档，摘要首败指针为 null，不能引用旧档作本轮证据；
     下一有首败轮整体替换它。本机 [Linux 真窗单轮证据](#linux-真窗单轮证据)在首败
     发布时独立保全，核对 `first/` 下对应首案及当轮摘要。其他入口或留证失败时，
     必须在覆盖前另存重要原件；工作树不建逐轮副本库。
  6. 归档失败记入摘要 `firstFailures.archiveErrors` 与 `evidence.reasons`；
     摘要缺失本身即验收失败。CI 上传口径（F-TESTSYS-01 ④批升门，2026-12-06
     接入）：旧「failure() 上传 `playwright-report/` 与 `test-results/` 全根」
     退役。CI 对 reader/full 两轮 PW 步后即时取件、历史十格逐格取件进作业级
     暂存根（`$RUNNER_TEMP/ci-evidence`，一次性工作区、随作业环境处置）；
     末位取件完整性检查（逐枚回执；历史步成功须恰 10 格回执且零 not_run）
     独立判红；上传门＝always() 且存在可发布轮，完整性红时仍上传其他已核叶
     （缺应有叶时保住已核证据供下载）。「已核证据包」artifact 内逐轮摘要与
     首败指针同包（取回见 §1 表「CI e2e 证据取回」行），成功轮仍可能有首败
     （retryPass），构建前失败（无 PW 轮）不传。
- 手动调试主进程（裸启产物，绕过统一启动器）：启用条件=手动诊断产品主进程自身
  （dev 模式之外复现启动链问题）；e2e 一律不经此路径。安全启动条件必须全部满足：
  后台虚拟显示（不占用户桌面）、独立 D-Bus 会话、**私有的早期 profile**——
  `src/main/index.ts:10` 在 `bootstrap.ts` 应用 `SYNAPSE_USER_DATA` 之前就请求
  单实例锁，只设 `SYNAPSE_USER_DATA` 隔离不了早期锁，必须同时隔离
  `XDG_CONFIG_HOME`（早期锁与默认 profile 落点）。可复制示例（Linux；先赋值带
  引号的变量、再执行——尖括号占位路径会被 shell 当重定向；整条放后台任务运行，
  不占用户前台）：

  ```bash
  SYNAPSE_DBG_XDG="$(mktemp -d)"    # 私有早期 profile（XDG_CONFIG_HOME）
  SYNAPSE_DBG_DATA="$(mktemp -d)"   # 业务 userData（SYNAPSE_USER_DATA）
  env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 xvfb-run -a -s "-screen 0 1024x768x24" \
    dbus-run-session -- env XDG_CONFIG_HOME="$SYNAPSE_DBG_XDG" \
    SYNAPSE_USER_DATA="$SYNAPSE_DBG_DATA" \
    node_modules/electron/dist/electron out/main/index.js
  ```

  （Windows=`node_modules\electron\dist\electron.exe`，早期 profile 另按 T1 的
  `--user-data-dir` 候选机制处理，未证不放行）。异常信号：bootstrap 失败会
  console.error + 原生错误框（普通路径原样；受控 Linux main 不弹原生框——
  bootstrap-failed 终态文件＋同步 stderr＋非零退出，见 T3 接缝）；裸启不经
  启动器，因此没有 launch_attempt/launch_outcome 事件——这类启动不出现在轮
  记录里，属如实无账而非零启动。
- better-sqlite3 原生绑定报错：v13（N-API 版）单绑定跨 Node/Electron ABI 通用，
  无切换机制；绑定文件=prebuilds/\<platform\>-x64.node（linux-x64/win32-x64 等随 npm 包直发），
  若手动动过 `node_modules`，重跑 `npm ci` 即可。
- 中文乱码：统一 UTF-8（bash/重定向天然 UTF-8）；CI 有 mojibake 关卡兜底。

## 6. 数据位置与备份（用户需知）

> 数据目录单源=代码 `app.getPath('userData')`（productName=Synapse）；下文
> 「数据目录」两平台默认值仅速查——Electron 升级若改默认布局以代码为准。

- 数据目录：Linux=`~/.config/Synapse/`（Electron userData 默认）；
  Windows=`%APPDATA%\Synapse\`（改名前旧目录 `Synapse Remake` 首启自动整体迁移——ADR-0020；
  旧目录原样保留=天然备份）。
- 数据库：`<数据目录>/workspaces/<课题 id>/synapse.db`（ADR-0018 库级分目录，每课题一库；
  WAL 模式，运行时伴生 `synapse.db-wal`/`-shm` 侧车）。
  全新安装首启为 legacy-fresh 态（库暂在数据目录根），二次启动迁移入 `workspaces/default/`。
- 受管 PDF：`<数据目录>/workspaces/<课题 id>/files/<sha 分桶>/<sha256>.pdf`
  （内容寻址天然去重，随课题隔离）。
- 设置与课题指针（应用级，不随课题切换）：`<数据目录>/settings.json`
  （contactEmail / theme / uiScale / aiBudgets 四键——schemas.ts appSettingsSchema 单源）与 `workspace.json`（当前课题指针）。
- **备份方法：完全退出应用后，整个数据目录复制到安全位置。**
  WAL 模式下只热复制 `.db` 而不带 `-wal` 侧车文件是不安全的（可能丢失最近写入）。

## 7. 打包与分发

在独立的 Windows 测试环境中，构建下载缓存、软件安装目录与运行数据目录分开配置。
要把 Electron 的下载包放在非系统盘，在 `npm ci` **之前**为当前进程设置 `electron_config_cache`
指向专用缓存目录。当前版本的 `electron/install.js` 从该变量读取下载位置，不能只设
`ELECTRON_CACHE`。首次构建后核对压缩包的实际位置；此设置不迁移用户资料。

运行 `npm run dist`。`scripts/dist.mjs` 设置 npmmirror 镜像
（`SKIP_MIRROR=1` 跳过），构建三段产物，再用 `electron-builder` 生成
`dist/Synapse-<version>-setup.exe`。复用 `node_modules/electron/dist`，不重编原生绑定，
明确禁止自动发布。首次解压 winCodeSign-2.6.0 若因 darwin 符号链接权限失败，可在获准的机器上
预置 `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0`。

`npm run smoke:installer -- --installer <安装包路径>` 静默安装到临时目录，以临时用户数据启动，
核实进程存活至少 8 秒，再结束进程树并静默卸载。必须清空安装文件和 HKCU/HKLM 卸载记录；
脚本只代删静默卸载后留下的空目录（electron-builder#1298）。只在隔离环境运行，不与日常安装共用系统账户。

验证同一版本时加 `--check-resources`。卸载前核实已安装 ASAR 的三段入口和解包的 Windows x64
原生绑定，核对压缩后公式模块的声明、样式引用的内联及独立字体、包外四份许可文件，排除意外打入的
KaTeX 源包和命令行依赖。资源检查失败仍执行卸载并返回非零。旧版本不能用当前源码的资源替它验收。
[受限安装验证](../.github/workflows/windows-installer-smoke.yml)在临时 Windows 执行器上独立运行，
只检查本轮唯一且版本匹配的安装包，不注入签名密钥，不上传安装包。

安装冒烟不证明原位升级、离线排版或人工操作通过。另在没有开发目录的环境按
[ADR-0038](adr/0038-note-formula-rendering.md#接入与分发停点)核实断网字体与公式操作，
用隔离的旧版本数据验证升级、重开和附件，再走导入、阅读、标注和导出。

## 8. 工程惯例速查（时序/接缝/不变量——防三类骨架盲区）

> 工单和五层规约治理静态结构；以下惯例治理它们管不到的三个维度。对应条款
> 见 AGENTS.md「设计先行」；跨模块不变量登记册见 `docs/invariants.md`。

- **异步 store 一律带请求序号 stale-guard**（闭包 `let loadSeq = 0`，落地前
  `if (seq !== loadSeq) return`，成功/失败两路径都要守）。先例：library / notes /
  tags / reader 四个 store；新增 store 抄这个形状，锁定测试须含「迟到旧响应被丢弃」
  用例（INV-03）。
- **错误反馈两型**：动作型（load/save/增强）失败上抛或 error 字段 + 消费方 toast；
  列表型失败记 store.error 由消费方 watch（带迁移守卫：挂载残留旧错不重播）——禁止
  静默吞错（INV-02）。先例：notes.store（动作型）/ tags.store + TagEditor（列表型）。
- **状态机先行**：涉及并发时序的模块，先写态空间表（状态 × 事件 → 迁移），跨格序列
  （A 态的产物在 B 态到达）显式枚举后再实现；同类竞态第二次出现 = 重构触发线。
- **e2e 感知断言**：断言「看得见」必须查计算样式（background-color / opacity /
  mix-blend-mode），几何可见（toBeVisible）不算（INV-06）。先例：reader-text.spec 标注链。
- **性质测试现状**：未引入 fast-check（新增依赖须 ADR + [dep-change]）；零依赖替代 =
  锁定测试内手写固定种子的伪随机操作序列攻击不变量。
- **不变量工作流**：改动跨模块行为 → 同步 `docs/invariants.md`（含锚定状态）→ 补锚
  优先级 lint/CI > 单测 > e2e > 人审。
