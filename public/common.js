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

/** Conexiune care se reface singură. Întoarce o funcție de trimitere. */
export function live(code, token, { onState, onStatus, onGone }) {
  let ws, wait = 500, stopped = false, timer, alive;
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${code}/ws`);
    ws.onopen = () => {
      wait = 500;
      ws.send(JSON.stringify({ token: token ?? '' }));
      onStatus(true);
      clearInterval(alive);
      alive = setInterval(() => ws.readyState === 1 && ws.send('ping'), 45000);
    };
    ws.onmessage = (e) => { if (e.data !== 'pong') onState(JSON.parse(e.data)); };
    ws.onclose = async (e) => {
      clearInterval(alive);
      if (stopped) return;
      if (e.code === 4004) { stopped = true; return onGone(); }
      onStatus(false);
      timer = setTimeout(open, wait);
      wait = Math.min(wait * 2, 10000);
    };
  };
  open();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !stopped && ws.readyState > 1) { clearTimeout(timer); open(); }
  });
  return {
    send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)),
    stop: () => { stopped = true; clearTimeout(timer); ws.close(); },
  };
}

/** Rulează acțiunea unui buton: îl blochează și arată eroarea lângă el. */
export async function busy(button, out, fn) {
  if (button.disabled) return;
  button.disabled = true;
  if (out) { out.textContent = ''; out.className = 'eroare'; }
  try { await fn(); } catch (e) { if (out) out.textContent = e.message; else alert(e.message); } finally { button.disabled = false; }
}

export function plural(n, one, many) { return n === 1 ? `1 ${one}` : `${n} ${n >= 20 && (n % 100 >= 20 || n % 100 === 0) ? 'de ' : ''}${many}`; }
