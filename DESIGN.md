# Media Poster — Design

Posts media from folders to Instagram and YouTube on a schedule.
No LLM at runtime. The web UI is the only place the user works.

Stack: Node 22 + TypeScript, SQLite (`node:sqlite`), ffmpeg + ffprobe, Windows Task Scheduler, Cloudflare tunnel. Same as the budget site.

Shareable: any Windows 10/11 PC installs it with one PowerShell line from a GitHub Release (§19). Each user brings their own Meta app and Google project (§14).

---

## 1. Flow

1. Open the UI → **New post** wizard → upload files → pick options → **Save**.
2. The UI writes one folder per group, each with a `README.md`.
3. `plan` job reads each `README.md` → writes `.out/instagram.json` and `.out/youtube.json`.
4. `publish` job: if a slot is due → takes the next group in that queue → converts → uploads → records → renames the folder.
5. **Queue** page shows the state of each group per platform.

## 2. Terms

| Term | Meaning |
|---|---|
| Profile | One root folder. Max 1 Instagram account + 1 YouTube channel. |
| Group | One folder. 1–10 media files. One post per platform. |
| Config | `.out/<platform>.json`. Max one per platform per group. |
| Queue | One per (profile, platform). Pending groups in order. |
| Slot | A time when `publish` posts 1 group from the front of a queue. |

## 3. Files on disk

```
media-poster/
  settings.yaml                     ← global: retries, fit threshold, encode profile, UI language
  data/
    state.sqlite
    secrets.json                    ← tokens; not in git; readable only by your Windows user
    password.json                   ← UI password, scrypt hash + salt; not in git
    session.key                     ← random key that signs the login cookie
    uploads/                        ← wizard staging: <batch>/ files + .previews/; deleted 24 h after last change (at serve start)
  media/
    cooking/                        ← profile
      profile.yaml
      2026-12-15_143005-01/         ← group, not live yet
        README.md
        a.mkv
        .out/                       ← generated; never edit
          instagram.json
          youtube.json
          a.ig.mp4                  ← converted copy
      LIVE-IG_2026-12-15_143005-02/ ← live on Instagram, YouTube pending
      LIVE_2026-12-15_143005-03/    ← live on all its platforms
    travel/
      profile.yaml
      ...
```

This tree is the dev layout. Installed layout: §19.5.

`data/` and `media/` are in `.gitignore`. Their location is set in `settings.yaml`:

```yaml
paths:
  data: ./data
  media: ./media      # may be any folder, e.g. D:/media
retries: 3            # publish tries per group per platform before `failed`
dev:
  fake_platforms: false   # true: publish uses the fake platform (state in data/fake-platform.json)
```

### 3.1 Group folder name

Format: `[PREFIX_]YYYY-MM-DD_HHMMSS-NN[_slug]`

- `YYYY-MM-DD_HHMMSS` = upload time. All groups of one upload share it.
- `NN` = group counter inside one upload: `01`, `02`, …
- `slug` = optional; letters (any script), digits, `-`.
- **Group ID** = `YYYY-MM-DD_HHMMSS-NN` only (no prefix, no slug). SQLite keys rows by (profile, group ID), so renaming the prefix or slug does not lose state or cause a second post.
- Two folders with the same group ID in one profile → error in **Library**; both are ignored.
- **Queue order** = group ID sort order (= upload time order). The Queue page can override it (§7).
- A name that does not match → error in **Library**; the group is ignored.

Example: 3 files uploaded at 14:30:05 →

```
2026-12-15_143005-01/
2026-12-15_143005-02/
2026-12-15_143005-03/
```

### 3.2 Prefix after posting

| Prefix | Meaning |
|---|---|
| none | not live on any of its platforms |
| `LIVE-IG_` | live on Instagram; YouTube not yet |
| `LIVE-YT_` | live on YouTube; Instagram not yet |
| `LIVE_` | live on every platform it targets |

- Digits sort before letters → in Explorer, queued groups are at the top, live groups at the bottom.
- Windows blocks a rename while a file in the folder is open (e.g. a video playing). The rename is retried on the next run: each run first renames every group whose prefix differs from SQLite.
- The prefix comes from SQLite rows only. A folder with nothing published keeps its name; a prefix is never removed.

### 3.3 Files copied by hand

- A group folder copied into a profile folder by hand works if its name matches §3.1. No `README.md` → defaults (§5.2).
- A loose media file copied into a profile folder → `plan` moves it into a new group folder named by the file's modified time.

## 4. `profile.yaml`

Written by the **Accounts** and **Settings** pages. Hand edits are validated by `plan`.

```yaml
name: cooking
instagram:
  account: "17841400000000000"          # IG user ID; set by Connect
  slots: { at: ["18:00"], days: [sun, mon, tue, wed, thu, fri, sat] }
youtube:
  channel: "UCxxxxxxxxxxxxxxxxxxxxxx"   # set by Connect
  slots: { every: 72h }
templates:
  caption:     ["{slug}", "{slug} #cooking"]
  title:       ["{slug}"]
  description: [""]
defaults:
  youtube_privacy: public
  youtube_category: 22                  # People & Blogs
  made_for_kids: false
```

Template placeholders: `{slug}`, `{date}`, `{counter}`, `{profile}`.

## 5. Group `README.md`

The YAML block at the top is read by `plan`. The text below it is for people and is ignored.

The media list is written once. Platform blocks hold only platform settings.

Video group:

```markdown
---
media: [a.mkv]
instagram:
  type: reel                 # reel | story
  caption: "יום בים #sea"
  fit: auto                  # auto | crop | pad
  share_to_feed: true
  thumb_offset_ms: 0
youtube:
  type: short                # short | video
  title: "יום בים"
  description: ""
  privacy: public            # public | unlisted | private
  category: 22
  made_for_kids: false
  tags: []
  thumbnail: null            # image file in this folder; type: video only
  fit: auto
---
Shot on the north beach.
```

