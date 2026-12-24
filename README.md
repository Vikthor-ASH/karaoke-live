# Karaoke Live

**[Deschide aplicația](https://karaoke-live.vikthor-ash.workers.dev)** · [Descarcă APK-ul](https://github.com/Vikthor-ASH/karaoke-live/actions/workflows/apk.yml) (ultima rulare reușită, la Artifacts)

Invitații pun linkuri YouTube, votează ordinea și află când le vine rândul. Ecranul mare redă videoclipurile și trece singur la următorul.

Pentru petreceri private. Termenii YouTube nu permit redarea publică, de exemplu într-un bar.

## Publicare gratuită

Rulează pe planul gratuit Cloudflare Workers, care nu taxează: la depășirea limitelor, cererile sunt refuzate până a doua zi.

1. Fă un cont pe <https://dash.cloudflare.com>.
2. Workers & Pages → Create application → Import a repository → `karaoke-live` → Save and Deploy. Numele trebuie să rămână `karaoke-live`.
3. Primești o adresă de forma `https://karaoke-live.<nume>.workers.dev`. Orice push pe `main` publică din nou.

Fără alte setări, aplicația merge cu nume, vot și notificări, dar fără SMS. Oricine are linkul poate deschide o cameră.

## Instalare

- **iPhone:** deschide linkul în Safari → Distribuie → Adaugă la ecranul principal. Notificările merg de la iOS 16.4, doar din aplicația adăugată astfel.
- **Android:** Actions → APK Android → Run workflow, cu adresa fără `https://`. Descarcă `karaoke-apk` și instalează-l. Telefonul are nevoie de Chrome. Dacă se schimbă cheia APK-ului, pune amprenta afișată de rulare în `ANDROID_SHA256`, în `wrangler.jsonc`.

## SMS prin telefonul tău

1. Pe un Android cu SIM, instalează [SMS Gateway for Android](https://docs.sms-gate.app/) și pornește modul Cloud Server.
2. În Cloudflare → `karaoke-live` → Settings → Variables and Secrets, adaugă ca **Secret**:

| Nume | Valoare |
|---|---|
| `SMS_USER`, `SMS_PASS` | utilizatorul și parola din aplicația de SMS |
| `SMS_SIGNING_KEY` | Settings → Webhooks → Signing Key, din aplicația de SMS |
| `SMS_NUMBER` | numărul SIM-ului, așa cum vrei să apară pe ecran |
| `ADMIN_PIN` | un PIN lung ales de tine; fără el nu se poate deschide o cameră |

3. Deschide `/sms` pe adresa ta, scrie PIN-ul și apasă „Leagă telefonul”.

Comenzi: `VOT 12`, `VOT ABCDE 12` (cine nu a intrat în cameră), `ACUM`, `STOP`, `START`.

Limite: 300 de SMS-uri trimise pe zi (`SMS_DAILY_MAX`), doar către mobile din România (`SMS_PREFIXES`, implicit `+407`). SMS-urile se consumă din abonamentul SIM-ului. Dacă telefonul se oprește, aplicația nu știe imediat; ecranul avertizează doar când serviciul de SMS refuză mesajul.

## Căutare în aplicație (opțional, gratuit)

Fără cheie, „Caută” deschide YouTube și lipești linkurile. Cu o cheie YouTube Data API v3 (Google Cloud Console, fără card), rezultatele apar în aplicație și se bifează mai multe odată. Pune cheia în Cloudflare ca **Secret** `YT_API_KEY`. Limita implicită este de 100 de căutări pe zi.

## Pagini

`/` invitați · `/ecran` ecranul mare · `/gazda` panoul gazdei, pe telefon sau calculator · `/ajutor` cum funcționează

## Dezvoltare

```
npm ci
npm run dev        # http://localhost:8787
npm test           # reguli + server, cu YouTube și SMS simulate
python3 test/ui.py # o seară completă în Chrome (cere Playwright)
```

Fără SMS, un invitat care își șterge datele din browser poate intra și vota din nou. Cu SMS, votul este unul de număr.
