// Un singur obiect pentru toată aplicația: limite, legătura număr → cameră, cheia de notificări, trimiterea SMS.
import { DurableObject } from 'cloudflare:workers';
import { cleanTitle, rankLyrics } from './logic.js';
import { createVapid, sendPush } from './push.js';
import { hmacHex } from './util.js';

export const smsEnabled = (env) =>
  Boolean(env.SMS_USER && env.SMS_PASS && env.SMS_SIGNING_KEY && env.SMS_NUMBER && env.ADMIN_PIN);

const HOUR = 3600e3;

/** YouTube trimite titlurile cu entități HTML (&amp;, &#39;). */
const plain = (t) =>
  String(t ?? '').replace(/&(?:#(\d+)|amp|quot|lt|gt);/g, (m, n) =>
    n ? String.fromCodePoint(Number(n)) : { '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>' }[m]);

export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER NOT NULL)');
  }

  #get(k) {
    const row = this.sql.exec('SELECT v FROM kv WHERE k = ? AND exp > ?', k, Date.now()).toArray()[0];
    return row ? JSON.parse(row.v) : null;
  }

  #set(k, v, exp) {
    this.sql.exec('INSERT OR REPLACE INTO kv (k, v, exp) VALUES (?, ?, ?)', k, JSON.stringify(v), exp);
  }

  async #scheduleCleanup() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + HOUR);
  }

  async alarm() {
    this.sql.exec('DELETE FROM kv WHERE exp <= ?', Date.now());
    const left = this.sql.exec("SELECT COUNT(*) AS n FROM kv WHERE k <> 'vapid'").one().n;
    if (left) await this.ctx.storage.setAlarm(Date.now() + HOUR);
  }

  /** Numerele nu se păstrează aici în clar, doar amprenta lor cu cheie. */
  #phoneKey(phone) {
    return hmacHex(this.env.SMS_SIGNING_KEY, phone);
  }

  /** true dacă mai e voie; numără încercarea. */
  async hit(key, max, windowMs) {
    const now = Date.now();
    const cur = this.#get('hit:' + key);
    if (cur && cur.n >= max) return false;
    const reset = cur?.reset ?? now + windowMs;
    this.#set('hit:' + key, { n: (cur?.n ?? 0) + 1, reset }, reset);
    await this.#scheduleCleanup();
    return true;
  }

  async vapid() {
    return this.ctx.blockConcurrencyWhile(async () => {
      let v = this.#get('vapid');
      if (!v) {
        v = await createVapid();
        this.#set('vapid', v, Number.MAX_SAFE_INTEGER);
      }
      return v;
    });
  }

  async link(phone, room) {
    this.#set('room:' + (await this.#phoneKey(phone)), room, Date.now() + 24 * HOUR);
    await this.#scheduleCleanup();
  }

  async lookup(phone) {
    return this.#get('room:' + (await this.#phoneKey(phone)));
  }

  async stop(phone, stopped) {
    const k = await this.#phoneKey(phone);
    if (stopped) {
      this.#set('stop:' + k, true, Date.now() + 365 * 24 * HOUR);
      this.sql.exec('DELETE FROM kv WHERE k = ?', 'room:' + k);
    } else this.sql.exec('DELETE FROM kv WHERE k = ?', 'stop:' + k);
  }

  /** Trimite o notificare la cel mult 40 de adrese (limita de cereri a planului gratuit); întoarce adresele expirate. */
  async push(subs, message) {
    const vapid = await this.vapid();
    const contact = this.env.CONTACT ?? 'https://github.com/Vikthor-ASH/karaoke-live';
    const results = await Promise.all(subs.slice(0, 40).map((s) => sendPush(s, message, vapid, contact, this.env.PUSH_VIA)));
    return subs.filter((_, i) => results[i] === 'gone').map((s) => s.endpoint);
  }

  /** Versuri cu timpi din LRCLIB, serviciu gratuit și fără cheie. Nu le păstrăm. */
  async lyrics(title, duration) {
    const q = cleanTitle(title).replace(/\s[-–—]\s/g, ' ');
    try {
      const res = await fetch(`${this.env.LYRICS_API ?? 'https://lrclib.net/api'}/search?${new URLSearchParams({ q })}`, {
        headers: { 'user-agent': 'KaraokeLive/0.2 (https://github.com/Vikthor-ASH/karaoke-live)' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) return { error: true };
      return { items: rankLyrics(title, duration, await res.json()) };
    } catch (e) {
      console.error('versuri indisponibile:', e?.name);
      return { error: true };
    }
  }

  /** Căutare YouTube cu cheia gratuită; aceeași căutare nu consumă de două ori în aceeași zi. */
  async search(q) {
    if (!this.env.YT_API_KEY) return { error: 'off' };
    const k = 'yt:' + q.toLowerCase();
    const cached = this.#get(k);
    if (cached) return { items: cached };
    const params = new URLSearchParams({
      part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: '20', q, key: this.env.YT_API_KEY,
    });
    try {
      const res = await fetch(`${this.env.YT_API ?? 'https://www.googleapis.com/youtube/v3'}/search?${params}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        console.error('căutare YouTube, stare', res.status);
        return { error: res.status === 403 || res.status === 429 ? 'quota' : 'failed' };
      }
      const items = ((await res.json()).items ?? [])
        .filter((i) => i.id?.videoId)
        .map((i) => ({ vid: i.id.videoId, title: plain(i.snippet.title).slice(0, 120), channel: plain(i.snippet.channelTitle).slice(0, 60) }));
      this.#set(k, items, Date.now() + 24 * HOUR);
      await this.#scheduleCleanup();
      return { items };
    } catch (e) {
      console.error('căutare YouTube indisponibilă:', e?.name);
      return { error: 'failed' };
    }
  }

  /** Întoarce 'sent', 'stopped', 'limited', 'failed' sau 'off'. */
  async sms(phone, text, kind) {
    if (!smsEnabled(this.env)) return 'off';
    const k = await this.#phoneKey(phone);
    if (this.#get('stop:' + k)) return 'stopped';
    const perHour = kind === 'code' ? 3 : 20;
    if (!(await this.hit(`${kind}:${k}`, perHour, HOUR))) return 'limited';
    // Plafon general, ca abonamentul SIM-ului să nu fie consumat de un abuz.
    if (!(await this.hit('sms:total', Number(this.env.SMS_DAILY_MAX) || 300, 24 * HOUR))) return 'limited';
    try {
      const res = await fetch(`${this.env.SMS_API ?? 'https://api.sms-gate.app/3rdparty/v1'}/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Basic ' + btoa(`${this.env.SMS_USER}:${this.env.SMS_PASS}`),
        },
        body: JSON.stringify({ phoneNumbers: [phone], textMessage: { text }, ttl: 600 }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) console.error('gateway SMS, stare', res.status);
      return res.ok ? 'sent' : 'failed';
    } catch (e) {
      console.error('gateway SMS indisponibil:', e?.name);
      return 'failed';
    }
  }
}
