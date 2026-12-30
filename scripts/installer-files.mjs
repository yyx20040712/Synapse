import { extractFile, listPackage, statFile, uncache } from '@electron/asar'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const APP_EXE = 'Synapse.exe'
const root = resolve(import.meta.dirname, '..')
const licenses = ['KATEX-MIT.txt', 'REACT-APACHE-2.0.txt', 'AMS-OFL.txt', 'ATTRIBUTIONS.txt']
const assets = 'out/renderer/assets'
const binding = 'node_modules/better-sqlite3/prebuilds/win32-x64.node'

function verifyLicenses(resources) {
  for (const name of licenses) {
    const file = join('third-party', 'katex', name)
    const original = readFileSync(join(root, 'build', file))
    if (!original.length || !readFileSync(join(resources, file)).equals(original)) {
      throw new Error(`安装包许可与原件不符：${name}`)
    }
  }
}

// ADR-0038：只检查上游字体声明中的 URL。Vite 给独立文件加哈希，小字体可直接内联。
function fontUrls(css) {
  return Array.from(css.matchAll(/url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/g), match => match[1])
}

function verifyFonts(css, read) {
  const dist = join(root, 'node_modules', 'katex', 'dist')
  const originals = fontUrls(readFileSync(join(dist, 'katex.min.css'), 'utf8'))
  const installed = fontUrls(css)
  if (originals.length !== 60 || installed.length !== originals.length) {
    throw new Error(`KaTeX 字体引用数量不符：上游 ${originals.length}，已安装 ${installed.length}`)
  }
  let inline = 0
  for (const [index, file] of originals.entries()) {
    const url = installed[index]
    const data = /^data:font\/[\w-]+;base64,([\w+/]+=*)$/.exec(url)
    let bytes
    if (data) {
      inline++
      bytes = Buffer.from(data[1], 'base64')
    } else {
      if (!/^\.\/KaTeX_[\w-]+\.(woff2?|ttf)$/.test(url)) throw new Error(`字体不是包内相对引用：${file}`)
      bytes = read(`${assets}/${url.slice(2)}`)
    }
    if (!bytes.equals(readFileSync(join(dist, file)))) throw new Error(`字体内容不符：${file}`)
  }
  return { fonts: installed.length, inline }
}

function verifyArchive(archive) {
  const entries = listPackage(archive).map(path => path.replaceAll('\\', '/').replace(/^\//, ''))
  const extra = entries.find(path => /(^|\/)node_modules\/(katex|commander)(\/|$)/.test(path))
  if (extra) throw new Error(`安装包含未计划分发的依赖：${extra}`)
  const read = path => {
    if (!entries.includes(path)) throw new Error(`ASAR 缺少 ${path}`)
    const bytes = extractFile(archive, join(path))
    if (!bytes.length) throw new Error(`ASAR 文件为空：${path}`)
    return bytes
  }
  for (const entry of ['out/main/index.js', 'out/preload/index.cjs', 'out/renderer/index.html']) read(entry)
  // ASAR 中只有解包标记不算通过，必须实际读到安装目录中的 Windows 预构建绑定。
  if (!read(binding).equals(readFileSync(join(root, binding))) || !statFile(archive, join(binding)).unpacked) {
    throw new Error(`原生绑定未正确解包：${binding}`)
  }
  const formula = ext => {
    const matches = entries.filter(path => path.startsWith(`${assets}/note-formula-render-`) && path.endsWith(ext))
    if (matches.length !== 1) throw new Error(`公式资源 ${ext} 应有一份，实际 ${matches.length}`)
    return read(matches[0]).toString('utf8')
  }
  const js = formula('.js')
  if (!js.includes('KaTeX adapted hyphenate and escapeTextForBrowser') ||
      !js.includes('Copyright 2013-2014 Facebook, Inc. Apache-2.0; see resources/third-party/katex/ATTRIBUTIONS.txt')) {
    throw new Error('公式脚本缺少改编声明')
  }
  return verifyFonts(formula('.css'), read)
}

/** SR-PKG-02：旧包只核实可执行文件；同版冒烟按当前锁定的资源和许可核实安装结果。 */
export function checkInstalledFiles(installDir, { resources = false } = {}) {
  if (!existsSync(join(installDir, APP_EXE))) throw new Error(`安装目录无 ${APP_EXE}`)
  if (!resources) return
  const dir = join(installDir, 'resources')
  verifyLicenses(dir)
  const archive = join(dir, 'app.asar')
  try {
    return verifyArchive(archive)
  } finally {
    uncache(archive)
  }
}