Carousel group:

```markdown
---
media: [p1.jpg, p2.jpg, p3.jpg]   # order = carousel order
instagram:
  type: carousel
  caption: "{slug}"
  fit: auto
youtube: off
---
```

### 5.1 What each group can become

| Group | Instagram | YouTube |
|---|---|---|
| 1 video | reel (default), story | short (default if vertical or square and ≤ 3 min), video |
| 1 image | image (default), story | not available — YouTube accepts video only |
| 2–10 files | carousel | not available — groups of 2+ are Instagram only |

- YouTube has no API field for "Short". YouTube decides: vertical or square and ≤ 3 min = Short. `type: short` here means: fit to 9:16 and reject if > 3 min.
- Instagram images must be JPEG. PNG, HEIC, WebP → converted to JPEG.

### 5.2 Defaults when a field is missing

| Field | Default |
|---|---|
| `media` | all media files in the folder, natural name order (`2` before `10`) |
| platform block | on, if the profile has that platform connected and §5.1 allows it |
| `type` | first value in §5.1 for that group |
| `caption`, `title` | first template in `profile.yaml` |
| `description` | first template in `profile.yaml` |
| `fit` | `auto` |
| `privacy`, `category`, `made_for_kids` | `profile.yaml` defaults |
| `share_to_feed` | `true` |
| `thumb_offset_ms` | `0` |
| `thumbnail`, `tags` | none |

## 6. Config `.out/<platform>.json`

Written by `plan`. Never edited by hand.

```json
{
  "version": 1,
  "profile": "cooking",
  "group": "2026-12-15_143005-01",
  "platform": "instagram",
  "type": "reel",
  "items": [
    { "src": "a.mkv", "upload": ".out/a.ig.mp4", "fit": "pad", "target": "1080x1920", "loss": 0.684 }
  ],
  "caption": "יום בים #sea",
  "share_to_feed": true,
  "thumb_offset_ms": 0,
  "inputHash": "sha256:…"
}
```

Rules for `plan`:

1. Pure function: (`README.md`, file names + sizes + modified times, `profile.yaml`, `settings.yaml`) → JSON.
2. Output: keys sorted, UTF-8, LF, 2-space indent → same input gives the same bytes.
3. `inputHash` = SHA-256 of the inputs. Same hash as the file on disk → no write.
4. Writes only when the state is `pending`, `invalid`, or `failed`. Once a platform reaches `converting` or later, its config is frozen.
5. Runs `ffprobe` on each file (duration, width, height, codec, rotation). A rule break → state `invalid` + error text in SQLite; shown in **Library**.
6. Platform `off` or not allowed by §5.1 → no config; in a writable state (item 4) a stale config and its `post` row are deleted.

## 7. State (SQLite)

```sql
CREATE TABLE post (
  profile       TEXT NOT NULL,
  group_id      TEXT NOT NULL,
  platform      TEXT NOT NULL,   -- instagram | youtube
  state         TEXT NOT NULL,   -- see below
  attempts      INTEGER NOT NULL DEFAULT 0,
  paused        INTEGER NOT NULL DEFAULT 0,  -- 1 = paused on the Queue page
  container_id  TEXT,            -- IG container ID / YT resumable session URI
  remote_id     TEXT,            -- IG media ID / YT video ID
  url           TEXT,
  error         TEXT,
  queue_pos     REAL,            -- manual order from the Queue page; NULL = group ID order
  published_at  TEXT,
  updated_at    TEXT NOT NULL,
  publish_sent_at TEXT,          -- set just before the platform's publish call (§9.1)
  PRIMARY KEY (profile, group_id, platform)
);

CREATE TABLE slot_used (
  profile TEXT, platform TEXT, slot_at TEXT, group_id TEXT, result TEXT,
  PRIMARY KEY (profile, platform, slot_at)
);

CREATE TABLE event (
  at TEXT, profile TEXT, group_id TEXT, platform TEXT, level TEXT, message TEXT
);
```

States:

```
invalid ──(file fixed, plan)──► pending
pending ──(slot due)──► converting ──► uploading ──► processing ──► published
              error, attempts < 3 ──► pending (retry next run)
              error, attempts = 3 ──► failed  (Queue page: Retry → pending)
```

Pause is a flag (`paused`), not a state. The Queue page sets and clears it; `plan` never changes it, so a paused group stays paused when it goes invalid and back to pending. `publish` picks only rows with state = `pending` AND `paused` = 0.

Queue order: `queue_pos` if set, else group ID.

- Rows with `queue_pos` come first (by `queue_pos`), then rows without it (by group ID). Reorder and Skip on the Queue page write `queue_pos` 1…n for every row of that queue, so a group added later goes to the end.
- Queue page changes (`queue_pos`, `paused`) do not change `updated_at`; `updated_at` times in-flight rows (§9 step 1).
- Schema changes: `PRAGMA user_version` + `MIGRATIONS` in `src/store/schema.ts`, run when the store opens (version 1 adds `publish_sent_at`).

## 8. Slots

Two rule forms, per profile, per platform:

```yaml
slots: { every: 8h }                                   # 8 h after the last post in this queue
slots: { at: ["09:00", "18:00"], days: [sun, mon] }    # fixed times on chosen days
```

