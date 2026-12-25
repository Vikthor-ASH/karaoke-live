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

// ---- anunțuri ----

/** Ce primesc cei care vor toate melodiile: ce se cântă și ordinea următoarelor. */
export function announcement(playing, queue, name, max = 3) {
  const next = queue.slice(0, max).map((s, i) => `${i + 1}. ${s.title} (${name(s.by)})`);
  const more = queue.length - next.length;
  return {
    title: `Acum: ${playing.title} (${name(playing.by)})`,
    body: next.length ? 'Urmează: ' + next.join(' · ') + (more > 0 ? ` · și încă ${more}` : '') : 'Coada e goală. Pune tu următoarea melodie.',
  };
}

/** Cine cântă acum și cine urmează au deja mesajul lor. */
export const audience = (members, skip) =>
  Object.values(members).filter((m) => m.all && !m.blocked && m.push.length && !skip.includes(m.id));

// ---- versuri ----

const strip = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (t) => strip(t).match(/[\p{L}\p{N}]+/gu) ?? [];

/** „Artist - Piesă (Official Video) [HD]” → „Artist - Piesă” */
export function cleanTitle(title) {
  const noise = /\b(official|oficial|video|videoclip|audio|lyrics?|versuri|karaoke|instrumental|remaster(ed)?|visuali[sz]er|hd|hq|4k|clip|mv)\b/i;
  const t = String(title ?? '')
    .replace(/[([{][^)\]}]*[)\]}]/g, (m) => (noise.test(m) ? ' ' : m))
    .replace(/\s[|•].*$/, ' ')
    .replace(/\b(official|oficial)\s+(music\s+|lyrics?\s+)?(video|videoclip|audio|clip)\b/gi, ' ')
    .replace(/\b(karaoke|lyrics?|versuri|cu versuri|hd|hq|4k)\b/gi, ' ')
    .replace(/\b(feat|ft)\b\.?.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—]+|[\s\-–—]+$/g, '');
  return t || String(title ?? '').trim();
}

export function parseLrc(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const marks = [...line.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    const words = line.replace(/\[[^\]]*\]/g, '').replace(/<\d+:[\d.]+>/g, '').trim().slice(0, 200);
    for (const m of marks) out.push({ t: Number(m[1]) * 60 + Number(m[2].replace(':', '.')), text: words });
  }
  return out.sort((a, b) => a.t - b.t).slice(0, 500);
}

/** Păstrează doar versurile care par ale acestei melodii; mai bine fără versuri decât cu versurile alteia. */
export function rankLyrics(title, duration, results) {
  const have = new Set(words(cleanTitle(title)));
  const cover = (t) => { const w = words(t); return w.length ? w.filter((x) => have.has(x)).length / w.length : 0; };
  return (Array.isArray(results) ? results : [])
    .filter((r) => r?.syncedLyrics && !r.instrumental)
    .map((r) => {
      const track = cover(cleanTitle(r.trackName));
      const artist = cover(r.artistName);
      const gap = duration > 0 && r.duration > 0 ? Math.abs(duration - r.duration) : null;
      return { r, ok: track >= 0.75 && (artist >= 0.5 || (gap !== null && gap <= 3)), score: track + artist - Math.min(gap ?? 10, 40) / 20 };
    })
    .filter((x) => x.ok)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ r }) => ({ id: r.id, track: String(r.trackName).slice(0, 100), artist: String(r.artistName).slice(0, 100), duration: r.duration ?? null, lines: parseLrc(r.syncedLyrics) }))
    .filter((x) => x.lines.length > 2);
}
