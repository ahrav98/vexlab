# Put VEX Lab online

VEX Lab has two parts: the app files in `dist/` and a small AI server in `server/`.
The production server (`server/serve.ts`) serves both. You do not need a database.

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
- Accounts and the latest workspace for each account are stored in `.data/sync` on the server. Passwords are hashed. This folder is in `.gitignore`; do not commit it.
- Live sync uses a session cookie and works on https and localhost. A phone and a computer on different networks need the deployed https link (see Render below), not localhost.
- On a host with a temporary disk, such as the Render free plan, accounts and synced data are lost when the service restarts or redeploys. For accounts that must last, use a host with a persistent disk and point `VEX_SYNC_DATA_DIR` at it, or move the store to a database.
- The owner tab uploads changes after a short pause. If two devices save at the same moment, the device that saves second loads the newer copy and shows a message.
- Live sync does not need any AI key.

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

1. Push this project to GitHub, GitLab, or another Git host.
2. Make an account at https://render.com and connect your Git account.
3. Press **New** → **Blueprint** and pick this repository. Render reads `render.yaml`.
4. In the service's **Environment** tab, add the keys you have:
   `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `EXA_API_KEY`.
   Keys are optional. Without keys, the builder, starter robots, backup, share links, dry run, and the built-in code generator still work.
5. Deploy and open the URL Render gives you. It looks like `https://vex-lab.onrender.com`.

To get a different https name, change `name:` in `render.yaml` before you deploy, or add a custom domain in Render after the deploy. If `vex-lab` is already taken, Render asks you for another name. The Freebuff preview link is set by Freebuff and cannot be renamed.

Notes:
- The free plan sleeps after a while with no visits. The first visit then takes about a minute to wake up.
- Keys stay on the server. They are never sent to the browser.
- AI routes are limited to 20 requests a minute for each address, so a public link cannot use up your free keys fast.

## Host it with Docker instead

```bash
docker build -t vex-lab .
docker run -p 3000:3000 -e GEMINI_API_KEY=your_key -e GROQ_API_KEY=your_key vex-lab
```

Then open http://localhost:3000.

## Phone app and offline use

- The production server sends a web app manifest and a service worker.
- On a phone, open the site in the browser menu and choose **Add to Home screen** or **Install app**.
- After the first visit, the builder opens offline. AI answers need a network connection.
- Offline mode and install need HTTPS (or localhost). Render and most hosts give you HTTPS for free.
- The service worker only runs in production builds, not in `npm run dev`.

## Files to know

- `server/serve.ts` - production server (static files + `/api/ai/*` + `/api/sync/*`).
- `server/ai.ts` - AI routes and provider calls.
- `server/sync.ts` - account and live sync routes; data is saved in `.data/sync/` (not committed).
- `server/trainer.ts`, `server/training.ts`, `server/vex-training.json` - trainer agent for VEX Coach and Code Mode, plus its verified examples. Run `npm run train:vex` to refresh them (`AI-TRAINING.md`).
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/` - phone install and offline cache.
- `render.yaml`, `Dockerfile` - hosting setup.
