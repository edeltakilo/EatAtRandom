import { api, h, field, onSubmit } from '../ui.js';

export function renderAuth(onDone) {
  let tab = new URLSearchParams(location.search).get('invite') ? 'signup' : 'login';
  const inviteFromUrl = new URLSearchParams(location.search).get('invite') || '';
  const panel = h('div');
  const tabs = h('div.tabs', { role: 'tablist' });

  function renderTabs() {
    tabs.replaceChildren(
      ...[['login', 'Log in'], ['signup', 'Create account']].map(([key, label]) =>
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === key), onclick: () => { tab = key; renderTabs(); } }, label)),
    );
    panel.replaceChildren(tab === 'login' ? loginForm() : signupForm());
  }

  function loginForm() {
    const form = h('form', { novalidate: true },
      field('Email', h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true })),
      field('Password', h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true })),
      h('button.btn.primary.block', { type: 'submit' }, 'Log in'),
    );
    return onSubmit(form, async (data) => {
      await api('/auth/login', { method: 'POST', body: data });
      onDone();
    });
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
      field('Your name', h('input', { type: 'text', name: 'name', autocomplete: 'name', maxlength: 80 })),
      field('Email', h('input', { type: 'email', name: 'email', autocomplete: 'email' })),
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
