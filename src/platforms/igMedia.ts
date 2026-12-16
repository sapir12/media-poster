// Container parameters per Instagram type and the search for a published post (DESIGN §9 step 6, §9.1).
import { extname } from 'node:path';
import type { Config } from './platform.ts';
import type { Params } from './graph.ts';

export const isImage = (upload: string): boolean => /^\.jpe?g$/i.test(extname(upload));

// url null: the video goes by resumable upload (rupload.ts), so the container gets upload_type=resumable.
const video = (url: string | null): Params => (url === null ? { upload_type: 'resumable' } : { video_url: url });
const media = (upload: string, url: string | null): Params => (isImage(upload) ? { image_url: url ?? '' } : video(url));

export function singleParams(config: Config, upload: string, url: string | null): Params {
  const caption = String(config.caption ?? '');
  if (config.type === 'story') return { media_type: 'STORIES', ...media(upload, url) };
  if (config.type === 'reel') {
    return {
      media_type: 'REELS', ...video(url), caption,
      share_to_feed: String(config.share_to_feed !== false),
      thumb_offset: String(Number(config.thumb_offset_ms ?? 0)),
    };
  }
  return { image_url: url ?? '', caption };
}

export function childParams(upload: string, url: string | null): Params {
  return isImage(upload)
    ? { is_carousel_item: 'true', image_url: url ?? '' }
    : { is_carousel_item: 'true', media_type: 'VIDEO', ...video(url) };
}

export const parentParams = (config: Config, children: string[]): Params =>
  ({ media_type: 'CAROUSEL', children: children.join(','), caption: String(config.caption ?? '') });

export interface IgMedia {
  id: string;
  caption?: string;
  timestamp?: string;
  permalink?: string;
}

const MATCH_SLACK_MS = 2 * 60_000;

// The oldest post since publish was sent (minus 2 min) with this caption. Stories have no caption.
export function findPost(items: IgMedia[], config: Config, sentAt: string): IgMedia | null {
  const from = Date.parse(sentAt) - MATCH_SLACK_MS;
  const story = config.type === 'story';
  const caption = String(config.caption ?? '');
  const hits = items
    .filter((m) => m.timestamp && Date.parse(m.timestamp) >= from)
    .filter((m) => story || (m.caption ?? '') === caption)
    .sort((a, b) => Date.parse(a.timestamp!) - Date.parse(b.timestamp!));
  return hits[0] ?? null;
}
