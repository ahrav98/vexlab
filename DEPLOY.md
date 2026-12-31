# Put VEX Lab online

VEX Lab has two parts: the app files in `dist/` and a small AI server in `server/`.
The production server (`server/serve.ts`) serves both. Live sync uses a SQLite database through Node's built-in `node:sqlite` module (Node 24), so you do not need a separate database server.

## Run it on your computer

1. Install Node 24 or newer.
2. Run `npm install`.
3. Run `npm run dev` and open http://localhost:3000.

For a dev server that restarts by itself if it stops, run `npm run dev:keep` instead.
It uses the same port 3000 and writes each start and stop to the terminal.

The dev server also serves the AI routes. Put your keys in `.env.local` (copy `.env.example`) or in project secrets.

## Sign in on two devices (live sync)

VEX Lab can keep one robot workspace in step between a phone and a computer.

1. Open the app on the computer and press **Sync** in the top bar.
2. Choose **Create account** and pick a name and a password (8 or more characters).
3. On the phone, open the same link, press **Sync**, and sign in with the same name and password.
4. Keep the Builder open on the phone. Parts, programs, and routes from the computer show up live.

Notes:
- Accounts, the latest workspace for each account, and team data are stored in a SQLite database at `.data/sync/sync.sqlite` on the server (or in `VEX_SYNC_DATA_DIR`). Passwords are hashed. Older JSON files in that folder are moved into the database on first start. The folder is in `.gitignore`; do not commit it.
- In the Sync window, an account owner can make invite codes so a team or class can join the workspace as a viewer (view only) or an editor (can change). The owner can change roles, remove members, and revoke codes. A member can leave the team workspace at any time. Viewers' changes do not upload to the team workspace.
- The Sync window also has **Change password** (signs out other devices), **Sign out other devices**, and **Delete account** (removes the account and its saved workspace on the server; robots on the device stay).
- Live sync uses a session cookie and works on https and localhost. A phone and a computer on different networks need the deployed https link (see Render below), not localhost.
- Live sync saves chats and robot restore points only on devices that turn on **Sync AI chats and restore points** in the Sync window. The option is off by default. The server keeps the last saved copy when a device does not send them. A workspace upload must be under about 1.5 MB; if the extra data is too large, the app tells the user and keeps robots and routes syncing without it.
- On a host with a temporary disk, such as the Render free plan, accounts and synced data are lost when the service restarts or redeploys. For accounts that must last, use a host with a persistent disk and point `VEX_SYNC_DATA_DIR` at it. See **Keep live sync data** below. While storage is temporary, the Sync window shows a clear warning and a **Save all robots to a file** button.
- The owner tab uploads changes after a short pause. If two devices save at the same moment, the device that saves second loads the newer copy and shows a message.
- Live sync does not need any AI key.

## Keep live sync data (persistent disk)

On startup the server prints the folder it uses for live sync (`Sync data folder: ...`).
By default this is `.data/sync` inside the app folder. That folder is lost when a hosting site
rebuilds or replaces the container, unless the folder is on a persistent disk.

### Docker (named volume)

The `Dockerfile` sets `VEX_SYNC_DATA_DIR=/app/.data/sync` and marks it as a volume.
Use a named volume so a new container keeps the accounts:

```bash
docker build -t vex-lab .
docker run -p 3000:3000 -v vexlab-sync:/app/.data/sync vex-lab
```

Or use the included `docker-compose.yml`, which adds the named volume `vex-sync-data`:

```bash
docker compose up --build -d
```

### Render (paid persistent disk)

Render's free plan has a temporary disk. To keep accounts across restarts and deploys:

1. Upgrade the service to a paid instance type.
2. In the Render dashboard, open the service and add a **Disk** with mount path `/var/data`.
3. In **Environment**, add `VEX_SYNC_DATA_DIR` with the value `/var/data/sync`.
4. Deploy again. The startup log shows `Sync data folder: /var/data/sync`.

Without these steps on the free plan, live sync works while the service is awake. If it restarts,
accounts and synced workspaces are gone. The app shows a warning in the log and in the Sync window
when `RENDER` is set and no persistent folder is chosen. The Sync window warning also offers
**Save all robots to a file**. The warning turns off by itself when the server reports persistent storage
(`VEX_SYNC_DATA_DIR` on Render, or `VEX_SYNC_PERSISTENT=1` on another host). On Render, the folder
must be an absolute path outside the app folder, like `/var/data/sync`; a relative path or a folder
inside the app does not count. Set `VEX_SYNC_PERSISTENT=0` to force the warning on a temporary host
that does not set `RENDER`.

## Train VEX Coach and Code Mode

VEX Lab has a trainer agent that makes VEX Coach and Code Mode better with verified examples.
It asks the configured AI providers to solve sample VEX tasks, checks each answer with the robot and code checkers, repairs failing code once, and saves only verified examples in `server/vex-training.json`. When a user asks a question, the best matching example is added to the system prompt as a style reference.

