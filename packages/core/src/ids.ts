const ENC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32

/**
 * ULID generator: 48-bit time + 80-bit randomness, 26 chars, sortable by creation time,
 * monotonic within the same millisecond. Safe to generate offline on any device.
 */
export function createUlidFactory(
  clock: () => number = Date.now,
  random: (n: number) => Uint8Array = n => globalThis.crypto.getRandomValues(new Uint8Array(n)),
): () => string {
  let lastTime = -1;
  let lastRand: number[] = [];
  return () => {
    const time = clock();
    if (time === lastTime) {
      for (let i = 15; i >= 0; i--) {
        if (lastRand[i]! < 31) { lastRand[i]!++; break; }
        lastRand[i] = 0;
      }
    } else {
      lastTime = time;
      lastRand = Array.from(random(16), b => b & 31);
    }
    let t = time;
    let out = '';
    for (let i = 0; i < 10; i++) { out = ENC[t % 32]! + out; t = Math.floor(t / 32); }
    return out + lastRand.map(v => ENC[v]!).join('');
  };
}

export const newId = createUlidFactory();
export const isUlid = (s: string): boolean => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(s);
