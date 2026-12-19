# Sunucuya ayrı bir uygulama ekleme: `ek-uygulama.hayekas.com` (diğer ajan için teknik bilgi)

Bu belge, `hayekas.com` sunucusuna **ana siteden tamamen bağımsız** bir uygulama kuracak ajan içindir.
Uygulama kendi alt alan adında çalışır, kendi React arayüzü, kendi HTTP API'si ve kendi WebSocket'i vardır.
Ana sitenin koduna, API'sine (`api.hayekas.com`) ve WebSocket'ine (`ws.hayekas.com`) dokunulmaz, onlar kullanılmaz.

## 1. Sunucu

| | |
|---|---|
| Sağlayıcı | Ekiphost, Türkiye |
| Adres | `146.103.26.107`, SSH `root` (anahtarla) |
| İşletim sistemi | Ubuntu 24.04 |
| Kaynak | 12 GB RAM, 135 GB disk (%3 dolu) |
| Node | 24.x, npm 11.x (sistemde kurulu) |
| Veritabanı | PostgreSQL 17, yalnızca `127.0.0.1:5432` |
| Ters vekil | Caddy 2.11 — HTTPS sertifikalarını kendisi alır ve yeniler (Let's Encrypt) |
| DNS | Cloudflare, gri bulut (vekil yok). Kayıtları kullanıcı yönetir |

Mevcut düzen ve yeni parça:

```
                ┌─ hayekas.com, www, ws      → 127.0.0.1:8080  (ana site + WebSocket, hayekas.service)   ← dokunma
istek → Caddy ──┼─ api.hayekas.com           → php-fpm (Laravel)                                          ← dokunma
  (TLS)         └─ ek-uygulama.hayekas.com   → /srv/ek-uygulama/app/dist   (React derlemesi, statik)
                                               /api/*, /ws → 127.0.0.1:8090 (ek uygulamanın Node sunucusu)
```

**Dolu portlar:** 22 (SSH), 80/443 (Caddy), 2019 (Caddy yönetimi), 5432 (PostgreSQL), 8080 (ana site),
8081 (ana site önizlemesi), 9090 (systemd soketi). Ek uygulama **8090** kullanır (doluysa başka bir boş port).

Ana uygulama `/srv/hayekas` altında, `hayekas` kullanıcısıyla çalışır. **O klasöre dosya koyma, oradaki hiçbir şeyi değiştirme.**

## 2. Projedeki ayarlar

- Arayüz kökte çalışır: Vite `base` ve React Router `basename` gerekmez.
- Arayüz API'ye **göreli adresle** gider: `fetch("/api/...")`. WebSocket: `` new WebSocket(`wss://${location.host}/ws`) ``.
  Aynı köken olduğu için CORS gerekmez.
- Node sunucusu yalnızca `127.0.0.1:8090`'da dinler (`0.0.0.0` değil). HTTP API `/api/...` altında, WebSocket `/ws` yolunda.
  Statik dosyaları Node vermez, Caddy verir.
- WebSocket bağlantısında `Origin` başlığını denetle: yalnızca `https://ek-uygulama.hayekas.com` kabul edilsin.
- **Gizli bilgi URL'ye konmaz.** Caddy her isteğin adresini (sorgu dizesi dahil) trafik kaydına yazar. Oturum anahtarı,
  belirteç gibi değerler WebSocket adresinde `?token=` olarak değil, bağlantı kurulduktan sonra ilk mesajda ya da çerezde gönderilir.
- Ayarlar ortam değişkeninden okunur (`/srv/ek-uygulama/.env`). Koda anahtar gömülmez; `.env.example` boş değerlerle tutulur.
- `index.html`: Türkçe `<title>` ve `<meta name="description">`. Dizine girmesin isteniyorsa `<meta name="robots" content="noindex">`.

### 2.1 Uyulması zorunlu kurallar (ana projenin `AGENTS.md` §4.3 ve §4.6.15'i)

- **Veriler Türkiye'de kalır, üçüncü taraf istek yok:** CDN'den betik, Google Fonts, harici görsel, iframe, analitik,
  hata izleme, yurt dışı API yok. Fontlar pakete gömülür (ör. `@fontsource`). Sebep: KVKK yurt dışı aktarım yükü ve aşağıdaki CSP.
- **Takip çerezi / analitik depolama yok.** Yalnızca zorunlu çerez ve kayıt.
- **Herkese açık çıktıda açıklama satırı yok:** `dist/` içindeki HTML'de `<!-- -->`, `robots.txt`'te `#`, API'nin düz metin
  yanıtlarında açıklama olmaz. Kaynak koddaki açıklamaları derleme zaten siler.
- **Satır içi betik yok:** `index.html` içinde `<script>…</script>` gövdesi bırakma; CSP engeller.
  Vite'ın ürettiği `<script type="module" src="…">` sorun değildir.
- Kullanıcıya görünen metinler Türkçe. Mobilde (375 px) yatay taşma olmamalı, hareket azaltma tercihine uyulmalı.
- Kişisel veri işleniyorsa ana sitenin KVKK / Gizlilik metinleri bunu kapsamaz; kullanıcıya bildir.

## 3. Kurulum (bir kez, sunucuda `root`)

### 3.1 DNS (kullanıcı yapar)

Cloudflare → `hayekas.com` → DNS: **A** kaydı, ad `ek-uygulama`, değer `146.103.26.107`, **DNS only (gri bulut)**.
Kontrol: `dig +short ek-uygulama.hayekas.com` → `146.103.26.107`. Bu olmadan Caddy sertifika alamaz.

### 3.2 Kullanıcı ve klasör

```bash
useradd --system --create-home --home-dir /srv/ek-uygulama --shell /usr/sbin/nologin ek-uygulama
chmod 755 /srv/ek-uygulama
```

Caddy (`caddy` kullanıcısı) `dist/`'i okuyabilmeli; `/srv/ek-uygulama/app` ve `dist` `755`, `.env` `640` olmalı.

### 3.3 Veritabanı (gerekiyorsa, kullanıcı onayıyla)

Ana `hayekas` veritabanı **kullanılmaz**. Aynı PostgreSQL'de ayrı veritabanı ve kullanıcı:

```bash
runuser -u postgres -- psql -c "create role ek_uygulama login password '<güçlü şifre>'"
runuser -u postgres -- psql -c "create database ek_uygulama owner ek_uygulama"
```

Bağlantı adresi `.env`'e yazılır (`DATABASE_URL=postgres://ek_uygulama:<şifre>@127.0.0.1:5432/ek_uygulama`).
Şifre sohbete, belgeye, günlüğe yazılmaz.

### 3.4 systemd servisi

`/etc/systemd/system/ek-uygulama.service`:

```ini
[Unit]
Description=ek-uygulama
After=network.target postgresql.service

[Service]
User=ek-uygulama
WorkingDirectory=/srv/ek-uygulama/app
EnvironmentFile=/srv/ek-uygulama/.env
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=8090
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now ek-uygulama
```

`npm start` projenin üretim sunucusunu başlatmalı (ör. `node dist-server/index.js`); komutu projeye göre düzelt.

### 3.5 Caddy

`/etc/caddy/Caddyfile`'ın **sonuna** yeni bir blok eklenir. Mevcut bloklar ve `(trafik)` kayıt ayarı değişmez:

```caddy
ek-uygulama.hayekas.com {
	import trafik
	encode gzip
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Frame-Options DENY
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
		Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' wss://ek-uygulama.hayekas.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
	}

	@arka path /api/* /ws
	handle @arka {
		reverse_proxy 127.0.0.1:8090
	}

	handle {
		root * /srv/ek-uygulama/app/dist
		header Cache-Control "public, max-age=0, must-revalidate"
		@varlik path /assets/*
		header @varlik Cache-Control "public, max-age=31536000, immutable"
		try_files {path} /index.html
		file_server
	}
}
```

Notlar:
- `reverse_proxy` WebSocket yükseltmesini kendiliğinden geçirir; ek ayar gerekmez.
- Güvenlik başlıkları ana siteninkilerle aynıdır (`server/gateway.ts` → `SECURITY_HEADERS`, `cspFor`).
- `try_files … /index.html`: tarayıcı içi yönlendirmede sayfa yenilenince 404 yerine uygulama açılır.
- `dist` klasörünün yeri projeye göre değişebilir; `root` satırını ona göre düzelt.

Uygulama adımları:

```bash
cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.ek-uygulama-oncesi
nano /etc/caddy/Caddyfile
caddy fmt --overwrite /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
chown caddy:caddy /var/log/caddy/access.log
systemctl reload caddy
```

**Dikkat:** `caddy validate` root olarak çalışınca `/var/log/caddy/access.log`'u `root` sahipli oluşturabilir; ardından
`reload` "permission denied" ile düşer. Bu yüzden validate'ten sonra `chown` satırı vardır. Reload başarısız olursa Caddy eski
yapılandırmayla çalışmaya devam eder; ana site kapanmaz. Geri almak için yedek dosyayı geri kopyalayıp `systemctl reload caddy`.

## 4. Güncelleme (her yayında)

Ana projedeki yöntemin aynısı: kaynak kod `tar` ile gider, sunucuda uygulamanın kendi kullanıcısıyla derlenir.

```bash
# yerelde, projenin kökünde (git deposuysa): node_modules, dist, .env gitmez
git ls-files -co --exclude-standard -z | tar --null -T - -cz | ssh root@146.103.26.107 'mkdir -p /srv/ek-uygulama/app && tar -xz -C /srv/ek-uygulama/app && chown -R ek-uygulama:ek-uygulama /srv/ek-uygulama/app'
ssh root@146.103.26.107 'runuser -u ek-uygulama -- env HOME=/srv/ek-uygulama bash -c "cd /srv/ek-uygulama/app && npm ci && npm run build" && systemctl restart ek-uygulama'
```

- `.env` sunucuda bir kez elle oluşturulur (`chown ek-uygulama:ek-uygulama`, `chmod 640`), yüklemeyle gitmez.
- Silinen dosyalar `tar` ile sunucudan silinmez; gerekirse `dist/` derlemeden önce temizlenir.
- Derleme sırasında arayüz birkaç saniye eski/yeni karışık görünebilir; sorun olursa `dist` ayrı klasörde derlenip `mv` ile değiştirilir.

## 5. Doğrulama

```bash
systemctl status ek-uygulama --no-pager
curl -sI https://ek-uygulama.hayekas.com/              # 200, content-security-policy başlığı var
curl -sI https://ek-uygulama.hayekas.com/alt/sayfa     # 200 (index.html)
curl -s  https://ek-uygulama.hayekas.com/api/<bir-uç>  # API yanıtı
curl -sI https://hayekas.com/                          # ana site hâlâ 200
journalctl -u ek-uygulama -n 50 --no-pager             # hata kaydı
```

Tarayıcıda: konsolda CSP hatası olmamalı (olursa sebep çoğunlukla satır içi betik ya da dış kaynaktır), WebSocket
bağlantısı geliştirici araçları → Ağ → WS sekmesinde `101` durumuyla açılmalı.

## 6. Yapılmaması gerekenler

- `/srv/hayekas` içine dosya koymak, oradaki bir şeyi değiştirmek; `hayekas.service`'i ya da `php8.3-fpm`'i yeniden başlatmak.
- Caddy'deki mevcut bloklara (`hayekas.com…`, `api.hayekas.com`, `localhost:8081`) ve `(trafik)` kayıt ayarına dokunmak.
  Trafik kaydı yasal yükümlülüktür (5651 m. 5/3).
- Ana `hayekas` veritabanına bağlanmak ya da onun tablolarını okumak.
- Node sunucusunu `0.0.0.0`'da dinletmek ya da güvenlik duvarında port açmak; dışarıya yalnızca Caddy açılır.
- DNS'i, güvenlik duvarını, SSH ayarını kullanıcıya sormadan değiştirmek.
