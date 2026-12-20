/** At most `max` calls in any `windowMs`; keeps us inside each API's published limits. */
export class SlidingWindowLimiter {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly calls: number[] = [];

  constructor(max: number, windowMs: number, now: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
  }

  tryTake(): boolean {
    const t = this.now();
    while (this.calls.length > 0 && t - (this.calls[0] as number) > this.windowMs) this.calls.shift();
    if (this.calls.length >= this.max) return false;
    this.calls.push(t);
    return true;
  }
}
