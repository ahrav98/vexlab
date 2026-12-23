# Put VEX Lab online

VEX Lab has two parts: the app files in `dist/` and a small AI server in `server/`.
The production server (`server/serve.ts`) serves both. You do not need a database.

## Run it on your computer

1. Install Node 24 or newer.
2. Run `npm install`.
3. Run `npm run dev` and open http://localhost:3000.

The dev server also serves the AI routes. Put your keys in `.env.local` (copy `.env.example`) or in project secrets.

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
5. Deploy and open the URL Render gives you.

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

- `server/serve.ts` - production server (static files + `/api/ai/*`).
- `server/ai.ts` - AI routes and provider calls.
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/` - phone install and offline cache.
- `render.yaml`, `Dockerfile` - hosting setup.
