/**
 * [F-LAYER-01] settings service——业务自 ipc/settings.ts 下沉（零行为迁移，
 * 2026-09-19；裁决 6 域归位战役群梯队四首票）。
 *
 * ── 行为层 ──
 * - settings.json 读写 + 网络诊断（文件域+网络诊断域，无 repos 依赖）
 * - get：读 {userDataDir}/settings.json；不存在/损坏/不合 schema → 返回默认
 *   { contactEmail: DEFAULT_CONTACT_EMAIL, theme: 'light', uiScale: 'small' }
 *   （尽力写回文件）
 * - T3-P1/B1 读侧平滑迁移：JSON.parse 成功后、safeParse 前，raw.theme===
 *   'system'（A6 枚举退役）或 'dark'（B1 暗色主题删除）都改写为 'light'
 *   （存量 settings.json 兼容，contactEmail/uiScale/aiBudgets 零丢失，仅
 *   theme 单字段替换）
 * - set：原子写（单源=services/shared/atomic-write，F-DEDUP-01——先写 .tmp
 *   再 rename；req 已由 register 过 appSettingsSchema 校验）
 * - diagNetwork：对 shared/constants 的 ALLOWED_REMOTE_HOSTS 并发 deps.ping(host)，
 *   返回 [{host, ok, latencyMs}]
 *
 * ── 接口层 ──
 * - export function createSettingsService(deps: { userDataDir: string;
 *   ping: PingFn }): Pick<ApiHandlers['settings'], 'get' | 'set' | 'diagNetwork'>
 * - [T3-U1] export function readThemeSync(userDataDir): AppSettings['theme']
 *   ——启动同步读主题档（bootstrap 在 createMainWindow 前调，附 ?theme= 参
 *   供 renderer 首帧脚本消费——FOUC 首帧兜底）；与 readSettings 同链
 *   （退役档 dark/system→light 迁移+schema 校验），任一环节失败回退默认 light（禁抛），
 *   不写回文件（与 get 的尽力写回不同——启动只读）
 * - 方案 B（主控侦察裁定）：不挂 ServiceBundle（settings 无 repos 依赖，
 *   挂桶需改受锁桩工厂=超票面）——构造点=ipc 工厂 createSettingsIpc 内，
 *   注入面=IpcDeps.userDataDir/ping 现成字段
 *
 * ── 架构层 ──
 * - 可 import：node:fs/promises、node:path、shared/constants、
 *   shared/ipc/schemas、services/shared/atomic-write、
 *   shared/ipc/api-surface（type）+node:fs（[T3-U1] readThemeSync 同步读——
 *   FOUC 首帧兜底的启动路径读，架构面=文件域只读）
 * - 禁依赖 electron（L1 红线——core 可抽包，eslint services 块 group 强制）；
 *   禁上探 ipc 层（check-quality 按解析路径强制）
 * - 读写一律 UTF-8（教训 C4：中文乱码防线）；写回失败不阻断 get（默认值照常返回）
 *
 * ── 生命周期层 ──
 * - 无状态服务：每次 createSettingsService 构造独立闭包（路径随 deps 注入）；
 *   不做主题热切换（renderer 读 theme 自行处理）
 *
 * ── 文化层 ──
 * - 裁决书：docs/design/2026-09-18_complexity-governance-ruling.md
 *   裁决 6/§3 梯队四/§4 L1
 * - 测试：tests/unit/ipc/settings.test.ts（受锁零改——6 用例经 ipc 薄分发
 *   透传锁住本件全部公开行为）+tests/unit/services/settings-theme-boot.test.ts
 *   （[T3-U1 回炉 R4 补档] readThemeSync 同步读面 5 用例——合法档/system
 *   迁移/缺文件/损坏/越枚举回退 light）
 */
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appSettingsSchema, type AppSettings } from '../../shared/ipc/schemas'
import { ALLOWED_REMOTE_HOSTS, DEFAULT_CONTACT_EMAIL, SETTINGS_FILE_NAME } from '../../shared/constants'
import { AI_BUDGET_DEFAULTS } from '../../shared/models/ai-domain'
import { atomicWriteFile } from './shared/atomic-write'
import type { ApiHandlers } from '../../shared/ipc/api-surface'

/** 网络诊断探活签名（与 IpcDeps.ping 同形——注入面即现成字段） */
type PingFn = (host: string) => Promise<{ ok: boolean; latencyMs: number }>

