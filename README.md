# VEX Lab

VEX Lab is a browser app for VEX V5 and VEX IQ robots. Build a robot from real VEX parts, check it, plan a driving route, scan a photo of your robot, ask an AI coach for help, write and dry-run programs, and keep your robots in one place.

The live site is at https://vex-lab.onrender.com. Render builds and publishes it again by itself on each push to `main`.

## Views

- **Builder**: place parts on a grid, check ports and wiring, and try a dry run. A program dry run steps through the code; a driver dry run lets you drive with the on-screen controls and simulated sensors. With a part selected, arrow keys move it, R turns it, and Delete removes it. Screen readers hear each change.
- **Path planner**: draw a matching route on the field, keep several routes for each robot, and undo or redo edits. A deleted route moves to **Deleted routes** and can be restored for 7 days.
- **Photo scan**: make a first draft robot from a photo. The photo stays with the robot in this tab, and a failed scan retries once by itself. If it still fails, press **Try again**; no new upload is needed. **Remove photo** clears the kept photo.
- **AI design**: plan a robot for a task.
- **AI**: VEX Coach, Code Mode, and Blend help with building, rules, and VEXcode Python.
- **Programs**: keep saved programs for each robot and check them. Paste code, or load a `.py` file or a VEXcode Python project file (`.v5python` for V5, `.iqpython` for IQ) from VEXcode to add a new program. **Download VEXcode project** saves a ready project file (`.v5python` for V5, `.iqpython` for IQ). Open it in VEXcode with **File > Open**, so you do not need to copy and paste. **Download .py** saves the code only. Blocks and C++ projects show a short note that tells you how to convert or open them in VEXcode. When you load a V5 `.v5python` project, saving it also rebuilds the Builder robot from the device lines in the code: motors and ports, sensors, drive motor roles, wheels, and the drivetrain hardware (wheel size, track width, gear ratio, gear cartridge, and reversed motors).
- **My robots**: open, copy, or delete robots. Save all robots to a file or add robots from a file, and see where your work is saved and when the last backup file was saved. Share a robot with a link.

Each view has its own link, for example `#view=plan`. Share links (`#share=...`) still open the shared robot in Builder.

## Quick start

1. Install Node 24 or newer.
2. Run `npm install`.
3. Run `npm run dev` and open http://localhost:3000.

Open a second tab to see read-only mode. The first tab is the editor. Use **Use this tab** in the second tab to take over saving.

On the first visit, the guide offers seven missions: First robot, Sensor stop, Distance stop, IQ robot, Match program, Path planner, and Fix a program. Each mission marks its steps done as you go. The Path planner mission checks the saved route and its saved code. The Distance stop mission checks a Distance Sensor, its port, and a drive-until-distance program. The Fix a program mission can add a small broken example program and open it in Programs; Quick fix (no AI needed), a hand edit, or Fix with AI repairs it, and the mission checks that Code check finds no problems and that the fixed code dry runs. Each mission's dry run step counts only the program (or route) that fits that mission. On phones, the top bar action buttons and the Install button are also 44px high.

## Install the app and work offline

Press **Install** in the top bar to open the install window. In Chrome and Edge, press **Install app** to add VEX Lab to your home screen or desktop. On iPhone and iPad, the window shows the short steps: tap the Share button in Safari, then tap **Add to Home Screen**, then tap **Add**. The same window lists what works without internet: after the first visit, the Builder, Path planner, Programs checks, and dry runs work offline. AI chat, Photo scan, AI design, Sync, and web search need a connection. While the device is offline, a note under the top bar says **Offline — AI needs internet**.

Offline mode runs in the published app, not in `npm run dev`. The service worker saves the page, script, styles, part photos, and 3D view files on the first visit.

## If the app does not load

If the app fails to start, or a part such as the 3D view cannot load (for example, in an old tab after a new version is deployed), VEX Lab shows a simple recovery screen. It says "Your work is saved in this browser." and has a **Reload** button. Reload loads the latest version and brings your robots back.

## Checks

```bash
npm run typecheck   # strict TypeScript
npm test            # unit and server tests
npm run build       # typecheck and production build
npm run test:smoke  # browser smoke test (needs a browser, see below)
```

Before `npm run test:smoke` the first time, install the browser:

```bash
npx playwright install chromium
```

On a fresh Linux machine, `npx playwright install --with-deps chromium` also installs the system libraries that Chromium needs.

