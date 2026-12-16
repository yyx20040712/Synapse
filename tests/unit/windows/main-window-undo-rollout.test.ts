import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { WINDOW_SECURITY_FLAGS, createMainWindow, type MainWindowLoad } from '../../../src/main/windows/main-window'

/**
 * W12-E2 02a：窗口业务字段退役锁（undoRollout/isolationHistoryEnabled 不再进
 * MainWindowLoad——query 拼参与 preload additionalArguments 链随 E2.1 删除）。
 * Ctor 记录每次真实 options（getter 仅旁证）：逐格断言 loadURL/loadFile 收到的
 * 真实 URL/载荷与 webPreferences 形态——用带旧字段的额外属性变量（值
 * lineage、enabled=true）证旧码确会加参而新码忽略（非自有键、非拼参）；各格
 * 安全项/preload 不变、无 additionalArguments。
 */
function makeCtor() {
  const loadURL = vi.fn()
  const loadFile = vi.fn()
  const ctorOptions: Array<Record<string, unknown>> = []
  const fakeWin = {
    once: vi.fn(),
    on: vi.fn(),
    loadURL,
    loadFile,
    webContents: {
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      getURL: () => 'file:///renderer/index.html',
      session: { setPermissionRequestHandler: vi.fn() }
    }
  }
  const Ctor = function ctor(this: unknown, options: Record<string, unknown>) {
    ctorOptions.push(options)
    return fakeWin
  } as unknown as typeof BrowserWindow
  return { Ctor, loadURL, loadFile, ctorOptions }
}

const BASE: MainWindowLoad = {
  entryFile: 'out/renderer/index.html',
  preloadScript: 'out/preload/index.cjs',
  isDev: false
}

/** 带退役业务字段的额外属性变量（旧码读它加参/拼 query——新码必须忽略）。 */
const LEGACY_FIELDS = { isolationHistoryEnabled: true, undoRollout: 'lineage' } as const

function expectSecurityShape(options: Record<string, unknown>): void {
  const webPreferences = options.webPreferences as Record<string, unknown>
  expect(webPreferences).toBeDefined()
  expect(webPreferences.additionalArguments).toBeUndefined()
  expect(Object.prototype.hasOwnProperty.call(webPreferences, 'additionalArguments')).toBe(false)
  expect(webPreferences.preload).toBe('out/preload/index.cjs')
  for (const [key, value] of Object.entries(WINDOW_SECURITY_FLAGS)) {
    expect(webPreferences[key]).toEqual(value)
  }
}

describe('windows/main-window —— 业务字段退役后的窗口载荷', () => {
  it('旧调用缺业务字段保持零附参；webPreferences 无 additionalArguments', () => {
    const dev = makeCtor()
    createMainWindow(dev.Ctor, { ...BASE, devServerUrl: 'http://localhost:5173/' }, { width: 1280, height: 800 })
    expect(dev.loadURL).toHaveBeenCalledWith('http://localhost:5173/')
    expectSecurityShape(dev.ctorOptions[0] ?? {})
    const prod = makeCtor()
    createMainWindow(prod.Ctor, BASE, { width: 1280, height: 800 })
    expect(prod.loadFile).toHaveBeenCalledWith('out/renderer/index.html', undefined)
    expectSecurityShape(prod.ctorOptions[0] ?? {})
  })

  it('带旧字段额外属性变量：新码忽略——零拼参零附参（旧码在此格确会加参与拼 query）', () => {
    const dev = makeCtor()
    createMainWindow(
      dev.Ctor,
      { ...BASE, devServerUrl: 'http://localhost:5173/', ...LEGACY_FIELDS } as unknown as MainWindowLoad,
      { width: 1280, height: 800 }
    )
    expect(dev.loadURL).toHaveBeenCalledWith('http://localhost:5173/')
    expect(dev.loadURL.mock.calls[0]?.[0]).not.toContain('undoRollout')
    expectSecurityShape(dev.ctorOptions[0] ?? {})
    const prod = makeCtor()
    createMainWindow(
      prod.Ctor,
      { ...BASE, ...LEGACY_FIELDS } as unknown as MainWindowLoad,
      { width: 1280, height: 800 }
    )
    expect(prod.loadFile).toHaveBeenCalledWith('out/renderer/index.html', undefined)
    expectSecurityShape(prod.ctorOptions[0] ?? {})
  })

  it('theme 组合照旧：dev ?theme=sepia / file {query:{theme:light}}；旧字段在场也不拼 undoRollout', () => {
    const dev = makeCtor()
    createMainWindow(
      dev.Ctor,
      { ...BASE, devServerUrl: 'http://localhost:5173/', startupTheme: 'sepia', ...LEGACY_FIELDS } as unknown as MainWindowLoad,
      { width: 1280, height: 800 }
    )
    expect(dev.loadURL).toHaveBeenCalledWith('http://localhost:5173/?theme=sepia')
    expect(dev.loadURL.mock.calls[0]?.[0]).not.toContain('undoRollout')
    expectSecurityShape(dev.ctorOptions[0] ?? {})
    const prod = makeCtor()
    createMainWindow(
      prod.Ctor,
      { ...BASE, startupTheme: 'light', ...LEGACY_FIELDS } as unknown as MainWindowLoad,
      { width: 1280, height: 800 }
    )
    expect(prod.loadFile).toHaveBeenCalledWith('out/renderer/index.html', { query: { theme: 'light' } })
    expectSecurityShape(prod.ctorOptions[0] ?? {})
  })

  it('无 theme：原 URL / file 第二参 undefined（其余导航策略不变）', () => {
    const dev = makeCtor()
    createMainWindow(
      dev.Ctor,
      { ...BASE, devServerUrl: 'http://localhost:5173/', ...LEGACY_FIELDS } as unknown as MainWindowLoad,
      { width: 1280, height: 800 }
    )
    expect(dev.loadURL).toHaveBeenCalledWith('http://localhost:5173/')
    expectSecurityShape(dev.ctorOptions[0] ?? {})
    const prod = makeCtor()
    createMainWindow(
      prod.Ctor,
      { ...BASE, ...LEGACY_FIELDS } as unknown as MainWindowLoad,
      { width: 1280, height: 800 }
    )
    expect(prod.loadFile).toHaveBeenCalledWith('out/renderer/index.html', undefined)
    expectSecurityShape(prod.ctorOptions[0] ?? {})
  })
})
