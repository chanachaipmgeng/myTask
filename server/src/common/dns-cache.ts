import dns from 'node:dns';
import { isIP } from 'node:net';

type Lookup = typeof dns.lookup;
type Done = (...answer: unknown[]) => void;

/** How long an address is used without asking again. */
const FRESH_MS = 5 * 60_000;
/** After that it is still used, while it is looked up again in the background. */
const USABLE_MS = 24 * 60 * 60_000;

/**
 * Remembers the addresses of outside servers. Every request to myProject after a short pause opens a new
 * connection and asks the name server first; from the production server that took about a second, and
 * sometimes 4 to 13, while myProject itself answers in 0.3.
 */
export function cachedLookup(lookup: Lookup, now: () => number = Date.now): Lookup {
  const known = new Map<string, { at: number; answer: unknown[] }>();
  const asking = new Map<string, Done[]>();

  const ask = (key: string, host: string, options: object, done?: Done) => {
    const waiting = asking.get(key);
    if (waiting) {
      if (done) waiting.push(done);
      return;
    }
    const callers = done ? [done] : [];
    asking.set(key, callers);
    (lookup as unknown as (host: string, options: object, done: Done) => void)(host, options, (error, ...answer) => {
      asking.delete(key);
      if (!error) known.set(key, { at: now(), answer });
      for (const caller of callers) caller(error, ...answer);
    });
  };

  return ((host: string, given: unknown, callback?: Done) => {
    const done = (callback ?? given) as Done;
    const options = !callback ? {} : typeof given === 'number' ? { family: given } : ((given ?? {}) as object);
    // Names without a dot are our own containers: their address changes when they are made again.
    if (typeof host !== 'string' || !host.includes('.') || isIP(host)) {
      return (lookup as unknown as (host: unknown, options: object, done: Done) => void)(host, options, done);
    }
    const key = JSON.stringify([host.toLowerCase(), Object.entries(options).sort()]);
    const entry = known.get(key);
    const age = entry ? now() - entry.at : Infinity;
    if (!entry || age >= USABLE_MS) return ask(key, host, options, done);
    if (age >= FRESH_MS) ask(key, host, options);
    process.nextTick(done, null, ...entry.answer);
  }) as unknown as Lookup;
}

/** Makes every request of this process use the remembered addresses (`net` reads `dns.lookup` each time). */
export function rememberOutsideAddresses(): void {
  dns.lookup = cachedLookup(dns.lookup);
}
