// @vitest-environment jsdom
/**
 * [F-UIRES-01 批 A RR1→T6.1-B 对照候选] FolderNav 行内编辑流（folder-nav.test.tsx
 * 拆件——ESLint max-lines 500 红线）：重命名三键范式/F2 键等价/双击等价（批 α
 * 2026-10-03 用户裁决翻转：双击文件夹行进重命名）/CONFLICT 输入保留/RR1-4
 * skipBlur 跨格序列（Esc 取消后 Enter 提交不被驻留标记吞）/RR1-7 create·rename
 * 在途守卫（在途窗 Enter/失焦零双发）/§2.2 W-2 行内编辑×folders.changed 外部
 * 刷新输入保留。
 * [T6.1-B] FolderNav 不收 onChange（挂载改走 folder-nav-world 的 NavHost——真实
 * store 订阅接线，LibraryPage 同形态）；「全部文献」合计虚拟行退役：双击 no-op
 * 旧例替代=无虚拟可交互行负锚+真实非目标区域双击零编辑零写+主图（可改名真实
 * 对象）双击进编辑对照（不可把主图当禁用对象）。always-active（不经
 * guardedDescribe）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toastSpy } from '../../utils/api-client-mock'
import {
  api,
  buttonByText,
  clickEl,
  enterValue,
  fireFoldersChanged,
  folder,
  host,
  installWorld,
  F_JIA,
  MAIN,
  mountNav,
  resetWorldStores,
  rightClickRow,
  rowByText,
  setCatalog,
  settle,
  unmountNav
} from './folder-nav-world'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'

beforeEach(() => {
  installWorld()
  resetWorldStores()
  toastSpy.mockClear()
})

afterEach(async () => {
  await unmountNav()
})

/** [批 α 2026-10-03] 双击进重命名（用户裁决翻转——与课题卡/WorkspacesPage 范式统一） */
function dblClick(el: HTMLElement | undefined): void {
  expect(el).toBeDefined()
  act(() => {
    el!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }))
  })
}

function renameInput(): HTMLInputElement | null {
  return host?.querySelector<HTMLInputElement>('input[aria-label="重命名文件夹名"]') ?? null
}

async function clickMenuButton(label: string): Promise<void> {
  const btn = [...(host?.querySelectorAll<HTMLButtonElement>('[data-testid="folder-menu"] button') ?? [])].find(
    (b) => (b.textContent ?? '').startsWith(label)
  )
  await clickEl(btn)
}

