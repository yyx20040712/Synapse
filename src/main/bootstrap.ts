/**
 * 组装根（SR-INFRA-11，已完成；R1-WS1 课题化重构——ADR-0018）——应用启动顺序的唯一编排处。
 *
 * 顺序（不可调换）：userData 定位（R2-SH1 改名迁移：旧派生目录→新目录
 * 「Synapse」——override 时跳过）→ 课题布局（遗留迁移/指针解析——最早段）→
 * 数据层容器装配（课题目录内 db 迁移+fileStore+repos+services）→ 协议注册 →
 * CSP → IPC 注册（workspaces 域在此组合注入）→ 主窗口。
 *
 * 课题化（R1-WS1）：数据层=db+repos+fileStore+services 整体可重建，经稳定
 * facade 容器供 IPC/协议层引用（ipc/index.ts+register.ts 零改动）；switch=
 * workspace.service 编排「关旧库→指针→装配→换引用」，busy 串行守卫。
 * 全新安装首启=legacy-fresh（库在 userData 根，不建 workspaces/——受锁 e2e
 * 种子配方兼容，见 workspace.service 头注序列②）；二次启动迁移入 default。
 *
 * 环境钩子：
 * - SYNAPSE_USER_DATA：e2e 用，覆盖 userData 到临时目录（隔离测试状态）
 * - SYNAPSE_ZCODE_HOME：e2e 用，覆盖 zcode 基目录（隔离 ~/.zcode 检测/装技能面
 *   ——AI-10；注入点=服务构造参数 zcodeBaseDir，本层只做 env→参数映射）
 * - SYNAPSE_DEV_SERVER：electron-vite dev 的 HMR 地址（存在即视为开发模式）
 */
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import {
  BrowserWindow,
  Menu,
  clipboard,
  dialog,
  net,
  protocol,
  screen,
  session,
  shell,
  type App
} from 'electron'
import { MANAGED_FILES_DIR, DB_FILE_NAME } from '../shared/constants'
import type { FolderContext, FolderContextRequest, FolderWork, FolderWorkRequest } from '../shared/history/folder-context'
import { openDatabase } from './db/connection'
import { migrate } from './db/migrate'
import { createRepos } from './db/repos'
import { createHistoryDeleteFootprintRepo } from './db/repos/history-delete-footprint.repo'
import { createFileStore } from './services/import_/file-store'
import { createServices } from './services'
import { createHistoryDeletePort } from './services/history/history-delete-boundary'
import { parseUndoRollout, DELIVERED_UNDO_ROLLOUT } from '../shared/undo-rollout'
import { assembleTopicHistoryCapability } from './composition/topic-history-assembly'
import { runStartupRecovery } from './services/ai/ai-recovery'
import { AI_SENSOR_DIR_NAME } from './services/ai_sensor/ai-sensor.service'
import { resolveTemplateDir } from './services/ai_sensor/zcode-link.service'
import { createDataLayerContainer } from './data-layer.container'
import { createImportGate } from './import-gate'
import { migrateLegacyUserData } from './migrate-user-data'
import { countPapersInDir, ensureWorkspaceLayout, initWorkspaceDb } from './workspace-layout'
import { createWorkspaceService } from './services/workspaces/workspace.service'
import { DEFAULT_WS_ID } from './services/workspaces/workspace.fs'
import { createIpcHandlers } from './ipc'
import { registerIpc } from './ipc/register'
import { registerAppFileProtocol } from './protocol/app-file.protocol'
import { applyCsp } from './security/csp'
import { createElectronDialogs } from './dialogs'
import { readThemeSync, readContactEmail } from './services/settings.service'
import type { ControlledMainBinding } from './controlled-fatal'
import {
  bindWindowStateEvents,
  controlWindow,
  createMainWindow,
  installQuitCloseInterception,
  setQuitDirty,
  setLineagePending,
  getLineagePending,
  reportQuitFlushResult
} from './windows/main-window'
import {
  clampBounds,
  loadBounds,
  saveBounds,
  boundsToPersist,
  type WindowBounds
} from './windows/window-state'
import { fetchJson, fetchText, pingHost } from './http/http-client'
import { EVENT_CHANNELS } from '../shared/ipc/api-surface'

