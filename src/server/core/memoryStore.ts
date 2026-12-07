import type { Store } from './game';

/** In-memory Store for tests and the local dev server. Never bundled into the Devvit server. */
export class MemoryStore implements Store {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, string>>();
  zsets = new Map<string, Map<string, number>>();

  private h(key: string) {
    let m = this.hashes.get(key);
    if (!m) this.hashes.set(key, (m = new Map()));
    return m;
  }
  private z(key: string) {
    let m = this.zsets.get(key);
    if (!m) this.zsets.set(key, (m = new Map()));
    return m;
  }
  // Every method yields once so interleavings resemble a real network store.
  private tick() {
    return new Promise<void>((r) => setTimeout(r, 0));
  }

  async get(key: string) {
    await this.tick();
    return this.strings.get(key) ?? null;
  }
  async set(key: string, value: string) {
    await this.tick();
    this.strings.set(key, value);
    return 'OK';
  }
  async incrBy(key: string, n: number) {
    await this.tick();
    const v = Number(this.strings.get(key) ?? 0) + n;
    this.strings.set(key, String(v));
    return v;
  }
  async expire() {
    await this.tick();
    return 1;
  }
  async hGet(key: string, field: string) {
    await this.tick();
    return this.h(key).get(field) ?? null;
  }
  async hGetAll(key: string) {
    await this.tick();
    return Object.fromEntries(this.h(key));
  }
  async hSet(key: string, values: Record<string, string>) {
    await this.tick();
    const m = this.h(key);
    for (const [f, v] of Object.entries(values)) m.set(f, v);
    return Object.keys(values).length;
  }
  async hSetNX(key: string, field: string, value: string) {
    await this.tick();
    const m = this.h(key);
    if (m.has(field)) return 0;
    m.set(field, value);
    return 1;
  }
  async hDel(key: string, fields: string[]) {
    await this.tick();
    const m = this.h(key);
    return fields.filter((f) => m.delete(f)).length;
  }
  async hIncrBy(key: string, field: string, n: number) {
    await this.tick();
    const m = this.h(key);
    const v = Number(m.get(field) ?? 0) + n;
    m.set(field, String(v));
    return v;
  }
  async zAdd(key: string, ...members: { member: string; score: number }[]) {
    await this.tick();
    const m = this.z(key);
    for (const { member, score } of members) m.set(member, score);
    return members.length;
  }
  private sorted(key: string) {
    return [...this.z(key)].map(([member, score]) => ({ member, score })).sort((a, b) => a.score - b.score || a.member.localeCompare(b.member));
  }
  async zRange(key: string, start: number, stop: number, opts?: { by: 'rank'; reverse?: boolean }) {
    await this.tick();
    const list = this.sorted(key);
    if (opts?.reverse) list.reverse();
    return list.slice(start, stop < 0 ? undefined : stop + 1);
  }
  async zRank(key: string, member: string) {
    await this.tick();
    const i = this.sorted(key).findIndex((x) => x.member === member);
    return i < 0 ? null : i;
  }
  async zCard(key: string) {
    await this.tick();
    return this.z(key).size;
  }
}
