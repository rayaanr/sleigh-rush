# Menu and mid-race screenshots, desktop and phone.
import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        for name, vp, mob in [('desktop', {'width': 1280, 'height': 720}, False), ('phone', {'width': 800, 'height': 380}, True)]:
            ctx = await b.new_context(viewport=vp, has_touch=mob, is_mobile=mob)
            await ctx.add_init_script("localStorage.setItem('sr-gfx','" + ('low' if mob else 'high') + "'); localStorage.setItem('sr-name','Rayaan')")
            pg = await ctx.new_page()
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8787/', timeout=120000)
            await pg.wait_for_function('window.__game', timeout=120000); await pg.wait_for_timeout(3000)
            await pg.screenshot(path=f'shots/play_{name}_menu.png')
            await pg.evaluate("document.getElementById('solo').click()"); await pg.wait_for_timeout(500)
            for t, tag in [(9, 'a'), (22, 'b')]:
                await pg.evaluate(f"window.__auto = true; __game.sim({t})"); await pg.wait_for_timeout(2500)
                await pg.screenshot(path=f'shots/play_{name}_{tag}.png')
            print(name, errs or 'no errors'); await ctx.close()
        await b.close()
asyncio.run(main())