export interface BootstrapContext {
  window: BrowserWindow
  shutdown: () => void
}

/**
 * [T6.1-A] workspaces 域组合：workspaceService 管理面 + folderContext 活动夹
 * 范围查询/选择（普通白名单桥——不扩 start() 或历史命令）。小组合函数非新建
 * 装配路径；IpcAssemblyProbe 以本函数 ReturnType 闭合新方法（不手写宽类型），
 * folderContext 服务来自课题历史能力清单（attachCoordinator 后闭包可用）。
 */
function composeWorkspacesHandlers(
  workspaceService: ReturnType<typeof createWorkspaceService>,
  activeFolderScope: ReturnType<typeof assembleTopicHistoryCapability>['activeFolderScope']
) {
  return {
    ...workspaceService,
    folderContext: (req: FolderContextRequest): Promise<FolderContext> => activeFolderScope.handle(req),
    folderWork: (req: FolderWorkRequest): Promise<FolderWork> => activeFolderScope.readWork(req)
  }
}

/**
 * IPC 装配完整性探针：bootstrap 组合注入 workspaces 域后的完整
 * 装配体类型——全推断零宽型标注（ReturnType 链，禁手工成员声明）。双层闭合
 * R1-WS1 代价申报（ApiHandlers 对 ComposedHandlerDomains 可选 = 漏组合不再
 * 编译期拦截）：①registerIpc 调用点以本类型标注装配对象——漏组合 workspaces
 * = 调用点编译红；②tests/types/api-assembly.type-test.ts 以本类型对账
 * Required<ApiHandlers>——缺域/域形状漂移 = 测试编译红。零运行时探针对象
 * （纯 type 导出）。
 */
export type IpcAssemblyProbe = ReturnType<typeof createIpcHandlers> & {
  workspaces: ReturnType<typeof composeWorkspacesHandlers>
}

