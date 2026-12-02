# Draw calls and triangles at points along the course, per quality level; plus a full autopilot race.
import asyncio, json
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 640, 'height': 360})
        pg = await ctx.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and '404' not in m.text else None)
        await pg.goto('http://localhost:8787/', timeout=120000)
        await pg.wait_for_function('window.__game', timeout=120000)
        for lvl in (2, 1, 0):
            await pg.evaluate(f'__game.applyQuality({lvl})')
            rows = []
            for s in (30, 400, 1200, 2000):
                await pg.evaluate(f"window.__cam = {{s:{s}-7,u:0,h:3.2,ls:{s}+11,lu:0,lh:1,fov:68}}")
                await pg.wait_for_timeout(1500)
                r = await pg.evaluate('[__game.info.render.calls, __game.info.render.triangles]')
                rows.append(f's={s}: {r[0]} calls, {round(r[1]/1000)}k tris')
            print(['low', 'medium', 'high'][lvl], '|', ' | '.join(rows))
        await pg.evaluate('window.__cam = null; __game.applyQuality(0); window.__auto = true; __game.startCountdown()')
        res = await pg.evaluate("""(() => { const G = __game; let t = 0; while (G.state !== 'results' && t < 200) { G.sim(2); t += 2; } return { t, state: G.state, times: G.racers.map(r => +r.finishTime.toFixed(1)), bad: G.racers.filter(r => !isFinite(r.s + r.u + r.y)).length }; })()""")
        print('race:', json.dumps(res))
        print('errors:', errs or 'none')
        await b.close()
asyncio.run(main())
