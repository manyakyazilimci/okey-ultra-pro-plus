// Oyuncunun istatistikleri yalnızca kendi tarayıcısında durur; sunucuya gitmez.
const KEY = 'okey-istatistik';
const EMPTY = { hands: 0, handWins: 0, okeyWins: 0, pairWins: 0, games: 0, gameWins: 0, last: null };

export function loadStats() {
  try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return EMPTY; }
}

// Biten eli bir kez işler: sayfa yenilense de aynı el ikinci kez sayılmaz.
export function recordHand(s) {
  const mine = s.seats[s.you];
  const r = s.game?.result;
  const st = loadStats();
  const id = `${s.code}-${s.handNo}`;
  if (!mine || !r || st.last === id) return;
  st.last = id;
  if (!mine.takeover) { // bot oynarken biten el sana yazılmaz
    st.hands++;
    if (r.winner === s.you) {
      st.handWins++;
      if (r.okeyAtti) st.okeyWins++;
      if (r.type === 'cift') st.pairWins++;
    }
    if (s.phase === 'gameOver') {
      st.games++;
      if (mine.points === Math.max(...s.seats.filter(Boolean).map((x) => x.points))) st.gameWins++;
    }
  }
  localStorage.setItem(KEY, JSON.stringify(st));
}
