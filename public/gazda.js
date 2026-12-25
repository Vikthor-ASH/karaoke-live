import { $, api, busy, drawQr, el, hostOnly, hostSession, live, plural, store } from './common.js';
import { mountAdder } from './adauga.js';

const host = hostSession();
let state = null, conn = null;
const none = (t, d) => { $('panou').hidden = true; $('fara').hidden = false; $('fara-t').textContent = t; $('fara-d').textContent = d; $('fara-a').hidden = false; };
const post = (path, body) => async () => { await api(`rooms/${host.code}/${path}`, body, host.token); conn.refresh(); };
const click = (path, body) => (e) => busy(e.currentTarget, $('alerta'), post(path, typeof body === 'function' ? body() : body));

function render(s) {
  state = s;
  $('fara').hidden = true;
  $('panou').hidden = false;
  document.title = `${s.name} · Panoul gazdei`;
  $('nume').textContent = s.name;
  $('cod').textContent = s.code;
  $('cati').textContent = plural(s.people, 'participant', 'participanți');
  $('acum-t').textContent = s.playing?.title ?? 'Încă nimic';
  $('acum-c').textContent = s.playing ? s.playing.by + (s.paused ? ' · pauză' : '') : '';
  $('pauza').disabled = !s.playing;
  $('pauza').textContent = s.paused ? 'Continuă' : 'Pauză';
  $('sari').disabled = !s.playing && !s.queue.length;
  $('coada-t').textContent = s.queue.length ? `În coadă: ${plural(s.queue.length, 'melodie', 'melodii')}` : 'Coada e goală';
  $('coada').replaceChildren(...s.queue.map((x) => el('li', { class: 'bon' + (x.status === 'next' ? ' fix' : '') },
    el('div', { class: 'nr' }, String(x.n)),
    el('div', { class: 'ce' }, el('b', {}, x.title), el('span', { class: 'stins' }, `${x.by} · ${plural(x.votes, 'vot', 'voturi')}${x.status === 'next' ? ' · urmează' : ''}`),
      el('div', { class: 'rand' },
        el('button', { class: 'mic', onclick: click('host', { type: 'play', n: x.n }) }, 'Pornește acum'),
        x.status !== 'next' && el('button', { class: 'mic', onclick: click('host', { type: 'next', n: x.n }) }, 'Pune următoarea'),
        el('button', { class: 'mic', onclick: click('remove', { n: x.n }) }, 'Scoate'))))));
  $('oameni').replaceChildren(...s.members.map((p) => el('li', { class: 'rand intins' }, el('span', {}, p.name),
    el('button', { class: 'mic', onclick: click('host', { type: p.blocked ? 'unblock' : 'block', id: p.id }) }, p.blocked ? 'Deblochează' : 'Blochează'))));
  if (!$('reguli').contains(document.activeElement)) for (const [k, v] of Object.entries(s.cfg)) $('reguli').elements[k].value = v;
  adder.update(s);
}

const copy = (text) => async (e) => { const b = e.currentTarget; await navigator.clipboard.writeText(text); b.textContent = 'Copiat'; };
let adder;
if (!host) none('Nu administrezi nicio cameră', 'Deschide o cameră sau scanează codul de administrare de pe calculator.');
else {
  adder = mountAdder($('adauga'), { ...host, host: true, onDone: () => conn.refresh() });
  const guest = `${location.origin}/?c=${host.code}`, admin = `${location.origin}/gazda#${host.code}.${host.token}`;
  drawQr($('qr-i'), guest);
  $('cp-i').onclick = copy(guest);
  $('cp-g').onclick = copy(admin);
  $('arata').onclick = () => { $('admin').hidden = !$('admin').hidden; if (!$('admin').hidden) drawQr($('qr-g'), admin); $('arata').textContent = $('admin').hidden ? 'Arată codul pentru administrare' : 'Ascunde codul pentru administrare'; };
  $('pauza').onclick = click('host', () => ({ type: 'pause', on: !state.paused }));
  $('sari').onclick = click('host', () => ({ type: 'advance', from: state.playing?.n ?? null }));
  $('reguli').onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, $('reguli-e'), async () => {
      await post('host', { type: 'cfg', cfg: Object.fromEntries(new FormData(e.target)) })();
      $('reguli-e').className = 'bine';
      $('reguli-e').textContent = 'Reguli salvate.';
    });
  };
  $('inchide').onclick = (e) => { if (confirm('Închizi camera? Coada, numele și numerele se șterg definitiv.')) busy(e.currentTarget, $('alerta'), () => api(`rooms/${host.code}/host`, { type: 'close' }, host.token)); };
  const lost = () => { store.del('gazda'); none('Camera s-a închis', 'Datele au fost șterse. Poți deschide alta.'); };
  conn = live(host.code, host.token, {
    onState: hostOnly(render, () => conn, lost),
    onStatus(ok) { $('offline').hidden = ok; },
    onGone: lost,
  });
}
