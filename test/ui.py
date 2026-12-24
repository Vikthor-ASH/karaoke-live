"""Parcurge o seară completă în Chrome: gazdă + două telefoane. YouTube este simulat."""
import http.server, json, os, signal, subprocess, sys, tempfile, threading, time, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
TITLES = {'aaaaaaaaaaa': 'Dragostea din tei (Karaoke cu versuri)', 'bbbbbbbbbbb': 'Bohemian Rhapsody Karaoke', 'ccccccccccc': 'Vara nu dorm, versuri sincronizate', 'eeeeeeeeeee': 'Videoclip blocat'}
sms = []
class Fake(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, o):
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps(o).encode())
    def do_GET(self):
        v = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)['url'][0].split('v=')[1]
        self.reply({'title': TITLES.get(v, v)})
    def do_POST(self):
        sms.append(json.loads(self.rfile.read(int(self.headers['content-length'])))); self.reply({})
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fake)
threading.Thread(target=srv.serve_forever, daemon=True).start()
F = f'http://127.0.0.1:{srv.server_port}'
BASE = 'http://localhost:8811'
v = dict(OEMBED=F + '/o', SMS_API=F, SMS_USER='u', SMS_PASS='p', SMS_SIGNING_KEY='k', SMS_NUMBER='0700 000 000', ADMIN_PIN='4321')
proc = subprocess.Popen(['npx', 'wrangler', 'dev', '--port', '8811', '--inspector-port', '8911', '--persist-to', tempfile.mkdtemp()] + [x for k, w in v.items() for x in ('--var', f'{k}:{w}')],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, env={**os.environ, 'CI': '1', 'WRANGLER_SEND_METRICS': 'false'})
YT = '''window.YT={PlayerState:{ENDED:0},Player:class{constructor(i,o){this.o=o;window.fake=this;this.log=[];setTimeout(()=>o.events.onReady(),20)}
loadVideoById(v){this.log.push(v);if(v==='eeeeeeeeeee')setTimeout(()=>this.o.events.onError({data:150}),50)}stopVideo(){}end(){this.o.events.onStateChange({data:0})}}};onYouTubeIframeAPIReady();'''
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
        def phone(name, num):
            pg = page(390, 844, is_mobile=True, has_touch=True)
            pg.goto(f'{BASE}/?c={code}'); pg.fill('#nume', name); pg.fill('#telefon', num); pg.check('#acord')
            if name == 'Ana': pg.screenshot(path=f'{OUT}/1-inscriere.png', full_page=True)
            pg.click('#date button'); pg.wait_for_selector('#verifica:visible')
            pg.fill('#otp', sms[-1]['textMessage']['text'].split('este ')[1][:6]); pg.click('#verifica button.tare')
            pg.wait_for_selector('#camera:visible'); return pg
        ana, dan = phone('Ana', '0711111111'), phone('Dan', '0722222222')
        def add(pg, vid):
            pg.fill('#link', 'https://youtu.be/' + vid); pg.click('text=Pune în coadă'); pg.wait_for_selector('#adauga-e.bine')
        add(ana, 'aaaaaaaaaaa'); add(ana, 'bbbbbbbbbbb'); add(dan, 'ccccccccccc'); add(dan, 'eeeeeeeeeee')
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
        # conexiune pierdută și refăcută
        ana.context.set_offline(True); ana.context.set_offline(False)
        host.click('summary'); host.wait_for_selector('#oameni li'); host.screenshot(path=f'{OUT}/4-gazda.png', full_page=True)
        host.on('dialog', lambda d: d.accept()); host.click('#inchide'); ana.wait_for_selector('#start:visible')
        assert 'închis' in ana.inner_text('#mesaj')
        bad = page(390, 844); bad.goto(BASE); bad.fill('#cod', 'ZZZZZ'); bad.click('#intra button'); bad.wait_for_selector('text=Nu există o cameră')
        for pg in (ana, bad):
            assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'derulare laterală'
        errs = [e for e in errs if 'WebSocket' not in e]
        assert not errs, errs
        turns = [m['textMessage']['text'] for m in sms if 'karaoke:' in m['textMessage']['text']]
        print('OK', len(sms), 'SMS;', turns)
finally:
    os.killpg(proc.pid, signal.SIGKILL)
