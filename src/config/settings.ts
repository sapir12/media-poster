import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { obj, str, num, int, bool, oneOf, Invalid } from './fields.ts';
import { IMAGE_VIDEO_DEFAULT_S, IMAGE_VIDEO_MAX_S, IMAGE_VIDEO_MIN_S } from '../shared/limits.ts';

export const LANGUAGES = ['he', 'ar', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
export const TUNNEL_MODES = ['quick', 'named'] as const;

export interface Settings {
  paths: { data: string; media: string };
  port: number;
  pub_port: number;
  // ready_timeout_s: quick mode, seconds from the start of cloudflared until the tunnel must be ready.
  tunnel: { mode: (typeof TUNNEL_MODES)[number]; domain: string; cloudflared: string; ready_timeout_s: number };
  language: Language;
  fit_crop_max: number;
  retries: number;
  dev: { fake_platforms: boolean };
  // Story images go out as still videos (Unified login tokens only; DESIGN §10.1), so no tunnel is needed.
  instagram: { story_images_as_video: boolean; image_video_seconds: number };
  // One Google project for all profiles (DESIGN §14.2). Counted per Pacific-time day.
  youtube: { quota_per_day: number; uploads_per_day: number };
  encode: {
    video: {
      codec: string; profile: string; pix_fmt: string; crf: number;
      maxrate: string; bufsize: string; fps_max: number; faststart: boolean;
    };
    audio: { codec: string; rate: number; bitrate: string; channels: number };
    image: { format: 'jpeg'; quality: number; max_width: number };
  };
}

export interface LoadedSettings {
  settings: Settings;
  bytes: Buffer;
}

export function parseSettings(text: string, home: string): Settings {
  const root = obj(parse(text), '');
  const paths = obj(root.paths, 'paths');
  const encode = obj(root.encode, 'encode');
  const v = obj(encode.video, 'encode.video');
  const a = obj(encode.audio, 'encode.audio');
  const i = obj(encode.image, 'encode.image');
  const tunnel = obj(root.tunnel, 'tunnel');
  const dev = obj(root.dev, 'dev');
  const yt = obj(root.youtube, 'youtube');
  const ig = obj(root.instagram, 'instagram');
  return {
    paths: {
      data: resolve(home, str(paths, 'data', 'paths', './data')),
      media: resolve(home, str(paths, 'media', 'paths', './media')),
    },
    port: int(root, 'port', '', 8420, 1, 65535),
    pub_port: int(root, 'pub_port', '', 8421, 1, 65535),
    tunnel: {
      mode: oneOf(tunnel, 'mode', 'tunnel', TUNNEL_MODES, 'quick'),
      domain: str(tunnel, 'domain', 'tunnel', ''),
      cloudflared: str(tunnel, 'cloudflared', 'tunnel', ''),
      ready_timeout_s: int(tunnel, 'ready_timeout_s', 'tunnel', 90, 10, 600),
    },
    language: oneOf(root, 'language', '', LANGUAGES, 'en'),
    fit_crop_max: num(root, 'fit_crop_max', '', 0.2, 0, 1),
    retries: int(root, 'retries', '', 3, 1, 100),
    dev: { fake_platforms: bool(dev, 'fake_platforms', 'dev', false) },
    instagram: {
      story_images_as_video: bool(ig, 'story_images_as_video', 'instagram', true),
      image_video_seconds: int(ig, 'image_video_seconds', 'instagram', IMAGE_VIDEO_DEFAULT_S, IMAGE_VIDEO_MIN_S, IMAGE_VIDEO_MAX_S),
    },
    youtube: {
      quota_per_day: int(yt, 'quota_per_day', 'youtube', 10_000, 0),
      uploads_per_day: int(yt, 'uploads_per_day', 'youtube', 100, 0),
    },
    encode: {
      video: {
        codec: str(v, 'codec', 'encode.video', 'libx264'),
        profile: str(v, 'profile', 'encode.video', 'high'),
        pix_fmt: str(v, 'pix_fmt', 'encode.video', 'yuv420p'),
        crf: int(v, 'crf', 'encode.video', 20, 0, 51),
        maxrate: str(v, 'maxrate', 'encode.video', '8M'),
        bufsize: str(v, 'bufsize', 'encode.video', '16M'),
        fps_max: int(v, 'fps_max', 'encode.video', 60, 1),
        faststart: bool(v, 'faststart', 'encode.video', true),
      },
      audio: {
        codec: str(a, 'codec', 'encode.audio', 'aac'),
        rate: int(a, 'rate', 'encode.audio', 48000, 1),
        bitrate: str(a, 'bitrate', 'encode.audio', '128k'),
        channels: int(a, 'channels', 'encode.audio', 2, 1),
      },
      image: {
        format: oneOf(i, 'format', 'encode.image', ['jpeg'] as const, 'jpeg'),
        quality: int(i, 'quality', 'encode.image', 90, 1, 100),
        max_width: int(i, 'max_width', 'encode.image', 1440, 2),
      },
    },
  };
}

export function loadSettings(home: string): LoadedSettings {
  const file = join(home, 'settings.yaml');
  const bytes = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
  try {
    return { settings: parseSettings(bytes.toString('utf8'), home), bytes };
  } catch (e) {
    throw new Invalid(`settings.yaml: ${(e as Error).message}`);
  }
}
