// Klasik okey kural motoru. Hem sunucu hem istemci kullanır; Node'a özgü bir şey içermez.
// Taş: { id, c: 0..3, n: 1..13 } ya da sahte okey { id, fake: true }.

export const RENKLER = ['sari', 'mavi', 'siyah', 'kirmizi'];

export function createTiles() {
  const tiles = [];
  for (let k = 0; k < 2; k++)
    for (let c = 0; c < 4; c++)
      for (let n = 1; n <= 13; n++) tiles.push({ id: tiles.length, c, n });
  tiles.push({ id: 104, fake: true }, { id: 105, fake: true });
  return tiles;
}

export const okeyOf = (gosterge) => ({ c: gosterge.c, n: (gosterge.n % 13) + 1 });
export const isJoker = (t, okey) => !t.fake && t.c === okey.c && t.n === okey.n;
// Sahte okey, okey taşının değerini taşır.
const valueOf = (t, okey) => (t.fake ? okey : t);

function toCounts(tiles, okey) {
  const cnt = Array.from({ length: 4 }, () => new Array(15).fill(0));
  let j = 0;
  for (const t of tiles) {
    if (isJoker(t, okey)) j++;
    else {
      const v = valueOf(t, okey);
      cnt[v.c][v.n]++;
    }
  }
  return { cnt, j };
}

// Perlere yerleştirilebilen en fazla taş ve o perler. allowLeft=false ise tüm taşlar perde olmalı.
// Per: [[renk, sayı] | null (okey), ...] dizisi.
const NONE = { cover: -Infinity, melds: [] };
const EMPTY = { cover: 0, melds: [] };

function search(cnt, j, allowLeft) {
  const memo = new Map();
  const solve = (j) => {
    let c = -1, n = -1;
    outer: for (let ci = 0; ci < 4; ci++)
      for (let ni = 1; ni <= 13; ni++)
        if (cnt[ci][ni] > 0) { c = ci; n = ni; break outer; }
    if (c < 0) return j === 0 || allowLeft ? EMPTY : NONE;

    const key = cnt.map((r) => r.join('')).join('|') + j;
    if (memo.has(key)) return memo.get(key);
    let best = NONE;
    const consider = (meld, r) => {
      const size = meld ? meld.length : 0;
      if (size + r.cover > best.cover) best = { cover: size + r.cover, melds: meld ? [meld, ...r.melds] : r.melds };
    };
    cnt[c][n]--;

    if (allowLeft) consider(null, solve(j));

    // Seri: aynı sayı, farklı renkler, 3-4 taş.
    const others = [0, 1, 2, 3].filter((o) => o !== c && cnt[o][n] > 0);
    for (let mask = 0; mask < 1 << others.length; mask++) {
      const picked = others.filter((_, i) => mask & (1 << i));
      const real = 1 + picked.length;
      for (const size of [3, 4]) {
        const jk = size - real;
        if (jk < 0 || jk > j) continue;
        picked.forEach((o) => cnt[o][n]--);
        consider([[c, n], ...picked.map((o) => [o, n]), ...Array(jk).fill(null)], solve(j - jk));
        picked.forEach((o) => cnt[o][n]++);
      }
    }

    // Sıralı: aynı renk, ardışık. Konum 14 = "13'ten sonraki 1".
    // Bu taş rengindeki en küçük gerçek taş olduğu için altındaki konumlar yalnızca okeyle dolar.
    for (let s = n; s >= 1 && n - s <= j; s--) {
      let jUsed = n - s;
      const used = [];
      const items = [...Array(jUsed).fill(null), [c, n]];
      for (let p = n + 1; ; p++) {
        if (items.length >= 3) consider([...items], solve(j - jUsed));
        if (p > 14 || (p === 14 && s === 1)) break;
        const num = p === 14 ? 1 : p;
        if (cnt[c][num] > 0) { cnt[c][num]--; used.push(num); items.push([c, num]); }
        else if (jUsed < j) { jUsed++; items.push(null); }
        else break;
      }
      used.forEach((num) => cnt[c][num]++);
    }
    if (n === 1) {
      // 1'i sonda kullan: ...12-13-1. Önceki konumlar gerçek taş ya da okey.
      for (let s = 12; s >= 2; s--) {
        let jUsed = 0;
        const used = [];
        const items = [];
        let ok = true;
        for (let p = s; p <= 13; p++) {
          if (cnt[c][p] > 0) { cnt[c][p]--; used.push(p); items.push([c, p]); }
          else if (jUsed < j) { jUsed++; items.push(null); }
          else { ok = false; break; }
        }
        if (ok) consider([...items, [c, 1]], solve(j - jUsed));
        used.forEach((p) => cnt[c][p]++);
      }
    }

    cnt[c][n]++;
    memo.set(key, best);
    return best;
  };
  return solve(j);
}

const maxCover = (cnt, j, allowLeft) => search(cnt, j, allowLeft).cover;

