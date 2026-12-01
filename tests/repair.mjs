import assert from 'node:assert/strict';
import { SPACE_LEVEL, SPACE_LIMITS, SPACE_REPAIR_CHALLENGE, normalizeSpaceLevel } from '../app/lib/space.js';
import { SPACE_LIMITS as workerLimits } from '../app/public/space-rules.js';
import { MAX_REPAIR_FRAMES, repairCandidates, runAutoplay, runRepair } from '../app/public/autoplay-worker.js';

const { level, seed } = SPACE_REPAIR_CHALLENGE;
assert.equal(runAutoplay(level, seed).status, 'NOT_PROVEN');
const found = runRepair(level, seed);
assert.equal(found.status, 'FOUND');
assert.deepEqual(found.change, { key: 'fuel', before: 60, after: 100 });
assert.equal(found.verification.frames, 909);
assert.equal(found.verification.status, 'PASS');
assert.deepEqual(found.verification, runAutoplay({ ...level, fuel: 100 }, seed));
assert.deepEqual(runRepair(level, seed), found);
console.log('PASS FS04 challenge, genuine seeded single-field repair and independent replay');

assert.equal(workerLimits, SPACE_LIMITS);
assert.ok(found.attempted <= 10 && found.frames <= MAX_REPAIR_FRAMES);
for (const wind of [-6, -3, -1, 0, 1, 3, 6]) {
  const base = normalizeSpaceLevel({ ...level, wind });
  const changes = repairCandidates(base);
  assert.ok(changes.length <= 10);
  assert.equal(new Set(changes.map(c => c.key + ':' + c.after)).size, changes.length);
  for (const { key, before, after } of changes) {
    assert.equal(before, base[key]);
    assert.notEqual(before, after);
    assert.deepEqual(normalizeSpaceLevel({ ...base, [key]: after }), { ...base, [key]: after });
  }
}
assert.ok(!repairCandidates({ ...level, gravity: 28, fuel: 120 }).some(c => ['gravity', 'fuel'].includes(c.key)));
console.log('PASS candidates share exact server bounds, avoid duplicate or multi-field changes and observe caps');

const limited = runRepair(level, seed, 1);
assert.equal(limited.status, 'TIMEOUT');
assert.equal(limited.frames, 1);
assert.equal(limited.attempted, 1);
assert.equal(limited.change, undefined);
assert.equal(runRepair({ ...level, fuel: 131 }, seed).status, 'ERROR');
const noCandidates = { ...SPACE_LEVEL, gravity: 28, thrust: 170, fuel: 130, padWidth: 340, wind: 0 };
const noSolution = runRepair(noCandidates, seed);
assert.equal(noSolution.status, 'NO_SOLUTION');
assert.equal(noSolution.attempted, 0);
assert.equal(noSolution.verification, undefined);
console.log('PASS enforced total-frame timeout, rejection and honest no-solution result');

console.log('REPAIR: 3/3 passed');