- Time zone: Windows local time.
- `every`: anchor = later of last `published_at` and last `slot_used.slot_at`. Due slot = the latest anchor + k × interval (k ≥ 1) that is ≤ now. No history → now. The interval is real hours, also across a clock change.
- `at`: due slot = the latest listed time on an allowed day that is ≤ now. A time skipped by a clock change moves forward by the change (02:30 → 03:30); a time that occurs twice is the later one.
- `at`, first run of a queue (no `slot_used` row, nothing published): the latest past slot is recorded as `skipped`; the first post waits for the next listed time.
- `at`: a slot at or before the newest `slot_used.slot_at` or the newest `published_at` of the queue (Post now and posts finished by recovery included) is never due. So Post now never causes a catch-up post for an older slot, and never takes a later slot.
- A slot is due when it is ≤ now and not in `slot_used`. `slot_used.result`: `published` | `empty` | `skipped`.
- A slot goes into `slot_used` on `published` or on empty queue. On error it stays open: the same slot retries, or passes to the next group after `failed`.
- PC off or asleep at slot time → on the next run, post 1 group. Older missed slots are never due again (only the latest one counts), so there is no burst.
- Queue empty at slot time → slot is used as `empty`. Nothing posts.
- Instagram and YouTube queues are independent. One group may post to each at a different time.

Example — profile `cooking`, groups A (video), B (image), C (video):

| Queue | Rule | Result |
|---|---|---|
| Instagram: A, B, C | `at 18:00` daily | A Dec 15 18:00 · B Dec 16 18:00 · C Dec 17 18:00 |
| YouTube: A, C (B is an image) | `every 72h`, last post Dec 14 17:00 | A Dec 17 17:00 · C Dec 20 17:00 |

## 9. One `publish` run

For each profile: rename folders whose prefix is behind (§3.2). Then for each platform (one platform action per queue per run):

1. **Recover**:
   - `processing` → continue at once, any age: publish not sent yet → poll, then publish; sent → §9.1.
   - `converting` or `uploading` updated < 1 h ago → skip this queue this run (nothing else takes its slot).
   - Older, no container → error "run stopped during …" (attempts + 1), then go on to step 2 in the same run.
   - `uploading` with a container → `recover()`: published → record · resume → `processing` · restart → error, go on to step 2.
   - A post finished by recovery uses the slot due now, if any.
2. **Slot**: compute the next slot. Not due, or already in `slot_used` → stop.
3. **Limits**:
   - Instagram: `GET /{ig-user-id}/content_publishing_limit`. Limit reached → stop; log.
   - YouTube: uploads today × 1,600 units. Next upload would pass the project quota → stop; log. Quota resets at midnight Pacific Time.
4. **Pick**: first group in queue order with state = `pending` AND `paused` = 0 whose folder exists. None → mark slot used as `empty`; stop.
5. **converting**: run ffmpeg for each item where `upload` ≠ `src` (§10).
6. **uploading**:
   - Instagram, any type: register a one-time public URL `https://<tunnel-domain>/pub/<random 32 bytes>/<file>` → create a container with `image_url` or `video_url`. Save `container_id`.
   - Instagram carousel: one child container per item (`is_carousel_item=true`; video: `media_type=VIDEO`) → wait until every child is `FINISHED` (poll every 10 s, max 5 min) → parent container (`media_type=CAROUSEL`, `children=…`, `caption`). While only children exist, `container_id` = `children:<id>,<id>…` (saved after each child); recovery then restarts, so a child is never published alone.
   - Instagram image: `image_url` + `caption`. Reel: `media_type=REELS`, `video_url`, `caption`, `share_to_feed`, `thumb_offset` (ms).
   - Instagram story: `media_type=STORIES` + `image_url` or `video_url`; no caption.
   - YouTube: `videos.insert` resumable upload. Save the session URI in `container_id` before sending bytes.
7. **processing**: poll every 30 s, at most 10 min per run; then the row stays `processing` and the next run goes on. `publish_sent_at` is written before the publish call.
   - Instagram: poll the container `status_code` every 30 s until `FINISHED` → `POST /{ig-user-id}/media_publish` with `creation_id` → read `permalink`. `ERROR` or `EXPIRED` → error.
   - YouTube: `thumbnails.set` if a thumbnail is set. URL = `https://youtu.be/<id>`.
   - Remove the one-time public URLs.
8. **published**: save `remote_id`, `url`, `published_at`; mark slot used; rename the folder (§3.2).
9. **Error**: `attempts + 1`; < `retries` → `pending`; = `retries` → `failed`. `container_id` and `publish_sent_at` are cleared, so a retry starts a new container. The slot stays open; after `failed` it passes to the next group on the next run.
   - **Not counted** (`Hold` in `platforms/platform.ts`): token/permission errors (`auth`) and rate or publishing limits (`rate`). The row goes back to `pending` with the error text, `attempts` unchanged, container cleared; the slot stays open. So an expired token never walks the queue into `failed`.
   - `auth` also marks the profile's Instagram token invalid (`invalid_since` in `secrets.json`). While marked, `publish` skips that queue before recovery: one `warn` event per run ("Instagram token invalid — paste a new token in Accounts; queue skipped"), no state change, no Graph call; **Post now** is refused. Queue and Accounts pages show that line in red. Saving a new token, a successful **Test connection** or a successful refresh clears the mark.
10. **Publish call throws** (answer lost): the row stays `processing` with `publish_sent_at`; the next run asks the platform (§9.1).

Every state change and slot decision is a row in `event` (English text; the UI translates it, `client/messages.ts`).

### 9.1 No double posts after a crash

- Both platforms: `publish_sent_at` is set before the publish call. With it set, recovery only asks `recover()`: published → record; anything else → error, and the retry uses a new container. Publish is never called twice for one container.
- Instagram: `container_id` is saved before `media_publish`. Recovery reads the container `status_code`:
  `PUBLISHED` → find the media ID in `GET /{ig-user-id}/media?fields=id,caption,timestamp,permalink` (stories: `/{ig-user-id}/stories`, which `/media` does not list; latest 25, same caption, timestamp ≥ `publish_sent_at` − 2 min, oldest match) → `published`; not found → the row stays, the next run asks again · `FINISHED` → call `media_publish` · `IN_PROGRESS` → keep polling · `ERROR`/`EXPIRED` → error.
  `media_publish` is never called twice for one container. The adapter reads the container status right before `media_publish`; `PUBLISHED` → look up the post instead. Network errors: one retry after 2 s for GET calls only; a POST (`media`, `media_publish`) is never repeated inside the adapter.
