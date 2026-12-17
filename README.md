# Media Poster

Posts media from folders to Instagram and YouTube on a schedule. Runs on Windows.
You work in a web page on your PC: add files, pick options, watch the queue.

## 1. Install from the clone

No release exists yet, so you build the zip and install it yourself.

You need:

- Windows 10 (1809+) or 11.
- Node.js 22.13 or later (`winget install --id OpenJS.NodeJS.LTS --exact`).
- ffmpeg (`winget install --id Gyan.FFmpeg --exact`).
- cloudflared (`winget install --id Cloudflare.cloudflared --exact`).

The installer installs missing tools with winget. You can also install them first.

Steps, in PowerShell, in the repo folder:

1. Build the zip (writes `dist\media-poster-v0.1.0.zip` and `dist\SHA256SUMS`):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\pack.ps1
```

2. Optional: add `-DryRun` to the next command first. It prints every action and changes nothing.
3. Install:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1 -ZipPath dist\media-poster-v0.1.0.zip
```

4. The browser opens `http://127.0.0.1:8420`. Later, open it from Start menu → **Media Poster**.
5. First-run page: set a password, the media folder and the language.
6. **Settings** → **New profile**. One profile = one Instagram account and/or one YouTube channel.

The **Setup** page lists the steps below as a checklist with **Check** buttons.

## 2. Connect Instagram

New Meta apps offer only **API setup with Unified login** (checked Dec 2026).

1. In the Instagram app: Settings → Account type → switch to **Business** or **Creator**. Keep the account public.
2. Go to developers.facebook.com → **Create app** → use case **Manage messaging & content on Instagram**.
3. Connect a business portfolio: **Use cases** → **Customize** → **API setup with Unified login** → **+ Business portfolio**. Meta rejects names like "test".
4. Click **Create new configuration**:
   - Token expiration: **Never**.
   - **Edit permissions**: keep `instagram_basic`, `instagram_content_publish` and the one Meta marks required. Remove the rest.
   - Redirect URL: any https URL. The app does not use it.
   - Save.
5. Section **2. Generate access tokens** → **Add account** → choose **Instagram Tester** → type the username → **Add**.
6. On instagram.com: Settings → **Apps and websites** → **Tester Invites** → **Accept**.
7. Back in Meta: **Generate token** → copy it. Meta shows it once.
8. Media Poster → **Accounts** → paste the token under the profile → **Save token** → **Test connection**.

Keep the token out of files in the repo. The app stores it in `data\secrets.json`, readable only by your Windows user.

## 3. Connect YouTube

1. Go to console.cloud.google.com → create a new project.
2. APIs & Services → Library → enable **YouTube Data API v3**.
3. **Google Auth Platform** → **Get started**: app name, support email, **External**, contact email, agree → Create.
4. **Data Access** → **Add or remove scopes** → add `youtube.upload` and `youtube.readonly` → Save.
5. **Branding**: add a home page URL, a privacy policy URL and the authorized domain. Google needs these before you can publish.
   - A GitHub Pages page works. Use `docs/` and fill in `privacy-template.md`.
6. **Audience** → **Publish app** → status **In production**. In Testing mode, sign-ins end after 7 days.
7. **Clients** → **Create client** → type **Desktop app** → Create. Copy the client ID and the client secret. Google shows the secret once.
8. Media Poster → **Accounts** → **Google client** → paste both → **Save**.
9. Under the profile → **Connect** → sign in with the Google account that owns the channel.
10. Google shows "Google hasn't verified this app" → **Advanced** → **Go to …** → allow both permissions.
11. Click **Test connection**.

## 4. Post

1. **New post**: the wizard asks for files, profile, platforms, type and caption/title. It writes a folder with the media and a `README.md`.
   - Or make the folder by hand: name format and `README.md` fields in [DESIGN.md §5](DESIGN.md).
2. **Queue**: shows the order and the expected post time.
   - **Post now** posts one group now, outside the schedule.
   - Change the order, or **Pause** a group.
3. Schedule: **Settings** → time slots per platform for each profile. When a slot is due, the next group in that queue is posted.
4. Check the result:
   - **Log**: every run, upload and error.
   - **Library**: each group and its state per platform.
   - The media folder: a group posted on all its platforms gets the prefix `LIVE_`.
   - Instagram: your profile.
   - YouTube: YouTube Studio → **Content**.

## 5. Known limits

- Image feed posts and carousels need a working Cloudflare quick tunnel (cloudflared). Meta fetches the images through it.
- Image stories are posted as short videos (default 6 s). They need no tunnel.
- YouTube default quota: 100 uploads per day per Google project.

## 6. Uninstall

Start menu → **Uninstall Media Poster**. It asks before it deletes settings, data and the media folder. Default: keep them.

## 7. Develop

Needs Node 22.13+ and ffmpeg on `PATH`.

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
npm run serve
```

`dev: { fake_platforms: true }` in `settings.yaml` posts to a fake platform. Full design: [DESIGN.md](DESIGN.md).
