import { useState } from 'react';

const RENK = ['sari', 'mavi', 'siyah', 'kirmizi'];
const COUNT = 18;
const rnd = (a, b) => a + Math.random() * (b - a);

// Ana sayfanın arka planında yavaşça düşen süs taşları. Yalnızca CSS animasyonu; ekran okuyucuya görünmez,
// "hareketi azalt" tercihinde gösterilmez.
export default function FallingTiles() {
  const [tiles] = useState(() =>
    Array.from({ length: COUNT }, (_, i) => {
      const depth = rnd(0.45, 1); // uzaktakiler küçük, soluk ve yavaş
      const dur = rnd(14, 26) / depth;
      return {
        i,
        n: Math.floor(rnd(1, 14)),
        c: RENK[i % 4],
        fake: i % 9 === 4,
        style: {
          '--x': `${(i / COUNT) * 100 + rnd(-3, 3)}vw`,
          '--s': depth.toFixed(2),
          '--o': (0.25 + depth * 0.6).toFixed(2),
          '--r0': `${rnd(-40, 40)}deg`,
          '--r1': `${rnd(-200, 200)}deg`,
          '--sway': `${rnd(-6, 6)}vw`,
          animationDuration: `${dur}s`,
          animationDelay: `${-rnd(0, dur)}s`,
          zIndex: Math.round(depth * 10),
        },
      };
    }),
  );
  return (
    <div className="falling" aria-hidden="true">
      {tiles.map((t) => (
        <span key={t.i} className="fall" style={t.style}>
          <span className={`fall-tile ${t.fake ? 'fake' : t.c}`}>{t.fake ? '★' : t.n}<i /></span>
        </span>
      ))}
    </div>
  );
}
