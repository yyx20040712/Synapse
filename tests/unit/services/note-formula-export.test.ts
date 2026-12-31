/**
 * 笔记公式导出回归（需求 UI05/D9，验收 V08k：导出不以图片或排版标记替换原文）。
 * 格式约束：界符仅 \(…\)（行内）与 \[…\]（独立），$ 与金额 $5 是普通文字；
 * 报告批注仅首行 4 空格、续行保持原串；语料批注逐行 4 空格、首行 [user]；
 * 悬浮笔记不入单篇导出，回读走快照正式范围。种子沿 tests/utils 既有夹具；
 * 来源库与接收库共用同一原串断言。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createExportService } from '../../../src/main/services/export_/export.service'
import { makeSnapshotSide, pair, exportVol, importVol, type SnapshotSide } from '../../utils/snapshot-lineage-sides'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'

const OWNER_SEND = '9c3e4f5a-6b7c-4d8e-af90-1b2c3d4e5f60'
const OWNER_RECV = 'ad4f5061-7c8d-4e9f-b0a1-2c3d4e5f6071'
const FOLDER_ID = 'f-a'
const FOLDER_NAME = '公式夹'
const PAPER_ID = 'p-nfx'
const PAPER_TITLE = `文献${PAPER_ID}` // seedPaper 标题规则
const FLOATING_ID = 'fn-nfx-001'
const FLOATING_MARK = 'FN-NFX-77' // 悬浮正文独有标识
const PAGE = 3 // 存储 0 基；导出显示 p.4
const PAGE_TAG = `（p.${PAGE + 1}）`

/** 总评原串：行内式 / 独立式 / 残式 / 双反斜杠转义界符 / 美元金额反例 / 空行换行 */
const NOTE_MD = [
  String.raw`达西律总评：渗流速度 \(v = K \frac{H}{L}\) 为行内式，系数 \(K\) 同段出现。`,
  '',
  String.raw`\[ Q = K A \frac{\Delta H}{L} \]`,
  '',
  String.raw`残式不吞后文：\(\frac{q}{ 未闭合，本句及其后各行仍须完整导出。`,
  String.raw`转义界符 \\(x_i\\) 原样保留，与真界符 \(y\) 并存；金额 $5 只是普通文字。`
].join('\n')

/** 含界符引文（原文自带真界符与美元金额反例——导出不得剥界符或排版化） */
const QUOTE_MD = String.raw`原文摘录：管道流量 \(Q = CA\sqrt{2gH}\) 见第二章，金额 $5 不作公式。`

/** 多行批注：独立式行、转义与残式行；报告与语料的缩进规则按此原串逐行核对 */
const COMMENT_MD = [
  String.raw`批注首行：此处 \(K\) 取现场率定值。`,
  String.raw`独立式：\[ C = \frac{Q}{\sqrt{H}} \]`,
  String.raw`转义 \\(\lambda\\) 与残式 \(\sqrt{ 未配对，本行后半句仍完整。`
].join('\n')
const COMMENT_LINES = COMMENT_MD.split('\n')

/** 独立悬浮正文（悬浮不入单篇导出，只经快照面回读） */
const FLOATING_MD = String.raw`悬浮${FLOATING_MARK}：\[v = K i\] 独立式，行内 \(i\) 与字面 \\lambda。`

interface Seeded { noteId: string; annId: string }
interface Harness {
  send: SnapshotSide
  recv: SnapshotSide
  seeded: Seeded
  svc: ReturnType<typeof createExportService>
  dir: string
}

/** 每例独立双库夹具：发送端种子（同夹单篇+总评+批注+悬浮），接收端已配对 */
async function makeHarness(): Promise<Harness> {
  const send = makeSnapshotSide(OWNER_SEND)
  const recv = makeSnapshotSide(OWNER_RECV)
  pair(recv, send)
  seedFolder(send.db, FOLDER_ID, FOLDER_NAME)
  seedPaper(send.db, PAPER_ID, FOLDER_ID)
  const note = send.repos.notes.upsert({ paperId: PAPER_ID, contentMd: NOTE_MD })
  const ann = send.repos.annotations.insert(PAPER_ID, {
    page: PAGE, kind: 'highlight', color: 'yellow', quoteText: QUOTE_MD,
    prefixText: '', suffixText: '', startOffset: 5, endOffset: 5 + QUOTE_MD.length,
    rects: [{ page: PAGE, x: 0.1, y: 0.2, w: 0.4, h: 0.1 }],
    comment: COMMENT_MD
  })
  send.repos.floatingNotes.upsert({ id: FLOATING_ID, folderId: FOLDER_ID, x: 12, y: 34, content: FLOATING_MD })
  return {
    send, recv, seeded: { noteId: note.id, annId: ann.id },
    svc: createExportService({ repos: send.repos }),
    dir: await mkdtemp(join(tmpdir(), 'note-formula-export-'))
  }
}

