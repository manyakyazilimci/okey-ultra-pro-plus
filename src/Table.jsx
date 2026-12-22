import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, animate } from 'motion/react';
import { DndContext, DragOverlay, PointerSensor, useSensor, useSensors, useDraggable, useDroppable, pointerWithin, rectIntersection } from '@dnd-kit/core';
import { isJoker, findMelds, findPairs, winType, sameValue } from '../shared/okey.js';
import { send, leave, notify, useNet } from './net.js';
import { TURN_CHOICES, turnLabel } from './prefs.js';
import { SLOTS, COLS, randomLayout, placeGroups, dropAt, invalidMeldTileIds } from './rack.js';
import { sfx, useMuted, toggleMuted } from './sound.js';
import { CHATS } from '../shared/chat.js';
import { recordHand } from './stats.js';
import ProfileButton, { Face } from './Profile.jsx';

const RENK = ['Sarı', 'Mavi', 'Siyah', 'Kırmızı'];
const RENK_CLS = ['sari', 'mavi', 'siyah', 'kirmizi'];
const POS = ['bottom', 'right', 'top', 'left'];
const PILE_POS = { bottom: 'br', right: 'tr', top: 'tl', left: 'bl' };
// Taşın kimden kime gittiği: iki öğenin merkezleri arasındaki fark.
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function offset(fromEl, toEl) {
  if (!fromEl || !toEl) return null;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
  return { x: a.left + a.width / 2 - (b.left + b.width / 2), y: a.top + a.height / 2 - (b.top + b.height / 2) };
}
const cardEl = (pos) => document.querySelector(`.player-${pos}`);

// Rakip desteden çekince kapalı bir taş desteden onun kartına uçar.
function flyBack(fromEl, toEl) {
  if (!fromEl || !toEl || reduceMotion()) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'tile back flyer';
  el.style.left = `${a.left + a.width / 2}px`;
  el.style.top = `${a.top + a.height / 2}px`;
  document.body.append(el);
  animate(el, {
    x: [0, b.left + b.width / 2 - (a.left + a.width / 2)],
    y: [0, b.top + b.height / 2 - (a.top + a.height / 2)],
    scale: [1, 0.55], rotate: [0, (Math.random() - 0.5) * 50], opacity: [1, 1, 0],
  }, { duration: 0.55, ease: [0.3, 0.7, 0.3, 1] }).then(() => el.remove());
}
export const SPRING = { type: 'spring', stiffness: 520, damping: 36 };
const SOFT = { type: 'spring', stiffness: 300, damping: 30 };

// Önce imlecin altındaki ıstaka yeri; yoksa imlecin içindeki alan; o da yoksa en çok kesişen.
const collision = (args) => {
  const hits = pointerWithin(args);
  const slot = hits.find((h) => String(h.id).startsWith('slot-'));
  if (slot) return [slot];
  return hits.length ? hits : rectIntersection(args);
};

export const tileLabel = (t, okey) =>
  t.fake ? `Sahte okey (${RENK[okey.c]} ${okey.n} yerine)` : `${RENK[t.c]} ${t.n}${isJoker(t, okey) ? ', okey' : ''}`;

export function TileFace({ tile, okey }) {
  if (tile.fake) return <span className="tile-face fake" aria-hidden="true">★</span>;
  return (
    <span className={`tile-face ${RENK_CLS[tile.c]}`} aria-hidden="true">
      <span className="num">{tile.n}</span>
      <span className="dot" />
      {okey && isJoker(tile, okey) && <span className="joker-mark" />}
    </span>
  );
}

// Istakadaki okeyi tıklayınca çevirme: yüz → arka → baş aşağı → yüz.
// Dönüş hep aynı yöne sürer, bu yüzden açı birikir: 180'in tek katında arka yüz görünür.
const FLIP_TRANSITION = { duration: 0.55, ease: [0.3, 0.75, 0.3, 1] };
// Okeylerin dönüş durumu oyunda tutulur: taş başka yuvaya taşınınca yeniden çizilse de unutulmaz. Yeni elde sıfırlanır.
const FLAT = { i: 0, rotY: 0 };
function useFlips(handNo) {
  const [all, setAll] = useState({ handNo, map: {} });
  const map = all.handNo === handNo ? all.map : {};
  const next = (id) => {
    sfx.pick();
    setAll((a) => {
      const m = a.handNo === handNo ? a.map : {};
      const { i, rotY } = m[id] ?? FLAT;
      const n = (i + 1) % 3;
      return { handNo, map: { ...m, [id]: { i: n, rotY: rotY + (n === 0 ? 360 : 180) } } };
    });
  };
  return [(id) => map[id] ?? FLAT, next];
}
const flipValues = (st) => ({ rotateY: st.rotY, rotate: st.i === 2 ? 180 : 0, transformPerspective: 500 });
const TileBack = () => <span className="tile-back" aria-hidden="true" />;

const Avatar = ({ name, seat, pic }) => <Face name={name} photo={useNet().photos[pic]} className={`av-${seat}`} />;

export default function Table({ net }) {
  return net.state.phase === 'lobby' ? <Lobby s={net.state} /> : <Game s={net.state} />;
}

// ---------------- Üst çubuk ve kalkış onayı ----------------

