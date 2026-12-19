// Istaka yerleşimi: 2 sıra x 15 yer. Yerleşim = { taşId: yerNo }.
export const COLS = 15;
export const SLOTS = 30;

export function randomLayout(hand) {
  const ids = hand.map((t) => t.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return Object.fromEntries(ids.map((id, i) => [id, i]));
}

// Grupları sıra sıra, aralarında bir boşlukla dizer; sığmazsa boşluksuz, o da olmazsa art arda.
export function placeGroups(groups, rest) {
  const all = rest.length ? [...groups, rest] : groups;
  for (const gap of [1, 0]) {
    const out = {};
    let row = 0, col = 0, ok = true;
    for (const g of all) {
      if (col + g.length > COLS) { row++; col = 0; }
      if (row > 1 || g.length > COLS) { ok = false; break; }
      g.forEach((t, k) => { out[t.id] = row * COLS + col + k; });
      col += g.length + gap;
    }
    if (ok) return out;
  }
  return Object.fromEntries(all.flat().map((t, i) => [t.id, i]));
}

// Dolu bir yere bırakılan taş için en yakın boş yer: önce aynı sıra sağ/sol, sonra diğer sıra.
export function nearestFree(layout, target, movingId) {
  const taken = new Set(Object.entries(layout).filter(([id]) => Number(id) !== movingId).map(([, s]) => s));
  if (!taken.has(target)) return target;
  const tr = Math.floor(target / COLS), tc = target % COLS;
  let best = null, bestScore = Infinity;
  for (let s = 0; s < SLOTS; s++) {
    if (taken.has(s)) continue;
    const r = Math.floor(s / COLS), c = s % COLS;
    // Sıra değiştirmek bir adım sayılır; eşitlikte sağ taraf önce.
    const score = Math.abs(c - tc) * 2 + Math.abs(r - tr) * 3 + (c < tc ? 1 : 0);
    if (score < bestScore) { bestScore = score; best = s; }
  }
  return best;
}

// Hedefin bulunduğu sıradaki bitişik taş öbeği (taşınan taş sayılmaz), soldan sağa.
export function groupAt(layout, target, movingId) {
  const at = new Map(Object.entries(layout).filter(([id]) => Number(id) !== movingId).map(([id, slot]) => [slot, Number(id)]));
  if (!at.has(target)) return [];
  const rowStart = Math.floor(target / COLS) * COLS;
  let a = target, b = target;
  while (a > rowStart && at.has(a - 1)) a--;
  while (b < rowStart + COLS - 1 && at.has(b + 1)) b++;
  const ids = [];
  for (let slot = a; slot <= b; slot++) ids.push(at.get(slot));
  return ids;
}

// Öbeği sırasını bozmadan, kendi yerine en yakın boş aralığa taşır; sığacak yer yoksa null.
function moveBlock(layout, ids) {
  const own = new Set(ids);
  const taken = new Set(Object.entries(layout).filter(([id]) => !own.has(Number(id))).map(([, slot]) => slot));
  const start = Math.min(...ids.map((id) => layout[id]));
  const sr = Math.floor(start / COLS), sc = start % COLS;
  let best = null, bestScore = Infinity;
  for (let r = 0; r < SLOTS / COLS; r++) {
    for (let c = 0; c + ids.length <= COLS; c++) {
      let free = true;
      for (let k = 0; k < ids.length && free; k++) free = !taken.has(r * COLS + c + k);
      if (!free) continue;
      const score = Math.abs(c - sc) * 2 + Math.abs(r - sr) * 3 + (c < sc ? 1 : 0);
      if (score < bestScore) { bestScore = score; best = r * COLS + c; }
    }
  }
  if (best == null) return null;
  const out = { ...layout };
  ids.forEach((id, k) => { out[id] = best + k; });
  return out;
}

// Taşı hedef yere koyar. Orada bir per varsa (isPer öbeği per sayarsa) per bütün olarak en yakın uygun yere kayar;
// yoksa yalnızca alttaki taş en yakın boş yere kayar.
export function dropAt(layout, id, target, isPer = () => false) {
  const occupant = Object.keys(layout).find((k) => layout[k] === target && Number(k) !== id);
  const next = { ...layout, [id]: target };
  if (occupant == null) return next;
  const group = groupAt(layout, target, id);
  if (group.length >= 3 && isPer(group)) {
    const moved = moveBlock(next, group);
    if (moved) return moved;
  }
  next[occupant] = nearestFree(next, target, Number(occupant));
  return next;
}

// Bitiş denemesi başarısız olunca ıstakadaki hatalı perlere ait taş kimliklerini döndürür.
export function invalidMeldTileIds(slots, finishTileId, isPer, isPair) {
  const groups = [];
  for (let r = 0; r < SLOTS / COLS; r++) {
    let run = [];
    for (let c = 0; c < COLS; c++) {
      const t = slots[r * COLS + c];
      if (t && t.id !== finishTileId) run.push(t);
      else if (run.length) { groups.push(run); run = []; }
    }
    if (run.length) groups.push(run);
  }
  const pairGroups = groups.filter((g) => g.length === 2).length;
  const checkPairs = pairGroups >= 4 && groups.every((g) => g.length <= 2);
  const bad = new Set();
  for (const g of groups) {
    const valid = checkPairs ? g.length === 2 && isPair(g) : g.length >= 3 && isPer(g.map((t) => t.id));
    if (!valid) g.forEach((t) => bad.add(t.id));
  }
  return bad;
}
