// data/tunnel.pid: the cloudflared child of a process. A process killed mid-upload leaves it running;
// the next `publish` run or `serve` start stops it (DESIGN §9.2).
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface TunnelPid {
  pid: number;
  port: number;
  // The process that started cloudflared.
  owner: number;
}

export const tunnelPidPath = (dataDir: string): string => join(dataDir, 'tunnel.pid');

export function writeTunnelPid(file: string, rec: TunnelPid): void {
  writeFileSync(file, JSON.stringify(rec));
}

function readTunnelPid(file: string): TunnelPid | null {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8')) as Partial<TunnelPid>;
    return typeof r.pid === 'number' && typeof r.port === 'number' ? { pid: r.pid, port: r.port, owner: r.owner ?? 0 } : null;
  } catch {
    return null;
  }
}

// Deletes the file only if it still names this PID.
export function removeTunnelPid(file: string, pid: number): void {
  if (readTunnelPid(file)?.pid === pid) rmSync(file, { force: true });
}

export const alive = (pid: number): boolean => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

export type CommandLine = (pid: number) => Promise<string>;

export const processCommandLine: CommandLine = (pid) => new Promise((resolve) => {
  if (process.platform !== 'win32') {
    try {
      resolve(readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '));
    } catch {
      resolve('');
    }
    return;
  }
  const script = `(Get-CimInstance Win32_Process -Filter "ProcessId=${Math.trunc(pid)}").CommandLine`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000 },
    (err, out) => resolve(err ? '' : String(out)));
});

export type OrphanResult = 'none' | 'killed' | 'gone' | 'kept';

export async function stopOrphanTunnel(dataDir: string, note: (message: string) => void): Promise<void> {
  if ((await killOrphanTunnel(dataDir)) === 'killed') note('stopped a cloudflared left running by an ended run');
}

// kept: the process that started it still runs (e.g. `serve` with an upload in progress).
export async function killOrphanTunnel(dataDir: string, commandLine: CommandLine = processCommandLine): Promise<OrphanResult> {
  const file = tunnelPidPath(dataDir);
  if (!existsSync(file)) return 'none';
  const rec = readTunnelPid(file);
  if (rec && rec.owner !== process.pid && alive(rec.owner)) return 'kept';
  let result: OrphanResult = 'gone';
  if (rec && alive(rec.pid)) {
    const cmd = await commandLine(rec.pid);
    if (/cloudflared/i.test(cmd) && cmd.includes(`--url http://127.0.0.1:${rec.port}`)) {
      try {
        process.kill(rec.pid);
        result = 'killed';
      } catch {
        // already ended
      }
    }
  }
  rmSync(file, { force: true });
  return result;
}