- Instagram errors: code 190 → "Instagram token invalid or expired — paste a new token in Accounts"; codes 10 and 200–299 → "Instagram permission missing (…) — paste a new token in Accounts" (both `auth`, not counted). Codes 4, 9 (incl. 2207042 publishing limit), 17, 32, 613, 80002 → "Instagram rate limit (…)" (`rate`, not counted). `is_transient` or codes 1, 2, −1, −2 → "Instagram temporary error (…)" and all other errors: attempts + 1 (§9 step 9).
- YouTube: recovery sends `PUT <session URI>` with `Content-Range: bytes */<size>`:
  `200`/`201` → upload complete, video ID in body → `published` · `308` → resume from the returned offset · `404` → session gone → check the channel's uploads playlist (`playlistItems.list`, 1 unit) for a video with this title since the upload started → found: `published`; not found: start again.

### 9.2 One-time public URLs

- Path: `/pub/<token>/<file>`. Token = 32 random bytes, hex (64 characters). `<file>` = the upload's file name with characters other than `A-Z a-z 0-9 . _ -` replaced by `_`.
- Valid until the container is `FINISHED`/`ERROR`/`EXPIRED`, or 2 h, whichever comes first. Then 404.
- Only files of the current upload are served. The request path must equal a registered path as a whole string; it is never turned into a file path, so `..` and encoded forms cannot reach another file.
- GET and HEAD only (other methods → 405, empty body). One `Range` per request (206; unsatisfiable → 416). `Content-Type`: `image/jpeg` or `video/mp4`. No listing; any other path → 404, empty body. `GET /pub/health` → 204 (tunnel check).
- `/pub` runs on its own local port (`pub_port`, bound to 127.0.0.1 only), separate from the UI port. The tunnel points only at that port, so the UI is never reachable through it.
- `/pub` and the tunnel run inside the process that publishes (`publish`, or `serve` for **Post now**). They start with the first upload and stop when no entry is left. The `publish` command stops both before it exits. `serve` stops them on Ctrl+C.
- `data/tunnel.pid` = `{ pid, port, owner }` of the running cloudflared; deleted when it stops. At the start of every `publish` run and of `serve`: if the file exists, its owner process is gone, the PID is alive and its command line is cloudflared with `--url http://127.0.0.1:<port>`, it is killed (event "stopped a cloudflared left running by an ended run"); then the file is deleted. Spawned with `windowsHide`.
- Quick mode: if `pub_port` is taken (e.g. `serve` still holds an upload), a free port is used.
- Code: `src/pub/server.ts` (/pub), `src/pub/tunnel.ts` (cloudflared), `src/pub/expose.ts` (start on demand, stop when empty).

Tunnel modes (`settings.yaml`):

```yaml
tunnel:
  mode: quick      # quick | named
  domain: ""       # named only, e.g. media.example.com
  cloudflared: ""  # path to cloudflared.exe; empty = PATH, then C:\Program Files (x86)\cloudflared
port: 8420         # UI, 127.0.0.1 only
pub_port: 8421     # /pub, tunnel only
```

| Mode | How | Needs |
|---|---|---|
| `quick` (default) | `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<pub_port>` starts when an Instagram upload starts, stops after `FINISHED`/`ERROR`. Random `*.trycloudflare.com` address each time, read from cloudflared's output; ready when `GET <address>/pub/health` answers 204. No address within 60 s → error "tunnel did not start". No program → "cloudflared not found — install it with: winget install Cloudflare.cloudflared". | `cloudflared` only. No Cloudflare account, no domain. |
| `named` | Your own tunnel + domain, always on; base URL `https://<domain>`, nothing is started. Can also serve the UI remotely (login required; not built yet). | Cloudflare account + domain. |

## 10. Fit rule (crop or pad)

1. Target ratio R (width ÷ height):
   - reel, story, short: 9:16 → 1080×1920.
   - Instagram image, carousel: keep the source ratio if 4:5 ≤ r ≤ 1.91:1; else the nearer bound. Carousel: all items use the first item's target.
   - YouTube video: unchanged (only converted if the codec needs it).
2. Lost area by center crop: `loss = 1 − min(r, R) / max(r, R)`.
3. `fit: auto` → `loss ≤ fit_crop_max` (`settings.yaml`, default `0.20`) → crop; else pad.

| Source → target | loss | auto result |
|---|---|---|
| 2:3 → 9:16 | 15.6% | crop |
| 1:1 → 9:16 | 43.8% | pad |
| 16:9 → 9:16 | 68.4% | pad |

ffmpeg filters (W×H = target size):

```
crop: crop='min(iw,ih*R)':'min(ih,iw/R)',scale=W:H
pad:  [0:v]scale=W:H:force_original_aspect_ratio=increase,crop=W:H,boxblur=20[bg];
      [0:v]scale=W:H:force_original_aspect_ratio=decrease[fg];
      [bg][fg]overlay=(W-w)/2:(H-h)/2
```

Encode profile (`settings.yaml`):

```yaml
fit_crop_max: 0.20
encode:
  video: { codec: libx264, profile: high, pix_fmt: yuv420p, crf: 20, maxrate: 8M, bufsize: 16M, fps_max: 60, faststart: true }
  audio: { codec: aac, rate: 48000, bitrate: 128k, channels: 2 }
  image: { format: jpeg, quality: 90, max_width: 1440 }
```

- `converting` writes `.out/<name>.part`, then renames it. Skipped when the output is newer than its source and than `.out/<platform>.json` (a changed fit rewrites the config).
- Video: `-filter_complex <crop or pad filter>`, the profile above, `-fpsmax <fps_max>`, `-movflags +faststart`. Image: same filters, MJPEG, `-q:v` = round(31 − quality/100 × 29), clamped 2…31 (90 → 5).
- A video longer than the platform allows → `invalid`. Never trimmed.
- Instagram: every video is converted to this profile (MP4, H.264, AAC). `.mkv`, `.avi`, etc. are accepted as input.
- YouTube: the original file is uploaded unless `fit` changes it.

