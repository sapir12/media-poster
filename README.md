# Media Poster

Posts media from folders to Instagram and YouTube on a schedule. Windows. No LLM at runtime.
The web UI is the only place you work: upload files, pick options in a wizard, watch the queue.

Status: in development. Step 5 of 8 is done (store, `plan`, web UI, `publish` job with the Queue page, Instagram: paste token, `/pub` + Cloudflare quick tunnel, adapter, `refresh-tokens`; YouTube: Google client, Connect (OAuth, loopback), resumable upload adapter, quota per Pacific day, test upload). Tested against a local fake Graph API and a local fake Google only. See [DESIGN.md](DESIGN.md) §17.

## Install (when the first release is out)

```powershell
irm https://github.com/sapir12/media-poster/releases/latest/download/install.ps1 | iex
```

Then follow the **Setup** page. You need your own Meta app and Google project (DESIGN.md §14).

## Develop

Needs Node ≥ 22.13 and ffmpeg on `PATH`.

```powershell
npm install
```
```powershell
npm test
```
```powershell
npm run check
```
```powershell
npm run plan
```
```powershell
npm run publish -- --dry-run
```

```powershell
npm run refresh-tokens
```

Instagram posts need a token pasted in **Accounts** (DESIGN.md §14.1) and `cloudflared` on `PATH` (`winget install Cloudflare.cloudflared`). YouTube posts need a Google OAuth client (type Desktop app) saved in **Accounts**, then **Connect** per profile (DESIGN.md §14.2). `dev: { fake_platforms: true }` in `settings.yaml` posts to the fake platform instead.

## How it works

1. Each post is a folder `YYYY-MM-DD_HHMMSS-NN[_slug]` with media files and a `README.md`.
2. `plan` turns each folder into one config per platform (`.out/instagram.json`, `.out/youtube.json`).
3. `publish` posts the next folder in each queue when that queue's time slot is due.

Full design: [DESIGN.md](DESIGN.md).
