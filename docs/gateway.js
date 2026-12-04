// LLM gateway core: routing with fallback, LRU response cache, per-key token budgets,
// token-bucket rate limiting and usage stats. Providers are mocks (deterministic), no paid API.
export const countTokens = s => Math.max(1, Math.ceil(String(s).trim().split(/\s+/).filter(Boolean).length * 1.3));
export class MockProvider {
  constructor(name, { costPer1k = 1, latencyMs = 100, failRate = 0 } = {}) { Object.assign(this, { name, costPer1k, latencyMs, failRate, down: false, calls: 0 }); }
  async complete(prompt) {
    this.calls++;
    if (this.down || (this.failRate && Math.random() < this.failRate)) throw new Error(`${this.name} unavailable`);
    const words = String(prompt).split(/\s+/).filter(Boolean);
    const text = `[${this.name}] ` + (words.length > 12 ? words.slice(0, 12).join(' ') + ' ...' : words.join(' '));
    return { text, tokens: countTokens(prompt) + countTokens(text) };
  }
}
export class LRU {
  constructor(max = 100) { this.max = max; this.m = new Map(); this.hits = 0; this.misses = 0; }
  get(k) { if (!this.m.has(k)) { this.misses++; return undefined; } const v = this.m.get(k); this.m.delete(k); this.m.set(k, v); this.hits++; return v; }
  set(k, v) { this.m.delete(k); this.m.set(k, v); if (this.m.size > this.max) this.m.delete(this.m.keys().next().value); }
}
export class Gateway {
  constructor({ providers, strategy = 'cheapest', cacheSize = 100, ratePerMin = 20, burst = 5, budgetTokens = 5000, now = () => Date.now() } = {}) {
    Object.assign(this, { providers, strategy, ratePerMin, burst, budgetTokens, now });
    this.cache = new LRU(cacheSize); this.keys = new Map(); this.log = [];
  }
  key(k) { if (!this.keys.has(k)) this.keys.set(k, { bucket: this.burst, t: this.now(), used: 0, reqs: 0, cost: 0 }); return this.keys.get(k); }
  order() {
    const p = [...this.providers];
    if (this.strategy === 'cheapest') p.sort((a, b) => a.costPer1k - b.costPer1k);
    else if (this.strategy === 'fastest') p.sort((a, b) => a.latencyMs - b.latencyMs);
    return p;
  }
  async complete(apiKey, prompt) {
    if (!prompt || typeof prompt !== 'string') return { status: 400, error: 'prompt required' };
    const k = this.key(apiKey), t = this.now();
    k.bucket = Math.min(this.burst, k.bucket + ((t - k.t) / 60000) * this.ratePerMin); k.t = t;
    if (k.bucket < 1) return { status: 429, error: 'rate limit exceeded', retryAfterSec: Math.ceil((1 - k.bucket) * 60 / this.ratePerMin) };
    if (k.used >= this.budgetTokens) return { status: 402, error: 'token budget exhausted', used: k.used, budget: this.budgetTokens };
    k.bucket -= 1; k.reqs++;
    const ck = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
    const hit = this.cache.get(ck);
    if (hit) { this.log.push({ t, key: apiKey, provider: hit.provider, cached: true, tokens: 0, cost: 0 }); return { status: 200, ...hit, cached: true, tokens: 0 }; }
    const tried = [];
    for (const p of this.order()) {
      try {
        const r = await p.complete(prompt);
        const cost = +(r.tokens / 1000 * p.costPer1k).toFixed(6);
        k.used += r.tokens; k.cost += cost;
        const out = { text: r.text, provider: p.name, tokens: r.tokens, cost, fallbackFrom: tried };
        this.cache.set(ck, { text: r.text, provider: p.name });
        this.log.push({ t, key: apiKey, provider: p.name, cached: false, tokens: r.tokens, cost });
        return { status: 200, ...out, cached: false };
      } catch (e) { tried.push(p.name); }
    }
    return { status: 503, error: 'all providers failed', tried };
  }
  stats() {
    const byProv = {};
    for (const l of this.log) { const b = byProv[l.provider] ||= { requests: 0, tokens: 0, cost: 0 }; b.requests++; b.tokens += l.tokens; b.cost = +(b.cost + l.cost).toFixed(6); }
    return { requests: this.log.length, cacheHits: this.cache.hits, cacheMisses: this.cache.misses, byProvider: byProv, keys: [...this.keys].map(([k, v]) => ({ key: k, used: v.used, budget: this.budgetTokens, reqs: v.reqs, cost: +v.cost.toFixed(6) })) };
  }
}
export const defaultProviders = () => [new MockProvider('small-fast', { costPer1k: 0.2, latencyMs: 80 }), new MockProvider('mid', { costPer1k: 1, latencyMs: 200 }), new MockProvider('large', { costPer1k: 5, latencyMs: 600 })];
