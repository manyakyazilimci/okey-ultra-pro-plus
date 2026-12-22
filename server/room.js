import { randomInt, randomBytes } from 'node:crypto';
import { CHATS } from '../shared/chat.js';
import { createTiles, okeyOf, isJoker, winType, penaltyFor, handScore, bestDiscard, shouldTakeDiscard } from '../shared/okey.js';

export const START_POINTS = 20;
const RECONNECT_MS = 15_000;
const BOT_DELAY_MS = 1100;
const NEXT_HAND_MS = 6000; // bitiş animasyonu (~2 sn) + kısa bir sonuç ekranı
const EMPTY_ROOM_MS = 10 * 60_000;
const PAUSE_MS = 5 * 60_000;
const RESTORE_GRACE_MS = 60_000; // güncellemeden sonra oyunculara geri dönmeleri için tanınan süre (1 dk)
export const DEFAULT_TURN_SECONDS = 20;
const DEAL_TRIES = 20;
const TAUNT_GAP_MS = 4000;
// Kışkırt: okeyini gösteren oyuncunun balonunda rastgele biri çıkar. Metin serbest değil, buradan seçilir.
export const TAUNTS = [
  'Okey kimde beyler ya? 😂😂',
  'Bu taş ne oluyor? 😂😂',
  'Bu nereye koyuluyor beyler? 😂😂',
  'Lazımsa vereyim 😂😂',
];

export class GameError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const rooms = new Map();

export function createRoom(player, turnSeconds) {
  let code;
  do code = randomBytes(6).toString('base64url'); while (rooms.has(code));
  const room = new Room(code, turnSeconds);
  rooms.set(code, room);
  room.join(player);
  return room;
}

export class Room {
  constructor(code, turnSeconds) {
    this.code = code;
    this.turnSeconds = turnSeconds;
    this.mode = 'tekli'; // 'esli': karşılıklı koltuklar (0-2, 1-3) takımdır
    this.seats = [null, null, null, null];
    this.host = null; // token
    this.phase = 'lobby';
    this.hand = null;
    this.handNo = 0;
    this.starter = -1;
    this.timers = new Map();
    this.sockets = new Map(); // token -> ws
    this.seq = 0;
    this.tauntAt = new Map(); // koltuk -> son kışkırtma zamanı
    this.paused = null; // { by: koltuk, until: zaman, turnLeft: sıradakinin kalan süresi }
  }

  // ---- oturma düzeni ----
  seatOf(token) { return this.seats.findIndex((s) => s?.token === token); }

  join(player) {
    let i = this.seatOf(player.token);
    if (i < 0) {
      if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('OKEY-ODA-409', 'Bu masada oyun başlamış, katılamazsınız.');
      i = this.seats.findIndex((s) => s === null);
      if (i < 0) throw new GameError('OKEY-ODA-409', 'Masa dolu.');
      this.seats[i] = { token: player.token, name: player.name, bot: false, takeover: false, connected: true, points: START_POINTS };
    }
    const seat = this.seats[i];
    seat.connected = true;
    seat.takeover = !!seat.away;
    seat.name = player.name;
    this.clear(`reconnect:${i}`);
    this.clear('cleanup');
    if (!this.host || this.seatOf(this.host) < 0) this.host = player.token;
    this.sockets.set(player.token, player.ws);
    if ((seat.pic?.data ?? '') !== (player.photo ?? '')) this.setPhoto(i, player.photo);
    for (const s of this.seats) if (s?.pic && player.ws.readyState === 1) player.ws.send(JSON.stringify({ t: 'photo', ...s.pic }));
    // Bot yerine geri dönen oyuncunun sırasıysa süre ona yeniden başlasın.
    if (this.phase === 'playing' && this.hand.turn === i) this.scheduleTurn();
    return i;
  }

