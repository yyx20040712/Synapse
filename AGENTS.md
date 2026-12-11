# AGENTS.md

历史沿革归 git 提交与仓外档案区，不写入规则正文。

## 项目

Synapse：脉络更清晰的学术文献梳理软件，技术栈为
Electron + 纯 TypeScript。项目处于半成品阶段：功能逐步完善；发现规则与实际需要不符时，报告后修订规则。

## 安全禁令（无条件，违反即返工）

- 禁止 `nodeIntegration: true` / `webSecurity: false` / `sandbox: false` / `contextIsolation: false`
- 禁止 renderer 引入任何 Node/Electron API 或绝对文件路径；路径只能来自
  main 侧系统对话框，或拖拽 File 经 preload webUtils 解析
- 禁止对未过 shell-guard 校验的 URL 调 `openExternal`
- 一切 SQL 经 `db.prepare` 预编译 + 参数绑定，禁止字符串拼接；FTS 输入
  必须经 `escapeFtsQuery`
- 禁止 `eval` / `new Function` / `unsafe-eval`（CSP 已封死）
- 出网 host 白名单在 `src/shared/constants.ts`；新增 host 须先写 ADR

## 代码组织

- 分层单向：`ipc → services → repos → db`；`renderer → window.api → ipc`
  （ESLint 强制）
- 文件 ≤500 行（ESLint max-lines 硬上限）；repo ≤300 行、renderer 组件
  ≤250 行（分级上限，quality 强制）；`tests/**` 测试件 ≤500 物理行（quality
  强制；存量超限件按 scripts/test-len-locks.json 锁定现值，只许降不许升，
  拆件或降至门下后移除条目）；出现第二职责就拆文件
- 行数上限（含设计稿的行数预算）靠拆文件和迁出代码达成，不得以删减
  注释的方式满足（注释记录工单编号、约束来源与取舍理由）；拆文件或
  迁出代码时注释随其描述的代码迁移
- src 产物零外部模型代号（quality 负锚扫描，词表单源=
  scripts/check-model-names.mjs）
- 方案切换时删除旧方案；死代码即删，提交前确认新文件被引用
- 跨进程类型单一真相源=`src/shared/`；禁止手写两份等价类型
- 同一逻辑第三次出现时抽函数（Rule of Three）

## 设计先行

- 「store + 异步 + 用户输入」的行为改动，动手前先列出状态与迁移的
  完整枚举，再实现
- 跨模块、跨时间的行为不变量登记 `docs/invariants.md`（声明 + 验证
  方式）；登记条目与代码冲突时报告差异，不静默改任何一边
- 同一模块同类缺陷第二次出现时停止增量补丁，先写设计再实现
- 考虑防御性补丁时，先核对该分支是否承载必要的业务语义、其业务逻辑
  上游是否完备（谁能真实产生该状态、已有什么机制覆盖）；核不清不动
  产品码，防止软件架构崩坏。对不太可能被用户触发的业务逻辑操作，先
  与用户讨论再实现
- 改动模块 A 时核对相邻模块 B 对同一行为的声明；两处互斥即停下报告

## 测试纪律

- 测试是合约：让实现迁就测试，而不是让测试迁就实现。发现测试本身
  有错，报告用户裁决，不自行修改让代码通过
- 每个新测试先跑红再跑绿；恒真断言比没有测试更危险
- `tests/**`、`src/shared/**`、migrations、CI 工作流与检查脚本的变更，
  须在提交说明中显式申报理由——防静默削弱测试与防线（凭申报与 diff
  审查承载）
- e2e 必须断言渲染出的真实文本，不接受几何全绿但文字不可见
- 修核心模块（渲染层/数据层）前后各跑一遍它的测试
- e2e 非确定失败：单次复跑定绿可放行并记入 flake 台账
  （`docs/audits/flake-ledger.json`）；同一用例出现两次非确定失败
  即立案排查

## 工作流

- 复杂任务由主控（唯一对接用户的会话）编排：基于波次规划派发实现级规划 →
  规划审查 → 派发实现者子代理 → 独立审查 → 主控收尾（verify、提交、报告）。
  小任务主控直接做，不强制派发
- 证据类波次派工默认探针先行：对框架/平台的新假设先实测探针取得
  红证再编码，修后以同探针复测转绿；探针工具件写仓外档案区
- 长任务运行一小时返回属于常态；正式派工默认 `--timeout 7200`，
  已知短任务才可调低。该值是墙钟等待上限，不是无输出超时；到点先
  核对运行端、回执和工作树；长任务的返工和评审尽量开新的子智能体，避免上下文污染。
- 实现者不运行 git；超出发范围的决定如实申报，不自行裁决。强流程
  实现者可以新增测试（在提交说明中申报）；修改既有断言或共享契约
  （`src/shared`、migrations、CI）须主控或用户裁决
