import { call } from '../api.ts';
import { folderEl } from '../bidi.ts';
import { clear, h } from '../dom.ts';
import { t, type Key } from '../i18n.ts';
import { setLeaveGuard } from '../leave.ts';
import { firstStepWithProblems, stepId, stepProblems, steps, type StepId, type StepProblem, type WizardState } from './model.ts';
import { problemText, type Ctx, type FrameSpec } from './parts.ts';
import { typeStep, fitStep, youtubeStep } from './stepChoices.ts';
import { groupsStep, platformsStep } from './stepGroups.ts';
import { forgetPreview, previewStep, save, serverError } from './stepPreview.ts';
import { PROFILE_KEY, profileStep, uploadStep } from './stepStart.ts';
import { textStep } from './stepText.ts';
import { Uploads } from './uploads.ts';

const enc = encodeURIComponent;

export interface WizardOptions {
  title: string;
  subtitle?: string;
  // true = there is work that Save has not stored yet.
  dirty: () => boolean;
}

export function runWizard(main: HTMLElement, s: WizardState, opts: WizardOptions): void {
  const root = h('div', { class: 'wizard' });
  forgetPreview();
  const errors = h('div', { class: 'form-error', role: 'alert', hidden: true });
  let batchPromise: Promise<string> | null = null;
  let saving = false;
  let saved = false;

  const ctx: Ctx = {
    s,
    today: new Date(),
    rerender: () => draw(false),
    staged: new Set(),
    frameUrl: (name: string, spec?: FrameSpec) => {
      const q = spec ? `?fit=${spec.fit}&w=${spec.w}&h=${spec.h}` : '';
      if (s.mode === 'edit' && !ctx.staged.has(name)) return `/api/library/${enc(s.profileId)}/${enc(s.folder)}/frame/${enc(name)}${q}`;
      return `/api/uploads/${s.batch}/frame/${enc(name)}${q}`;
    },
    ensureBatch: () => {
      if (s.batch) return Promise.resolve(s.batch);
      batchPromise ??= call<{ batch: string }>('POST', '/api/uploads').then((r) => {
        s.batch = r.batch;
        return r.batch;
      }).finally(() => { batchPromise = null; });
      return batchPromise;
    },
  };
  const uploads = new Uploads(s, ctx.ensureBatch, () => draw(false));

  setLeaveGuard({
    dirty: () => !saved && (opts.dirty() || uploads.view().busy),
    discard: () => {
      if (s.batch && !saved) void call('DELETE', `/api/uploads/${s.batch}`).catch(() => undefined);
    },
  });

  function stepBody(id: StepId): HTMLElement {
    switch (id) {
      case 'profile': return profileStep(ctx);
      case 'upload': return uploadStep(ctx, uploads);
      case 'platforms': return platformsStep(ctx);
      case 'groups': return groupsStep(ctx);
      case 'type': return typeStep(ctx);
      case 'fit': return fitStep(ctx);
      case 'text': return textStep(ctx);
      case 'youtube': return youtubeStep(ctx);
      case 'preview': return previewStep(ctx);
    }
  }

  function showProblems(list: StepProblem[] | string[]): void {
    clear(errors);
    errors.hidden = list.length === 0;
    if (list.length === 0) return;
    errors.append(h('p', null, t('wizard.fixFirst')),
      h('ul', null, list.map((p) => h('li', { dir: 'auto' }, typeof p === 'string' ? p : problemText(p)))));
  }

  function go(step: number): void {
    s.step = step;
    showProblems([]);
    draw(true);
  }

  function next(): void {
    const problems = stepProblems(s, stepId(s), uploads.view(), ctx.today);
    if (problems.length > 0) {
      showProblems(problems);
      return;
    }
    go(s.step + 1);
  }

  async function doSave(): Promise<void> {
    const bad = firstStepWithProblems(s, uploads.view(), ctx.today);
    if (bad >= 0) {
      go(bad);
      showProblems(stepProblems(s, stepId(s), uploads.view(), ctx.today));
      return;
    }
    saving = true;
    draw(false);
    try {
      await save(s, () => {
        setLeaveGuard(null);
        location.hash = '#/library';
      });
      saved = true;
      if (s.mode === 'new') localStorage.setItem(PROFILE_KEY, s.profileId);
    } catch (e) {
      showProblems([serverError(e)]);
    } finally {
      saving = false;
      draw(false);
    }
  }

  function draw(focusHeading: boolean): void {
    const active = (document.activeElement as HTMLElement | null)?.dataset?.k;
    const list = steps(s);
    const id = stepId(s);
    const last = s.step === list.length - 1;
    clear(root);
    const heading = h('h2', { tabindex: -1 }, `${s.step + 1}. ${t(`wizard.step.${id}` as Key)}`);
    root.append(
      h('div', { class: 'page-head' }, h('h1', null, opts.title, opts.subtitle ? [' · ', folderEl(opts.subtitle)] : null)),
      h('ol', { class: 'steps', 'aria-label': t('wizard.steps') }, list.map((sid, i) => {
        const label = `${i + 1}. ${t(`wizard.step.${sid}` as Key)}`;
        return h('li', null, i < s.step
          ? h('button', { type: 'button', class: 'step-link', onclick: () => go(i) }, label)
          : h('span', { class: i === s.step ? 'step-now' : 'step-later', 'aria-current': i === s.step ? 'step' : null }, label));
      })),
      heading,
      stepBody(id),
      errors,
      h('div', { class: 'wiz-nav' },
        s.step > 0 ? h('button', { type: 'button', class: 'btn', 'data-k': 'back', onclick: () => go(s.step - 1) }, t('wizard.back')) : h('span'),
        last
          ? h('button', { type: 'button', class: 'btn btn-primary', disabled: saving || saved, 'data-k': 'save', onclick: () => { void doSave(); } }, t('wizard.save'))
          : h('button', { type: 'button', class: 'btn btn-primary', 'data-k': 'next', onclick: next }, t('wizard.next'))));
    if (focusHeading) heading.focus();
    else if (active) root.querySelector<HTMLElement>(`[data-k="${CSS.escape(active)}"]`)?.focus();
  }

  clear(main);
  main.append(root);
  draw(false);
}