## 11. Jobs

```
npm run serve                       # UI; at logon
npm run plan                        # every 10 min
npm run publish                     # every 5 min
npm run publish -- --dry-run        # prints next group + slot per queue; posts nothing, writes nothing (DB opened read-only, no lock)
npm run publish -- --group <profile>/<group id> --platform instagram|youtube   # post now
npm run refresh-tokens              # daily
```

Each script runs `node --experimental-strip-types --disable-warning=ExperimentalWarning src/cli.ts <command>`. No build step.

Task Scheduler options for `plan` and `publish`:

- "Wake the computer to run this task"
- "Run task as soon as possible after a scheduled start is missed"
- "If the task is already running: Do not start a new instance"

Second guard: `data/publish.lock` (PID + start time), created with exclusive create. A lock whose PID is not alive or that is older than 2 h is taken over. A second run while the lock is held exits at once (exit code 3; refused post now: 1).

UI buttons call the same code: **Rescan** = `plan`; **Post now** = `publish` for one group, ignoring the slot, inside the `serve` process with the same lock. Limits and state rules still apply (only `pending`, not paused, no other group of that queue in flight). Refused (409) while a run holds the lock.

Instagram uses the real adapter when the profile has a token in `data/secrets.json`; else its queue is skipped ("no token saved"). Until the YouTube adapter exists (step 5), `publish` skips YouTube queues ("adapter not built yet"). `dev.fake_platforms: true` forces the fake for both.

## 12. UI

