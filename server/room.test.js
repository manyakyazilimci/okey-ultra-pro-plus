import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TAUNTS, createRoom, rooms, Room } from './room.js';
import { isJoker } from '../shared/okey.js';

test('dört bot bir oyunu sonuna kadar oynar, taş sayısı hep 106 kalır', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const ws = { readyState: 1, send: (m) => sent.push(JSON.parse(m)) };
  const host = { token: 'a'.repeat(32), name: 'Ev Sahibi', ws };
  const room = createRoom(host, 20);
  for (const i of [1, 2, 3]) room.addBot(host.token, i);
  room.start(host.token);
  room.seats[0].takeover = true; // ev sahibi de bota devretti
  room.scheduleTurn();

  let hands = 0;
  for (let step = 0; step < 200_000 && room.phase !== 'gameOver'; step++) {
    if (room.phase === 'playing') {
      const h = room.hand;
      const total = h.deck.length + 1 + h.hands.flat().length + h.discards.flat().length;
      assert.equal(total, 106);
      assert.equal(new Set([...h.deck, ...h.hands.flat(), ...h.discards.flat(), h.gosterge].map((t) => t.id)).size, 106);
    }
    if (room.phase === 'handEnd') hands++;
    mock.timers.tick(500);
  }
  assert.equal(room.phase, 'gameOver');
  assert.ok(room.seats.some((s) => s.points <= 0));
  assert.ok(hands > 0);

  // Görünüm başkalarının elini sızdırmaz.
  const v = room.view(host.token);
  assert.ok(Array.isArray(v.hand));
  assert.equal(JSON.stringify(v).includes('"hands"'), false);
  room.destroy();
  assert.equal(rooms.size, 0);
  mock.timers.reset();
});

test('süre dolunca oyuncu yerine en işlevsiz taş atılır ve sıra geçer', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ws = { readyState: 1, send() {} };
  const host = { token: 'b'.repeat(32), name: 'Oyuncu', ws };
  const room = createRoom(host, 10);
  for (const i of [1, 2]) room.addBot(host.token, i);
  room.start(host.token);
  room.hand.turn = 0; room.hand.step = 'discard';
  if (room.hand.hands[0].length === 14) room.hand.hands[0].push(room.hand.deck.pop());
  room.scheduleTurn();
  assert.equal(room.hand.hands[0].length, 15);
  mock.timers.tick(10_400);
  assert.ok(room.phase !== 'playing' || room.hand.turn !== 0);
  if (room.phase === 'playing') assert.equal(room.hand.hands[0].length, 14);
  room.destroy();
  mock.timers.reset();
});

test('çekilen taş doğrudan atılabilir', () => {
  const ws = { readyState: 1, send() {} };
  const host = { token: 'c'.repeat(32), name: 'Oyuncu', ws };
  const room = createRoom(host, 0);
  for (const i of [1, 2]) room.addBot(host.token, i);
  room.start(host.token);
  room.clear('turn');
  room.hand.turn = 0; room.hand.step = 'draw';
  room.hand.hands[0] = room.hand.hands[0].slice(0, 14);
  const before = room.hand.deck.length;
  const tile = room.draw(0, 'deck');
  room.discard(0, tile.id, false);
  assert.equal(room.hand.deck.length, before - 1);
  assert.equal(room.hand.hands[0].length, 14);
  assert.equal(room.hand.discards[0].at(-1), tile);
  assert.equal(room.hand.turn, 1);
  room.destroy();
});

test('eşli: takım puanı birlikte düşer, 4 kişi şart, koltuk değiştirme', () => {
  const ws = { readyState: 1, send() {} };
  const host = { token: 'd'.repeat(32), name: 'Kurucu', ws };
  const room = createRoom(host, 0);
  room.setMode(host.token, 'esli');
  room.addBot(host.token, 1);
  room.addBot(host.token, 2);
  assert.throws(() => room.start(host.token), /4 oyuncu/);
  room.moveSeat(host.token, 3); // kurucu 0'dan 3'e: artık 1 numaralı botla eş
  assert.equal(room.seatOf(host.token), 3);
  assert.throws(() => room.moveSeat(host.token, 1), /dolu/);
  room.addBot(host.token, 0);
  room.start(host.token);
  room.clear('turn');
  assert.deepEqual(room.rivals(3), [0, 2]);
  assert.deepEqual(room.rivals(0), [1, 3]);
  // 0 numaralı oyuncu göstergeyi gösterirse yalnızca karşı takım (1 ve 3) 1 puan kaybeder.
  const h = room.hand;
  h.hands[0].push({ id: 999, c: h.gosterge.c, n: h.gosterge.n, fake: false });
  room.showGosterge(0);
  assert.deepEqual(room.seats.map((x) => x.points), [20, 19, 20, 19]);
  assert.equal(room.view(host.token).mode, 'esli');
  room.destroy();
});

