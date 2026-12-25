import { $, api, busy, el, live, plural, quickStart, store } from './common.js';
import { mountAdder } from './adauga.js';

const show = (id) => ['start', 'inscriere', 'camera', 'asteapta'].forEach((x) => ($(x).hidden = x !== id));
let cfg = null, code = null, token = null, conn = null, phone = null, shared = '', adder = null, adderFor = null;
const cleanCode = (v) => (/^[A-Z2-9]{5}$/.test((v ?? '').trim().toUpperCase()) ? v.trim().toUpperCase() : null);

function start(message = '') {
  conn?.stop();
  conn = null;
  $('offline').hidden = true;
  $('mesaj').textContent = message;
  history.replaceState(null, '', '/');
  const g = store.get('gazda');
  $('ca-gazda').hidden = !g;
  $('ca-gazda-t').textContent = g ? `Administrezi camera ${g.code}` : '';
  show('start');
}

function enter(c) {
  code = c;
  token = store.get('m:' + c);
  store.set('ultima', c);
  history.replaceState(null, '', '/?c=' + c);
  conn?.stop();
  if ($('camera').hidden && $('inscriere').hidden) show('asteapta');
  let blanks = 0;
  const mine = live(c, token, {
    onState(s) {
      if (conn !== mine) return;
      if (s.me) return render(s);
      // Prima stare vine înainte de identificare; dacă tot nu mă recunoaște, cheia nu mai este valabilă.
      if (token && ++blanks < 3) return void setTimeout(() => mine.refresh(true), 700);
      if (token) { store.del('m:' + c); token = null; }
      askDetails(s);
    },
    onStatus(ok) { $('offline').hidden = ok; },
    onGone() {
      const was = Boolean(token);
      store.del('m:' + c); store.del('ultima');
      start(was ? 'Camera s-a închis. Mulțumim că ai cântat!' : 'Nu există o cameră cu acest cod. Verifică ecranul mare.');
    },
  });
  conn = mine;
}

function askDetails(s) {
  $('titlu-cam').textContent = s.name;
  $('cu-sms').hidden = !s.smsNumber;
  if ($('inscriere').hidden) { $('nume').value = store.get('nume') ?? ''; show('inscriere'); }
}

$('intra').onsubmit = (e) => {
  e.preventDefault();
  const c = cleanCode($('cod').value);
  if (!c) return ($('mesaj').textContent = 'Codul are 5 litere și cifre, ca pe ecranul mare.');
  $('mesaj').textContent = '';
  enter(c);
};

$('direct').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('direct-e'), async () => { location.href = await quickStart($('direct-l').value, $('direct-pin').value); });
};

$('creeaza').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('creeaza-e'), async () => {
    const r = await api('rooms', { name: $('nume-camera').value, pin: $('pin').value });
    location.href = `/ecran#${r.code}.${r.hostToken}`;
  });
};

$('date').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('date-e'), async () => {
    phone = $('telefon').value;
    store.set('nume', $('nume').value);
    const r = await api(`rooms/${code}/join`, { name: $('nume').value, phone, consent: $('acord').checked });
    if (r.token) return joined(r.token);
    $('date').hidden = true;
    $('verifica').hidden = false;
    $('otp').value = '';
    $('otp').focus();
  });
};
$('verifica').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('verifica-e'), async () => joined((await api(`rooms/${code}/verify`, { phone, code: $('otp').value })).token));
};
$('inapoi').onclick = () => { $('verifica').hidden = true; $('date').hidden = false; };

function joined(t) {
  $('verifica').hidden = true;
  $('date').hidden = false;
  store.set('m:' + code, t);
  enter(code);
}

function render(s) {
  show('camera');
  $('nume-cam').textContent = s.name;
  $('salut').textContent = s.me.blocked ? 'Gazda te-a blocat în această cameră.' : `${s.me.name} · camera ${s.code}`;
  $('adauga').hidden = s.me.blocked;
  $('acum-t').textContent = s.playing?.title ?? 'Încă nimic';
  $('acum-c').textContent = s.playing ? (s.playing.mine ? 'Tu cânți!' : s.playing.by) : 'Gazda pornește de pe ecranul mare.';
  const next = s.queue.find((x) => x.status === 'next');
  const place = s.queue.findIndex((x) => x.mine) + 1;
  $('locul').hidden = !place || Boolean(next?.mine);
  $('locul').textContent = place === 1 ? 'Ești primul la rând.' : `Ești al ${place}-lea la rând.`;
  if (document.activeElement !== $('notif-all')) $('notif-all').checked = s.me.all;
  $('urmezi').hidden = !next?.mine;
  $('urmezi-t').textContent = next?.title ?? '';
  $('coada-t').textContent = s.queue.length ? `Urmează ${plural(s.queue.length, 'melodie', 'melodii')}` : 'Urmează';
  $('gol').hidden = s.queue.length > 0;
  $('sms-info').hidden = !s.smsNumber;
  $('sms-info').textContent = `Poți vota și prin SMS la ${s.smsNumber}: scrie VOT și numărul melodiei. ACUM îți spune ce se cântă.`;
  $('regula').textContent = `Contează voturile și așteptarea (1 punct la ${plural(s.cfg.waitMinutes, 'minut', 'minute')}). Cine a cântat recent coboară ${plural(s.cfg.recentPenalty, 'punct', 'puncte')}.`;
  $('coada').replaceChildren(...s.queue.map((x, i) => ticket(x, s.me.blocked, i + 1)));
  if (adderFor !== code + token) { adderFor = code + token; adder = mountAdder($('adauga'), { code, token, onDone: () => conn.refresh() }); }
  adder.update(s);
  if (shared) { adder.prefill(shared); shared = ''; }
  offerPush();
}

