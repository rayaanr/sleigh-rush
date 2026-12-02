# Two real browsers race each other through the local game server.
import asyncio, time
from playwright.async_api import async_playwright
URL = 'http://localhost:8787/'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        errs = []
        pages = []
        for name, vp in [('Rayaan', {'width': 640, 'height': 360}), ('Kasun', {'width': 300, 'height': 560})]:
            ctx = await b.new_context(viewport=vp, has_touch=vp['width'] < 500, is_mobile=vp['width'] < 500)
            await ctx.add_init_script("localStorage.setItem('sr-gfx','low')")
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e, n=name: errs.append(n + ': ' + str(e)))
            pg.on('console', lambda m, n=name: m.type == 'error' and errs.append(n + ' console: ' + m.text))
            await pg.goto(URL + '?gfx=low', timeout=90000)
            pages.append((name, pg))
        A, B = pages[0][1], pages[1][1]
        for name, pg in pages:
            await pg.wait_for_function("document.getElementById('net').classList.contains('on')", timeout=60000)
            await pg.evaluate("localStorage.setItem('sr-gfx','low')")
        await A.screenshot(path='shots/mp_menu_desktop.png'); await B.screenshot(path='shots/mp_menu_phone.png')
        for name, pg in pages:
            await pg.fill('#name', name); await pg.dispatch_event('#name', 'change')
            await pg.evaluate("document.getElementById('play').click()")
        await A.wait_for_timeout(1500)
        print('lobby A:', await A.inner_text('#lbList'))
        await A.screenshot(path='shots/mp_lobby_desktop.png'); await B.screenshot(path='shots/mp_lobby_phone.png')
        for _, pg in pages: await pg.evaluate('window.__auto = true')
        await A.wait_for_function("__game.state === 'race'", timeout=90000)
        info = await A.evaluate("__game.racers.map(r => [r.k, r.name, r.flag, r.human, r.control, r.player])")
        print('roster A:', info)
        t0 = time.time(); shot = False; frames = []
        while time.time() - t0 < 560:
            await A.wait_for_timeout(2000)
            st = [await pg.evaluate("[__game.state, Math.round(__game.racers.find(r=>r.player).s), __game.racers.filter(r=>r.human && !r.player).map(r=>Math.round(r.s)).join(',')]") for _, pg in pages]
            frames.append(st)
            if not shot and st[0][1] > 600: await A.screenshot(path='shots/mp_race_desktop.png'); await B.screenshot(path='shots/mp_race_phone.png'); shot = True
            if all(s[0] == 'results' for s in st): break
        print('progress (me s / other human s seen):', frames[::5], frames[-1])
        await A.wait_for_timeout(1500)
        await A.screenshot(path='shots/mp_results_desktop.png'); await B.screenshot(path='shots/mp_results_phone.png')
        for name, pg in pages: print(name, 'results:', (await pg.inner_text('#resList')).replace('\n', ' | '))
        print('errors:', errs or 'none')
        await b.close()
asyncio.run(main())
