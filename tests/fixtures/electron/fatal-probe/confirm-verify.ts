/**
 * [F-TESTSYS-01 T3·返工 r2 R4②] 确认协议对象的核验与对象签名（纯 fs/类型，
 * 零 Electron import——entry.ts 与单测共用单源）。claim 前后核对属主/形态/
 * dev/ino 对象身份（复审 r2 阻断 4：claim 不核属主/大小/对象身份）。
 */
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'

/** 有界私有读取上限（确认对象 0600 常规单链 ≤4KiB） */
export const CONFIRM_BYTES_MAX = 4096

/** 对象签名（dev/ino 类——返工 r2 R4② 要求的 claim 前后对象身份面） */
export interface ObjectSignature { dev: number; ino: number }

export type VerifyResult =
  | { ok: true; doc: Triple; dev: number; ino: number; uid: number; mode: number; nlink: number; size: number }
  | { ok: false; stage: 'invalid-confirm' | 'identity-mismatch' }

export interface Triple { runId: string; attemptId: string; pid: number }

/** 两签名是否同一文件系统对象（claim 前后必须同 dev/ino——rename 后对象漂移即拒） */
export function sameObjectSignature(a: ObjectSignature, b: ObjectSignature): boolean {
  return a.dev === b.dev && a.ino === b.ino
}

/**
 * 确认协议对象核验：先 lstat 形态（常规/非链接/单链/0600/≤4KiB）与属主（本
 * UID），再读内容核 triple 身份；返回对象签名供 claim 前后比对。
 */
export function verifyConfirmObject(path: string, triple: Triple, uidSelf: number = process.getuid?.() ?? -1): VerifyResult {
  // 路径层：符号链接与非普通对象（FIFO/目录/套接字——open FIFO 会阻塞）即刻
  // 拒绝（返工 r3 T3：仅拒 symlink 曾放行 FIFO 阻塞于同步 open——复审 r4 阻断 3）
  let lst: ReturnType<typeof lstatSync>
  try {
    lst = lstatSync(path)
  } catch {
    return { ok: false, stage: 'invalid-confirm' }
  }
  if (lst.isSymbolicLink() || !lst.isFile()) return { ok: false, stage: 'invalid-confirm' }
  // 返工 r3 S3：fd 有界读取——open 用 O_NOFOLLOW（不跟随链接）＋O_NONBLOCK
  //（FIFO 不阻塞——双保险），打开后 fstat 校验打开对象本身（形态/属主/大小/
  // dev/ino 与 lstat 对象一致），readSync 至多 CONFIRM_BYTES_MAX 字节（读到的
  // 即校验过的对象，TOCTOU 窗消除）
  let fd: number
  try {
    fd = openSync(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK)
  } catch {
    return { ok: false, stage: 'invalid-confirm' }
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o777) !== 0o600 || st.size > CONFIRM_BYTES_MAX) {
      return { ok: false, stage: 'invalid-confirm' }
    }
    if (st.uid !== uidSelf) {
      return { ok: false, stage: 'invalid-confirm' }
    }
    // fstat 与 lstat 对象一致（防 lstat→open 窗内替换——返工 r3 T3）
    if (st.dev !== lst.dev || st.ino !== lst.ino) {
      return { ok: false, stage: 'invalid-confirm' }
    }
    const buf = Buffer.alloc(CONFIRM_BYTES_MAX)
    const n = readSync(fd, buf, 0, CONFIRM_BYTES_MAX, 0)
    if (n > CONFIRM_BYTES_MAX) return { ok: false, stage: 'invalid-confirm' }
    let doc: Triple | null = null
    try {
      const parsed = JSON.parse(buf.subarray(0, n).toString('utf-8')) as Partial<Triple>
      if (parsed && typeof parsed === 'object') doc = parsed as Triple
    } catch {
      return { ok: false, stage: 'invalid-confirm' }
    }
    if (doc === null || doc.runId !== triple.runId || doc.attemptId !== triple.attemptId || doc.pid !== triple.pid) {
      return { ok: false, stage: 'identity-mismatch' }
    }
    return { ok: true, doc, dev: st.dev, ino: st.ino, uid: st.uid, mode: st.mode, nlink: st.nlink, size: st.size }
  } finally {
    try { closeSync(fd) } catch { /* 已关闭 */ }
  }
}
