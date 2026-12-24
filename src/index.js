import { Directory, smsEnabled } from './directory.js';
import { Room } from './room.js';
import { cleanName, normalizePhone, parseSms } from './logic.js';
import { HttpError, hmacHex, json, randomCode, randomToken, readJson, respond, safeEqual, sha256 } from './util.js';

export { Directory, Room };

const MIN = 60e3;
const directory = (env) => env.DIRECTORY.get(env.DIRECTORY.idFromName('main'));
const roomStub = (env, code) => env.ROOM.get(env.ROOM.idFromName(code));
const ipOf = (req) => req.headers.get('cf-connecting-ip') ?? 'local';

async function requirePin(env, req, pin) {
  if (!env.ADMIN_PIN) return;
  if (safeEqual(pin ?? '', env.ADMIN_PIN)) return;
  if (!(await directory(env).hit('pin:' + ipOf(req), 10, 15 * MIN)))
    throw new HttpError(429, 'Prea multe încercări. Așteaptă 15 minute.');
  throw new HttpError(403, 'PIN greșit.');
}

async function createRoom(env, req) {
  const body = await readJson(req);
  await requirePin(env, req, body.pin);
  if (!(await directory(env).hit('create:' + ipOf(req), 20, 60 * MIN)))
    throw new HttpError(429, 'Prea multe camere create. Încearcă peste o oră.');
  const hostToken = randomToken();
  const hostHash = await sha256(hostToken);
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    if (await roomStub(env, code).init({ code, name: cleanName(body.name) || 'Karaoke', hostHash }))
      return json({ code, hostToken }, 201);
  }
  throw new HttpError(500, 'Nu am putut crea camera.');
}

async function smsWebhook(env, req) {
  if (!smsEnabled(env)) throw new HttpError(404, 'SMS-ul nu este configurat.');
  const raw = await req.text();
  if (raw.length > 10000) throw new HttpError(413, 'Cerere prea mare.');
  const ts = req.headers.get('x-timestamp') ?? '';
  const sig = (req.headers.get('x-signature') ?? '').toLowerCase();
  const fresh = /^\d+$/.test(ts) && Math.abs(Date.now() / 1000 - Number(ts)) <= 300;
  if (!fresh || !safeEqual(sig, await hmacHex(env.SMS_SIGNING_KEY, raw + ts)))
    throw new HttpError(401, 'Semnătură invalidă.');

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Cerere invalidă.');
  }
  const p = event?.payload ?? {};
  const phone = normalizePhone(p.sender ?? p.phoneNumber, prefixes(env));
  const cmd = parseSms(p.message);
  // Mesajele obișnuite primite pe acel telefon sunt ignorate și nu se păstrează.
  if (event?.event !== 'sms:received' || !phone || !cmd) return json({ ok: true });

  const dir = directory(env);
  // Gateway-ul retrimite la eroare; același mesaj se procesează o singură dată.
  const id = await sha256(`${event.id ?? ''}|${p.messageId ?? ''}|${p.receivedAt ?? ''}`);
  if (!(await dir.hit('msg:' + id, 1, 3 * 24 * 60 * MIN))) return json({ ok: true });

  if (cmd.cmd === 'start') {
    await dir.stop(phone, false);
    return json({ ok: true });
  }
  const code = cmd.room ?? (await dir.lookup(phone));
  if (cmd.cmd === 'stop') {
    if (code) await roomStub(env, code).sms(phone, cmd);
    await dir.stop(phone, true);
    return json({ ok: true });
  }
  const reply = code
    ? await roomStub(env, code).sms(phone, cmd)
    : 'Scrie si codul camerei de pe ecran, de exemplu: VOT ABCDE 12';
  if (reply) await dir.sms(phone, reply, 'reply');
  return json({ ok: true });
}

async function smsSetup(env, req) {
  if (!smsEnabled(env)) throw new HttpError(409, 'Lipsesc setările SMS din Cloudflare.');
  const body = await readJson(req);
  await requirePin(env, req, body.pin);
  let res;
  try {
    res = await fetch(`${env.SMS_API ?? 'https://api.sms-gate.app/3rdparty/v1'}/webhooks`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Basic ' + btoa(`${env.SMS_USER}:${env.SMS_PASS}`),
      },
      body: JSON.stringify({
        id: 'karaoke-live',
        url: new URL('/api/sms/webhook', req.url).href,
        event: 'sms:received',
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new HttpError(502, 'Gateway-ul SMS nu răspunde.');
  }
  if (!res.ok) throw new HttpError(502, `Gateway-ul SMS a refuzat (${res.status}). Verifică utilizatorul și parola.`);
  return json({ ok: true });
}

const prefixes = (env) => (env.SMS_PREFIXES ?? '+407').split(',').map((x) => x.trim()).filter(Boolean);

export default {
  fetch(req, env) {
    return respond(async () => {
      const url = new URL(req.url);
      const path = url.pathname;

      if (path === '/.well-known/assetlinks.json')
        return json(
          env.ANDROID_SHA256
            ? [
                {
                  relation: ['delegate_permission/common.handle_all_urls'],
                  target: {
                    namespace: 'android_app',
                    package_name: 'ro.varcuti.karaokelive',
                    sha256_cert_fingerprints: env.ANDROID_SHA256.split(',').map((x) => x.trim()),
                  },
                },
              ]
            : [],
        );

      // Cererile care schimbă ceva vin doar de pe pagina proprie (webhook-ul are semnătura lui).
      const origin = req.headers.get('origin');
      if (origin && origin !== url.origin) throw new HttpError(403, 'Origine nepermisă.');

      if (path === '/api/health') return json({ ok: true });
      if (path === '/api/config' && req.method === 'GET')
        return json({
          sms: smsEnabled(env),
          pin: Boolean(env.ADMIN_PIN),
          pushKey: (await directory(env).vapid()).publicKey,
        });
      if (path === '/api/rooms' && req.method === 'POST') return createRoom(env, req);
      if (path === '/api/sms/webhook' && req.method === 'POST') return smsWebhook(env, req);
      if (path === '/api/admin/sms-setup' && req.method === 'POST') return smsSetup(env, req);

      const m = path.match(/^\/api\/rooms\/([A-Z2-9]{5})\/([a-z]+)$/);
      if (m) return roomStub(env, m[1]).fetch(req);
      if (path.startsWith('/api/')) throw new HttpError(404, 'Nu există.');
      return env.ASSETS.fetch(req);
    });
  },
};
