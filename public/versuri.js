// Versuri sincronizate, afișate sub videoclip. Sunetul din YouTube nu poate fi analizat,
// deci timpii vin din fișierul de versuri, iar gazda îi poate potrivi cu un clic.
import { $, api, busy } from './common.js';

const HAS_WORDS = /karaoke|lyrics?\b|versuri|letra|sing.?along/i;

export function mountLyrics({ code, token, time, duration, playing, toCaptions }) {
  let song = null, items = null, at = 0, ms = 0, on = false, loadedFor = null, shown = -2, info = '';
  const lines = () => items?.[at]?.lines ?? [];

  function paint() {
    const has = lines().length > 0;
    $('versuri').hidden = !on || !has;
    $('v-comut').hidden = !song;
    $('v-comut').textContent = on ? 'Ascunde versurile' : 'Arată versurile';
    $('v-comut').setAttribute('aria-pressed', String(on));
    $('v-reglaj').hidden = !on || !has;
    $('v-alta').hidden = (items?.length ?? 0) < 2;
    $('v-info').textContent = on ? info : '';
    $('v-decalaj').textContent = `Decalaj: ${(ms / 1000).toLocaleString('ro-RO', { signDisplay: 'exceptZero', maximumFractionDigits: 1 })} s`;
    document.querySelector('.scena').classList.toggle('cu-versuri', on && has);
    shown = -2;
    tick();
  }
  const save = () => api(`rooms/${code}/host`, { type: 'lyrics', vid: song.vid, id: items?.[at]?.id ?? null, ms: Math.round(ms), on }, token).catch(() => {});

  async function load() {
    if (!on || !song || loadedFor === song.n) return;
    const mine = song;
    loadedFor = mine.n;
    info = 'Caut versurile…';
    paint();
    try {
      const r = await api(`rooms/${code}/lyrics`, { n: mine.n, duration: duration() }, token);
      if (song !== mine) return;
      items = r.items;
      at = Math.max(0, items.findIndex((x) => x.id === mine.saved?.id));
      const x = items[at];
      info = x ? `${x.artist} – ${x.track}` : 'Nu am găsit versuri cu timpi pentru melodia asta. Încearcă butonul CC din player.';
      if (!x) toCaptions();
    } catch (e) {
      if (song !== mine) return;
      loadedFor = null;
      info = e.message;
    }
    paint();
  }

  function tick() {
    if (!on || !lines().length) return;
    const l = lines(), t = time() - ms / 1000;
    let i = -1;
    while (i + 1 < l.length && l[i + 1].t <= t) i++;
    if (i !== shown) {
      shown = i;
      $('v-inainte').textContent = l[i - 1]?.text || '\u00a0';
      $('v-acum').textContent = i < 0 ? '♪' : l[i].text || '♪';
      $('v-dupa').textContent = l[i + 1]?.text || '\u00a0';
    }
    // Umple versul pe măsură ce se cântă; pauzele lungi nu întind umplerea.
    const end = Math.min(l[i + 1]?.t ?? Infinity, (l[i]?.t ?? 0) + 7);
    const part = i < 0 ? 0 : Math.min(1, (t - l[i].t) / Math.max(0.4, end - l[i].t));
    $('v-acum').style.setProperty('--cat', `${(part * 100).toFixed(1)}%`);
    if (i < 0 && l[0]) $('v-acum').textContent = l[0].t - t > 1 && l[0].t - t < 60 ? `♪ ${Math.ceil(l[0].t - t)}` : '♪';
  }
  setInterval(tick, 100);

  const shift = (d) => () => { ms += d; paint(); save(); };
  $('v-minus').onclick = shift(-500);
  $('v-plus').onclick = shift(500);
  $('v-prim').onclick = () => {
    const first = lines().find((x) => x.text);
    if (first) { ms = Math.round((time() - first.t) * 1000); paint(); save(); }
  };
  $('v-alta').onclick = () => { at = (at + 1) % items.length; ms = 0; info = `${items[at].artist} – ${items[at].track}`; paint(); save(); };
  $('v-comut').onclick = (e) => busy(e.currentTarget, null, async () => { on = !on; paint(); save(); await load(); });

  return {
    /** Melodia curentă, cu reglajele salvate pentru videoclipul ei. */
    song(p, saved) {
      if (p?.n === song?.n) return;
      song = p ? { n: p.n, vid: p.vid, saved } : null;
      items = null; at = 0; loadedFor = null; info = '';
      ms = saved?.ms ?? 0;
      on = p ? saved?.on ?? !HAS_WORDS.test(p.title) : false;
      paint();
      if (playing()) load();
    },
    /** Durata reală se știe abia când videoclipul pornește. */
    started: load,
  };
}
