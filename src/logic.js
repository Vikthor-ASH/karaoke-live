// Reguli pure, fără rețea și fără stocare. Fiecare regulă există doar aici.

export const DEFAULT_CFG = { waitMinutes: 10, recentPenalty: 5, recentSongs: 3, maxPending: 10 };

const ID = /^[A-Za-z0-9_-]{11}$/;

/** Scoate ID-ul videoclipului dintr-un link YouTube (sau dintr-un text partajat care îl conține). */
export function parseYouTubeId(input) {
  const text = String(input ?? '').trim();
  if (ID.test(text)) return text;
  const found = text.match(/(?:https?:\/\/)?(?:[\w-]+\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^\s<>"']+/i);
  if (!found) return null;
  let url;
  try {
    url = new URL(/^https?:/i.test(found[0]) ? found[0] : 'https://' + found[0]);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const short = host === 'youtu.be';
  if (!short && !/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (short) id = parts[0];
  else if (parts[0] === 'watch') id = url.searchParams.get('v');
  else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1];
  return id && ID.test(id) ? id : null;
}

/** Toate videoclipurile dintr-un text cu unul sau mai multe linkuri, fără dubluri. */
export function parseYouTubeIds(input, max = 20) {
  const text = String(input ?? '').trim();
  // Un cuvânt oarecare de 11 litere nu este un ID; fără link se acceptă doar ID-ul singur.
  const parts = ID.test(text) ? [text] : text.split(/[\s,;]+/).filter((x) => /youtu/i.test(x));
  return [...new Set(parts.map(parseYouTubeId).filter(Boolean))].slice(0, max);
}

/** Aduce un număr la forma +40...; întoarce null dacă nu e un mobil acceptat. */
export function normalizePhone(input, prefixes = ['+407']) {
  let p = String(input ?? '').replace(/[\s().-]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  else if (/^07\d{8}$/.test(p)) p = '+4' + p;
  else if (/^407\d{8}$/.test(p)) p = '+' + p;
  if (!/^\+\d{8,15}$/.test(p)) return null;
  if (!prefixes.some((x) => p.startsWith(x))) return null;
  if (p.startsWith('+40') && p.length !== 12) return null;
  return p;
}

export function cleanName(input) {
  // eslint-disable-next-line no-control-regex
  return String(input ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

/** VOT 12 | VOT ABCDE 12 | ACUM | STOP | START */
export function parseSms(text) {
  const t = String(text ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (/^STOP\b/.test(t)) return { cmd: 'stop' };
  if (/^START\b/.test(t)) return { cmd: 'start' };
  if (/^ACUM\b/.test(t)) return { cmd: 'now' };
  let m = t.match(/^VOT\s*#?(\d{1,4})$/);
  if (m) return { cmd: 'vote', n: Number(m[1]) };
  m = t.match(/^VOT ([A-Z2-9]{5}) #?(\d{1,4})$/);
  if (m) return { cmd: 'vote', room: m[1], n: Number(m[2]) };
  return null;
}

const played = (songs) =>
  songs.filter((s) => s.status === 'playing' || s.status === 'done').sort((a, b) => b.playedAt - a.playedAt);

export function recentSingers(songs, cfg) {
  return new Set(cfg.recentSongs > 0 ? played(songs).slice(0, cfg.recentSongs).map((s) => s.by) : []);
}

/** Scor = voturi + 1 la fiecare waitMinutes de așteptare - recentPenalty dacă a cântat recent. */
export function score(song, now, cfg, recent) {
  const waited = Math.floor(Math.max(0, now - song.at) / (cfg.waitMinutes * 60000));
  return song.votes.length + waited - (recent.has(song.by) ? cfg.recentPenalty : 0);
}

/** Melodiile în așteptare, în ordinea în care se cântă. Cea blocată ("next") rămâne prima. */
export function orderedQueue(songs, now, cfg) {
  const recent = recentSingers(songs, cfg);
  return songs
    .filter((s) => s.status === 'queued' || s.status === 'next')
    .map((s) => ({ ...s, score: score(s, now, cfg, recent), recent: recent.has(s.by) }))
    .sort(
      (a, b) => (b.status === 'next') - (a.status === 'next') || b.score - a.score || a.at - b.at || a.n - b.n,
    );
}

/** Acceptă doar valori rezonabile pentru setările gazdei. */
export function mergeCfg(cfg, patch) {
  const limits = { waitMinutes: [1, 120], recentPenalty: [0, 50], recentSongs: [0, 20], maxPending: [1, 20] };
  const out = { ...cfg };
  for (const [k, [lo, hi]] of Object.entries(limits)) {
    if (patch?.[k] === undefined) continue;
    const v = Number(patch[k]);
    if (!Number.isInteger(v) || v < lo || v > hi) return null;
    out[k] = v;
  }
  return out;
}