// [F-DBCAMP-01 DB-2 U1] aiBudgets 键随 appSettingsSchema 输出型必含（默认值单源
// =AI_BUDGET_DEFAULTS——回退语义与 zod default 填充值逐位一致）
const DEFAULTS: AppSettings = {
  contactEmail: DEFAULT_CONTACT_EMAIL,
  theme: 'light',
  uiScale: 'small',
  aiBudgets: AI_BUDGET_DEFAULTS
}

/**
 * [T3-U1/B1] 存量退役主题档迁移（读侧单源——readSettings 与 readThemeSync
 * 共用）：'dark'（B1 暗色主题删除）与 'system'（A6 枚举退役）都改写为
 * 'light' 后再过 schema；单字段替换，其余字段（contactEmail/uiScale/
 * aiBudgets）原样透传零丢失——若不先迁移，safeParse 整档失败会使读取回退
 * 整份默认值，连带重置用户已存设置。
 */
function migrateLegacyTheme(parsedJson: unknown): void {
  if (typeof parsedJson === 'object' && parsedJson !== null) {
    const holder = parsedJson as { theme?: unknown }
    if (holder.theme === 'system' || holder.theme === 'dark') {
      holder.theme = 'light'
    }
  }
}

/**
 * [T3-U1] 启动主题档同步读（FOUC 首帧兜底——bootstrap 在 createMainWindow
 * 前调，值经 loadURL/loadFile 附 ?theme= 参给 renderer 首帧脚本）。与
 * readSettings 同一解析链（退役档 dark/system→light 迁移+schema 校验）；
 * 不存在/损坏/不合 schema 一律回退默认 light 且禁抛（启动路径），不写回文件。
 */
export function readThemeSync(userDataDir: string): AppSettings['theme'] {
  try {
    const raw = readFileSync(join(userDataDir, SETTINGS_FILE_NAME), 'utf-8')
    const parsedJson: unknown = JSON.parse(raw)
    migrateLegacyTheme(parsedJson)
    const parsed = appSettingsSchema.safeParse(parsedJson)
    if (parsed.success) {
      return parsed.data.theme
    }
  } catch {
    // 不存在/损坏：走默认
  }
  return DEFAULTS.theme
}

/**
 * [F-TESTSYS-01 T3 迁移] 出网联系人邮箱读取（原 bootstrap.ts 尾部私有 helper
 * 原样迁入——bootstrap 为受控接线腾行数预算，职责=设置文件读取归本件；实现
 * 与行为零变化：合法 email 字段或缺席/损坏回退 DEFAULT_CONTACT_EMAIL）。
 */
export async function readContactEmail(userDataDir: string): Promise<string> {
  try {
    const raw = await readFile(join(userDataDir, SETTINGS_FILE_NAME), 'utf-8')
    const parsed = JSON.parse(raw) as { contactEmail?: unknown }
    if (typeof parsed.contactEmail === 'string' && parsed.contactEmail.includes('@')) {
      return parsed.contactEmail
    }
  } catch {
    // 无设置文件：用默认值
  }
  return DEFAULT_CONTACT_EMAIL
}

export function createSettingsService(deps: {
  userDataDir: string
  ping: PingFn
}): Pick<ApiHandlers['settings'], 'get' | 'set' | 'diagNetwork'> {
  const settingsPath = join(deps.userDataDir, SETTINGS_FILE_NAME)

  /** 读文件 → zod 校验；任一环节失败返回默认（损坏文件交由写回覆盖） */
  async function readSettings(): Promise<AppSettings> {
    try {
      const raw = await readFile(settingsPath, 'utf-8')
      const parsedJson: unknown = JSON.parse(raw)
      migrateLegacyTheme(parsedJson)
      const parsed = appSettingsSchema.safeParse(parsedJson)
      if (parsed.success) {
        return parsed.data
      }
    } catch {
      // 不存在/损坏：走默认
    }
    return DEFAULTS
  }

  return {
    async get(_req) {
      const settings = await readSettings()
      if (settings === DEFAULTS) {
        // 尽力写回默认（失败不阻断返回；下次 get 仍一致）
        try {
          await atomicWriteFile(settingsPath, `${JSON.stringify(settings, null, 2)}\n`)
        } catch {
          // 目录只读等环境问题：默认值照常返回
        }
      }
      return settings
    },

    async set(req) {
      await atomicWriteFile(settingsPath, `${JSON.stringify(req, null, 2)}\n`)
      return req
    },

    async diagNetwork(_req) {
      const items = await Promise.all(
        ALLOWED_REMOTE_HOSTS.map(async (host) => {
          const r = await deps.ping(host)
          return { host, ok: r.ok, latencyMs: r.latencyMs }
        })
      )
      return items
    }
  }
}
