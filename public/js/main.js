import { api, h, mount, toastError } from './ui.js';
import { renderAuth } from './views/auth.js';
import { renderSpin } from './views/spin.js';
import { renderRestaurants, renderRestaurant } from './views/restaurants.js';
import { renderPeople, renderPerson } from './views/people.js';
import { renderHistory } from './views/history.js';
import { renderStats } from './views/stats.js';
import { renderWorkspace } from './views/workspace.js';

export const session = { user: null, workspace: null, features: {} };

const routes = [
  [/^spin$/, renderSpin, 'spin'],
  [/^restaurants$/, renderRestaurants, 'restaurants'],
  [/^restaurants\/(\d+)$/, renderRestaurant, 'restaurants'],
  [/^people$/, renderPeople, 'people'],
  [/^people\/(\d+)$/, renderPerson, 'people'],
  [/^history$/, renderHistory, 'history'],
  [/^stats$/, renderStats, 'stats'],
  [/^workspace$/, renderWorkspace, 'workspace'],
];

const view = document.getElementById('view');
let cleanup = null;

export async function refreshSession() {
  const me = await api('/me');
  session.user = me.user;
  session.workspace = me.workspace || null;
  session.features = me.features || {};
  document.getElementById('topbar').hidden = !session.user;
  if (session.workspace) document.getElementById('nav-workspace').textContent = session.workspace.name;
}

async function route() {
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  const path = location.hash.replace(/^#\/?/, '') || 'spin';

  if (!session.user) {
    mount(view, renderAuth(async () => {
      await refreshSession();
      location.hash = '#/spin';
      route();
    }));
    return;
  }

  for (const [re, fn, nav] of routes) {
    const m = path.match(re);
    if (!m) continue;
    for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('active', a.dataset.route === nav);
    mount(view, h('div.loading', 'Loading…'));
    try {
      cleanup = await fn(view, ...m.slice(1));
    } catch (err) {
      if (err.status === 401) return;
      mount(view, h('div.card', h('h2', 'Something went wrong'), h('p.muted', err.message),
        h('a.btn', { href: '#/spin' }, 'Back to the wheel')));
    }
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  location.hash = '#/spin';
}

window.addEventListener('hashchange', route);
window.addEventListener('ear:logged-out', async () => {
  session.user = null;
  document.getElementById('topbar').hidden = true;
  route();
});

refreshSession().then(route).catch((err) => {
  toastError(err);
  route();
});
