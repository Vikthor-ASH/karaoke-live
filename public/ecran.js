import { mountLyrics } from './versuri.js';
import { $, api, busy, drawQr, el, hostOnly, hostSession, live, plural, store } from './common.js';

const direct = new URLSearchParams(location.search).has('acum');
const host = hostSession();
if (direct) history.replaceState(null, '', '/ecran');
const empty = (title, text = '', button = false) => {
  $('gol').hidden = false;
  $('gol-t').textContent = title;
  $('gol-d').textContent = text;
  $('porneste').hidden = !button;
};

let conn = null, held = false, state = null, player = null, started = false, shown = null, moving = false, words = null;
const cmd = (body) => api(`rooms/${host.code}/host`, body, host.token);

async function advance(failed = false) {
  if (moving) return;
  moving = true;
  try { await cmd({ type: 'advance', from: state?.playing?.n ?? null, failed }); $('alerta').textContent = ''; conn.refresh(); }
  catch (e) { $('alerta').textContent = e.message; setTimeout(sync, 3000); }
  finally { moving = false; }
}

/** Aduce playerul la starea serverului. Serverul hotărăște mereu ce se cântă. */
function sync() {
  if (!state) return;
  const p = state.playing;
  if (started) words.song(p, state.lyrics);
  if (!started) return empty(state.name, state.queue.length ? 'Apasă o dată, ca browserul să dea voie la sunet.' : 'Scanează codul și pune prima melodie.', true);
  if (!p) {
    shown = null;
    player?.stopVideo?.();
    if (state.queue.length) return void advance();
    return empty('Cine urmează?', 'Scanează codul și pune o melodie.');
  }
  $('gol').hidden = true;
  if (shown !== p.n) { shown = p.n; held = false; player.loadVideoById(p.vid); }
  // Pauza dată din panou ajunge aici; cea apăsată direct în player rămâne a playerului.
  if (state.paused !== held) { held = state.paused; held ? player.pauseVideo() : player.playVideo(); }
}

const ERR = { 2: 'link greșit', 5: 'eroare de player', 100: 'videoclip șters sau privat', 101: 'autorul nu permite redarea aici', 150: 'autorul nu permite redarea aici' };
function loadPlayer() {
  return new Promise((ok, fail) => {
    const s = el('script', { src: 'https://www.youtube.com/iframe_api' });
    s.onerror = () => fail(new Error('YouTube nu se încarcă. Verifică internetul sau blocatorul de reclame.'));
    window.onYouTubeIframeAPIReady = () => {
      player = new YT.Player('player', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => ok(),
          onStateChange: (e) => {
            if (e.data === YT.PlayerState.PLAYING) { $('alerta').textContent = ''; words.started(); }
            if (e.data === YT.PlayerState.ENDED && shown !== null && state.playing?.n === shown) advance();
          },
          onError: (e) => {
            const t = state?.playing?.title ?? '';
            if (!ERR[e.data]) return void ($('alerta').textContent = `YouTube a refuzat redarea (cod ${e.data}).`);
            advance(true).then(() => ($('alerta').textContent = `Am sărit peste „${t}”: ${ERR[e.data]}.`));
          },
        },
      });
    };
    document.head.append(s);
  });
}

async function begin() {
  if (!player) await loadPlayer();
  started = true;
  navigator.wakeLock?.request('screen').catch(() => {});
  sync();
}
/** Unele browsere cer un clic pentru sunet; videoclipul e deja încărcat, deci ajunge play. */
function checkSound() {
  setTimeout(() => {
    if (state?.playing && !state.paused && ![1, 3].includes(player?.getPlayerState?.())) $('alerta').textContent = 'Apasă play pe videoclip: browserul cere un clic înainte de sunet.';
  }, 4000);
}
$('porneste').onclick = (e) => busy(e.currentTarget, $('alerta'), begin);
$('direct').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('direct-e'), async () => {
    await api(`rooms/${host.code}/playnow`, { url: $('direct-l').value }, host.token);
    $('direct-l').value = '';
    await begin();
    conn.refresh();
  });
};
document.addEventListener('visibilitychange', () => { if (started && !document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); });

function render(s) {
  state = s;
  document.title = `${s.name} · Karaoke Live`;
  $('acum-t').textContent = s.playing?.title ?? 'Încă nimic';
  $('acum-c').textContent = s.playing?.by ?? '';
  const nx = s.queue[0];
  $('next-t').textContent = nx?.title ?? 'Alege tu, din telefon';
  $('next-c').textContent = nx?.by ?? '';
  $('coada-t').textContent = s.queue.length ? `În coadă: ${plural(s.queue.length, 'melodie', 'melodii')}` : 'Coada e goală';
  $('sms').hidden = !s.smsNumber;
  $('sms').textContent = `Vot prin SMS la ${s.smsNumber}: VOT ${s.code} și numărul melodiei`;
  if (s.smsNumber && !s.smsOk) $('alerta').textContent = 'SMS-urile nu pleacă. Verifică telefonul cu SIM.';
  $('coada').replaceChildren(...s.queue.map((x) => el('li', { class: 'bon' + (x.status === 'next' ? ' fix' : '') },
    el('div', { class: 'nr' }, String(x.n)),
    el('div', { class: 'ce' }, el('b', {}, x.title), el('span', { class: 'stins' }, `${x.by} · ${plural(x.votes, 'vot', 'voturi')}`)),
    )));
  $('sari').disabled = !s.playing;
  $('pauza').disabled = !s.playing;
  $('pauza').textContent = s.paused ? 'Continuă' : 'Pauză';
  sync();
}
$('sari').onclick = () => advance();
$('pauza').onclick = (e) => busy(e.currentTarget, $('alerta'), async () => { await cmd({ type: 'pause', on: !state.paused }); conn.refresh(); });

if (!host) { empty('Nu ești gazda unei camere', 'Deschide o cameră din pagina principală.'); $('direct').hidden = true; }
else {
  $('cod').textContent = host.code;
  words = mountLyrics({
    ...host,
    time: () => player?.getCurrentTime?.() ?? 0,
    duration: () => player?.getDuration?.() ?? 0,
    playing: () => player?.getPlayerState?.() === 1 && shown === state?.playing?.n,
    toCaptions: () => { try { player.loadModule('captions'); } catch { /* playerul nu are subtitrări */ } },
  });
  if (direct) begin().then(checkSound, (e) => { $('alerta').textContent = e.message; });
  drawQr($('qr'), `${location.origin}/?c=${host.code}`);
  conn = live(host.code, host.token, {
    onState: hostOnly(render, () => conn, () => { store.del('gazda'); empty('Nu mai administrezi camera', 'Deschide alta din pagina principală.'); }),
    onStatus(ok) {
      $('offline').hidden = ok;
      if (!ok && !state) empty('Nu mă pot conecta', 'Verifică internetul. Reîncerc automat.');
    },
    onGone() { store.del('gazda'); player?.stopVideo?.(); started = false; state = null; empty('Camera s-a închis', 'Deschide alta din pagina principală.'); },
  });
  setInterval(() => conn.send({ tick: 1 }), 60000);
}