Run `npm run train:vex` on your computer. Add `-- --help` to see options. The trainer uses only generic robot templates, never user robots. See `AI-TRAINING.md` for details.

## Test the production build on your computer

1. Run `npm run build`.
2. Run `npm start`.
3. Open http://localhost:3000.

`npm start` reads `.env` and `.env.local` if they exist. Real hosting sites set environment variables in their dashboard instead.

## Host it on Render (free plan)

The site name in `render.yaml` is `vex-lab`. When that name is free, the public link is `https://vex-lab.onrender.com`.

1. Push this project to GitHub, to the default branch (usually `main`). If your local branch has another name, push it to `main` with `git push origin HEAD:main`. The included `.github/workflows/ci.yml` runs the type check, tests, build, and browser tests on each push and pull request.
2. Make an account at https://render.com and connect your Git account.
3. Press **New** → **Blueprint** and pick this repository and the branch you push to (usually `main`). Render reads `render.yaml`.
4. Render asks for the values of `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, and `EXA_API_KEY` during setup. Paste the keys you have, or leave them blank and add them later in the service's **Environment** tab.
   Keys are optional. Without keys, the builder, starter robots, backup, share links, dry run, and the built-in code generator still work.
5. Deploy and open the URL Render gives you. It looks like `https://vex-lab.onrender.com`.

### Automatic updates

`render.yaml` sets `autoDeployTrigger: commit`. Each push to the linked branch (usually `main`) makes Render build and deploy the site again by itself. You do not need to press Deploy. To publish a change, commit it and push it to that branch (for example `git push origin main`).

- Watch each build on the service's **Deploys** page in the Render dashboard.
- To deploy only after the GitHub Actions checks pass, change `autoDeployTrigger` to `checksPass` in `render.yaml`.
- If `vex-lab` is already taken, Render asks you for another name when you create the Blueprint. You can also change `name:` in `render.yaml`, or add a custom domain in Render after the deploy. The Freebuff preview link is set by Freebuff and cannot be renamed.

Notes:
- The free plan sleeps after a while with no visits. The first visit then takes about a minute to wake up.
- Keys stay on the server. They are never sent to the browser. After a deploy, open `/api/ai/status` to see which of the four keys the running service found (`true` or `false`).
- AI routes are limited to 20 requests a minute for each visitor address, so a public link cannot use up your free keys fast. On Render the address comes from Cloudflare's `CF-Connecting-IP` header; without it the server uses the last `X-Forwarded-For` entry, then the socket address. If you add another proxy in front, keep HTTPS, pass `X-Forwarded-Proto`, keep `Host`, and append to `X-Forwarded-For`.
- Every response has security headers (Content-Security-Policy, no framing, no MIME sniffing, HSTS on HTTPS, and more). Changes from other sites are refused. See [SECURITY.md](SECURITY.md).

## Host it with Docker instead

```bash
docker build -t vex-lab .
docker run -p 3000:3000 -e GEMINI_API_KEY=your_key -e GROQ_API_KEY=your_key -v vexlab-sync:/app/.data/sync vex-lab
```

Then open http://localhost:3000. The named volume keeps live sync data (see **Keep live sync data**).

## Phone app and offline use

- The production server sends a web app manifest and a service worker.
- Press **Install** in the top bar for the install button, the short iPhone and iPad steps, and the offline note. In Chrome and Edge, **Install app** opens the browser install prompt. On iPhone and iPad, use Share > Add to Home Screen.
- After the first visit, the service worker saves the page, script, styles, icons, part photos, and 3D view files, so the Builder opens offline. AI chat, Photo scan, AI design, Sync, and web search need a network connection. While offline, a note under the top bar says **Offline — AI needs internet**, and Code Mode falls back to the built-in generator.
- If an app file fails to load, or a part such as the 3D view cannot load in an old tab after a new version is deployed, a recovery screen opens with a **Reload** button. Your work stays in this browser.
- Offline mode and install need HTTPS (or localhost). Render and most hosts give you HTTPS for free.
- The service worker only runs in production builds, not in `npm run dev`.

## Files to know

- `server/serve.ts` - production server (static files + `/api/ai/*` + `/api/sync/*`).
- `server/ai.ts` - AI routes and provider calls.
- `server/sync.ts` - account, live sync, and team workspace routes; data is saved in `.data/sync/sync.sqlite` (not committed).
- `server/trainer.ts`, `server/training.ts`, `server/vex-training.json` - trainer agent for VEX Coach and Code Mode, plus its verified examples. Run `npm run train:vex` to refresh them (`AI-TRAINING.md`).
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/` - phone install and offline cache.
- `render.yaml`, `Dockerfile` - hosting setup.
