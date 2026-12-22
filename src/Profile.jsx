import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNet, changeProfile } from './net.js';
import { getSavedName, cleanName, minutesLeft } from './prefs.js';
import { loadStats } from './stats.js';

// Oyuncu simgesi: fotoğraf varsa fotoğraf, yoksa adın baş harfi.
export const Face = ({ name, photo, className = '' }) => (
  <span className={`avatar ${className}`} aria-hidden="true">
    {photo ? <img src={photo} alt="" draggable={false} /> : name.slice(0, 1).toLocaleUpperCase('tr')}
  </span>
);

// Seçilen resmi ortadan kare kırpar, 128 piksele küçültür, base64 JPEG yapar.
async function toPhoto(file) {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 128, 128);
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128);
  for (const q of [0.8, 0.6, 0.4]) {
    const data = c.toDataURL('image/jpeg', q);
    if (data.length <= 16_000) return data; // sunucudaki sınırla aynı
  }
  throw new Error('fotoğraf küçültülemedi');
}

function Ring({ won, total, label }) {
  const p = total ? won / total : 0;
  return (
    <div className="ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="42" />
        {p > 0 && <circle className="ring-fill" cx="50" cy="50" r="42" pathLength="100" strokeDasharray={`${p * 100} 100`} />}
      </svg>
      <b>{total ? `%${Math.round(p * 100)}` : '-'}</b>
      <span>{label}</span>
      <small>{won} / {total} kazandın</small>
    </div>
  );
}

function Stats() {
  const [st] = useState(loadStats);
  if (!st.hands) return <p className="stats-empty">Henüz bitirdiğin el yok. İlk elin bitince istatistiklerin burada görünür.</p>;
  return (
    <>
      <div className="rings">
        <Ring won={st.handWins} total={st.hands} label="El" />
        <Ring won={st.gameWins} total={st.games} label="Oyun" />
      </div>
      <dl className="stats">
        <div><dt>Okey atarak bitirdiğin el</dt><dd>{st.okeyWins}</dd></div>
        <div><dt>Çifte giderek bitirdiğin el</dt><dd>{st.pairWins}</dd></div>
      </dl>
      <p className="hint">İstatistiklerin yalnızca bu tarayıcıda durur.</p>
    </>
  );
}

function ProfileSettings({ net, current }) {
  const [name, setName] = useState(current);
  const [touched, setTouched] = useState(false);
  const [fileError, setFileError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const file = useRef(null);
  const nameWait = minutesLeft('name');
  const photoWait = minutesLeft('photo');
  const clean = cleanName(name);
  const bad = touched && !clean;

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (!clean) return input.current.focus();
    changeProfile({ name: clean });
    setName(clean);
  };
  const pick = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) return setFileError('Fotoğraf en fazla 50 MB olabilir.');
    setFileError('');
    setBusy(true);
    try {
      changeProfile({ photo: await toPhoto(f) });
    } catch (err) {
      console.warn('OKEY-PRF-003', err);
      setFileError('Bu dosya açılamadı. JPG, PNG ya da WebP bir fotoğraf seç.');
    }
    setBusy(false);
  };
  const refused = net.error?.kod?.startsWith('OKEY-PRF') ? net.error.mesaj : '';
  return (
    <>
      <div className="photo-row">
        <Face name={current} photo={net.photo} className="big" />
        <div>
          <b>Profil fotoğrafı</b>
          <div className="photo-actions">
            <button type="button" className="bubble-btn small teal" disabled={busy || photoWait > 0} onClick={() => file.current.click()}>
              {busy ? 'Hazırlanıyor…' : 'Fotoğraf seç'}
            </button>
            {net.photo && <button type="button" className="bubble-btn small photo-clear" disabled={busy || photoWait > 0} onClick={() => changeProfile({ photo: '' })}>Kaldır</button>}
          </div>
          <input ref={file} type="file" accept="image/*" hidden onChange={pick} />
          <p className={fileError ? 'field-error' : 'hint'} role="status">
            {fileError || (photoWait ? `${photoWait} dakika sonra yeniden değiştirebilirsin.` : 'Masadaki herkes görür.')}
          </p>
        </div>
      </div>
      <form onSubmit={submit} noValidate>
        <label htmlFor="profil-ad">Kullanıcı adı</label>
        <div className="name-row">
          <input ref={input} id="profil-ad" className="bubble-input" value={name} minLength={2} maxLength={20} autoComplete="nickname"
            disabled={nameWait > 0} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)}
            aria-invalid={bad} aria-describedby="profil-ipucu" />
          <button className="bubble-btn small" type="submit" disabled={nameWait > 0 || clean === current}>Kaydet</button>
        </div>
        <p id="profil-ipucu" className={bad || refused ? 'field-error' : 'hint'} role="status">
          {refused || (bad ? 'Kullanıcı adı 2-20 karakter olmalı. Harf, rakam, boşluk, nokta, tire ve alt çizgi kullanabilirsin.'
            : nameWait ? `${nameWait} dakika sonra yeniden değiştirebilirsin.` : 'Adını ve fotoğrafını 10 dakikada bir değiştirebilirsin.')}
        </p>
      </form>
    </>
  );
}

const TABS = [['istatistik', 'İstatistikler'], ['ayar', 'Ayarlar']];

// Sağ üstteki profil. Odak tuzağı ve Esc, yerel <dialog>'dan gelir.
export default function ProfileButton() {
  const net = useNet();
  const [saved] = useState(getSavedName);
  const current = net.name ?? saved;
  const id = useId();
  const dlg = useRef(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('istatistik');
  const onTabKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = tab === 'ayar' ? 'istatistik' : 'ayar';
    setTab(next);
    document.getElementById(`${id}-${next}`).focus();
  };
  return (
    <>
      <button type="button" className="icon-btn profile-btn" onClick={() => { setOpen(true); dlg.current.showModal(); }} aria-label="Profil" title="Profil" aria-haspopup="dialog">
        {net.photo ? <img src={net.photo} alt="" draggable={false} /> : (
          <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="currentColor">
            <circle cx="12" cy="8" r="4.2" /><path d="M4 20.5a8 8 0 0 1 16 0z" />
          </svg>
        )}
      </button>
      {createPortal(
        <dialog ref={dlg} className="dialog profile" aria-labelledby={`${id}-ad`} onClose={() => setOpen(false)}
          onClick={(e) => { if (e.target === dlg.current) dlg.current.close(); }}>
          {open && (
            <div className="profile-in">
              <header className="profile-head">
                <Face name={current} photo={net.photo} />
                <h2 id={`${id}-ad`}>{current}</h2>
                <button type="button" className="profile-close" onClick={() => dlg.current.close()} aria-label="Kapat">
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </header>
              <div className="tabs" role="tablist" aria-label="Profil" onKeyDown={onTabKey}>
                {TABS.map(([t, label]) => (
                  <button key={t} id={`${id}-${t}`} type="button" role="tab" className="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)}>
                    {tab === t && <span className="tab-pill" />}<span className="tab-label">{label}</span>
                  </button>
                ))}
              </div>
              <div role="tabpanel" aria-labelledby={`${id}-${tab}`}>
                {tab === 'istatistik' ? <Stats /> : <ProfileSettings net={net} current={current} />}
              </div>
            </div>
          )}
        </dialog>,
        document.body,
      )}
    </>
  );
}