export async function bootstrap(app: App, controlled?: ControlledMainBinding): Promise<BootstrapContext> {
  const override = process.env.SYNAPSE_USER_DATA
  // [F-TESTSYS-01 T3] 受控 main：userData 已由入口经 G0 验证绑定（首次锁前
  // setPath+核对），不再从未验证 env 重新覆盖、不做旧目录迁移；隔离判定仍读
  // override 布尔（四条件门保留）。普通路径原样：override 覆盖 / 旧目录迁移。
  if (controlled === undefined) {
    if (override) app.setPath('userData', override)
    // R2-SH1：改名迁移（旧派生目录 → 新目录 Synapse；override 时跳过——e2e/取证
    // 零影响），必须在课题布局消费 userData 根之前
    else migrateLegacyUserData(app)
  }
  const userDataDir = app.getPath('userData')

  // ── 课题布局（最早段：遗留迁移→指针解析→当前课题数据目录——R1-WS1）──
  const layout = await ensureWorkspaceLayout(userDataDir)

  // ── 当前课题 id：课题容器外的闭包外参（services 注入面与课题历史能力清单的
  //    判定源），随课题装配/切换原子更新〔下方 assembleInto 包装点〕。
  //    [R24] 启动段不访问 <userData>/recovery：不建恢复根、不扫描、不读取、不
  //    提升、不覆盖、不清理，旧副本文件原样留置（访问账本锚=
  //    tests/unit/main/lineage-disk-free-bootstrap.test.ts）──
  let currentWorkspaceId = layout.currentId

  // ── 出网（Electron net.fetch 跟随系统代理；安全：host 白名单在 http-client 内强制）──
  const fetchLike = net.fetch as unknown as typeof globalThis.fetch
  const contactEmail = await readContactEmail(userDataDir)

  // ── import 会话 gate（F-D4 A 面，INV-52）：顶层一次创建——在容器 assemble 闭包
  //    之外（每层 service 重建但 gate 同一对象）；计数>0=import in-flight，
  //    workspace 变更三入口互斥判定源。in-flight 判定=main 侧计数单源，renderer
  //    busy 不参与（两进程面各自独立）。C-3 N1 转正：闭包计数拆 createImportGate
  //    模块（并发中间态 2→1→0 语义入测试锚），行为逐位一致 ──
  const importGate = createImportGate()
  // [W12 §2] 启动档单次解析：缺省/显式 lineage 无诊断；off/reader/非法/超档
  // 一律按普通非法或超档输入回退唯一交付档 lineage＋统一诊断（无专用兼容分支，
  // 任何输入不能关闭撤销）。诊断只在此打印；结果不再传窗口（W12-E1②）。
  const undoRollout = parseUndoRollout(process.env.SYNAPSE_UNDO_ROLLOUT)
  if (undoRollout.diagnostic !== null) console.warn(undoRollout.diagnostic)
  // 唯一档断言：交付构建的解析结果必须恒为唯一交付档；违反=解析器契约破坏，
  // 启动失败向上抛（不静默带病运行）。
  if (undoRollout.rollout !== DELIVERED_UNDO_ROLLOUT) {
    throw new Error(`启动档位解析异常：唯一交付档 ${DELIVERED_UNDO_ROLLOUT}，实际 ${undoRollout.rollout}`)
  }

  // ── 数据层容器（课题级可重建；与库无关项=闭包外参——票面 P1）──
  const container = createDataLayerContainer({
    assemble: async (dataDir) => {
      const filesDir = join(dataDir, MANAGED_FILES_DIR)
      await mkdir(filesDir, { recursive: true })
      const db = openDatabase(join(dataDir, DB_FILE_NAME))
      migrate(db)
      const repos = createRepos(db)
      // [F-DBCAMP-01 DB-1 U3] 身份确保（owner uuid+设备 token 缺席才生成——
      // app_meta 载体）。ensure 落点=createRepos 后一行单路径：默认库首装+
      // 课题切换 assembleInto 同闭包全覆盖；workspace-layout initWorkspaceDb
      // 空建库不 ensure（空库身份=首次 assemble 补——两路径不双写）
      repos.appMeta.ensureIdentity()
      // [F-DBCAMP-01 DB-3 U2] 库级同步密钥 ensure（§13.6——与身份同生命周期：
      // 缺席才生成、在场永不覆写；同闭包单路径覆盖默认库首装+课题切换）
      repos.snapshot.ensureSyncKey()
      const fileStore = createFileStore(filesDir)
      // [W7a/W12-E1②] 每次装库（首装＋课题切换）都以能力清单绑定装删除足迹
      // repo 与端口——每库必建；惰性 binding 见下方能力清单 historyDeleteTarget
      const historyDeletePort = createHistoryDeletePort(
        createHistoryDeleteFootprintRepo(db),
        topicHistoryCapability.historyDeleteTarget
      )
      const services = createServices({
        repos,
        activeFolderScope: topicHistoryCapability.activeFolderScope,
        fileStore,
        importGate,
        historyDelete: historyDeletePort,
        currentWorkspaceId: () => currentWorkspaceId,
        contactEmail: () => contactEmail,
        sendProgress: (e) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(EVENT_CHANNELS.importProgress, e)
          }
        },
        sendExportEvent: (e) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(EVENT_CHANNELS.exportCorpus, e)
          }
        },
        // [F-FOLDER-01] INV-91 S1 队列闸判定源（main-window 缓存读——renderer
        // useLineageDirty 经 setQuitDirty 载荷 push）+ 双失效通知事件出口
        lineagePending: getLineagePending,
        sendFoldersChanged: () => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(EVENT_CHANNELS.foldersChanged, {})
          }
        },
        sendLineageChanged: () => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send(EVENT_CHANNELS.lineageChanged, {})
          }
        },
        // AI-06：伴随进程协议根（userData/ai-sensor——应用管目录，companion 消费；
        // ADR-0018：协议根保持全局，corpus 导出自当前库天然按课题）
        aiSensorRootDir: join(userDataDir, AI_SENSOR_DIR_NAME),
        // AI-10：zcode 基目录+技能模板源（prod=resourcesPath/ai-sensor，dev=仓库 tools/ai-sensor）
        zcodeBaseDir: process.env.SYNAPSE_ZCODE_HOME ?? homedir(),
        templateDir: resolveTemplateDir(__dirname, process.resourcesPath, app.isPackaged),
        http: {
          fetchJson: (url, schema) => fetchJson(url, { schema, fetchImpl: fetchLike, contactEmail }),
          fetchText: (url) => fetchText(url, { fetchImpl: fetchLike })
        }
      })
      // [F-DBCAMP-01 DB-2 U2b-2a] 启动恢复扫描（§3.D 崩溃恢复）：悬置 running
      // 任务批量 failed(interrupted)——ensureIdentity 后/services 返回前单点接线。
      // [r1 d1-N5] fail-fast 语义：恢复扫描失败=库级故障即启动失败暴露
      // （best-effort 不采纳——吞错会掩盖损坏态继续运行）
      await runStartupRecovery(services.aiTasks)
      return { db, repos, fileStore, services }
    }
  })
  // [W11-A/W12-E1②/W12-E2 02a] 课题业务历史能力清单=组合根单件（composition/
  // topic-history-assembly）：无条件装配（四条件门已删，enabled 链已删）——删除
  // 足迹绑定、协调器首代、换代与隔离 IPC 注册的唯一决定源。
  // 位置在容器创建后、首装前——上方 assemble 闭包经闭包引用本清单（TDZ 不可能
  // 触发：删除足迹端口在 assembleInto 执行时才消费）。
  const topicHistoryCapability = assembleTopicHistoryCapability({
    currentWorkspaceId: () => currentWorkspaceId,
    container
  })
  await container.assembleInto(layout.dataDir)
  // [W11-A/W12-E1②] 首装成功装配后创建协调器并绑定首代（异常向上抛）
  topicHistoryCapability.attachCoordinator()

  // 课题域服务（workspace 管理面在容器外——管理的是容器本身；空库迁移经
  // initWorkspaceDb 注入——services 层禁直连 db，装配面在 main 根）。
  // importInFlight=上方 gate 计数（F-D4：import in-flight 时 create/rename/
  // switch 抛 CONFLICT 中文，拒时零库副作用）
  const workspaceService = createWorkspaceService({
    userDataDir,
    importInFlight: importGate.inFlight,
    initWorkspaceDb,
    // [T3-P2] 课题文献计数（main 根装配面——services 禁直连 db 的依赖倒置）
    countPapers: countPapersInDir,
    closeCurrent: () => container.closeCurrent(),
    assembleInto: async (dataDir) => {
      await container.assembleInto(dataDir)
      // 当前课题 id 随课题装配原子切换（条件写守卫、历史域适配器与范围边界按它
      // 判 workspaceId；legacy-fresh 数据目录=userData，工作区 id 归一 default）
      currentWorkspaceId = dataDir === userDataDir ? DEFAULT_WS_ID : basename(dataDir)
      // [W11-A] 换代由能力清单承载（课题实际变化才换）
      topicHistoryCapability.rotateGeneration(currentWorkspaceId)
    }
  })

  // ── 协议 / CSP / IPC ──
  // [F-TESTSYS-01 T3] 同一原生对话框出口实例：普通=原生 dialog（零行为变化）；
  // 受控=index 传入的策略出口（打桩计数与 quit 确认同一实例——plan §3）。
  const dialogOutlet = controlled?.outlet ?? dialog
  registerAppFileProtocol(
    protocol,
    // 经容器间接取（switch 后活指向当前课题库——bootstrap 内一处接线）
    (paperId) => container.papersFileRef(paperId),
    container.fileStore, // 稳定 facade：switch 热换后协议读当前课题 files/
    // [F-VISFB-42] 图表分支查表（app-file://<paperId>/figures/<figureId>）
    (paperId, figureId) => container.figureFileRef(paperId, figureId)
  )
  // 装配对象具名化并标注 IpcAssemblyProbe（全推断类型）——漏组合
  // workspaces 在此编译期拦截（probe 头注双层闭合第①层；对象具名非新建，
  // 装配对象本身即原内联字面量）
  const ipcHandlers: IpcAssemblyProbe = {
    // workspaces 域由 bootstrap 组合注入（ComposedHandlerDomains——
    // ipc/index.ts+register.ts 零改动主控裁决；registerIpc 仍按接线表全量注册）
    ...createIpcHandlers({
      services: container.services, // 稳定 facade：deps.services 消费形态零改动
      // 对话框绑主窗口（模态）：装配在窗口创建之前，惰性 getter 在实际弹出时取
      // 窗口（取首个存活窗口；销毁/未就绪时对话框无父退化，可用性优先）
      dialogs: createElectronDialogs(
        () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null,
        dialogOutlet
      ),
      shell,
      userDataDir,
      ping: (host) => pingHost(`https://${host}/`, { fetchImpl: fetchLike }),
      setQuitDirty,
      setLineagePending,
      // [F-VISFB-14] 退出握手 flush 回执落点（[F-VISFB-64] 起=喂 policy receipt）
      reportQuitFlush: reportQuitFlushResult,
      // R2-SH3：闭包直引下方 const window（TDZ 不可能触发——IPC 调用来自
      // renderer，必然晚于窗口创建；dialogs 惰性 getter 同段先例）
      controlWindow: (action) => controlWindow(window, action),
      // P7E-04：剪贴板写口（electron.clipboard 结构兼容 deps.clipboard 注入面）
      clipboard
    }),
    // [T6.1-A] workspaces 域组合注入（管理面+活动夹范围——见 composeWorkspacesHandlers）
    workspaces: composeWorkspacesHandlers(workspaceService, topicHistoryCapability.activeFolderScope)
  }
  registerIpc(ipcHandlers)
  // [W11-A/W12-E1②] 隔离 IPC 注册由能力清单承载，先于窗口创建（scopeBoundary
  // 业务端口恒随装配提供——topic 完整装配不可缺的业务面）；协调器未装配=抛错
  topicHistoryCapability.registerIpc()
  applyCsp(session.defaultSession)

  // ── 主窗口 ──
  // isDev 以打包状态为准：打包后的应用即使在残留 SYNAPSE_DEV_SERVER 环境变量的
  // 机器上运行，也绝不加载外部 URL / 开 DevTools
  const devServerUrl = app.isPackaged ? undefined : process.env.SYNAPSE_DEV_SERVER
  const isDev = devServerUrl !== undefined
  Menu.setApplicationMenu(null)
  const bounds: WindowBounds = await loadBounds(userDataDir)
  const workArea = screen.getPrimaryDisplay().workArea
  // F-LIBUI-01 ⑦：恢复 bounds 对 workArea 全维（x/y+宽高）钳制——原只钳
  // 宽高、x/y 原样透传，持久化坐标偏下时窗口底边沉入任务栏
  const clamped = clampBounds(bounds, workArea)
  // [T3-U1] FOUC 首帧兜底：启动同步读主题档（settings.service 读侧迁移
  // 单源——退役档 dark/system→light）附 loadURL/loadFile theme query；
  // renderer 首帧脚本（public/theme-boot.js）写 documentElement.dataset.theme
  // （首帧前生效）。运行时单点真源仍=App effect（两者值一致——INV-71）
  const startupTheme = readThemeSync(userDataDir)
  const window = createMainWindow(
    BrowserWindow,
    {
      devServerUrl,
      entryFile: join(__dirname, '../renderer/index.html'),
      preloadScript: join(__dirname, '../preload/index.cjs'),
      isDev,
      startupTheme,
      // [W12-E2 02a] rollout 解析结果与 enabled 链均不传窗口（业务字段退役——
      // preload 常显原桥，无附加参数链；renderer 直配唯一交付档）
    },
    {
      x: clamped.x,
      y: clamped.y,
      width: clamped.width,
      height: clamped.height
    }
  )
  window.on('close', () => {
    if (!window.isDestroyed() && window.isVisible()) {
      // F-G3：取 normal 态 bounds——maximized 态关窗不落最大化尺寸
      void saveBounds(userDataDir, boundsToPersist(window))
    }
  })

  // [F-VISFB-64] TABS-04 退出拦截升级=关闭入口无条件握手（quit-close-policy
  // 装配——设计 docs/design/2026-10-18_f-visfb64-design.md）：close 一律
  // preventDefault+quit-flush 帧（缓存仅分级等待：clean grace 1000ms／dirty
  // 5000ms，超时只确认不静默销毁）；唯一 clean 销毁面=有效回执 false；取消
  // （C→I）发 quit-flush-abort 帧（epoch 水线——renderer 解冻 closing gate）。
  // 注册在 saveBounds 监听之后：确认退出路径下窗口几何已由前一个监听保存
  // （TABS-04 沿承）。now=Electron main 单调 performance.now（设计 §⑦）。
  installQuitCloseInterception(window, {
    now: () => performance.now(),
    sendQuitFlushFrame: (payload) => {
      window.webContents.send(EVENT_CHANNELS.quitFlush, payload)
    },
    sendAbortFrame: (payload) => {
      window.webContents.send(EVENT_CHANNELS.quitFlushAbort, payload)
    },
    confirmQuit: (message) => {
      // [64-e2e-hang·CI teardown] e2e 无人值守 seam：SYNAPSE_E2E_QUIT_AUTOCONFIRM=1
      // 时自动确认——脏态 C 确认框在无人语境（worker teardown 的 app.close()）无
      // 人点击即挂（CI run 39141915828 teardown 90s 超时实证）；生产不设此 env=
      // 零行为变化（覆盖退出=e2e-env launch 传 '0'——lineage T3 cancel/confirm
      // 两态自带 dialog 桩需真路径）。
      // [T3·返工 r2 R2②] 受控 main（有策略面）确认统一走受控出口——auto 档在
      // native-dialog-policy 内计数与 consumed 记录（原 env 直捷 return true 绕过
      // 策略计数/消费记录——复审 r2 阻断）；env 快捷仅保留给无策略面的普通/
      // Windows legacy 分支。
      if (controlled === undefined && process.env.SYNAPSE_E2E_QUIT_AUTOCONFIRM === '1') {
        return Promise.resolve(true)
      }
      return dialogOutlet
        .showMessageBox(window, {
          type: 'warning',
          message,
          buttons: ['确认退出', '取消'],
          // 默认焦点=取消：防误触回车/空格直接确认退出丢未落库数据）
          defaultId: 1,
          cancelId: 1,
          noLink: true
        })
        .then((r) => r.response === 0)
    }
  })

  // F-SESS-01：renderer 重载/崩溃（main 存活）→中止在途语料导出会话——否则
  // corpusItem 永不回传，streaming 永挂，EXPORT_BUSY 单飞锁永不释放。SPA 应用
  // 内路由不触发主帧导航——不误杀应用内跳转（service 头注跨格序列「导出中
  // 用户导航离开设置页」行为不变）；首次加载也触发 did-start-navigation：idle
  // 时 abort 返回 false 空转，无害
  window.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame) return
    if (!container.isAssembled()) return
    void container.services.corpus_export.abortActiveSession('渲染进程导航/重载，导出会话中止')
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    if (!container.isAssembled()) return
    void container.services.corpus_export.abortActiveSession(
      `渲染进程崩溃（${details.reason}），导出会话中止`
    )
  })

  // R2-SH3：maximize 状态推送（含双击 drag 区最大化等系统行为沿）→ renderer
  // 图标态；初值由 renderer 挂载时 get-state 拉取（主控预裁②：时序自包含）
  bindWindowStateEvents(window, (p) => window.webContents.send(EVENT_CHANNELS.windowState, p))

  // 窗口销毁后 window-all-closed 与 will-quit 都可能到达；数据库只关闭一次。
  let dbClosed = false
  return {
    window,
    shutdown: () => {
      if (dbClosed) return
      dbClosed = true
      container.closeCurrent()
    }
  }
}
