import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { rooms, createRoom, GameError, DEFAULT_TURN_SECONDS, Room } from './room.js';

const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8090);
// Üretimde yalnızca kendi alan adımız. Yerel geliştirmede Vite adresi.
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim());

const TURN_CHOICES = [0, 10, 15, 20, 30, 45, 60];
// Kapanırken masaların yazılacağı dosya (yalnızca ayarlıysa; üretimde .env'de).
const STATE_FILE = process.env.STATE_FILE || null;
// Arayüz sürümü: derlenmiş index.html'deki betik adı. Sayfa farklı sürümdeyse kendini yeniler.
let BUILD = '';
try { BUILD = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8').match(/assets\/index-[\w-]+\.js/)?.[0] ?? ''; } catch { /* geliştirme */ }

if (STATE_FILE) {
  try {
    const saved = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    for (const d of saved.rooms) Room.restore({ ...d, savedAt: saved.savedAt });
    console.log(`${saved.rooms.length} masa geri yüklendi`);
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('masalar geri yüklenemedi', e);
  }
  rmSync(STATE_FILE, { force: true }); // bir kez kullanılır; eski bir kayıt sonradan geri gelmesin
}

function saveAndExit() {
  if (STATE_FILE) {
    try {
      const data = { savedAt: Date.now(), rooms: [...rooms.values()].map((r) => r.snapshot()) };
      writeFileSync(STATE_FILE, JSON.stringify(data), { mode: 0o600 });
      console.log(`${data.rooms.length} masa kaydedildi`);
    } catch (e) { console.error('masalar kaydedilemedi', e); }
  }
  process.exit(0);
}
process.on('SIGTERM', saveAndExit);
process.on('SIGINT', saveAndExit);
const TOKEN_RE = /^[a-f0-9]{32}$/;
const CODE_RE = /^[A-Za-z0-9_-]{8}$/;

// Takma ad: trim, tekli boşluk, 2-20 karakter, harf/rakam/boşluk/-/_/.
function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{N} ._-]{2,20}$/u.test(name) ? name : null;
}

// Profil fotoğrafı: yalnızca küçük JPEG, base64. Diske yazılmaz.
const PHOTO_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const validPhoto = (p) => p === '' || (typeof p === 'string' && p.length <= 16_000 && PHOTO_RE.test(p));

// Ad ve fotoğraf 10 dakikada bir değişir. Kayıt bellekte, oturum anahtarına bağlı.
// shortcut: sunucu yeniden başlayınca süre sıfırlanır, üyelik gelirse veritabanına taşınmalı.
const PROFILE_MS = 10 * 60_000;
const profiles = new Map(); // token -> { name, photo, nameAt, photoAt, conns }
function changeProfile(p, key, value) {
  if (p[key] === value) return true;
  if (Date.now() - p[`${key}At`] < PROFILE_MS) return false;
  p[key] = value;
  p[`${key}At`] = Date.now();
  return true;
}
setInterval(() => {
  for (const [t, p] of profiles) if (!p.conns && Date.now() - Math.max(p.nameAt, p.photoAt) >= PROFILE_MS) profiles.delete(t);
}, 60_000).unref();

const server = http.createServer((req, res) => {
  if (req.url === '/api/saglik') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, odalar: rooms.size }));
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ kod: 'OKEY-ERR-404', mesaj: 'Bulunamadı.' }));
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 20_000 });

server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws' || !ORIGINS.includes(req.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});