- Login: password, same as the budget site. First visit with no password → set-password page (min 8 characters). Cookie: HttpOnly, SameSite=Strict, 30 days. Requests with a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` are rejected.
- Language: he | ar | en (`language` in `settings.yaml`, default `en`). he and ar → `<html dir="rtl">`. Every text input has `dir="auto"`.
- Library **Delete** moves the group folder to `<profile>/.trash/<folder>` (`~2`, `~3`… on a name clash). Nothing is deleted; SQLite rows stay, so a group moved back is not posted twice. Refused while a platform is `converting`, `uploading` or `processing`.

| Page | Shows | Actions |
|---|---|---|
| Queue | per profile × platform: groups in order (not yet published), state, tries, expected post time | drag to reorder (also ↑ ↓), pause, skip (= to the end), post now, retry (`failed` → `pending`, attempts 0) |
| New post | the wizard (§13) | |
| Library | all groups, state per platform, errors | open, edit (wizard prefilled), delete |
| Setup | §14 as a checklist: link to open, what to click, field to paste into | paste, **Check** per step |
| Accounts | profiles, linked IG/YT, token expiry, quota used today | connect, disconnect, test connection |
| Settings | slot rules, templates, fit threshold, language | edit |
| Log | `event` table | filter by profile, platform, level |

- A platform in `converting` or later is read-only for that group.
- **Test connection**: Instagram `content_publishing_limit`; YouTube `channels.list` (`mine=true`, 1 unit).
- Expected post time (Queue page, wizard Preview): in-flight rows, then pickable rows in queue order, each take the next slot (`at`: next listed times; `every`: + interval), as if nothing fails. Paused, failed and invalid rows have none.

Queue API:

| Method + path | Does |
|---|---|
| `GET /api/queue` | `{ busy, retries, queues: [{ profile, platform, adapter, rule, due, next, groups }] }` |
| `PUT /api/queue/<profile>/<platform>/order` | `{ groups: [id…] }` → `queue_pos` 1…n |
| `POST /api/queue/<profile>/<platform>/<group>/pause` | `{ paused: true\|false }` |
| `POST /api/queue/<profile>/<platform>/<group>/skip` | move to the end |
| `POST /api/queue/<profile>/<platform>/<group>/retry` | `failed` → `pending`, attempts 0; else 409 |
| `POST /api/queue/<profile>/<platform>/<group>/post-now` | starts post now → `{ started: true }`; 409 while a run holds the lock |

## 13. Wizard

Each step opens with a default selected. **Next** accepts it.

1. **Profile** — default: last used.
2. **Upload** — drag files in. Required. Each file becomes a group of 1.
3. **Platforms** — one row per group, checkboxes Instagram / YouTube. Default: every connected platform §5.1 allows.
   Image group → YouTube checkbox greyed out: "YouTube accepts video only."
4. **Groups** — tick rows → **Merge**.
   - **Merge** is enabled only when every ticked row has Instagram on. Text next to it: "Groups of 2 or more files post to Instagram only."
   - After a merge, the group's YouTube cell: "Not available: groups of 2+ files are Instagram only."
   - Unticking Instagram on a group of 2+ is blocked: "Split this group first."
   - Drag files inside a group to set their order. Max 10 per group.
5. **Type** — per group, per platform. Default from §5.1.
6. **Fit** — one preview frame per item: auto (default) | crop | pad. Shows loss %.
7. **Text** — per group, per platform. Tabs: **Template** (default: first template) | **Free text**. Live counters:
   - Instagram caption: ≤ 2,200 characters, ≤ 30 hashtags.
   - YouTube title: ≤ 100 characters. Description: ≤ 5,000 bytes (a Hebrew or Arabic letter = 2 bytes). No `<` or `>`.
8. **YouTube options** — privacy, made for kids, category, thumbnail. Defaults from `profile.yaml`; thumbnail: none.
9. **Preview** — per group: `README.md`, each config, next slot time per platform. **Save** → writes the folders → runs `plan` for them.

Steps 5–8 have **Apply to all groups**, with per-group override.

### 13.1 Wizard details

- **Back**/**Next** keep every choice. **Next** shows what blocks it (same rules as the server). Earlier steps can be opened from the step list.
- **Profile**: default = last used (browser `localStorage`). Changing it resets the choices of steps 3–8 to that profile's defaults.
- **Upload**: drag-and-drop or file picker; one file at a time, streamed to `data/uploads/<batch>/`; per-file progress; max 10 GB; names cleaned (last path part only, Windows-forbidden characters → `_`, clash → `name-2.ext`); then `ffprobe`.
- **Groups**: up/down buttons next to drag-and-drop. **Split** turns a group of N into N groups of 1 with default choices. Merge keeps the first ticked group's choices.
- **Fit**: one choice per group per platform (the README has one `fit` per platform block); one preview frame per item, made by ffmpeg with the §10 filters, 270 px wide. YouTube type `video` has no fit.
- **Text**: the optional slug (folder name, `{slug}`) is typed here. Template = pick one of `profile.yaml`'s templates; Free text starts from the template's text.
- **Apply to all groups** = a button on each group: copies that group's choices of the step to every other group where they are allowed (e.g. story is not copied to a carousel or to a 10-min video). Changes made after that apply to one group only. Thumbnails are never copied.
- **Save**: the server checks every rule again (2+ files → Instagram only, images → no YouTube, platform connected, ≤ 10 files, types and durations, text limits), then runs plan's build on the staged files; any `invalid` result → nothing is written. Folder time = save time; if a group ID is taken (folders, `.trash`, SQLite) the time moves on by 1 s.
- **README written**: `media` always; other fields only when they differ from the §5.2 default. A platform the user turned off is written as `off` only when the default would be on.
- **Edit** (Library): steps 3–9; files fixed, order can change; no merge/split; slug fixed. README.md is rewritten in place (atomic); its body text and keys the wizard does not set (`share_to_feed`, `tags`, …) are kept. Refused (409) when a platform is `converting` or later. A new thumbnail is uploaded to a batch and moved into the folder on Save.

### 13.2 Wizard API

| Method + path | Does |
|---|---|
| `GET /api/wizard/meta` | profiles, `fit_crop_max`, image max width |
| `POST /api/uploads` | new staging batch → `{ batch }` |
| `PUT /api/uploads/<batch>/<name>` | raw file body, streamed → `{ name, size, kind, width, height, duration }` |
| `DELETE /api/uploads/<batch>[/<name>]` | drop a batch or one file |
| `GET /api/uploads/<batch>/frame/<name>?fit=crop\|pad\|none&w=&h=` | preview JPEG (cached in `.previews/`) |
| `POST /api/wizard/preview` | draft → per group: folder, README.md, each config (or off/invalid); writes nothing |
| `POST /api/wizard/save` | draft → folders written, plan run → `{ folders, lines }` |
| `GET /api/library/<profile>/<folder>/edit` | files + draft from README.md |
| `GET /api/library/<profile>/<folder>/frame/<name>?…` | preview JPEG; cache in `data/uploads/edit-<hash>/` |
| `POST /api/library/<profile>/<folder>/preview` | like wizard preview, for one group |
| `PUT /api/library/<profile>/<folder>` | rewrite README.md, run plan |

## 14. Platform setup (each user, one time)

Credentials model A: every user creates their own Meta app and Google project. No shared server, no shared secrets.
The **Setup** page shows each step below as a checklist item: a link to open, what to click, a field to paste into, a **Check** button.
App IDs, secrets and tokens go to `data/secrets.json` (readable only by the Windows user).

### 14.1 Instagram

1. Each Instagram account → Business or Creator (Instagram app → Settings → Account type).
2. Meta developer app → product "Instagram API" (Instagram Login). Permissions: `instagram_business_basic`, `instagram_business_content_publish`.
3. App stays in development mode. App roles → add each account as **Instagram Tester** → accept the invite in Instagram. Own accounts need no app review.
4. Token:
   - Tunnel `quick`: Meta app dashboard → Instagram API setup → **Generate token** for the account → paste into **Accounts** → **Save token**. The server calls `GET /me?fields=user_id,username`, saves token + user ID + username in `data/secrets.json` and writes `instagram.account` in `profile.yaml`. (Instagram OAuth needs a fixed https redirect; a quick tunnel address changes every time.)
   - Tunnel `named`: **Connect** button, OAuth redirect `https://<domain>/oauth/instagram/callback`. Not built yet: the button is shown disabled.
   - **Disconnect** removes the token. `instagram.account` stays in `profile.yaml`; the Instagram queue shows "no token" until a token is pasted again.
5. Tokens last 60 days. `refresh-tokens` (daily) refreshes every token saved or refreshed ≥ 24 h ago (Meta refuses younger ones) and stores the new expiry. **Accounts** shows username, user ID, the last 4 token characters and the expiry: "about 60 days from <saved date>" for a pasted token, the exact date after the first refresh.
6. **Test connection** (= **Check**): `content_publishing_limit` call succeeds; shows posts used / allowed in 24 h.

`data/secrets.json`:

```json
{ "version": 1, "profiles": { "cooking": { "instagram": {
  "token": "…", "user_id": "17841400000000000", "username": "cook", "saved_at": "2026-12-15T10:00:00.000Z", "expires_at": null } } } }
```

