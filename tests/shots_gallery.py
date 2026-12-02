# Close-ups of every model in the gallery. usage: python3 tests/shots_gallery.py <prefix> name[:az[:el[:zoom]]] ...
import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    prefix = sys.argv[1]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width': 900, 'height': 620})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await pg.goto('http://localhost:8787/gallery.html', timeout=120000)
        await pg.wait_for_function('window.__g', timeout=120000)
        await pg.evaluate('__g.hideBar()')
        for spec in sys.argv[2:]:
            a = spec.split(':'); name = a[0]; args = ','.join(a[1:])
            t = await pg.evaluate(f"__g.show('{name}'{',' + args if args else ''})")
            await pg.wait_for_timeout(1800)
            await pg.screenshot(path=f'shots/{prefix}_{name}.png')
            print(name, t)
        print(errs or 'no errors')
        await b.close()
asyncio.run(main())
