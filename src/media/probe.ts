import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { kindOfName, type Kind } from './kinds.ts';

export interface MediaInfo {
  kind: Kind;
  width: number;
  height: number;
  duration: number;
  codec: string;
}

export type Probe = (file: string) => Promise<MediaInfo>;

interface FfStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
}

interface FfOutput {
  streams?: FfStream[];
  format?: { format_name?: string; duration?: string };
}

const run = promisify(execFile);

export function parseProbe(out: FfOutput, file: string): MediaInfo {
  const stream = out.streams?.find((s) => s.codec_type === 'video');
  if (!stream || !stream.width || !stream.height) throw new Error('no video or image stream');
  const rotation = stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? Number(stream.tags?.rotate ?? 0);
  const turned = Math.abs(rotation) % 180 === 90;
  const formatName = out.format?.format_name ?? '';
  const image = /(^|,)(image2|\w+_pipe)(,|$)/.test(formatName) || kindOfName(file) === 'image';
  const duration = Number(out.format?.duration ?? stream.duration);
  return {
    kind: image ? 'image' : 'video',
    width: turned ? stream.height : stream.width,
    height: turned ? stream.width : stream.height,
    duration: image || !Number.isFinite(duration) ? 0 : duration,
    codec: stream.codec_name ?? '',
  };
}

export const ffprobe: Probe = async (file) => {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], {
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  return parseProbe(JSON.parse(stdout) as FfOutput, file);
};
