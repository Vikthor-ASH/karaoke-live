# Karaoke Live, versiunea 0.1
Stare: aprobată de Victor pe 24.12.2026 pentru petreceri private, doar cu linkuri YouTube, fără costuri.
Documentul complet: https://claude.ai/artifact/G9sdgRq2UNnw7kF3VhFUWt

| ID | Cerință | Test |
|---|---|---|
| FR-001 | Intrare prin link, QR sau cod | api, ui |
| FR-002 | Numărul se confirmă prin SMS, când SMS-ul e pornit | api |
| FR-003 | Orice link YouTube care permite redarea în alte aplicații | unit, api |
| FR-004 | Mai multe melodii de persoană | api |
| FR-005 | Un vot de persoană, din aplicație sau SMS | api |
| FR-006 | Aceeași coadă peste tot, în cel mult 2 secunde | api |
| FR-007 | Un singur anunț „urmezi tu” de melodie | api, unit |
| FR-008 | Trecere automată la melodia următoare | api, ui |
| FR-009 | Comenzi doar pentru gazdă | api |
| FR-010 | `ACUM` prin SMS | api |
| FR-011 | APK și aplicație pe iPhone | netestat pe telefoane reale |
| FR-013 | Mai multe melodii odată: linkuri, căutare, „Ale mele” | api, ui |
| FR-014 | Panou de gazdă pe telefon și calculator: pauză, următoarea, ordine, adăugare pentru altcineva | api, ui |
| FR-015 | Funcționează și când WebSocket-ul este blocat | ui |
| FR-016 | Un singur link pornește melodia imediat; coada rămâne | api, ui |
| FR-017 | Cine cere primește la fiecare melodie ce se cântă și ordinea următoarelor | unit, api |
| FR-018 | Versuri sincronizate sub player când videoclipul nu le are, cu reglaj de decalaj | unit, api, ui |
| FR-012 | Conturi separate pentru localuri | amânat, vezi licențele |

## Decizii
- Cloudflare Workers și Durable Objects în loc de FastAPI și PostgreSQL: cer cost zero, iar o cameră este un singur obiect, deci o singură coadă.
- Titlul vine din oEmbed, fără cheie API; căutarea se face pe YouTube, apoi se lipește linkul.
- APK-ul este un Trusted Web Activity: notificările web nu merg într-un WebView simplu.
