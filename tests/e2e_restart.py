# A real browser in an online race; the game server is killed and restarted mid-race.
# The browser should reconnect, rebuild the race on the new server, and carry on.
import asyncio, subprocess, os, signal, json, urllib.request
from playwright.async_api import async_playwright
def server():
    return subprocess.Popen(['npx', 'tsx', 'scripts/dev-server.ts', '--static', 'dist'], env={**os.environ, 'PORT': '8787'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=os.setsid)
def health():
    return json.loads(urllib.request.urlopen('http://localhost:8787/api/health', timeout=5).read())
async def main():
    srv = server(); await asyncio.sleep(4)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            ctx = await b.new_context(viewport={'width': 480, 'height': 270})
            await ctx.add_init_script("localStorage.setItem('sr-gfx','low'); localStorage.setItem('sr-name','Rayaan')")
            pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8787/', timeout=120000)
            await pg.wait_for_function("document.getElementById('net').classList.contains('on')", timeout=60000)
            print('menu status:', await pg.inner_text('#net'))
            await pg.evaluate("window.__auto = true; document.getElementById('play').click()")
            await pg.wait_for_function("__game.state === 'race' && __game.racers.find(r => r.player).s > 150", timeout=240000)
            print('racing:', await pg.evaluate("JSON.stringify(__game.link)"), '| server', health())
            os.killpg(srv.pid, signal.SIGKILL); print('server killed')
            await pg.wait_for_function("__game.link.linkLost === true", timeout=30000)
            s0 = await pg.evaluate("__game.racers.map(r => Math.round(r.s))")
            await asyncio.sleep(3)
            srv = server(); print('server restarted')
            await pg.wait_for_function("__game.link.linkLost === false", timeout=40000)
            link = await pg.evaluate("__game.link"); h = health()
            await pg.wait_for_timeout(6000)
            s1 = await pg.evaluate("__game.racers.map(r => Math.round(r.s))")
            ctl = await pg.evaluate("__game.racers.map(r => r.control)")
            print('after restart: online', link['online'], '| server', h)
            print('controls:', ctl); print('positions at drop :', s0); print('positions after   :', s1)
            print('toast/errors:', errs or 'none')
            await b.close()
    finally:
        try: os.killpg(srv.pid, signal.SIGKILL)
        except Exception: pass
asyncio.run(main())
