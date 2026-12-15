import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PASSWORD_MIN = 8;
const COOKIE = 'mp_session';
const DAYS = 30;
const MAX_FAILS = 10;
const WINDOW_MS = 10 * 60_000;

interface Stored {
  salt: string;
  hash: string;
}

const hashOf = (password: string, salt: Buffer): Buffer => scryptSync(password, salt, 64);

export class Auth {
  private file: string;
  private secret: string;
  private stored: Stored | null;
  private fails: number[] = [];

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, 'password.json');
    this.stored = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Stored) : null;
    const secretFile = join(dataDir, 'session.key');
    if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'), { mode: 0o600 });
    this.secret = readFileSync(secretFile, 'utf8').trim();
  }

  get hasPassword(): boolean {
    return this.stored !== null;
  }

  private key(): Buffer {
    return Buffer.from(`${this.secret}\n${this.stored?.hash ?? ''}`);
  }

  private sign(exp: string): string {
    return createHmac('sha256', this.key()).update(exp).digest('hex');
  }

  private cookie(): string {
    const exp = String(Date.now() + DAYS * 864e5);
    return `${COOKIE}=${exp}.${this.sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DAYS * 86400}`;
  }

  // Returns a Set-Cookie value.
  setPassword(password: string): string {
    const salt = randomBytes(16);
    this.stored = { salt: salt.toString('hex'), hash: hashOf(password, salt).toString('hex') };
    writeFileSync(this.file, JSON.stringify(this.stored), { mode: 0o600 });
    return this.cookie();
  }

  locked(): boolean {
    const now = Date.now();
    this.fails = this.fails.filter((t) => now - t < WINDOW_MS);
    return this.fails.length >= MAX_FAILS;
  }

  // Returns a Set-Cookie value, or null on a wrong password.
  login(password: string): string | null {
    if (!this.stored) return null;
    const given = hashOf(password, Buffer.from(this.stored.salt, 'hex'));
    if (!timingSafeEqual(given, Buffer.from(this.stored.hash, 'hex'))) {
      this.fails.push(Date.now());
      return null;
    }
    return this.cookie();
  }

  ok(cookieHeader: string | undefined): boolean {
    if (!this.stored) return false;
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})`).exec(cookieHeader ?? '');
    if (!m || Number(m[1]) < Date.now()) return false;
    return timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(this.sign(m[1]), 'hex'));
  }

  logout(): string {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  }
}
