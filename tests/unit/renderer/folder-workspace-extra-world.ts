/**
 * [T6.2 §5–6 独立测试块] folder-workspace-extra 测试族共用夹具（同前缀测试件
 * 专用；非测试件）。在 active-folder-world 造数上补 workspaces.switch/create
 * 两个局部 IPC 桩，并收口本族共用的目录操作与标量观察点。
 *
 * [UI01] 独立管理页与 Rail 课题钮已撤：课题切换、创建即切和故障回选都从文献库的
 * 真实目录（WorkspaceDirectory）发起。课题行按 li[data-workspace-id] 定位到
 * .ws-tree-topic 按钮（名称 .ws-tree-name）；已核实的当前课题行带
 * aria-current="location"。核实失败时业务不挂载（或隐藏），App 组合根在
 * workspace-boot 内挂故障面目录：不标 aria-current，清单当前项以 .ws-tree-record
 * 的「清单记录：…（未核实）」列出——它只是清单指针的记录，不是已核实的归属。
 *
 * 故障面目录在首核或普通重核失败时全部禁用，只能重试；实际装配失败且保有原身份
 * 时提供「刷新课题清单」，刷新后只可回选原库。普通重核失败为保留输入仍挂载
 * （隐藏）原文献库目录，本族操作一律不点隐藏节点。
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

/** 清单里的切换目标：乙课题（来源课题=active-folder-world 的 WS_ID） */
export const TOPIC_TARGET = 'ws-yi'
/** 目录课题行：按 li[data-workspace-id] 定位到 .ws-tree-topic 按钮（名称在 .ws-tree-name） */
export const topic = (id: string): string => `li[data-workspace-id="${id}"] .ws-tree-topic`
/** 已核实的当前课题行 */
export const CURRENT_TOPIC = '.ws-tree-topic[aria-current="location"]'
/** 故障面目录的课题行（App 组合根 workspace-boot 内的只读目录） */
export const recoveryTopic = (id: string): string => `.workspace-boot ${topic(id)}`
/** 故障面目录的清单记录（清单当前项，未核实） */
const RECORD = '.workspace-boot .ws-tree-record'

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

/** 按选择器取唯一按钮入口（本族入口均为 button——读 .disabled、发 .click）；缺失即
 *  报错，不做静默跳过 */
export function button(selector: string): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>(selector)
  if (el === null) throw new Error(`缺少操作入口：${selector}`)
  return el
}

/** 文献库目录就绪（清单与首核都已就绪，已核实的当前课题行在场）；进入前的世界桩
 *  调用记录清零（观察只计本段） */
export async function readyDirectory(): Promise<void> {
  expect(await waitFor(() => host.querySelector(CURRENT_TOPIC) !== null), '课题目录未就绪：清单或首核未就绪').toBe(true)
  api.workspaces.folderWork.mockClear()
  toastStoreSpy.mockClear()
}

/** 点击文献库目录的课题行（真实 runSwitch 入口） */
export async function clickTopic(id: string): Promise<void> {
  await act(async () => {
    button(topic(id)).click()
  })
}

/** 点击故障面目录的课题行（实际装配失败后业务已卸载，只余该目录） */
export async function clickRecoveryTopic(id: string): Promise<void> {
  await act(async () => {
    button(recoveryTopic(id)).click()
  })
}

/** 点故障面目录的「刷新课题清单」 */
export async function clickRefreshList(): Promise<void> {
  await act(async () => {
    button('.workspace-boot [aria-label="刷新课题清单"]').click()
  })
}

/** 故障面目录的清单记录文案；null=不在场 */
export function recordText(): string | null {
  const el = host.querySelector(RECORD)
  return el === null ? null : (el.textContent ?? '')
}

/** 课题名标量（DOM 元素不进断言） */
export function topicNames(): string[] {
  return [...host.querySelectorAll('.ws-tree-topics .ws-tree-name')].map((el) => el.textContent ?? '')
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