  // Fotoğraf masadakilere bir kez, ayrı mesajla gider; oyun durumunda yalnızca kısa kimliği taşınır.
  setPhoto(i, data) {
    this.seats[i].pic = data ? { id: randomBytes(4).toString('hex'), data } : null;
    if (!data) return;
    for (const ws of this.sockets.values()) if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'photo', ...this.seats[i].pic }));
  }

  disconnect(token, ws) {
    // Aynı oyuncu başka sekmeden bağlandıysa eski sekmenin kapanması onu düşürmesin.
    if (this.sockets.get(token) !== ws) return;
    this.sockets.delete(token);
    const i = this.seatOf(token);
    if (i < 0) return;
    this.seats[i].connected = false;
    this.later(`reconnect:${i}`, RECONNECT_MS, () => {
      if (this.phase === 'lobby') this.removeSeat(i);
      else {
        this.seats[i].takeover = true;
        if (this.phase === 'playing' && this.hand.turn === i) this.scheduleTurn();
      }
      this.broadcast();
    });
    if (![...this.seats].some((s) => s && !s.bot && s.connected)) {
      this.later('cleanup', EMPTY_ROOM_MS, () => this.destroy());
    }
  }

  leave(token) {
    const i = this.seatOf(token);
    this.sockets.delete(token);
    if (i < 0) return;
    if (this.phase === 'lobby') this.removeSeat(i);
    else { this.seats[i].connected = false; this.seats[i].takeover = true; if (this.phase === 'playing' && this.hand.turn === i) this.scheduleTurn(); }
    if (![...this.seats].some((s) => s && !s.bot && s.connected)) this.later('cleanup', EMPTY_ROOM_MS, () => this.destroy());
  }

  removeSeat(i) {
    const s = this.seats[i];
    this.seats[i] = null;
    if (s && s.token === this.host) {
      const next = this.seats.find((x) => x && !x.bot);
      this.host = next?.token ?? null;
    }
  }

  destroy() {
    for (const t of this.timers.values()) clearTimeout(t);
    rooms.delete(this.code);
  }

  requireHost(token) {
    if (token !== this.host) throw new GameError('OKEY-YTK-001', 'Bu işlemi yalnızca masayı kuran yapabilir.');
  }

  requireLobby() {
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('OKEY-OYN-002', 'Oyun sürerken bu ayar değiştirilemez.');
  }

  addBot(token, i) {
    this.requireHost(token);
    this.requireLobby();
    if (this.seats[i] !== null) throw new GameError('OKEY-OYN-002', 'Bu koltuk dolu.');
    const n = this.seats.filter((s) => s?.bot).length + 1;
    this.seats[i] = { token: null, name: `Bot ${n}`, bot: true, takeover: false, connected: true, points: START_POINTS };
  }

  removeBot(token, i) {
    this.requireHost(token);
    this.requireLobby();
    if (!this.seats[i]?.bot) throw new GameError('OKEY-OYN-002', 'Bu koltukta bot yok.');
    this.seats[i] = null;
  }

  setMode(token, mode) {
    this.requireHost(token);
    this.requireLobby();
    this.mode = mode;
  }

  // Bekleme ekranında oyuncu boş bir koltuğa (eşlide takımını seçerek) geçer.
  moveSeat(token, to) {
    this.requireLobby();
    const i = this.seatOf(token);
    if (i < 0) throw new GameError('OKEY-ODA-404', 'Bu masada değilsiniz.');
    if (this.seats[to] !== null) throw new GameError('OKEY-OYN-002', 'Bu koltuk dolu.');
    this.seats[to] = this.seats[i];
    this.seats[i] = null;
  }

  // Eşlide takım arkadaşları aynı puanı taşır: puan hep ikisinden birlikte düşer.
  rivals(i) { return this.active().filter((j) => j !== i && (this.mode !== 'esli' || j % 2 !== i % 2)); }

  setTurnSeconds(token, sec) {
    this.requireHost(token);
    this.requireLobby();
    this.turnSeconds = sec;
  }

  // ---- oyun akışı ----
  start(token) {
    this.requireHost(token);
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('OKEY-OYN-002', 'Oyun zaten başladı.');
    if (this.seats.filter(Boolean).length < 3) throw new GameError('OKEY-OYN-004', 'Oyunu başlatmak için en az 3 oyuncu gerekir.');
    if (this.mode === 'esli' && this.seats.some((x) => !x)) throw new GameError('OKEY-OYN-004', 'Eşli oyun için 4 oyuncu gerekir.');
    for (const s of this.seats) if (s) s.points = START_POINTS;
    this.paused = null;
    this.starter = -1; // el numarası oyunlar arasında artmaya devam eder: istemcideki dizilim karışmasın
    this.dealHand();
  }

  active() { return this.seats.map((s, i) => (s ? i : -1)).filter((i) => i >= 0); }
  nextSeat(i) { const a = this.active(); return a[(a.indexOf(i) + 1) % a.length]; }
  prevSeat(i) { const a = this.active(); return a[(a.indexOf(i) - 1 + a.length) % a.length]; }

  dealHand() {
    for (const i of this.active()) this.comeBack(i); // bota bırakma en çok el sonuna kadar sürer
    this.tiles ??= createTiles(); // 106 taş oyun başında bir kez üretilir, her el aynı taşlar karıştırılır
    const a = this.active();
    this.starter = this.starter < 0 ? a[randomInt(a.length)] : this.nextSeat(this.starter);
    // Birkaç karıştırma arasından en zayıf eli en iyi olan dağıtılır: kimseye persiz el düşmesin, kural herkese aynı.
    let best = null;
    for (let k = 0; k < DEAL_TRIES; k++) {
      const deck = shuffle([...this.tiles]);
      const [gosterge] = deck.splice(deck.findIndex((t) => !t.fake), 1);
      const okey = okeyOf(gosterge);
      const hands = [[], [], [], []];
      for (const i of a) hands[i] = deck.splice(0, i === this.starter ? 15 : 14);
      const worst = Math.min(...a.map((i) => handScore(hands[i].slice(0, 14), okey)));
      if (!best || worst > best.worst) best = { deck, gosterge, okey, hands, worst };
    }
    const { deck, gosterge, okey, hands } = best;
    this.hand = {
      deck, gosterge, okey, hands,
      discards: [[], [], [], []],
      turn: this.starter, step: 'discard',
      played: new Set(), shown: null, deadline: null, taunt: null,
      result: null, last: null,
    };
    this.handNo++;
    this.phase = 'playing';
    this.scheduleTurn();
  }

  // ---- durdurma: herkes için durur; yalnızca durduran (o yoksa masayı kuran) devam ettirir ----
  pause(token) {
    const i = this.seatOf(token);
    if (i < 0 || this.phase !== 'playing') throw new GameError('OKEY-OYN-006', 'Oyun şu an durdurulamaz.');
    if (this.paused) throw new GameError('OKEY-OYN-006', 'Oyun zaten durduruldu.');
    const h = this.hand;
    this.paused = { by: i, until: Date.now() + PAUSE_MS, turnLeft: h.deadline ? Math.max(0, h.deadline - Date.now()) : null };
    this.clear('turn');
    h.deadline = null;
    this.later('pause', PAUSE_MS, () => { this.unpause(); this.broadcast(); });
  }

  canResume(token) {
    if (!this.paused) return false;
    const by = this.seats[this.paused.by];
    const away = !by || by.bot || by.takeover || !by.connected;
    return by?.token === token || (away && token === this.host);
  }

  resume(token) {
    if (!this.paused) throw new GameError('OKEY-OYN-006', 'Oyun zaten sürüyor.');
    if (!this.canResume(token)) throw new GameError('OKEY-YTK-002', 'Oyunu yalnızca durduran devam ettirebilir.');
    this.unpause();
  }

  unpause() {
    const left = this.paused?.turnLeft;
    this.paused = null;
    this.clear('pause');
    if (this.phase !== 'playing') return;
    this.scheduleTurn();
    // İnsan oyuncunun süresi kaldığı yerden sürer (en az 3 sn, yeni durumu görebilsin).
    const h = this.hand;
    if (h.deadline && left != null) {
      const ms = Math.max(left, 3000);
      h.deadline = Date.now() + ms;
      this.later('turn', ms + 300, () => this.autoPlay(h.turn));
    }
  }

  taunt(token, tileId) {
    const i = this.seatOf(token);
    const h = this.hand;
    if (i < 0 || this.phase !== 'playing') throw new GameError('OKEY-OYN-007', 'Şu an kışkırtamazsın.');
    const tile = h.hands[i].find((t) => t.id === tileId);
    if (!tile || !isJoker(tile, h.okey)) throw new GameError('OKEY-OYN-007', 'Yalnızca okeyle kışkırtabilirsin.');
    if (Date.now() - (this.tauntAt.get(i) ?? 0) < TAUNT_GAP_MS) throw new GameError('OKEY-OYN-007', 'Biraz bekle, daha yeni kışkırttın.');
    this.tauntAt.set(i, Date.now());
    h.taunt = { seat: i, tile, text: TAUNTS[randomInt(TAUNTS.length)], seq: ++this.seq };
  }

  // ---- yerini bota bırakma: el sonuna kadar, sayı sınırı yok; istediğinde geri döner ----
  goAway(token) {
    const i = this.seatOf(token);
    const seat = this.seats[i];
    if (i < 0 || this.phase !== 'playing') throw new GameError('OKEY-OYN-008', 'Şu an yerini bota bırakamazsın.');
    if (seat.away) throw new GameError('OKEY-OYN-008', 'Yerin zaten botta.');
    seat.away = true;
    seat.takeover = true;
    if (this.hand.turn === i) this.scheduleTurn();
  }

  comeBack(i) {
    const seat = this.seats[i];
    if (!seat?.away) return;
    seat.away = false;
    seat.takeover = !seat.connected; // bağlantısı kopmuşsa bot oynamaya devam eder
    if (this.phase === 'playing' && this.hand.turn === i) this.scheduleTurn();
  }

  // Masayı kuran oyunu bitirip masayı bekleme ekranına döndürür; oyuncular ve botlar yerinde kalır.
  toLobby(token) {
    this.requireHost(token);
    if (this.phase === 'lobby') return;
    for (const name of [...this.timers.keys()]) if (name !== 'cleanup' && !name.startsWith('reconnect:')) this.clear(name);
    this.phase = 'lobby';
    this.hand = null;
    this.paused = null;
    for (const s of this.seats) if (s) { s.points = START_POINTS; s.away = false; s.takeover = !s.bot && !s.connected; }
  }

  // Hazır cümleyle sohbet: balon Kışkırt'la aynı yerde çıkar (taşsız). Arka arkaya yazılamaz.
  say(token, index) {
    const i = this.seatOf(token);
    if (i < 0 || !this.hand || (this.phase !== 'playing' && this.phase !== 'handEnd')) throw new GameError('OKEY-OYN-009', 'Şu an mesaj gönderemezsin.');
    if (!Number.isInteger(index) || !CHATS[index]) throw new GameError('OKEY-VAL-006', 'Geçersiz mesaj.');
    if (Date.now() - (this.tauntAt.get(i) ?? 0) < TAUNT_GAP_MS) throw new GameError('OKEY-OYN-009', 'Biraz bekle, daha yeni yazdın.');
    this.tauntAt.set(i, Date.now());
    this.hand.taunt = { seat: i, tile: null, text: CHATS[index], seq: ++this.seq };
  }

  checkTurn(token) {
    if (this.paused) throw new GameError('OKEY-OYN-006', 'Oyun durduruldu.');
    const i = this.seatOf(token);
    if (this.phase !== 'playing' || i !== this.hand.turn) throw new GameError('OKEY-OYN-001', 'Sıra sizde değil.');
    return i;
  }

  draw(i, from) {
    const h = this.hand;
    if (h.step !== 'draw') throw new GameError('OKEY-OYN-002', 'Önce bir taş atmalısınız.');
    let tile;
    if (from === 'discard') {
      tile = h.discards[this.prevSeat(i)].pop();
      if (!tile) throw new GameError('OKEY-OYN-002', 'Alınacak taş yok.');
    } else {
      tile = h.deck.pop();
    }
    h.hands[i].push(tile);
    h.step = 'discard';
    h.last = { type: 'draw', seat: i, from, seq: ++this.seq, tileId: tile.id };
    return tile;
  }

  discard(i, tileId, finishing) {
    const h = this.hand;
    if (h.step !== 'discard') throw new GameError('OKEY-OYN-002', 'Önce bir taş çekmelisiniz.');
    const idx = h.hands[i].findIndex((t) => t.id === tileId);
    if (idx < 0) throw new GameError('OKEY-OYN-002', 'Bu taş elinizde değil.');
    const tile = h.hands[i][idx];
    const rest = h.hands[i].filter((t) => t !== tile);
    if (finishing) {
      const type = winType(rest, h.okey);
      if (!type) throw new GameError('OKEY-OYN-003', 'Eliniz bitmeye uygun değil. Tüm taşlar geçerli perlerde olmalı.');
      h.hands[i] = rest;
      const okeyAtti = isJoker(tile, h.okey);
      const penalty = penaltyFor(type, okeyAtti);
      for (const j of this.rivals(i)) this.seats[j].points -= penalty;
      h.last = { type: 'finish', seat: i, tile, seq: ++this.seq };
      this.endHand({ winner: i, type, okeyAtti, penalty, tile, winHand: rest });
      return;
    }
    h.hands[i] = rest;
    h.discards[i].push(tile);
    h.played.add(i);
    h.last = { type: 'discard', seat: i, tile, seq: ++this.seq };
    if (h.deck.length === 0) return this.endHand({ draw: true });
    h.turn = this.nextSeat(i);
    h.step = 'draw';
    this.scheduleTurn();
  }

  showGosterge(i) {
    const h = this.hand;
    if (this.paused) throw new GameError('OKEY-OYN-006', 'Oyun durduruldu.');
    if (this.phase !== 'playing') throw new GameError('OKEY-OYN-002', 'Şu an gösterge gösterilemez.');
    if (h.shown !== null || h.played.has(i)) throw new GameError('OKEY-OYN-005', 'Gösterge yalnızca ilk hamlenizden önce gösterilebilir.');
    if (!h.hands[i].some((t) => !t.fake && t.c === h.gosterge.c && t.n === h.gosterge.n)) throw new GameError('OKEY-OYN-005', 'Elinizde gösterge taşı yok.');
    h.shown = i;
    for (const j of this.rivals(i)) this.seats[j].points -= 1;
    h.last = { type: 'show', seat: i, seq: ++this.seq };
    if (this.active().some((j) => this.seats[j].points <= 0)) this.endHand({ shownOut: true });
  }

  endHand(result) {
    this.clear('turn');
    this.hand.result = result;
    this.hand.deadline = null;
    const out = this.active().some((j) => this.seats[j].points <= 0);
    this.phase = out ? 'gameOver' : 'handEnd';
    if (!out) this.scheduleNext(NEXT_HAND_MS);
  }

  scheduleNext(ms) {
    this.nextAt = Date.now() + ms;
    this.later('next', ms, () => { this.dealHand(); this.broadcast(); });
  }

  // ---- güncellemede masalar kaybolmasın: kapanırken kaydedilir, açılınca geri yüklenir ----
  snapshot() {
    const h = this.hand;
    return {
      code: this.code, turnSeconds: this.turnSeconds, mode: this.mode, host: this.host,
      seats: this.seats.map((s) => s && { ...s, pic: null }), phase: this.phase, handNo: this.handNo, starter: this.starter, seq: this.seq,
      paused: this.paused, nextAt: this.nextAt ?? null,
      hand: h && { ...h, played: [...h.played] },
    };
  }

  static restore(d) {
    const room = new Room(d.code, d.turnSeconds);
    const now = Date.now();
    Object.assign(room, { mode: d.mode, host: d.host, seats: d.seats, phase: d.phase, handNo: d.handNo, starter: d.starter, seq: d.seq, paused: d.paused });
    if (d.hand) room.hand = { ...d.hand, played: new Set(d.hand.played) };
    // Herkes bağlantısız başlar; sayfalar kendiliğinden yeniden bağlanır. Gelmeyen olursa 1 dk sonra yerine bot geçer (lobide çıkar).
    for (const [i, seat] of room.seats.entries()) {
      if (!seat || seat.bot) continue;
      seat.connected = false;
      room.later(`reconnect:${i}`, RESTORE_GRACE_MS, () => {
        if (room.phase === 'lobby') room.removeSeat(i);
        else seat.takeover = true;
        if (room.phase === 'playing' && room.hand.turn === i) room.scheduleTurn();
        room.broadcast();
      });
    }
    const h = room.hand;
    if (room.paused) {
      // Kapalı kalınan süre durdurmaya sayılmaz: kalan süre korunur.
      room.later('pause', Math.max(1000, room.paused.until - (d.savedAt ?? now)), () => { room.unpause(); room.broadcast(); });
      room.paused.until = now + Math.max(1000, room.paused.until - (d.savedAt ?? now));
    } else if (room.phase === 'playing') {
      const left = h.deadline ? h.deadline - (d.savedAt ?? now) : null;
      room.scheduleTurn();
      if (h.deadline && left != null) {
        const ms = Math.max(left, 5000);
        h.deadline = now + ms;
        room.later('turn', ms + 300, () => room.autoPlay(h.turn));
      }
    } else if (room.phase === 'handEnd') {
      room.scheduleNext(Math.max(2000, (d.nextAt ?? now) - (d.savedAt ?? now)));
    }
    room.later('cleanup', EMPTY_ROOM_MS, () => room.destroy());
    rooms.set(room.code, room);
    return room;
  }

  isBotTurn(i) { const s = this.seats[i]; return s.bot || s.takeover; }

  scheduleTurn() {
    this.clear('turn');
    const h = this.hand;
    const i = h.turn;
    h.deadline = null;
    if (this.paused) return; // devam edilince yeniden kurulur
    if (this.isBotTurn(i)) {
      this.later('turn', BOT_DELAY_MS, () => this.autoPlay(i));
    } else if (this.turnSeconds > 0) {
      h.deadline = Date.now() + this.turnSeconds * 1000;
      this.later('turn', this.turnSeconds * 1000 + 300, () => this.autoPlay(i));
    }
  }

  // Bot hamlesi ve süresi dolan oyuncu için otomatik oyun: en işlevsiz taşı atar, bitebiliyorsa biter.
  autoPlay(i) {
    if (this.phase !== 'playing' || this.hand.turn !== i) return;
    const h = this.hand;
    if (this.isBotTurn(i) && h.shown === null && !h.played.has(i)) {
      try { this.showGosterge(i); } catch { /* elinde yok */ }
      if (this.phase !== 'playing') return this.broadcast();
    }
    if (h.step === 'draw') {
      const top = h.discards[this.prevSeat(i)].at(-1);
      this.draw(i, shouldTakeDiscard(h.hands[i], top, h.okey) ? 'discard' : 'deck');
      if (this.isBotTurn(i)) {
        // Bot çekişi ile atışı arasında kısa bir ara: rakipler hamleyi görebilsin.
        this.broadcast();
        this.later('turn', BOT_DELAY_MS * 0.7, () => this.autoDiscard(i));
        return;
      }
    }
    this.autoDiscard(i);
  }

  autoDiscard(i) {
    if (this.phase !== 'playing' || this.hand.turn !== i) return;
    const { tile, win } = bestDiscard(this.hand.hands[i], this.hand.okey);
    this.discard(i, tile.id, !!win);
    this.broadcast();
  }

  later(name, ms, fn) {
    this.clear(name);
    this.timers.set(name, setTimeout(() => { this.timers.delete(name); fn(); }, ms));
  }
  clear(name) { clearTimeout(this.timers.get(name)); this.timers.delete(name); }

  // ---- istemciye giden görünüm: herkes yalnızca kendi elini görür ----
  view(token) {
    const me = this.seatOf(token);
    const h = this.hand;
    const showHands = h?.result && (this.phase === 'handEnd' || this.phase === 'gameOver');
    return {
      code: this.code,
      phase: this.phase,
      turnSeconds: this.turnSeconds,
      mode: this.mode,
      nextInMs: this.phase === 'handEnd' && this.nextAt ? Math.max(0, this.nextAt - Date.now()) : null,
      isHost: token === this.host,
      you: me,
      handNo: this.handNo,
      seats: this.seats.map((s, i) => s && {
        name: s.name, pic: s.pic?.id ?? null, bot: s.bot, takeover: s.takeover, connected: s.connected, points: s.points,
        away: !!s.away,
        isHost: s.token !== null && s.token === this.host,
        tileCount: h ? h.hands[i].length : 0,
        discards: h ? h.discards[i] : [],
      }),
      hand: h && me >= 0 ? h.hands[me] : [],
      game: h && {
        gosterge: h.gosterge,
        okey: h.okey,
        deckCount: h.deck.length,
        turn: h.turn,
        step: h.step,
        remainingMs: h.deadline ? Math.max(0, h.deadline - Date.now()) : null,
        canShow: me >= 0 && this.phase === 'playing' && h.shown === null && !h.played.has(me)
          && h.hands[me].some((t) => !t.fake && t.c === h.gosterge.c && t.n === h.gosterge.n),
        shown: h.shown,
        last: h.last && (h.last.type === 'draw' && h.last.seat !== me ? { ...h.last, tileId: undefined } : h.last),
        result: h.result && {
          ...h.result,
          winHand: showHands ? h.result.winHand : undefined,
        },
        takeFrom: me >= 0 ? this.prevSeat(me) : null,
        taunt: h.taunt,
      },
      paused: this.paused && {
        by: this.paused.by,
        remainingMs: Math.max(0, this.paused.until - Date.now()),
        canResume: this.canResume(token),
      },
    };
  }

  broadcast() {
    for (const [token, ws] of this.sockets) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'state', state: this.view(token) }));
    }
  }
}
