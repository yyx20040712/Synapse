import { expect, type Dialog, type Locator } from '@playwright/test'

/** V08f：只观察本次点击。旧版的询问必须判错，不能靠自动同意通过。 */
export async function deleteAnnotationDirectly(popup: Locator): Promise<void> {
  const win = popup.page()
  const dialogs: string[] = []
  const reject = async (dialog: Dialog): Promise<void> => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  }
  win.on('dialog', reject)
  try {
    await popup.getByRole('button', { name: '删除', exact: true }).click()
    expect(dialogs).toEqual([])
    await expect(popup).toHaveCount(0)
  } finally {
    win.off('dialog', reject)
  }
}
