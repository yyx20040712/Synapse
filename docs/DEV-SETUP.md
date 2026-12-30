# DEV-SETUP —— 新设备开发环境引导

本文=把「新机从 clone 到 verify 全绿」所需的本机知识固化进仓库。
按序走完 §1~§5，任何一步卡住先查 AGENTS.md「环境事实」节。

## 1. 前置环境

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node | **24.x**（engines>=22；check-quality 版本守卫非 24 即红） | **Linux=~/tools/node24 tarball**（npmmirror 下载解压：`curl -sL https://registry.npmmirror.com/-/binary/node/v24.20.0/node-v24.20.0-linux-x64.tar.xz`，PATH 前缀或 ~/.bashrc 持久化）；系统 apt node 18 不满足要求。Windows 机=Volta 项目锁定沿用（package.json `volta` 字段，clone 即生效） |
| git | 系统 git | Linux 零额外网络配置（直连）；推送凭据见 §3 |
| 网络 | 直连（npm 面） | `.npmrc` npmmirror 二进制镜像入库沿用（Electron 二进制下载加速） |
| zcode CLI | 按用户侧规格安装（skills/插件与项目仓库无关） | 项目侧零依赖 |

> 仓库应驻 Linux 原生文件系统（如 ~/，ext4）——网络盘/挂载盘下 git/npm 显著
> 变慢且文件 watcher 失效。
>
> 核对：新开 shell `node -v` 必须=24.x（系统 node18 会因版本守卫必红）；
> VMware X11 桌面下 playwright/electron 本机开箱即用，若依赖库缺失再查
> `npx playwright install-deps`。
>
> **本机残留备案**：仓库根 `.mimosa/`（finding-ledger/hook-state/history 等）系
> zcode 宿主钩子的本机产物，非项目资产（.gitignore 已忽略）——审计/取证时勿误认；
> 同类还有 `local-state-backup/`、`dist_new/` 等本机目录。

## 2. 克隆与安装

```bash
git clone https://github.com/yyx20040712/Synapse.git Synapse_remake
cd Synapse_remake
npm ci          # .npmrc 已入库（npmmirror 二进制镜像）；
                # postinstall 串 install-electron（幂等）——Electron 二进制下载
                # 失败在此阶段暴露
```

- better-sqlite3 13（N-API 版）：prebuilt 随 npm 包直发（prebuilds/），
  npm ci 即得、Node/Electron 双运行时无需任何切换步骤；Electron linux-x64
  二进制经 `.npmrc` npmmirror 镜像下载（clone 即生效）。
- **禁止 `npm run dev` 之外的裸 electron 启动**；全部命令收敛=verify/dev/test:e2e。

## 3. git 本地配置（clone 后必做——不随仓库走）

Linux（现役机）——网络零配置（直连），必做仅身份+推送凭据：

```bash
git config user.name user        # 与既有提交身份一致
git config user.email user@local

# 推送凭据二选一：
#   ssh：ssh-keygen -t ed25519 → 公钥入 GitHub → git remote set-url origin git@github.com:yyx20040712/Synapse.git
#   PAT：git config credential.helper store && git push（首推输入令牌即记住）
#   （gh auth login 承载的 URL 级 helper 亦可；换令牌=gh auth login 重新入会话，
#    或覆写 ~/.git-credentials 对应行）
```

- 行尾纪律：仓库根 `.gitattributes` 强制 LF——新机**禁改** autocrlf 相关
  仓库配置。

<details><summary>Windows 机网络配置（回归 Windows 且需代理时参考）</summary>

```bash
git config http.proxy  http://127.0.0.1:7890
git config https.proxy http://127.0.0.1:7890
# 仅当用 MinGit（schannel 经代理握手失败时）——CA 路径=你的 MinGit 实际位置：
git config http.sslBackend openssl
git config http.sslCAInfo "<MinGit路径>/mingw64/etc/ssl/certs/ca-bundle.crt"
```

