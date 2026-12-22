import { useEffect, useState } from 'react';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import { useNet, enter, clearError, go } from './net.js';
import { getSavedName, saveName, cleanName } from './prefs.js';
import Table from './Table.jsx';
import Terms from './Terms.jsx';
import FallingTiles from './FallingTiles.jsx';
import ProfileButton from './Profile.jsx';

const SITE = 'OKEY ULTRA PRO+';

export default function App() {
  const net = useNet();
  const [, rerender] = useState(0);
  useEffect(() => {
    const f = () => rerender((x) => x + 1);
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, []);

  const path = location.pathname;
  const inviteCode = path.match(/^\/masa\/([A-Za-z0-9_-]{8})$/)?.[1];
  const screen = path === '/kullanim-sartlari' ? 'terms' : net.state ? 'table' : inviteCode ? 'join' : 'home';

  useEffect(() => {
    const titles = { table: 'Masa', join: 'Masaya Katıl', home: 'Ana Sayfa', terms: 'Kullanım Şartları' };
    document.title = `${titles[screen]} - ${SITE}`;
  }, [screen]);

  // Ekranlar arası yumuşak geçiş: giriş → bekleme salonu → masa.
  const view = screen === 'table' ? (net.state.phase === 'lobby' ? 'lobby' : 'game') : screen;
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {net.status === 'reconnecting' && (
          <motion.div className="banner" role="status" initial={{ y: -40 }} animate={{ y: 0 }} exit={{ y: -40 }}>
            Bağlantı koptu, yeniden bağlanılıyor…
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {screen !== 'table' && (
          <motion.div key="dusen" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
            <FallingTiles />
          </motion.div>
        )}
      </AnimatePresence>
      {screen !== 'table' && (net.name || getSavedName()) && <div className="profile-corner"><ProfileButton /></div>}
      <AnimatePresence mode="wait">
        <motion.div key={view} className="screen" initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -16, scale: 0.98 }} transition={{ type: 'spring', stiffness: 260, damping: 28 }}>
          {screen === 'terms' ? <Terms /> : screen === 'table' ? <Table net={net} /> : <Entry net={net} inviteCode={inviteCode} />}
        </motion.div>
      </AnimatePresence>
      <AnimatePresence>{net.error && <Toast key={net.error.at} error={net.error} />}</AnimatePresence>
    </MotionConfig>
  );
}

function Toast({ error }) {
  useEffect(() => {
    // Hata kodu kullanıcıya gösterilmez; geliştirici konsoldan görür.
    console.warn(error.kod, error.mesaj);
    const t = setTimeout(clearError, 5000);
    return () => clearTimeout(t);
  }, [error]);
  return (
    <motion.div className="toast" role="alert" initial={{ opacity: 0, y: 40, x: '-50%' }} animate={{ opacity: 1, y: 0, x: '-50%' }}
      exit={{ opacity: 0, y: 40, x: '-50%' }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
      <span>{error.mesaj}</span>
      <button type="button" className="toast-close" onClick={clearError} aria-label="Bildirimi kapat">×</button>
    </motion.div>
  );
}

function Brand() {
  return (
    <h1 className="brand">
      <span className="brand-tiles" aria-hidden="true">
        <span className="mini-tile kirmizi">7</span><span className="mini-tile mavi">8</span><span className="mini-tile sari">9</span>
      </span>
      <span>OKEY ULTRA PRO<span className="plus">+</span></span>
    </h1>
  );
}

function Entry({ net, inviteCode }) {
  const [saved] = useState(getSavedName);
  const known = net.name || saved; // ad yalnızca ilk girişte sorulur, sonra profilden değişir
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const clean = known || cleanName(name);
  const showError = touched && !clean;

  useEffect(() => { if (net.error || net.notFound) setBusy(false); }, [net.error, net.notFound]);
  useEffect(() => { if (net.notFound) console.warn(net.notFound.kod, net.notFound.mesaj); }, [net.notFound]);

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (!clean) return document.getElementById('takma-ad').focus();
    saveName(clean);
    setBusy(true);
    enter(clean, inviteCode ? { join: inviteCode } : { create: true });
  };

  if (inviteCode && net.notFound) {
    return (
      <main className="page entry">
        <Brand />
        <section className="panel">
          <h2 className="panel-title">Masaya girilemedi</h2>
          <p className="panel-text">{net.notFound.mesaj}</p>
          <a className="bubble-btn big" href="/" onClick={(e) => { e.preventDefault(); go('/'); }}>Yeni masa kur</a>
        </section>
      </main>
    );
  }

  return (
    <main className="page entry">
      <Brand />
      <p className="tagline">Arkadaşlarını linkle çağır, masayı kur, taşları diz.</p>
      <form className="panel" onSubmit={submit} noValidate>
        <h2 className="panel-title">{inviteCode ? 'Masaya davet edildin!' : 'Yeni masa kur'}</h2>
        {known ? <p className="panel-text">Masada <b>{known}</b> adıyla görüneceksin. Adını sağ üstteki profilinden değiştirebilirsin.</p> : <>
        <label htmlFor="takma-ad">Takma adın</label>
        <input
          id="takma-ad"
          className="bubble-input"
          value={name}
          maxLength={20}
          minLength={2}
          autoComplete="nickname"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setTouched(true)}
          aria-invalid={showError}
          aria-describedby="takma-ad-ipucu"
        />
        <p id="takma-ad-ipucu" className={showError ? 'field-error' : 'hint'}>
          {showError ? 'Takma ad 2-20 karakter olmalı. Harf, rakam, boşluk, nokta, tire ve alt çizgi kullanabilirsin.' : inviteCode ? 'Masadaki herkes bu adı görür.' : 'Masadaki herkes bu adı görür. Süre gibi ayarları masayı kurduktan sonra Oda Ayarları\'ndan seçersin.'}
        </p>
        </>}

        <button className="bubble-btn big" type="submit" disabled={busy}>
          {busy ? 'Bağlanılıyor…' : inviteCode ? 'Masaya otur' : 'Masa kur'}
        </button>
      </form>
      {!inviteCode && (
        <footer className="foot">
          <a href="/kullanim-sartlari" onClick={(e) => { e.preventDefault(); go('/kullanim-sartlari'); }}>Kullanım şartları</a>
        </footer>
      )}
    </main>
  );
}
