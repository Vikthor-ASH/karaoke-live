// Partea „Pune melodii”, aceeași pentru invitați și pentru gazdă: linkuri, căutare, melodiile mele.
import { api, busy, el, plural, store } from './common.js';

const mine = () => (store.get('melodii') ?? []).filter((x) => /^[\w-]{11}$/.test(x?.vid));
const remember = (songs) => {
  const vids = new Set(songs.map((s) => s.vid));
  store.set('melodii', [...songs.map(({ vid, title }) => ({ vid, title })), ...mine().filter((x) => !vids.has(x.vid))].slice(0, 100));
};

export function mountAdder(root, { code, token, host = false, onDone }) {
  const picked = new Map();
  let tab = 'linkuri', canSearch = false, results = null;

  const links = el('textarea', { id: 'linkuri', rows: '3', autocomplete: 'off', placeholder: 'https://youtu.be/…\nhttps://youtu.be/…' });
  const name = host && el('input', { id: 'pentru', maxlength: '30', autocomplete: 'off', placeholder: 'Gazda' });
  const query = el('input', { id: 'cauta', autocomplete: 'off', enterkeyhint: 'search', placeholder: 'de exemplu: Holograf' });
  const list = el('ul', { class: 'coada alegeri' });
  const out = el('div', { class: 'rezultat', role: 'status' });
  const send = el('button', { class: 'tare', id: 'trimite' }, 'Pune în coadă');
  const findBtn = el('button', { type: 'submit' }, 'Caută');
  const findErr = el('p', { class: 'eroare', role: 'alert' });
  const outside = el('p', { class: 'stins' }, 'Se deschide YouTube. Apasă Distribuie la fiecare melodie, copiază linkul și lipește-le pe toate la „Linkuri”.');
  const tabs = el('div', { class: 'file', role: 'group', 'aria-label': 'De unde alegi' });
  const panes = {
    linkuri: el('label', {}, 'Linkuri YouTube, unul sau mai multe', links),
    cauta: el('div', { class: 'stiva' }, el('form', { class: 'stiva', onsubmit: find }, el('label', {}, 'Melodia sau artistul', query), findBtn, findErr), outside),
    ale: el('p', { class: 'stins' }, 'Melodiile puse de pe acest dispozitiv, ca să le alegi din nou.'),
  };

  function count() {
    const fromText = tab === 'linkuri' ? (links.value.match(/youtu/gi) ?? []).length : 0;
    const n = tab === 'linkuri' ? fromText : picked.size;
    send.textContent = n > 1 ? `Pune ${plural(n, 'melodie', 'melodii')} în coadă` : 'Pune în coadă';
    send.hidden = tab !== 'linkuri' && !picked.size;
  }
  function draw() {
    tabs.replaceChildren(...[['linkuri', 'Linkuri'], ['cauta', 'Caută'], ['ale', 'Ale mele']].map(([id, text]) =>
      el('button', { type: 'button', class: 'mic', 'aria-pressed': String(tab === id), onclick: () => { tab = id; picked.clear(); out.replaceChildren(); draw(); } }, text)));
    for (const [id, p] of Object.entries(panes)) p.hidden = id !== tab;
    outside.hidden = canSearch;
    findBtn.textContent = canSearch ? 'Caută' : 'Caută pe YouTube';
    const items = tab === 'ale' ? mine() : tab === 'cauta' ? results ?? [] : [];
    list.replaceChildren(...items.map((x) => {
      const box = el('input', { type: 'checkbox' });
      box.checked = picked.has(x.vid);
      box.onchange = () => { box.checked ? picked.set(x.vid, x) : picked.delete(x.vid); count(); };
      return el('li', {}, el('label', { class: 'bifa' }, box,
        el('img', { src: `https://i.ytimg.com/vi/${x.vid}/default.jpg`, alt: '', width: '80', height: '60', loading: 'lazy' }),
        el('span', {}, el('b', {}, x.title), x.channel && el('span', { class: 'stins' }, x.channel))));
    }));
    list.hidden = !items.length;
    if (tab === 'ale' && !items.length) panes.ale.textContent = 'Aici apar melodiile pe care le pui în coadă, ca să le alegi din nou data viitoare.';
    count();
  }
  function find(e) {
    e.preventDefault();
    const q = query.value.trim();
    if (!canSearch) return void window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent((q + ' karaoke versuri').trim()), '_blank', 'noopener');
    busy(findBtn, findErr, async () => {
      results = (await api(`rooms/${code}/search`, { q }, token)).items;
      picked.clear();
      draw();
      if (!results.length) findErr.textContent = 'Nu am găsit nimic. Încearcă alte cuvinte.';
    });
  }
  links.oninput = count;
  send.onclick = () => busy(send, null, async () => {
    out.replaceChildren();
    const url = tab === 'linkuri' ? links.value : [...picked.keys()].map((v) => 'https://youtu.be/' + v).join('\n');
    let r;
    try { r = await api(`rooms/${code}/add`, { url, ...(host && { name: name.value }) }, token); }
    catch (e) { out.replaceChildren(el('p', { class: 'eroare' }, e.message)); return; }
    remember(r.added);
    if (r.added.length) { links.value = ''; picked.clear(); }
    out.replaceChildren(
      ...r.added.map((s) => el('p', { class: 'bine' }, `Numărul ${s.n}: ${s.title}`)),
      ...r.failed.map((s) => el('p', { class: 'eroare' }, `${s.title ?? 'youtu.be/' + s.vid}: ${s.error}`)));
    draw();
    onDone?.();
  });

  root.replaceChildren(el('h2', {}, 'Pune melodii'), tabs, ...Object.values(panes), list,
    ...(host ? [el('label', {}, 'Cine cântă (opțional)', name)] : []), send, out);
  draw();
  return {
    update(s) { if (s.search !== canSearch) { canSearch = s.search; draw(); } },
    prefill(text) { tab = 'linkuri'; links.value = text; draw(); root.scrollIntoView(); },
  };
}
