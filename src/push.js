// Web Push fără biblioteci: VAPID (RFC 8292) și criptare aes128gcm (RFC 8291).
import { b64url, fromB64url } from './util.js';

const enc = new TextEncoder();
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const DH = { name: 'ECDH', namedCurve: 'P-256' };

// Serverul trimite doar către serviciile de push cunoscute, nu către orice adresă primită.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([\w-]+\.)*push\.apple\.com$/,
  /^([\w-]+\.)*push\.services\.mozilla\.com$/,
  /^([\w-]+\.)*notify\.windows\.com$/,
];

export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    if (url.protocol !== 'https:' || url.port || !PUSH_HOSTS.some((r) => r.test(url.hostname))) return null;
    if (fromB64url(sub.keys.p256dh).length !== 65 || fromB64url(sub.keys.auth).length !== 16) return null;
    return { endpoint: url.href, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  } catch {
    return null;
  }
}

export async function createVapid() {
  const pair = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  return {
    publicKey: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)),
    jwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8),
  );
}

export async function encrypt(sub, text) {
  const clientPub = fromB64url(sub.keys.p256dh);
  const auth = fromB64url(sub.keys.auth);
  const pair = await crypto.subtle.generateKey(DH, true, ['deriveBits']);
  const serverPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const peer = await crypto.subtle.importKey('raw', clientPub, DH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, pair.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), clientPub, serverPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))),
  );
  return concat(salt, new Uint8Array([0, 0, 16, 0, serverPub.length]), serverPub, body);
}

export async function vapidHeader(endpoint, vapid, subject) {
  const part = (o) => b64url(enc.encode(JSON.stringify(o)));
  const data =
    part({ typ: 'JWT', alg: 'ES256' }) +
    '.' +
    part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject });
  const key = await crypto.subtle.importKey('jwk', vapid.jwk, EC, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(data));
  return `vapid t=${data}.${b64url(sig)}, k=${vapid.publicKey}`;
}

/** Întoarce 'sent', 'gone' (abonament expirat, de șters) sau 'failed'. */
export async function sendPush(sub, message, vapid, subject, via) {
  try {
    const res = await fetch(via ?? sub.endpoint, {
      method: 'POST',
      headers: {
        authorization: await vapidHeader(sub.endpoint, vapid, subject),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: '600',
        urgency: 'high',
      },
      body: await encrypt(sub, JSON.stringify(message)),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
