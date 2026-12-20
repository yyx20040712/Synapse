/** [F-G0RECLAIM-01] 只给出处置建议；不能用测试结果替代归属和停用证明。 */
export function decide(check) {
  if (check.interrupted !== false || check.persisted !== true || check.bound !== true || check.idle !== true) return 'retain'
  return check.passed === true && check.complete === true ? 'reclaim' : 'quarantine'
}
