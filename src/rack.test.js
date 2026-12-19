import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearestFree, placeGroups, randomLayout, dropAt, groupAt } from './rack.js';
import { findMelds, okeyOf } from '../shared/okey.js';

test('boş yere bırakılan taş oraya gider', () => {
  assert.equal(nearestFree({ 1: 0, 2: 1 }, 5, 1), 5);
});

test('dolu yere bırakılan taş en yakın boş yere gider, önce sağa', () => {
  assert.equal(nearestFree({ 1: 0, 2: 1, 3: 3 }, 1, 3), 2);
  // Sağ ve sol iki adım uzakta, hemen altı (taşın kendi eski yeri) boş: alta iner.
  assert.equal(nearestFree({ 1: 4, 2: 5, 3: 6, 9: 20 }, 5, 9), 20);
  // Sağı ve solu doluysa alttaki yere iner.
  const full = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i + 1, i]));
  assert.equal(nearestFree({ ...full, 99: 29 }, 7, 99), 22);
});

test('rastgele dizilim her taşa ayrı yer verir', () => {
  const hand = Array.from({ length: 15 }, (_, i) => ({ id: i * 3 }));
  const l = randomLayout(hand);
  assert.equal(new Set(Object.values(l)).size, 15);
});

test('seri diz: perler aralarında boşlukla, kalanlar sonda', () => {
  const okey = okeyOf({ c: 0, n: 7 });
  let id = 0;
  const T = (c, n) => ({ id: id++, c, n });
  const hand = [T(3, 9), T(1, 1), T(1, 2), T(1, 3), T(2, 5), T(3, 5), T(1, 5), T(0, 13)];
  const { melds, rest } = findMelds(hand, okey);
  assert.equal(melds.length, 2);
  assert.equal(rest.length, 2);
  const l = placeGroups(melds, rest);
  assert.equal(new Set(Object.values(l)).size, hand.length);
  assert.ok(Math.max(...Object.values(l)) <= 10);
});

test('taş başka taşın üstüne bırakılınca alttaki taş kayar', () => {
  // 1 numaralı taş 0'da, 2 numaralı 1'de, 3 numaralı 5'te. 3'ü 1'e bırak: 2 yanındaki boş yere (2) kayar.
  const l = dropAt({ 1: 0, 2: 1, 3: 5 }, 3, 1);
  assert.deepEqual(l, { 1: 0, 2: 2, 3: 1 });
  // Yeni çekilen taş (ıstakada değil) dolu yere bırakılınca da aynı.
  const n = dropAt({ 1: 0, 2: 1 }, 9, 0);
  assert.equal(n[9], 0);
  assert.notEqual(n[1], 0);
  assert.equal(new Set(Object.values(n)).size, 3);
});

test('per üstüne bırakılan taş: per bütün olarak en yakın boş yere kayar', () => {
  // 3-4-5 perinin (10,11,12) 3'üne (yer 0) 9 numaralı taş bırakılıyor; 9 aynı sırada 6. yerde.
  const layout = { 10: 0, 11: 1, 12: 2, 9: 6 };
  assert.deepEqual(groupAt(layout, 0, 9), [10, 11, 12]);
  const out = dropAt(layout, 9, 0, () => true);
  assert.equal(out[9], 0);
  assert.deepEqual([out[10], out[11], out[12]], [1, 2, 3]); // bir yana kaydı, sırası bozulmadı
});

test('per değilse yalnızca alttaki taş kayar', () => {
  const layout = { 10: 0, 11: 1, 12: 2, 9: 6 };
  const out = dropAt(layout, 9, 0, () => false);
  assert.equal(out[9], 0);
  assert.equal(out[11], 1);
  assert.equal(out[12], 2);
  assert.notEqual(out[10], 0);
});

test('perin içinden alınıp başına bırakılan taş araya girer', () => {
  // 4'lü per 10,11,12,13 (yer 0-3); 13'ü alıp 10'un üstüne bırak: 13,10,11,12
  const layout = { 10: 0, 11: 1, 12: 2, 13: 3 };
  const out = dropAt(layout, 13, 0, () => true);
  assert.deepEqual([out[13], out[10], out[11], out[12]], [0, 1, 2, 3]);
});
