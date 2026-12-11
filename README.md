# Pushpak

A browser app that reads your vehicle through any ELM327-compatible OBD2 adapter, records every drive automatically, and shows problems the moment they happen. It runs entirely in the browser: no server, no accounts. Logs live on the device.

Works with ELM327 and clones, and STN-based adapters such as OBDLink. Plain CAN adapters and K-line cables are planned. Adapters locked to their own app cannot be used.

## Run it on your computer

    npm start                      # or: python3 -m http.server 8000 --directory public
    open http://localhost:8000

`localhost` counts as a secure page, so Bluetooth and USB serial work there. Use **Start demo** on the Connect page to try it without an adapter.

## Test it

    npm test

This runs the app against a simulated adapter (no dependencies, Node 18 or newer) and checks connecting, reading values, problems, dropped links, crash recovery and the demo drive.

## Put it online (GitHub, then Netlify)

See `docs/PLAN.md` for the full step-by-step. In short: push this folder to a GitHub repository, then in Netlify choose **Add new project, Import an existing project**, pick the repository and deploy. `netlify.toml` already says there is no build step and that the site is in `public/`.

When you change the app, also change `VERSION` in `public/sw.js` (for example `pushpak-v3`) so installed copies refresh.

## Which browsers can reach an adapter

- Bluetooth Low Energy adapters: Chrome and Edge on a laptop, Chrome on Android, Samsung Internet.
- Classic Bluetooth (paired in system settings) and USB adapters: Chrome and Edge on a laptop, through **Connect serial**.
- iPhone and iPad: Safari and Chrome cannot connect to adapters. Classic Bluetooth adapters cannot be used on iPhone at all.
- Everywhere: the **Demo drive** works without an adapter.

## Layout

    public/            the site (this is what Netlify serves)
      index.html       page shell
      app.js           the whole app
      app.css          styles (design tokens at the top)
      sw.js            offline support
      adapter-test.html  checks that an adapter and car answer
      manifest.webmanifest, icons, privacy.html, _headers
    tests/             simulated-adapter tests
    docs/              plan and feature checklist
    netlify.toml       Netlify settings

## Where your data lives

Logs, the problem ledger, reflections feedback and vehicle settings are stored in the browser on that device (IndexedDB and local storage). Clearing site data deletes them. Use **Export CSV** on a log to keep a copy.