test('durdurma: herkes durur, yalnızca durduran devam ettirir, süre kaldığı yerden sürer', () => {
  const ws = { readyState: 1, send() {} };
  const a = { token: 'e'.repeat(32), name: 'Kurucu', ws };
  const b = { token: 'f'.repeat(32), name: 'Misafir', ws };
  const room = createRoom(a, 20);
  room.join(b);
  room.addBot(a.token, 2);
  room.start(a.token);
  const h = room.hand;
  h.turn = 0; h.step = 'draw';
  room.scheduleTurn();
  h.deadline = Date.now() + 8000;
  room.pause(b.token);
  assert.equal(h.deadline, null);
  assert.ok(!room.timers.has('turn'));
  assert.throws(() => room.checkTurn(a.token), /durduruldu/);
  assert.throws(() => room.resume(a.token), /yalnızca durduran/); // kurucu bile devam ettiremez
  assert.equal(room.view(b.token).paused.canResume, true);
  room.join(a); // yeniden bağlanma sırayı yeniden kurmamalı
  assert.ok(!room.timers.has('turn'));
  room.resume(b.token);
  assert.equal(room.paused, null);
  assert.ok(h.deadline - Date.now() > 6000 && h.deadline - Date.now() <= 8000);
  // Durduran kalkarsa kurucu devam ettirebilir.
  room.pause(b.token);
  room.leave(b.token);
  assert.equal(room.canResume(a.token), true);
  room.resume(a.token);
  assert.ok(room.timers.has('turn'));
  room.destroy();
});

test('kışkırt: yalnızca eldeki okeyle, metin listeden, arka arkaya değil', () => {
  const ws = { readyState: 1, send() {} };
  const a = { token: 'a1'.repeat(16), name: 'Kurucu', ws };
  const room = createRoom(a, 0);
  room.addBot(a.token, 1);
  room.addBot(a.token, 2);
  room.start(a.token);
  room.clear('turn');
  const h = room.hand;
  const plain = h.hands[0].find((t) => !isJoker(t, h.okey));
  assert.throws(() => room.taunt(a.token, plain.id), /okeyle/);
  const okey = { id: 500, c: h.okey.c, n: h.okey.n, fake: false };
  h.hands[0].push(okey);
  room.taunt(a.token, okey.id);
  const t = room.view(a.token).game.taunt;
  assert.equal(t.seat, 0);
  assert.equal(t.tile.id, 500);
  assert.ok(TAUNTS.includes(t.text));
  assert.throws(() => room.taunt(a.token, okey.id), /bekle/);
  room.destroy();
});

test('güncelleme: masa kaydedilip geri yüklenince oyun kaldığı yerden sürer', () => {
  const ws = { readyState: 1, send() {} };
  const a = { token: 'b2'.repeat(16), name: 'Kurucu', ws };
  const room = createRoom(a, 20);
  room.addBot(a.token, 1);
  room.addBot(a.token, 2);
  room.start(a.token);
  const before = room.view(a.token);
  const json = JSON.parse(JSON.stringify(room.snapshot()));
  room.destroy();
  const back = Room.restore({ ...json, savedAt: Date.now() });
  assert.equal(rooms.get(back.code), back);
  assert.deepEqual(back.view(a.token).hand, before.hand);
  assert.equal(back.hand.played instanceof Set, true);
  assert.equal(back.seats[0].connected, false);
  back.join(a); // sayfa yeniden bağlanır
  assert.equal(back.seats[0].connected, true);
  assert.ok(!back.timers.has('reconnect:0'));
  assert.equal(back.view(a.token).game.turn, before.game.turn);
  back.destroy();
});

test('güncelleme: bota bırakılmış oyuncu ve kalan süresi geri yüklenir', () => {
  const ws = { readyState: 1, send() {} };
  const a = { token: 'c3'.repeat(16), name: 'Kurucu', ws };
  const room = createRoom(a, 20);
  room.addBot(a.token, 1);
  room.addBot(a.token, 2);
  room.start(a.token);
  room.goAway(a.token);
  const savedAt = Date.now();
  const json = JSON.parse(JSON.stringify(room.snapshot()));
  room.destroy();
  const back = Room.restore({ ...json, savedAt });
  assert.equal(back.seats[0].away, true);
  assert.ok(back.timers.has('away:0'));
  assert.ok(back.timers.has('reconnect:0'));
  back.destroy();
});
