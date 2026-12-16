import { h } from '../dom.ts';
import { ltr, ltrText } from '../bidi.ts';
import { t, tf, type Key } from '../i18n.ts';
import { button, errorText, select, toast } from '../ui.ts';
import { PRIVACY_VALUES, YT_CATEGORIES } from '../../../shared/draft.ts';
import { FIT_MODES } from '../../../shared/fit.ts';
import { kindOfName } from '../../../shared/kinds.ts';
import { durationFits, durationRange, typesFor, type Platform } from '../../../shared/rules.ts';
import { fitView, itemsOf, normalize, PLATFORMS, storyVideoSeconds, type WGroup } from './model.ts';
import { applyAllButton, groupCard, radios, thumb, type Ctx } from './parts.ts';
import { sendFile } from './upload.ts';

function typeChoice(c: Ctx, g: WGroup, platform: Platform): HTMLElement {
  const items = itemsOf(c.s, g);
  const types = typesFor(platform, items);
  const longest = Math.max(...items.map((f) => (f.kind === 'video' ? f.duration : 0)));
  const options = types.map((type, i) => {
    const fits = items.every((f) => durationFits(platform, type, f));
    const r = durationRange(platform, type);
    return {
      value: type,
      label: i === 0 ? `${t(`type.${type}` as Key)} ${t('wizard.default')}` : t(`type.${type}` as Key),
      disabled: !fits,
      hint: fits || !r ? undefined : tf('wizard.lengthRange', { d: ltrText(Math.round(longest)), min: ltrText(r.min), max: ltrText(r.max) }),
    };
  });
  const box = radios(t(`platform.${platform}`), options, g[platform].type, (v) => {
    g[platform].type = v;
    normalize(c.s, g);
    c.rerender();
  }, `type-${g.key}-${platform}`);
  const secs = platform === 'instagram' ? storyVideoSeconds(c.s, g) : null;
  if (secs !== null) box.append(h('p', { class: 'hint', 'data-k': `story-video-${g.key}` }, tf('wizard.storyAsVideo', { n: ltrText(secs) })));
  return box;
}

export function typeStep(c: Ctx): HTMLElement {
  return h('div', null, c.s.groups.map((g, i) => groupCard(c, g, i,
    PLATFORMS.filter((p) => g[p].on).map((p) => typeChoice(c, g, p)),
    applyAllButton(c, g.key, 'type'))));
}

function fitChoice(c: Ctx, g: WGroup, platform: Platform): HTMLElement {
  const view = fitView(c.s, g, platform);
  if (!view) return h('div', { class: 'group' }, h('h4', null, t(`platform.${platform}`)), h('p', { class: 'hint' }, t('wizard.noFit')));
  const { target } = view;
  const options = FIT_MODES.map((m) => ({ value: m, label: t(`fit.${m}`) }));
  const shown = 135;
  const figures = view.items.map((it) => h('figure', { class: 'fit-item' },
    (() => {
      const img = h('img', {
        src: c.frameUrl(it.name, { fit: it.fit, w: target.width, h: target.height }), alt: '', loading: 'lazy',
        width: shown, height: Math.round(shown / target.ratio), class: 'frame',
      });
      img.addEventListener('error', () => img.replaceWith(h('span', { class: 'frame frame-none' }, t('wizard.noPreview'))));
      return img;
    })(),
    h('figcaption', null, ltr(it.name), h('br'),
      g[platform].fit === 'auto' ? tf('wizard.autoIs', { fit: t(`fit.${it.fit}`) }) : t(`fit.${it.fit}`), h('br'),
      tf('wizard.loss', { n: ltrText(`${Math.round(it.loss * 1000) / 10}%`) }))));
  return h('div', { class: 'group' },
    radios(`${t(`platform.${platform}`)} · ${tf('wizard.target', { size: ltrText(`${target.width}×${target.height}`) })}`, options, g[platform].fit, (v) => {
      g[platform].fit = v as WGroup['instagram']['fit'];
      c.rerender();
    }, `fit-${g.key}-${platform}`),
    h('div', { class: 'fit-items' }, figures));
}

