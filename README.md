# GRIDRACER on Cloudflare

Graph-paper racing for phones, with online races between friends on their own devices.
Cloudflare builds and runs everything from this GitHub repository. Nothing to install on your computer.

## What's in here

| File | What it does |
|---|---|
| `public/index.html` | The whole game |
| `src/worker.js` | The server: hands out the game, and runs one live "room" per online race |
| `wrangler.jsonc` | Settings Cloudflare reads when it builds (the game folder, the room server) |
| `package.json` | Lets Cloudflare's builder fetch its deploy tool |
| `test/local-server.mjs` | Optional: a local stand-in for testing on your own computer |

## Put it online (about 10 minutes)

1. **Make a GitHub repository.** On github.com, select **New repository**, name it `gridracer`, and create it.
   Upload this whole folder's contents into it (on the repository page: **Add file**, then **Upload files**, and drag everything in, keeping the `public`, `src` and `test` folders).
2. **Sign up for Cloudflare** at dash.cloudflare.com (the free plan is enough).
3. In the Cloudflare dashboard, open **Workers & Pages**, select **Create application**, then choose to **import a repository** (connect GitHub when asked and allow access to `gridracer`).
4. Pick the `gridracer` repository. Leave the build settings as they are:
   - Build command: *(empty)*
   - Deploy command: `npx wrangler deploy`
5. Select **Deploy**. After a minute or so you get an address like `https://gridracer.<your-name>.workers.dev`.

That's it. Open that address on your phone and play.

## Play online with a friend

1. Both open the address on your own phones.
2. Each type a name under **Multiplayer**.
3. You tap **Host a game**, draw the track and open the room. Your friend taps **Join a game** and picks your game.
4. You press start when everyone's in.

If a phone loses its connection for a moment, the race carries on: a guest's car is driven by the computer until they're back, and guests wait up to 15 seconds for a host who drops out.

## Updating the game

Change a file in the GitHub repository (or upload a new `public/index.html`). Cloudflare rebuilds and redeploys on every change, usually within a minute.

## Home screen

On a phone, open the address in the browser and choose **Add to Home Screen** (Safari: Share button; Chrome: menu). It then opens like an app.

## Cost

Cloudflare's free plan allows 100,000 requests a day, and every message between a phone and a room counts as one. A race among friends uses a few thousand, so casual play stays free. On the free plan you are never charged: if a daily limit were ever reached, online games would stop working until the next day.

## Testing on your own computer (optional)

With Node.js installed: `node test/local-server.mjs`, then open `http://localhost:8787` in two browser windows.
This runs the real room code from `src/worker.js` inside a small imitation of Cloudflare, so it's close to, but not exactly, the real thing.

## Known limits

- The host's phone runs the race. If the host leaves for good, the race ends for everyone.
- The lobby (the list of open games) is shared by everyone using your address, so it suits friends, not thousands of strangers.
- Anyone with the address can join a listed game. There are no accounts or passwords.
