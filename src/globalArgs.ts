// Options placed before the command: cli.ts [--home <dir>] [--path <dir;dir>] <command> ...
// The installed tasks pass both (DESIGN §19.1), so they do not depend on user environment variables,
// which a task or Explorer may see only after the next logon.
import { delimiter, isAbsolute, resolve } from 'node:path';

export interface GlobalArgs {
  home?: string;
  path: string[];
  rest: string[];
}

export function parseGlobalArgs(argv: string[]): GlobalArgs | null {
  const out: GlobalArgs = { path: [], rest: [] };
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i];
    if (a !== '--home' && a !== '--path') break;
    const v = argv[i + 1];
    if (v === undefined || v === '') return null;
    i++;
    if (a === '--home') {
      if (!isAbsolute(v)) return null;
      out.home = resolve(v);
    } else {
      out.path.push(...v.split(';').map((d) => d.trim()).filter((d) => d !== ''));
    }
  }
  out.rest = argv.slice(i);
  return out;
}

// --home wins over MEDIA_POSTER_HOME; --path dirs go first on PATH (ffmpeg, ffprobe, cloudflared for child processes).
export function applyGlobalArgs(g: GlobalArgs, env: NodeJS.ProcessEnv = process.env): void {
  if (g.home) env.MEDIA_POSTER_HOME = g.home;
  if (g.path.length === 0) return;
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const old = env[key] ?? '';
  env[key] = [...g.path, ...(old ? [old] : [])].join(delimiter);
}
