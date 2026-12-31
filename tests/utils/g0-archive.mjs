/** [F-G0RECLAIM-01] Linux 单轮证据。逐级固定目录，不跟随源文件、目标或其中间层的链接。 */
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, normalize } from 'node:path'

const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY, O_CREAT, O_EXCL } = constants
const fdPath = (fd) => `/proc/self/fd/${fd}`
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

function directory(path, create, use) {
  if (!path.startsWith('/') || normalize(path) !== path) throw new Error('需要规范的绝对目录')
  let fd = openSync('/', O_RDONLY | O_DIRECTORY)
  try {
    for (const name of path.split('/').filter(Boolean)) {
      const next = join(fdPath(fd), name)
      if (create) {
        try {
          mkdirSync(next, { mode: 0o700 })
          fsyncSync(fd)
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
      }
      const child = openSync(next, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
      closeSync(fd)
      fd = child
    }
    const stat = fstatSync(fd)
    if (create && (stat.uid !== process.getuid() || (stat.mode & 0o7777) !== 0o700)) throw new Error(`非私有档案目录：${path}`)
    return use(fd, stat)
  } finally {
    closeSync(fd)
  }
}

export function newArchive(path) {
  directory(dirname(path), true, (fd) => {
    mkdirSync(join(fdPath(fd), basename(path)), { mode: 0o700 })
    fsyncSync(fd)
  })
  return directory(path, true, (_, { dev, ino }) => ({ dev, ino }))
}

export function dirIdentity(path) {
  return directory(path, false, (_, { dev, ino }) => ({ dev, ino }))
}

export function entries(path) {
  return directory(path, false, (fd) => readdirSync(fdPath(fd), { withFileTypes: true }))
}

export function withDirectory(path, use) {
  return directory(path, false, use)
}

function readSource(path, maxBytes) {
  return directory(dirname(path), false, (parent) => {
    const fd = openSync(join(fdPath(parent), basename(path)), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    try {
      const st = fstatSync(fd)
      if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.size > maxBytes) {
        throw new Error(`原件非常规单链文件、非本用户或超过 ${maxBytes} 字节：${path}`)
      }
      const data = readFileSync(fd)
      if (st.size !== data.length || st.ctimeMs !== fstatSync(fd).ctimeMs) throw new Error(`读取时原件变化：${path}`)
      return { data, st }
    } finally {
      closeSync(fd)
    }
  })
}

export const original = (path) => readSource(path, 64 * 1024 * 1024).data
export const readDoc = (path) => JSON.parse(original(path).toString('utf8'))

// 只在签发和收口时记录原件身份与摘要，不把 grant 的 nonce 写进父层交接。
export function receiptStamp(path, limit) {
  const { st, data } = readSource(path, limit)
  return { dev: st.dev, ino: st.ino, sha256: digest(data) }
}

export function store(path, data) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(`${JSON.stringify(data)}\n`)
  directory(dirname(path), true, (parent) => {
    const fd = openSync(join(fdPath(parent), basename(path)), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    try {
      writeFileSync(fd, bytes)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    fsyncSync(parent)
  })
  if (!original(path).equals(bytes)) throw new Error(`证据复读不一致：${path}`)
}

// 只枚举本次独占的 evidence，不遍历槽内 profile、构建产物或其他轮次。
export function inventory(root, prefix = '') {
  const files = []
  for (const entry of entries(join(root, prefix))) {
    const path = join(prefix, entry.name)
    if (entry.isDirectory()) files.push(...inventory(root, path))
    else {
      const data = original(join(root, path))
      files.push({ path, bytes: data.length, sha256: digest(data) })
    }
  }
  return files
}
