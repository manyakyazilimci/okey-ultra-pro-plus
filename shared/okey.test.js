import { test } from 'node:test';
import assert from 'node:assert/strict';
import { winType, bestDiscard, okeyOf, createTiles, shouldTakeDiscard } from './okey.js';

// Gösterge sarı 7 → okey sarı 8. Renkler: 0 sarı, 1 mavi, 2 siyah, 3 kırmızı.
const okey = okeyOf({ c: 0, n: 7 });
let id = 0;
const T = (c, n) => ({ id: id++, c, n });
const J = () => T(0, 8);
const F = () => ({ id: id++, fake: true });

test('dört renk 1-13, ikişer adet ve iki sahte okey: 106 taş', () => {
  assert.equal(createTiles().length, 106);
});

test('okey 13 göstergesinde 1 olur', () => {
  assert.deepEqual(okeyOf({ c: 2, n: 13 }), { c: 2, n: 1 });
});

test('düz perlerle biten el', () => {
  const hand = [T(1, 1), T(1, 2), T(1, 3), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(3, 13), T(0, 9), T(1, 9), T(2, 9), T(3, 9)];
  assert.equal(winType(hand, okey), 'normal');
});

test('12-13-1 geçerli, 13-1-2 geçersiz', () => {
  const wrap = [T(3, 13), T(3, 1), T(3, 2), T(1, 3), T(1, 4), T(1, 5), T(1, 6), T(2, 7), T(3, 7), T(1, 7), T(0, 7), T(0, 1), T(1, 1), T(2, 1)];
  assert.equal(winType(wrap, okey), null);
  const good = [T(3, 11), T(3, 12), T(3, 13), T(3, 1), T(1, 4), T(1, 5), T(1, 6), T(2, 7), T(3, 7), T(1, 7), T(0, 1), T(1, 1), T(2, 1), T(0, 7)];
  assert.equal(winType(good, okey), 'normal');
});

test('okey (joker) eksik taşın yerine geçer', () => {
  const hand = [T(1, 1), J(), T(1, 3), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(3, 13), T(0, 9), T(1, 9), T(2, 9), J()];
  assert.equal(winType(hand, okey), 'normal');
});

test('sahte okey, okeyin değerini (sarı 8) taşır', () => {
  const hand = [T(0, 6), T(0, 7), F(), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(3, 13), T(0, 9), T(1, 9), T(2, 9), T(3, 9)];
  assert.equal(winType(hand, okey), 'normal');
  const bad = [T(0, 6), T(0, 7), F(), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(3, 13), T(0, 9), T(1, 9), T(2, 9), T(3, 9)];
  bad[2] = T(0, 9);
  assert.equal(winType(bad, okey), null);
});

test('çifte gitme: yedi çift, okey tekin eşi olur', () => {
  const hand = [T(1, 1), T(1, 1), T(2, 4), T(2, 4), T(3, 9), T(3, 9), T(0, 2), T(0, 2), T(1, 13), T(1, 13), T(2, 6), T(2, 6), T(3, 3), J()];
  assert.equal(winType(hand, okey), 'cift');
});

test('aynı renkten iki taş seri olmaz', () => {
  const hand = [T(1, 5), T(1, 5), T(2, 5), T(3, 10), T(3, 11), T(3, 12), T(0, 1), T(0, 2), T(0, 3), T(1, 9), T(2, 9), T(3, 9), T(0, 11), T(0, 12)];
  assert.equal(winType(hand, okey), null);
});

test('süre dolunca en işlevsiz taş atılır', () => {
  const lone = T(3, 4);
  const hand = [T(1, 1), T(1, 2), T(1, 3), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(0, 2), T(0, 3), T(1, 9), T(2, 9), T(3, 9), lone];
  assert.equal(bestDiscard(hand, okey).tile, lone);
});

test('bitirebiliyorsa bitirir, okeyi atabiliyorsa okeyle bitirir', () => {
  const j = J();
  const hand = [T(1, 1), T(1, 2), T(1, 3), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(3, 13), T(0, 9), T(1, 9), T(2, 9), T(3, 9), j];
  const r = bestDiscard(hand, okey);
  assert.equal(r.win, 'normal');
  assert.equal(r.tile, j);
});

test('okeyi asla gereksiz yere atmaz', () => {
  const j = J();
  const hand = [j, T(1, 1), T(2, 3), T(3, 5), T(0, 10), T(1, 12), T(2, 8), T(3, 2), T(0, 4), T(1, 6), T(2, 11), T(3, 13), T(0, 1), T(1, 9), T(2, 6)];
  assert.notEqual(bestDiscard(hand, okey).tile, j);
});

test('işe yarayan atılmış taşı alır, yaramayanı almaz', () => {
  const hand = [T(1, 1), T(1, 2), T(2, 5), T(3, 5), T(1, 5), T(3, 10), T(3, 11), T(3, 12), T(0, 2), T(0, 3), T(1, 9), T(2, 9), T(3, 9), T(2, 13)];
  assert.equal(shouldTakeDiscard(hand, T(1, 3), okey), true);
  assert.equal(shouldTakeDiscard(hand, T(2, 1), okey), false);
});

test('rastgele ellerde karar 200 ms altında', () => {
  const all = createTiles();
  for (let r = 0; r < 20; r++) {
    const hand = [...all].sort(() => Math.random() - 0.5).slice(0, 15);
    const t0 = performance.now();
    bestDiscard(hand, okey);
    assert.ok(performance.now() - t0 < 200);
  }
});
