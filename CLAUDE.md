# Karaoke Live
Coadă de karaoke cu linkuri YouTube, vot din aplicație sau prin SMS. Specificația: `specs/karaoke/spec.md`.

- Verificare: `npm run check && npm test`; interfață: `python3 test/ui.py`.
- Regulile (scor, linkuri, numere, comenzi SMS) stau doar în `src/logic.js`. `src/room.js` este singurul loc care schimbă coada.
- Orice acțiune nouă verifică rolul pe server și are test pentru refuz.
- Numerele de telefon nu apar în stare, jurnale sau erori. Secretele stau doar în Cloudflare.
- Textul de la utilizatori intră în pagină ca text (`el`), niciodată ca HTML.
- Playerul YouTube rămâne vizibil și neacoperit cât redă. Nu se descarcă și nu se separă sunetul.
- Aplicația trebuie să rămână gratuită: fără servicii plătite.
- Versurile vin din LRCLIB la cerere, stau sub player și nu se salvează, nici în jurnale, nici în repo. În teste se folosesc versuri inventate.
