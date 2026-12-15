import { call } from '../api.ts';
import { ltrText } from '../bidi.ts';
import { t, tf } from '../i18n.ts';
import { errorText } from '../ui.ts';
import { kindOfName } from '../../../shared/kinds.ts';
import { UPLOAD_MAX_BYTES } from '../../../shared/limits.ts';
import { syncGroups, type UploadView, type WizardState } from './model.ts';
import { sendFile } from './upload.ts';

export interface UploadRow {
  id: number;
  file: File;
  state: 'waiting' | 'sending' | 'done' | 'error';
  progress: number;
  error: string;
  // Name in the staging folder once uploaded.
  staged: string | null;
  // Set while the row is on screen, so progress updates do not redraw the page.
  show?: (text: string, fraction: number) => void;
}

// Sends files one at a time, in the order they were added.
export class Uploads {
  rows: UploadRow[] = [];
  private nextId = 1;
  private running = false;
  private s: WizardState;
  private batch: () => Promise<string>;
  private changed: () => void;

  constructor(s: WizardState, batch: () => Promise<string>, changed: () => void) {
    this.s = s;
    this.batch = batch;
    this.changed = changed;
  }

  view(): UploadView {
    return { busy: this.rows.some((r) => r.state === 'waiting' || r.state === 'sending'), failed: this.rows.some((r) => r.state === 'error') };
  }

  add(files: Iterable<File>): void {
    for (const file of files) {
      const row: UploadRow = { id: this.nextId++, file, state: 'waiting', progress: 0, error: '', staged: null };
      if (!kindOfName(file.name)) Object.assign(row, { state: 'error', error: t('wizard.badType') });
      else if (file.size > UPLOAD_MAX_BYTES) Object.assign(row, { state: 'error', error: t('wizard.tooBig') });
      this.rows.push(row);
    }
    this.changed();
    void this.pump();
  }

  retry(id: number): void {
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.state !== 'error' || !kindOfName(row.file.name) || row.file.size > UPLOAD_MAX_BYTES) return;
    Object.assign(row, { state: 'waiting', error: '', progress: 0 });
    this.changed();
    void this.pump();
  }

  remove(id: number): void {
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.state === 'sending') return;
    this.rows = this.rows.filter((r) => r !== row);
    if (row.staged) {
      const name = row.staged;
      this.s.order = this.s.order.filter((f) => f !== name);
      delete this.s.files[name];
      syncGroups(this.s);
      void call('DELETE', `/api/uploads/${this.s.batch}/${encodeURIComponent(name)}`).catch(() => undefined);
    }
    this.changed();
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const row = this.rows.find((r) => r.state === 'waiting');
    if (!row) return;
    this.running = true;
    row.state = 'sending';
    this.changed();
    try {
      const batch = await this.batch();
      const staged = await sendFile(batch, row.file, (f) => {
        row.progress = f;
        row.show?.(tf('wizard.sending', { n: ltrText(`${Math.floor(f * 100)}%`) }), f);
      });
      this.s.files[staged.name] = staged;
      this.s.order.push(staged.name);
      syncGroups(this.s);
      Object.assign(row, { state: 'done', staged: staged.name, progress: 1 });
    } catch (e) {
      Object.assign(row, { state: 'error', error: errorText(e) });
    }
    this.running = false;
    this.changed();
    void this.pump();
  }
}
