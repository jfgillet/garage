# Garage

A small private tracker for vehicles, boats, ATVs, snowmobiles, trailers, tractors, and properties. It covers specs and part numbers, a service log, and documents such as titles, registrations and receipts.

- Front end: static HTML/JS in `public/`, with no build step.
- Back end: a single Netlify Function (`netlify/functions/api.mjs`).
- Database: this GitHub repo. Records live in `data/assets.json` and uploaded files in `docs/<itemId>/`. Each save is a commit, so the full history is in Git and you can roll back any change.

## Setup (one time, about 15 minutes)

1. **Create a private GitHub repo**, for example `garage`, and push this folder to it:
   ```
   git init -b main
   git add .
   git commit -m "Initial import"
   git remote add origin https://github.com/<you>/garage.git
   git push -u origin main
   ```
   The repo must be **private**, because it holds VINs and documents.

2. **Create a GitHub token.** Go to GitHub, then Settings, Developer settings, Fine-grained tokens, and Generate new token.
   - Repository access: only the `garage` repo
   - Permissions: Repository permissions, **Contents: Read and write**
   - Expiration: pick something long, and set a calendar reminder to renew it

3. **Create the Netlify site.** Choose Add new site, Import an existing project, GitHub, then pick the `garage` repo. The build settings come from `netlify.toml`, so leave them blank.

4. **Add the environment variables** under Site configuration, Environment variables:
   | Key | Value |
   |---|---|
   | `GITHUB_TOKEN` | the token from step 2 |
   | `GITHUB_REPO` | `<you>/garage` |
   | `GITHUB_BRANCH` | `main` |
   | `APP_PASSWORD` | the password you will type to sign in |

   Then trigger a redeploy (Deploys, Trigger deploy).

5. Open the site and sign in. On your phone, use "Add to Home Screen" so it opens like an app.

## Notes

- Saves commit to `data/` and `docs/`. The `ignore` rule in `netlify.toml` skips redeploys for those commits, so saving does not use up build minutes.
- The upload limit is about 4 MB per file, which is a Netlify function limit. Scan to PDF, or shrink large phone photos first.
- If two devices edit at the same moment, the second save is refused rather than overwriting the first. Use "Reload from GitHub" in the menu and redo the change.
- To bring in many documents at once, put them in `docs/<itemId>/` with Git and add entries to that item's `docs` array in `data/assets.json` (`kind`, `name`, `path`, `size`, `added`). The item ID shows in the page URL (`#/a/<id>`).
- `scripts/import_xlsx.py` is the one-time import from the old spreadsheet. Running it again overwrites `data/assets.json`.

## Data model (data/assets.json)

Each item has: `id, status, type, year, make, model, serial, insurance, regExp, purchaseDate, purchasePrice, meter, meterDate, saleDate, salePrice, parentId, notes, specs{}, maintenance[], docs[]`.

`parentId` links a motor to its boat, a trailer to its boat, or a building to its property.

Each service entry has: `date, description, meter, nextDue (text), nextDueDate (date, used for reminders), cost, vendor, notes, open`.
