// @vitest-environment jsdom
/**
 * [UI01 / v87 P2-W3] 目录新建与行内改名均取 schema 的 WORKSPACE_NAME_MAX，
 * 避免超长名称提交后才显示英文校验错误。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  workspaces: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), switch: vi.fn() }
})

import { WORKSPACE_NAME_MAX } from '../../../src/shared/ipc/schemas'
import { DirectoryWithFolder } from './workspace-directory-fixture'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { openTopicCreate, openTopicRename } from './workspace-directory-commands'

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 常规态挂载（库页同形：当前课题挂夹子树、提供新建文件夹入口→标题行分体「新建」） */
function mountDirectory(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<DirectoryWithFolder dirty={false} />)
  })
}

const WS_A = { id: 'w1', name: '默认课题', createdAt: '2026-01-01T00:00:00Z', paperCount: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.create.mockReset()
  stubApi.workspaces.rename.mockReset()
  stubApi.workspaces.switch.mockReset()
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: vi.fn() } })
  vi.spyOn(window, 'confirm').mockImplementation(() => false)
  useWorkspaceStore.setState({ items: [WS_A], currentId: 'w1', loading: false, error: null })
  stubApi.workspaces.list.mockResolvedValue({ ok: true, data: { items: [WS_A], currentId: 'w1' } })
  stubApi.workspaces.create.mockResolvedValue({ ok: true, data: { id: 'w2' } })
  stubApi.workspaces.rename.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('W3 课题名输入框 maxLength=WORKSPACE_NAME_MAX（schema 同源兑现）', () => {
  it('新建输入框（aria-label=新课题名称）携带 maxLength=WORKSPACE_NAME_MAX', () => {
    mountDirectory()
    openTopicCreate()
    const input = document.querySelector('input[aria-label="新课题名称"]') as HTMLInputElement | null
    expect(input === null, '新建输入框在场').toBe(false)
    expect(input!.maxLength, `maxLength=${WORKSPACE_NAME_MAX}（shared 常量单源）`).toBe(WORKSPACE_NAME_MAX)
  })

  it('行内改名输入框（aria-label=课题名称）携带 maxLength=WORKSPACE_NAME_MAX', () => {
    mountDirectory()
    const row = document.querySelector<HTMLButtonElement>('.ws-tree-topic')
    if (row === null) throw new Error('课题行不在场')
    // 旧件点铅笔钮（textContent=重命名）；入口改为行右键菜单「重命名」真实点击
    openTopicRename(row)
    const input = document.querySelector('input[aria-label="课题名称"]') as HTMLInputElement | null
    expect(input === null, '改名编辑器已开（行内输入框在场）').toBe(false)
    expect(input!.maxLength, `maxLength=${WORKSPACE_NAME_MAX}（shared 常量单源）`).toBe(WORKSPACE_NAME_MAX)
  })
})
