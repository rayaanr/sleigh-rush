# Close-up screenshots of scenery and props inside the real game scene.
# usage: python3 tests/shots_scene.py <prefix> [names...]
import asyncio, sys, json
from playwright.async_api import async_playwright
URL = 'http://localhost:8787/'
async def main():
    prefix = sys.argv[1]; only = sys.argv[2:]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 1000, 'height': 620})
        await ctx.add_init_script("localStorage.setItem('sr-gfx','high')")
        pg = await ctx.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL, timeout=120000)
        await pg.wait_for_function('window.__game', timeout=120000)
        await pg.add_style_tag(content='#menu,#hud,#mute,#lobby{display:none!important}')
        info = await pg.evaluate("""(() => { const G = __game; const sm = G.obs.find(o => o.snowman && o.s > 300), rk = G.obs.find(o => !o.snowman && o.s > 300), pl = G.pickups.find(p => p.kind === 'ammo' && p.s > 200), gf = G.pickups.find(p => p.kind === 'boost');
          return { sm: [sm.s, sm.u], rk: [rk.s, rk.u], pl: [pl.s, pl.u], gf: [gf.s, gf.u], k: G.KICKERS[0], fin: G.FINISH_S }; })()""")
        sm, rk, pl, gf, k, fin = info['sm'], info['rk'], info['pl'], info['gf'], info['k'], info['fin']
        cams = {
          'arch': dict(s=14, u=3, h=2.2, ls=38, lu=0, lh=4.5, fov=60),
          'fence': dict(s=60, u=9.5, h=1.3, ls=66, lu=14, lh=0.6, fov=45),
          'cabin': dict(s=30, u=14, h=3, ls=40, lu=32, lh=3, fov=45),
          'snowman': dict(s=sm[0] - 5.5, u=sm[1] + 2, h=1.8, ls=sm[0], lu=sm[1], lh=1.5, fov=42),
          'rock': dict(s=rk[0] - 6, u=rk[1] + 2.5, h=1.6, ls=rk[0], lu=rk[1], lh=0.6, fov=42),
          'pile': dict(s=pl[0] - 4.5, u=pl[1] + 1.5, h=1.5, ls=pl[0], lu=pl[1], lh=0.4, fov=42),
          'gift': dict(s=gf[0] - 4.5, u=gf[1] + 1.5, h=1.8, ls=gf[0], lu=gf[1], lh=1.0, fov=42),
          'kicker': dict(s=k - 22, u=4, h=3, ls=k + 12, lu=0, lh=1, fov=55),
          'vista': dict(s=250, u=0, h=14, ls=420, lu=0, lh=10, fov=62),
          'trees': dict(s=200, u=6, h=2.2, ls=215, lu=24, lh=4.5, fov=50),
          'mount': dict(s=700, u=0, h=25, ls=760, lu=-120, lh=90, fov=70),
          'mount2': dict(s=1500, u=0, h=40, ls=1400, lu=200, lh=120, fov=75),
          'fin2': dict(s=fin - 30, u=-3, h=2.4, ls=fin + 100, lu=-30, lh=55, fov=28),
          'finish': dict(s=fin - 30, u=-3, h=2.4, ls=fin, lu=0, lh=4.5, fov=60),
        }
        for name, c in cams.items():
            if only and name not in only: continue
            await pg.evaluate(f"window.__cam = {json.dumps(c)}")
            await pg.wait_for_timeout(2500)
            await pg.screenshot(path=f'shots/{prefix}_{name}.png')
        print(errs or 'no errors')
        await b.close()
asyncio.run(main())