- 卡住就停下报告卡点；不删检查、不放宽断言、不引入新依赖
- 工作流程如有相关插件或技能约束，则以其内容为准

## 文档

活文档集：`README.md`、`docs/architecture.md`、`docs/invariants.md`、
`docs/security.md`、`docs/ROADMAP.md`、`docs/DEVELOPMENT.md`、
`docs/DEV-SETUP.md`、`docs/adr/`。行为或约束变化时在同批更新受影响的
活文档；无文档影响时不创建文档。

写作六条契约（对一切新写与重写内容生效）：

1. 直接说明对象、行为、条件和结果
2. 一个概念使用一个名称，沿用代码和项目已有术语
3. 不用比喻、拟人或口号代替技术定义
4. 事实、推断、建议和决定分开
5. 标题描述具体内容，段落提供可核对的信息
6. 修改时重写整个相关章节，删除失效表述，不追加「最新说明」

平实中文，新术语先定义后使用。文档与代码不一致时报告具体差异；用户
刚修改的活文档代表最新设计意图，代码和测试代表现状。

## 依赖与提交

- 禁止新增依赖；确需新增，先写 ADR 并给提交加 `[dep-change]` 尾注；
  运行时依赖预算 ≤15 个
- `package.json` / lockfile 变更必须带 `[dep-change]` 尾注（CI 检查）
- 一个逻辑单元一个 commit；提交前 `git diff --stat` 自查范围；
  staging 显式列文件
- 提交说明用平实中文，写明做了什么、为什么、验证结果
- 报告中的计数（用例数/文件数/行数等）写入前经命令实测，不凭印象
- 判定命令链通过看退出码（verify 以日志内退出码行为准），不看 grep
  是否命中
- 审计证据、探针工具件写仓外档案区
  `/home/yyx/synapse-archive/scripts-audits/`，不入库
- 对未提交的实现做临时变异验证时，禁用 git checkout 还原（会连带
  抹掉未提交实现）；用文件备份法：cp 备份 → 变异 → 测试 → cp 还原 →
  diff 确认为空，备份即删
- 中文一律 UTF-8，写文件后确认可读

## 完成定义

- `npm run verify` 全绿（quality + tickets + lint + typecheck + test +
  build；CI 同口径另含 e2e 与依赖审计）
- `grep` 无 `TODO|FIXME|placeholder`
- diff 无范围蔓延；占位实现已删除；工单在 `tickets/registry.ts` 更新
- 触及其内容的架构段落或 ADR 已随批回写；无触及时如实申报
- push 后确认 CI 结论为 success 才算收尾

## 环境事实（Linux 现役；Windows 时代细节归 git 历史）

- VMware Ubuntu 24.04（宿主 Wayland 会话：`XDG_SESSION_TYPE=wayland`、
  `WAYLAND_DISPLAY=wayland-0`，`DISPLAY=:0` 为 XWayland；2026-12-04 实测，
  原 X11 表述已过期）＋ Electron 44；e2e 开箱即用（electron dist 经
  npmmirror 随 npm ci 落位 + playwright）；常规真窗走
  `bash scripts/run-e2e-1024.sh npm run test:e2e`（私有 Xvfb，与宿主会话
  类型无关；裸跑会在宿主显示起窗，勿用）
- Node 24=`~/tools/node24`（每会话先
  `export PATH=~/tools/node24/bin:$PATH`；`~/.bashrc` 已持久化）；
  engines >=22 勿改回；`package.json` 的 `volta` 字段保留勿删
- 网络：npm 直连可用（electron 二进制走 npmmirror 镜像）；推送
  github 经宿主机代理（gitconfig URL 级代理）；凭据配法见
  `docs/DEV-SETUP.md`
- better-sqlite3 13 起 N-API 版：同一份绑定跨 Node/Electron ABI 通用
- 升 Electron 前先查 prebuild 矩阵，数据源必须含 npm 包内容
  （`tar -tzf`），不能只查 GitHub release 资产
- CI=windows runner 窄视口（1024×768）：新 e2e 的 boundingBox +
  拖拽/点击须先滚动锚定；CI 合成输入无原生文本选区扩展，选区类 e2e
  用程序化写（selectText / setBaseAndExtent）
- 全部命令收敛：`npm run verify` / `npm run dev` / `npm run test:e2e`
  （自带 build）
- 仓库根 `.gitattributes` 强制 LF，勿删
- 显式路径过滤跑测试后核对执行数——拼错路径会静默零执行呈假绿
- 探针代码写成文件后 `node 文件` 运行；`node -e` 仅限纯 ASCII 单行
- Linux 无 PowerShell：`npm run ticket:new` 不可用——建工单手工复制
  registry 既有行改字段，typecheck 绿后提交
