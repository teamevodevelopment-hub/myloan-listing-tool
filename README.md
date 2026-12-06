# MyLoan Marketplace Tool -- backend

Created by TJ.

Vercel serverless functions that hold the Anthropic API key server-side, so
it never ships inside the Chrome extension:

- `api/generate-description.js` -- the EN/FR feature paragraphs for a listing.
- `api/ask-inventory.js` -- the extension's "Ask AI" tab: questions about the
  synced myloan.ca inventory, posted listings and Marketplace selling.

Both check the `x-app-token` header against `SHARED_APP_TOKEN`.

## Deploy

The Vercel project (`dealer-fb-backend`) is connected to this GitHub repo:
every push to `main` deploys to production, and every other branch or pull
request gets its own preview URL. No build step; Vercel detects the `/api`
folder and installs `package.json` dependencies itself.

To try a change before it goes live, push it to a branch, test the preview
URL Vercel posts on the commit, then merge to `main`.

## Set environment variables

In the Vercel dashboard, go to your project -> **Settings -> Environment
Variables**, and add:

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | Your real key from console.anthropic.com |
| `SHARED_APP_TOKEN` | Any random string you make up (e.g. generate one at randomkeygen.com). This is NOT your Anthropic key -- it's a separate, lower-stakes secret that just stops random people from finding your URL and using it to generate descriptions on your account's dime. |

After adding or changing environment variables, redeploy once ("Redeploy" in
the dashboard, or push a commit) so the functions pick them up.

`REMOVEBG_API_KEY` from the old background-replacement endpoint is no longer
used and can be deleted.

## Connect the extension

In the extension folder, copy `config.example.js` to `config.local.js`
(gitignored) and set:
- `BACKEND_URL` to `https://dealer-fb-backend.vercel.app/api/generate-description`
- `APP_TOKEN` to the exact same string as `SHARED_APP_TOKEN` in Vercel

Ask AI uses `api/ask-inventory` on the same host automatically. Reload the
extension in `chrome://extensions` afterwards.

## Test it directly

Before touching the extension, you can confirm the backend works with curl:
```
curl -X POST https://your-actual-url.vercel.app/api/generate-description \
  -H "Content-Type: application/json" \
  -H "x-app-token: YOUR_SHARED_APP_TOKEN" \
  -d '{"vehicle":{"year":"2023","make":"Chrysler","model":"300","trim":"300C","features":["leather seats","sunroof"]}}'
```
A working response looks like `{"summaries":{"en":"...","fr":"..."}}`. A
`401` means the `x-app-token` header didn't match `SHARED_APP_TOKEN`. A
`500` with an Anthropic error usually means `ANTHROPIC_API_KEY` is wrong or
missing in Vercel's environment variables.

## Ask AI (`/api/ask-inventory`)

The extension sends `{ question, history, context }`: the rep's question,
up to 10 earlier chat messages, and a snapshot of the synced myloan.ca
inventory plus the rep's posting History (stock #, title, km, body,
drivetrain, colour, fuel, photos yes/no, posted date, renew status). The
system prompt is built here from those facts, so this endpoint can't be used
as a general-purpose Claude proxy with a custom prompt.

- Model: Claude Opus 5.5 at medium effort, with the server-side refusal
  fallback turned on (`server-side-fallback-2026-07-01`, `fallbacks: "default"`).
- The inventory block is prompt-cached. The first question in a chat sends
  about 16k input tokens for 436 vehicles; follow-ups within 5 minutes read
  it from cache.
- Limits: questions up to 2,000 characters, 1,000 vehicles, 500 other posted
  listings. Answers are plain text for the narrow side panel.
- `vercel.json` gives this function up to 60 seconds (`maxDuration`), since
  a long answer can take longer than the default limit.

**Test it directly:**
```
curl -X POST https://dealer-fb-backend.vercel.app/api/ask-inventory \
  -H "Content-Type: application/json" \
  -H "x-app-token: YOUR_SHARED_APP_TOKEN" \
  -d '{"question":"How many SUVs are there?","context":{"today":"2026-12-06","vehicles":[{"stock":"1","title":"2025 Hyundai Kona Preferred","km":68372,"body":"SUV","hasPhotos":true}]}}'
```
A working response looks like `{"answer":"...","truncated":false}`. `401`
means the token didn't match; `500` "Anthropic key was rejected" means
`ANTHROPIC_API_KEY` is wrong.

## Removed

`api/replace-background.js` (remove.bg studio backgrounds),
`api/detect-watermark.js` (Claude-vision dealer-watermark check) and
`backgrounds/studio-room.js` were removed in December 2026: the extension
stopped calling them when photo selection became manual. They are still in
the October 2026 deployment on Vercel if ever needed.
