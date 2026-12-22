import { useSyncExternalStore } from 'react';
import { saveName, getPhoto, savePhoto, markChanged } from './prefs.js';

// Tek WebSocket bağlantısı. Kopunca kendini yeniden kurar ve masaya geri oturur (sunucu 15 sn bekler).
let snap = { status: 'idle', state: null, error: null, name: null, code: null, notFound: false, photo: getPhoto(), photos: {} };
let ws = null;
let retry = 0;
const listeners = new Set();

const set = (patch) => {
  snap = { ...snap, ...patch };
  listeners.forEach((f) => f());
};

const hello = () => ws.send(JSON.stringify({ t: 'hello', name: snap.name, photo: snap.photo, token: localStorage.getItem('okey-oturum') }));

function applyProfile({ name, photo }) {
  if (name !== undefined) { saveName(name); set({ name }); }
  if (photo !== undefined) { savePhoto(photo); set({ photo }); }
}

function open() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  set({ status: snap.status === 'idle' ? 'connecting' : 'reconnecting' });
  ws.onopen = () => {
    retry = 0;
    // Oturum anahtarı adreste değil, ilk mesajda gider.
    hello();
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.t === 'welcome') {
      localStorage.setItem('okey-oturum', msg.token);
      if (needsReload(msg.build)) return;
      set({ status: 'open', error: null });
      applyProfile(msg); // süresi dolmadan değişen ad/fotoğrafı sunucu eskisine çevirir
      if (snap.pendingJoin) send({ t: 'join', code: snap.pendingJoin });
      else if (snap.pendingCreate) send({ t: 'create' });
    } else if (msg.t === 'photo') {
      set({ photos: { ...snap.photos, [msg.id]: msg.data } });
    } else if (msg.t === 'profile') {
      applyProfile(msg);
      markChanged(msg.name === undefined ? 'photo' : 'name');
    } else if (msg.t === 'joined') {
      set({ code: msg.code, pendingJoin: msg.code, pendingCreate: null, notFound: false });
    } else if (msg.t === 'state') {
      // Adres, masa ekranı çizilmeye hazır olunca değişir; arada giriş ekranı görünmez.
      if (location.pathname !== `/masa/${msg.state.code}`) history.pushState(null, '', `/masa/${msg.state.code}`);
      set({ state: msg.state });
    } else if (msg.t === 'left') {
      set({ state: null, code: null, pendingJoin: null });
    } else if (msg.t === 'error') {
      if (msg.kod === 'OKEY-ODA-404' || msg.kod === 'OKEY-ODA-409') set({ notFound: msg, pendingJoin: null });
      set({ error: { ...msg, at: Date.now() } });
    }
  };
  ws.onclose = () => {
    ws = null;
    if (snap.status === 'idle') return;
    set({ status: 'reconnecting' });
    setTimeout(open, Math.min(5000, 500 * 2 ** retry++));
  };
}

// Sunucu yeni sürümle açıldıysa sayfa kendini yeniler ve aynı masaya kendiliğinden geri oturur.
// Aynı sürüm için yalnızca bir kez denenir: bir şey ters giderse sayfa döngüye girmez.
const RELOAD_KEY = 'okey-surum';
function needsReload(build) {
  const mine = document.querySelector('script[type=module][src*="/assets/index-"]')?.getAttribute('src') ?? '';
  if (!build || !mine || mine.endsWith(build) || sessionStorage.getItem(RELOAD_KEY) === build) return false;
  sessionStorage.setItem(RELOAD_KEY, build);
  if (snap.code || snap.pendingJoin) sessionStorage.setItem('okey-geri-otur', JSON.stringify({ code: snap.code ?? snap.pendingJoin, name: snap.name }));
  location.reload();
  return true;
}
{
  const back = sessionStorage.getItem('okey-geri-otur');
  sessionStorage.removeItem('okey-geri-otur');
  try {
    const { code, name } = JSON.parse(back ?? 'null') ?? {};
    if (code && name && location.pathname === `/masa/${code}`) queueMicrotask(() => enter(name, { join: code }));
  } catch { /* bozuk kayıt: normal giriş */ }
}

export function send(msg) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
  else set({ error: { kod: 'OKEY-AG-001', mesaj: 'Sunucuya bağlı değilsiniz. Bağlantı yeniden kuruluyor.', at: Date.now() } });
}

// Takma adla bağlan; ardından masaya otur ya da yeni masa kur.
export function enter(name, { join, create }) {
  set({ name, pendingJoin: join ?? null, pendingCreate: create ?? null, notFound: false, error: null });
  if (ws?.readyState === 1) hello();
  else if (!ws) open();
}

// Tek alan değiştirir: { name } ya da { photo }. Bağlıysak sunucu onaylayınca uygulanır ve masadakiler görür.
export function changeProfile(patch) {
  if (ws?.readyState === 1) return send({ t: 'profile', ...patch });
  applyProfile(patch);
  markChanged(patch.name === undefined ? 'photo' : 'name');
}

export function leave() {
  send({ t: 'leave' });
  history.pushState(null, '', '/');
  set({ state: null, code: null, pendingJoin: null });
}

export const go = (path) => {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
};

export const clearError = () => set({ error: null });
export const notify = (mesaj, kod = 'OKEY-OYN-001') => set({ error: { kod, mesaj, at: Date.now() } });

const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };
export const useNet = () => useSyncExternalStore(subscribe, () => snap);
