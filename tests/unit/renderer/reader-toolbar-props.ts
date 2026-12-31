import type { ReaderToolbar } from '../../../src/renderer/features/reader/view/ReaderToolbar'

type ToolbarProps = Parameters<typeof ReaderToolbar>[0]

/** 单独挂载工具栏时提供完整的受控状态。各用例只覆盖本次操作涉及的属性。 */
export function toolbarProps(overrides: Partial<ToolbarProps> = {}): ToolbarProps {
  return {
    page: 0,
    totalPages: 10,
    zoom: 1,
    color: 'yellow',
    pageLayout: 'single',
    selectionMode: false,
    outlineOpen: false,
    researchOpen: false,
    searchBox: null,
    onNavigate: () => undefined,
    onZoom: () => undefined,
    onColor: () => undefined,
    onFitWidth: () => undefined,
    onTogglePageLayout: () => undefined,
    onToggleSelectionMode: () => undefined,
    onToggleOutline: () => undefined,
    onToggleResearch: () => undefined,
    ...overrides
  }
}
