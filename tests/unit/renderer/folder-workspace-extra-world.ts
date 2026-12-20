/**
 * [T6.2 §5–6 独立测试块] folder-workspace-extra 测试族共用夹具（同前缀测试件
 * 专用；非测试件）。在 active-folder-world 造数上补 workspaces.switch/create
 * 两个局部 IPC 桩，并收口本族共用的管理页操作与标量观察点。
 *
 * ── 真假分界 ──
 * 真：App 组合根、workspace/library/reader/lineage store、blockWorkspaceEntry
 * 与 recheckWorkspaceEntry 真实注入链、prepareWorkspaceSwitch 全量编排。
 * 桩（局部 IPC/传输面）：workspaces.switch、workspaces.create、location.reload、
 * window.confirm；来源查询与上下文桥沿用 active-folder-world 的单函数桥。
 * 不 mock App、写入链、prepare 或真实门。
 *
 * ── 桩域合并 ──
 * makeApiStub 的同域键为整体替换（后写者胜）：本件在 active-folder-world 求值
 * 之后重并 workspaces 域，使 folder-workspace-extra*.test.tsx 无论是否同时引入
 * workspace-switch-ack-world，list/folderContext/folderWork/switch/create 都在册。
 */
import { act } from 'react'
import { expect, vi } from 'vitest'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import { api, folderContext, host, waitFor } from './active-folder-world'

export const switchWorkspace = vi.fn()
export const createWorkspace = vi.fn()
export const reload = vi.fn()

/** 重并 workspaces 域（世界桩求值序无关的稳定合并——见件头说明；模块求值时执行一次） */
export function installWorkspaceStubs(): void {
  makeApiStub({
    workspaces: {
      list: api.workspaces.list,
      folderContext,
      folderWork: api.workspaces.folderWork,
      switch: switchWorkspace,
      create: createWorkspace
    }
  })
}

installWorkspaceStubs()

/** location.reload 传输面整体替换（jsdom 未实现——app-shell 族同口径） */
export function stubReload(): void {
  vi.stubGlobal('location', { reload })
}

/** 按选择器取唯一入口；缺失即报错，不做静默跳过 */
export function button(selector: string): HTMLElement {
  const el = host.querySelector<HTMLElement>(selector)
  if (el === null) throw new Error(`缺少操作入口：${selector}`)
  return el
}

/** 进入课题管理页并等卡就绪；进入前的世界桩调用记录清零（观察只计本段） */
export async function gotoWorkspaces(): Promise<void> {
  expectUnlocked()
  await act(async () => {
    button('nav.rail button[aria-label="课题"]').click()
  })
  expect(await waitFor(() => host.querySelector('.ws-card') !== null), '课题卡未就绪').toBe(true)
  api.workspaces.folderWork.mockClear()
  toastStoreSpy.mockClear()
}

function expectUnlocked(): void {
  const rail = host.querySelector<HTMLButtonElement>('nav.rail button[aria-label="课题"]')
  if (rail !== null && rail.disabled) throw new Error('课题钮仍被锁定：清单或首核未就绪')
}

/** 点击课题卡（真实 runSwitch 入口） */
export async function clickCard(selector: string): Promise<void> {
  await act(async () => {
    button(selector).click()
  })
}

/** 卡名标量（DOM 元素不进断言） */
export function cardNames(): string[] {
  return [...host.querySelectorAll('.ws-card .nm')].map((el) => el.textContent ?? '')
}

/** 切换确认提示文本；null=不在场 */
export function noticeText(): string | null {
  const el = host.querySelector('[data-testid="folder-navigation-notice"]')
  return el === null ? null : (el.textContent ?? '')
}

/** 点击提示上的「取消」（真实 dismiss 入口——本次不切，也不保留待执行目标） */
export async function clickNoticeCancel(): Promise<void> {
  await act(async () => {
    button('[data-testid="folder-navigation-notice"] button').click()
  })
}