async function dispose(h: Harness): Promise<void> {
  h.send.db.close()
  h.recv.db.close()
  await rm(h.dir, { recursive: true, force: true })
}

/** 来源库与接收库共用：原夹/原篇/原总评 id、原批注 id/引文/批注、原悬浮 id/夹/正文 */
function expectSeeded(side: SnapshotSide, seeded: Seeded): void {
  const note = side.repos.notes.findByPaper(PAPER_ID)
  expect(note?.id).toBe(seeded.noteId)
  expect(note?.contentMd).toBe(NOTE_MD)
  const [ann] = side.repos.annotations.listByPaper(PAPER_ID)
  expect(ann?.id).toBe(seeded.annId)
  expect(ann?.page).toBe(PAGE)
  expect(ann?.quoteText).toBe(QUOTE_MD)
  expect(ann?.comment).toBe(COMMENT_MD)
  const [fn] = side.repos.floatingNotes.listAll()
  expect(fn?.id).toBe(FLOATING_ID)
  expect(fn?.folderId).toBe(FOLDER_ID)
  expect(fn?.content).toBe(FLOATING_MD)
  const detail = side.repos.papers.detailById(PAPER_ID)
  expect(detail?.title).toBe(PAPER_TITLE)
  expect(detail?.folderId).toBe(FOLDER_ID)
  expect(side.repos.folders.findById(FOLDER_ID)?.name).toBe(FOLDER_NAME)
}

describe('笔记公式导出（报告/语料落盘读回 + 快照往返）', () => {
  it('①报告+语料落盘读回：界符/转义/残式整块原串与缩进、悬浮标识缺席、语料重导异文件字节相等', async () => {
    const h = await makeHarness()
    try {
      expectSeeded(h.send, h.seeded)
      // 报告：## 高亮摘录 到 --- 整块精确比对（原文块内不含 --- 序列，切片安全）；
      // 标题与生成时间在块外单独断言
      const reportPath = join(h.dir, 'report.md')
      await h.svc.writeToFile(reportPath, await h.svc.buildReport(PAPER_ID))
      const reportText = await readFile(reportPath, 'utf-8')
      expect(reportText.split('\n')[0]).toBe(`# ${PAPER_TITLE}`)
      expect(reportText.slice(reportText.indexOf('## 高亮摘录'), reportText.indexOf('\n---'))).toBe([
        '## 高亮摘录', '',
        `- > ${QUOTE_MD}${PAGE_TAG}`,
        `    ${COMMENT_MD}`, // 报告批注仅首行 4 空格，续行保持原串
        '', '## 笔记', '', NOTE_MD, ''
      ].join('\n'))
      expect(reportText.split('\n').at(-2)).toMatch(/^生成时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
      expect(reportText.includes(FLOATING_MARK)).toBe(false)

      // 语料：## 总评 到结尾整块精确比对（批注逐行 4 空格、首行字面 [user]）
      const corpusPathA = join(h.dir, 'corpus-a.md')
      await h.svc.writeToFile(corpusPathA, await h.svc.buildCorpus(PAPER_ID))
      const corpusText = await readFile(corpusPathA, 'utf-8')
      expect(corpusText.split('\n')).toContain(`# ${PAPER_TITLE}`)
      expect(corpusText.slice(corpusText.indexOf('## 总评'))).toBe([
        '## 总评', '', NOTE_MD, '', '## 片段', '',
        `> ${QUOTE_MD}${PAGE_TAG}`, '',
        ...COMMENT_LINES.map((l, i) => `    ${i === 0 ? '[user] ' : ''}${l}`), ''
      ].join('\n') + '\n')
      expect(corpusText.includes(FLOATING_MARK)).toBe(false)

      // 幂等重导：另写不同文件，两次产物按字节相等
      const corpusPathB = join(h.dir, 'corpus-b.md')
      await h.svc.writeToFile(corpusPathB, await h.svc.buildCorpus(PAPER_ID))
      expect((await readFile(corpusPathA)).equals(await readFile(corpusPathB))).toBe(true)
    } finally {
      await dispose(h)
    }
  })

  it('②快照正式范围往返：隔离接收库收原 id/夹/篇/悬浮与同篇总评/批注/引文原文', async () => {
    const h = await makeHarness()
    try {
      expectSeeded(h.send, h.seeded)
      expect(importVol(h.recv, exportVol(h.send)).outcome).toBe('applied')
      expectSeeded(h.recv, h.seeded)
    } finally {
      await dispose(h)
    }
  })
})
