import { go } from './net.js';

const MADDELER = [
  ['Taşlar', 'Taşlar sanaldır. Ekrana ne kadar sert dokunursan dokun kırılmazlar, ama telefonun kırılabilir. O da bizim sorumluluğumuzda değil.'],
  ['Okey', 'Okey sana gelmediyse bu bir sistem hatası değil, kaderdir. Taşları sunucu karıştırır ve sunucunun kimseye torpili yoktur. Kendi annesine bile yoktur.'],
  ['Süre', 'Hamle süren dolarsa oyun senin yerine en işe yaramayan taşı atar. Çay koymaya gittiysen sonucuna katlanırsın.'],
  ['Bot', 'Masaya bot eklendiyse botun seni yenmesi kişisel bir mesele değildir. Bot seni tanımıyor. Tanısaydı belki acırdı.'],
  ['Gösterge', 'Göstergeyi göstermeyi unutursan masadaki herkes bunu yıllarca hatırlayabilir. Bu konuda yasal bir koruma sunamıyoruz.'],
  ['Masadan kalkmak', 'Kaybederken masadan kalkmak serbesttir. Kalkınca 15 saniye beklenir, sonra yerine bot oturur. Bot senden iyi oynarsa bunu da kimseye söylemeyiz.'],
  ['Kişisel veriler', 'Senden yalnızca takma ad isteriz. Takma adın tarayıcındaki bir çerezde durur, sunucuda oyun bitene kadar bellekte tutulur ve kaydedilmez. Profil fotoğrafı eklersen masadaki oyunculara gösterilir; sunucuda yalnızca geçici olarak bellekte tutulur, dosyaya yazılmaz. Oyun istatistiklerin yalnızca kendi tarayıcında durur. Yasal zorunluluk gereği sunucu, bağlantı kayıtlarını (IP adresi ve zaman) tutar. Takip çerezi, reklam ve analitik yoktur.'],
  ['Para', 'Bu oyunda para, jeton, çip ya da benzeri hiçbir şey yoktur. Kimse sana okey karşılığı bir şey satamaz. Satmaya çalışan biri varsa o kişi biz değiliz.'],
  ['Değişiklik', 'Bu şartları dilediğimiz zaman değiştirebiliriz. Muhtemelen değiştirmeyiz, çünkü yazarken yeterince eğlendik.'],
];

export default function Terms() {
  return (
    <main className="page terms">
      <a className="back-link" href="/" onClick={(e) => { e.preventDefault(); go('/'); }}>← Ana sayfaya dön</a>
      <article className="panel">
        <h1 className="panel-title">Kullanım Şartları</h1>
        <p className="panel-text">OKEY ULTRA PRO+'yı açarak aşağıdakileri okumuş, anlamış ve en azından bir kere gülümsemiş sayılırsın.</p>
        <ol className="terms-list">
          {MADDELER.map(([b, t]) => (
            <li key={b}><h2>{b}</h2><p>{t}</p></li>
          ))}
        </ol>
        <p className="hint">Son güncelleme: 19/12/2026</p>
      </article>
    </main>
  );
}
