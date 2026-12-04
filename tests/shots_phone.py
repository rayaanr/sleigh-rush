# Phone screens in portrait and landscape: menu, lobby, race, results.
import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        for name, vp in [('port', {'width': 390, 'height': 780}), ('land', {'width': 780, 'height': 360})]:
            ctx = await b.new_context(viewport=vp, has_touch=True, is_mobile=True, device_scale_factor=2)
            await ctx.add_init_script("localStorage.setItem('sr-gfx','low'); localStorage.setItem('sr-name','Rayaan')")
            pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8787/', timeout=120000)
            await pg.wait_for_function("window.__game && document.getElementById('net').classList.contains('on')", timeout=120000); await pg.wait_for_timeout(2500)
            await pg.screenshot(path=f'shots/ph_{name}_menu.png')
            await pg.evaluate("document.getElementById('friend').click()"); await pg.wait_for_timeout(2500)
            await pg.screenshot(path=f'shots/ph_{name}_lobby.png')
            await pg.evaluate("document.getElementById('lbLeave').click()"); await pg.wait_for_timeout(500)
            await pg.evaluate("document.getElementById('solo').click()"); await pg.wait_for_timeout(500)
            await pg.evaluate("window.__auto = true; __game.sim(14)"); await pg.wait_for_timeout(2500)
            await pg.screenshot(path=f'shots/ph_{name}_race.png')
            await pg.evaluate("(() => { let t = 0; while (__game.state !== 'results' && t < 200) { __game.sim(2); t += 2; } })()"); await pg.wait_for_timeout(3500)
            await pg.screenshot(path=f'shots/ph_{name}_results.png')
            print(name, errs or 'no errors'); await ctx.close()
        await b.close()
asyncio.run(main())