（这些是 repo-local 覆盖，.git/config 不随 clone 走。）
</details>

## 4. 本机状态导入（可选——换机/重装迁移开发数据用）

旧机导出件 `local-state-backup/synapse-local-state-*.tar.gz`（userData 开发
数据三件=synapse.db+files/+settings.json+audits 原始日志）。若拿得到该文件，
拷到仓库根后：

```bash
node scripts/local-state.mjs list   synapse-local-state-*.tar.gz   # 先核对清单
node scripts/local-state.mjs import synapse-local-state-*.tar.gz   # 应用进程须先关闭（SQLite 锁）
```

- 日志恢复到 `scripts/audits/logs-restored/`（不直接混入——核对后自行处置）。
- 不迁移也能开发：新库=空文献库（导入 PDF 即用）；日志仅证据链用途。

## 5. 基线核对（达到预期口径才算环境就绪）

Linux 依次运行以下命令。分别保留日志和退出码，两条命令都退出 0 才算通过，
用例数以实际输出为准。日常定向测试与排错见 [DEVELOPMENT §1、§5](DEVELOPMENT.md)。

```bash
npm run verify
bash scripts/run-e2e-1024.sh npm run test:e2e
```

- `verify` 和 Vitest 都不套 Xvfb。`verify` 已含全量 Vitest，不含 e2e；失败时
  先核对 Node 版本是否为 24（quality 段检查）。
- Linux 常规 Electron 真窗只用第二条命令。`xvfb-run`、`Xvfb`、`dbus-run-session`、
  `xauth`、`openbox`、`xprop` 须在 PATH。Ubuntu 的 `openbox` 包提供窗口管理器，
  `x11-utils` 包提供 `xprop`。包装在后台私有 1024×768 Xvfb 中启动 Openbox，
  核对窗口管理器身份和最大化能力后才执行测试。缺工具、私有目录无法创建或
  窗口管理器未就绪均非零退出，不回落宿主桌面。详见 [ADR-0035](adr/0035-linux-e2e-window-manager.md)。
- 若本机有资源保护入口，放在整条命令最外层（真窗时放在 `bash` 前）。项目
  不依赖个人路径或 systemd。
- Windows 本机直接跑 `npm run test:e2e`。Linux 和 Windows 的 `test:e2e` 都
  自带 build，只跑 `app`；无需重复构建，也不借用其他工作树的 `out/`。
  Windows CI 在 `npm run build` 后直接跑 `npx playwright test`。
- **Windows CI 准入现状（F-TESTSYS-01 ④批升门，2026-12-06）**：windows-latest
  的 CI 门已是全链——共有六段＋reader 回滚门＋Playwright 全量＋历史显式档
  十格（`node scripts/run-history-e2e.mjs --group all`）＋逐轮证据取件与
  「已核证据包」artifact 上传（取回方式见 DEVELOPMENT §1/§5）。该入口形态
  先经试验实证再升门（windows-latest 全链含历史十格；2026-12-05 升门量时
  三组达标＋独立审核 PASS）。发布（`npm run dist`→installer smoke）不在
  CI 准入面，分界不变。
- 受保护面纪律：`tests/**`、`src/shared/**`、migrations、CI/lint/构建/测试
  配置的变更须在提交说明中显式申报理由（原 sha256 锁机制已退役，凭申报与
  diff 审查承载——AGENTS.md 测试纪律）。
- **测试临时数据（F-TESTSYS-01 T1a 退役备案）**：e2e 的 `SYNAPSE_USER_DATA` 仍是
  各 spec mkdtemp(tmpdir()) 的一次性目录，用例级不回收；be57caef 的「/tmp synapse-*
  24h 启动清扫」自 2026-12-02 起不再自动执行（跨轮清扫退役，见 INV-199）。历史遗留
  `/tmp/synapse-*` 不自动清理；手动清理前先核对无活动轮次/他人目录。