function ticket(x, blocked, place) {
  const info = [`Locul ${place}`, x.mine ? 'Tu' : x.by, x.status === 'next' ? 'urmează sigur' : plural(x.score, 'punct', 'puncte'), x.recent && x.status !== 'next' && 'a cântat recent'];
  const act = (path, body) => (e) => busy(e.currentTarget, $('coada-e'), async () => { await api(`rooms/${code}/${path}`, body, token); conn.refresh(); });
  return el('li', { class: 'bon' + (x.status === 'next' ? ' fix' : '') },
    el('div', { class: 'nr' }, String(x.n)),
    el('div', { class: 'ce' }, el('b', {}, x.title), el('span', { class: 'stins' }, info.filter(Boolean).join(' · ')),
      x.mine && el('div', {}, el('button', { class: 'mic', onclick: act('remove', { n: x.n }) }, 'Renunță'))),
    el('div', { class: 'fa' }, el('button', {
      class: 'vot', 'aria-pressed': String(x.voted), disabled: blocked,
      'aria-label': `Votează ${x.title}, ${plural(x.votes, 'vot', 'voturi')}`,
      onclick: act('vote', { n: x.n, on: !x.voted }),
    }, `▲ ${x.votes}`)));
}

$('iesi').onclick = () => { if (confirm('Ieși din cameră? Melodiile tale rămân în coadă, iar cu același cod te întorci.')) { store.del('ultima'); start(); } };

// ---- notificări ----
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
let pushDone = null;
function note(text) { $('notif-e').hidden = !text; $('notif-e').textContent = text; }

async function offerPush() {
  if (pushDone === code) return;
  pushDone = code;
  if (!('PushManager' in window) || !('Notification' in window)) {
    if (ios && !installed) note('Pentru notificări pe iPhone: apasă Distribuie, apoi „Adaugă la ecranul principal”, și deschide aplicația de acolo.');
    return;
  }
  if (Notification.permission === 'granted') return subscribe().catch(() => { $('notif').hidden = false; });
  if (Notification.permission === 'default') $('notif').hidden = false;
}
async function subscribe(all) {
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(cfg.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const old = await reg.pushManager.getSubscription();
  const same = old && btoa(String.fromCharCode(...new Uint8Array(old.options.applicationServerKey ?? []))) === btoa(String.fromCharCode(...key));
  if (old && !same) await old.unsubscribe();
  const sub = same ? old : await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api(`rooms/${code}/push`, { subscription: sub.toJSON(), all }, token);
  $('notif').hidden = true;
  $('notif-toate').hidden = false;
  note('');
}
$('notif').onclick = (e) => busy(e.currentTarget, null, async () => {
  if ((await Notification.requestPermission()) !== 'granted') return note('Notificările sunt oprite din setările telefonului.');
  await subscribe(true).catch(() => { throw new Error('Notificările nu au putut fi pornite. Încearcă din nou.'); });
});

$('notif-all').onchange = async (e) => {
  const all = e.target.checked;
  try { await api(`rooms/${code}/push`, { all }, token); } catch (x) { e.target.checked = !all; note(x.message); }
};

// ---- pornire ----
navigator.serviceWorker?.register('/sw.js').catch(() => {});
const q = new URLSearchParams(location.search);
shared = q.get('url') || q.get('text') || '';
const first = cleanCode(q.get('c')) ?? (q.has('start') ? null : cleanCode(store.get('ultima')));
api('config').then((c) => {
  cfg = c;
  $('pin-l').hidden = !c.pin;
  $('direct-pin-l').hidden = !c.pin || Boolean(store.get('gazda'));
  first ? enter(first) : start();
}).catch((e) => start(e.message));
