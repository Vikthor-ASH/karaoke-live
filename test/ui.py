"""Parcurge o seară completă în Chrome: gazdă + două telefoane. YouTube este simulat."""
import http.server, json, os, signal, subprocess, sys, tempfile, threading, time, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
TITLES = {'hhhhhhhhhhh': 'Formația Probă - Piesa Inventată (Official Video)', 'aaaaaaaaaaa': 'Dragostea din tei (Karaoke cu versuri)', 'bbbbbbbbbbb': 'Bohemian Rhapsody Karaoke', 'ccccccccccc': 'Vara nu dorm, versuri sincronizate', 'eeeeeeeeeee': 'Videoclip blocat'}
sms = []
class Fake(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, o):
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps(o).encode())
    def do_GET(self):
        if self.path.startswith('/lyr/'):
            return self.reply([{'id': 1, 'trackName': 'Piesa Inventată', 'artistName': 'Formația Probă', 'duration': 60, 'syncedLyrics': '[00:10.00]primul vers de probă\n[00:14.00]al doilea vers de probă\n[00:18.00]al treilea vers de probă'}])
        v = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)['url'][0].split('v=')[1]
        self.reply({'title': TITLES.get(v, v)})
    def do_POST(self):
        sms.append(json.loads(self.rfile.read(int(self.headers['content-length'])))); self.reply({})
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fake)
threading.Thread(target=srv.serve_forever, daemon=True).start()
F = f'http://127.0.0.1:{srv.server_port}'
BASE = 'http://localhost:8811'
v = dict(OEMBED=F + '/o', LYRICS_API=F + '/lyr', SMS_API=F, SMS_USER='u', SMS_PASS='p', SMS_SIGNING_KEY='k', SMS_NUMBER='0700 000 000', ADMIN_PIN='4321')
proc = subprocess.Popen(['npx', 'wrangler', 'dev', '--port', '8811', '--inspector-port', '8911', '--persist-to', tempfile.mkdtemp()] + [x for k, w in v.items() for x in ('--var', f'{k}:{w}')],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, env={**os.environ, 'CI': '1', 'WRANGLER_SEND_METRICS': 'false'})
YT = '''window.YT={PlayerState:{ENDED:0,PLAYING:1},Player:class{constructor(i,o){this.o=o;window.fake=this;this.log=[];setTimeout(()=>o.events.onReady(),20)}
getPlayerState(){return this.st??-1}getDuration(){return 60}getCurrentTime(){return this.t??0}loadModule(){}loadVideoById(v){this.log.push(v);this.t=0;setTimeout(()=>{this.st=1;this.o.events.onStateChange({data:1})},30);if(v==='eeeeeeeeeee')setTimeout(()=>this.o.events.onError({data:150}),50)}stopVideo(){}pauseVideo(){this.log.push('pauza')}playVideo(){this.log.push('continua')}end(){this.o.events.onStateChange({data:0})}}};onYouTubeIframeAPIReady();'''
try:
    for _ in range(120):
        try: urllib.request.urlopen(BASE + '/api/health'); break
        except Exception: time.sleep(.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--no-proxy-server'])
        errs = []
        def page(w, h, **k):
            pg = b.new_context(viewport={'width': w, 'height': h}, **k).new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'status of' not in m.text else None)
            pg.route('https://www.youtube.com/iframe_api', lambda r: r.fulfill(content_type='text/javascript', body=YT))
            pg.set_default_timeout(8000)
            return pg
        host = page(1366, 768)
        host.goto(BASE); host.fill('#nume-camera', 'Revelion la Victor'); host.fill('#pin', '4321')
        host.screenshot(path=f'{OUT}/0-start.png', full_page=True)
        host.click('text=Deschide o cameră'); host.wait_for_selector('#porneste:visible')
        assert '#' not in host.url
        code = host.inner_text('#cod')
        def until(pg, js):  # wait_for_function este oprit de politica CSP a paginii
            for _ in range(80):
                if pg.evaluate(js): return
                pg.wait_for_timeout(100)
            raise AssertionError(js)
        # pornire directă dintr-un singur link, cu versuri sincronizate sub player
        d = page(1366, 768); d.goto(BASE); d.fill('#direct-l', 'https://youtu.be/hhhhhhhhhhh'); d.fill('#direct-pin', '4321'); d.click('#direct button')
        d.wait_for_url('**/ecran'); until(d, "window.fake?.log.at(-1)==='hhhhhhhhhhh'"); d.wait_for_selector('#versuri:visible')
        assert d.inner_text('#v-acum').startswith('♪')
        d.evaluate('fake.t=12'); until(d, "document.querySelector('#v-acum').textContent==='primul vers de probă'")
        assert 45 < d.evaluate("parseFloat(document.querySelector('#v-acum').style.getPropertyValue('--cat'))") < 55
        d.screenshot(path=f'{OUT}/8-versuri.png')
        d.evaluate('fake.t=20'); d.click('#v-prim'); until(d, "document.querySelector('#v-acum').textContent==='primul vers de probă'"); assert '+10' in d.inner_text('#v-decalaj')
        a, c = d.locator('.video').bounding_box(), d.locator('#versuri').bounding_box(); assert c['y'] >= a['y'] + a['height'], 'versurile acoperă playerul'
        d.fill('#direct-l', 'https://youtu.be/bbbbbbbbbbb'); d.click('#direct button'); until(d, "window.fake.log.at(-1)==='bbbbbbbbbbb'"); d.wait_for_selector('#versuri', state='hidden')
        d.close()
        def phone(name, num):
            pg = page(390, 844, is_mobile=True, has_touch=True)
            pg.goto(f'{BASE}/?c={code}'); pg.fill('#nume', name); pg.fill('#telefon', num); pg.check('#acord')
            if name == 'Ana': pg.screenshot(path=f'{OUT}/1-inscriere.png', full_page=True)
            pg.click('#date button'); pg.wait_for_selector('#verifica:visible')
            pg.fill('#otp', sms[-1]['textMessage']['text'].split('este ')[1][:6]); pg.click('#verifica button.tare')
            pg.wait_for_selector('#camera:visible'); return pg
        ana, dan = phone('Ana', '0711111111'), phone('Dan', '0722222222')
        def add(pg, vid):
            pg.fill('#linkuri', '\n'.join('https://youtu.be/' + v for v in vid.split())); pg.click('#trimite'); pg.wait_for_selector('.rezultat .bine')
        add(ana, 'aaaaaaaaaaa bbbbbbbbbbb'); add(dan, 'ccccccccccc'); add(dan, 'eeeeeeeeeee')
        host.click('#porneste'); until(host, "window.fake?.log.at(-1)==='aaaaaaaaaaa'")
        dan.wait_for_selector('#urmezi:visible')
        ana.locator('.vot').nth(1).click(); ana.wait_for_selector('.vot[aria-pressed=true]')
        dan.screenshot(path=f'{OUT}/2-telefon.png', full_page=True); host.wait_for_timeout(300); host.screenshot(path=f'{OUT}/3-ecran.png')
        host.evaluate('fake.end();fake.end()'); until(host, "window.fake?.log.at(-1)==='ccccccccccc'")
        # reîncărcarea ecranului păstrează camera și melodia
        host.reload(); host.click('#porneste'); until(host, "window.fake?.log.at(-1)==='ccccccccccc'")
        host.evaluate('fake.end()'); until(host, "window.fake?.log.includes('bbbbbbbbbbb')")
        until(host, "document.querySelector('#coada').children.length<=1")
        # videoclipul blocat e sărit singur
        for _ in range(3):
            host.wait_for_timeout(300)
            if host.inner_text('#acum-t') == 'Încă nimic': break
            host.evaluate('fake.end()')
        assert 'eeeeeeeeeee' in host.evaluate('fake.log')
        host.wait_for_selector('#gol:visible'); add(dan, 'ddddddddddd'); until(host, "window.fake?.log.at(-1)==='ddddddddddd'")
        # panoul gazdei de pe telefon, prin linkul de administrare
        pc = host.context.new_page(); pc.set_default_timeout(8000); pc.goto(BASE + '/gazda'); pc.wait_for_selector('#panou:visible')
        g = host.evaluate("JSON.parse(localStorage.getItem('karaoke:gazda'))")
        tel = page(390, 844, is_mobile=True, has_touch=True); tel.goto(f"{BASE}/gazda#{g['code']}.{g['token']}"); tel.wait_for_selector('#panou:visible')
        assert '#' not in tel.url
        tel.fill('#pentru', 'Bunica'); add(tel, 'fffffffffff ggggggggggg')
        tel.click('#pauza'); until(host, "window.fake.log.at(-1)==='pauza'"); tel.click('#pauza'); until(host, "window.fake.log.at(-1)==='continua'")
        tel.locator('text=Pune următoarea').last.click(); tel.wait_for_timeout(400)
        assert 'ggggggggggg' in tel.locator('.bon').first.inner_text()
        tel.screenshot(path=f'{OUT}/5-gazda-telefon.png', full_page=True); pc.set_viewport_size({'width': 1280, 'height': 860}); pc.screenshot(path=f'{OUT}/4-gazda.png', full_page=True)
        tel.click('#sari'); until(host, "window.fake.log.at(-1)==='ggggggggggg'")
        # „Ale mele”: alege din nou melodii vechi
        dan.click('text=Ale mele'); dan.locator('.alegeri input').nth(0).check(); dan.locator('.alegeri input').nth(1).check()
        assert '2 melodii' in dan.inner_text('#trimite'); dan.screenshot(path=f'{OUT}/6-alemele.png', full_page=True); dan.click('#trimite'); dan.wait_for_selector('.rezultat .bine')
        # WebSocket blocat (extensie, rețea de firmă): totul merge prin cereri obișnuite
        for mode in ('class{constructor(){this.readyState=0}close(){}send(){}}', 'class{constructor(){this.readyState=3;setTimeout(()=>this.onclose({code:1006}))}close(){}send(){}}'):
            b2 = page(1366, 768); b2.add_init_script(f'window.WebSocket={mode}')
            b2.goto(f"{BASE}/ecran#{g['code']}.{g['token']}"); b2.wait_for_selector('#porneste:visible')
            b3 = page(390, 844); b3.add_init_script(f'window.WebSocket={mode}'); b3.goto(f'{BASE}/?c={code}'); b3.wait_for_selector('#inscriere:visible')
            assert not b3.is_visible('#offline')
            b3.fill('#nume', 'Blocat'); b3.fill('#telefon', '07333333' + ('33' if 'readyState=0' in mode else '34')); b3.check('#acord'); b3.click('#date button'); b3.wait_for_selector('#verifica:visible')
            b3.fill('#otp', sms[-1]['textMessage']['text'].split('este ')[1][:6]); b3.click('#verifica button.tare'); b3.wait_for_selector('#camera:visible')
            n = b3.locator('.vot[aria-pressed=true]').count(); b3.locator('.vot').first.click(); until(b3, f"document.querySelectorAll('.vot[aria-pressed=true]').length==={n + 1}")
            b2.close(); b3.close()
        pc.goto(BASE + '/ajutor'); pc.screenshot(path=f'{OUT}/7-ajutor.png'); pc.goto(BASE + '/?start'); pc.wait_for_selector('#ca-gazda:visible')
        assert tel.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'derulare laterală'
        tel.on('dialog', lambda d: d.accept()); tel.click('#inchide'); ana.wait_for_selector('#start:visible'); host.wait_for_selector('text=Camera s-a închis')
        assert 'închis' in ana.inner_text('#mesaj')
        bad = page(390, 844); bad.goto(BASE); bad.fill('#cod', 'ZZZZZ'); bad.click('#intra button'); bad.wait_for_selector('text=Nu există o cameră')
        for pg in (ana, bad):
            assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'derulare laterală'
        errs = [e for e in errs if 'WebSocket' not in e and 'ERR_NAME_NOT_RESOLVED' not in e]  # miniaturile YouTube lipsesc offline
        assert not errs, errs
        turns = [m['textMessage']['text'] for m in sms if 'karaoke:' in m['textMessage']['text']]
        print('OK', len(sms), 'SMS;', turns)
finally:
    os.killpg(proc.pid, signal.SIGKILL)
