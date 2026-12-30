import { createPackageWithOptions, uncache } from '@electron/asar'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { checkInstalledFiles } from '../../../scripts/installer-files.mjs'

// SR-PKG-02：只构造安装目录，不启动 exe。字体取锁内原件，分别走 CSS 相对路径和内联数据。
const assets = 'out/renderer/assets'
const native = 'node_modules/better-sqlite3/prebuilds/win32-x64.node'
const license = 'third-party/katex'
let dir: string
let resources: string
let contents: string
let archive: string

function put(name: string, data: string | Buffer): void {
  const path = join(contents, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-install-check-'))
  resources = join(dir, 'resources')
  archive = join(resources, 'app.asar')
  contents = join(dir, 'package')
  writeFileSync(join(dir, 'Synapse.exe'), 'test')
  cpSync(join('build', license), join(resources, license), { recursive: true })
  for (const path of ['out/main/index.js', 'out/preload/index.cjs', 'out/renderer/index.html']) put(path, 'entry')
  put(native, readFileSync(native))
  put(`${assets}/note-formula-render-test.js`, '/*! KaTeX adapted hyphenate and escapeTextForBrowser (renamed escape) from React: changed names, wrappers and string conversion. Copyright 2013-2014 Facebook, Inc. Apache-2.0; see resources/third-party/katex/ATTRIBUTIONS.txt */')
  const dist = 'node_modules/katex/dist'
  const css = readFileSync(join(dist, 'katex.min.css'), 'utf8').replace(/url\(fonts\/(.*?)\)/g, (_, file: string) => {
    const bytes = readFileSync(join(dist, 'fonts', file))
    if (file === 'KaTeX_Size3-Regular.woff2') return `url(data:font/woff2;base64,${bytes.toString('base64')})`
    put(`${assets}/${file}`, bytes)
    return `url(./${file})`
  })
  put(`${assets}/note-formula-render-test.css`, css)
})

afterEach(() => {
  uncache(archive)
  rmSync(dir, { recursive: true, force: true })
})

async function pack(): Promise<void> {
  await createPackageWithOptions(contents, archive, { unpack: '**/*.node' })
}

const check = () => checkInstalledFiles(dir, { resources: true })

it('核实已装 ASAR、解包的原生绑定、公式声明和全部字体，旧包默认检查仍只要求可执行文件', async () => {
  await pack()
  expect(check()).toEqual({ fonts: 60, inline: 1 })
  rmSync(join(resources, 'app.asar.unpacked', native))
  expect(check).toThrow(/win32-x64\.node/)
  expect(() => checkInstalledFiles(dir)).not.toThrow()
})

it.each([
  ['AMS-OFL.txt', '篡改'], ['ATTRIBUTIONS.txt', '缺失']
])('安装目录的 %s 被%s时拒绝通过', async (file, change) => {
  await pack()
  const target = join(resources, license, file)
  if (change === '缺失') rmSync(target)
  else writeFileSync(target, 'not the license')
  expect(check).toThrow(file)
})

it.each([
  ['out/preload/index.cjs', /index\.cjs/],
  [`${assets}/KaTeX_AMS-Regular.ttf`, /KaTeX_AMS-Regular/]
] as const)('ASAR 缺少 %s 时拒绝通过', async (file, reason) => {
  rmSync(join(contents, file))
  await pack()
  expect(check).toThrow(reason)
})

it('内联字体必须保持上游字节', async () => {
  const file = `${assets}/note-formula-render-test.css`
  put(file, readFileSync(join(contents, file), 'utf8').replace(/base64,[^)]+/, 'base64,AA=='))
  await pack()
  expect(check).toThrow(/KaTeX_Size3-Regular/)
})

it('拒绝缺失改编说明的公式模块', async () => {
  put(`${assets}/note-formula-render-test.js`, 'export const render = 1')
  await pack()
  expect(check).toThrow(/改编声明/)
})

it.each(['katex', 'commander'])('拒绝意外分发的 %s 源包', async (name) => {
  put(`node_modules/${name}/package.json`, '{}')
  await pack()
  expect(check).toThrow(name)
})
