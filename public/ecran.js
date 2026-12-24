import { $, api, busy, el, live, plural, store } from './common.js';

// Linkul gazdei conține cheia după #, care nu ajunge niciodată la server în adresă.
const m = location.hash.match(/^#([A-Z2-9]{5})\.([\w-]{20,})$/);
if (m) { store.set('gazda', { code: m[1], token: m[2] }); history.replaceState(null, '', '/ecran'); }
const host = m ? { code: m[1], token: m[2] } : store.get('gazda');
const empty = (title, text = '', button = false) => {
  $('gol').hidden = false;
  $('gol-t').textContent = title;
  $('gol-d').textContent = text;
  $('porneste').hidden = !button;
};

let state = null, player = null, started = false, shown = null, moving = false;
const cmd = (body) => api(`rooms/${host.code}/host`, body, host.token);

async function advance(failed = false) {
  if (moving) return;
  moving = true;
  try { await cmd({ type: 'advance', from: state?.playing?.n ?? null, failed }); $('alerta').textContent = ''; }
  catch (e) { $('alerta').textContent = e.message; setTimeout(sync, 3000); }
  finally { moving = false; }
}

/** Aduce playerul la starea serverului. Serverul hotărăște mereu ce se cântă. */
function sync() {
  if (!state) return;
  const p = state.playing;
  if (!started) return empty(state.name, state.queue.length ? 'Apasă o dată, ca browserul să dea voie la sunet.' : 'Scanează codul și pune prima melodie.', true);
  if (!p) {
    shown = null;
    player?.stopVideo?.();
    if (state.queue.length) return void advance();
    return empty('Cine urmează?', 'Scanează codul și pune o melodie.');
  }
  $('gol').hidden = true;
  if (shown !== p.n) { shown = p.n; player.loadVideoById(p.vid); }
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
          onStateChange: (e) => { if (e.data === YT.PlayerState.ENDED && shown !== null && state.playing?.n === shown) advance(); },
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

$('porneste').onclick = (e) => busy(e.currentTarget, $('alerta'), async () => {
  if (!player) await loadPlayer();
  started = true;
  navigator.wakeLock?.request('screen').catch(() => {});
  sync();
});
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
    el('div', { class: 'fa' }, $('gazda').open && el('button', { class: 'mic', onclick: (e) => busy(e.currentTarget, $('alerta'), () => api(`rooms/${host.code}/remove`, { n: x.n }, host.token)) }, 'Scoate')))));
  $('oameni').replaceChildren(...s.members.map((p) => el('li', { class: 'rand intins' }, el('span', {}, p.name),
    el('button', { class: 'mic', onclick: (e) => busy(e.currentTarget, $('alerta'), () => cmd({ type: p.blocked ? 'unblock' : 'block', id: p.id })) }, p.blocked ? 'Deblochează' : 'Blochează'))));
  $('sari').disabled = !s.playing;
  if (!$('reguli').contains(document.activeElement)) for (const [k, v] of Object.entries(s.cfg)) $('reguli').elements[k].value = v;
  sync();
}
$('gazda').ontoggle = () => state && render(state);
$('sari').onclick = () => advance();
$('copiaza').onclick = async (e) => {
  await navigator.clipboard.writeText(`${location.origin}/ecran#${host.code}.${host.token}`);
  e.target.textContent = 'Copiat. Nu-l da invitaților.';
};
$('reguli').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('reguli-e'), async () => {
    await cmd({ type: 'cfg', cfg: Object.fromEntries(new FormData(e.target)) });
    $('reguli-e').className = 'bine';
    $('reguli-e').textContent = 'Reguli salvate.';
  });
};
$('inchide').onclick = (e) => { if (confirm('Închizi camera? Coada, numele și numerele se șterg definitiv.')) busy(e.currentTarget, $('alerta'), () => cmd({ type: 'close' })); };

if (!host) empty('Nu ești gazda unei camere', 'Deschide o cameră din pagina principală.');
else {
  $('cod').textContent = host.code;
  const qr = qrcode(0, 'M');
  qr.addData(`${location.origin}/?c=${host.code}`);
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
  let known = false;
  const conn = live(host.code, host.token, {
    onState(s) { if (s.host) { known = true; render(s); } },
    async onStatus(ok) {
      $('offline').hidden = ok || !known;
      if (!ok && !known) {
        const gone = await cmd({ type: '' }).then(() => false, (e) => e.status === 404 || e.status === 403);
        if (gone) { conn.stop(); store.del('gazda'); empty('Camera nu mai există', 'Deschide alta din pagina principală.'); }
        else empty('Nu mă pot conecta', 'Rețeaua blochează conexiunea în timp real. Reîncerc automat; încearcă și alt Wi-Fi.');
      }
    },
    onGone() { store.del('gazda'); player?.stopVideo?.(); started = false; state = null; empty('Camera s-a închis', 'Datele au fost șterse.'); },
  });
  setInterval(() => conn.send({ tick: 1 }), 60000);
}
