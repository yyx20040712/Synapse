/** 最小堆（由调用方给定全序——同输入恒同弹出序，确定性红线承载件；换位用
 *  临时变量——数组解构换位在 ~10⁵ 量级条目下产生临时分配热点） */
export class MinHeap<T> {
  constructor(private readonly compare: (a: T, b: T) => number) {}

  private readonly a: T[] = []
  push(e: T): void {
    this.a.push(e)
    let i = this.a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.compare(this.a[p]!, this.a[i]!) <= 0) break
      const t = this.a[p]!
      this.a[p] = this.a[i]!
      this.a[i] = t
      i = p
    }
  }
  pop(): T | undefined {
    const top = this.a[0]
    const last = this.a.pop()
    if (this.a.length > 0 && last !== undefined) {
      this.a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < this.a.length && this.compare(this.a[l]!, this.a[m]!) < 0) m = l
        if (r < this.a.length && this.compare(this.a[r]!, this.a[m]!) < 0) m = r
        if (m === i) break
        const t = this.a[m]!
        this.a[m] = this.a[i]!
        this.a[i] = t
        i = m
      }
    }
    return top
  }
  get size(): number {
    return this.a.length
  }
}
