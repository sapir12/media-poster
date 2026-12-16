import { translateMessage } from './client/messages.ts';
import { isRtl, translate, type Key, type Lang } from './client/strings.ts';

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function shell(lang: Lang, title: string, head: string, body: string): string {
  const t = (k: Key) => esc(translate(lang, k));
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${isRtl(lang) ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${t('app.title')}</title>
<link rel="stylesheet" href="/app/styles.css">
${head}
</head>
<body>
${body}
</body>
</html>
`;
}

function form(lang: Lang, titleKey: Key, action: string, fields: string, submitKey: Key, error: string, intro = ''): string {
  const t = (k: Key) => esc(translate(lang, k));
  const err = error ? `<p class="field-error" role="alert">${esc(error)}</p>` : '';
  const body = `<main class="auth">
<h1>${t('app.title')}</h1>
<form class="card" method="post" action="${action}">
<h2>${t(titleKey)}</h2>
${intro ? `<p>${esc(intro)}</p>` : ''}
${fields}
${err}
<button type="submit" class="btn btn-primary">${t(submitKey)}</button>
</form>
</main>`;
  return shell(lang, translate(lang, titleKey), '', body);
}

const passwordField = (lang: Lang, name: string, label: Key, autocomplete: string, autofocus: boolean): string =>
  `<label class="field"><span class="label">${esc(translate(lang, label))}</span>
<input class="input" type="password" name="${name}" autocomplete="${autocomplete}" required${autofocus ? ' autofocus' : ''}></label>`;

export function loginPage(lang: Lang, error = ''): string {
  return form(lang, 'login.title', '/login',
    passwordField(lang, 'password', 'login.password', 'current-password', true), 'login.submit', error);
}

export interface FirstRunValues {
  media: string;
  language: Lang;
}

const LANGS: Lang[] = ['he', 'ar', 'en'];

// First run (DESIGN §19.1 item 8): password, media folder, language. No script; a plain form post.
export function setupPage(lang: Lang, values: FirstRunValues, error = ''): string {
  const t = (k: Key) => esc(translate(lang, k));
  const options = LANGS.map((l) =>
    `<option value="${l}"${l === values.language ? ' selected' : ''}>${esc(translate(l, `lang.${l}` as Key))}</option>`).join('');
  const fields = passwordField(lang, 'password', 'setup.password', 'new-password', true)
    + passwordField(lang, 'confirm', 'setup.confirm', 'new-password', false)
    + `<label class="field"><span class="label">${t('setup.media')}</span>
<span class="hint">${t('setup.mediaHint')}</span>
<input class="input" type="text" name="media" dir="auto" autocomplete="off" spellcheck="false" required value="${esc(values.media)}"></label>`
    + `<label class="field"><span class="label">${t('setup.language')}</span>
<select class="input" name="language">${options}</select></label>`;
  return form(lang, 'setup.title', '/setup', fields, 'setup.submit', error, translate(lang, 'setup.intro'));
}

export function appPage(lang: Lang): string {
  const t = (k: Key) => esc(translate(lang, k));
  const body = `<header class="topbar">
<span class="brand">${t('app.title')}</span>
<nav id="nav" class="nav" aria-label="${t('nav.main')}"></nav>
<span id="update" class="update" hidden></span>
<form method="post" action="/logout"><button type="submit" class="btn btn-ghost">${t('nav.logout')}</button></form>
</header>
<main id="main" class="main" tabindex="-1"><p>${t('common.loading')}</p></main>
<div id="toast" class="toast" role="status" aria-live="polite"></div>`;
  return shell(lang, translate(lang, 'app.title'), '<script type="module" src="/app/app.ts"></script>', body);
}

// After Google sign-in. No script (CSP): a meta refresh and a link go to Accounts. That navigation starts
// on this origin, so the browser sends the SameSite=Strict login cookie again.
export function oauthPage(lang: Lang, ok: boolean, message: string): string {
  const t = (k: Key) => esc(translate(lang, k));
  const text = esc(translateMessage(lang, message));
  const body = `<main class="auth">
<h1>${t('app.title')}</h1>
<section class="card">
<h2>${t(ok ? 'oauth.done' : 'oauth.failed')}</h2>
<p class="${ok ? '' : 'field-error'}" role="${ok ? 'status' : 'alert'}" dir="auto">${text}</p>
<p><a class="btn btn-primary" href="/#/accounts">${t('oauth.back')}</a></p>
</section>
</main>`;
  return shell(lang, translate(lang, ok ? 'oauth.done' : 'oauth.failed'), ok ? '<meta http-equiv="refresh" content="3;url=/#/accounts">' : '', body);
}
