// O cameră = un obiect. Toate modificările trec pe aici, deci există o singură coadă.
import { DurableObject } from 'cloudflare:workers';
import { smsEnabled } from './directory.js';
import { DEFAULT_CFG, announcement, audience, cleanName, mergeCfg, normalizePhone, orderedQueue, parseYouTubeIds } from './logic.js';
import { validSubscription } from './push.js';
import { HttpError, json, randomDigits, randomToken, readJson, respond, safeEqual, sha256 } from './util.js';

const HOUR = 3600e3;
const KEEP = 24 * HOUR; // după atât timp fără activitate, camera și numerele se șterg
const MAX_MEMBERS = 300;
const MAX_SOCKETS = 500;

const pending = (s) => s.status === 'queued' || s.status === 'next';

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get('room')) ?? null;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  get dir() {
    return this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName('main'));
  }

  // ---- apelate doar de server, nu de pe internet ----

  async init({ code, name, hostHash }) {
    if (this.room) return false;
    this.room = {
      code, name, hostHash,
      cfg: { ...DEFAULT_CFG },
      seq: 0,
      members: {},
      codes: {},
      songs: [],
      smsOk: true,
      active: Date.now(),
    };
    await this.#save();
    return true;
  }

  /** Comandă SMS deja verificată. Întoarce textul răspunsului sau null. */
  async sms(phone, cmd) {
    const r = this.room;
    if (!r) return cmd.cmd === 'stop' ? null : 'Camera nu exista. Verifica codul de pe ecran.';
    let me = this.#byPhone(phone);
    if (cmd.cmd === 'stop') {
      if (me) me.consent = false;
      await this.#save();
      return null;
    }
    if (me?.blocked) return null;
    if (cmd.cmd === 'now') {
      const s = r.songs.find((x) => x.status === 'playing');
      const order = orderedQueue(r.songs, Date.now(), r.cfg).slice(0, 3);
      return (
        (s ? `Acum: ${s.title} (${this.#name(s.by)}).` : 'Acum nu se canta nimic.') +
        (order.length ? ' Urmeaza: ' + order.map((x, i) => `${i + 1}. ${x.title.slice(0, 40)} (${this.#name(x.by)})`).join(', ') + '.' : '')
      );
    }
    const song = r.songs.find((s) => s.n === cmd.n);
    if (!song || !pending(song)) return `Melodia ${cmd.n} nu este in coada.`;
    if (!me) {
      if (Object.keys(r.members).length >= MAX_MEMBERS) return 'Camera este plina.';
      me = this.#newMember('Invitat SMS', phone);
      me.consent = false; // a votat, dar nu a cerut mesaje
    }
    const already = song.votes.includes(me.id);
    if (!already) song.votes.push(me.id);
    await this.dir.link(phone, r.code);
    await this.#changed();
    return already ? `Ai votat deja melodia ${song.n}.` : `Vot primit pentru ${song.n}: ${song.title}`;
  }

  // ---- cereri de pe internet ----

  fetch(req) {
    return respond(async () => {
      if (!this.room) throw new HttpError(404, 'Camera nu există sau s-a închis.');
      const action = new URL(req.url).pathname.split('/').pop();
      if (action === 'ws' && req.headers.get('upgrade') === 'websocket') return this.#socket();
      if (req.method !== 'POST') throw new HttpError(405, 'Metodă nepermisă.');
      const handlers = {
        join: (b) => this.#join(b),
        verify: (b) => this.#verify(b),
        add: (b) => this.#add(b),
        vote: (b) => this.#vote(b),
        remove: (b) => this.#remove(b),
        push: (b) => this.#push(b),
        host: (b) => this.#host(b),
        search: (b) => this.#search(b),
        playnow: (b) => this.#linkNow(b),
        lyrics: (b) => this.#lyrics(b),
        state: (b) => json(this.#view(b.who.member?.id ?? null, b.who.host)),
      };
      if (!Object.hasOwn(handlers, action)) throw new HttpError(404, 'Nu există.');
      const body = await readJson(req);
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
      body.who = await this.#identify(token);
      return handlers[action](body);
    });
  }

  async #identify(token) {
    if (!token) return { member: null, host: false };
    const hash = await sha256(token);
    if (safeEqual(hash, this.room.hostHash)) return { member: null, host: true };
    const member = Object.values(this.room.members).find((m) => m.tokens.includes(hash)) ?? null;
    return { member, host: false };
  }

  #requireMember({ who }) {
    if (!who.member) throw new HttpError(401, 'Intră întâi în cameră.');
    if (who.member.blocked) throw new HttpError(403, 'Gazda te-a blocat în această cameră.');
    return who.member;
  }

  #requireHost({ who }) {
    if (!who.host) throw new HttpError(403, 'Doar gazda poate face asta.');
  }

  #newMember(name, phone = null) {
    const id = randomToken().slice(0, 12);
    const m = { id, name, phone, consent: Boolean(phone), tokens: [], push: [], blocked: false };
    this.room.members[id] = m;
    return m;
  }

  #byPhone(phone) {
    return Object.values(this.room.members).find((m) => m.phone === phone);
  }

  #name(id) {
    return this.room.members[id]?.name ?? 'cineva';
  }

  async #issueToken(m) {
    const token = randomToken();
    m.tokens = [...m.tokens, await sha256(token)].slice(-5);
    return token;
  }

  async #join(b) {
    const name = cleanName(b.name);
    if (!name) throw new HttpError(400, 'Scrie numele tău.');
    if (Object.keys(this.room.members).length >= MAX_MEMBERS) throw new HttpError(409, 'Camera este plină.');

    if (!smsEnabled(this.env)) {
      const m = this.#newMember(name);
      const token = await this.#issueToken(m);
      await this.#changed();
      return json({ token }, 201);
    }

    const phone = normalizePhone(b.phone, (this.env.SMS_PREFIXES ?? '+407').split(','));
    if (!phone) throw new HttpError(400, 'Scrie un număr de mobil românesc, de exemplu 0712 345 678.');
    if (b.consent !== true) throw new HttpError(400, 'Bifează acordul pentru SMS.');
    if (!(await this.dir.hit('codes:' + this.room.code, 60, HOUR)))
      throw new HttpError(429, 'Prea multe coduri cerute în această cameră. Încearcă mai târziu.');

    const code = randomDigits(6);
    this.room.codes[phone] = { hash: await sha256(phone + code), name, tries: 0, exp: Date.now() + 10 * 60e3 };
    await this.#save();
    const sent = await this.dir.sms(phone, `Codul tau pentru karaoke este ${code}. Daca nu l-ai cerut, ignora mesajul.`, 'code');
    if (sent === 'stopped') throw new HttpError(409, 'Acest număr a oprit mesajele. Trimite START prin SMS și reîncearcă.');
    if (sent === 'limited') throw new HttpError(429, 'Prea multe coduri cerute. Încearcă peste o oră.');
    if (sent !== 'sent') {
      this.room.smsOk = false;
      await this.#changed();
      throw new HttpError(502, 'SMS-ul nu a putut fi trimis. Anunță gazda.');
    }
    return json({ pending: true, phone });
  }

  async #verify(b) {
    const phone = normalizePhone(b.phone, (this.env.SMS_PREFIXES ?? '+407').split(','));
    const c = phone && this.room.codes[phone];
    if (!c || c.exp < Date.now()) throw new HttpError(400, 'Codul a expirat. Cere altul.');
    c.tries += 1;
    if (c.tries > 5) {
      delete this.room.codes[phone];
      await this.#save();
      throw new HttpError(429, 'Prea multe încercări. Cere alt cod.');
    }
    if (!safeEqual(c.hash, await sha256(phone + String(b.code ?? '').trim()))) {
      await this.#save();
      throw new HttpError(400, 'Cod greșit.');
    }
    delete this.room.codes[phone];
    const m = this.#byPhone(phone) ?? this.#newMember(c.name, phone);
    m.name = c.name;
    m.consent = true;
    const token = await this.#issueToken(m);
    await this.dir.link(phone, this.room.code);
    await this.#changed();
    return json({ token }, 201);
  }

  /** Una sau mai multe melodii. Gazda poate adăuga în numele altcuiva și nu are limită de persoană. */
  async #add(b) {
    const host = b.who.host;
    if (!host) this.#requireMember(b);
    const vids = parseYouTubeIds(b.url);
    if (!vids.length) throw new HttpError(400, 'Lipește unul sau mai multe linkuri de YouTube.');
    const m = host ? this.#guest(cleanName(b.name) || 'Gazda') : b.who.member;
    const found = await Promise.all(vids.map((vid) => this.#title(vid).then((title) => ({ vid, title }), (error) => ({ vid, error }))));
    if (!this.room) throw new HttpError(404, 'Camera s-a închis.');
    const added = [];
    const failed = [];
    for (const f of found) {
      try {
        if (f.error) throw f.error;
        this.#checkCanAdd(m, f.vid, host);
        this.room.seq += 1;
        this.room.songs.push({ n: this.room.seq, vid: f.vid, title: f.title, by: m.id, at: Date.now(), votes: [], status: 'queued', notified: false, playedAt: 0 });
        added.push({ n: this.room.seq, vid: f.vid, title: f.title });
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        failed.push({ vid: f.vid, title: f.title ?? null, error: e.message, status: e.status });
      }
    }
    if (!added.length && failed.length === 1) throw new HttpError(failed[0].status, failed[0].error);
    if (added.length) {
      this.#lockNext();
      await this.#changed();
    }
    return json({ added, failed, ...(added.length === 1 && { n: added[0].n, title: added[0].title }) }, added.length ? 201 : 409);
  }

  #playNow(song) {
    for (const x of this.room.songs) if (x.status === 'playing') x.status = 'done';
    this.#start(song);
  }

  /** Gazda lipește un link și melodia pornește imediat; coada rămâne pentru după. */
  async #linkNow(b) {
    this.#requireHost(b);
    const vid = parseYouTubeIds(b.url)[0];
    if (!vid) throw new HttpError(400, 'Lipește un link de YouTube către un videoclip.');
    const title = await this.#title(vid);
    if (!this.room) throw new HttpError(404, 'Camera s-a închis.');
    const r = this.room;
    let song = r.songs.find((s) => s.vid === vid && pending(s));
    if (!song) {
      r.seq += 1;
      song = { n: r.seq, vid, title, by: this.#guest(cleanName(b.name) || 'Gazda').id, at: Date.now(), votes: [], status: 'queued', notified: false, playedAt: 0 };
      r.songs.push(song);
    }
    this.#playNow(song);
    await this.#changed();
    return json({ n: song.n, title: song.title }, 201);
  }

  async #lyrics(b) {
    this.#requireHost(b);
    const s = this.room.songs.find((x) => x.n === b.n);
    if (!s) throw new HttpError(404, 'Melodia nu există.');
    if (!(await this.dir.hit('lyrics:' + this.room.code, 120, HOUR))) throw new HttpError(429, 'Prea multe căutări de versuri. Încearcă mai târziu.');
    const r = await this.dir.lyrics(s.title, Math.max(0, Number(b.duration) || 0));
    if (r.error) throw new HttpError(502, 'Serviciul de versuri nu răspunde acum.');
    return json({ items: r.items });
  }

  /** Cineva fără telefon, adăugat de gazdă. */
  #guest(name) {
    const old = Object.values(this.room.members).find((x) => x.guest && x.name === name);
    if (old) return old;
    if (Object.keys(this.room.members).length >= MAX_MEMBERS) throw new HttpError(409, 'Camera este plină.');
    const m = this.#newMember(name);
    m.guest = true;
    return m;
  }

  #checkCanAdd(m, vid, host) {
    if (m.blocked) throw new HttpError(403, 'Persoana este blocată în această cameră.');
    const live = this.room.songs.filter(pending);
    const same = live.find((s) => s.vid === vid);
    if (same) throw new HttpError(409, `Melodia este deja în coadă, la numărul ${same.n}. O poți vota.`);
    if (!host && live.filter((s) => s.by === m.id).length >= this.room.cfg.maxPending)
      throw new HttpError(409, `Poți avea cel mult ${this.room.cfg.maxPending} melodii în așteptare.`);
    if (live.length >= 200) throw new HttpError(409, 'Coada este plină.');
  }

  async #search(b) {
    if (!b.who.host) this.#requireMember(b);
    const q = String(b.q ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (q.length < 2) throw new HttpError(400, 'Scrie melodia sau artistul.');
    if (!(await this.dir.hit('search:' + this.room.code, 60, HOUR))) throw new HttpError(429, 'Prea multe căutări în această cameră. Lipește linkul.');
    const r = await this.dir.search(/karaoke/i.test(q) ? q : q + ' karaoke');
    if (r.items) return json({ items: r.items });
    if (r.error === 'off') throw new HttpError(409, 'Căutarea în aplicație nu este pornită.');
    if (r.error === 'quota') throw new HttpError(429, 'S-au terminat căutările gratuite de azi. Lipește linkul de pe YouTube.');
    throw new HttpError(502, 'YouTube nu răspunde acum. Încearcă din nou.');
  }

  /** Titlul vine de la YouTube, fără cheie API și fără cost. */
  async #title(vid) {
    const base = this.env.OEMBED ?? 'https://www.youtube.com/oembed';
    let res;
    try {
      res = await fetch(`${base}?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + vid)}`, {
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new HttpError(502, 'YouTube nu răspunde acum. Încearcă din nou.');
    }
    if (res.status === 401 || res.status === 403)
      throw new HttpError(422, 'Autorul nu permite redarea acestui videoclip în alte aplicații. Alege altă variantă.');
    if (res.status === 400 || res.status === 404) throw new HttpError(422, 'Videoclipul nu există sau este privat.');
    if (!res.ok) throw new HttpError(502, 'YouTube nu răspunde acum. Încearcă din nou.');
    const data = await res.json().catch(() => null);
    if (!data?.title) throw new HttpError(502, 'YouTube nu răspunde acum. Încearcă din nou.');
    return String(data.title).slice(0, 120);
  }

  async #vote(b) {
    const m = this.#requireMember(b);
    const s = this.room.songs.find((x) => x.n === b.n);
    if (!s || !pending(s)) throw new HttpError(409, 'Melodia nu mai este în coadă.');
    const has = s.votes.includes(m.id);
    if (b.on === true && !has) s.votes.push(m.id);
    else if (b.on === false && has) s.votes = s.votes.filter((x) => x !== m.id);
    else return json({ ok: true });
    await this.#changed();
    return json({ ok: true });
  }

  async #remove(b) {
    const s = this.room.songs.find((x) => x.n === b.n);
    if (!b.who.host && this.#requireMember(b).id !== s?.by) throw new HttpError(403, 'Poți șterge doar melodiile tale.');
    if (!s || !pending(s)) throw new HttpError(409, 'Melodia nu mai este în coadă.');
    s.status = 'removed';
    this.#lockNext();
    await this.#changed();
    return json({ ok: true });
  }

  async #push(b) {
    const m = this.#requireMember(b);
    if (b.subscription !== undefined) {
      const sub = validSubscription(b.subscription);
      if (!sub) throw new HttpError(400, 'Notificările nu sunt acceptate de acest browser.');
      m.push = [...m.push.filter((x) => x.endpoint !== sub.endpoint), sub].slice(-5);
    }
    if (typeof b.all === 'boolean') m.all = b.all;
    await this.#changed();
    return json({ ok: true });
  }

  async #host(b) {
    this.#requireHost(b);
    const r = this.room;
    if (b.type === 'advance') {
      const cur = r.songs.find((s) => s.status === 'playing') ?? null;
      // Două ecrane pot anunța finalul aceleiași melodii; al doilea anunț nu schimbă nimic.
      if ((cur?.n ?? null) !== (b.from ?? null)) return json({ ok: true, ignored: true });
      const first = orderedQueue(r.songs, Date.now(), r.cfg)[0];
      if (!cur && !first) return json({ ok: true, ignored: true });
      if (cur) cur.status = b.failed === true ? 'failed' : 'done';
      if (first) {
        this.#start(r.songs.find((x) => x.n === first.n));
      }
      r.paused = false;
    } else if (b.type === 'play') {
      const s = r.songs.find((x) => x.n === b.n);
      if (!s || !pending(s)) throw new HttpError(409, 'Melodia nu mai este în coadă.');
      this.#playNow(s);
    } else if (b.type === 'lyrics') {
      const ms = Number(b.ms);
      if (!/^[\w-]{11}$/.test(b.vid ?? '') || !Number.isInteger(ms) || Math.abs(ms) > 600000) throw new HttpError(400, 'Valoare în afara limitelor.');
      r.lyrics = { ...r.lyrics, [b.vid]: { id: Number(b.id) || null, ms, on: b.on === true } };
      const keys = Object.keys(r.lyrics);
      if (keys.length > 100) delete r.lyrics[keys[0]];
    } else if (b.type === 'pause') {
      r.paused = b.on === true && r.songs.some((s) => s.status === 'playing');
    } else if (b.type === 'next') {
      const s = r.songs.find((x) => x.n === b.n);
      if (!s || !pending(s)) throw new HttpError(409, 'Melodia nu mai este în coadă.');
      for (const x of r.songs) if (x.status === 'next') x.status = 'queued';
      s.status = 'next';
      if (!s.notified && r.songs.some((x) => x.status === 'playing')) this.#notify(s, 'next');
    } else if (b.type === 'block' || b.type === 'unblock') {
      const m = r.members[b.id];
      if (!m) throw new HttpError(404, 'Persoana nu există.');
      m.blocked = b.type === 'block';
      if (m.blocked)
        for (const s of r.songs.filter(pending)) {
          if (s.by === m.id) s.status = 'removed';
          s.votes = s.votes.filter((x) => x !== m.id);
        }
      this.#lockNext();
    } else if (b.type === 'cfg') {
      const cfg = mergeCfg(r.cfg, b.cfg);
      if (!cfg) throw new HttpError(400, 'Valoare în afara limitelor.');
      r.cfg = cfg;
    } else if (b.type === 'close') {
      await this.#destroy();
      return json({ ok: true });
    } else throw new HttpError(400, 'Comandă necunoscută.');
    await this.#changed();
    return json({ ok: true });
  }

  // ---- reguli ----

  /** Cât timp se cântă ceva, următoarea melodie este fixată, ca mesajul „urmezi tu” să rămână adevărat. */
  #lockNext() {
    const songs = this.room.songs;
    if (!songs.some((s) => s.status === 'playing') || songs.some((s) => s.status === 'next')) return;
    const first = orderedQueue(songs, Date.now(), this.room.cfg)[0];
    if (!first) return;
    const s = songs.find((x) => x.n === first.n);
    s.status = 'next';
    if (!s.notified) this.#notify(s, 'next');
  }

  #notify(song, kind) {
    song.notified = true;
    const m = this.room.members[song.by];
    if (!m) return;
    const head = kind === 'next' ? 'Urmezi tu' : 'E randul tau acum';
    this.ctx.waitUntil(
      (async () => {
        if (m.phone && m.consent) {
          const sent = await this.dir.sms(m.phone, `${head} la karaoke: ${song.title}. STOP opreste mesajele.`, 'turn');
          if (this.room && sent !== 'stopped') {
            const ok = sent === 'sent';
            if (this.room.smsOk !== ok) {
              this.room.smsOk = ok;
              await this.#changed();
            }
          }
        }
        await this.#deliver(m.push, {
          title: kind === 'next' ? 'Urmezi tu!' : 'E rândul tău acum!',
          body: song.title,
          url: `/?c=${this.room?.code ?? ''}`,
          tag: 'rand',
        });
      })().catch((e) => console.error('notificare nereușită:', e?.name)),
    );
  }

  /** Spune tuturor celor care au cerut ce se cântă și în ce ordine urmează. */
  #announce(song) {
    const r = this.room;
    const queue = orderedQueue(r.songs, Date.now(), r.cfg);
    const to = audience(r.members, [song.by, queue[0]?.by]);
    if (!to.length) return;
    const msg = { ...announcement(song, queue, (id) => this.#name(id)), url: `/?c=${r.code}`, tag: 'coada' };
    this.ctx.waitUntil(
      this.#deliver(to.flatMap((m) => m.push), msg).catch((e) => console.error('anunț nereușit:', e?.name)),
    );
  }

  async #deliver(subs, msg) {
    const gone = [];
    for (let i = 0; i < subs.length; i += 40) gone.push(...(await this.dir.push(subs.slice(i, i + 40), msg)));
    if (!gone.length || !this.room) return;
    for (const m of Object.values(this.room.members)) m.push = m.push.filter((s) => !gone.includes(s.endpoint));
    await this.#save();
  }

  /** Singurul loc în care o melodie începe. */
  #start(song) {
    song.status = 'playing';
    song.playedAt = Date.now();
    this.room.paused = false;
    if (!song.notified) this.#notify(song, 'now');
    this.#lockNext();
    this.#announce(song);
  }

  // ---- stare și timp real ----

  #view(memberId, host) {
    const r = this.room;
    const show = (s) => ({
      n: s.n,
      vid: s.vid,
      title: s.title,
      by: this.#name(s.by),
      status: s.status,
      votes: s.votes.length,
      score: s.score,
      recent: s.recent,
      voted: s.votes.includes(memberId),
      mine: s.by === memberId,
    });
    const playing = r.songs.find((s) => s.status === 'playing');
    const me = r.members[memberId];
    return {
      code: r.code,
      name: r.name,
      playing: playing ? show(playing) : null,
      queue: orderedQueue(r.songs, Date.now(), r.cfg).map(show),
      people: Object.keys(r.members).length,
      smsNumber: smsEnabled(this.env) ? this.env.SMS_NUMBER : null,
      cfg: r.cfg,
      paused: r.paused === true,
      search: Boolean(this.env.YT_API_KEY),
      me: me ? { name: me.name, blocked: me.blocked, all: me.all === true } : null,
      host,
      ...(host && {
        lyrics: (playing && r.lyrics?.[playing.vid]) ?? null,
        smsOk: r.smsOk,
        members: Object.values(r.members).map((m) => ({ id: m.id, name: m.name, blocked: m.blocked })),
      }),
    };
  }

  #socket() {
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) throw new HttpError(503, 'Prea multe conexiuni.');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: null, host: false });
    server.send(JSON.stringify(this.#view(null, false)));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data) {
    if (!this.room || typeof data !== 'string' || data.length > 200) return ws.close(1008, 'mesaj invalid');
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return ws.close(1008, 'mesaj invalid');
    }
    if (typeof msg?.token === 'string') {
      const who = await this.#identify(msg.token);
      ws.serializeAttachment({ id: who.member?.id ?? null, host: who.host });
    }
    const a = ws.deserializeAttachment();
    // Ecranul cere periodic reordonarea, fiindcă punctele de așteptare cresc cu timpul.
    if (msg?.tick && a.host) return this.#broadcast();
    ws.send(JSON.stringify(this.#view(a.id, a.host)));
  }

  webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      /* deja închis */
    }
  }

  #broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const a = ws.deserializeAttachment();
        ws.send(JSON.stringify(this.#view(a.id, a.host)));
      } catch {
        /* conexiune moartă */
      }
    }
  }

  async #changed() {
    await this.#save();
    this.#broadcast();
  }

  async #save() {
    const r = this.room;
    if (!r) return;
    r.active = Date.now();
    const old = r.songs.filter((s) => !pending(s) && s.status !== 'playing');
    if (old.length > 100) {
      const drop = new Set(old.slice(0, old.length - 100).map((s) => s.n));
      r.songs = r.songs.filter((s) => !drop.has(s.n));
    }
    for (const [p, c] of Object.entries(r.codes)) if (c.exp < Date.now()) delete r.codes[p];
    await this.ctx.storage.put('room', r);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + KEEP);
  }

  async alarm() {
    if (!this.room) return;
    const due = this.room.active + KEEP;
    if (Date.now() < due) await this.ctx.storage.setAlarm(due);
    else await this.#destroy();
  }

  async #destroy() {
    this.room = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'camera s-a inchis');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
