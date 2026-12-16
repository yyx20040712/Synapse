/**
 * [T6.1-B 拆件] AppHeader —— 顶栏 38px（自 App.tsx 纯移动，组合根行数红线；
 * 首屏分离后壳层与业务门解耦）。语义零变：
 * - wordmark 签名+居中 gsearch+caption 三键；整条 drag，三键/wordmark/gsearch
 *   =no-drag（皮肤住 theme-shell.css）
 * - T3-P2 gsearch：全局 Ctrl+K 聚焦（keymap 单例 id 'app-gsearch'——editable
 *   避让+修饰精确匹配两语义随 keymap 生效；preventDefault 显式声明防浏览器
 *   默认；注册/注销成对 INV-14）。v1 展示性控件——可聚焦可输入，无后端动作；
 *   提示语=受控空值显隐 span.ph（mockup .ph 语汇）
 * - R2-SH3：frameless 自绘 caption 三键（TitleBarControls——IPC 三动作不动）
 */
import { useEffect, useRef, useState } from 'react'
import { registerKeymap, unregisterKeymap } from '../shared/keymap'
import { TitleBarControls } from './TitleBarControls'

export function AppHeader(): JSX.Element {
  const gsearchRef = useRef<HTMLInputElement>(null)
  const [gsearchText, setGsearchText] = useState('')
  useEffect(() => {
    registerKeymap('app-gsearch', [
      { key: 'k', ctrl: true, preventDefault: true, handler: () => gsearchRef.current?.focus() }
    ])
    return () => unregisterKeymap('app-gsearch')
  }, [])

  return (
    <header className="app-header">
      <span className="wordmark">Syn<i>a</i>pse</span>
      <div className="gsearch">
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="M15.5 15.5L21 21" />
        </svg>
        <input
          ref={gsearchRef}
          type="text"
          aria-label="全局搜索"
          value={gsearchText}
          onChange={(e) => setGsearchText(e.target.value)}
        />
        {gsearchText === '' && (
          <span className="ph" aria-hidden="true">全局搜索</span>
        )}
        <span className="k" aria-hidden="true">Ctrl K</span>
      </div>
      <TitleBarControls />
    </header>
  )
}