wss.on('connection', (ws) => {
  const me = { ws, token: null, name: null, photo: '', profile: null, room: null };
  let budget = 20;
  const refill = setInterval(() => { budget = Math.min(20, budget + 10); }, 1000);
  const alive = setInterval(() => ws.ping(), 25_000);

  const send = (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const fail = (code, mesaj) => send({ t: 'error', kod: code, mesaj });

  ws.on('message', (data) => {
    if (--budget < 0) return ws.close(1008, 'too many messages');
    let msg;
    try { msg = JSON.parse(data); } catch { return fail('OKEY-VAL-002', 'Geçersiz istek.'); }
    try {
      handle(msg);
    } catch (e) {
      if (e instanceof GameError) return fail(e.code, e.message);
      console.error(e);
      fail('OKEY-SRV-500', 'Beklenmeyen bir hata oluştu. Lütfen sayfayı yenileyin.');
    }
  });

  ws.on('close', () => {
    clearInterval(refill);
    clearInterval(alive);
    if (me.profile) me.profile.conns--;
    if (me.room) { me.room.disconnect(me.token, ws); me.room.broadcast(); }
  });

  function handle(msg) {
    if (msg.t === 'hello') {
      const name = cleanName(msg.name);
      if (!name) throw new GameError('OKEY-VAL-001', 'Takma ad 2-20 karakter olmalı; harf, rakam, boşluk, nokta, tire ve alt çizgi kullanılabilir.');
      me.token = TOKEN_RE.test(msg.token) ? msg.token : randomBytes(16).toString('hex');
      const photo = validPhoto(msg.photo) ? msg.photo : '';
      let p = profiles.get(me.token);
      if (!p) profiles.set(me.token, p = { name, photo, nameAt: 0, photoAt: 0, conns: 0 });
      else { changeProfile(p, 'name', name); changeProfile(p, 'photo', photo); }
      if (me.profile !== p) {
        if (me.profile) me.profile.conns--;
        p.conns++;
        me.profile = p;
      }
      me.name = p.name;
      me.photo = p.photo;
      // Süresi dolmadan değişen fotoğraf kabul edilmediyse sayfaya eskisi geri yollanır.
      return send({ t: 'welcome', token: me.token, name: p.name, photo: p.photo === photo ? undefined : p.photo, build: BUILD });
    }
    if (!me.token) throw new GameError('OKEY-VAL-003', 'Önce takma ad girin.');

    if (msg.t === 'create') {
      leaveRoom();
      const sec = TURN_CHOICES.includes(msg.turnSeconds) ? msg.turnSeconds : DEFAULT_TURN_SECONDS;
      me.room = createRoom(me, sec);
      send({ t: 'joined', code: me.room.code });
      return me.room.broadcast();
    }
    if (msg.t === 'join') {
      const room = CODE_RE.test(msg.code) ? rooms.get(msg.code) : null;
      if (!room) throw new GameError('OKEY-ODA-404', 'Bu masa bulunamadı. Davet linki eski olabilir ya da masa kapanmış olabilir.');
      if (me.room !== room) leaveRoom();
      room.join(me);
      me.room = room;
      send({ t: 'joined', code: room.code });
      return room.broadcast();
    }
    if (msg.t === 'profile') {
      const key = msg.photo === undefined ? 'name' : 'photo';
      const value = key === 'name' ? cleanName(msg.name) : msg.photo;
      if (key === 'name' ? !value : !validPhoto(value)) throw new GameError('OKEY-PRF-002', key === 'name' ? 'Takma ad 2-20 karakter olmalı.' : 'Bu fotoğraf kullanılamıyor. Başka bir tane dene.');
      if (!changeProfile(me.profile, key, value)) throw new GameError('OKEY-PRF-001', `${key === 'name' ? 'Takma adını' : 'Fotoğrafını'} 10 dakikada bir değiştirebilirsin.`);
      me[key] = value;
      send({ t: 'profile', [key]: value });
      const i = me.room?.seatOf(me.token) ?? -1;
      if (i < 0) return;
      if (key === 'name') me.room.seats[i].name = value;
      else me.room.setPhoto(i, value);
      return me.room.broadcast();
    }
    if (msg.t === 'leave') { leaveRoom(); return send({ t: 'left' }); }

    const room = me.room;
    if (!room) throw new GameError('OKEY-ODA-404', 'Bir masada değilsiniz.');
    const seat = Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat < 4 ? msg.seat : -1;
    switch (msg.t) {
      case 'addBot': if (seat < 0) break; room.addBot(me.token, seat); break;
      case 'removeBot': if (seat < 0) break; room.removeBot(me.token, seat); break;
      case 'turnSeconds':
        if (!TURN_CHOICES.includes(msg.value)) throw new GameError('OKEY-VAL-004', 'Geçersiz süre seçimi.');
        room.setTurnSeconds(me.token, msg.value); break;
      case 'mode':
        if (msg.value !== 'tekli' && msg.value !== 'esli') throw new GameError('OKEY-VAL-005', 'Geçersiz oyun türü.');
        room.setMode(me.token, msg.value); break;
      case 'seat': if (seat < 0) break; room.moveSeat(me.token, seat); break;
      case 'start': room.start(me.token); break;
      case 'pause': room.pause(me.token); break;
      case 'away': room.goAway(me.token); break;
      case 'back': { const i = room.seatOf(me.token); if (i >= 0) room.comeBack(i); break; }
      case 'lobby': room.toLobby(me.token); break;
      case 'taunt': room.taunt(me.token, msg.tileId); break;
      case 'say': room.say(me.token, msg.index); break;
      case 'resume': room.resume(me.token); break;
      case 'draw': room.draw(room.checkTurn(me.token), msg.from === 'discard' ? 'discard' : 'deck'); break;
      // Çekilen taşı ıstakaya koymadan doğrudan atmak: tek hamlede çek ve at.
      case 'drawDiscard': { const i = room.checkTurn(me.token); room.discard(i, room.draw(i, msg.from === 'discard' ? 'discard' : 'deck').id, false); break; }
      case 'discard': room.discard(room.checkTurn(me.token), msg.tileId, false); break;
      case 'finish': room.discard(room.checkTurn(me.token), msg.tileId, true); break;
      case 'show': if (room.seatOf(me.token) < 0) break; room.showGosterge(room.seatOf(me.token)); break;
      default: throw new GameError('OKEY-VAL-002', 'Geçersiz istek.');
    }
    room.broadcast();
  }

  function leaveRoom() {
    if (!me.room) return;
    const r = me.room;
    me.room = null;
    r.leave(me.token);
    r.broadcast();
  }
});

server.listen(PORT, HOST, () => console.log(`okey sunucusu ${HOST}:${PORT}`));
