# Security

VEX Lab is a small app for one user, a team, or a class. These protections are in the app itself.
Hosting, accounts, and AI keys still need the steps below.

## What the server does

- **Keys stay on the server.** The browser never gets an AI key. `/api/ai/status` returns only `true` or `false` for each provider. Startup logs list provider names, never key values.
- **Security headers on every response** (`server/security.ts`): Content-Security-Policy, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment, and USB off), `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`.
  - The Content-Security-Policy allows scripts only from this site and one inline load-guard script. The server hashes that script from `dist/index.html` (SHA-256) and updates the hash when the built file changes. There is no `unsafe-inline` for scripts in a production build. Styles allow `unsafe-inline` because the app uses inline style values.
  - `Strict-Transport-Security` is added when the request came over HTTPS (directly or with `X-Forwarded-Proto: https`).
  - These headers come from the production server (`server/serve.ts`). `npm run dev` and `npm run preview` do not add them.
- **Cross-site request guard.** POST and other state-changing routes in `/api/ai/*` and `/api/sync/*` return 403 when `Sec-Fetch-Site` is `cross-site` or when the `Origin` header does not match the `Host` header. This stops another website from using a visitor's browser and network address to spend AI quota or change sync data. `X-Forwarded-Host` is not trusted because a client can send it.
- **Rate limits.** AI routes allow 20 requests a minute for each visitor address. The address comes from `CF-Connecting-IP`, which Cloudflare sets to the visitor address (Render runs behind Cloudflare). Without that header, the server uses the last `X-Forwarded-For` entry, then the socket address. Sign-in, password, registration, and invite joins use the same address for their own failure limits.
- **Live sync streams.** Streams are stored per account, so the same `?client=` id from another account cannot end or replace a stream. One account can hold 24 streams at once. Streams that stop answering server pings are closed.
- **Static files.** The server serves only files inside `dist/` after a real-path check. Dot files and folders such as `/.env` and `/.git/config` return 404. Path tricks return 400, 403, or 404.
- **Accounts.** Passwords use scrypt with a per-account salt. Session tokens are random, stored hashed, and sent in an `HttpOnly`, `SameSite=Lax` cookie that is `Secure` on HTTPS. Login compares hashes in constant time. Body size limits apply to every route, and server timeouts close slow connections.
- **Logs.** The server does not log request bodies, keys, or tokens.

## What the browser does

- React escapes all user text such as robot names, part labels, and chat text. There is no `eval`, no `new Function`, and no `dangerouslySetInnerHTML` from user input (part art is a fixed built-in SVG map).
- AI source links use `rel="noreferrer noopener"`. The wiring sheet opens in a tab with `opener = null`.
- The service worker caches only same-origin app files and never caches `/api/` responses.
- Backup files, robot files, and share links are parsed and normalized before use. A VEXcode project file gives only its Python text (`textContent`); other fields are ignored. A share link keeps robot data in the URL hash, which browsers do not send to the server.

## Dependencies

- `package-lock.json` pins every package, and `npm ci` installs exactly those versions.
- Every push and pull request runs `npm audit --audit-level=high` in CI, so a known high or critical problem in any installed package (including build tools) fails the checks.
- Dependabot checks npm packages and GitHub Actions every week and opens pull requests with updates (`.github/dependabot.yml`).
- The browser loads only the app files bundled from this site. No third-party scripts, fonts, or styles load from other sites.

## AI keys and secrets

- Never commit `.env`, `.env.local`, or real keys. `.env.example` lists the names only.
- On Render: open the service, then **Environment**. Set `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, and `EXA_API_KEY` as needed. `render.yaml` marks them as dashboard values.
- After a deploy, open `https://<your-site>/api/ai/status` and check that each provider you set shows `true`.
- If a key leaks, revoke it at the provider, make a new key, and update the host environment. Then restart or redeploy.

## Limits (not covered)

- The app has no web application firewall, bot protection, or DDoS shield. Render provides HTTPS and a proxy. Use a host or CDN with a WAF for public, high-traffic use.
- Rate limits and failure counts live in memory for each server process. A restart clears them, and two instances do not share them. If you put a proxy other than Cloudflare in front, it must keep `Host`, pass `X-Forwarded-Proto`, and append the visitor address to `X-Forwarded-For`.
- Accounts and sync data are saved in one local SQLite file. On the Render free plan the disk is temporary, so accounts and data are lost on restart (see [DEPLOY.md](DEPLOY.md) for a persistent disk).
- AI providers receive the text, code, and photos that users send to AI modes. Do not send secrets or private student data. The provider's terms and data policy apply.
- Live sync data is protected in transit by HTTPS from the host. The app does not encrypt the SQLite file at rest.
- There is no email check, email password reset, two-factor sign-in, or admin role beyond the team owner.
- GitHub secret scanning and push protection are on for this public repository. Dependabot version updates are set in `.github/dependabot.yml`; Dependabot security updates are off in the repository settings. Container image scanning and static analysis (CodeQL) are not set up. Turn them on in GitHub settings or add a workflow if needed.
- An external scanner (for example Mozilla Observatory or securityheaders.com) is not part of CI. Run one on the live URL for an independent check.

## Report a problem

Send a private message to the repository owner. Do not open a public issue with a working exploit or a key.
