import { act } from 'react'

/** 引导态直接新建课题，已展开文件夹的目录从「新建」菜单进入。 */
export function openTopicCreate(root: ParentNode = document): void {
  const head = root.querySelector('.ws-tree-head')
  const trigger = head?.querySelector<HTMLButtonElement>('.ws-tree-new-solo, .ws-tree-new-more')
  if (!head || !trigger || trigger.disabled) throw new Error('目录新建入口不可用')
  act(() => { trigger.click() })
  if (trigger.hasAttribute('aria-haspopup')) {
    const create = [...head.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((item) => item.textContent === '新建课题')
    if (!create) throw new Error('新建菜单缺少新建课题')
    act(() => { create.click() })
  }
}

/** 从被点行打开菜单，不能用先切到该课题再改名替代。 */
export function openTopicRename(topic: HTMLButtonElement): void {
  act(() => { topic.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) })
  const rename = topic.closest('.ws-tree')?.querySelector<HTMLButtonElement>('[role="menuitem"]')
  if (!rename?.textContent?.includes('重命名')) throw new Error('课题菜单缺少重命名')
  act(() => { rename.click() })
}
