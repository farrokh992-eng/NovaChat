# BipolarChat v7
Flat repo: index.html, style.css, app.js, config.js, upgrade.sql (+ android build files).
1. Run `upgrade.sql` once in Supabase SQL Editor (backup first).
2. Serve the files (GitHub Pages / any static host). Local test: `npx serve .`
3. Android: Actions → "Android APK" → Run workflow (or `npm i && npm run android`).
Supabase project/keys are unchanged (config.js).
