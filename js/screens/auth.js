// Sign in / create account.
import { mount, go } from '../shell.js';
import { session } from '../session.js';
import { store } from '../store.js';
import { esc, toast, $ } from '../ui.js';

// Where to go after signing in (set by screens that need an account).
export function needAccount(returnTo, mode = 'login') {
  store.set('returnTo', returnTo);
  go(mode === 'signup' ? '#/signup' : '#/login');
}

export function render(mode) {
  if (!session.online) {
    mount(`<section class="panel narrow center"><p class="eyebrow">Accounts</p><h1>Offline here</h1>
      <p class="lede">The Gin Duel server isn’t reachable from this copy of the game, so you’re playing as a guest. Your games are saved on this device.</p>
      <a class="btn primary" href="#/">Back to the table</a></section>`);
    return;
  }
  if (session.user) { go('#/me'); return; }
  const create = mode === 'signup';
  const view = mount(`
    <section class="panel narrow auth deco">
      <div class="tabs" role="tablist">
        <a role="tab" href="#/login" class="${create ? '' : 'on'}" aria-selected="${!create}">Sign in</a>
        <a role="tab" href="#/signup" class="${create ? 'on' : ''}" aria-selected="${create}">Create account</a>
      </div>
      <h1>${create ? 'Take a seat' : 'Welcome back'}</h1>
      <p class="lede">${create
        ? 'An account saves your games on any device, puts you on the daily leaderboard, and lets you send challenge links.'
        : 'Sign in to pick up your games and climb the daily board.'}</p>
      <form id="authForm" class="stack" novalidate>
        <label class="field"><span>Player name</span>
          <input name="name" autocomplete="username" maxlength="20" required value="${esc(store.get('lastName', ''))}"
            ${create ? 'pattern="[A-Za-z0-9][A-Za-z0-9 _.\\-]{1,18}[A-Za-z0-9]"' : ''}></label>
        ${create ? '<small class="hint">3–20 letters or numbers. This is what others see on the leaderboard.</small>' : ''}
        <label class="field"><span>Password</span>
          <input name="password" type="password" autocomplete="${create ? 'new-password' : 'current-password'}" minlength="6" required></label>
        <p class="form-error" id="authError" role="alert" hidden></p>
        <button class="btn primary big" type="submit">${create ? 'Create account' : 'Sign in'}</button>
      </form>
      <p class="fine center">${create ? 'Already have an account? <a href="#/login">Sign in</a>' : 'New here? <a href="#/signup">Create an account</a>'} · <a href="#/">Keep playing as a guest</a></p>
    </section>`, { active: 'me' });

  const form = $('#authForm', view);
  const errEl = $('#authError', view);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = form.name.value.trim();
    const password = form.password.value;
    errEl.hidden = true;
    if (!name || !password) { errEl.textContent = 'Enter a name and password.'; errEl.hidden = false; return; }
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const user = await session.signIn(name, password, create);
      store.set('lastName', user.name);
      toast(create ? `Welcome to the table, ${user.name}.` : `Welcome back, ${user.name}.`);
      const back = store.get('returnTo');
      store.remove('returnTo');
      go(back || '#/');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      btn.disabled = false;
    }
  });
  (form.name.value ? form.password : form.name).focus();
}
