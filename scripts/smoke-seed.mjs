// Mainnet smoke tests deploy throwaway vaults. Their seed is written to .smoke-seeds/ (gitignored)
// before any money goes in, so a vault left behind by a failed run can still be emptied with
// `node scripts/smoke-recover.mjs <seed file> <vault C...>`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

export function freshSmokeSeed(label) {
  const seed = randomBytes(64);
  mkdirSync('.smoke-seeds', { recursive: true });
  const file = `.smoke-seeds/${label}-${Date.now()}.hex`;
  writeFileSync(file, seed.toString('hex') + '\n', { mode: 0o600 });
  console.log(`  seed saved to ${file}`);
  return seed;
}
