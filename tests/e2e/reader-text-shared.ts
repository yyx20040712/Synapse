/**
 * reader e2e 共享配方单源（自 reader-text.spec.ts [W12-E3 批01a] 中性拆件迁驻：
 * 原件 1657/1658 行数锁已顶、两层历史格迁移需增行；配方代码逐字迁移、测试标题
 * 映射不丢。依赖门常量/延期哨/种子+首跳建库+二次启动配方供 reader-text 主件与
 * 拆出 spec 共用——不注册 test、不 import .spec.ts。
 * [UX6-A/R21] 重开回读的二次启动配方（relaunchAndOpen）自主件四处局部重复迁驻
 * （R21 观察点迁移需增行——迁出重复逻辑，不删注释）。）
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isTicketDone } from '../../tickets/registry'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow } from './e2e-env'

export const DEPS = ['SR-RDR-02', 'SR-LIB-01', 'SR-LIB-02', 'SR-RDR-04'] as const
/** 标注链后半的依赖：渲染链 + 两个标注层（划选保存/渲染命中） */
export const ANNOTATION_DEPS = [...DEPS, 'SR-RDR-05', 'SR-RDR-06'] as const
/** F-02 批 2 依赖：四层多页化收口（动态锚定根+跳页兼容——划选链回归承载） */
export const F02_DEPS = [...ANNOTATION_DEPS, 'SR2-F-02'] as const

/** 依赖未就绪则整测延期（翻 done 即激活）；逐测声明——标注链不绑架渲染断言 */
export function skipIfPending(deps: readonly string[]): void {
  const pending = deps.filter((d) => !isTicketDone(d))
  test.skip(pending.length > 0, `延期：依赖工单未完成 [${pending.join(', ')}]`)
}

/** F-01 批 1 依赖：渲染链 + 页列几何/懒渲染（多页可见断言的承载者） */
export const COLUMN_DEPS = [...DEPS, 'SR2-F-01'] as const

export const TABS_DEPS = [...DEPS, 'SR2-TABS-01', 'SR2-TABS-02', 'SR2-TABS-04'] as const

export const F03_DEPS = [...DEPS, 'SR2-F-01', 'SR2-TABS-01', 'SR2-F-03'] as const

export const P7A_DEPS = [...ANNOTATION_DEPS, 'SR2-KEY-01', 'SR2-KEY-02', 'SR2-UIK-01'] as const

export const C_DEPS = [...DEPS, 'SR2-C-03', 'SR2-C-04', 'SR2-C-05', 'SR2-C-06'] as const

export const F06_DEPS = [...COLUMN_DEPS, 'SR2-F-06'] as const

/** A3 悬置写修票依赖：P7-C 面板链 + tab 骨架 + 灰点关闭确认（弃改收口点） */
export const A3_DEPS = [...C_DEPS, 'SR2-TABS-01', 'SR2-TABS-02', 'SR2-TABS-03'] as const

/** 种子+首跳建库+受管文件落盘+二次启动（标注链各测共用配方；标题区分文献；
 *  bytes 可换多行 fixture——F-A1 多行划选） */
export async function seedAndLaunch(
  title: string,
  bytes: Uint8Array = createTinyPdf(`${title} ${PDF_KNOWN_TEXT}`)
): Promise<{ app: ElectronApplication; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-annot-'))
  // 第一跳：让应用自己完成建库迁移（不 import src 内部模块——Playwright 不认 ?raw）
  await bootstrapMigrations(userData)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, title)
  return { app: await launch(userData), userData }
}

/** 二次启动同库并从文献库打开同篇（reader-text.spec 重开回读各处原四处逐字相同的
 *  配方：首窗→「文献库」按钮→双击题名→PDF 已知文本可见）；返回应用与首窗，调用方
 *  负责 app.close。 */
export async function relaunchAndOpen(
  userData: string,
  title: string
): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByText(title).first().dblclick()
  await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
  return { app, win }
}
