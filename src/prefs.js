// Misafir tercihi (takma ad) çerezde. Hassas veri yok; her ziyarette 7 gün yenilenir.
const KEY = 'okey_ad';
const WEEK = 7 * 24 * 3600;

export function getSavedName() {
  const m = document.cookie.match(new RegExp(`(?:^|; )${KEY}=([^;]*)`));
  if (!m) return '';
  const name = decodeURIComponent(m[1]);
  saveName(name);
  return name;
}

export function saveName(name) {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${KEY}=${encodeURIComponent(name)}; Max-Age=${WEEK}; Path=/; SameSite=Lax${secure}`;
}

// Sunucudaki kuralla aynı: trim, tekli boşluk, 2-20 karakter.
export function cleanName(raw) {
  const name = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{N} ._-]{2,20}$/u.test(name) ? name : null;
}

export const TURN_CHOICES = [0, 10, 15, 20, 30, 45, 60];
export const turnLabel = (s) => (s === 0 ? 'Süre yok' : `${s} saniye`);
