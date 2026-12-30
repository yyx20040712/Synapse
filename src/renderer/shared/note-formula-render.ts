import { render } from 'katex'
import 'katex/dist/katex.min.css'

// D9 只开放数学记号。按完整控制词或一个转义字符判断，不以命令前缀放行。
const commands = new Set(`
  frac dfrac tfrac sqrt mathrm left right
  alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa varkappa
  lambda mu nu xi omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega
  Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
  pm mp times div cdot ast circ bullet cross prod sum int iint iiint oint infty partial nabla
  le leq ge geq ne neq approx sim simeq equiv propto ll gg in notin subset subseteq supset supseteq
  to mapsto rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow
  cup cap emptyset forall exists angle perp parallel land lor neg dots ldots cdots
  sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth exp log ln lg lim max min sup inf
  lvert rvert vert lVert rVert Vert langle rangle lceil rceil lfloor rfloor
  quad qquad , : ; ! % _ { } # & $ |
`.trim().split(/\s+/))

function allowed(expression: string): boolean {
  // 只限制本次排版的工作量，不截短原文。
  if (expression.length > 4096) return false
  let depth = 0
  for (const [token] of expression.matchAll(/\\(?:[a-zA-Z]+|.)|./gs)) {
    if (token.startsWith('\\') && token !== '\\ ' && !commands.has(token.slice(1))) return false
    if (token === '%') return false
    if (token === '{' || token === '\\left') depth++
    if (token === '}' || token === '\\right') depth--
    if (depth < 0 || depth > 32) return false
  }
  return depth === 0
}

/** [F-FOLDERFLOW-01 RW6.2] 只处理一式。失败时调用方保留带界符的原文。 */
export function renderFormula(expression: string, displayMode: boolean): HTMLElement | null {
  if (!allowed(expression)) return null
  const host = document.createElement('span')
  let denied = false
  try {
    render(expression, host, {
      displayMode,
      output: 'htmlAndMathml',
      throwOnError: true,
      strict: 'error',
      maxExpand: 128,
      maxSize: 12,
      globalGroup: false,
      macros: Object.create(null),
      trust: () => {
        denied = true
        return false
      }
    })
  } catch {
    // 解析异常可能包含原文，不把消息交给日志或界面。
    return null
  }
  if (denied) return null
  // ADR-0038：按 MathML 中的参数位置判空。\alpha{}x 的分隔和 {}_1Q 的空基底都合法。
  const emptySlot = host.querySelector(
    ':is(semantics, mfrac, msqrt, mroot) > mrow:empty, ' +
      ':is(msub, msup, msubsup, munder, mover, munderover) > mrow:empty:not(:first-child)'
  )
  return emptySlot ? null : host
}
