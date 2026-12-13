import { api, h, field, onSubmit } from '../ui.js';

export function renderAuth(onDone) {
  const params = new URLSearchParams(location.search);
  const resetToken = params.get('reset') || '';
  let tab = resetToken ? 'reset' : params.get('invite') ? 'signup' : 'login';
  const inviteFromUrl = params.get('invite') || '';
  const panel = h('div');
  const tabs = h('div.tabs', { role: 'tablist' });

  function go(key) {
    tab = key;
    renderTabs();
  }

  function renderTabs() {
    tabs.hidden = tab === 'forgot' || tab === 'reset';
    tabs.replaceChildren(
      ...[['login', 'Log in'], ['signup', 'Create account']].map(([key, label]) =>
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === key), onclick: () => go(key) }, label)),
    );
    const views = { login: loginForm, signup: signupForm, forgot: forgotForm, reset: resetForm };
    panel.replaceChildren(views[tab]());
  }

  const textLink = (label, onclick) =>
    h('button.text-link', { type: 'button', onclick }, label);

  function loginForm() {
    const form = h('form', { novalidate: true },
      field('Email', h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true })),
      field('Password', h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true })),
      h('button.btn.primary.block', { type: 'submit' }, 'Log in'),
    );
    return h('div',
      onSubmit(form, async (data) => {
        await api('/auth/login', { method: 'POST', body: data });
        onDone();
      }),
      textLink('Forgot password?', () => go('forgot')),
    );
  }

  function forgotForm() {
    const wrapEl = h('div');
    const form = h('form', { novalidate: true },
      h('h2', 'Reset your password'),
      h('p.muted', 'Enter the email you signed up with and we’ll send you a link to choose a new password.'),
      field('Email', h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true })),
      h('button.btn.primary.block', { type: 'submit' }, 'Send reset link'),
    );
    onSubmit(form, async (data) => {
      await api('/auth/forgot', { method: 'POST', body: data });
      wrapEl.replaceChildren(
        h('h2', 'Check your email'),
        h('p', 'If there’s an account for that address, a reset link is on its way. It works for 60 minutes.'),
        h('p.muted.small', 'Nothing after a few minutes? Check your spam folder.'),
        textLink('Back to log in', () => go('login')),
      );
    });
    wrapEl.append(form, textLink('Back to log in', () => go('login')));
    return wrapEl;
  }

  function resetForm() {
    const form = h('form', { novalidate: true },
      h('h2', 'Choose a new password'),
      field('New password', h('input', { type: 'password', name: 'password', autocomplete: 'new-password', minlength: 8, required: true }), 'At least 8 characters.'),
      h('button.btn.primary.block', { type: 'submit' }, 'Save new password'),
    );
    return h('div',
      onSubmit(form, async (data) => {
        await api('/auth/reset', { method: 'POST', body: { token: resetToken, password: data.password } });
        history.replaceState(null, '', '/');
        onDone();
      }),
      textLink('Back to log in', () => { history.replaceState(null, '', '/'); go('login'); }),
    );
  }

  function signupForm() {
    let mode = inviteFromUrl ? 'join' : 'create';
    const modeWrap = h('div');
    const renderMode = () => {
      modeWrap.replaceChildren(
        h('div.chips', { style: { marginBottom: '12px' }, role: 'group', 'aria-label': 'Workplace' },
          h('button.chip', { type: 'button', 'aria-pressed': String(mode === 'create'), onclick: () => { mode = 'create'; renderMode(); } }, 'Start a new workplace'),
          h('button.chip', { type: 'button', 'aria-pressed': String(mode === 'join'), onclick: () => { mode = 'join'; renderMode(); } }, 'Join with an invite code'),
        ),
        mode === 'create'
          ? field('Workplace name', h('input', { type: 'text', name: 'workspaceName', placeholder: 'e.g. Acme Co. — 3rd floor', maxlength: 80 }))
          : field('Invite code', h('input', { type: 'text', name: 'inviteCode', value: inviteFromUrl, placeholder: '8-character code', maxlength: 20, autocomplete: 'off', style: { textTransform: 'uppercase', letterSpacing: '.1em' } }),
            'Ask whoever set up your workplace for this code.'),
      );
    };
    renderMode();
    const form = h('form', { novalidate: true },
      field('Your name', h('input', { type: 'text', name: 'name', autocomplete: 'name', maxlength: 80, required: true })),
      field('Email', h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true })),
      field('Mobile phone (optional)', h('input', { type: 'tel', name: 'phone', autocomplete: 'tel', maxlength: 30, placeholder: '(555) 123-4567' })),
      h('label.check.small', { style: { marginBottom: '12px' } },
        h('input', { type: 'checkbox', name: 'sms_opt_in' }),
        'Text me when my food arrives. Msg & data rates may apply; reply STOP to opt out.'),
      field('Password', h('input', { type: 'password', name: 'password', autocomplete: 'new-password', minlength: 8 }), 'At least 8 characters.'),
      modeWrap,
      h('button.btn.primary.block', { type: 'submit' }, 'Create free account'),
    );
    return onSubmit(form, async (data) => {
      if (mode === 'create') delete data.inviteCode;
      else delete data.workspaceName;
      await api('/auth/signup', { method: 'POST', body: data });
      if (inviteFromUrl) history.replaceState(null, '', '/');
      onDone();
    });
  }

  renderTabs();

  return h('section.landing',
    h('div',
      h('a.brand', { href: '/' }, h('img', { src: '/favicon.svg', alt: '', width: 40, height: 40 }), h('span', 'Eat', h('b', 'At'), 'Random')),
      h('span.free-badge', 'Free for every workplace'),
      h('h1', 'Stop debating lunch. ', h('em', 'Spin for it.')),
      h('p.lede', 'Put your team’s favorite spots on a wheel, give it a spin, and let fate pick. EatAtRandom remembers where you went and what everyone ordered, so next time is even easier.'),
      h('ul.feature-list',
        h('li', 'A big, satisfying wheel with an even slice for every restaurant'),
        h('li', 'Saved restaurant lists, plus one-off picks you can save for later'),
        h('li', 'Upload menus and sort them by breakfast, lunch, dinner and catering'),
        h('li', 'A record of who ordered what — and “the usual” for everyone'),
        h('li', 'History of past winners and stats on your most-visited places and dishes'),
      ),
    ),
    h('div.card', tabs, panel),
  );
}
