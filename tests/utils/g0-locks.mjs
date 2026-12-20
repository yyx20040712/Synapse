/** [F-G0RECLAIM-01] 只在指定强退点记录已确认实例的锁。链接原文不是访问路径。 */
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { hostname } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { readDoc, withDirectory } from './g0-archive.mjs'

const scopeName = /^scoped_dir[a-zA-Z0-9]{6}$/
const names = ['SingletonLock', 'SingletonCookie', 'SingletonSocket']

function check(ok, reason) {
  if (!ok) throw new Error(reason)
}

function observe(fd, name, socket = false) {
  const path = `/proc/self/fd/${fd}/${name}`
  const st = lstatSync(path, { bigint: true })
  check(Number(st.uid) === process.getuid() && st.nlink === 1n && (socket ? st.isSocket() : st.isSymbolicLink()), `${name} 类型或属主不符`)
  const id = { dev: Number(st.dev), ino: Number(st.ino), ctime: String(st.ctimeNs) }
  return socket ? id : { ...id, target: readlinkSync(path) }
}

// /proc/net/unix 的 inode 是内核套接字号，不等于文件系统中的 socket inode。
function listener(pid, path) {
  const proc = `/proc/${pid}`
  const rows = readFileSync(`${proc}/net/unix`, 'utf8').split('\n').map(line => line.split(/\s+/))
  const sockets = new Set(rows.filter(row => row[3] === '00010000' && row.slice(7).join(' ') === path).map(row => row[6]))
  for (const fd of readdirSync(`${proc}/fd`)) {
    try {
      const number = /^socket:\[(\d+)\]$/.exec(readlinkSync(`${proc}/fd/${fd}`))?.[1]
      if (number && sockets.has(number)) return number
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  throw new Error('未确认本实例持有监听套接字')
}

export function checkLocks(proof, pid, userData) {
  check(proof?.pid === pid && proof.profile.dev === userData.dev && proof.profile.ino === userData.ino &&
    proof.profile.path === userData.path, '强退 profile 身份不符')
  const { scope, links, cookie, listenerId } = proof
  const tmp = dirname(userData.path)
  check(scopeName.test(scope.name) && links.SingletonSocket.target === join(tmp, scope.name, 'SingletonSocket'), '套接字越界')
  check(links.SingletonLock.target === `${hostname()}-${pid}` && /^\d+$/.test(links.SingletonCookie.target) &&
    cookie.target === links.SingletonCookie.target && /^[1-9]\d*$/.test(listenerId), '强退进程、监听者或锁配对不符')
}

export function captureLocks(identity, pid) {
  try {
    const { attemptDir, userDataDir } = identity
    const reg = readDoc(`${attemptDir}.json`)
    const tmp = join(dirname(dirname(attemptDir)), 'tmp')
    check(reg.runId === identity.runId && reg.attemptId === identity.attemptId && reg.userData.path === userDataDir &&
      dirname(userDataDir) === tmp, '非本轮登记的 profile')
    const links = withDirectory(userDataDir, (fd, st) => {
      check(st.dev === reg.userData.dev && st.ino === reg.userData.ino, 'profile 已替换')
      return Object.fromEntries(names.map(name => [name, observe(fd, name)]))
    })
    const name = basename(dirname(links.SingletonSocket.target))
    const path = join(tmp, name)
    const socketPath = join(path, 'SingletonSocket')
    check(scopeName.test(name) && links.SingletonSocket.target === socketPath, '套接字不在本轮 tmp')
    const proof = withDirectory(path, (fd, st) => {
      check(st.dev === reg.userData.dev && st.uid === process.getuid() && (st.mode & 0o7777) === 0o700, '临时目录身份不符')
      return { pid, profile: reg.userData, links, scope: { name, dev: st.dev, ino: st.ino },
        cookie: observe(fd, 'SingletonCookie'), socket: observe(fd, 'SingletonSocket', true), listenerId: listener(pid, socketPath) }
    })
    checkLocks(proof, pid, reg.userData)
    return proof
  } catch (error) {
    // 留置原因随意图保全。观察失败不替换业务强退，也不清锁。
    return { error: error.code ?? error.message }
  }
}
