# Plan: from this folder to a live site, then to a proven app

## Part 1. Put it on GitHub and Netlify

1. **Install the tools.** Git (git-scm.com) and, only if you want to run the tests, Node.js 18 or newer (nodejs.org).
2. **Make a GitHub account** if you do not have one, then create a new **empty** repository called `pushpak` (do not tick "Add a README").
3. **Unzip** `pushpak-repo.zip`. Open a terminal inside the `pushpak-repo` folder and run:

       git init
       git add .
       git commit -m "Pushpak web app"
       git branch -M main
       git remote add origin https://github.com/YOUR-NAME/pushpak.git
       git push -u origin main

4. **Check the repository on GitHub.** You should see `public/`, `tests/`, `docs/`, `netlify.toml` and `README.md`.
5. **Sign in to Netlify** with your GitHub account.
6. Choose **Add new project**, then **Import an existing project**, then **GitHub**. Allow Netlify to see the repository, and pick `pushpak`.
7. **Build settings:** leave them as they are. `netlify.toml` sets the publish folder to `public` and there is no build command. Press **Deploy**. (Button names in Netlify may differ a little from these.)
8. **Open the address** Netlify gives you (it ends in `netlify.app`) in Chrome or Edge. It must open over `https`.
9. **Smoke test:** Connect, then **Start demo**. Watch the Dashboard fill in, open Live data, Charts and a value's detail page, then disconnect and open Logs and Reflections.
10. **Rename the site** under Site configuration if you want a friendlier address.
11. **Updating later:** edit files, change `VERSION` in `public/sw.js`, then `git add .`, `git commit -m "what changed"`, `git push`. Netlify redeploys on its own.

## Part 2. Prove it with your real car (do this before adding anything)

1. Open the live site in Chrome on the laptop that is paired with your adapter. Ignition on, parked.
2. Connect serial, choose your adapter. If it will not connect, open `/adapter-test.html` on your site (or `public/adapter-test.html`) and send the report.
3. Check Dashboard, Live data and Charts against another scanner app or the car's own gauges.
4. Drive a short, safe loop (a passenger watches the screen, or you only record). Unplug the adapter once on purpose and confirm the log is saved and a problem is recorded.
5. Open Logs, check the numbers and the charts, then Export CSV.
6. Send the Raw adapter log (Connect page) if anything looks wrong.

## Part 3. Build the rest, in this order

| Phase | What | Why this order |
|---|---|---|
| 1 | Fix what the real car shows | Everything else depends on correct readings |
| 2 | More readings: fuel trims, oxygen sensor, timing, fuel rate, intake pressure, catalyst temperature, and discovery of what each car supports | The Charts, Reflections and sensor list get richer |
| 3 | Clear codes, freeze frame, readiness monitors | Completes Diagnostics |
| 4 | Log replay with a slider, error markers on charts, JSON export, vehicle pop-up and first-run vehicle question | Polish for logs |
| 5 | Tyre pressure and A/C: find your car's vehicle-specific codes, then the mileage-factor comparisons | Needs your make, model and year |
| 6 | Optional cloud backup and share links | Only if you want logs off the device |
| 7 | More adapter types (plain CAN, K-line) | For bikes and older cars |
