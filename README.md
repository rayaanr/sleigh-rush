# Sleigh Rush

A multiplayer sleigh race down a snowy mountain. Up to eight players race live, throw snowballs at whoever is ahead, and score points for their country.

**Play it:** https://sleigh-rush.netlify.app

Built for [Netlify Unwrapped](https://www.netlify.com/unwrapped/) 2026, week 1 (games), on **Netlify Server**.

## How to play

- **Quick race** puts you in the next race. It starts after 12 seconds, and bots fill any empty seats. Each quick race is on a randomly chosen track.
- **Race a friend** gives you a 4-letter code and a link to share. Only the people with the code race: there are no bots unless the host ticks **Add bots**. The host picks the track and the number of laps, then starts the race.
- **Practice offline** is a solo race against bots on the track and laps you choose. It scores no points.

There are four tracks, from the 1.1 km Pinecone Sprint to the 3.8 km Glacier Run, and a race can be 1 to 3 laps. Crossing the lap line puts you back at the top of the mountain at full speed. Rocks, snowmen, snowball piles and gifts are laid out afresh for every race, and differently on each lap.

| | Keyboard | Phone |
|---|---|---|
| Steer | Arrow keys or A / D | Left and right buttons |
| Brake | Down arrow or S | Brake button |
| Throw a snowball | Space | Throw button |
| Sound on or off | M | Speaker button |

Blue rings on the snow refill your snowballs. Gifts give a speed boost. Rocks stop you; snowmen only slow you down.

Two ways to catch up: tuck in behind another sleigh and its **slipstream** pulls you along, and land a jump straight for a **boost** that grows with your air time.

Finishing an online race earns points for your country: 100, 80, 65, 50, 40, 30, 20 or 10 by place, plus 5 per snowball hit (up to 25), plus up to 20 style points (2 per jump, 1 per two seconds in a slipstream). Your country comes from your connection, so there is no location prompt.

## How it uses Netlify

### Netlify Server

Live multiplayer needs one process that stays running and holds every player's connection. That is what Netlify Server provides, and the game does not work without it. The whole server is one handler, [`netlify/server/index.ts`](netlify/server/index.ts), which hands connections to the race host in [`src/server/hub.ts`](src/server/hub.ts).

| Feature | What the game does with it |
|---|---|
| `upgradeWebSocket()` | One WebSocket per player carries lobby updates, 20 position snapshots a second, snowball throws and hits, finishes and results. |
| Long-running process | Lobbies, matchmaking and running races live in memory. The server also drives the bots, using the same physics code as the browser. |
| Server-pushed live feed | The menu shows how many people are racing right now and the latest finishes, pushed over the same socket every few seconds. |
| `getContext().geo` | Detects each player's country for the lobby flags and the leaderboard. |
| `onShutdown()` + `getWebSockets()` | Before an instance stops, the leaderboard is saved and every socket is closed with code 1012, so browsers reconnect straight away. |
| `config` | The server only handles `/ws` and `/api/*`; pages and assets stay on the CDN. One instance (`scale.max: 1`) in `fra`, because races are held in memory. |

**Races survive restarts.** Instances get replaced on every deploy, and connections are cut after 30 minutes. When a connection drops mid-race, the other sleighs keep moving in the browser while it reconnects. If the server still has the race, the player takes their seat back. If it is a new instance that has never seen the race, the browser sends what it knows (who is racing, where every sleigh is, when the race started) and the server rebuilds the race and carries on. Private lobbies reopen under the same code.

### Netlify Blobs

Country totals are one JSON record in a Blobs store named `leaderboard`, written a few seconds after each change and again on shutdown. Deploy previews write to their own key, so test races never change the real board. See [`src/server/board.ts`](src/server/board.ts).

## How it is built

```
netlify/server/index.ts   Netlify Server entry: WebSocket upgrade, /api/health, /api/leaderboard
src/server/               Race host: rooms, matchmaking, bots, results, leaderboard
src/shared/               Code that runs in both the browser and the server:
                          the course, sleigh physics, bot driving, the network protocol
src/client/               The game: three.js rendering, input, sound, menus, networking
src/models/               Every 3D model, built in code (no model files)
scripts/dev-server.ts     Local stand-in for Netlify Server, running the same race host
tests/                    Unit tests (Vitest) and browser test scripts (Playwright)
```

- **No frameworks.** Vite, TypeScript, three.js, and plain HTML and CSS for the menus.
- **Who decides what.** Each browser drives its own sleigh and sends its position 20 times a second. The server runs the race: the lobby, the shared start time, the bots, the finish order and the points. Other sleighs are shown about a tenth of a second in the past, so their movement is smooth. A snowball hit is decided by the browser of the player being hit.
- **One course for everyone.** Rocks, snowmen and pickups are placed from a fixed seed, so the server and every browser build the same mountain.
- **All models are code.** Sleighs, riders, reindeer, trees, cabins and the mountain range are generated when the page loads. Distant trees are flat cards showing a picture of the detailed tree, rendered once at startup. `/gallery.html` shows each model on its own.
- **Phones.** Graphics quality steps down automatically if the frame rate drops.
- **Scoring is done by the server.** It counts each player's jumps and time in a slipstream from the positions they stream, so style points do not rely on a browser's own claim.

### Limits and safeguards

- The server trusts each browser for its own sleigh's position and finish. To keep the leaderboard fair it refuses finishes faster than any sleigh could cover the race distance, caps snowball-hit points, and limits how many awards one network address can earn per minute.
- A friends race with one rider and no bots is a time trial and scores nothing.
- Player names are cleaned on the server (14 characters, no markup), and each connection is limited to 90 messages a second.
- A device running below about 20 frames a second races in slow motion compared with everyone else.

## Run it locally

Needs Node 22.12 or newer.

```bash
npm install
npm run dev        # game server on :8787 and Vite on :5173
```

Open http://localhost:5173. Open it in a second window to race yourself.

```bash
npm test           # unit tests: physics, race host, reconnects, leaderboard
npm run build      # typecheck and build to dist/
npm run preview    # build, then serve dist/ with the local game server on :8787
```

Locally the leaderboard is kept in memory and your country defaults to Sri Lanka (`DEV_COUNTRY=DE npm run dev` changes it).
