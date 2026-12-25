export const $ = (id) => document.getElementById(id);

/** Creează un element; textul intră mereu ca text, niciodată ca HTML. */
export function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...children.filter((c) => c != null && c !== false));
  return n;
}

export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('karaoke:' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('karaoke:' + k, JSON.stringify(v)); } catch { /* fără stocare */ } },
  del(k) { try { localStorage.removeItem('karaoke:' + k); } catch { /* fără stocare */ } },
};

export async function api(path, body, token) {
  let res;
  try {
    res = await fetch('/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('Nu există conexiune la internet.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Ceva nu a mers.'), { status: res.status });
  return data;
}

/**
 * Starea camerei în timp real. Dacă WebSocket-ul este blocat (extensii, rețele de firmă),
 * trece singură pe cereri obișnuite la câteva secunde.
 */
export function live(code, token, { onState, onStatus, onGone }) {
  let ws = null, wait = 500, stopped = false, retry, alive, watchdog, poller, direct = false;
  const finish = () => { stopped = true; clearTimeout(retry); clearTimeout(watchdog); clearInterval(poller); clearInterval(alive); ws?.close(); };
  const gone = () => { if (!stopped) { finish(); onGone(); } };
  const poll = async (force) => {
    if (stopped || document.hidden || (direct && !force)) return;
    try {
      const s = await api(`rooms/${code}/state`, {}, token);
      if (stopped || (direct && !force)) return;
      onStatus(true);
      onState(s);
    } catch (e) {
      if (e.status === 404) gone(); else if (!stopped && !direct) onStatus(false);
    }
  };
  const startPolling = () => { if (!poller && !stopped) { poll(); poller = setInterval(() => poll(), 4000); } };
  const stopPolling = () => { clearInterval(poller); poller = null; };
  const open = () => {
    let mine;
    try { mine = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${code}/ws`); } catch { return startPolling(); }
    ws = mine;
    clearTimeout(watchdog);
    watchdog = setTimeout(() => { if (!direct) startPolling(); }, 2500);
    mine.onopen = () => {
      mine.send(JSON.stringify({ token: token ?? '' }));
      clearInterval(alive);
      alive = setInterval(() => mine.readyState === 1 && mine.send('ping'), 45000);
    };
    mine.onmessage = (e) => {
      if (stopped || e.data === 'pong') return;
      direct = true; wait = 500; stopPolling(); clearTimeout(watchdog);
      onStatus(true);
      onState(JSON.parse(e.data));
    };
    mine.onclose = (e) => {
      if (stopped || ws !== mine) return;
      clearInterval(alive);
      if (e.code === 4004) return gone();
      direct = false;
      startPolling(); // spune imediat dacă serverul răspunde sau nu
      retry = setTimeout(open, wait);
      wait = Math.min(wait * 2, 60000);
    };
  };
  open();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || stopped) return;
    if (ws && ws.readyState > 1) { clearTimeout(retry); open(); }
    poll();
  });
  return { refresh: (force) => poll(force === true), send: (m) => ws?.readyState === 1 && ws.send(JSON.stringify(m)), stop: finish };
}

/** Camera administrată de pe acest dispozitiv. Cheia vine după # și nu ajunge la server în adresă. */
export function hostSession() {
  const m = location.hash.match(/^#([A-Z2-9]{5})\.([\w-]{20,})$/);
  if (m) { store.set('gazda', { code: m[1], token: m[2] }); history.replaceState(null, '', location.pathname); }
  return m ? { code: m[1], token: m[2] } : store.get('gazda');
}

/**
 * Pornește o melodie dintr-un singur link: folosește camera administrată aici sau face una nouă.
 * Întoarce adresa ecranului pe care pornește.
 */
export async function quickStart(url, pin) {
  let g = store.get('gazda');
  if (g) {
    const s = await api(`rooms/${g.code}/state`, {}, g.token).catch((e) => { if (e.status === 404) return null; throw e; });
    if (!s?.host) g = null;
  }
  if (!g) {
    const r = await api('rooms', { name: '', pin });
    g = { code: r.code, token: r.hostToken };
    store.set('gazda', g);
  }
  await api(`rooms/${g.code}/playnow`, { url }, g.token);
  return '/ecran?acum=1';
}

/** Prima stare vine înainte ca serverul să recunoască gazda; dacă tot nu o recunoaște, cheia nu e bună. */
export function hostOnly(render, conn, lost) {
  let misses = 0;
  return (s) => {
    if (s.host) { misses = 0; return render(s); }
    if (++misses < 3) setTimeout(() => conn().refresh(true), 700);
    else { conn().stop(); lost(); }
  };
}

export function drawQr(node, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  node.innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
}

/** Rulează acțiunea unui buton: îl blochează și arată eroarea lângă el. */
export async function busy(button, out, fn) {
  if (button.disabled) return;
  button.disabled = true;
  if (out) { out.textContent = ''; out.className = 'eroare'; }
  try { await fn(); } catch (e) { if (out) out.textContent = e.message; else alert(e.message); } finally { button.disabled = false; }
}

export function plural(n, one, many) { return n === 1 ? `1 ${one}` : `${n} ${n >= 20 && (n % 100 >= 20 || n % 100 === 0) ? 'de ' : ''}${many}`; }