- Written to a temp file (mode 0600 where the OS supports it) and renamed. Then on Windows: `icacls <file> /inheritance:r /grant:r <USERDOMAIN>\<USERNAME>:F` (no shell). If it fails: a `warn` event "secrets.json: could not limit access to your Windows user (icacls: …)" and the write still counts.
- `invalid_since`: set on a token/permission error (§9 step 9); the Instagram queue is skipped until it is cleared.
- Never sent to the browser. Tokens are removed (`[token]`) from every error text, event row, console line and post `error` (`src/config/redact.ts`).
- Graph calls send the token in `Authorization: Bearer`, never in a URL, except `refresh_access_token`, which takes it as the `access_token` query parameter (only form in Meta's reference).

### 14.2 YouTube

1. Google Cloud project → enable **YouTube Data API v3**.
2. OAuth consent screen: External, status **In production** (in Testing, refresh tokens expire after 7 days).
   Scopes: `youtube.upload`, `youtube.readonly`. At connect, Google shows "unverified app" → Advanced → continue.
3. OAuth client type: **Desktop app**. Paste client ID + client secret into **Setup**. Redirect: `http://127.0.0.1:<port>/oauth/google/callback` (loopback; no tunnel needed).
4. Privacy policy: the release includes `privacy-template.md`. Fill in name + email, publish it on any public page (e.g. Google Sites), paste the URL into the consent screen.
5. **Check**: `channels.list` (`mine=true`, 1 unit) returns the channel.
6. **YouTube API audit — required before YouTube is turned on.** Uploads from a project that has not passed it are locked private.
   - **Setup** offers a test upload: private, to a test channel. Record the screen: connect flow + that upload.
   - Submit the "YouTube API Services — Audit and Quota Extension" form with the recording and the privacy policy URL. Ask for quota = (uploads per day, all channels) × 1,600 + reserve.
   - Default quota 10,000 units/day = 6 uploads/day across all channels.
   - YouTube stays off in every profile until the user ticks "Audit approved" in **Setup**.

## 15. Code layout

```
media-poster/              ← repo root
  README.md
  DESIGN.md
  src/
    cli.ts                serve | plan | publish | refresh-tokens
    plan/                 README parse, defaults, validate, config write
    publish/              slots, queue, state machine, recovery
    platforms/
      platform.ts         interface below
      graph.ts            graph.instagram.com client, error mapping
      instagram.ts        adapter; igMedia.ts: container params, post lookup
      igAccount.ts        /me, content_publishing_limit, refresh_access_token
      refresh.ts          refresh-tokens
      youtube.ts
      fake.ts             used by tests
    media/                ffprobe, fit rule, ffmpeg commands
    shared/               pure code used by Node and the browser (/shared/*.ts): limits, text rules, fit math, §5.1 rules, wizard draft
    store/                SQLite
    pub/                  /pub server, tunnel (cloudflared), start/stop on demand
    web/                  server, pages, wizard, setup, accounts, /oauth
  tests/
  scripts/
    install.ps1           §19.1
    uninstall.ps1         §19.3
  privacy-template.md     §14.2
  .github/workflows/
    ci.yml                §19.4
    release.yml           §19.4
```

```ts
interface PlatformAdapter {
  start(job: Job, saveContainer: (id: string) => void): Promise<string>;  // uploading; calls saveContainer as soon as an ID exists
  poll(job: Job): Promise<'processing' | 'ready' | { error: string }>;
  publish(job: Job): Promise<{ remoteId: string; url: string }>;          // at most once per container
  recover(job: Job): Promise<{ kind: 'published'; remoteId; url } | { kind: 'resume' } | { kind: 'restart'; reason }>;
  quotaLeft(account: string): Promise<number>;                           // posts still allowed now
}
```

- `validate` is not part of it: `plan` checks every rule (§6) with the shared rules.
- `Job` = profile, group ID, platform, account, group folder, parsed config, container ID, `publish_sent_at`.
- `platforms/registry.ts` gives the adapter per (platform, profile) (null = not built, or no Instagram token). `fake.ts`: injectable delays (polls before ready), errors per call, crash points, quota, a count of real publishes per group and of publish calls per container; state in memory or in a JSON file.

## 16. Tests

| Area | Input → expected |
|---|---|
| plan | fixture folders → config bytes (snapshot) |
| fit | source ratio, target, threshold → crop/pad + loss |
| slots | rule, last post, now, time zone → due? + next slot (`every`, `at`, first run, PC off, midnight, clock changes) |
| publish | fake platform, crash after each state → recover → exactly 1 post; retries; lock; dry run writes nothing |
| convert | real ffmpeg on tiny generated media → target size; skipped when up to date |
| folder names | names → valid? + group ID + prefix |
| text limits | Hebrew/Arabic/English strings → counts, bytes |

Before go-live: **Test connection** per account; `publish --dry-run`.

## 17. Build order

1. `store`, `plan`, `media/fit` + tests. No network.
2. UI: login, Library, wizard, Settings, Accounts (no connect yet).
3. `publish` with `fake.ts` + recovery tests.
4. Instagram: connect, `/pub`, adapter.
5. YouTube: connect, adapter, test channel (private uploads).
6. Setup page (§14), `install.ps1`, `uninstall.ps1`, CI + release workflows (§19). Test the install in a second, clean Windows user account on this PC.
7. Submit the YouTube audit (§14.2).
8. Deploy when the audit is approved.

## 18. Check against current docs at build time

Checked in step 4 (Dec 2026, Graph API `v27.0`), from Meta's developer docs:

- [x] Host `graph.instagram.com`, version `v27.0` in the examples (`GRAPH_VERSION` in `platforms/graph.ts`).
- [x] `POST /{ig-user-id}/media`: `image_url` (JPEG only), `video_url`, `media_type` `REELS` | `STORIES` | `CAROUSEL` (+ `VIDEO` for video containers), `is_carousel_item`, `children` (up to 20, was 10), `caption` (not on carousel children), `share_to_feed` (reels), `thumb_offset` (ms). The parameter table is on the Facebook Login reference page; the Instagram Login page uses the same names.
- [x] Container `GET /{id}?fields=status_code,status`: `IN_PROGRESS`, `FINISHED`, `PUBLISHED`, `ERROR`, `EXPIRED` (not published within 24 h); `status` = error subcode text. Meta suggests polling once a minute for ≤ 5 min; we poll every 30 s for ≤ 10 min per run.
- [x] `POST /{ig-user-id}/media_publish` with `creation_id` → media ID; `GET /{media-id}?fields=permalink`.
- [x] `GET /{ig-user-id}/content_publishing_limit?fields=quota_usage,config` → `data[0].quota_usage`, `data[0].config.quota_total` (docs: 50), `quota_duration` 86400.
- [x] `GET /me?fields=user_id,username`: `user_id` is the professional account ID used in `/{ig-user-id}/…`; `id` is app-scoped.
- [x] `GET /refresh_access_token?grant_type=ig_refresh_token&access_token=…`: token ≥ 24 h old and not expired; answer `access_token`, `expires_in` (s); new token valid 60 days.
- [x] `Authorization: Bearer <token>` is shown for `/media` and `/media_publish` on `graph.instagram.com`. `/me` and `refresh_access_token` examples use the query parameter; we use the header for `/me` (verify on the first live test) and the query parameter for refresh.
- [x] `GET /{ig-user-id}/media` does not list stories → story recovery reads `/{ig-user-id}/stories`.
- [ ] Not stated in the docs: whether carousel children must be `FINISHED` before the parent (we wait), whether stories take a caption (we send none).
- [ ] Instagram publish limit per 24 h (Meta pages say 50 and 100). Read `content_publishing_limit` at runtime either way.
- Instagram limits for reels, stories, carousel items: duration, file size, bitrate.
- YouTube `videos.insert` cost (1,600 units) and default quota (10,000/day).
- YouTube Shorts rule (vertical or square, ≤ 3 min).
- [ ] Meta accepts `image_url` / `video_url` on `*.trycloudflare.com` addresses (docs: the URL must be public; Meta fetches it with cURL). First live test.
- [ ] Meta dashboard **Generate token** (Instagram Login, tester account) returns a long-lived 60-day token that `refresh_access_token` can refresh. First live test.
- `conhost.exe --headless` starts Node with no console window on Windows 10 and 11. (The budget site uses a `.vbs` file; VBScript is being removed from Windows, so the shared installer does not use it.)
- winget package IDs: `OpenJS.NodeJS.LTS`, `Gyan.FFmpeg`, `Cloudflare.cloudflared`. Which of them need an admin prompt.

## 19. Install and share

### 19.1 Install (any Windows 10/11 PC)

One line in PowerShell:

```powershell
irm https://github.com/<owner>/<repo>/releases/latest/download/install.ps1 | iex
```

`install.ps1` steps:

1. Checks: Windows 10 1809+ or 11; `winget` present.
2. `winget install` each missing one: `OpenJS.NodeJS.LTS`, `Gyan.FFmpeg`, `Cloudflare.cloudflared`. Reloads `PATH`. Checks `node -v` ≥ 22.13. (Node may show one admin prompt.)
3. Downloads `media-poster-<version>.zip` and `SHA256SUMS` from the same release. Hash differs → stop, change nothing.
4. Unzips to `%LOCALAPPDATA%\Programs\MediaPoster\app` (replaces the old `app`).
5. Sets user env var `MEDIA_POSTER_HOME` = `%LOCALAPPDATA%\MediaPoster`. Creates `settings.yaml` there if missing.
6. Registers Task Scheduler tasks for the current user (no admin), each started hidden through `conhost.exe --headless`:

   | Task | Trigger | Options |
   |---|---|---|
   | Media Poster - serve | at logon | restart on failure |
   | Media Poster - plan | every 10 min | §11 options |
   | Media Poster - publish | every 5 min | §11 options |
   | Media Poster - refresh-tokens | daily | run when missed |

7. Start menu shortcuts: **Media Poster** (opens `http://127.0.0.1:<port>`), **Uninstall Media Poster**.
8. Starts `serve`, opens the browser on the first-run page: password, media folder (default `%USERPROFILE%\Videos\MediaPoster`), language → then **Setup** (§14).

The installer writes only to: `%LOCALAPPDATA%\Programs\MediaPoster`, `%LOCALAPPDATA%\MediaPoster`, the media folder, the 4 tasks, the 2 shortcuts, the 1 env var.

### 19.2 Update

- Run the same line again. Only `app\` is replaced. Settings, database, tokens and media stay.
- SQLite schema changes: migrations run at start of every command (`PRAGMA user_version`).
- The UI shows "Version X available" (reads GitHub `releases/latest` once a day).

### 19.3 Uninstall

`uninstall.ps1` (Start menu shortcut): removes the tasks, shortcuts, env var and `app\`. Asks before deleting `%LOCALAPPDATA%\MediaPoster` and before deleting the media folder. Default answer: keep both.

### 19.4 Release (owner)

```powershell
git tag v1.0.0
```
```powershell
git push origin v1.0.0
```

`.github/workflows/release.yml` — on tag `v*`, runner `windows-latest`:

1. Checkout; setup Node 22.
2. Tag must equal `package.json` version, else fail.
3. `npm ci` → `npm test` → `npm run check`. Any failure → no release.
4. `npm ci --omit=dev`.
5. Zip `src/`, `node_modules/`, `package.json`, `scripts/` → `media-poster-<tag>.zip`.
6. Write `SHA256SUMS` for the zip.
7. Create GitHub Release `<tag>` with: the zip, `SHA256SUMS`, `install.ps1`, `uninstall.ps1`, `privacy-template.md`.

`.github/workflows/ci.yml` — on every push and pull request: steps 1 and 3.

The repo must be public, so `install.ps1` and the zip download without a GitHub login.

### 19.5 Paths

| What | Dev (repo clone) | Installed |
|---|---|---|
| Program | repo root | `%LOCALAPPDATA%\Programs\MediaPoster\app` |
| Home: `settings.yaml`, `data/` | repo root (`MEDIA_POSTER_HOME` not set) | `%LOCALAPPDATA%\MediaPoster` |
| Media | `media/` in the repo root | `%USERPROFILE%\Videos\MediaPoster` (chosen on first run) |
