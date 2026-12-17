// Local stand-in rate limit + lookup counter (spec v2 §6.5, contract §4/§7).
//
// Sprint 03 runs locally only, so this is an in-memory fixed-window limiter:
// it resets on restart and does not share state across instances. Before any
// public launch it must be replaced with a shared store (e.g. the hosting
// platform's rate limiting or a database-backed counter) — known gap, see
// docs/specs/sprint-03/verify-route.md.
//
// Privacy: only counts are kept/logged. The searcher's query and IP are
// never logged or stored; the IP is used transiently as the in-memory
// window key and dropped when the window expires.

export interface RateLimitDecision {
  allowed: boolean;
  /** Lookups counted in the current window for this key (after this one). */
  count: number;
  limit: number;
  windowMs: number;
}

interface Window {
  startedAt: number;
  count: number;
}

const windows = new Map<string, Window>();
let totalLookups = 0;

export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 10 * 60 * 1000;

export function checkRateLimit(
  key: string,
  now: number = Date.now(),
  limit: number = RATE_LIMIT,
  windowMs: number = RATE_WINDOW_MS,
): RateLimitDecision {
  // Opportunistic cleanup so the map cannot grow without bound.
  if (windows.size > 10000) {
    for (const [k, w] of windows) {
      if (now - w.startedAt >= windowMs) windows.delete(k);
    }
  }
  let win = windows.get(key);
  if (!win || now - win.startedAt >= windowMs) {
    win = { startedAt: now, count: 0 };
    windows.set(key, win);
  }
  win.count += 1;
  return { allowed: win.count <= limit, count: win.count, limit, windowMs };
}

/**
 * Rate-limit bucket key (QA F-M5). X-Forwarded-For is client-supplied
 * unless a trusted proxy overwrites it, so it is honored ONLY when
 * HCP_TRUST_PROXY=1 (or =true) is set explicitly for a deployment that
 * really sits behind such a proxy. By default every direct/local client
 * shares the "local" bucket — a forged header cannot mint a fresh
 * bucket. Known gap: behind a real proxy without HCP_TRUST_PROXY set,
 * all visitors share one bucket (fail-safe, but coarse); set the flag
 * only when the proxy is known to sanitize the header.
 */
export function rateLimitKey(
  forwardedFor: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  const trustProxy =
    env.HCP_TRUST_PROXY === "1" || env.HCP_TRUST_PROXY === "true";
  if (trustProxy && forwardedFor) {
    const first = forwardedFor.split(",")[0].trim();
    if (first !== "") return first;
  }
  return "local";
}

/** Count one performed lookup. Count only — no query, no searcher PII. */
export function recordLookup(): number {
  totalLookups += 1;
  console.info(
    JSON.stringify({ event: "verify_lookup", total_lookups: totalLookups }),
  );
  return totalLookups;
}

export function lookupCount(): number {
  return totalLookups;
}

/** Test helper: reset in-memory state. */
export function resetRateLimitState(): void {
  windows.clear();
  totalLookups = 0;
}
