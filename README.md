# Media Poster

Posts media from folders to Instagram and YouTube on a schedule. Windows. No LLM at runtime.
The web UI is the only place you work: upload files, pick options in a wizard, watch the queue.

Status: in development. Step 6 of 8 is done (store, `plan`, web UI, `publish` job with the Queue page, Instagram: paste token (Unified login or Instagram login), `/pub` + Cloudflare quick tunnel, adapter, `refresh-tokens`; YouTube: Google client, Connect, resumable upload, quota; Setup checklist, first-run page, version check, installer, uninstaller, CI and release workflows). Tested against local fakes of graph.facebook.com, graph.instagram.com and Google only; the installer only with dry runs and test-folder installs. No release yet. See [DESIGN.md](DESIGN.md) §17.

## Install (when the first release is out)

Windows 10 (1809+) or 11. In PowerShell:

```powershell
irm https://github.com/sapir12/media-poster/releases/latest/download/install.ps1 | iex
```

It installs Node.js, ffmpeg and cloudflared with winget if they are missing (Node.js may ask for admin rights), checks the download's SHA-256, installs to `%LOCALAPPDATA%\Programs\MediaPoster`, adds 4 Task Scheduler tasks and 2 Start menu shortcuts, and opens the app. First page: password, media folder, language. Then follow the **Setup** page. You need your own Meta app and Google project (DESIGN.md §14).

**Update:** run the same line again. Only the program folder is replaced; settings, database, tokens and media stay. The app shows "Version X available" when there is a new release.

**Uninstall:** Start menu → **Uninstall Media Poster**. It asks before it deletes your settings and data, and before it deletes the media folder (default: keep both).

**Commands by hand** (installed): `%LOCALAPPDATA%\Programs\MediaPoster\media-poster.cmd publish --dry-run`, or `... serve` to see why the app does not start.

## Release (owner)

1. Set `version` in `package.json` (e.g. `1.0.0`), commit, push.
2. Tag and push the tag; the release workflow tests, builds the zip with `scripts/pack.ps1` and publishes the release:

```powershell
git tag v1.0.0
```
```powershell
git push origin v1.0.0
```

The tag must equal `v` + the `package.json` version, else the workflow fails. The repo must stay public.

Test the installer before a release, from a local build (no tasks, no shortcuts, a test folder):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\pack.ps1 -OutDir dist
```
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1 -ZipPath dist\media-poster-v0.1.0.zip -InstallRoot C:\temp\mp-test -NoTasks -NoShortcuts -NoWinget -NoStart
```

Add `-DryRun` to print every action and change nothing. All options: DESIGN.md §19.1.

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

Instagram posts need a token pasted in **Accounts**: from your Meta app's **API setup with Unified login → Generate access tokens** (new apps; the **Setup** page lists every step), or from an older app's **API setup with Instagram login** (DESIGN.md §14.1). Unified login tokens are not refreshed by `refresh-tokens`; their expiry is set in your Meta configuration. Instagram images, and videos with an Instagram login token, also need `cloudflared` on `PATH` (`winget install Cloudflare.cloudflared`): Meta fetches them through a Cloudflare quick tunnel. Videos with a Unified login token are uploaded straight to Meta (resumable upload), no tunnel. Image stories with a Unified login token are posted as short still videos (default 6 s), so they need no tunnel either: `settings.yaml` `instagram: { story_images_as_video: true, image_video_seconds: 6 }` (seconds 3–60; also on the **Settings** page), per group `instagram: { story_images_as_video: false }` in the group's `README.md`. Feed and carousel images still go through the tunnel (DESIGN.md §10.1). A tunnel that does not start (ready check: DESIGN.md §9.2, `tunnel.ready_timeout_s`, default 90 s) is not counted as an attempt; runs then hold uploads that need the tunnel for 30 minutes (**Post now** still tries). YouTube posts need a Google OAuth client (type Desktop app) saved in **Accounts**, then **Connect** per profile (DESIGN.md §14.2). `dev: { fake_platforms: true }` in `settings.yaml` posts to the fake platform instead.

## How it works

1. Each post is a folder `YYYY-MM-DD_HHMMSS-NN[_slug]` with media files and a `README.md`.
2. `plan` turns each folder into one config per platform (`.out/instagram.json`, `.out/youtube.json`).
3. `publish` posts the next folder in each queue when that queue's time slot is due.

Full design: [DESIGN.md](DESIGN.md).