describe('F-UIRES-01 U1 重命名行内编辑（单源——FolderRenameDialog 退役）', () => {
  async function openRename(): Promise<HTMLInputElement> {
    await mountNav()
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    const input = renameInput()
    expect(input, '行内重命名输入在场').not.toBeNull()
    return input as HTMLInputElement
  }

  it('菜单重命名→行内输入（预填现名）Enter 提交 rename({id,name})→列表刷新', async () => {
    const input = await openRename()
    expect(input.value).toBe('调研计划')
    api.folders.rename.mockResolvedValue({ ok: true, data: { ok: true } })
    setCatalog([folder(MAIN, '主图', 2), folder(F_JIA, '改名后的图', 1)])
    enterValue(input, '改名后的图')
    await settle()
    expect(api.folders.rename).toHaveBeenCalledWith({ id: F_JIA, name: '改名后的图' })
    await settle()
    expect(rowByText('改名后的图')).toBeDefined()
    expect(renameInput()).toBeNull()
  })

  it('Esc 取消行内编辑（零 IPC）', async () => {
    const input = await openRename()
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
    expect(api.folders.rename).not.toHaveBeenCalled()
    expect(renameInput()).toBeNull()
  })

  it('组词中 Enter 不提交（isComposing 守卫——F-UIRES-02 范式）', async () => {
    const input = await openRename()
    api.folders.rename.mockResolvedValue({ ok: true, data: { ok: true } })
    enterValue(input, '组词中的名', true)
    await settle()
    expect(api.folders.rename).not.toHaveBeenCalled()
    expect(renameInput()).not.toBeNull()
  })

  it('CONFLICT 拒→toast 中文原文+输入保留（本行提交权威）', async () => {
    const input = await openRename()
    api.folders.rename.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '文件夹名已被占用' }
    })
    enterValue(input, '主图')
    await settle()
    expect(toastSpy).toHaveBeenCalledWith('文件夹名已被占用', 'error')
    const kept = renameInput()
    expect(kept, '失败后输入保留').not.toBeNull()
    expect(kept?.value).toBe('主图')
  })

  it('F2 键等价：文件夹行 keydown F2 直入行内编辑（菜单 sub 提示的兑现面）', async () => {
    await mountNav()
    act(() => {
      rowByText('调研计划')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))
    })
    await settle()
    expect(renameInput()).not.toBeNull()
  })

  it('双击等价（批 α 2026-10-03 用户裁决翻转）：双击文件夹行→行内编辑预填现名', async () => {
    await mountNav()
    dblClick(rowByText('调研计划'))
    await settle()
    const input = renameInput()
    expect(input, '双击后行内重命名输入在场').not.toBeNull()
    expect(input?.value).toBe('调研计划')
  })

  it('无虚拟可交互行+真实非目标区域双击零编辑零写（[F-ALIGN-01 D5]+[T6.1-B] 虚拟行退役——主图可改名非禁用对象）', async () => {
    await mountNav()
    // 无虚拟行：合计/未归档行不存在（退役消亡——通用负锚；本世界无同名种子）
    expect(rowByText('全部文献')).toBeUndefined()
    expect(rowByText('未归档')).toBeUndefined()
    // 真实非目标区域（导航头）双击：不进编辑、零 IPC
    const head = host.querySelector('.lib-fnav-head')
    act(() => {
      head!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }))
    })
    await settle()
    expect(renameInput()).toBeNull()
    expect(api.folders.rename).not.toHaveBeenCalled()
    // 对照组：主图=可改名真实对象——双击进编辑（不可把主图当禁用对象）
    dblClick(rowByText('主图'))
    await settle()
    const input = renameInput()
    expect(input, '主图行双击进行内编辑').not.toBeNull()
    expect(input?.value).toBe('主图')
  })

  it('busy 期双击不进重命名（§2.1 清单——导入中编辑入口锁定）', async () => {
    await mountNav()
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await settle()
    dblClick(rowByText('调研计划'))
    await settle()
    expect(renameInput()).toBeNull()
  })

  it('RR1-4 跨格序列：Esc 取消（skipBlur 标记）后紧接重命名 Enter 提交生效（标记不得驻留吞提交）', async () => {
    await mountNav()
    // 第一格：开重命名→Esc 取消（置 skipBlur 标记，输入卸载无 blur 消费）
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    act(() => {
      renameInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
    expect(renameInput()).toBeNull()
    // 第二格：紧接右键重命名→fill→Enter——rename 必须发出（旧实现被驻留标记静默吞）
    api.folders.rename.mockResolvedValue({ ok: true, data: { ok: true } })
    setCatalog([folder(MAIN, '主图', 2), folder(F_JIA, '改名后的图', 1)])
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    enterValue(renameInput() as HTMLInputElement, '改名后的图')
    await settle()
    expect(api.folders.rename).toHaveBeenCalledWith({ id: F_JIA, name: '改名后的图' })
  })

  it('RR1-7 在途守卫：rename 提交在途窗内 Enter 连按/失焦零双发（单次 IPC）', async () => {
    await mountNav()
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    let resolveRename!: (v: unknown) => void
    api.folders.rename.mockImplementation(() => new Promise((r) => {
      resolveRename = r
    }))
    const input = renameInput() as HTMLInputElement
    enterValue(input, '改名后的图')
    await settle()
    // 在途窗内：Enter 再按+失焦——零二次 IPC
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    act(() => {
      input.dispatchEvent(new Event('blur', { bubbles: false }))
    })
    await settle()
    expect(api.folders.rename).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveRename({ ok: true, data: { ok: true } })
    })
    await settle()
  })

  it('RR1-7 在途守卫：create 提交在途窗内 Enter 连按零双发（单次 IPC）', async () => {
    await mountNav()
    await clickEl(buttonByText('新建文件夹'))
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新文件夹名"]')
    let resolveCreate!: (v: unknown) => void
    api.folders.create.mockImplementation(() => new Promise((r) => {
      resolveCreate = r
    }))
    enterValue(input as HTMLInputElement, '新领域')
    await settle()
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(api.folders.create).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveCreate({ ok: true, data: folder('f-9', '新领域', 0) })
    })
    await settle()
  })

  it('RR2-1 空名提交：Enter→toast「文件夹名不能为空」在场+零 IPC（旧 FolderFilter 反馈回归）', async () => {
    const input = await openRename()
    // 置空（原生 setter 清值）→Enter
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(input, '')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(toastSpy).toHaveBeenCalledWith('文件夹名不能为空', 'info')
    expect(api.folders.rename).not.toHaveBeenCalled()
  })

  it('RR2-1 在途窗再 Enter：pending 静默——零 toast 零双发（拒因是在途非空名，文案不得反发）', async () => {
    await mountNav()
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    let resolveRename!: (v: unknown) => void
    api.folders.rename.mockImplementation(() => new Promise((r) => {
      resolveRename = r
    }))
    const input = renameInput() as HTMLInputElement
    enterValue(input, '改名后的图')
    await settle()
    // 在途窗内再 Enter：pending 静默（不得弹「文件夹名不能为空」——名非空拒因是在途）
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(toastSpy).not.toHaveBeenCalled()
    expect(api.folders.rename).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveRename({ ok: true, data: { ok: true } })
    })
    await settle()
  })

  it('RR2-4 跨会话残余清零：Esc 取消→重开重命名→失焦提交生效（标记生命周期绑定会话开口）', async () => {
    await mountNav()
    // 第一会话：Esc 取消（标记驻留——卸载无 blur 消费者）
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    act(() => {
      renameInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
    // 第二会话：重开（会话开口清零标记）→改值→失焦——提交必须生效
    api.folders.rename.mockResolvedValue({ ok: true, data: { ok: true } })
    rightClickRow(F_JIA)
    await clickMenuButton('重命名')
    await settle()
    const input = renameInput() as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(input, '失焦提交名')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    await settle()
    expect(api.folders.rename).toHaveBeenCalledWith({ id: F_JIA, name: '失焦提交名' })
  })

  it('行内编辑×外部刷新（§2.2 W-2）：编辑在途 folders.changed 重拉→输入保留不卸载', async () => {
    const input = await openRename()
    enterValue(input, '并发改名中', true)
    await settle()
    act(() => {
      fireFoldersChanged()
    })
    await settle()
    const kept = renameInput()
    expect(kept, '外部刷新后编辑行仍在场').not.toBeNull()
    expect(kept?.value).toBe('并发改名中')
  })
})
