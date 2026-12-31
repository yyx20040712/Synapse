import {
  LEGACY_ROOT_DIR, hardlinkTwinState, openMixedRootGuard, openUnprimedInspectionControl, snapshotProtected,
  type GuardedProfile, type WatchSummary
} from './lineage-disk-fixture'

interface ControlSteps {
  evid(stage: string, data: unknown): void
  expectWatchAlive(guard: GuardedProfile, stage: string): Promise<void>
  legacyNoteTexts(guard: GuardedProfile): string[]
}

function events(guard: GuardedProfile, watch: WatchSummary) {
  return watch.protectedEvents.map(({ seq, type, rel }) => ({
    seq, type, slot: rel === `${LEGACY_ROOT_DIR}/${guard.manifest?.slotRel}`
  }))
}

/** Windows：用两个不启动应用的独立样本区分订阅本身和清单取样的通知。不得从正式旅程减去对照事件。 */
export async function compareWindowsInspection({ evid, expectWatchAlive, legacyNoteTexts }: ControlSteps): Promise<void> {
  let reproduced = true
  for (const inspect of [false, true]) {
    const control = await openUnprimedInspectionControl()
    try {
      await expectWatchAlive(control, `T4B-control:${inspect}`)
      const before = await control.readWatch()
      if (inspect) control.inspect()
      const after = await control.readWatch()
      const observed = events(control, after)
      evid('T4B-control', {
        inspect, before: before.protectedCount, after: after.protectedCount, errors: after.errors, events: observed
      })
      reproduced &&= before.protectedCount === 0 && after.errors === 0 && (inspect
        ? after.protectedCount === 1 && observed[0]?.type === 'change' && observed[0].slot
        : after.protectedCount === 0)
    } finally {
      control.close()
    }
  }
  // 另用正式样本配方连续检查。每次检查之后读累计账，区分首次打开和重复取样的通知。
  const checked = await openMixedRootGuard()
  try {
    legacyNoteTexts(checked)
    await expectWatchAlive(checked, 'T4B-checked')
    const before = await checked.readWatch()
    evid('T4B-checked:start', { protectedCount: before.protectedCount, errors: before.errors, events: events(checked, before) })
    for (const step of [1, 2]) {
      const { diff, twin, entryCount } = checked.inspect()
      const watch = await checked.readWatch()
      evid(`T4B-checked:${step}`, {
        entryCount, differences: diff.length, twin, protectedCount: watch.protectedCount,
        errors: watch.errors, events: events(checked, watch)
      })
    }
  } finally {
    checked.close()
  }
  if (!reproduced) return

  // F-WINWATCH-01：正式旅程先单读正文，inspect 再读全树和硬链接。另开无应用样本分段读账，
  // 保留累计事件及其序号；收到通知的阶段不能单独证明触发它的操作。
  const sample = await openUnprimedInspectionControl()
  async function record(stage: string): Promise<void> {
    const watch = await sample.readWatch()
    evid(`T4B-read-sample:${stage}`, { protectedCount: watch.protectedCount, errors: watch.errors, events: events(sample, watch) })
  }
  try {
    await expectWatchAlive(sample, 'T4B-read-sample')
    await record('start')
    legacyNoteTexts(sample)
    await record('legacy-note-texts')
    snapshotProtected(sample.profile)
    await record('snapshot-protected')
    hardlinkTwinState(sample.profile, sample.baseline)
    await record('hardlink-twin')
  } finally {
    sample.close()
  }
}
