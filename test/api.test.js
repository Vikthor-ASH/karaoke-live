// Pornește serverul adevărat (workerd local) cu un YouTube și un gateway SMS simulate.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const VID = (i) => 'song' + String(i).padStart(7, '0');
const url = (i) => `https://youtu.be/${VID(i)}`;
const smsOut = [];
let smsDown = false;
let searches = 0;
let pushes = 0;
let fake;
const procs = [];

before(async () => {
  fake = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/oembed') {
      const v = u.searchParams.get('url').split('v=')[1];
      if (v === VID(401)) return res.writeHead(401).end();
      if (v === VID(404)) return res.writeHead(404).end();
      return res.end(JSON.stringify({ title: 'Titlu ' + v }));
    }
    if (u.pathname === '/lyr/search')
      return res.end(JSON.stringify([{ id: 9, trackName: 'Titlu ' + VID(1), artistName: 'Titlu', duration: 19, syncedLyrics: '[00:01.00]la\n[00:02.00]la la\n[00:03.00]la la la' }]));
    if (u.pathname === '/push') {
      pushes += 1;
      return res.writeHead(201).end();
    }
    if (u.pathname === '/yt/search') {
      searches += 1;
      return res.end(JSON.stringify({ items: [{ id: { videoId: VID(1) }, snippet: { title: 'Rock &amp; &quot;Roll&quot; it&#39;s', channelTitle: 'Sing' } }] }));
    }
    let b = '';
    req.on('data', (d) => (b += d)).on('end', () => {
      if (smsDown) return res.writeHead(500).end();
      if (u.pathname === '/sms/messages') smsOut.push({ ...JSON.parse(b), auth: req.headers.authorization });
      if (u.pathname === '/sms/webhooks') smsOut.push({ hook: JSON.parse(b) });
      res.writeHead(202).end('{}');
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => fake.once('listening', r));
  const f = `http://127.0.0.1:${fake.address().port}`;
  await Promise.all([
    start(8801, { OEMBED: f + '/oembed', LYRICS_API: f + '/lyr', PUSH_VIA: f + '/push' }),
    start(8802, { OEMBED: f + '/oembed', SMS_API: f + '/sms', SMS_USER: 'u', SMS_PASS: 'p', SMS_SIGNING_KEY: 'cheie', SMS_NUMBER: '0700000000', ADMIN_PIN: '4321', YT_API_KEY: 'k', YT_API: f + '/yt' }),
  ]);
});
after(() => {
  for (const p of procs) process.kill(-p.pid, 'SIGKILL');
  fake.close();
});

