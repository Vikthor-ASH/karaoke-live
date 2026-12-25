import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as ece from 'http_ece';
import { DEFAULT_CFG, announcement, audience, cleanTitle, mergeCfg, normalizePhone, orderedQueue, parseLrc, parseSms, parseYouTubeId, rankLyrics } from '../src/logic.js';
import { createVapid, encrypt, validSubscription, vapidHeader } from '../src/push.js';
import { safeEqual } from '../src/util.js';

const ID = 'dQw4w9WgXcQ';

test('FR-003 recunoaște linkurile YouTube obișnuite', () => {
  for (const u of [
    `https://www.youtube.com/watch?v=${ID}`, `youtube.com/watch?list=x&v=${ID}&t=3`, `https://youtu.be/${ID}?si=abc`,
    `https://m.youtube.com/shorts/${ID}`, `https://music.youtube.com/watch?v=${ID}`, `Ascultă: https://youtu.be/${ID} super`,
  ]) assert.equal(parseYouTubeId(u), ID, u);
  for (const u of ['', null, 'https://vimeo.com/123', `https://youtube.com.evil.ro/watch?v=${ID}`, 'https://youtube.com/@canal', 'https://youtu.be/scurt'])
    assert.equal(parseYouTubeId(u), null, String(u));
});

test('FR-002 numerele ajung la aceeași formă; restul se refuză', () => {
  for (const p of ['0712 345 678', '+40712345678', '0040712345678', '40712-345-678']) assert.equal(normalizePhone(p), '+40712345678');
  for (const p of ['0212345678', '+4071234567', '+12025550123', 'abc', '']) assert.equal(normalizePhone(p), null, p);
});

test('FR-005/FR-010 comenzile SMS', () => {
  assert.deepEqual(parseSms(' vot 12 '), { cmd: 'vote', n: 12 });
  assert.deepEqual(parseSms('Vot abcde 7'), { cmd: 'vote', room: 'ABCDE', n: 7 });
  assert.deepEqual(parseSms('acum'), { cmd: 'now' });
  assert.deepEqual(parseSms('STOP'), { cmd: 'stop' });
  assert.equal(parseSms('salut, vii diseară?'), null);
  assert.equal(parseSms('stopover la Viena'), null);
});

test('regula de ordine dă exact exemplul din specificație', () => {
  const now = 100 * 60000;
  const song = (n, by, votes, waited, status = 'queued') => ({ n, by, votes: Array(votes).fill('x'), at: now - waited * 60000, status, playedAt: status === 'done' ? 1 : 0 });
  const q = orderedQueue([song(1, 'ana', 0, 90, 'done'), song(2, 'ana', 8, 10), song(3, 'mihai', 5, 20), song(4, 'ioana', 2, 40)], now, DEFAULT_CFG);
  assert.deepEqual(q.map((s) => [s.by, s.score]), [['mihai', 7], ['ioana', 6], ['ana', 4]]);
});

test('melodia fixată rămâne prima, iar egalitatea o câștigă cine s-a înscris primul', () => {
  const s = (n, votes, status, at) => ({ n, by: 'p' + n, votes: Array(votes).fill('x'), at, status, playedAt: 0 });
  assert.deepEqual(orderedQueue([s(1, 1, 'queued', 5), s(2, 9, 'queued', 5), s(3, 0, 'next', 5), s(4, 1, 'queued', 4)], 10, DEFAULT_CFG).map((x) => x.n), [3, 2, 4, 1]);
});

test('setările în afara limitelor sunt refuzate', () => {
  assert.equal(mergeCfg(DEFAULT_CFG, { waitMinutes: 0 }), null);
  assert.equal(mergeCfg(DEFAULT_CFG, { recentPenalty: 'x' }), null);
  assert.equal(mergeCfg(DEFAULT_CFG, { recentPenalty: 3 }).recentPenalty, 3);
});

test('safeEqual', () => {
  assert.ok(safeEqual('abc', 'abc'));
  for (const [a, b] of [['abc', 'abd'], ['abc', ''], ['', 'abc'], ['abc', 'abcabc']]) assert.ok(!safeEqual(a, b));
});

