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
youtube:                  # one Google project for all profiles (§14.2)
  quota_per_day: 10000    # units for all calls except videos.insert
  uploads_per_day: 100    # videos.insert calls (own bucket since June 2026)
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
  # story_images_as_video: false   # image story only; overrides settings.yaml (§10.1)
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
- Image story with a Unified login token: posted as a short still video (§10.1), so no tunnel is needed.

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
| `story_images_as_video` (Instagram) | `settings.yaml` `instagram.story_images_as_video` (default `true`, §10.1) |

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

CREATE TABLE yt_quota (          -- YouTube quota used per Pacific-time day, whole project (§9 step 3)
  day TEXT, bucket TEXT, used INTEGER,   -- bucket: uploads | units
  PRIMARY KEY (day, bucket)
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
   - YouTube: counted locally in `yt_quota`, per Pacific-time day, for all profiles (one Google project). Two buckets (Google's quota table, Dec 2026): `uploads` (videos.insert, 1 per upload, `youtube.uploads_per_day`, default 100) and `units` (everything else: thumbnails.set 50, channels.list and playlistItems.list 1; `youtube.quota_per_day`, default 10,000). An upload needs 1 upload + its thumbnail (50) + 2 spare units. Not enough → stop; log "YouTube daily quota reached; resets at midnight Pacific Time (<local time>)". **Post now** is refused with the same text. A `quotaExceeded` answer from Google counts that bucket as full until the reset (`rate` hold).
4. **Pick**: first group in queue order with state = `pending` AND `paused` = 0 whose folder exists. None → mark slot used as `empty`; stop.
5. **converting**: run ffmpeg for each item where `upload` ≠ `src` (§10).
6. **uploading**:
   - Instagram images (any token; except image stories sent as video, §10.1) and videos with an Instagram login token: register a one-time public URL `https://<tunnel-domain>/pub/<random 32 bytes>/<file>` → create a container with `image_url` or `video_url`. Save `container_id`.
   - Instagram videos with a Unified login token (reel, video story, carousel video child; §18): no tunnel. Create the container with `upload_type=resumable` (no `video_url`), save `container_id`, then `POST https://rupload.facebook.com/ig-api-upload/v27.0/<container-id>` with `Authorization: OAuth <token>`, `offset` (first byte sent) and `file_size` headers; body = the file from `offset` on, streamed from disk. Answer `{"success":true}`. Network error or 5xx: read `GET /<container-id>?fields=video_status` → `uploading_phase.bytes_transferred`, send the rest from there (max 3 tries); no number → counted error. The tunnel starts only when the post has an image.
   - Instagram carousel: one child container per item (`is_carousel_item=true`; video: `media_type=VIDEO`) → wait until every child is `FINISHED` (poll every 10 s, max 5 min) → parent container (`media_type=CAROUSEL`, `children=…`, `caption`). While only children exist, `container_id` = `children:<id>,<id>…` (saved after each child); recovery then restarts, so a child is never published alone.
   - Instagram image: `image_url` + `caption`. Reel: `media_type=REELS`, `video_url`, `caption`, `share_to_feed`, `thumb_offset` (ms).
   - Instagram story: `media_type=STORIES` + `image_url` or `video_url`; no caption.
   - YouTube: `videos.insert` resumable upload (`uploadType=resumable`, `part=snippet,status`; snippet title, description, tags, categoryId; status privacyStatus, selfDeclaredMadeForKids). Save the session URI in `container_id` before sending bytes. Then send every byte **except the final chunk**: chunks of 8 MiB (a multiple of 256 KiB; the final chunk is the last 1 byte … 8 MiB), read from the file one chunk at a time; `container_id` is saved again after each chunk, so `updated_at` moves. Network error or 5xx on a chunk: ask the offset (`PUT` with `Content-Range: bytes */<size>`), wait 2, 4, 8, 16 s, go on (max 5 tries per call).
7. **processing**: poll every 30 s, at most 10 min per run; then the row stays `processing` and the next run goes on. `publish_sent_at` is written before the publish call.
   - Instagram: poll the container `status_code` every 30 s until `FINISHED` → `POST /{ig-user-id}/media_publish` with `creation_id` → read `permalink`. `ERROR` or `EXPIRED` → error.
   - YouTube: `poll` = make sure the server holds every byte except the final chunk (after a crash: resume from the server offset) → `ready`. `publish_sent_at` is written. `publish` = ask the offset, send the final chunk (the only call that can create the video), read the video ID from the 200/201 answer → `thumbnails.set` if a thumbnail is set. URL = `https://youtu.be/<id>`.
   - YouTube thumbnail failure (e.g. 403 `forbidden`: channel not verified for custom thumbnails, quota short) never fails or retries the post: `published` is recorded, then a `warn` event "YouTube thumbnail not set: …".
   - Remove the one-time public URLs.
8. **published**: save `remote_id`, `url`, `published_at`; mark slot used; rename the folder (§3.2).
9. **Error**: `attempts + 1`; < `retries` → `pending`; = `retries` → `failed`. `container_id` and `publish_sent_at` are cleared, so a retry starts a new container. The slot stays open; after `failed` it passes to the next group on the next run.
   - **Not counted** (`Hold` in `platforms/platform.ts`): token/permission errors (`auth`), rate or publishing limits (`rate`), and tunnel failures (`tunnel`: "tunnel did not start", "cloudflared not found …"). The row goes back to `pending` with the error text, `attempts` unchanged, container cleared; the slot stays open. So an expired token or a broken tunnel never walks the queue into `failed`.
   - **Tunnel back-off**: a `tunnel` hold writes `data/tunnel-backoff.json` (`failed_at`, `until` = +30 min, `reason`). Until then a run that picks a group whose upload needs the tunnel (`needsTunnel`: any image upload (`.jpg`), or any video with an Instagram login token; an image story converted to `.ig.mp4` with a Unified login token does not need it) does not start it: one `warn` event per queue per run "tunnel failed (<reason>); uploads that need it wait until <local time>; queue skipped", no state change, slot open, queue order kept (a later group does not jump ahead). Uploads that need no tunnel (Unified login videos) are not held. **Post now** ignores the back-off and tries once; a failure there sets a new 30 min. A successful start of an upload that needed the tunnel deletes the file.
   - `auth` also marks the profile's Instagram token invalid (`invalid_since` in `secrets.json`). While marked, `publish` skips that queue before recovery: one `warn` event per run ("Instagram token invalid — paste a new token in Accounts; queue skipped"), no state change, no Graph call; **Post now** is refused. Queue and Accounts pages show that line in red. Saving a new token, a successful **Test connection** or a successful refresh clears the mark.
   - YouTube `auth`: `invalid_grant` from the token endpoint, 401 after one fresh access token, 403 `insufficientPermissions`/`youtubeSignupRequired`. Marks the YouTube connection (`invalid_since`); same skip rule, text "YouTube sign-in expired — Connect again in Accounts". **Connect** again or a good **Test connection** clears it. `invalid_client` is an `auth` hold too, without the mark ("check them in Accounts").
   - YouTube `rate`: 403 `quotaExceeded`, `rateLimitExceeded`, `userRateLimitExceeded`, 429, 400 `uploadLimitExceeded` (channel daily limit).
   - YouTube 5xx and network errors on single calls: counted (attempts + 1). Inside an upload they are retried from the server offset first (step 6).
10. **Publish call throws** (answer lost): the row stays `processing` with `publish_sent_at`; the next run asks the platform (§9.1).

Every state change and slot decision is a row in `event` (English text; the UI translates it, `client/messages.ts`).

### 9.1 No double posts after a crash

- Both platforms: `publish_sent_at` is set before the publish call. With it set, recovery only asks `recover()`: published → record; anything else → error, and the retry uses a new container. Publish is never called twice for one container.
- Instagram: `container_id` is saved before `media_publish`. Recovery reads the container `status_code`:
  Resumable upload (Unified login videos): the container ID is saved before any byte is sent. A row left in `uploading` with an `IN_PROGRESS` single container: `GET /<id>?fields=video_status` → `uploading_phase.status` `complete` → `resume` (poll, publish); `bytes_transferred` given → send the rest to the same container from that offset, then `resume`; not given → `restart` ("Instagram upload state unknown", attempts + 1, new container). The old container is never published, so no second post. A carousel with a child upload cut stays `children:…` → restart (as below).
  `PUBLISHED` → find the media ID in `GET /{ig-user-id}/media?fields=id,caption,timestamp,permalink` (stories: `/{ig-user-id}/stories`, which `/media` does not list; latest 25, same caption, timestamp ≥ `publish_sent_at` − 2 min, oldest match) → `published`; not found → the row stays, the next run asks again · `FINISHED` → call `media_publish` · `IN_PROGRESS` → keep polling · `ERROR`/`EXPIRED` → error.
  `media_publish` is never called twice for one container. The adapter reads the container status right before `media_publish`; `PUBLISHED` → look up the post instead. Network errors: one retry after 2 s for GET calls only; a POST (`media`, `media_publish`) is never repeated inside the adapter.
- Instagram errors (both hosts, §14.1): codes 190 and 102 → "Instagram token invalid or expired — paste a new token in Accounts"; codes 3, 10 and 200–299 → "Instagram permission missing (…) — paste a new token in Accounts" (both `auth`, not counted). Codes 4, 9 (incl. 2207042 publishing limit), 17, 32, 341, 368, 613, 80002 → "Instagram rate limit (…)" (`rate`, not counted). `is_transient` or codes 1, 2, −1, −2 → "Instagram temporary error (…)" and all other errors: attempts + 1 (§9 step 9).
- YouTube: one upload session makes at most one video, and only the final chunk can complete it. So a second video can only come from a second session; a new session is made only after a `restart` (or a counted error, which clears `container_id`). Recovery sends `PUT <session URI>` with `Content-Range: bytes */<size>`:
  - `200`/`201` → the upload is complete (Google: a finished session answers the status query like the original completion answer); video ID in the body → `published` (thumbnail set now if it was not).
  - `308` → the upload is not complete; `Range: bytes=0-N` = bytes held. No video exists for this session. Without `publish_sent_at` → `resume` (§9 step 1: `processing`, poll sends the rest). **With** `publish_sent_at` → `resume` with `noPostYet`: the run calls `publish` again, which sends the missing bytes to the same session. This is the one case where publish runs twice for one container. It is safe because the second call continues the same session instead of making a new one: if the final bytes did arrive, the status query answers 200/201 and nothing is sent; if not, the session still has no video and finishing it makes exactly one.
  - `404`/`410` → session gone (sessions expire). Without `publish_sent_at` the final chunk was never sent → `restart` with no lookup. With it → look up the channel's uploads playlist (`playlistItems.list`, 1 unit, latest 50): same title, added ≥ `publish_sent_at` − 2 min, oldest match → `published`. Not found and `publish_sent_at` < 15 min ago → the row stays, the next run asks again (the playlist can lag). Older → `restart` (attempts + 1, new session).
  - `publish` itself asks the offset before sending the final chunk, so a session that already finished is read, never sent again.
  - Mapping: `start` = create session + all bytes but the final chunk · `poll` = finish those bytes · `publish` = final chunk + thumbnail · `recover` = status query (above) · `quotaLeft` = uploads left today from `yt_quota`.

### 9.2 One-time public URLs

- Path: `/pub/<token>/<file>`. Token = 32 random bytes, hex (64 characters). `<file>` = the upload's file name with characters other than `A-Z a-z 0-9 . _ -` replaced by `_`.
- Valid until the container is `FINISHED`/`ERROR`/`EXPIRED`, or 2 h, whichever comes first. Then 404.
- Only files of the current upload are served. The request path must equal a registered path as a whole string; it is never turned into a file path, so `..` and encoded forms cannot reach another file.
- GET and HEAD only (other methods → 405, empty body). One `Range` per request (206; unsatisfiable → 416). `Content-Type`: `image/jpeg` or `video/mp4`. No listing; any other path → 404, empty body. `GET /pub/health` → 204 (tunnel check).
- `/pub` runs on its own local port (`pub_port`, bound to 127.0.0.1 only), separate from the UI port. The tunnel points only at that port, so the UI is never reachable through it.
- `/pub` and the tunnel run inside the process that publishes (`publish`, or `serve` for **Post now**). They start with the first upload and stop when no entry is left. The `publish` command stops both before it exits. `serve` stops them on Ctrl+C.
- `data/tunnel.pid` = `{ pid, port, owner }` of the running cloudflared; deleted when it stops. At the start of every `publish` run and of `serve`: if the file exists, its owner process is gone, the PID is alive and its command line is cloudflared with `--url http://127.0.0.1:<port>`, it is killed (event "stopped a cloudflared left running by an ended run"); then the file is deleted. Spawned with `windowsHide`.
- Quick mode: if `pub_port` is taken (e.g. `serve` still holds an upload), a free port is used.
- Code: `src/pub/server.ts` (/pub), `src/pub/tunnel.ts` (cloudflared), `src/pub/ready.ts` (ready check), `src/pub/backoff.ts` (tunnel back-off), `src/pub/expose.ts` (start on demand, stop when empty).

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
| `quick` (default) | `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<pub_port>` starts when an Instagram upload needs it, stops after `FINISHED`/`ERROR`. Random `*.trycloudflare.com` address each time, read from cloudflared's output. Ready check below. Not ready within `tunnel.ready_timeout_s` (default 90) from the start → error "tunnel did not start". No program → "cloudflared not found — install it with: winget install Cloudflare.cloudflared". Both are `tunnel` holds (§9 step 9). | `cloudflared` only. No Cloudflare account, no domain. |
| `named` | Your own tunnel + domain, always on; base URL `https://<domain>`, nothing is started. Can also serve the UI remotely (login required; not built yet). | Cloudflare account + domain. |

Quick tunnel ready check (`src/pub/ready.ts`). It never asks the system resolver about the tunnel host: Windows caches a "not found" for a name asked before its record exists, so a working tunnel can look dead for minutes. Seen on the owner's PC (Dec 2026, cloudflared 2026.7.2): the URL is printed after ~5 s, "Registered tunnel connection" after ~5.5 s; on some days new quick tunnels are never routed (no A record on the authoritative server, edge answers 530) while older ones work.

1. Wait until cloudflared printed the `https://<name>.trycloudflare.com` URL **and** "Registered tunnel connection".
2. Every 2 s, both checks in parallel:
   - Edge: `GET /pub/health` over HTTPS to a Cloudflare edge IP (`api.trycloudflare.com` resolved through 1.1.1.1 / 8.8.8.8, cached per process) with SNI and `Host` = the tunnel host → 204.
   - DNS: the tunnel host's A record on trycloudflare.com's authoritative name server (its NS and that server's IP looked up through 1.1.1.1 / 8.8.8.8, cached; lookup fails → ask 1.1.1.1). Found = Meta's resolvers will find it too.
3. Ready when both pass in one round. Timeout as above.

```yaml
tunnel:
  ready_timeout_s: 90   # quick only; 10–600
```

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

### 10.1 Image story as a still video

Why: Meta fetches `image_url` through the tunnel; on days new quick tunnels are not routed (§9.2) image posts fail. Videos with a Unified login token go straight to `rupload.facebook.com` (§9 step 6), no tunnel.

```yaml
instagram:
  story_images_as_video: true   # default
  image_video_seconds: 6        # 3–60 (Meta's story video length, §18)
```

- Applies when all hold: type `story`, one image, the profile's saved token is Unified login (`graph.facebook.com`), `story_images_as_video` on (README `instagram.story_images_as_video` overrides per group). Else the image goes as JPEG by `image_url` through the tunnel, as before. Feed images and carousel images always stay images.
- Plan: the token kind is a plan input (secrets.json, `kind`); with a Unified login token `ig:direct` is added to `inputHash`, so a new token kind rewrites pending configs. Config item: `upload: ".out/<name>.ig.mp4"`, `kind: "video"`, `from_image: true`, `seconds: N`, `fit`/`target` as for any story (1080×1920).
- Convert (skipped when up to date, as above): the image fitted by the §10 filter to the target, held N s, silent stereo track:
  `ffmpeg -loop 1 -framerate 30 -t N -i <image> -f lavfi -t N -i anullsrc=r=48000:cl=stereo -filter_complex <fit>[v] -map [v] -map 1:a -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -r 30 -c:a aac -b:a 128k -shortest -movflags +faststart <out.mp4>`
- Upload: a video story (`media_type=STORIES`, `upload_type=resumable`, rupload). `needsTunnel` = false, so the tunnel back-off never holds it.
- UI: Library (Instagram cell) and Queue (group cell) show "Image story posted as a N s video"; the wizard type step shows one line for an image story while the setting is on and the profile has a Unified login token; Settings has the toggle and the seconds field.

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
Global options before the command: `--home <dir>`, `--path <dir;dir>` (§19.1). `cli.ts version` prints the app version.

Task Scheduler options for `plan` and `publish`:

- "Wake the computer to run this task"
- "Run task as soon as possible after a scheduled start is missed"
- "If the task is already running: Do not start a new instance"

Second guard: `data/publish.lock` (PID + start time), created with exclusive create. A lock whose PID is not alive or that is older than 2 h is taken over. A second run while the lock is held exits at once (exit code 3; refused post now: 1).

UI buttons call the same code: **Rescan** = `plan`; **Post now** = `publish` for one group, ignoring the slot, inside the `serve` process with the same lock. Limits and state rules still apply (only `pending`, not paused, no other group of that queue in flight). Refused (409) while a run holds the lock.

Instagram uses the real adapter when the profile has a token in `data/secrets.json`; else its queue is skipped ("no token saved"). YouTube uses the real adapter when the profile is connected (refresh token in `secrets.json`) and the Google client is saved; else its queue is skipped ("no YouTube account connected"). YouTube posts as soon as a profile is connected; there is no audit switch. `dev.fake_platforms: true` forces the fake for both.

## 12. UI

- Login: password, same as the budget site. First visit with no password → first-run page `/setup` (server-rendered form, no script): password (min 8 characters, twice), media folder (prefilled with `paths.media`; must be a full path; created if missing), language. Save writes `paths.media` and `language` into `settings.yaml` (missing fields keep the current values), sets the password, then redirects to `/#/setup` (the Setup checklist) in the chosen language. Errors re-show the form with the values kept; nothing is saved. Cookie: HttpOnly, SameSite=Strict, 30 days. Requests with a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` are rejected.
- Language: he | ar | en (`language` in `settings.yaml`, default `en`). he and ar → `<html dir="rtl">`. Every text input has `dir="auto"`.
- Library **Delete** moves the group folder to `<profile>/.trash/<folder>` (`~2`, `~3`… on a name clash). Nothing is deleted; SQLite rows stay, so a group moved back is not posted twice. Refused while a platform is `converting`, `uploading` or `processing`.

| Page | Shows | Actions |
|---|---|---|
| Queue | per profile × platform: groups in order (not yet published), state, tries, expected post time | drag to reorder (also ↑ ↓), pause, skip (= to the end), post now, retry (`failed` → `pending`, attempts 0) |
| New post | the wizard (§13) | |
| Library | all groups, state per platform, errors | open, edit (wizard prefilled), delete |
| Setup | §14 as a checklist (§14.3): link to open, what to click, field to paste into, done / to do / not checked | paste, **Check** per step |
| Accounts | profiles, linked IG/YT, token expiry, quota used today | connect, disconnect, test connection |
| Settings | slot rules, templates, fit threshold, language | edit |
| Log | `event` table | filter by profile, platform, level |

- A platform in `converting` or later is read-only for that group.
- **Errors the user sees**: a post's error text is shown outside the Log only when it is final — state `failed` (all attempts used), `invalid` (the files need a fix), or a plan error (folder name, `profile.yaml`). A failed attempt with retries left, a rate hold and a tunnel hold/back-off leave the row `pending` with no error text or error style on Queue, Library or the wizard; the Log has the event. A post published after failed attempts shows success only. A hold that needs the user (token or sign-in marked invalid) keeps its red line on Queue and Accounts. The server sends no non-final error text (`src/shared/shownError.ts`); `stateCell` applies the same rule.
- Top bar: "Version X available" with a link to the release when GitHub has a newer one (§19.2).
- **Test connection**: Instagram `content_publishing_limit`; YouTube `channels.list` (`mine=true`, 1 unit).
- Accounts, YouTube part (the Setup page embeds the same parts, §14.3): a **Google client** card (client ID + client secret, Remove), quota used today (uploads and units, reset time; updated after Test connection and Test upload, and on return from Connect); per profile: channel title + ID, red line when the sign-in is marked invalid, **Connect** (**Connect again**), **Test connection**, **Disconnect**, **Test upload (private)** — a connection test, end to end (confirm shows the cost: 1 of the N uploads today; then the video link).

Accounts API, YouTube:

| Method + path | Does |
|---|---|
| `GET /api/youtube` | `{ client: { set, clientId }, quota, testUploadCost, profiles: [{ profile, connected, channelId, channelTitle, invalidSince, savedAt }] }` |
| `PUT /api/youtube/client` | `{ client_id, client_secret }` → `secrets.json` `google` |
| `DELETE /api/youtube/client` | remove the client |
| `POST /api/profiles/<id>/youtube/connect` | new state + PKCE → `{ url }` (Google consent); the page opens it in the same tab |
| `GET /oauth/google/callback` | Google's redirect; see below |
| `POST /api/profiles/<id>/youtube/test` | `channels.list` → `{ channelId, channelTitle, quota }`; clears the invalid mark |
| `DELETE /api/profiles/<id>/youtube` | remove the refresh token; `youtube.channel` stays in `profile.yaml` |
| `POST /api/profiles/<id>/youtube/test-upload` | ffmpeg makes a 3 s 1080×1920 clip in `data/test-upload/`, uploads it **private**, deletes it → `{ videoId, url, quota }` |

Connect and the login cookie:

- Redirect URI = `http://<Host of the Connect request>/oauth/google/callback` (`127.0.0.1:<port>` or `localhost:<port>`, both on the Host allow-list). Same host as the page, so the login cookie applies after the return.
- The session cookie is `SameSite=Strict`, so it is **not** sent when Google sends the browser back (a cross-site navigation). The callback is the one non-login route outside `/login` and `/setup`: it is authenticated by the `state` instead — 32 random bytes, made by a logged-in **Connect** call (Origin-checked POST), kept in the server's memory with the profile, the PKCE verifier and the redirect URI, valid 10 min, deleted on first use (also on error). Unknown, used or expired state → 400 page, nothing saved, no Google call.
- The callback exchanges the code (with `code_verifier`), checks that both scopes were granted, calls `channels.list mine=true`, saves `refresh_token`, `channel_id`, `channel_title`, `uploads_playlist` in `secrets.json`, writes `youtube.channel` into `profile.yaml`, logs "YouTube connected: <title> (<id>)".
- Then it answers a small page (CSP as everywhere, no script) with `<meta http-equiv="refresh" content="3;url=/#/accounts">` and a link. That navigation starts on our own origin, so the cookie is sent. Errors show the reason and the link only. The Host check stays on the callback; the Origin check applies to non-GET requests as before.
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

Two Meta setups give a token this app can use. New Meta apps offer only the first (seen in the App Dashboard, Dec 2026); the second keeps working for apps that have it (§18).

| Setup (dashboard name) | Token | Host | Permissions | `kind` |
|---|---|---|---|---|
| **API setup with Unified login** | Business Integration System User access token (dashboard: "System-user access token (SUAT)"), starts `EAA` | `graph.facebook.com` | `instagram_basic`, `instagram_content_publish` | `unified` |
| API setup with Instagram login (older apps) | Instagram User token, starts `IG` | `graph.instagram.com` | `instagram_business_basic`, `instagram_business_content_publish` | `instagram` |

Both hosts take the same paths, version `v27.0`, the Instagram account ID in the path, and the same error format, so the adapter (§9, §9.1) is one code path; only the base URL differs (`GRAPH_HOSTS` in `platforms/graph.ts`, chosen by `kind`).

Unified login, one time per Meta app:

1. Each Instagram account → Business or Creator (Instagram app → Settings → Account type).
2. Business portfolio at business.facebook.com. Meta shows **API setup with Unified login** only for apps owned by a portfolio.
3. Meta app: developers.facebook.com → Create app → use case **Manage messaging & content on Instagram** → owned by that portfolio. The app stays in Development mode.
4. Use cases → Customize → **API setup with Unified login** → **Create new configuration** → Edit permissions: `instagram_basic`, `instagram_content_publish` and any Meta marks required (the get-started page lists `instagram_manage_messages` as required); remove the rest → token expiry: the longest (Never is the default for system-user tokens) → Use this configuration → Redirect URL: any https address (Meta requires one; this app does not use the login button) → Save.
5. **Generate access tokens** → **Add account** → the Instagram account becomes an **Instagram Tester** → accept on instagram.com: Settings → Website permissions → Apps and websites → Tester Invites. People with a role on the app need no App Review (Standard Access).
6. **Generate token** → log in → copy (Meta shows it once) → **Accounts** → paste → **Save token** → **Test connection**.

**Save token** (`PUT /api/profiles/<id>/instagram/token`, body `{ token, account? }`; `igDetect` in `platforms/igAccount.ts`):

- Kind: a token starting with `IG` goes to graph.instagram.com first, any other to graph.facebook.com first. When that host refuses the token (code 190 or 102), the other host is tried; both refuse → the first host's error (400 `igAuth`). Network, 5xx and rate errors do not fall back (502 `instagram`).
- graph.facebook.com: `GET /me?fields=client_business_id` (`/me` is the system user; code 100 "nonexisting field" = a Facebook user or Page token → 400 `igKind`) → `GET /me/assigned_instagram_accounts?fields=id,username` (pages followed by the `after` cursor, max 10). No account → 400 `igNoAccount`. One → saved. Several and no `account` → answer `{ pick: [{ id, username }] }`, nothing saved; Accounts shows a select (current account preselected) and sends the same token again with `account`; an ID not in the list → 400 `igAccount`.
- graph.instagram.com: `GET /me?fields=user_id,username`; `user_id` is the account ID.
- Saved in `data/secrets.json`: token, `kind`, `host`, `user_id` (= Instagram account ID), `username`, `client_business_id` (unified only), `saved_at`; `instagram.account` in `profile.yaml`. The token never goes back to the browser: the pick list carries IDs and usernames only, and the page keeps the pasted token in its input.
- Tunnel `named`: **Connect** button (login button flow). Not built yet: the button is shown disabled. For Unified login it would need the app secret (code exchange), which this app does not store.
- **Disconnect** removes the token. `instagram.account` stays in `profile.yaml`; the Instagram queue shows "no token" until a token is pasted again.

Expiry and refresh:

- `instagram`: tokens last 60 days. `refresh-tokens` (daily) refreshes every token saved or refreshed ≥ 24 h ago (Meta refuses younger ones) and stores the new expiry. **Accounts** shows "about 60 days from <saved date>" for a pasted token, the exact date after the first refresh.
- `unified`: the expiry is chosen in the configuration (system-user tokens default to never). `refresh-tokens` skips these tokens (line "token refresh skipped: Unified login token (expiry set in your Meta configuration)", no event, no call): Meta's token management API needs `appsecret_proof` and `debug_token` needs an app token, both from the app secret, which this app does not store. **Accounts** shows "set in your Meta configuration". When the token ends (expiry, app removed from the portfolio, account moved to another portfolio), Meta answers 190 → auth hold (§9 step 9) → generate and paste a new token.
- **Accounts** shows username, account ID, setup and host, business portfolio ID (unified), the last 4 token characters and the expiry.
- **Test connection** (= **Check**): `content_publishing_limit` on the token's host succeeds; shows posts used / allowed in 24 h.

`data/secrets.json`:

```json
{ "version": 1, "profiles": {
  "cooking": { "instagram": {
    "token": "EAA…", "kind": "unified", "host": "graph.facebook.com", "user_id": "17841400000000000", "username": "cook",
    "client_business_id": "…", "saved_at": "2026-12-16T10:00:00.000Z", "expires_at": null } },
  "travel": { "instagram": {
    "token": "IGAA…", "kind": "instagram", "host": "graph.instagram.com", "user_id": "17841400000000001", "username": "trips",
    "saved_at": "2026-12-15T10:00:00.000Z", "expires_at": null } } } }
```

- No `kind` (files written before Unified login support) = `instagram`. Requests use the host of `kind`; `host` is for people reading the file.
- Written to a temp file (mode 0600 where the OS supports it) and renamed. Then on Windows: `icacls <file> /inheritance:r /grant:r <USERDOMAIN>\<USERNAME>:F` (no shell). Result: the user has full access, nothing is inherited. When the writing process runs elevated (e.g. a CI runner), the file also keeps `SYSTEM` and `BUILTIN\Administrators` with full access from the token's default DACL; both can read any file anyway, and the tasks run non-elevated (`tests/secrets.test.ts` checks by SID: current user F; S-1-5-18 and S-1-5-32-544 allowed; any other principal fails). If it fails: a `warn` event "secrets.json: could not limit access to your Windows user (icacls: …)" and the write still counts.
- `invalid_since`: set on a token/permission error (§9 step 9); the Instagram queue is skipped until it is cleared.
- Never sent to the browser. Tokens are removed (`[token]`) from every error text, event row, console line and post `error` (`src/config/redact.ts`): every saved token, plus `EAA…`, `IGAA…`, `IGQV…` forms anywhere in a text, `access_token=` / `input_token=` and `Bearer …`.
- Graph calls on both hosts send the token in `Authorization: Bearer`, never in a URL, except `refresh_access_token` (graph.instagram.com only), which takes it as the `access_token` query parameter (only form in Meta's reference).

### 14.2 YouTube

1. Google Cloud project → enable **YouTube Data API v3**.
2. OAuth consent screen: External, status **In production** (in Testing, refresh tokens expire after 7 days).
   Scopes: `youtube.upload`, `youtube.readonly`. At connect, Google shows "unverified app" → Advanced → continue.
3. OAuth client type: **Desktop app** (Google Auth Platform → Clients → Create client). Paste client ID + client secret into **Setup** (or Accounts). Redirect: `http://127.0.0.1:<port>/oauth/google/callback` (loopback; no tunnel needed).
4. Privacy policy: the release includes `privacy-template.md` (YouTube API Services and Google API Services User Data Policy wording, §18). Fill in app name, your name, email, date; publish it on a public page you control — GitHub Pages suggested, since its domain can be verified as an authorized domain (§18) — and paste the URL into Google Auth Platform → Branding.
5. **Check**: `channels.list` (`mine=true`, 1 unit) returns the channel.
6. **YouTube API audit — optional.** Only to raise quota above the default 100 uploads/day. Since 2 Nov 2026 uploads from unverified projects are no longer restricted to private ([revision history, 2 Nov 2026](https://developers.google.com/youtube/v3/revision_history)), so YouTube posts right after **Connect**. The app has no audit switch; an old `youtube.audit_approved` key in `settings.yaml` is ignored.
   - For more quota: submit the "YouTube API Services — Audit and Quota Extension" form (screen recording of Connect + **Test upload (private)**, privacy policy URL). Ask for `uploads_per_day` / `quota_per_day` to match, then raise the same keys in `settings.yaml`. Since June 2026 `videos.insert` has its own bucket (default 100 uploads/day per project); everything else shares 10,000 units/day. With a thumbnail each upload also uses 50 units: 100 uploads × 52 = 5,200 units, so at the defaults the uploads bucket is the limit.
7. Connect per profile (§12 "Connect and the login cookie"). Access tokens (1 h) live in memory only, one per refresh token per process. Refresh tokens: 7 days while the consent screen is in **Testing** (external user type), else until revoked or unused for 6 months; 100 per Google account per client (the oldest is dropped silently).

`secrets.json` YouTube parts:

```json
{ "version": 1, "google": { "client_id": "….apps.googleusercontent.com", "client_secret": "…", "saved_at": "…" },
  "profiles": { "cooking": { "youtube": {
    "refresh_token": "…", "channel_id": "UC…", "channel_title": "…", "uploads_playlist": "UU…", "saved_at": "…", "invalid_since": null } } } }
```

- The client secret and every refresh/access token are on the redact list; `redact.ts` also masks `ya29.…`, `1//…`, `refresh_token=`, `client_secret=`, `code=` and JSON `"access_token": "…"` forms.
- Google base URLs (`platforms/google.ts`) can be replaced only by a constructor option (`googleBase`), used by tests. No setting or env var.

### 14.3 Setup page

`#/setup` (`client/screens/setup.ts`). No server code of its own: it reads `GET /api/profiles`, `/api/accounts/instagram`, `/api/youtube`, `/api/version` and embeds the Accounts parts (Instagram token block per profile, Google client card, YouTube block per profile), so Save, Connect, Test and Disconnect are the same calls as on Accounts. Steps are rendered part by part between the arrows, each part isolated in the page direction (`stepsEl` in `client/bidi.ts`; a plain he/ar string would reverse adjacent English UI names). The Accounts token hint uses the same helper.

| # | Item | Links | Field | Done when | Check |
|---|---|---|---|---|---|
| Start 1 | Create a profile | Settings page | — | ≥ 1 profile | reload |
| IG 1 | Professional account | help.instagram.com/502981923235522 | — | a saved token works (else "not checked") | Test connection of every saved token |
| IG 2 | Business portfolio | business.facebook.com | — | same | same |
| IG 3 | Meta app (Create app → use case Manage messaging & content on Instagram → business portfolio) | developers.facebook.com/apps | — | same | same |
| IG 4 | Configuration (Use cases → Customize → API setup with Unified login → Create new configuration: `instagram_basic`, `instagram_content_publish` + required; expiry Never; any https Redirect URL) | developers.facebook.com/apps | — | same | same |
| IG 5 | Instagram tester (Generate access tokens → Add account; accept at instagram.com Settings → Website permissions → Apps and websites → Tester Invites) | developers.facebook.com/apps, instagram.com/accounts/manage_access | — | same | same |
| IG 6 | Token per profile (Generate token → paste → Save token; several accounts → pick one). Note: an older app's Instagram login token works too | developers.facebook.com/apps | token per profile (+ account select) | every profile has a token | reload |
| IG 7 | Check Instagram | — | — | every saved token works | Test connection of every saved token |
| YT 1 | Project + YouTube Data API v3 enabled | projectcreate, API library | — | a connected channel works | `channels.list` per connected profile |
| YT 2 | Privacy policy (`privacy-template.md`, published e.g. on GitHub Pages) | template on GitHub, pages.github.com | — | never checkable here: "not checked" | none |
| YT 3 | Consent screen: Branding (name, email, home page, privacy URL), Data access (2 scopes), Audience External → Publish app → In production | auth/branding, auth/scopes, auth/audience | — | a connection saved ≥ 7 days ago still works (Testing would have ended it) | `channels.list` |
| YT 4 | Desktop OAuth client | auth/clients | client ID + secret | client saved | reload |
| YT 5 | Connect per profile | — | Connect per profile | every profile connected and not marked invalid | reload |
| YT 6 | Check YouTube | — | — | every connected channel works | `channels.list` |
| YT 7 | More quota (optional) | support.google.com/youtube/contact/yt_api_form | — | "optional" | none |

## 15. Code layout

```
media-poster/              ← repo root
  README.md
  DESIGN.md
  src/
    cli.ts                serve | plan | publish | refresh-tokens | version; globalArgs.ts: --home, --path
    plan/                 README parse, defaults, validate, config write
    publish/              slots, queue, state machine, recovery
    platforms/
      platform.ts         interface below
      graph.ts            Graph client for graph.instagram.com and graph.facebook.com (host per token kind), error mapping
      instagram.ts        adapter; igMedia.ts: container params, post lookup; rupload.ts: resumable video upload
      igAccount.ts        token kind detection (/me, assigned_instagram_accounts), content_publishing_limit, refresh_access_token
      refresh.ts          refresh-tokens
      google.ts           OAuth (PKCE, code exchange, refresh), authorized calls, error mapping, channels/playlistItems
      youtube.ts          adapter: resumable upload, thumbnail, recovery, test upload
      ytQuota.ts          Pacific-day quota ledger (yt_quota)
      fake.ts             used by tests
    media/                ffprobe, fit rule, ffmpeg commands
    shared/               pure code used by Node and the browser (/shared/*.ts): limits, text rules, fit math, §5.1 rules, wizard draft
    store/                SQLite
    pub/                  /pub server, tunnel (cloudflared), ready check, back-off, start/stop on demand
    web/                  server, pages, wizard, accounts, /oauth; firstRun.ts (first-run form), versionApi.ts (§19.2), client/screens/setup.ts (§14.3)
  tests/
  scripts/
    install.ps1           §19.1, §19.2
    uninstall.ps1         §19.3
    pack.ps1              §19.4 steps 4–6 (zip + SHA256SUMS)
  privacy-template.md     §14.2
  .github/workflows/
    ci.yml                §19.4
    release.yml           §19.4
```

```ts
interface PlatformAdapter {
  start(job: Job, saveContainer: (id: string) => void): Promise<string>;  // uploading; calls saveContainer as soon as an ID exists
  poll(job: Job): Promise<'processing' | 'ready' | { error: string }>;
  publish(job: Job): Promise<{ remoteId; url; warning? }>;               // at most once per container (YouTube: §9.1 308 case)
  recover(job: Job): Promise<{ kind: 'published'; remoteId; url; warning? } | { kind: 'resume'; noPostYet? } | { kind: 'restart'; reason }>;
  quotaLeft(account: string): Promise<number>;                           // posts still allowed now
  blocked?(): string | null;                                             // this account cannot post now (token marked invalid)
  limitText?(): string;                                                  // logged when quotaLeft() is 0
}
```

- `validate` is not part of it: `plan` checks every rule (§6) with the shared rules.
- `Job` = profile, group ID, platform, account, group folder, parsed config, container ID, `publish_sent_at`.
- `warning` (e.g. thumbnail not set) is logged as a `warn` event after `published` is recorded.
- `platforms/registry.ts` gives the adapter per (platform, profile) (null = no Instagram token, or no YouTube connection / Google client). `fake.ts`: injectable delays (polls before ready), errors per call, crash points, quota, a count of real publishes per group and of publish calls per container; state in memory or in a JSON file.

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
| tunnel | fake cloudflared output (URL, "Registered tunnel connection", silence), fake ready checks, local UDP DNS server → ready / "tunnel did not start"; tunnel hold + back-off over runs, Post now during it |
| resumable upload | fake rupload on the fake graph.facebook.com: one request, cut mid-way (resume from `bytes_transferred`), crash after the container ID with 0 or some bytes held, no `video_status` → restart; one publish each |

Before go-live: **Test connection** per account; `publish --dry-run`.

## 17. Build order

1. `store`, `plan`, `media/fit` + tests. No network.
2. UI: login, Library, wizard, Settings, Accounts (no connect yet).
3. `publish` with `fake.ts` + recovery tests.
4. Instagram: connect, `/pub`, adapter. Later (16 Dec 2026): Unified login tokens on graph.facebook.com next to Instagram login tokens (§14.1); tested against local fakes of both hosts only.
5. YouTube: connect, adapter, test channel (private uploads). Done; tested against a local fake Google only.
6. Setup page (§14), `install.ps1`, `uninstall.ps1`, CI + release workflows (§19). Test the install in a second, clean Windows user account on this PC. Built: Setup page, first-run page, version check, privacy template, pack/install/uninstall scripts, workflows; tested with dry runs and temp-root installs only. The real install in a second account is still to do.
7. Optional: YouTube audit, only for more quota than the default (§14.2 item 6).
8. Deploy (does not wait for step 7).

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
- [x] Story and reel video specs (checked 16 Dec 2026, [IG User media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media)): story video MOV/MP4, moov atom at the front, H.264 or HEVC, progressive, closed GOP, 4:2:0, 23–60 fps, max 1920 columns, aspect 0.1:1 to 10:1 (9:16 recommended), VBR ≤ 25 Mbps, AAC ≤ 48 kHz mono/stereo 128 kbps, **3 s to 60 s**, ≤ 100 MB. Reels: same codecs, aspect 0.01:1 to 10:1, 3 s to 15 min, ≤ 300 MB. So `image_video_seconds` is limited to 3–60; the §10.1 output (1080×1920, 30 fps, H.264 yuv420p, x264 default closed GOP, AAC 48 kHz stereo 128k, `+faststart`) fits. The fake graph does not check these; first live post of an image story with the converted file worked on 16 Dec 2026 (owner's manual test, 6 s).

Checked in step 5 (15 Dec 2026), from Google's docs:

- [x] Resumable upload ([guide](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)): `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=…` with `Authorization`, `Content-Type: application/json; charset=UTF-8`, `X-Upload-Content-Length`, `X-Upload-Content-Type` (`video/*` or `application/octet-stream`), body = video resource → `200` + `Location` = session URI.
- [x] Chunks: `PUT <session URI>`, `Content-Range: bytes FIRST-LAST/TOTAL`; every chunk but the last a multiple of 256 KB. `308` = incomplete, `Range: bytes=0-N` = bytes held (none → no header); next byte N+1. Overlapping or skipped bytes break the upload. Final answer `201` + video resource.
- [x] Status query: empty `PUT`, `Content-Range: bytes */SIZE` → `308` (+ `Range`) while incomplete; a finished upload answers like its original completion answer. Retry 500/502/503/504 and lost connections with backoff; other 4xx/5xx are permanent.
- [x] Session URIs have a "finite lifetime" (no number given); an expired one answers `404`. `410` is not mentioned (handled like 404).
- [ ] Not stated: that no video exists before the final byte. Stated: `308` = "upload incomplete", and the video ID comes only in the completion answer. The design does not depend on it (§9.1: one session ⇒ at most one video).
- [ ] The guide also says all chunks but the last are the same size. Here they are (the final chunk starts at a multiple of the chunk size), except after a resume from a server offset that is not a multiple of the chunk size: then one chunk is shorter (still a multiple of 256 KiB). First live test.
- [x] Quota ([costs](https://developers.google.com/youtube/v3/determine_quota_cost), [revision history](https://developers.google.com/youtube/v3/revision_history)): since **1 Jun 2026** `videos.insert` and `search.list` have their own buckets; `videos.insert` costs 1 per call, default **100 per day** per project. All other methods share 10,000 units/day: `thumbnails.set` 50, `channels.list` 1, `playlistItems.list` 1. Reset at midnight Pacific Time. (Before: 1,600 units per upload, cut to ~100 on 4 Dec 2025.)
- [ ] Not stated: whether the resumable status query and chunk PUTs cost quota. Counted as free here.
- [x] Scopes: `youtube.upload` covers `videos.insert` and `thumbnails.set` ([videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert), [thumbnails.set](https://developers.google.com/youtube/v3/docs/thumbnails/set)); `youtube.readonly` for `channels.list mine=true` and `playlistItems.list`. Omitted `privacyStatus` defaults to public; max file 256 GiB.
- [x] Unaudited projects: since **2 Nov 2026** uploads from unverified projects are no longer restricted to private (revision history). The audit is still needed for more than the default quota. The app has no audit gate (§14.2 item 6).
- [x] `thumbnails.set`: `POST https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=…` (media upload), `image/jpeg` or `image/png`, ≤ 50 MiB (2 MiB for Movies). Errors ([errors](https://developers.google.com/youtube/v3/docs/errors)): 403 `forbidden` "the user can't upload custom thumbnails", 429 `uploadRateLimitExceeded`, 404 `videoNotFound`. Custom thumbnails need a verified account ([YouTube Help](https://support.google.com/youtube/answer/72431)). Shorts: custom thumbnails allowed since 3 Nov 2026 only after processing succeeds; this app sets thumbnails for type `video` only (§5).
- [x] videos.insert errors: 400 `uploadLimitExceeded` (channel daily limit, not project quota), 403 `forbidden`, 400 `invalidTitle`/`invalidDescription`/`invalidTags`/`invalidCategoryId`; core: 403 `quotaExceeded`, 403 `rateLimitExceeded`, 401 `authError`.
- [x] Desktop app OAuth ([native apps](https://developers.google.com/identity/protocols/oauth2/native-app), [YouTube installed apps](https://developers.google.com/youtube/v3/guides/auth/installed-apps)): loopback `http://127.0.0.1:<port>` or `http://[::1]:<port>`, any free port; `localhost` possible but "may cause issues with client firewalls"; loopback still supported for Desktop app clients (retired for iOS/Android/Chrome). Auth endpoint `https://accounts.google.com/o/oauth2/v2/auth`, token endpoint `https://oauth2.googleapis.com/token`. PKCE: S256, verifier 43–128 chars. `client_secret` optional for Desktop clients (sent anyway). Refresh tokens are "always returned for installed applications"; we also send `access_type=offline` and `prompt=consent`. `invalid_grant` on refresh = expired or revoked → Connect again.
- [ ] Not stated for loopback: whether a path (`/oauth/google/callback`) is accepted. First live test; if Google refuses it, use the root path with the same state rule.
- [x] Refresh token expiry ([OAuth 2.0 overview](https://developers.google.com/identity/protocols/oauth2)): external + **Testing** → 7 days; otherwise until revoked, unused 6 months, or past 100 tokens per account per client.
- [x] Shorts ([YouTube Help](https://support.google.com/youtube/answer/15424877)): square or vertical, up to 3 minutes (uploads after 15 Oct 2024). No API field.
- [ ] Meta accepts `image_url` / `video_url` on `*.trycloudflare.com` addresses (docs: the URL must be public; Meta fetches it with cURL). First live test. Since 16 Dec 2026 the tunnel counts as ready only when trycloudflare.com's authoritative server has the A record (§9.2), so Meta can resolve it.
- [ ] Meta dashboard **Generate token** (Instagram Login, tester account; older apps only) returns a long-lived 60-day token that `refresh_access_token` can refresh. First live test.
Checked in step 6 (16 Dec 2026):

- [x] `conhost.exe --headless "<node.exe>" …` on this PC (Windows 11, build 26300): the node child runs, neither conhost nor node has a window (`MainWindowHandle` 0), conhost lives as long as the child (so IgnoreNew works). conhost's exit code is **always 0**, also when node exits 7: Task Scheduler's "last run result" and restart-on-failure cannot see a node crash. Not tried on Windows 10. (The budget site uses a `.vbs` file; VBScript is being removed from Windows, so the shared installer does not use it.)
- [x] Windows PowerShell 5.1 started by a non-PowerShell child of PowerShell 7 (node from pwsh, the CI `pwsh` step shell) inherits 7's `PSModulePath` and loads 7's `Microsoft.PowerShell.Utility`: `Get-FileHash` is "not recognized". (pwsh 7 itself fixes the path when it starts `powershell.exe` directly.) `install.ps1`, `uninstall.ps1` and `pack.ps1` rebuild `PSModulePath` for their own process on 5.x (user `WindowsPowerShell\Modules` + machine value + `$PSHOME\Modules`, no PowerShell 7 dirs), drop 7's `Microsoft.PowerShell.*` modules already loaded, and restore the old value at the end (matters under `iex`). Hashes use .NET `SHA256`, not `Get-FileHash`.
- [x] conhost rebuilds the child's command line (quotes around paths without spaces are dropped), so the update's process match looks for `<app>\` without quotes.
- [x] Task XML: the 4 generated definitions load into `Schedule.Service` `NewTask(0).XmlText` (in memory, never registered): repetition interval PT5M/PT10M with empty duration (= no end), IgnoreNew, battery flags off, PT0S for serve. Registering as a non-admin user, the logon trigger and wake timers: real install test.
- [x] Privacy policy content: YouTube API Services Developer Policies III.A.2 ([policies](https://developers.google.com/youtube/terms/developer-policies)): say the client uses YouTube API Services, link the Google Privacy Policy (http://www.google.com/policies/privacy), explain what data is accessed/stored/shared, the revoke link https://security.google.com/settings/security/permissions, a contact; link the YouTube Terms (https://www.youtube.com/t/terms); delete API data within 30 days after a revoke. Google API Services User Data Policy ([policy](https://developers.google.com/terms/api-services-user-data-policy), updated 15 Feb 2024): privacy policy must fully document data use; Limited Use applies to sensitive/restricted scopes. Sample disclosure from the OAuth verification FAQ ([FAQ](https://support.google.com/cloud/answer/13463817)): "{App}'s use and transfer to any other app of information received from Google APIs will adhere to Google API Services User Data Policy, including the Limited Use requirements." All in `privacy-template.md`.
- [x] Unverified apps with sensitive scopes: 100 new users per project, for the project's lifetime (same FAQ). One owner = far below.
- [ ] Not stated: whether `youtube.upload` / `youtube.readonly` count as sensitive (they show as such in the console; check at the real setup).
- [ ] **Publish app (In production) may be blocked.** Two Google developer forum threads (Oct 2026, [1](https://discuss.google.dev/t/private-use-desktop-oauth-app-cannot-leave-testing-publish-app-disabled/406968), [2](https://discuss.google.dev/t/publish-app-disabled-for-a-personal-use-desktop-oauth-app-despite-saved-valid-branding-settings/406258)) report "Publish app" disabled for personal Desktop clients until Branding is "complete", no answer yet. Likely needs home page + privacy policy URL + an authorized domain the owner can verify (GitHub Pages `<user>.github.io` can be verified in Search Console; Google Sites cannot). In Testing, refresh tokens end after 7 days, so this decides whether YouTube runs unattended. Setup YT 3 shows done only when a connection still works after 7 days.
- [x] Meta app creation, Instagram login (new apps no longer get this setup; see the Unified login block below) ([doc](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/create-a-meta-app-with-instagram)): Create App → use case Other → type Business → name + email; Instagram → Set up adds "API setup with Instagram login"; accounts are managed under App Roles → Roles. Tester invite accepted at instagram.com/accounts/manage_access (third-party guides; not on Meta's page).
- [x] GitHub runner `windows-latest` = Windows Server 2025 image ([readme](https://github.com/actions/runner-images/blob/main/images/windows/Windows2025-Readme.md), image 20261207): no ffmpeg, Node 22.23, Chocolatey 2.7, gh 2.106, PowerShell 7.6. ffmpeg via Chocolatey `ffmpeg` 9.1.0 ([package](https://community.chocolatey.org/packages/ffmpeg), gyan.dev essentials build). `actions/checkout@v6`, `actions/setup-node@v6` (current majors).
- [x] `GET https://api.github.com/repos/sapir12/media-poster/releases/latest` answers 404 while there is no release (seen from the temp install).
- [ ] winget IDs `OpenJS.NodeJS.LTS`, `Gyan.FFmpeg`, `Cloudflare.cloudflared`: which ask for admin (Node and cloudflared are MSI, likely per-machine). `OpenJS.NodeJS.LTS` is Node 24 now: `--experimental-strip-types` there is accepted (type stripping is on by default); not tried. Real install test.
- [ ] Does Task Scheduler pass a `PATH` changed by winget to tasks before the next logon? Not needed any more (`--path`), not tested.
- [ ] Console URL `console.cloud.google.com/auth/scopes` (Data access page) not confirmed; the other Google Auth Platform URLs are from Google's help pages.

Checked 16 Dec 2026 (Instagram API with Unified login; overview and authentication pages marked updated 13 Oct 2026, get started 27 Oct 2026):

- [x] New Meta apps (App Dashboard, Dec 2026) offer **API setup with Unified login** and Facebook login, no longer **API setup with Instagram login**. The [overview](https://developers.facebook.com/documentation/instagram-platform/overview) lists Unified login for "new integrations" and Instagram login for "existing Instagram Login integrations"; the [migration page](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/migration) announces no retirement date for existing setups. So both kinds are supported (§14.1).
- [x] Unified login ([overview](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login), [eligibility](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/eligibility-and-troubleshooting)): host `graph.facebook.com`; token "Business Integration System User Access Token" (dashboard: "System-user access token (SUAT)"); the app must be owned by a business portfolio (without one the **API setup with Unified login** tab does not appear); no Facebook Page needed.
- [x] Dashboard steps ([get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)): app with use case "Manage messaging & content on Instagram", owned by a business portfolio; Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login; **Create new configuration** (default permissions `instagram_basic`, `instagram_manage_messages` (both marked required), `instagram_manage_comments`, `instagram_content_publish`, `ads_management`, `ads_read`; **Edit permissions** changes them); **Use this configuration**; Redirect URL (HTTPS) → Save; **Generate access tokens** (Development mode) → **Add account** → Instagram Tester invite → accept on Instagram web: Settings > Website permissions > Apps and websites > Tester Invites → **Generate token**, shown once. Test users are not supported; an Instagram professional account is.
- [x] `GET /v27.0/me?fields=client_business_id` → `{ client_business_id, id }`; with this token `/me` is the system user. `GET /v27.0/me/assigned_instagram_accounts?fields=id,username` (needs `instagram_basic`) → `data[]` of `{ id, username }` + `paging.cursors`; each `id` is the account ID for request paths; one token covers every shared account ([get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), [authentication](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)).
- [x] Permissions for publishing with Unified login: `instagram_basic`, `instagram_content_publish` ([content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [IG Container](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-container), [content_publishing_limit](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit)). `instagram_business_*` map to `instagram_*` ([permissions](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions)); saving the configuration gives Standard Access for people with a role on the app.
- [x] Same publishing endpoints on `graph.facebook.com`, `v27.0` ([IG User media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media), [media_publish](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media_publish), [stories](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/stories), [IG Container](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-container)): `POST /{ig-id}/media` (`image_url` JPEG ≤ 8 MB, `video_url`, `media_type` `REELS` | `STORIES` | `CAROUSEL`, `is_carousel_item`, `children` ≤ 20, `caption` not on carousel children, `share_to_feed`, `thumb_offset`); `POST /{ig-id}/media_publish` with `creation_id` → `id`; container `status_code` `IN_PROGRESS` | `FINISHED` | `PUBLISHED` | `ERROR` | `EXPIRED` (24 h), `status` = error subcode; `/{ig-id}/media` does not list stories → `/{ig-id}/stories`; `content_publishing_limit` → `quota_usage`, `config.quota_total` (50), `quota_duration` 86400. The content publishing page shows `Authorization: Bearer <ACCESS_TOKEN>` for `https://<HOST_URL>/<LATEST_API_VERSION>/<IG_ID>/media`; the reference pages show the `access_token` parameter. We use the header on both hosts.
- [x] Expiry ([Facebook Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business), [authentication](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)): chosen in the configuration, shown in its preview; system-user tokens "default to never expire". The token management API (`POST /<client_business_id>/system_user_access_tokens`, optional `set_token_expires_in_60_days`) needs `appsecret_proof` and `business_management` → not used. [`debug_token`](https://developers.facebook.com/docs/graph-api/reference/debug_token) needs an app token or an app developer's user token → the expiry cannot be read with the token alone; Accounts says "set in your Meta configuration". A token stops working when the client removes the app from the portfolio or moves the account to another portfolio; Meta: stop retrying and connect again (= our auth hold, §9 step 9).
- [x] Error codes ([Graph API error handling](https://developers.facebook.com/docs/graph-api/guides/error-handling)): 190 and 102 (API session) → get a new token; 3 (API method) → capability or permission; 10 and 200–299 → permission; 4, 17, 341 → throttling; 368 → temporarily blocked, wait. Added to the mapping for both hosts: 102 (token), 3 (permission), 341 and 368 (rate). The [Instagram error codes](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes) page lists nothing specific to system-user tokens; [eligibility](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/eligibility-and-troubleshooting) lists `(#10)` "instagram account type is not business or creator" (already `auth`).
- [ ] Not stated: which error `graph.facebook.com` gives for an Instagram User token, and `graph.instagram.com` for a system-user token. Assumed 190 ("Cannot parse access token"); kind detection falls back only on 190/102 and tries `IG…` tokens on graph.instagram.com first. First live test.
- [ ] Not stated: whether system-user tokens need `appsecret_proof` on the content endpoints. [Secure requests](https://developers.facebook.com/docs/graph-api/guides/secure-requests) ties it to the app's **Require App Secret** switch (App settings → Advanced) and gives no default. We send none; if Meta asks for it, turn that switch off. First live test.
- [ ] Not stated: the expiry choices in the configuration (only "the configuration preview shows it"). Setup says "Never (or the longest)".
- [ ] Get started lists an HTTPS webhook endpoint as a prerequisite; this app uses no webhooks. Whether **Generate token** works without one: first live setup.
- [ ] Code 100 subcode 33 ("object does not exist or missing permissions"), likely when an account is no longer shared with the system user, stays a counted error: Meta also uses it for unknown container IDs.
- [ ] Publish limit: `content_publishing_limit` page says 50 per 24 h, the content publishing page says 100. Read at runtime either way.

Checked 16 Dec 2026 (resumable video upload to Instagram containers; the pages show no update date):

- [x] Unified login (`graph.facebook.com`): the [content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) host table lists `graph.facebook.com` + `rupload.facebook.com` "(For resumable video uploads)" for Unified login and Facebook login. Flow ([resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads), [IG User media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media)): `POST /<ig-id>/media` with `upload_type=resumable` (no `video_url`) → container ID; `POST https://rupload.facebook.com/ig-api-upload/<version>/<container-id>` (example `v27.0`) with `Authorization: OAuth <token>`, `offset` ("the first byte being upload, generally 0"), `file_size` (bytes), body = the file → `{"success":true,"message":"Upload successful."}`; failure → `debug_info` (`retriable`, `type`, `message`). Then status poll and `media_publish` as usual. Used for these media types.
- [x] Media types with `upload_type=resumable` (IG User media examples): `REELS`, `STORIES` (video), `VIDEO` with `is_carousel_item=true`. "All media_type shares the same flow to upload the video." Images: no (`image_url` only) → images always use the tunnel.
- [x] Interrupted upload ([resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads)): `GET /<container-id>?fields=id,status,status_code,video_status` → `video_status.uploading_phase` (`status`, `bytes_transferred`); the example resumes "with offset=" that number. No status call on the rupload host.
- [x] Instagram login (`graph.instagram.com`): **not confirmed**. The host table lists only `graph.instagram.com` for Instagram login, and the content publishing page says `upload_type=resumable` is "Only for apps that have implemented Facebook Login for Business". So Instagram login tokens keep `video_url` through the tunnel.
- [ ] Not stated: the value of `uploading_phase.status` once all bytes are in (we take `complete`, or `bytes_transferred` ≥ file size); whether `file_size` must be the whole file when `offset` > 0 (we send the whole size); whether the Unified login (system-user) token is accepted with `OAuth` on rupload (the docs say "the same one used in other steps"). First live test.
- [ ] `video_status` is not in the [IG Container](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-container) field list (only in the resumable uploads guide). If Meta does not return it, recovery restarts with a new container (counted).

## 19. Install and share

### 19.1 Install (any Windows 10/11 PC)

One line in PowerShell:

```powershell
irm https://github.com/sapir12/media-poster/releases/latest/download/install.ps1 | iex
```

`irm | iex` runs in Windows PowerShell 5.1 and decodes the script as ANSI, so `install.ps1` and `uninstall.ps1` are ASCII only and use no PowerShell 7 syntax (`&&`, `??`, ternary). The body runs in its own scope (`& { … }`), never calls `exit` when piped (that would close the window), and prints a red "install stopped: …" line on any error.

`install.ps1` steps:

1. Checks: Windows 10 1809 (build 17763) or later.
2. Tools: Node.js ≥ 22.13, `ffmpeg` + `ffprobe`, `cloudflared` (also found in `C:\Program Files (x86)\cloudflared`). Only missing ones are installed: `winget install --id <id> --exact --source winget --silent` for `OpenJS.NodeJS.LTS`, `Gyan.FFmpeg`, `Cloudflare.cloudflared`; winget asks for its agreements itself. winget missing (and something to install) → stop: "winget was not found … App Installer … https://apps.microsoft.com/detail/9NBLGGH4NNS1". Node present but older → stop with the upgrade command (no second Node is installed). `PATH` is reloaded from the registry after winget.
3. Downloads `SHA256SUMS` from the release (`releases/latest/download/`, or `releases/download/<tag>/`), reads the zip name from it (`media-poster-v<version>.zip`), downloads the zip, checks its SHA-256. Mismatch or no line → stop; nothing changed so far. (The hash catches a broken or mixed-up download; both files come from the same release.)
4. Unzips to `%LOCALAPPDATA%\Programs\MediaPoster\app.new`, then runs `node app.new\src\cli.ts version`; it must print the zip's version (proves the new app runs with this Node), else `app.new` is deleted and the install stops. Then (update only, §19.2) stops the app, renames `app` → `app.old`, `app.new` → `app`, deletes `app.old`. A failed rename (a file in `app` open) → stop, the old `app` stays.
5. Home `%LOCALAPPDATA%\MediaPoster`: creates `settings.yaml` if missing with `paths.data: ./data` and `paths.media: %USERPROFILE%\Videos\MediaPoster` (the first-run page shows this as the default and creates the folder). An existing `settings.yaml` is never touched.
6. Copies `uninstall.ps1` to `%LOCALAPPDATA%\Programs\MediaPoster\` (outside `app`, so it survives updates) and writes `media-poster.cmd` there: runs any command by hand, e.g. `media-poster.cmd publish --dry-run` or `media-poster.cmd serve` (shows start errors that the hidden task cannot).
7. Registers 4 Task Scheduler tasks for the current user (task XML, `Register-ScheduledTask -Xml`, no admin, `InteractiveToken` = runs while the user is logged on, also when the screen is locked):

   | Task | Trigger | Options |
   |---|---|---|
   | Media Poster - serve | at logon of this user | no time limit; restart on failure every 1 min, 3 times |
   | Media Poster - plan | every 10 min, no end | wake to run; time limit 1 h |
   | Media Poster - publish | every 5 min, no end | wake to run; time limit 2 h (= lock takeover, §11) |
   | Media Poster - refresh-tokens | daily 04:00 | time limit 1 h |

   All 4: run as soon as possible after a missed start, do not start a new instance while one runs (IgnoreNew), start and keep running on battery, priority 7. Action: `conhost.exe --headless "<node.exe>" --experimental-strip-types --disable-warning=ExperimentalWarning "<app>\src\cli.ts" --home "<home>" --path "<tool dirs>" <command>`, working folder = home (not `app`, so `app` can be renamed on update).
8. Start menu: **Media Poster** (`Media Poster.url` → `http://127.0.0.1:<port>/`) and **Uninstall Media Poster** (`.lnk` → `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<program>\uninstall.ps1"`).
9. Starts `serve` (`Start-ScheduledTask`), waits up to 30 s for `/login` to answer, opens the browser. First visit = first-run page (§12): password, media folder, language → **Setup** (§14).

The installer writes only to: `%LOCALAPPDATA%\Programs\MediaPoster`, `%LOCALAPPDATA%\MediaPoster`, the 4 tasks, the 2 shortcuts (and winget installs). The app itself creates the media folder (first run). No environment variable is set.

**No environment variable (decided in step 6).** A user variable set during install may reach Task Scheduler and Explorer only after the next logon, and a dev clone on the same account would silently pick the installed home. So the tasks pass everything on their command line: `--home <dir>` (beats `MEDIA_POSTER_HOME`, which stays for dev use) and `--path <dir;dir>` (prepended to `PATH` for ffmpeg, ffprobe, cloudflared child processes; the dirs where the installer found the tools). The full `node.exe` path is the one found at install time. Re-run the install line after moving Node or a winget upgrade of ffmpeg changes its folder.

`cli.ts [--home <dir>] [--path <dir;dir>] <command>`: global options come before the command; `--home` must be a full path. `cli.ts version` prints the app version.

**Test options** (parameters when run as a file; environment variables when piped, since `iex` passes no parameters; a parameter wins):

| Parameter | Variable | Does |
|---|---|---|
| `-ZipPath <zip>` | `MEDIA_POSTER_ZIP` | install a local zip; `SHA256SUMS` must be next to it |
| `-Version <tag>` | `MEDIA_POSTER_VERSION` | that release instead of the latest |
| `-InstallRoot <dir>` | `MEDIA_POSTER_INSTALL_ROOT` | `<dir>` instead of `%LOCALAPPDATA%` (media default `<dir>\Videos\MediaPoster`); refused without `-NoTasks -NoShortcuts`, except in a dry run |
| `-DryRun` | `MEDIA_POSTER_DRY_RUN=1` | print every action (and the task XML), change nothing; without a zip it stops after naming the download |
| `-NoTasks` | `MEDIA_POSTER_NO_TASKS=1` | no tasks; `serve` is started directly (hidden) unless `-NoStart` |
| `-NoShortcuts` | `MEDIA_POSTER_NO_SHORTCUTS=1` | no Start menu shortcuts |
| `-NoWinget` | `MEDIA_POSTER_NO_WINGET=1` | never run winget; missing tools are listed |
| `-NoStart` | `MEDIA_POSTER_NO_START=1` | do not start `serve` or open the browser |

Local test from a checkout: `scripts\pack.ps1 -OutDir dist`, then `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1 -ZipPath dist\media-poster-v<version>.zip …`. `tests/scripts.test.ts` runs the dry runs (as a file and as `iex`) and loads the 4 task XMLs into an in-memory task definition; it never registers a task.

### 19.2 Update

- Run the same line again. Steps 1–4 as above; before the swap the installer stops every `node.exe` and `conhost.exe` whose command line contains `<program>\app\` (`serve`, and a running `plan`/`publish`: a stopped `publish` recovers like a crash, §9). No other process is touched. After the swap: tasks re-registered (`-Force`, new node path), `serve` started again.
- Only `app\` is replaced. `settings.yaml`, `data\` (database, tokens), media stay.
- SQLite schema changes: migrations run at the start of every command (`PRAGMA user_version`).
- The UI shows "Version X available" (link to the release) in the top bar: `GET /api/version` → `{ current, latest, newer, url }`. The server asks `https://api.github.com/repos/sapir12/media-poster/releases/latest` at most once a day (`data/version-check.json`; 404 = no release yet, cached too). Offline, timeout (5 s), rate limit, 5xx → no line, no error, old cache kept, next try after 1 h.

### 19.3 Uninstall

`uninstall.ps1` (Start menu shortcut; also `-InstallRoot`, `-DryRun`, `-NoTasks`, `-NoShortcuts`, `-KeepData`, `-DeleteHome`, `-DeleteMedia`):

1. Finds the root from its own folder (`<base>\Programs\MediaPoster\uninstall.ps1`), else `%LOCALAPPDATA%`.
2. Stops the app processes (same rule as §19.2).
3. Removes the 4 tasks, only if their action points into this `app` folder (a task with the same name that runs something else is left, with a warning).
4. Removes the 2 shortcuts and the program folder.
5. Asks "Delete <home> (settings, database, tokens)?" and "Delete the media folder <media>?" — default No for both. Deleted folders go to the Recycle Bin. The media folder comes from `settings.yaml` `paths.media`; inside home it goes with home (one question); a drive root or a main user folder (profile, Videos, Documents, Desktop, AppData) is never offered.

### 19.4 Release (owner)

```powershell
git tag v1.0.0
```
```powershell
git push origin v1.0.0
```

`.github/workflows/release.yml` — on tag `v*`, runner `windows-latest`:

1. Checkout (`actions/checkout@v6`); Node 22 (`actions/setup-node@v6`).
2. Tag must equal `v` + `package.json` version, else fail.
3. ffmpeg: `choco install ffmpeg --version=9.1.0` (the runner image has none; pinned). `npm ci` → `npm test` → `npm run check`. Any failure → no release.
4. `scripts/pack.ps1`: `npm ci --omit=dev` in a staging folder (the checkout keeps its dev dependencies).
5. Zip `src/`, `node_modules/`, `package.json`, `scripts/` → `media-poster-<tag>.zip` (.NET `ZipFile`, `/` in entry names).
6. Write `SHA256SUMS` (`<sha256>  <zip name>`, LF).
7. `gh release create <tag>` with: the zip, `SHA256SUMS`, `install.ps1`, `uninstall.ps1`, `privacy-template.md`.

Steps 4–6 are one script, so a local build (`scripts\pack.ps1`) makes the same files. Not byte-identical: Windows PowerShell 5.1 and PowerShell 7 compress differently, and file times differ.

`.github/workflows/ci.yml` — on every push and pull request: steps 1 and 3.

The repo must be public, so `install.ps1` and the zip download without a GitHub login.

### 19.5 Paths

| What | Dev (repo clone) | Installed |
|---|---|---|
| Program | repo root | `%LOCALAPPDATA%\Programs\MediaPoster\app` |
| Home: `settings.yaml`, `data/` | `--home`, else `MEDIA_POSTER_HOME`, else the repo root | `%LOCALAPPDATA%\MediaPoster` (passed as `--home`) |
| Media | `media/` in the repo root | `%USERPROFILE%\Videos\MediaPoster` (chosen on first run) |
| By hand | `npm run <command>` | `%LOCALAPPDATA%\Programs\MediaPoster\media-poster.cmd <command>` |