async function start(port, vars) {
  const args = ['wrangler', 'dev', '--port', port, '--inspector-port', port + 100, '--ip', '127.0.0.1', '--persist-to', mkdtempSync(join(tmpdir(), 'kar-'))];
  for (const [k, v] of Object.entries(vars)) args.push('--var', `${k}:${v}`);
  const p = spawn('npx', args.map(String), { detached: true, stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  procs.push(p);
  for (let i = 0; i < 120; i++) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('serverul nu a pornit');
}

const call = async (port, path, body, token, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
    method: 'POST', body: JSON.stringify(body ?? {}), headers: { ...(token && { authorization: 'Bearer ' + token }), ...headers },
  });
  return { status: r.status, ...(await r.json()) };
};
const A = (...a) => call(8801, ...a);
const S = (...a) => call(8802, ...a);
const until = async (fn) => {
  for (let i = 0; i < 60; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('nu s-a întâmplat la timp');
};
async function socket(port, code, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/rooms/${code}/ws`);
  const s = { ws, state: null };
  ws.on('message', (d) => (s.state = JSON.parse(d)));
  await new Promise((r, j) => ws.once('open', r).once('error', j));
  if (token) ws.send(JSON.stringify({ token }));
  await until(() => s.state && (!token || s.state.me || s.state.host));
  return s;
}
const room = async () => {
  const r = await A('rooms', { name: 'Petrecere' });
  const p = `rooms/${r.code}/`;
  const join = async (name) => (await A(p + 'join', { name })).token;
  return { ...r, p, join, host: (b) => A(p + 'host', b, r.hostToken) };
};

test('FR-001/003/005/006 două telefoane văd aceeași coadă și același vot', async () => {
  const r = await room();
  const [ana, dan] = [await r.join('Ana'), await r.join('Dan')];
  const [a, d] = [await socket(8801, r.code, ana), await socket(8801, r.code, dan)];
  assert.equal((await A(r.p + 'add', { url: url(1) }, ana)).status, 201);
  assert.equal((await A(r.p + 'add', { url: url(2) }, dan)).status, 201);
  const t0 = Date.now();
  await A(r.p + 'vote', { n: 2, on: true }, ana);
  await A(r.p + 'vote', { n: 2, on: true }, ana); // al doilea vot nu se numără
  await until(() => a.state.queue[0]?.n === 2 && d.state.queue[0]?.n === 2);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(d.state.queue[0].votes, 1);
  assert.equal(a.state.queue[0].voted, true);
  assert.equal(d.state.queue[0].voted, false);
  assert.equal(d.state.queue[0].title, 'Titlu ' + VID(2));
  a.ws.close(); d.ws.close();
});

test('FR-003/004 refuzuri cu explicație și mai multe melodii de persoană', async () => {
  const r = await room();
  const t = await r.join('Ana');
  const add = (i, tok = t) => A(r.p + 'add', { url: url(i) }, tok);
  assert.match((await add(401)).error, /nu permite/);
  assert.match((await add(404)).error, /nu există/);
  assert.equal((await A(r.p + 'add', { url: 'https://vimeo.com/1' }, t)).status, 400);
  for (let i = 1; i <= 10; i++) assert.equal((await add(i)).status, 201);
  assert.match((await add(11)).error, /cel mult 10/);
  assert.match((await add(1, await r.join('Dan'))).error, /numărul 1/);
});

test('FR-013 mai multe linkuri odată, cu motiv pentru fiecare refuz', async () => {
  const r = await room();
  const t = await r.join('Ana');
  const a = await A(r.p + 'add', { url: [url(1), url(2), url(401), url(1), 'karaokeabcd', url(3)].join('\n') }, t);
  assert.equal(a.status, 201);
  assert.deepEqual(a.added.map((x) => x.vid), [VID(1), VID(2), VID(3)]);
  assert.deepEqual(a.failed.map((x) => x.vid), [VID(401)]);
  const b = await A(r.p + 'add', { url: `${url(1)} ${url(2)}` }, t);
  assert.equal(b.status, 409);
  assert.equal(b.failed.length, 2);
});

test('FR-014 gazda administrează: adaugă pentru altcineva, alege următoarea, pauză; invitatul nu poate', async () => {
  const r = await room();
  const ana = await r.join('Ana');
  await A(r.p + 'add', { url: [1, 2, 3].map(url).join(' ') }, ana);
  assert.equal((await A(r.p + 'add', { url: url(4), name: 'Bunica' }, r.hostToken)).status, 201);
  assert.equal((await A(r.p + 'add', { url: url(5), name: 'Altcineva' }, ana)).status, 201);
  const state = () => A(r.p + 'state', {}, r.hostToken);
  await r.host({ type: 'advance', from: null });
  await r.host({ type: 'next', n: 3 });
  let s = await state();
  assert.equal(s.queue[0].n, 3);
  assert.equal(s.queue.filter((x) => x.status === 'next').length, 1);
  assert.equal(s.queue.find((x) => x.n === 4).by, 'Bunica');
  assert.equal(s.queue.find((x) => x.n === 5).by, 'Ana', 'invitatul nu poate semna ca altcineva');
  await r.host({ type: 'pause', on: true });
  assert.equal((await state()).paused, true);
  await r.host({ type: 'advance', from: 1 });
  s = await state();
  assert.equal(s.paused, false);
  assert.equal(s.playing.n, 3);
  for (const type of ['pause', 'next']) assert.equal((await A(r.p + 'host', { type, n: 2, on: true }, ana)).status, 403);
  const g = await A(r.p + 'state', {}, ana);
  assert.equal(g.me.name, 'Ana');
  assert.equal(g.members, undefined);
  assert.equal((await A(r.p + 'search', { q: 'abba' })).status, 401);
  assert.equal((await A(r.p + 'search', { q: 'abba' }, ana)).status, 409, 'fără cheie, căutarea este oprită');
});

test('FR-016 un link pornește imediat, iar coada rămâne; doar gazda poate', async () => {
  const r = await room();
  const ana = await r.join('Ana');
  await A(r.p + 'add', { url: `${url(1)} ${url(2)}` }, ana);
  await r.host({ type: 'advance', from: null });
  assert.equal((await A(r.p + 'playnow', { url: url(3) }, ana)).status, 403);
  assert.equal((await A(r.p + 'playnow', { url: url(3) }, r.hostToken)).status, 201);
  let s = await A(r.p + 'state', {}, r.hostToken);
  assert.equal(s.playing.vid, VID(3));
  assert.deepEqual(s.queue.map((x) => x.vid), [VID(2)]);
  assert.equal((await A(r.p + 'playnow', { url: url(2) }, r.hostToken)).n, 2, 'o melodie din coadă nu se dublează');
  s = await A(r.p + 'state', {}, r.hostToken);
  assert.equal(s.playing.n, 2);
  assert.equal(s.queue.length, 0);
  assert.equal((await A(r.p + 'playnow', { url: url(404) }, r.hostToken)).status, 422);
});

test('FR-017 toți cei care au cerut primesc un anunț la fiecare melodie', async () => {
  const r = await room();
  const key = crypto.createECDH('prime256v1');
  key.generateKeys();
  const sub = (i) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + i, keys: { p256dh: key.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } });
  const [a, b, c] = [await r.join('A'), await r.join('B'), await r.join('C')];
  await A(r.p + 'push', { subscription: sub(1), all: true }, a);
  await A(r.p + 'push', { subscription: sub(2), all: true }, b);
  await A(r.p + 'push', { subscription: sub(3), all: false }, c);
  assert.equal((await A(r.p + 'state', {}, a)).me.all, true);
  pushes = 0;
  await A(r.p + 'playnow', { url: url(1) }, r.hostToken);
  await until(() => pushes >= 2);
  await new Promise((x) => setTimeout(x, 400));
  assert.equal(pushes, 2);
  await A(r.p + 'push', { all: false }, b);
  pushes = 0;
  await A(r.p + 'playnow', { url: url(2) }, r.hostToken);
  await until(() => pushes >= 1);
  await new Promise((x) => setTimeout(x, 400));
  assert.equal(pushes, 1);
});

test('FR-018 versurile și reglajul lor sunt doar pentru gazdă', async () => {
  const r = await room();
  const ana = await r.join('Ana');
  await A(r.p + 'playnow', { url: url(1) }, r.hostToken);
  assert.equal((await A(r.p + 'lyrics', { n: 1, duration: 19 }, ana)).status, 403);
  const l = await A(r.p + 'lyrics', { n: 1, duration: 19 }, r.hostToken);
  assert.equal(l.items[0].id, 9);
  assert.equal(l.items[0].lines.length, 3);
  await r.host({ type: 'lyrics', vid: VID(1), id: 9, ms: 1500, on: true });
  assert.deepEqual((await A(r.p + 'state', {}, r.hostToken)).lyrics, { id: 9, ms: 1500, on: true });
  assert.equal((await A(r.p + 'state', {}, ana)).lyrics, undefined);
  assert.equal((await r.host({ type: 'lyrics', vid: VID(1), ms: 1e9, on: true })).status, 400);
});

test('căutarea YouTube folosește memoria și decodează titlurile', async () => {
  const r = await S('rooms', { pin: '4321' });
  const go = () => S(`rooms/${r.code}/search`, { q: 'ABBA' }, r.hostToken);
  const a = await go();
  assert.deepEqual(a.items, [{ vid: VID(1), title: 'Rock & "Roll" it\'s', channel: 'Sing' }]);
  await go();
  assert.equal(searches, 1);
});

test('FR-008 avansarea este o singură dată, iar următoarea melodie rămâne fixată', async () => {
  const r = await room();
  const [ana, dan] = [await r.join('Ana'), await r.join('Dan')];
  for (const [i, t] of [[1, ana], [2, ana], [3, dan]]) await A(r.p + 'add', { url: url(i) }, t);
  const h = await socket(8801, r.code, r.hostToken);
  await r.host({ type: 'advance', from: null });
  await until(() => h.state.playing?.n === 1);
  assert.equal(h.state.queue[0].n, 3, 'Ana tocmai cântă, deci urmează Dan');
  assert.equal(h.state.queue[0].status, 'next');
  await A(r.p + 'vote', { n: 2, on: true }, dan);
  await until(() => h.state.queue.find((s) => s.n === 2).votes === 1);
  assert.equal(h.state.queue[0].n, 3);
  await Promise.all([r.host({ type: 'advance', from: 1 }), r.host({ type: 'advance', from: 1 })]);
  await until(() => h.state.playing?.n === 3);
  await r.host({ type: 'advance', from: 3 });
  await until(() => h.state.playing?.n === 2);
  await r.host({ type: 'advance', from: 2 });
  await until(() => h.state.playing === null);
  h.ws.close();
});

test('FR-009/SEC-001 clientul nu poate face acțiunile gazdei', async () => {
  const r = await room();
  const [ana, dan] = [await r.join('Ana'), await r.join('Dan')];
  await A(r.p + 'add', { url: url(1) }, ana);
  for (const tok of [ana, undefined, 'fals']) assert.equal((await A(r.p + 'host', { type: 'advance', from: null }, tok)).status, 403);
  assert.equal((await A(r.p + 'remove', { n: 1 }, dan)).status, 403);
  assert.equal((await A(r.p + 'add', { url: url(2) })).status, 401);
  assert.equal((await A(r.p + 'vote', { n: 1, on: true }, 'fals')).status, 401);
  const other = await room();
  assert.equal((await A(r.p + 'host', { type: 'close' }, other.hostToken)).status, 403, 'gazda altei camere');
  const h = await socket(8801, r.code, r.hostToken);
  await r.host({ type: 'block', id: h.state.members.find((m) => m.name === 'Ana').id });
  await until(() => h.state.queue.length === 0);
  assert.equal((await A(r.p + 'add', { url: url(3) }, ana)).status, 403);
  await r.host({ type: 'close' });
  assert.equal((await A(r.p + 'join', { name: 'X' })).status, 404);
  assert.equal((await A('rooms', {}, null, { origin: 'https://evil.ro' })).status, 403);
});

let hookId = 0;
const inbound = (message, sender = '+40711111111', { key = 'cheie', at = Date.now(), id = ++hookId } = {}) => {
  const raw = JSON.stringify({ id: 'e' + id, event: 'sms:received', payload: { messageId: 'm' + id, message, sender } });
  const ts = String(Math.floor(at / 1000));
  return fetch('http://127.0.0.1:8802/api/sms/webhook', {
    method: 'POST', body: raw,
    headers: { 'x-timestamp': ts, 'x-signature': crypto.createHmac('sha256', key).update(raw + ts).digest('hex') },
  }).then((r) => r.status);
};
const lastTo = (p) => smsOut.filter((m) => m.phoneNumbers?.[0] === p).at(-1)?.textMessage.text;

test('SMS: cod, vot unic, „urmezi tu” o singură dată, ACUM, STOP, semnătură', async () => {
  assert.equal((await S('rooms', { pin: 'x' })).status, 403);
  const r = await S('rooms', { name: 'Bar', pin: '4321' });
  const p = `rooms/${r.code}/`;
  const enter = async (name, phone) => {
    const j = await S(p + 'join', { name, phone, consent: true });
    assert.equal(j.pending, true, j.error);
    const code = lastTo(j.phone).match(/\d{6}/)[0];
    assert.equal((await S(p + 'verify', { phone, code: code === '000000' ? '111111' : '000000' })).status, 400);
    return (await S(p + 'verify', { phone, code })).token;
  };
  assert.equal((await S(p + 'join', { name: 'Ana', phone: '0711111111' })).status, 400, 'fără acord');
  const ana = await enter('Ana', '0711111111');
  const dan = await enter('Dan', '0722222222');
  assert.ok(ana && dan);
  await S(p + 'add', { url: url(1) }, ana);
  await S(p + 'add', { url: url(2) }, dan);

  await S(p + 'vote', { n: 2, on: true }, ana);
  assert.equal(await inbound('VOT 2'), 200);
  const h = await socket(8802, r.code, r.hostToken);
  assert.equal(h.state.queue.find((s) => s.n === 2).votes, 1, 'aplicația și SMS-ul sunt aceeași persoană');
  assert.match(lastTo('+40711111111'), /Ai votat deja/);

  assert.equal(await inbound(`VOT ${r.code} 1`, '+40733333333', { id: 'dublu' }), 200);
  assert.equal(await inbound(`VOT ${r.code} 1`, '+40733333333', { id: 'dublu' }), 200);
  await until(() => h.state.queue.find((s) => s.n === 1).votes === 1);
  assert.equal(smsOut.filter((m) => m.phoneNumbers?.[0] === '+40733333333').length, 1);

  assert.equal(await inbound('VOT 1', '+40711111111', { key: 'alta' }), 401);
  assert.equal(await inbound('VOT 1', '+40711111111', { at: Date.now() - 3600e3 }), 401);

  await S(p + 'host', { type: 'advance', from: null }, r.hostToken);
  const first = h.state.queue[0];
  await until(() => h.state.playing);
  const nextPhone = h.state.playing.by === 'Ana' ? '+40722222222' : '+40711111111';
  await until(() => /^Urmezi tu/.test(lastTo(nextPhone)));
  await inbound('ACUM');
  assert.match(lastTo('+40711111111'), /^Acum: .*Urmeaza:/);
  await S(p + 'host', { type: 'advance', from: h.state.playing.n }, r.hostToken);
  await until(() => h.state.queue.length === 0);
  await new Promise((s) => setTimeout(s, 300));
  assert.equal(smsOut.filter((m) => /^(Urmezi|E randul)/.test(m.textMessage?.text ?? '') && m.phoneNumbers[0] === nextPhone).length, 1);
  assert.ok(first);

  assert.ok(!/\+407|07\d{8}/.test(JSON.stringify(h.state).replace('0700000000', '')), 'SEC-002: fără numere în stare');
  await inbound('STOP');
  const n = smsOut.length;
  assert.equal((await S(p + 'join', { name: 'Ana', phone: '0711111111', consent: true })).status, 409);
  assert.equal(smsOut.length, n);

  smsDown = true;
  assert.equal((await S(p + 'join', { name: 'E', phone: '0744444444', consent: true })).status, 502);
  await until(() => h.state.smsOk === false);
  smsDown = false;
  assert.equal((await S('admin/sms-setup', { pin: 'gresit' })).status, 403);
  assert.equal((await S('admin/sms-setup', { pin: '4321' })).status, 200);
  assert.match(smsOut.at(-1).hook.url, /\/api\/sms\/webhook$/);
  h.ws.close();
});

test('codul SMS se blochează după 5 greșeli', async () => {
  const r = await S('rooms', { pin: '4321' });
  const p = `rooms/${r.code}/`;
  await S(p + 'join', { name: 'Z', phone: '0755555555', consent: true });
  const good = lastTo('+40755555555').match(/\d{6}/)[0];
  const bad = good === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await S(p + 'verify', { phone: '0755555555', code: bad })).status, 400);
  assert.equal((await S(p + 'verify', { phone: '0755555555', code: good })).status, 429);
});