test('FR-007 notificarea criptată este citită de o implementare independentă', async () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const body = await encrypt(sub, 'Urmezi tu! ăîșț');
  const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ua, authSecret: auth.toString('base64url') });
  assert.equal(plain.toString(), 'Urmezi tu! ăîșț');

  const vapid = await createVapid();
  const [, t, k] = (await vapidHeader(sub.endpoint, vapid, 'https://example.com')).match(/^vapid t=(.+), k=(.+)$/);
  const [h, p, s] = t.split('.');
  const raw = Buffer.from(k, 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://fcm.googleapis.com');

  assert.ok(validSubscription(sub));
  for (const endpoint of ['https://example.com/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.ro/x', 'https://169.254.169.254/'])
    assert.equal(validSubscription({ ...sub, endpoint }), null, endpoint);
});

test('FR-017 anunțul spune ce se cântă și ordinea; cine are mesajul lui nu îl primește', () => {
  const name = (id) => ({ a: 'Ana', d: 'Dan' })[id];
  const q = [1, 2, 3, 4, 5].map((n) => ({ title: 'P' + n, by: 'd' }));
  assert.deepEqual(announcement({ title: 'X', by: 'a' }, q, name), { title: 'Acum: X (Ana)', body: 'Urmează: 1. P1 (Dan) · 2. P2 (Dan) · 3. P3 (Dan) · și încă 2' });
  assert.match(announcement({ title: 'X', by: 'a' }, [], name).body, /goală/);
  const m = (id, o) => ({ id, all: true, blocked: false, push: [{}], ...o });
  assert.deepEqual(audience({ 1: m('1'), 2: m('2'), 3: m('3', { all: false }), 4: m('4', { blocked: true }), 5: m('5', { push: [] }) }, ['2', undefined]).map((x) => x.id), ['1']);
});

test('FR-018 titlurile YouTube sunt curățate pentru căutarea versurilor', () => {
  for (const [a, b] of [
    ['Formația - Piesa Mea (Official Video) [HD]', 'Formația - Piesa Mea'], ['Formația - Piesa (Live la Cluj)', 'Formația - Piesa (Live la Cluj)'],
    ['Piesa Mea | Official Music Video', 'Piesa Mea'], ['Ana feat. Dan - Piesa', 'Ana'], ['Karaoke', 'Karaoke'],
  ]) assert.equal(cleanTitle(a), b);
});

test('FR-018 fișierul cu timpi este citit corect', () => {
  assert.deepEqual(parseLrc('[ar:X]\n[00:12.50]unu\n[01:02.3][00:05.00]doi\ntext fără timp\n[00:20.00]'), [
    { t: 5, text: 'doi' }, { t: 12.5, text: 'unu' }, { t: 20, text: '' }, { t: 62.3, text: 'doi' }]);
});

test('FR-018 versurile altei melodii sunt refuzate, iar durata apropiată câștigă', () => {
  const lrc = '[00:01.00]a\n[00:02.00]b\n[00:03.00]c';
  const r = (id, trackName, artistName, duration, o) => ({ id, trackName, artistName, duration, syncedLyrics: lrc, ...o });
  const all = [r(1, 'Piesa Mea', 'Formatia', 250), r(2, 'Piesa Mea', 'Formația', 200), r(3, 'Alta Piesă', 'Formația', 200), r(4, 'Piesa Mea', 'Cu Totul Altcineva', 320),
    r(5, 'Piesa Mea', 'Formația', 200, { syncedLyrics: null }), r(6, 'Piesa Mea', 'Formația', 200, { instrumental: true })];
  assert.deepEqual(rankLyrics('Formația - Piesa Mea (Official Video)', 201, all).map((x) => x.id), [2, 1]);
  assert.deepEqual(rankLyrics('Cu totul altceva', 0, all), []);
  assert.deepEqual(rankLyrics('x', 0, { eroare: 1 }), []);
});