// Üst çubuk: ses, (oyun sürerken) bota bırak/geri dön, durdur, (kurucu) lobiye dön ve masadan kalk simge düğmeleri.
function TopBar({ inGame, canPause, canChat, isHost, meAway }) {
  const [open, setOpen] = useState(false); // telefonda simgeler hamburger menüde toplanır
  const burger = useRef(null);
  const panel = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e) => { if (!panel.current?.contains(e.target) && !burger.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); burger.current?.focus(); } };
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', outside, true); removeEventListener('keydown', esc); };
  }, [open]);
  const [asking, setAsking] = useState(null); // 'leave' | 'pause' | 'away' | 'lobby'
  const openers = { leave: useRef(null), pause: useRef(null), away: useRef(null), lobby: useRef(null) };
  const close = () => { const k = asking; setAsking(null); openers[k]?.current?.focus(); };
  const dialogs = {
    leave: {
      title: 'Masadan kalkmak istediğine emin misin?',
      text: inGame
        ? 'Kalkarsan oyun devam eder ve 15 saniye sonra yerine bot oturur. Aynı linkle dönersen koltuğunu geri alırsın.'
        : 'Kalkarsan masadaki yerin boşalır. Davet linkiyle istediğin zaman geri gelebilirsin.',
      confirm: 'Evet, kalk', cancel: 'Masada kal', tone: 'danger', onConfirm: leave,
    },
    pause: {
      title: 'Oyunu durdurmak istiyor musun?',
      text: 'Oyun herkes için durur, süreler işlemez. Devam ettirmeyi yalnızca sen yapabilirsin; 5 dakika sonra oyun kendiliğinden sürer.',
      confirm: 'Evet, durdur', cancel: 'Vazgeç', tone: 'primary',
      onConfirm: () => { send({ t: 'pause' }); setAsking(null); },
    },
    away: {
      title: 'Yerini bota bırakmak istiyor musun?',
      text: 'Bu el bitene kadar senin yerine bot oynar. İstediğin zaman geri dönebilir, istediğin kadar tekrar bırakabilirsin.',
      confirm: 'Bota bırak', cancel: 'Vazgeç', tone: 'primary',
      onConfirm: () => { send({ t: 'away' }); setAsking(null); },
    },
    lobby: {
      title: 'Masayı lobiye döndürmek istiyor musun?',
      text: 'Mevcut el sonlandırılır, tüm puanlar sıfırlanır ve oyuncular bekleme ekranına döner.',
      confirm: 'Lobiye dön', cancel: 'Vazgeç', tone: 'danger',
      onConfirm: () => { send({ t: 'lobby' }); setAsking(null); },
    },
  };
  return (
    <header className="topbar">
      <span className="brand small">OKEY ULTRA PRO<span className="plus">+</span></span>
      {canChat && <ChatButton />}
      {inGame && (
        <button ref={burger} type="button" className="icon-btn burger" onClick={() => setOpen((o) => !o)}
          aria-label="Menü" aria-expanded={open} aria-controls="oyun-menu">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
            <path d={open ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
          </svg>
        </button>
      )}
      <div ref={panel} id="oyun-menu" className={`top-actions${open ? ' open' : ''}`} onClick={() => setOpen(false)}>
      <SoundButton />
      <AnimatePresence initial={false}>
        {inGame && (meAway ? (
          <motion.button key="geri" ref={openers.away} type="button" className="icon-btn back-btn" onClick={() => send({ t: 'back' })}
            aria-label="Geri dön" title="Geri dön (botu durdur)"
            initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={SPRING}>
            <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 14L4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
            </svg>
          </motion.button>
        ) : (
          <motion.button key="bot" ref={openers.away} type="button" className="icon-btn away" onClick={() => setAsking('away')}
            aria-label="Yerini bota bırak" title="Yerini bota bırak"
            initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={SPRING}>
            <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="8" width="16" height="12" rx="3" />
              <path d="M12 8V4M9 4h6" />
              <circle cx="9.2" cy="14" r="1.2" fill="currentColor" stroke="none" />
              <circle cx="14.8" cy="14" r="1.2" fill="currentColor" stroke="none" />
            </svg>
          </motion.button>
        ))}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {canPause && (
          <motion.button key="dur" ref={openers.pause} type="button" className="icon-btn pause" onClick={() => setAsking('pause')}
            aria-label="Oyunu durdur" title="Oyunu durdur"
            initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={SPRING}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <rect x="6" y="5" width="4.2" height="14" rx="1.4" fill="currentColor" />
              <rect x="13.8" y="5" width="4.2" height="14" rx="1.4" fill="currentColor" />
            </svg>
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {inGame && isHost && (
          <motion.button key="lobi" ref={openers.lobby} type="button" className="icon-btn lobby" onClick={() => setAsking('lobby')}
            aria-label="Lobiye dön" title="Oyunu bitir ve lobiye dön"
            initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={SPRING}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
              <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
              <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
              <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
            </svg>
          </motion.button>
        )}
      </AnimatePresence>
      <button ref={openers.leave} type="button" className="icon-btn leave" onClick={() => setAsking('leave')}
        aria-label="Masadan kalk" title="Masadan kalk">
        <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7" />
          <path d="M11 12h9M17 8.5l3.5 3.5-3.5 3.5" />
        </svg>
      </button>
      <ProfileButton />
      </div>
      <AnimatePresence>
        {asking && <ConfirmDialog key={asking} {...dialogs[asking]} onClose={close} />}
      </AnimatePresence>
    </header>
  );
}

// Sohbet: yalnızca hazır cümleler. Seçilen cümle oyuncunun kartında balon olarak herkese görünür.
function ChatButton() {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const btn = useRef(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector('[role=menuitem]')?.focus();
    const away = (e) => { if (!box.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false); };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [open]);
  const close = () => { setOpen(false); btn.current?.focus(); };
  const onKey = (e) => {
    const list = [...box.current.querySelectorAll('[role=menuitem]')];
    const at = list.indexOf(document.activeElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(at + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(at - 1 + list.length) % list.length].focus(); }
  };
  return (
    <div className="chat-wrap">
      <button ref={btn} type="button" className="icon-btn chat" onClick={() => setOpen((o) => !o)}
        aria-label="Sohbet" title="Sohbet" aria-haspopup="menu" aria-expanded={open}>
        <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A2.5 2.5 0 0 1 4 13.5z" />
        </svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div ref={box} className="tile-menu chat-menu" role="menu" aria-label="Hazır mesajlar" onKeyDown={onKey}
            initial={{ opacity: 0, scale: 0.9, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.14 }}>
            {CHATS.map((text, index) => (
              <button key={index} type="button" role="menuitem" className="tile-menu-item"
                onClick={() => { send({ t: 'say', index }); close(); }}>
                <span>{text}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function SoundButton() {
  const muted = useMuted();
  return (
    <button type="button" className="sound-btn" onClick={toggleMuted} aria-pressed={!muted}
      aria-label={muted ? 'Sesi aç' : 'Sesi kapat'} title={muted ? 'Sesi aç' : 'Sesi kapat'}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
        {muted
          ? <path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          : <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" fill="none" />}
      </svg>
    </button>
  );
}

function ConfirmDialog({ title, text, confirm, cancel, tone = 'danger', onConfirm, onClose }) {
  const box = useRef(null);
  useEffect(() => {
    box.current.querySelector('[data-autofocus]').focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        // Odak pencerenin içinde kalsın.
        const f = [...box.current.querySelectorAll('button')];
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
        else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <motion.div className="backdrop" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div ref={box} className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby="dlg-text"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.85, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 10 }} transition={SPRING}>
        <h2 id="dlg-title">{title}</h2>
        <p id="dlg-text">{text}</p>
        <div className="dialog-actions">
          <button className="bubble-btn teal" type="button" data-autofocus onClick={onClose}>{cancel}</button>
          <button className={`bubble-btn${tone === 'danger' ? ' danger' : ''}`} type="button" onClick={onConfirm}>{confirm}</button>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

// ---------------- Bekleme salonu ----------------

function Lobby({ s }) {
  const [tab, setTab] = useState('oyuncular');
  const count = s.seats.filter(Boolean).length;
  const need = esli(s) ? 4 : 3;
  const tabs = [['oyuncular', 'Oyuncular'], ['ayarlar', 'Oda Ayarları']];
  const onTabKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = tab === 'oyuncular' ? 'ayarlar' : 'oyuncular';
    setTab(next);
    document.getElementById(`sekme-${next}`).focus();
  };
  return (
    <main className="page">
      <TopBar />
      <section className="panel">
        <h1 className="panel-title">Masa hazırlanıyor</h1>
        <div className="tabs" role="tablist" aria-label="Masa">
          {tabs.map(([id, label]) => (
            <button key={id} id={`sekme-${id}`} role="tab" type="button" aria-selected={tab === id} aria-controls={`panel-${id}`}
              tabIndex={tab === id ? 0 : -1} className="tab" onClick={() => setTab(id)} onKeyDown={onTabKey}>
              {tab === id && <motion.span layoutId="tab-pill" className="tab-pill" transition={SOFT} />}
              <span className="tab-label">{label}</span>
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={tab} id={`panel-${tab}`} role="tabpanel" aria-labelledby={`sekme-${tab}`}
            initial={{ opacity: 0, x: tab === 'ayarlar' ? 24 : -24 }} animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: tab === 'ayarlar' ? -24 : 24 }} transition={{ duration: 0.18 }}>
            {tab === 'oyuncular' ? <Players s={s} /> : <Settings s={s} />}
          </motion.div>
        </AnimatePresence>

        {s.isHost ? (
          <>
            <button className="bubble-btn big" type="button" disabled={count < need} onClick={() => send({ t: 'start' })}>Oyunu başlat</button>
            {count < need && (
              <p className="hint">
                {esli(s) ? 'Eşli oyun 4 kişiyle oynanır' : 'Başlatmak için en az 3 oyuncu gerekir'} (şu an {count}). Arkadaşını bekle ya da bot ekle.
              </p>
            )}
          </>
        ) : (
          <p className="hint">Masayı kuranın oyunu başlatması bekleniyor.</p>
        )}
      </section>
    </main>
  );
}

const esli = (s) => s.mode === 'esli';
const TEAMS = [[0, 2], [1, 3]]; // eşler karşı karşıya oturur

function Players({ s }) {
  const row = (i) => <SeatRow key={i} s={s} i={i} />;
  return (
    <>
      <p className="panel-text">
        {esli(s)
          ? 'Eşli oyun: 4 kişi gerekir. Boş bir koltuğa geçerek takımını seç; eşin karşına oturur.'
          : 'Davet linkini arkadaşlarına gönder. Masa 3 ya da 4 kişiyle oynanır.'}
      </p>
      <InviteButton code={s.code} />
      {esli(s) ? (
        <div className="teams">
          {TEAMS.map((t, k) => (
            <section key={k} className={`team team-${k}`} aria-label={`Takım ${k + 1}`}>
              <h3>Takım {k + 1}</h3>
              <ul className="seat-list">{t.map(row)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="seat-list">{s.seats.map((_, i) => row(i))}</ul>
      )}
    </>
  );
}

function SeatRow({ s, i }) {
  const seat = s.seats[i];
  return (
    <motion.li layout className={seat ? 'filled' : 'empty'} transition={SOFT}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={seat ? `${seat.name}-${seat.bot}` : 'bos'} className="seat-row"
          initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={SOFT}>
          {seat ? (
            <>
              <Avatar name={seat.name} seat={i} pic={seat.pic} />
              <span className="seat-name">{seat.name}</span>
              {i === s.you && <span className="chip">Sen</span>}
              {esli(s) && s.you >= 0 && i !== s.you && i % 2 === s.you % 2 && <span className="chip partner">Eşin</span>}
              {seat.isHost && <span className="chip">Masayı kuran</span>}
              {seat.bot && <span className="chip">Bot</span>}
              {!seat.connected && <span className="chip warn">Bağlantı koptu</span>}
              {seat.bot && s.isHost && (
                <button className="bubble-btn small ghost" type="button" onClick={() => send({ t: 'removeBot', seat: i })}>Botu çıkar</button>
              )}
            </>
          ) : (
            <>
              <span className="avatar empty" aria-hidden="true">?</span>
              <span className="seat-name muted">Boş koltuk</span>
              {esli(s) && s.you >= 0 && (
                <button className="bubble-btn small" type="button" onClick={() => send({ t: 'seat', seat: i })}>Buraya geç</button>
              )}
              {s.isHost && (
                <button className="bubble-btn small teal" type="button" onClick={() => send({ t: 'addBot', seat: i })}>Bot ekle</button>
              )}
            </>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.li>
  );
}

function Settings({ s }) {
  return (
    <div className="settings">
      <fieldset className="setting-group" disabled={!s.isHost}>
        <legend>Oyun türü</legend>
        <p className="hint">Eşlide karşılıklı oturanlar takımdır ve puanı birlikte taşır. Biri bitirince karşı takımın puanı düşer.</p>
        <div className="segmented">
          {[['tekli', 'Tekli'], ['esli', 'Eşli']].map(([v, label]) => (
            <label key={v} className={`seg${s.mode === v ? ' on' : ''}`}>
              <input type="radio" name="tur" value={v} checked={s.mode === v} onChange={() => send({ t: 'mode', value: v })} />
              {s.mode === v && <motion.span layoutId="mode-pill" className="seg-pill" transition={SOFT} />}
              <span className="seg-label">{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="setting-group" disabled={!s.isHost}>
        <legend>Hamle süresi</legend>
        <p className="hint">Süre dolarsa oyun, sırası gelen oyuncu yerine en işe yaramayan taşı atar.</p>
        <div className="segmented">
          {TURN_CHOICES.map((x) => (
            <label key={x} className={`seg${s.turnSeconds === x ? ' on' : ''}`}>
              <input type="radio" name="sure" value={x} checked={s.turnSeconds === x}
                onChange={() => send({ t: 'turnSeconds', value: x })} />
              {s.turnSeconds === x && <motion.span layoutId="seg-pill" className="seg-pill" transition={SOFT} />}
              <span className="seg-label">{x === 0 ? 'Süresiz' : `${x} sn`}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {!s.isHost && <p className="hint">Ayarları yalnızca masayı kuran değiştirebilir. Şu an: {esli(s) ? 'eşli' : 'tekli'}, {turnLabel(s.turnSeconds)}.</p>}
    </div>
  );
}

function InviteButton({ code }) {
  const [done, setDone] = useState(false);
  const url = `${location.origin}/masa/${code}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      prompt('Davet linki:', url);
    }
  };
  return (
    <button className="bubble-btn teal wide" type="button" onClick={copy}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={done ? 'ok' : 'copy'} aria-live="polite"
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.15 }}>
          {done ? 'Link kopyalandı!' : 'Davet linkini kopyala'}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

// ---------------- Oyun ----------------

const sameLayout = (a, b) => {
  if (!a || !b) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

// Istaka dizilimi tarayıcıda (oturum) tutulur. Çekilen taş, bırakıldığı yere (pending) yerleşir.
function useLayout(code, handNo, hand, pending, isPerRef) {
  const key = `okey-dizilim-${code}-${handNo}`;
  const [saved, setSaved] = useState({ key: null, map: null });
  const map = saved.key === key ? saved.map : JSON.parse(sessionStorage.getItem(key) ?? 'null');
  const arrived = useRef(null);
  const layout = useMemo(() => {
    let out = {};
    const used = new Set();
    const base = map ?? randomLayout(hand); // yeni elde taşlar karışık dizilir
    for (const t of hand) {
      const sl = base[t.id];
      if (sl != null && !used.has(sl)) { out[t.id] = sl; used.add(sl); }
    }
    const fresh = hand.filter((t) => out[t.id] == null);
    if (map && fresh.length === 1 && pending.current != null) {
      arrived.current = fresh[0].id;
      // Per sınaması gelen taş eldeyken yapılır (öbek gelen taşı içermez).
      return dropAt(out, fresh[0].id, pending.current, (ids) => isPerRef.current?.(ids) ?? false);
    }
    let free = 0;
    for (const t of fresh) {
      while (used.has(free)) free++;
      out[t.id] = free;
      used.add(free);
      if (map) arrived.current = t.id;
    }
    return out;
  }, [map, hand, pending]);
  useEffect(() => {
    pending.current = null;
    arrived.current = null;
    sessionStorage.setItem(key, JSON.stringify(layout));
    if (saved.key !== key || !sameLayout(saved.map, layout)) setSaved({ key, map: layout });
  }, [key, layout, saved, pending]);
  const save = (next) => {
    sessionStorage.setItem(key, JSON.stringify(next));
    setSaved({ key, map: next });
  };
  return [layout, save, arrived.current];
}

function useCountdown(remainingMs, resetKey) {
  const [left, setLeft] = useState(null);
  useEffect(() => {
    if (remainingMs == null) return setLeft(null);
    const end = Date.now() + remainingMs;
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [remainingMs, resetKey]);
  return left;
}

// Yeni elde taşlar ortadan ıstakaya tek tek dağıtılır. Dağıtım, elin ilk çiziminden itibaren geçerli.
const DEAL_START = 0.45;
const DEAL_STEP = 0.11;
function useDealing(handNo) {
  const [doneFor, setDoneFor] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => setDoneFor(handNo), (DEAL_START + 15 * DEAL_STEP + 0.8) * 1000);
    return () => clearTimeout(t);
  }, [handNo]);
  return doneFor !== handNo;
}

// Kışkırt balonu birkaç saniye görünür; sayfa açılırken eski bir kışkırtma gösterilmez.
function useTaunt(taunt) {
  const [shown, setShown] = useState(null);
  const seen = useRef(taunt?.seq);
  useEffect(() => {
    if (!taunt || taunt.seq === seen.current) return;
    seen.current = taunt.seq;
    setShown(taunt);
    sfx.show();
    const t = setTimeout(() => setShown(null), 4200);
    return () => clearTimeout(t);
  }, [taunt]);
  return shown;
}

// Oyundaki olayların sesleri.
function useGameSounds(s, myTurn, secondsLeft) {
  const g = s.game;
  const seq = useRef(g.last?.seq);
  useEffect(() => {
    const l = g.last;
    if (!l || l.seq === seq.current) return;
    seq.current = l.seq;
    if (l.type === 'discard') {
      (l.seat === s.you ? sfx.discard : sfx.other)();
      if (isJoker(l.tile, g.okey)) setTimeout(sfx.laugh, 120); // okeyi yere atmak: masa güler
    }
    else if (l.type === 'draw') (l.seat === s.you ? sfx.draw : sfx.other)();
    else if (l.type === 'show') sfx.show();
  }, [g.last, s.you]);
  const phase = useRef(s.phase);
  useEffect(() => {
    if (phase.current === s.phase) return;
    phase.current = s.phase;
    const r = g.result;
    if ((s.phase === 'handEnd' || s.phase === 'gameOver') && r && !r.draw) (r.winner === s.you ? sfx.win : sfx.lose)();
  }, [s.phase, g.result, s.you]);
  useEffect(() => { if (myTurn) sfx.turn(); }, [myTurn]);
  const paused = !!s.paused;
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current === paused) return;
    wasPaused.current = paused;
    (paused ? sfx.lose : sfx.pop)();
  }, [paused]);
  useEffect(() => { if (myTurn && !s.paused && secondsLeft != null && secondsLeft > 0 && secondsLeft <= 5) sfx.tick(); }, [myTurn, secondsLeft, s.paused]);
}

function Game({ s }) {
  useEffect(() => { if (s.phase === 'handEnd' || s.phase === 'gameOver') recordHand(s); }, [s.phase, s.handNo]);
  const g = s.game;
  const me = s.you;
  const okey = g.okey;
  const playing = s.phase === 'playing';
  const myTurn = playing && g.turn === me;
  const canDraw = myTurn && g.step === 'draw';
  const canDiscard = myTurn && g.step === 'discard';
  const pending = useRef(null);
  const isPerRef = useRef(null);
  const [layout, saveLayout, arrivedId] = useLayout(s.code, s.handNo, s.hand, pending, isPerRef);
  const dealing = useDealing(s.handNo);
  const [selected, setSelected] = useState(null);
  const [drag, setDrag] = useState(null); // { id } ıstakadan, { source } ortadan/atılandan
  const [dropped, setDropped] = useState(null); // elle bırakılan taş: yerine uçarak dönmesin
  const [badTiles, setBadTiles] = useState(() => new Set());
  const badTimer = useRef(null);
  const byId = useMemo(() => new Map(s.hand.map((t) => [t.id, t])), [s.hand]);
  const sel = byId.has(selected) ? selected : null;
  const secondsLeft = useCountdown(g.remainingMs, g.last?.seq ?? g.turn);
  const meSeat = me >= 0 ? s.seats[me] : null;
  const meAway = !!meSeat?.away;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const takeTop = g.takeFrom != null ? s.seats[g.takeFrom]?.discards.at(-1) : null;
  const deckRef = useRef(null);
  const [flipOf, nextFlip] = useFlips(s.handNo);
  const [menu, setMenu] = useState(null); // { tile, x, y, opener }
  const openMenu = (tile, e) => {
    // Klavyeyle (Shift+F10 / menü tuşu) açılınca konum taşın kendisinden alınır.
    const r = e.currentTarget.getBoundingClientRect();
    const byMouse = e.clientX || e.clientY;
    setSelected(null);
    setMenu({ tile, x: byMouse ? e.clientX : r.left + r.width / 2, y: byMouse ? e.clientY : r.top, opener: e.currentTarget });
  };
  useEffect(() => setMenu(null), [s.handNo, s.phase, !!s.paused]);
  useEffect(() => {
    clearTimeout(badTimer.current);
    setBadTiles(new Set());
  }, [s.handNo, s.phase]);
  useEffect(() => () => clearTimeout(badTimer.current), []);
  const clearBad = () => {
    if (badTiles.size) { clearTimeout(badTimer.current); setBadTiles(new Set()); }
  };
  const feltRef = useRef(null);
  const rackRef = useRef(null);
  const fx = useFinishFx(s);
  useGameSounds(s, myTurn, secondsLeft);
  const lastRef = useRef(g.last);
  lastRef.current = g.last;
  const flownSeq = useRef(g.last?.seq);
  useEffect(() => {
    const l = g.last;
    if (!l || l.seq === flownSeq.current) return;
    flownSeq.current = l.seq;
    if (l.type === 'draw' && l.from === 'deck' && l.seat !== me) flyBack(deckRef.current, cardEl(posOf(l.seat)));
  }, [g.last]);
  const bubble = useTaunt(g.taunt);

  const posOf = (i) => POS[(i - me + 4) % 4];
  // Istakadaki bitişik öbek bir (ya da art arda birkaç) geçerli per mi? Okey joker sayılır.
  const isPer = (ids) => findMelds(ids.map((id) => byId.get(id)), okey).rest.length === 0;
  const isPair = (group) => group.length === 2 && (isJoker(group[0], okey) || isJoker(group[1], okey) || sameValue(group[0], group[1], okey));
  isPerRef.current = isPer;

  const slots = Array.from({ length: SLOTS }, () => null);
  for (const t of s.hand) slots[layout[t.id]] = t;
  const order = [...s.hand].sort((a, b) => layout[a.id] - layout[b.id]).map((t) => t.id);

  const play = (id, finish) => {
    if (finish) {
      const rest = s.hand.filter((t) => t.id !== id);
      if (!winType(rest, okey)) {
        const bad = invalidMeldTileIds(slots, id, isPer, isPair);
        setBadTiles(bad);
        clearTimeout(badTimer.current);
        badTimer.current = setTimeout(() => setBadTiles(new Set()), 3500);
        sfx.lose();
        notify('Elin bitmeye uygun değil. Kırmızı parlayan perleri kontrol et.', 'OKEY-OYN-003');
        setSelected(null);
        return;
      }
    }
    clearBad();
    send({ t: finish ? 'finish' : 'discard', tileId: id });
    setSelected(null);
  };
  const warnBlocked = (kind) => {
    if (!playing) return;
    if (!myTurn) notify('Sıra sende değil.');
    else if (kind === 'draw') notify('Önce bir taş atmalısın.');
    else notify('Önce bir taş çekmelisin.');
  };
  const draw = (from, slot = null) => {
    if (!canDraw) return warnBlocked('draw');
    pending.current = slot;
    send({ t: 'draw', from });
  };
  const buildArrange = (kind) => {
    const { melds, rest } = kind === 'seri' ? findMelds(s.hand, okey) : findPairs(s.hand, okey);
    // Perlere girmeyenler: okey sonda, diğerleri renk ve sayıya göre; seride her renk ayrı grup.
    const val = (t) => (isJoker(t, okey) ? 999 : t.fake ? okey.c * 100 + okey.n : t.c * 100 + t.n);
    const sorted = [...rest].sort((a, b) => val(a) - val(b));
    const byColor = kind === 'seri' ? Object.values(Object.groupBy(sorted, (t) => Math.floor(val(t) / 100))) : [];
    return kind === 'seri' ? placeGroups([...melds, ...byColor], []) : placeGroups(melds, sorted);
  };
  const arrange = (kind, quiet = false) => {
    setDropped(null);
    setSelected(null);
    clearBad();
    if (!quiet) sfx.arrange();
    saveLayout(buildArrange(kind));
  };
  // Yerimize oynayan bot elimize göre seri ya da çift dizilimini seçer (yalnızca kendi elini görür).
  const botArrangeKey = useRef('');
  const handSig = `${s.handNo}:${meAway}:${s.hand.map((t) => t.id).sort((a, b) => a - b).join(',')}`;
  useEffect(() => {
    if (!playing || !meAway || !s.hand.length || botArrangeKey.current === handSig) return;
    botArrangeKey.current = handSig;
    const seriCover = findMelds(s.hand, okey).melds.reduce((n, m) => n + m.length, 0);
    const ciftMelds = findPairs(s.hand, okey).melds;
    const ciftCover = ciftMelds.length * 2;
    const kind = ciftMelds.length >= 5 && ciftCover > seriCover ? 'cift' : 'seri';
    const next = buildArrange(kind);
    if (!sameLayout(layout, next)) arrange(kind, true);
  }, [playing, meAway, handSig]);

  const onDragStart = ({ active }) => {
    sfx.pick();
    setDrag(active.data.current);
    setDropped(null);
    setSelected(null);
  };
  const onDragEnd = ({ active, over }) => {
    const d = active.data.current;
    setDrag(null);
    const target = over ? String(over.id) : '';
    if (d.source) {
      if (target.startsWith('slot-')) {
        if (canDraw) draw(d.source, Number(target.slice(5)));
        else warnBlocked('draw');
      }
      // Gelen taşı ıstakaya koymadan doğrudan at.
      else if (target === 'discard') {
        if (canDraw) send({ t: 'drawDiscard', from: d.source });
        else warnBlocked('draw');
      }
      return;
    }
    setDropped(d.id);
    if (target.startsWith('slot-')) {
      sfx.place();
      clearBad();
      saveLayout(dropAt(layout, d.id, Number(target.slice(5)), isPer));
    } else if (target === 'discard') {
      if (canDiscard) play(d.id, false);
      else warnBlocked('discard');
    } else if (target === 'finish') {
      if (canDiscard) play(d.id, true);
      else warnBlocked('discard');
    }
  };

  let status = '';
  if (meAway && playing) status = 'Yerine bot oynuyor. İstediğin an geri dönebilirsin.';
  else if (canDraw) status = 'Sıra sende! Ortadaki ya da senden önceki oyuncunun attığı taşı ıstakana sürükle. İstemezsen doğrudan atma alanına bırak.';
  else if (canDiscard) status = 'Atacağın taşı parlayan alana sürükle. Elin bittiyse ortadaki göstergeye bırak.';
  else if (playing) status = `Sıra ${s.seats[g.turn]?.name} oyuncusunda.`;
  if (s.paused) status = 'Oyun durduruldu.';

  let overlay = null;
  if (drag?.id != null && byId.get(drag.id)) {
    const side = flipOf(drag.id).i; // 1: arkası dönük, 2: baş aşağı
    overlay = (
      <div className="tile lifted">
        {side === 1 ? <span className="tile-back flat" /> : <span className="face-wrap" style={side === 2 ? { rotate: '180deg' } : undefined}><TileFace tile={byId.get(drag.id)} okey={okey} /></span>}
      </div>
    );
  }
  else if (drag?.source === 'deck') overlay = <div className="tile back lifted" />;
  else if (drag?.source === 'discard' && takeTop) overlay = <div className="tile lifted"><TileFace tile={takeTop} okey={okey} /></div>;

  return (
    <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDrag(null)}>
      <main className="game" onContextMenu={(e) => e.preventDefault()}>
        <TopBar inGame canPause={playing && me >= 0 && !s.paused} canChat={me >= 0} isHost={s.isHost} meAway={meAway} />
        <AnimatePresence>{s.paused && <PauseVeil key="dur" s={s} />}</AnimatePresence>
        <div className="turn-phone" role="status">
          <svg viewBox="0 0 64 64" width="88" height="88" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="8" y="30" width="48" height="26" rx="5" /><path d="M20 20a16 16 0 0 1 25-3M45 8v9h-9" />
          </svg>
          <h2>Telefonunu yan çevir</h2>
          <p>Okey yatay ekranda oynanır. Ekran dönmüyorsa telefonunun döndürme kilidini kapat.</p>
        </div>
        <div className="play-area" inert={!!s.paused}>
        <div className="felt" ref={feltRef}>
          {s.seats.map((seat, i) => seat && (
            <PlayerCard key={`s${i}`} seat={seat} idx={i} pos={posOf(i)} active={playing && g.turn === i} you={i === me} partner={esli(s) && i !== me && i % 2 === me % 2}
              taunt={bubble?.seat === i ? bubble : null} okey={okey}
              remainingMs={g.turn === i ? g.remainingMs : null} total={s.turnSeconds} resetKey={g.last?.seq} />
          ))}
          {s.seats.map((seat, i) => seat && (
            <Pile key={`p${i}`} seat={seat} pos={PILE_POS[posOf(i)]} okey={okey} handNo={s.handNo}
              flyFrom={i !== me && g.last?.type === 'discard' && g.last.seat === i ? () => cardEl(posOf(i)) : null}
              exitTo={(el) => {
                // Taş atma alanından yalnızca biri alınca gider; alan rakipse onun kartına uçar.
                const l = lastRef.current;
                return l?.type === 'draw' && l.from === 'discard' && l.seat !== me ? offset(cardEl(posOf(l.seat)), el) : null;
              }}
              playing={playing}
              mine={i === me} canDrop={canDiscard || (canDraw && !!drag?.source)} takeable={canDraw && i === g.takeFrom}
              prevPile={i === g.takeFrom}
              lifting={drag?.source === 'discard' && i === g.takeFrom}
              onDraw={() => draw('discard')}
              onBlockedDraw={() => warnBlocked('draw')}
              onKeyboardDrop={sel !== null && canDiscard ? () => play(sel, false) : null} />
          ))}
          <Center deckRef={deckRef} g={g} okey={okey} playing={playing} canDraw={canDraw} canDiscard={canDiscard} dragging={drag?.id != null}
            liftingDeck={drag?.source === 'deck'} onDraw={() => draw('deck')} onBlockedDraw={() => warnBlocked('draw')}
            onKeyboardDrop={sel !== null && canDiscard ? () => play(sel, true) : null} />
          <AnimatePresence>{s.phase !== 'playing' && g.result && <Result key={`r${s.handNo}`} s={s} okey={okey} delay={fx ? FX_TOTAL : 0} />}</AnimatePresence>
        </div>

        <div className="status" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={status} className={`status-text${myTurn ? ' mine' : ''}`}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
              {status}
            </motion.span>
          </AnimatePresence>
          {myTurn && secondsLeft != null && <span className={`count${secondsLeft <= 5 ? ' urgent' : ''}`}>{secondsLeft} sn</span>}
        </div>
        <LastAction s={s} okey={okey} />

        <div className="rack-row">
          <div className="rack-actions">
            <button className="round-btn" type="button" onClick={() => arrange('seri')} aria-label="Seri diz: perleri yan yana getir">
              <span className="round-title">SERİ</span>
              <span className="round-icon" aria-hidden="true"><i>1</i><i>2</i><i>3</i></span>
            </button>
            <button className="round-btn" type="button" onClick={() => arrange('cift')} aria-label="Çift diz: aynı taşları yan yana getir">
              <span className="round-title">ÇİFT</span>
              <span className="round-icon" aria-hidden="true"><i>2</i><i>2</i></span>
            </button>
          </div>
          <div className={`rack-wrap${playing && meAway ? ' away' : ''}`}>
            <div ref={rackRef} className={`rack${drag?.source && canDraw ? ' receiving' : ''}`} role="group" aria-label="Istakan" inert={playing && meAway ? true : undefined}>
              {slots.map((t, i) => (
                <Slot key={i} i={i} focusable={sel !== null} onClick={() => { if (sel !== null) { clearBad(); saveLayout(dropAt(layout, sel, i, isPer)); setSelected(null); } }}>
                  {t && (
                    <RackTile key={`${s.handNo}-${t.id}`} tile={t} okey={okey} handNo={s.handNo} selected={sel === t.id} hidden={drag?.id === t.id}
                      bad={badTiles.has(t.id)}
                      instant={dropped === t.id} arrived={arrivedId === t.id}
                      dealDelay={dealing ? DEAL_START + order.indexOf(t.id) * DEAL_STEP : null} deckRef={deckRef}
                      onClick={() => setSelected(sel === t.id ? null : t.id)}
                      flip={flipOf(t.id)} onFlip={() => nextFlip(t.id)}
                      onMenu={(e) => openMenu(t, e)} />
                  )}
                </Slot>
              ))}
            </div>
            <AnimatePresence>
              {playing && meAway && (
                <motion.div className="away-overlay" role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <div className="away-bar">
                    <span>Yerine bot oynuyor</span>
                    <button type="button" className="bubble-btn small teal" onClick={() => send({ t: 'back' })}>Geri dön</button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <AnimatePresence>
          {g.canShow && (
            <motion.div className="extra" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}>
              <button className="bubble-btn teal" type="button" onClick={() => send({ t: 'show' })}>Göstergeyi göster</button>
            </motion.div>
          )}
        </AnimatePresence>
        </div>
      </main>
      <DragOverlay dropAnimation={null}>{overlay}</DragOverlay>
      <AnimatePresence>
        {menu && (
          <TileMenu key={menu.tile.id} menu={menu} okey={okey} hand={s.hand} g={g} canDiscard={canDiscard} myTurn={myTurn}
            onClose={() => { menu.opener?.focus(); setMenu(null); }}
            onAct={(act) => {
              setMenu(null);
              if (act === 'taunt') send({ t: 'taunt', tileId: menu.tile.id });
              else if (act === 'show') send({ t: 'show' });
              else play(menu.tile.id, act === 'finish');
            }} />
        )}
      </AnimatePresence>
      {fx && <FinishFx key={fx.seq} fx={fx} okey={okey} feltRef={feltRef} rackRef={rackRef} fromMe={fx.seat === me} fromPos={posOf(fx.seat)} />}
    </DndContext>
  );
}

function Slot({ i, children, focusable, onClick }) {
  const { setNodeRef, isOver } = useDroppable({ id: `slot-${i}` });
  return (
    <div ref={setNodeRef} className={`slot${isOver ? ' over' : ''}`}>
      {children ?? (
        <button type="button" className="slot-empty" tabIndex={focusable ? 0 : -1}
          aria-label={`Boş yer, ${i < COLS ? 'üst' : 'alt'} sıra ${(i % COLS) + 1}`} onClick={onClick} />
      )}
    </div>
  );
}

function RackTile({ tile, okey, handNo, selected, hidden, bad, instant, arrived, dealDelay, deckRef, flip, onFlip, onClick, onMenu }) {
  const { attributes, listeners, setNodeRef } = useDraggable({ id: `t-${tile.id}`, data: { id: tile.id } });
  // Her taş kimliğiyle çizilir ki yer değiştirince eski yerinden kayarak gitsin. Yalnızca elle bırakıldığı
  // ya da çekildiği anda (instant/arrived) kayma süresi 0: bulunduğu yerde belirir, geri uçmaz.
  const [initial] = useState(arrived && !instant ? { opacity: 0, scale: 0.6 } : false);
  const [dealt] = useState(dealDelay);
  const wrap = useRef(null);
  const isOkey = isJoker(tile, okey);
  const press = useRef(null); // dokunmatikte uzun basma
  const held = useRef(false);

  // Dağıtım: taş ortadaki destenin üstünden kalkıp ıstakadaki yerine uçar, sırası gelince.
  useLayoutEffect(() => {
    if (dealt == null) return;
    const el = wrap.current;
    el.style.opacity = '0'; // sırası gelene kadar görünmez (boyamadan önce)
    let deck = deckRef.current?.getBoundingClientRect();
    if (deck) {
      // Bitişte dağılan deste henüz yerine dönerken ölçülebilir: kaydırmayı çıkarıp asıl yerini al.
      const m = new DOMMatrix(getComputedStyle(deckRef.current).transform);
      deck = { left: deck.left - m.m41, top: deck.top - m.m42, width: deck.width, height: deck.height };
    }
    const me = el.getBoundingClientRect();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctrl = !deck || reduce
      ? animate(el, { opacity: [0, 1] }, { delay: dealt, duration: 0.2 })
      : animate(el, {
        x: [deck.left + deck.width / 2 - (me.left + me.width / 2), 0],
        y: [deck.top + deck.height / 2 - (me.top + me.height / 2), 0],
        scale: [0.85, 1], rotate: [-12, 0], opacity: [1, 1],
      }, { delay: dealt, duration: 0.42, ease: [0.22, 0.9, 0.3, 1] });
    const t = setTimeout(sfx.deal, (dealt + 0.38) * 1000);
    return () => { clearTimeout(t); ctrl.stop(); el.style.opacity = ''; el.style.transform = ''; };
  }, [dealt, deckRef]);

  return (
    <div ref={wrap} className="tile-wrap">
      <motion.button
        ref={setNodeRef}
        {...listeners}
        {...attributes}
        layoutId={`tile-${handNo}-${tile.id}`}
        initial={initial}
        animate={{ opacity: hidden ? 0 : 1, y: selected ? -10 : 0, scale: 1, ...(isOkey ? flipValues(flip) : {}) }}
        transition={hidden ? { duration: 0 } : { ...SPRING, rotateY: FLIP_TRANSITION, rotate: FLIP_TRANSITION, layout: instant || arrived ? { duration: 0 } : SPRING }}
        type="button"
        className={`tile${selected ? ' selected' : ''}${bad ? ' bad-meld' : ''}${isOkey ? ' flippable' : ''}`}
        aria-pressed={selected}
        aria-label={tileLabel(tile, okey)}
        onClick={(e) => { if (held.current) held.current = false; else if (isOkey && e.detail > 0) onFlip(); else onClick(); }}
        onContextMenu={(e) => { e.preventDefault(); onMenu(e); }}
        onPointerDown={(e) => {
          listeners?.onPointerDown?.(e);
          held.current = false;
          if (e.pointerType !== 'touch') return;
          // iPhone uzun basmada contextmenu göndermez: menüyü kendimiz açarız.
          const at = { currentTarget: e.currentTarget, clientX: e.clientX, clientY: e.clientY };
          clearTimeout(press.current?.timer);
          press.current = { ...at, timer: setTimeout(() => { held.current = true; onMenu(at); }, 500) };
        }}
        onPointerMove={(e) => { const p = press.current; if (p && Math.hypot(e.clientX - p.clientX, e.clientY - p.clientY) > 5) clearTimeout(p.timer); }}
        onPointerUp={() => clearTimeout(press.current?.timer)}
        onPointerCancel={() => clearTimeout(press.current?.timer)}
      >
        <TileFace tile={tile} okey={okey} />
        {isOkey && <TileBack />}
      </motion.button>
    </div>
  );
}

// Oyun durdurulunca masanın üstüne gelen perde: kim durdurdu, ne zaman kendiliğinden sürecek, devam düğmesi.
function PauseVeil({ s }) {
  const p = s.paused;
  const left = useCountdown(p.remainingMs, p.by);
  const btn = useRef(null);
  useEffect(() => { btn.current?.focus(); }, [p.canResume]);
  const who = p.by === s.you ? 'Oyunu sen durdurdun.' : `${s.seats[p.by]?.name} oyunu durdurdu.`;
  const mmss = left == null ? '' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return createPortal(
    <motion.div className="pause-veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
      <motion.section className="dialog" role="status" aria-live="polite"
        initial={{ opacity: 0, scale: 0.85, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }} transition={SPRING}>
        <h2>Oyun durduruldu</h2>
        <p>{who} Herkes bekliyor; süreler işlemiyor.</p>
        <p className="pause-clock">Kendiliğinden devam: <b>{mmss}</b></p>
        {p.canResume
          ? <button ref={btn} className="bubble-btn big wide" type="button" onClick={() => send({ t: 'resume' })}>Devam et</button>
          : <p className="hint">Oyunu yalnızca durduran devam ettirebilir.</p>}
      </motion.section>
    </motion.div>,
    document.body,
  );
}

// Istakadaki taşa sağ tıklayınca açılan menü. Okeyde "Kışkırt" da var.
function TileMenu({ menu, okey, hand, g, canDiscard, myTurn, onClose, onAct }) {
  const { tile } = menu;
  const ref = useRef(null);
  const rest = hand.filter((t) => t.id !== tile.id);
  const wins = canDiscard && hand.length === 15 && !!winType(rest, okey);
  const isOkey = isJoker(tile, okey);
  const isGosterge = !tile.fake && tile.c === g.gosterge.c && tile.n === g.gosterge.n;
  const wait = myTurn ? 'Önce taş çek' : 'Sıran gelince';
  const items = [
    isOkey && { act: 'taunt', label: 'Kışkırt', note: 'Okeyini göster, masaya laf at' },
    { act: 'discard', label: 'Bu taşı at', disabled: !canDiscard, note: canDiscard ? null : wait },
    { act: 'finish', label: 'Bu taşla bit', disabled: !wins, note: wins ? (isOkey ? 'Okey atarak bitir' : null) : canDiscard ? 'Elin bu taşla bitmiyor' : wait },
    isGosterge && g.canShow && { act: 'show', label: 'Göstergeyi göster', note: 'Diğerleri 1 puan kaybeder' },
  ].filter(Boolean);

  useLayoutEffect(() => {
    const el = ref.current;
    // Ekrandan taşmasın: sağa/aşağı sığmıyorsa sola/yukarı aç.
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(menu.x, innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, menu.y + h + 8 > innerHeight ? menu.y - h - 6 : menu.y + 6)}px`;
    (el.querySelector('[role=menuitem]:not([aria-disabled=true])') ?? el).focus(); // hepsi pasifse menünün kendisi
  }, [menu]);
  useEffect(() => {
    const away = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    addEventListener('pointerdown', away, true);
    addEventListener('resize', onClose);
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('resize', onClose); };
  }, [onClose]);

  const onKey = (e) => {
    const list = [...ref.current.querySelectorAll('[role=menuitem]:not([aria-disabled=true])')];
    const at = list.indexOf(document.activeElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(at + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(at - 1 + list.length) % list.length]?.focus(); }
  };

  return createPortal(
    <motion.div ref={ref} className="tile-menu" role="menu" tabIndex={-1} aria-label={tileLabel(tile, okey)} onKeyDown={onKey}
      onContextMenu={(e) => e.preventDefault()}
      initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.12 }}>
      <div className="tile-menu-head">
        <div className="tile flat mini"><TileFace tile={tile} okey={okey} /></div>
        <span>{tileLabel(tile, okey)}</span>
      </div>
      {items.map((it) => (
        <button key={it.act} type="button" role="menuitem" className={`tile-menu-item${it.act === 'taunt' ? ' hot' : ''}`}
          aria-disabled={it.disabled || undefined} onClick={() => !it.disabled && onAct(it.act)}>
          <span>{it.label}</span>
          {it.note && <small>{it.note}</small>}
        </button>
      ))}
    </motion.div>,
    document.body,
  );
}

const TAUNT_ORIGIN = { bottom: '50% 100%', top: '50% 0%', left: '30px 100%', right: 'calc(100% - 30px) 100%' };

// Rakibin ıstakası arkadan görünür: yalnızca ahşap sırtı, taş görünmez.
const OppRack = () => <span className="opp-rack" aria-hidden="true" />;

function PlayerCard({ seat, idx, pos, active, you, partner, taunt, okey, remainingMs, total, resetKey }) {
  const frac = remainingMs != null && total > 0 ? remainingMs / (total * 1000) : null;
  const statusTag = seat.bot ? 'Bot' : seat.away ? 'Uzakta' : seat.takeover ? 'Bot oynuyor' : !seat.connected ? 'Bağlantı yok' : null;
  return (
    <motion.div className={`player player-${pos}${active ? ' active' : ''}${you ? ' you' : ''}`}
      initial={{ opacity: 0, scale: 0.88 }} animate={{ opacity: 1, scale: active ? 1.03 : 1 }} transition={SOFT}>
      <AnimatePresence>
        {taunt && (
          // Balon kuyruğunun ucundan açılır; taş dönerek oturur, ardından yazı gelir; giderken hafifçe kayıp söner.
          <motion.div key={taunt.seq} className={`taunt taunt-${pos}`} role="status"
            style={{ transformOrigin: TAUNT_ORIGIN[pos] }}
            initial={{ opacity: 0, scale: 0.35, y: pos === 'top' ? -12 : 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: pos === 'top' ? 8 : -8, transition: { duration: 0.32, ease: [0.4, 0, 0.2, 1] } }}
            transition={{ type: 'spring', stiffness: 260, damping: 21, mass: 0.9 }}>
            {taunt.tile && (
              <motion.div className="tile flat mini" initial={{ rotate: -35, scale: 0.4 }} animate={{ rotate: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 300, damping: 13, delay: 0.06 }}>
                <TileFace tile={taunt.tile} okey={okey} />
              </motion.div>
            )}
            <motion.span initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.28, delay: 0.14, ease: [0.2, 0.8, 0.3, 1] }}>
              {taunt.text}
            </motion.span>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="player-card">
        <div className="player-row">
          <Avatar name={seat.name} seat={idx} pic={seat.pic} />
          <div className="player-info">
            <span className="player-name">{seat.name}</span>
            {(partner || statusTag || seat.isHost) && (
              <div className="player-meta">
                {seat.isHost && <span className="chip host-chip">Kurucu</span>}
                {partner && <span className="partner-tag">Eşin</span>}
                {statusTag && <span className="chip">{statusTag}</span>}
              </div>
            )}
          </div>
          <motion.span key={seat.points} className="score" initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={SPRING}>
            <small>PUAN</small><b>{seat.points}</b>
          </motion.span>
        </div>
        <span className="bar" aria-hidden="true">
          {active && frac != null && (
            <motion.span key={resetKey} className="bar-fill" initial={{ scaleX: frac }} animate={{ scaleX: 0 }}
              transition={{ duration: remainingMs / 1000, ease: 'linear' }} />
          )}
          {active && frac == null && <span className="bar-fill full" />}
        </span>
      </div>
      {!you && <OppRack />}
    </motion.div>
  );
}

// Atılan taş. Kendi attığın taş ıstakadan (ortak layoutId ile) gelir; rakibinki onun kartından uçar.
// Biri alınca, alan rakipse taş onun kartına gider (exitTo o anda hesaplanır).
function PileTile({ tile, okey, handNo, lifting, flyFrom, exitTo }) {
  const inner = useRef(null);
  const [from] = useState(() => flyFrom); // fonksiyon: useState onu başlatıcı sanmasın
  useLayoutEffect(() => {
    if (!from || reduceMotion()) return;
    const d = offset(from(), inner.current);
    if (!d) return;
    const c = animate(inner.current, { x: [d.x, 0], y: [d.y, 0], scale: [0.6, 1], rotate: [(Math.random() - 0.5) * 60, 0] },
      { duration: 0.5, ease: [0.2, 0.8, 0.3, 1] });
    return () => c.stop();
  }, [from]);
  return (
    <motion.div className="pile-top" layoutId={`tile-${handNo}-${tile.id}`}
      initial={from ? false : { opacity: 0, scale: 0.85 }}
      animate={{ opacity: lifting ? 0 : 1, scale: 1 }}
      custom={exitTo}
      variants={{
        gone: (to) => {
          const d = to && !reduceMotion() ? to(inner.current) : null;
          return d ? { x: -d.x, y: -d.y, scale: 0.55, opacity: 0, transition: { duration: 0.5, ease: [0.4, 0, 0.2, 1] } } : { opacity: 0, scale: 0.85 };
        },
      }}
      exit="gone"
      transition={lifting ? { duration: 0 } : SPRING}>
      <div ref={inner} className={`tile flat${isJoker(tile, okey) ? ' okey-glow' : ''}`}><TileFace tile={tile} okey={okey} /></div>
    </motion.div>
  );
}

function Pile({ seat, pos, okey, handNo, playing, mine, canDrop, takeable, prevPile, lifting, flyFrom, exitTo, onDraw, onBlockedDraw, onKeyboardDrop }) {
  const drop = useDroppable({ id: mine ? 'discard' : `pile-${pos}`, disabled: !mine || !playing });
  const dragSrc = useDraggable({ id: `src-pile-${pos}`, data: { source: 'discard' }, disabled: !takeable });
  const top = seat.discards.at(-1);
  const glow = (mine && canDrop) || takeable;
  const cls = `pile pile-${pos}${glow ? ' glow' : ''}${drop.isOver && canDrop ? ' over' : ''}${takeable ? ' takeable' : ''}`;
  const label = top ? tileLabel(top, okey) : 'boş';
  const topTile = top && (
    <AnimatePresence initial={false}>
      <PileTile key={top.id} tile={top} okey={okey} handNo={handNo} lifting={lifting} flyFrom={flyFrom} exitTo={exitTo} />
    </AnimatePresence>
  );
  const under = seat.discards.length > 1 && <span className="pile-under" />;

  if (takeable) {
    // Fareyle sürüklenir; klavyede Enter/Boşluk ile alınır.
    return (
      <button ref={dragSrc.setNodeRef} {...dragSrc.listeners} {...dragSrc.attributes} type="button" className={cls}
        onClick={(e) => { if (e.detail === 0) onDraw(); }} aria-label={`Senden önceki oyuncunun attığı taş: ${label}. Almak için ıstakana sürükle.`}>
        {under}{topTile}
      </button>
    );
  }
  if (mine && onKeyboardDrop) {
    return (
      <button ref={drop.setNodeRef} type="button" className={cls} onClick={onKeyboardDrop} aria-label="Seçili taşı at">
        {under}{topTile}
        <span className="pile-hint">At</span>
      </button>
    );
  }
  return (
    <div ref={drop.setNodeRef} className={cls}
      onClick={prevPile && top && playing ? onBlockedDraw : undefined}
      aria-label={mine ? `Atma alanı, üstteki taş: ${label}` : `${seat.name} oyuncusunun attığı taş: ${label}`}>
      {under}{topTile}
      <AnimatePresence>
        {mine && canDrop && (
          <motion.span className="pile-hint" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }}>At</motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

function Center({ deckRef, g, okey, playing, canDraw, canDiscard, dragging, liftingDeck, onDraw, onBlockedDraw, onKeyboardDrop }) {
  const drop = useDroppable({ id: 'finish', disabled: !playing });
  const dragSrc = useDraggable({ id: 'src-deck', data: { source: 'deck' }, disabled: !canDraw });
  const Gost = onKeyboardDrop ? 'button' : 'div';
  const finishing = canDiscard && (dragging || onKeyboardDrop);
  return (
    <div className="center">
      <button ref={(el) => { dragSrc.setNodeRef(el); deckRef.current = el; }} {...dragSrc.listeners} {...dragSrc.attributes} type="button"
        className={`deck${canDraw ? ' glow' : ''}`} aria-disabled={!canDraw}
        onClick={(e) => {
          if (!canDraw) onBlockedDraw();
          else if (e.detail === 0) onDraw();
        }}
        aria-label={`Ortadaki taşlar, ${g.deckCount} taş kaldı.${canDraw ? ' Çekmek için ıstakana sürükle.' : ''}`}>
        <span className="tile back stack" aria-hidden="true" />
        <motion.span className="tile back" aria-hidden="true" animate={{ opacity: liftingDeck ? 0.4 : 1 }} />
        <motion.span key={g.deckCount} className="deck-count" initial={{ scale: 1.3 }} animate={{ scale: 1 }} transition={SPRING}>{g.deckCount}</motion.span>
      </button>
      <Gost ref={drop.setNodeRef} {...(onKeyboardDrop ? { type: 'button', onClick: onKeyboardDrop, 'aria-label': 'Seçili taşla eli bitir' } : {})}
        className={`gosterge${finishing ? ' finish' : ''}${drop.isOver && canDiscard ? ' over' : ''}`}>
        <div className="tile flat" aria-label={`Gösterge: ${tileLabel(g.gosterge, okey)}`}><TileFace tile={g.gosterge} /></div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={finishing ? 'b' : 'g'} className="center-label"
            initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}>
            {finishing ? 'Bitir' : 'Gösterge'}
          </motion.span>
        </AnimatePresence>
      </Gost>
    </div>
  );
}

function resultText(r, seats, team) {
  if (r.draw) return 'Ortada taş kalmadı, el berabere bitti. Puanlar değişmedi.';
  if (r.shownOut) return team ? 'Gösterge puanıyla bir takımın puanı sıfırlandı.' : 'Gösterge puanıyla bir oyuncunun puanı sıfırlandı.';
  const how = r.type === 'cift' ? (r.okeyAtti ? 'çifte gidip okey atarak ' : 'çifte giderek ') : r.okeyAtti ? 'okey atarak ' : '';
  return `${seats[r.winner].name} ${how}eli bitirdi! ${team ? 'Karşı takım' : 'Diğer oyuncular'} ${r.penalty} puan kaybetti.`;
}

// Sıralama: eşlide takım takım (eşler aynı puanı taşır), tekli oyunda kişi kişi.
function standings(s) {
  const rows = esli(s)
    ? TEAMS.map((t) => ({ name: t.map((i) => s.seats[i]?.name).filter(Boolean).join(' ve '), points: s.seats[t[0]]?.points ?? 0 }))
    : s.seats.filter(Boolean).map((p) => ({ name: p.name, points: p.points }));
  return rows.sort((a, b) => b.points - a.points);
}

// ---------------- Bitiş gösterisi ----------------
// Eli bitiren taş dönerek masanın ortasına çakılır; çarpmayla ıstaka ve bütün taşlar dağılır.
// Yeni el başlayınca dağılan parçalar yerlerine toplanır.
const FX_FLIGHT = 0.8;
const FX_TOTAL = 2.1;
const SCATTER = '.rack .tile-wrap, .pile .tile, .pile-under, .deck, .gosterge, .rack, .round-btn';
let scattered = [];

function scatterFrom(cx, cy) {
  scattered = [...document.querySelectorAll(SCATTER)];
  for (const el of scattered) {
    const r = el.getBoundingClientRect();
    let dx = r.left + r.width / 2 - cx;
    let dy = r.top + r.height / 2 - cy;
    const len = Math.hypot(dx, dy) || 1;
    const big = el.classList.contains('rack');
    const force = (big ? 160 : 380) + Math.random() * (big ? 120 : 520);
    dx = (dx / len) * force + (Math.random() - 0.5) * 160;
    dy = (dy / len) * force;
    animate(el, {
      x: [0, dx * 0.7, dx],
      y: [0, dy * 0.7 - 140 - Math.random() * 120, dy + 360], // önce savrulur, sonra düşer
      rotate: [0, (Math.random() - 0.5) * (big ? 50 : 900)],
      opacity: [1, 1, 0],
    }, { duration: big ? 1.4 : 1 + Math.random() * 0.5, delay: Math.min(0.25, len / 3000), ease: 'easeOut' });
  }
}

function reassemble() {
  for (const el of scattered) {
    if (el.isConnected) animate(el, { x: 0, y: 0, rotate: 0, opacity: 1 }, { type: 'spring', stiffness: 220, damping: 24 });
  }
  scattered = [];
}

function useFinishFx(s) {
  const last = s.game.last;
  const [mountSeq] = useState(last?.seq); // sayfaya bitişten sonra girildiyse gösteri oynamaz
  const [reduce] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const fx = last?.type === 'finish' && last.seq !== mountSeq && !reduce ? last : null;
  useEffect(() => { reassemble(); }, [s.handNo]);
  useEffect(() => () => { scattered = []; }, []);
  return fx;
}

function FinishFx({ fx, okey, feltRef, rackRef, fromMe, fromPos }) {
  const tileRef = useRef(null);
  const ringRef = useRef(null);
  const flashRef = useRef(null);
  const sparksRef = useRef(null);

  useLayoutEffect(() => {
    const felt = feltRef.current.getBoundingClientRect();
    const cx = felt.left + felt.width / 2;
    const cy = felt.top + felt.height / 2;
    const fromEl = fromMe ? rackRef.current : document.querySelector(`.player-${fromPos}`);
    const fr = fromEl.getBoundingClientRect();
    const sx = fr.left + fr.width / 2;
    const sy = fromMe ? fr.top + fr.height / 3 : fr.top + fr.height / 2;
    const tile = tileRef.current;
    const w = tile.offsetWidth, h = tile.offsetHeight;
    const timers = [];
    const ctrls = [];

    sfx.whoosh();
    // Kavis çizerek, hızlanarak ve dönerek ortaya.
    ctrls.push(animate(tile, {
      x: [sx - w / 2, (sx + cx) / 2 - w / 2, cx - w / 2],
      y: [sy - h / 2, Math.min(sy, cy) - 170 - h / 2, cy - h / 2],
      rotate: [0, 620, 1080],
      scale: [1, 2.6, 2.1],
    }, { duration: FX_FLIGHT, times: [0, 0.55, 1], ease: ['easeOut', 'easeIn'] }));

    timers.push(setTimeout(() => {
      sfx.slam();
      ctrls.push(animate(tile, { scale: [2.1, 2.9, 2.3] }, { duration: 0.35, ease: 'easeOut' }));
      for (const el of [ringRef.current, flashRef.current]) { el.style.left = `${cx}px`; el.style.top = `${cy}px`; }
      ctrls.push(animate(ringRef.current, { scale: [0.2, 7], opacity: [0.9, 0] }, { duration: 0.7, ease: 'easeOut' }));
      ctrls.push(animate(flashRef.current, { scale: [0.3, 4], opacity: [0.8, 0] }, { duration: 0.45, ease: 'easeOut' }));
      const root = document.getElementById('root');
      const shake = animate(root, {
        x: [0, -38, 34, -30, 26, -20, 15, -10, 6, -3, 0],
        y: [0, 24, -20, 18, -14, 10, -8, 5, -3, 1, 0],
        rotate: [0, -1.6, 1.4, -1.2, 1, -0.7, 0.5, -0.3, 0.15, 0, 0],
      }, { duration: 0.9, ease: 'easeOut' });
      // Kalıcı bir transform, sayfadaki sabit (fixed) öğeleri bozar: bitince temizle.
      shake.then(() => { root.style.transform = ''; });
      ctrls.push(shake);
      [...sparksRef.current.children].forEach((sp, i) => {
        const a = (i / sparksRef.current.children.length) * Math.PI * 2 + Math.random() * 0.4;
        const d = 120 + Math.random() * 160;
        ctrls.push(animate(sp, {
          x: [cx, cx + Math.cos(a) * d], y: [cy, cy + Math.sin(a) * d],
          scale: [1.2, 0], opacity: [1, 1, 0],
        }, { duration: 0.55 + Math.random() * 0.3, ease: 'easeOut' }));
      });
      scatterFrom(cx, cy);
      setTimeout(sfx.scatter, 60);
    }, FX_FLIGHT * 1000));

    // Sonuç ekranı gelirken ortadaki taş da çekilir.
    timers.push(setTimeout(() => {
      ctrls.push(animate(tile, { opacity: [1, 0], scale: [2.3, 3.2] }, { duration: 0.35 }));
    }, (FX_TOTAL - 0.25) * 1000));

    return () => { timers.forEach(clearTimeout); ctrls.forEach((c) => c.stop()); document.getElementById('root').style.transform = ''; };
  }, [feltRef, rackRef, fromMe, fromPos]);

  return createPortal(
    <div className="finish-fx" aria-hidden="true">
      <span ref={flashRef} className="fx-flash" />
      <span ref={ringRef} className="fx-ring" />
      <div ref={sparksRef}>{Array.from({ length: 14 }, (_, i) => <span key={i} className={`fx-spark s${i % 4}`} />)}</div>
      <div ref={tileRef} className="tile fx-tile"><TileFace tile={fx.tile} okey={okey} /></div>
    </div>,
    document.body,
  );
}

// Bitiren el, oyundaki ıstakanın küçük kopyasında: perler aralıklı, taşlar sırayla yerine iner.
function WinRack({ r, okey, delay }) {
  const { melds, rest } = (r.type === 'cift' ? findPairs : findMelds)(r.winHand, okey);
  const layout = placeGroups(melds, rest);
  const cells = Array.from({ length: SLOTS }, () => null);
  for (const t of r.winHand) cells[layout[t.id]] = t;
  let n = 0;
  return (
    <div className="mini-rack" aria-label={`Bitiren el: ${r.winHand.map((t) => tileLabel(t, okey)).join(', ')}`} role="img">
      {cells.map((t, i) => (
        <div key={i} className="mini-slot">
          {t && (
            <motion.div className="tile flat" initial={{ opacity: 0, y: -26, scale: 0.7 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ ...SPRING, delay: delay + 0.25 + n++ * 0.05 }}>
              <TileFace tile={t} okey={okey} />
            </motion.div>
          )}
        </div>
      ))}
    </div>
  );
}

function Result({ s, okey, delay = 0 }) {
  const r = s.game.result;
  const over = s.phase === 'gameOver';
  const ranking = standings(s);
  // Sonraki ele kalan süre sunucudan gelir; çubuk ilk göründüğü andaki değerle akar.
  const [barSec] = useState(() => Math.max(0.5, (s.nextInMs ?? 6000) / 1000 - delay));
  return createPortal(
    <motion.section className="result" role="status"
      initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ ...SPRING, delay }}>
      <h2>{over ? `${ranking[0].name} kazandı!` : 'El bitti'}</h2>
      <p>{resultText(r, s.seats, esli(s))}</p>
      {r.winHand && <WinRack r={r} okey={okey} delay={delay} />}
      {over ? (
        <>
          <ol className="ranking">{ranking.map((p) => <li key={p.name}><span>{p.name}</span><b>{p.points}</b></li>)}</ol>
          {s.isHost
            ? <button className="bubble-btn big" type="button" onClick={() => send({ t: 'start' })}>Yeni oyun başlat</button>
            : <p className="hint">Masayı kuranın yeni oyunu başlatması bekleniyor.</p>}
        </>
      ) : (
        <>
          <p className="hint">Sonraki el başlıyor…</p>
          <span className="next-bar" aria-hidden="true">
            <motion.span className="bar-fill" initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: barSec, delay, ease: 'linear' }} />
          </span>
        </>
      )}
    </motion.section>,
    document.body,
  );
}

function LastAction({ s, okey }) {
  const l = s.game.last;
  if (!l) return null;
  const who = l.seat === s.you ? 'Sen' : s.seats[l.seat]?.name;
  let text = '';
  if (l.type === 'discard') text = `${who}: ${tileLabel(l.tile, okey)} attı.`;
  else if (l.type === 'draw') text = `${who}: ${l.from === 'discard' ? 'atılan taşı aldı' : 'ortadan çekti'}.`;
  else if (l.type === 'show') text = `${who}: göstergeyi gösterdi, diğerleri 1 puan kaybetti.`;
  return <p className="sr-only" aria-live="polite">{text}</p>;
}
