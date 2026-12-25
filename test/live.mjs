// Verifică aplicația publicată, cu YouTube real. Creează o cameră de probă și o șterge la final.
import assert from 'node:assert/strict';
const base = process.argv[2];
const post = async (path, body, token) => {
  const r = await fetch(`${base}/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers: token ? { authorization: 'Bearer ' + token } : {} });
  return { status: r.status, ...(await r.json()) };
};
const page = await fetch(base + '/');
assert.equal(page.status, 200);
assert.match(page.headers.get('content-security-policy') ?? '', /frame-src https:\/\/www\.youtube\.com/);
for (const p of ['/ecran', '/gazda', '/ajutor', '/adauga.js', '/telefon.js', '/manifest.webmanifest', '/confidentialitate']) assert.equal((await fetch(base + p)).status, 200, p);
console.log('assetlinks:', (await (await fetch(base + '/.well-known/assetlinks.json')).json()).length);
const cfg = await (await fetch(base + '/api/config')).json();
console.log('config:', { sms: cfg.sms, pin: cfg.pin, push: Boolean(cfg.pushKey) });
if (cfg.pin) { console.log('Are PIN: proba cu cameră este sărită.'); process.exit(0); }
const r = await post('rooms', { name: 'Proba automata' });
assert.equal(r.status, 201);
const p = `rooms/${r.code}/`;
try {
  const a = await post(p + 'join', { name: 'Ana' });
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/${p}ws`);
  let state;
  ws.onmessage = (e) => (state = JSON.parse(e.data));
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  ws.send(JSON.stringify({ token: a.token }));
  const s = await post(p + 'add', { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' }, a.token);
  console.log('YouTube:', s.status, s.title ?? s.error);
  assert.equal(s.status, 201);
  assert.equal((await post(p + 'add', { url: 'https://youtu.be/zzzzzzzzzzz' }, a.token)).status, 422);
  const st = await post(p + 'state', {}, r.hostToken);
  assert.equal(st.host, true);
  assert.equal(st.queue.length, 1);
  const t = Date.now();
  await post(p + 'vote', { n: s.n, on: true }, a.token);
  while (state?.queue?.[0]?.votes !== 1) { assert.ok(Date.now() - t < 5000, 'votul nu a ajuns'); await new Promise((x) => setTimeout(x, 20)); }
  console.log('vot vizibil după', Date.now() - t, 'ms');
  ws.close();
  for (const [vid, duration] of [['dQw4w9WgXcQ', 213], ['YnopHCL1Jk8', 215], ['fJ9rUzIMcZQ', 360]]) {
    const n = await post(p + 'playnow', { url: 'https://youtu.be/' + vid }, r.hostToken);
    const l = n.n ? await post(p + 'lyrics', { n: n.n, duration }, r.hostToken) : n;
    // Doar numere în jurnal, niciodată versurile.
    console.log('versuri:', n.title ?? n.error, '|', l.items?.map((x) => `${x.artist} - ${x.track}, ${x.duration}s, ${x.lines.length} rânduri`)[0] ?? l.error ?? 'negăsite');
  }
} finally {
  assert.equal((await post(p + 'host', { type: 'close' }, r.hostToken)).status, 200);
}
console.log('LIVE OK');