export function fitStep(c: Ctx): HTMLElement {
  return h('div', null, h('p', { class: 'hint' }, t('wizard.fitHint')),
    c.s.groups.map((g, i) => groupCard(c, g, i,
      PLATFORMS.filter((p) => g[p].on).map((p) => fitChoice(c, g, p)),
      applyAllButton(c, g.key, 'fit'))));
}

function thumbnailBox(c: Ctx, g: WGroup): HTMLElement {
  const y = g.youtube;
  const legend = h('legend', { class: 'label' }, t('wizard.thumbnail'));
  if (y.type !== 'video') return h('fieldset', { class: 'group' }, legend, h('p', { class: 'hint' }, t('wizard.thumbOnlyVideo')));
  const status = h('span', { class: 'hint', role: 'status' });
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,.jpg,.jpeg,.png', hidden: true });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    if (kindOfName(file.name) !== 'image') {
      toast(t('wizard.thumbNotImage'), true);
      return;
    }
    void (async () => {
      try {
        const staged = await sendFile(await c.ensureBatch(), file, (f) => {
          status.textContent = tf('wizard.sending', { n: ltrText(`${Math.floor(f * 100)}%`) });
        });
        c.s.files[staged.name] = staged;
        c.staged.add(staged.name);
        y.thumbnail = staged.name;
        c.rerender();
      } catch (e) {
        status.textContent = '';
        toast(errorText(e), true);
      }
    })();
  });
  return h('fieldset', { class: 'group' }, legend,
    y.thumbnail === null
      ? h('p', null, t('wizard.thumbNone'))
      : h('div', { class: 'wiz-head' }, thumb(c, y.thumbnail, 120), ltr(y.thumbnail)),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn', 'data-k': `thumb-${g.key}`, onclick: () => input.click() }, t('wizard.thumbChoose')),
      y.thumbnail === null ? null : button(t('wizard.thumbRemove'), () => { y.thumbnail = null; c.rerender(); }),
      status, input));
}

function categoryOptions(current: number): { value: string; label: string }[] {
  const ids: number[] = [...YT_CATEGORIES];
  if (!ids.includes(current)) ids.push(current);
  return ids.map((id) => ({
    value: String(id),
    label: (YT_CATEGORIES as readonly number[]).includes(id) ? t(`cat.${id}` as Key) : tf('wizard.categoryOther', { n: id }),
  }));
}

function youtubeCard(c: Ctx, g: WGroup, index: number): HTMLElement {
  const y = g.youtube;
  const category = select(categoryOptions(y.category), String(y.category));
  category.dataset.k = `cat-${g.key}`;
  category.addEventListener('change', () => { y.category = Number(category.value); });
  const catId = `cat-${g.key}`;
  category.id = catId;
  return groupCard(c, g, index,
    radios(t('settings.privacy'), PRIVACY_VALUES.map((v) => ({ value: v, label: t(`privacy.${v}`) })), y.privacy, (v) => {
      y.privacy = v;
    }, `privacy-${g.key}`),
    radios(t('settings.kids'), [{ value: 'no', label: t('common.no') }, { value: 'yes', label: t('common.yes') }],
      y.made_for_kids ? 'yes' : 'no', (v) => { y.made_for_kids = v === 'yes'; }, `kids-${g.key}`),
    h('div', { class: 'field' }, h('label', { class: 'label', for: catId }, t('wizard.category')), category),
    thumbnailBox(c, g),
    applyAllButton(c, g.key, 'youtube'));
}

export function youtubeStep(c: Ctx): HTMLElement {
  const cards = c.s.groups.map((g, i) => (g.youtube.on ? youtubeCard(c, g, i) : null)).filter((x) => x !== null);
  return h('div', null, cards.length === 0 ? h('p', { class: 'card' }, t('wizard.noYoutube')) : cards);
}