- **一次性测试轮入口（F-TESTSYS-01 T1 首片，2026-12-03 交付）**：`node scripts/run-test-round.mjs`
  是唯一的轮次回收入口（Linux；Windows 显式拒绝）。它创建本轮私有根（磁盘候选、
  非 tmpfs、UTF-8 字节 67 上界内短路径、余量门），跑固定的无 Electron Playwright 专项
  （单 worker＋单 Node 叶子），逐层绑定实际子进程句柄验证全部受控使用者正常退出、
  归档证据后才回收本轮目录；`--list` 只读、零轮次副作用。缺有效校准记录（磁盘峰值
  实测，`~/.cache/synapse-test-rounds/calibration/`）时不回收、退出码 4 并保留目录。
  缺证、中断、身份不明一律记名保留（`/var/tmp/t1run-*`，不自动清理）；跨轮不接管、
  不扫描共享目录。默认测试入口（`npm run verify` / `test:e2e`）**未接入**轮次回收，
  Vitest/W7/普通 Electron 轮仍为 mkdtemp 一次性目录。删除绑定存在 stdlib 无 `*at()`
  的残余窗口（快照＋逐操作对账，不称彻底消除），见工具件头注。
- **G0 轮所有权供给（F-TESTSYS-01 T3 前置，2026-12-03 交付）**：`tests/utils/g0-{identity,owner,budget}.ts`
  提供 Linux 测试 CLI 的显式签发/校验/失效/记名保留与准入预算：固定
  `/var/tmp/sg0-<uid>/r00…r15` 共 16 槽（排他创建目录占槽）。按 [INV-199](invariants.md)
  核对单槽上限、共享总量和两盘余量。空槽不保证能分到完整的单槽额度。
  消费侧三方对账
  （env↔回执↔实物↔owner 活 fd）每次关键使用重新验证；`retain` 写
  retained.json 使凭据失效。**准入预留不是内核 quota**——已启动进程可在两次
  检查之间越界。签发者记名收口后，本机普通真窗包装与历史各格由父层按
  [开发指南的释放规则](DEVELOPMENT.md#受控真窗槽位的核验与释放)自动核实并释放本轮槽位。
  使用 Linux 系统 `python3 -I`、标准库及同盘排他换名，不安装额外软件包。
  无批量清空、自动过期或孤儿接管接口。G0 的验证器已于 T3（2026-12-03）迁入
  `src/main/controlled-identity.ts` 单一实现（旧 `tests/utils/g0-identity.ts`
  仅显式 re-export，值身份 `===` 断言与独立 Node 24 宿主导入验收在档）；默认
  入口语义不变（`scripts/run-test-round.mjs` 照旧），受控接线只在 Linux e2e
  链路生效：执行 CLI 的 globalSetup 在 T2 外层轮 early return 之前签发/复用
  （无字段才签、完整字段只验/复用、部分或错误字段硬拒且不 spawn；`--list`
  不发凭据），`SYNAPSE_G0_*`＋TMP/XDG 经 env 贯穿 worker 与受控 Electron；
  每次真实 launch 经 `tests/utils/controlled-attempt.ts` 创建 attempt＋profile
  并 spawn 前二次核验；受控 main（Linux＋未打包＋显式凭据）在首次锁前绑定
  userData 并发布 armed/terminal 协议文件。Windows/打包/裸启不读 G0、不签发、
  不装接缝（`scripts/run-test-round.mjs` 与普通入口语义均不变）。测试进程
  本身不处置目录。只有发起本轮的父层可清理，清理不改变本轮测试结果。
- **历史 e2e 显式入口（F-TESTSYS-01 T4 ③-B，2026-12-05）**：`node
  scripts/run-history-e2e.mjs --group w5`（或 w2…w8 单选／`--group all`）是
  W2–W8 历史 e2e 的唯一入口，七个旧 `run-wN-isolation-e2e.mjs` 已撤。资源前提：
  每格 PW 执行各占一个 G0 槽（`--group all` 共 10 格=10 槽，与 §上方 G0 准入
  预算同口径）；排他建包根 `<仓根>/.e2e-history-builds/` 已存在（即使为空）
  首次 build 前即停（退出码 3），入口无递归删除权、不认领上轮——下一次显式
  运行前由创建者核对本轮已结束、证据已留（`test-results/history-e2e/<runId>/`）
  后按名释放。历史建包根不属于 G0 槽。每格等待本格收尾再启动下一格，
  不接管上轮目录。运行判据与证据布局见 `docs/DEVELOPMENT.md` §5「历史 e2e
  串行入口」。
- **锁边界探针（F-TESTSYS-01 T1-lock）**：Linux 后台运行 `node scripts/run-profile-lock-probe.mjs`。
  专项使用 `tests/diagnostics/playwright.profile-lock.config.ts`；常规 e2e 不收集该用例。
  - 外层入口清除继承的显示、总线和临时目录变量，创建本轮私有短目录、虚拟显示和
    D-Bus 会话。内层进程验证它是本轮外层进程的后代、消费一次性交接后才签发凭据。
    用例在 Electron 启动前核对实际会话、私有路径和凭据；陈旧或错配的会话不能启动。
    判定单源是 `tests/diagnostics/profile-lock-credential.ts`。
  - 固定夹具 `tests/fixtures/electron/profile-lock-probe/entry.cjs` 在真实产品入口调用
    原生单实例锁前核对私有 profile 的物理身份。Linux 裸脚本入口已实跑：不同 profile
    的 A/B 均返回 `true`；路径错配时零调用；同 profile 的 A′ 返回 `false`，不开新窗，
    正常退出且只唤起 A。包 `.`（构建根）入口尚未实跑。
  - 探针原件保存在 `~/.cache/synapse-lock-probe/` 下的本轮目录，不自动删除。测试输出
    含按 runId 命名的逐份回执和 `joint-manifest-<runId>.json`，可核对实例 PID、唤起
    参数、退出证据和每份回执的复制结果。未确认退出或必需证据写入失败时，专项判负，
    保留原件。
  - Windows 未实跑，暂不提供真窗专项入口。常规用例照原有入口运行；本专项新增的
    Linux 专属串接与凭据测试不在 Windows 执行。
- 真实库位置（单源=代码 app.getPath，见 DEVELOPMENT §6）：Linux=
  `~/.config/Synapse/`（Electron userData 默认）；Windows=
  `%APPDATA%\Synapse\`（改名迁移走 `src/main/migrate-user-data.ts` 兜底回落）。
- 只读取证查库：**node:sqlite 内置模块**读 DB **副本**（copyFileSync 后
  `DatabaseSync(tmp,{readOnly:true})`）——零 ABI 换绑零 EBUSY；写面仍走
  better-sqlite3。
- 用户应用开着时：单实例锁+绑定文件 EBUSY——取证器启动前确认 electron
  进程不在（`pgrep -f electron`；Windows=tasklist | findstr electron）。

## 6. 首会话开工

1. 先读[项目规则](../AGENTS.md)，从 [README 的文档导航](../README.md#文档导航)
   找到用户指定工作的需求、实施计划与现行约束。首次安装不代表要从第一个任务重做。
2. 核对当前分支、提交、暂存、未暂存和未跟踪文件。续接时按本机 `CURRENT.md`
   核验工作树和证据；发现差异先确定影响，不用旧副本覆盖当前改动。
3. 新设备没有本地交接或仓外证据时，以用户指定范围、工单、代码与测试确认起点，
   明确列出无法核实的部分。不能确定下一项或授权时，只做只读核对并向用户确认。
   `docs/prompts/` 的历史编号和计划中的勾选框都不能证明上轮已完成或获准继续。