The smoke test starts its own Vite server on port 4175 and checks that the app loads, searches the part library, adds a part and keeps it after reload, saves a Path planner route and uses Undo and Redo, makes a share link, opens a read-only second tab that can take over with **Use this tab**, downloads a ready VEXcode project file from Programs, and syncs to a test account. The browser tests also check that the recovery screen shows when an app file fails to load or stalls, and that **Reload** opens the app and keeps the saved work. The install checks open the install window for the iPhone steps and the offline note, use a test install prompt, and check that the offline note shows while Code Mode still makes code without a connection. The phone checks use a 390x844 touch screen and a sideways phone to check the top bar layout, the Install window fit, that every top bar tab is at least 44px high and wide and fits in two rows, and that every top bar action button is at least 44px high and wide. The guide checks cover the Path planner, Distance stop, and Fix a program missions. The photo scan checks use a test AI server to cover the progress text, the automatic retry, a kept photo after a view change and a reload, and **Try again** without a new upload. The sync checks cover the opt-in chat and restore-point option, the fallback when that extra data is too large, and that local chats stay on a device when another device updates the account. Test sync accounts use a folder in the system temp folder, not `.data/sync`.

The GitHub Actions workflow in `.github/workflows/ci.yml` runs the type check, production build, production dependency audit, tests, and browser tests on each push and pull request. Dependabot checks npm packages and GitHub Actions every week.

## AI keys (optional)

The builder, path planner, backups, share links, dry run, and built-in code generator work without keys. To use the AI modes, put keys in `.env.local` (copy `.env.example`):

- `GEMINI_API_KEY`
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`
- `EXA_API_KEY`

Keys stay on the server and are never sent to the browser. To check which keys the running server sees, open `/api/ai/status`. Search Mode uses Gemini's own Google Search grounding first when the Gemini key can use it, then Exa with highlights when `EXA_API_KEY` is set, then free web search.

## Security

The production server sends security headers on every response: a strict Content-Security-Policy (script hashes for the one inline load-guard script), no framing, no MIME sniffing, HSTS on HTTPS, and a limited permissions policy. AI and sync changes refuse requests from other sites, rate limits use the visitor address, and live sync streams are kept per account. Keys stay on the server. See [SECURITY.md](SECURITY.md) for details and limits.

## Live sync

Press **Sync** in the top bar to make an account. Sign in with the same account on a phone and on a computer to keep robots, parts, programs, and routes in step. In the Sync window you can also turn on **Sync AI chats and restore points** for that device. It is off by default. Each workspace upload can be about 1.5 MB. If chats or restore points make it too large, the app shows a note and keeps robots and routes syncing without them.

Accounts, workspaces, and team data are saved in a SQLite database at `.data/sync/sync.sqlite` (or `VEX_SYNC_DATA_DIR`). The server uses the built-in `node:sqlite` module, so there is no separate database to install. Older JSON files in the sync folder are moved into the database on first start. That folder is temporary on hosts with a temporary disk, such as the Render free plan. On such a host the Sync window shows a warning that accounts and synced robots can be erased by a restart, sleep, or update, with a **Save all robots to a file** button. The warning turns off by itself when `VEX_SYNC_DATA_DIR` points at an absolute folder outside the app on a persistent disk (or `VEX_SYNC_PERSISTENT=1` is set). Docker and paid Render disk setup are in [DEPLOY.md](DEPLOY.md).

### Team workspace

In the Sync window, an account owner can make invite codes for a team or class. A new member joins with a code from their own account and loads the owner's workspace. **Viewers** can look but their changes do not save to the team workspace. **Editors** save changes that show live on the other devices in the team. The owner can change a member's role, remove a member, or revoke an invite code. A member can leave the team workspace and get their own workspace back.

### Account controls

In the Sync window you can change your password (other devices are signed out), sign out other devices, or delete your account. Deleting an account removes the workspace saved on the server; robots on this device stay.

## Backups and restore points

**My robots** has a short note that says where work is saved and shows when the last backup file was saved on this device. The note changes to a warning when the tab is read-only or browser storage is full or blocked. **Save all robots to a file** writes a backup file (JSON) with all robots, chats, Path planner routes, and robot restore points. **Add robots from a file** adds those robots back with new ids, including their restore points. Older backup files without restore points still load. A single robot file includes its programs and routes.

## Trainer

VEX Coach and Code Mode can use verified examples saved in `server/vex-training.json`. Run `npm run train:vex` to refresh them (it needs AI keys). See [AI-TRAINING.md](AI-TRAINING.md).

## More

- [DEPLOY.md](DEPLOY.md): put VEX Lab online, Docker, Render, and how to keep live sync data on a persistent disk.
- [SECURITY.md](SECURITY.md): server and browser protections, key setup, and limits.
- [AI-TRAINING.md](AI-TRAINING.md): how the trainer checks and saves examples.