// Eldeki taşları perlere ayırır: { melds: [[taş,...],...], rest: [taş,...] }
export function findMelds(tiles, okey) {
  const { cnt, j } = toCounts(tiles, okey);
  const { melds } = search(cnt, j, true);
  const pool = new Map();
  const jokers = [];
  for (const t of tiles) {
    if (isJoker(t, okey)) { jokers.push(t); continue; }
    const v = valueOf(t, okey);
    const k = `${v.c}-${v.n}`;
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(t);
  }
  const out = melds.map((m) => m.map((it) => (it ? pool.get(`${it[0]}-${it[1]}`).pop() : jokers.pop())));
  return { melds: out, rest: [...[...pool.values()].flat(), ...jokers] };
}

// Çift dizilimi: aynı taşlar yan yana, okeyler teklere eş olur.
export function findPairs(tiles, okey) {
  const groups = new Map();
  const jokers = [];
  for (const t of tiles) {
    if (isJoker(t, okey)) { jokers.push(t); continue; }
    const v = valueOf(t, okey);
    const k = v.c * 100 + v.n;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const pairs = [], singles = [];
  for (const k of [...groups.keys()].sort((a, b) => a - b)) {
    const g = groups.get(k);
    while (g.length >= 2) pairs.push(g.splice(0, 2));
    singles.push(...g);
  }
  while (jokers.length && singles.length) pairs.push([singles.shift(), jokers.pop()]);
  if (jokers.length === 2) pairs.push(jokers.splice(0, 2));
  return { melds: pairs, rest: [...singles, ...jokers] };
}

function pairCount(tiles, okey) {
  const { cnt, j } = toCounts(tiles, okey);
  let pairs = 0, singles = 0;
  for (const row of cnt) for (const k of row) { pairs += k >> 1; singles += k & 1; }
  return { pairs, singles, j };
}

// 14 taşlık el bitmiş mi? 'cift' | 'normal' | null
export function winType(tiles, okey) {
  if (tiles.length !== 14) return null;
  const { singles, j } = pairCount(tiles, okey);
  if (singles <= j) return 'cift';
  const { cnt } = toCounts(tiles, okey);
  return maxCover(cnt, j, false) === 14 ? 'normal' : null;
}

// Bitiren oyuncu dışındakilerin her birinden düşecek puan.
export function penaltyFor(type, okeyAtti) {
  if (type === 'cift') return okeyAtti ? 8 : 4;
  return okeyAtti ? 4 : 2;
}

// Bot ve süre dolunca otomatik oynama için elin değeri.
function potential(tiles, okey) {
  const { cnt, j } = toCounts(tiles, okey);
  let p = j * 20;
  for (let c = 0; c < 4; c++)
    for (let n = 1; n <= 13; n++) {
      if (!cnt[c][n]) continue;
      const near = (k) => (k >= 1 && k <= 13 ? cnt[c][k] : k === 14 ? cnt[c][1] : 0) > 0;
      if (near(n - 1) || near(n + 1)) p += 3;
      if (near(n - 2) || near(n + 2)) p += 1;
      p += [0, 1, 2, 3].filter((o) => o !== c && cnt[o][n] > 0).length * 2;
      if (cnt[c][n] > 1) p += 1;
    }
  return p;
}

export function handScore(tiles, okey) {
  const { cnt, j } = toCounts(tiles, okey);
  const cover = maxCover(cnt, j, true);
  const { pairs, j: pj } = pairCount(tiles, okey);
  const pairCover = pairs >= 5 ? (pairs + pj) * 2 : 0;
  return Math.max(cover, pairCover) * 100 + potential(tiles, okey);
}

// 15 taşlık elden atılacak en işlevsiz taş. Bitirebiliyorsa { tile, win } döner.
export function bestDiscard(hand, okey) {
  let best = null;
  const tried = new Set();
  for (const t of hand) {
    const v = valueOf(t, okey);
    const key = isJoker(t, okey) ? 'J' : `${v.c}-${v.n}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const rest = hand.filter((x) => x !== t);
    const win = winType(rest, okey);
    if (win) {
      const cand = { tile: t, win, okey: isJoker(t, okey) };
      // Okeyi atarak bitirmek daha çok puan getirir.
      if (!best?.win || (cand.okey && !best.okey)) best = cand;
      continue;
    }
    if (best?.win) continue;
    // Okeyi atmak neredeyse hiçbir zaman doğru değil.
    const score = handScore(rest, okey) - (isJoker(t, okey) ? 10000 : 0);
    if (!best || score > best.score) best = { tile: t, score };
  }
  return { tile: best.tile, win: best.win ?? null };
}

// Soldaki oyuncunun attığı taşı almak eli iyileştiriyor mu?
export function shouldTakeDiscard(hand, top, okey) {
  if (!top) return false;
  if (isJoker(top, okey)) return true;
  const withTop = [...hand, top];
  const { tile, win } = bestDiscard(withTop, okey);
  if (win) return true;
  if (tile === top) return false;
  const after = withTop.filter((x) => x !== tile);
  return Math.floor(handScore(after, okey) / 100) > Math.floor(handScore(hand, okey) / 100);
}

export const sameValue = (a, b, okey) => {
  const x = valueOf(a, okey), y = valueOf(b, okey);
  return !isJoker(a, okey) && !isJoker(b, okey) && x.c === y.c && x.n === y.n;
};
