// Site owner's dashboard at /ear-admin. Only accounts listed in ADMIN_EMAILS get data back.
import { api, h, mount, field, onSubmit, toastError, emptyState, fmtDate, fmtDateTime, timeAgo, fmtPhone } from './ui.js';

const view = document.getElementById('view');
const nav = document.getElementById('admin-nav');
let me = null;

// ------------------------------------------------------------ helpers
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

function kpi(value, label, sub) {
  return h('div.kpi', h('div.v', value), h('div.l', label), sub ? h('div.kpi-sub', sub) : null);
}

/** A table whose columns sort when their header is clicked. */
function sortableTable(columns, rows, { initial, onRow }) {
  let sortKey = initial.key;
  let dir = initial.dir;
  const tbody = h('tbody');
  const thead = h('thead');

  function render() {
    const col = columns.find((c) => c.key === sortKey);
    const val = col.sort || ((r) => r[col.key]);
    const sorted = [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: 'base' });
      return dir === 'asc' ? c : -c;
    });
    mount(thead, h('tr', columns.map((c) => h('th', { 'aria-sort': c.key === sortKey ? (dir === 'asc' ? 'ascending' : 'descending') : null },
      h('button.th-sort', { type: 'button', onclick: () => {
        if (sortKey === c.key) dir = dir === 'asc' ? 'desc' : 'asc';
        else {
          sortKey = c.key;
          dir = c.defaultDir || 'asc';
        }
        render();
      } }, c.label, c.key === sortKey ? (dir === 'asc' ? ' ▲' : ' ▼') : '')))));
    mount(tbody, sorted.length
      ? sorted.map((r) => h('tr', onRow ? { class: 'clickable', tabindex: 0, onclick: () => onRow(r), onkeydown: (e) => { if (e.key === 'Enter') onRow(r); } } : {},
        columns.map((c) => h('td', c.render ? c.render(r) : r[c.key] ?? ''))))
      : h('tr', h('td', { colspan: columns.length }, h('span.muted', 'Nothing matches.'))));
  }
  render();
  return h('div.table-wrap', h('table.table.admin-table', thead, tbody));
}

// ---------------------------------------------------------------- pages
async function renderHome() {
  const [s, workspaces] = await Promise.all([api('/admin/summary'), api('/admin/workspaces')]);
  const u = s.users;
  const net24 = u.gained_24h - u.lost_24h;

  const search = h('input', { type: 'search', placeholder: 'Search workplaces, owners or emails…', 'aria-label': 'Search workplaces' });
  const tableWrap = h('div');
  const columns = [
    { key: 'name', label: 'Workplace', render: (w) => h('b', w.name) },
    { key: 'owner_name', label: 'Owner', render: (w) => h('div', w.owner_name || h('span.muted', 'none'), h('div.small.muted', w.owner_email || '')) },
    { key: 'members', label: 'Members', defaultDir: 'desc', render: (w) => [String(w.members), w.new_members_24h ? h('span.tag.up', { style: { marginLeft: '6px' } }, `+${w.new_members_24h} today`) : null] },
    { key: 'restaurants', label: 'Places', defaultDir: 'desc' },
    { key: 'spins', label: 'Spins', defaultDir: 'desc' },
    { key: 'orders', label: 'Orders', defaultDir: 'desc' },
    { key: 'created_at', label: 'Created', defaultDir: 'desc', render: (w) => fmtDate(w.created_at) },
    { key: 'last_spin_at', label: 'Last spin', defaultDir: 'desc', render: (w) => (w.last_spin_at ? timeAgo(w.last_spin_at) : h('span.muted', 'never')) },
  ];
  const renderTable = () => {
    const q = search.value.trim().toLowerCase();
    const rows = workspaces.filter((w) => !q || [w.name, w.owner_name, w.owner_email].some((v) => (v || '').toLowerCase().includes(q)));
    mount(tableWrap, sortableTable(columns, rows, { initial: { key: 'created_at', dir: 'desc' }, onRow: (w) => { location.hash = `#/w/${w.id}`; } }));
  };
  search.addEventListener('input', renderTable);
  renderTable();

  mount(view,
    h('div.page-head', h('div', h('h1', 'Dashboard'), h('p', `Updated ${fmtDateTime(new Date().toISOString())}`)),
      h('button.btn', { type: 'button', onclick: () => route() }, '↻ Refresh')),
    h('div.kpis',
      kpi(u.total, 'Total users', h('span', h('span.up', `+${u.gained_24h}`), ' gained · ', h('span.down', `−${u.lost_24h}`), ' lost in 24h')),
      kpi(signed(net24), 'Net change, 24 hours', `7 days: ${signed(u.gained_7d - u.lost_7d)} · 30 days: ${signed(u.gained_30d - u.lost_30d)}`),
      kpi(s.workplaces.total, 'Workplaces', `+${s.workplaces.new_24h} new in 24h · ${s.workplaces.active_7d} spun this week`),
      kpi(s.activity.spins_24h, 'Spins, 24 hours', `${s.activity.spins_total} all time`),
      kpi(s.activity.orders_24h, 'Orders, 24 hours', `${s.activity.orders_total} all time`),
    ),
    h('div.card',
      h('div.row.between', { style: { marginBottom: '12px' } }, h('h2', { style: { margin: 0 } }, `Workplaces (${workspaces.length})`), search),
      workspaces.length ? tableWrap : emptyState('🏢', 'No workplaces yet.'),
      h('p.small.muted', { style: { marginTop: '8px' } }, 'Click a column to sort. Click a workplace to see its employees.'),
    ),
    h('div.card',
      h('h2', 'Recent signups and deletions'),
      s.recent.length ? h('ul.list', s.recent.map((e) => h('li',
        h('span.tag', { class: e.type === 'signup' ? 'up' : 'down' }, e.type === 'signup' ? 'joined' : 'deleted'),
        h('div.grow', { style: { minWidth: 0 } }, h('b', e.name || e.email),
          h('div.small.muted.truncate', [e.name ? e.email : null, e.workspace_name].filter(Boolean).join(' · '))),
        h('span.small.muted', { title: fmtDateTime(e.created_at) }, timeAgo(e.created_at)),
      ))) : h('p.muted', 'Nothing yet.'),
    ),
  );
}

async function renderWorkplace(wid) {
  const w = await api(`/admin/workspaces/${wid}`);
  const columns = [
    { key: 'name', label: 'Name', render: (m) => h('b', m.name) },
    { key: 'email', label: 'Email', render: (m) => h('a', { href: `mailto:${m.email}` }, m.email) },
    { key: 'phone', label: 'Phone', render: (m) => (m.phone ? [fmtPhone(m.phone), m.sms_opt_in ? h('span.tag', { style: { marginLeft: '6px' }, title: 'Agreed to texts' }, 'texts ok') : null] : h('span.muted', '—')) },
    { key: 'role', label: 'Role', render: (m) => (m.role === 'owner' ? h('span.tag', 'owner') : 'member') },
    { key: 'orders', label: 'Orders', defaultDir: 'desc' },
    { key: 'created_at', label: 'Joined', defaultDir: 'desc', render: (m) => fmtDate(m.created_at) },
  ];
  mount(view,
    h('p', h('a', { href: '#/' }, '← Dashboard')),
    h('div.page-head', h('div', h('div.eyebrow', 'Workplace'), h('h1', w.name), h('p', `Created ${fmtDate(w.created_at)} · invite code ${w.invite_code}`))),
    h('div.kpis',
      kpi(w.members.length, 'Employees with logins'),
      kpi(w.people_without_accounts, 'Names without logins', 'Added by coworkers for orders'),
      kpi(w.restaurants, 'Saved places'),
      kpi(w.spins, 'Spins', w.last_spin_at ? `last ${timeAgo(w.last_spin_at)}` : 'never'),
      kpi(w.orders, 'Orders'),
    ),
    h('div.card', h('h2', `Employees (${w.members.length})`),
      sortableTable(columns, w.members, { initial: { key: 'name', dir: 'asc' } })),
    h('div.card', h('h2', `Restaurants (${w.restaurant_list.length})`),
      w.restaurant_list.length
        ? sortableTable(restaurantColumns({ withWorkplace: false }), w.restaurant_list, { initial: { key: 'name', dir: 'asc' } })
        : h('p.muted', 'No restaurants yet.')),
  );
}

const restaurantColumns = ({ withWorkplace }) => [
  { key: 'name', label: 'Restaurant', render: (r) => h('div', h('b', r.name), r.saved ? null : h('span.tag.unsaved', { style: { marginLeft: '6px' } }, 'one-off'),
    r.website ? h('div.small', h('a', { href: r.website, target: '_blank', rel: 'noopener noreferrer' }, 'website \u2197')) : null) },
  { key: 'cuisine', label: 'Cuisine', render: (r) => r.cuisine || h('span.muted', '\u2014') },
  withWorkplace ? { key: 'workspace_name', label: 'Workplace', render: (r) => h('a', { href: `#/w/${r.workspace_id}`, onclick: (e) => e.stopPropagation() }, r.workspace_name) } : null,
  { key: 'address', label: 'Address', render: (r) => h('span.small', r.address || '') },
  { key: 'wins', label: 'Picked', defaultDir: 'desc' },
  { key: 'orders', label: 'Orders', defaultDir: 'desc' },
  { key: 'menus', label: 'Menus', defaultDir: 'desc' },
  { key: 'created_at', label: 'Added', defaultDir: 'desc', render: (r) => fmtDate(r.created_at) },
].filter(Boolean);

async function renderRestaurants() {
  let includeOneoff = false;
  let grouped = false;
  let rows = await api('/admin/restaurants');
  const search = h('input', { type: 'search', placeholder: 'Search name, cuisine, address or workplace\u2026', 'aria-label': 'Search restaurants' });
  const oneoff = h('input', { type: 'checkbox' });
  const body = h('div');
  const countEl = h('span');
  const viewChips = h('div.chips', { role: 'group', 'aria-label': 'View' });

  function render() {
    mount(viewChips, [[false, 'Every restaurant'], [true, 'Grouped by name']].map(([g, label]) =>
      h('button.chip', { type: 'button', 'aria-pressed': String(grouped === g), onclick: () => { grouped = g; render(); } }, label)));
    const q = search.value.trim().toLowerCase();
    const match = rows.filter((r) => !q || [r.name, r.cuisine, r.address, r.workspace_name].some((v) => (v || '').toLowerCase().includes(q)));
    if (!grouped) {
      countEl.textContent = `${match.length} restaurant${match.length === 1 ? '' : 's'}`;
      mount(body, sortableTable(restaurantColumns({ withWorkplace: true }), match, { initial: { key: 'created_at', dir: 'desc' } }));
      return;
    }
    // Same place saved by several workplaces: group by name, ignoring case and extra spaces.
    const groups = new Map();
    for (const r of match) {
      const key = r.name.toLowerCase().replace(/\s+/g, ' ').trim();
      const g = groups.get(key) || { name: r.name, workplaces: new Set(), cuisines: new Set(), wins: 0, orders: 0 };
      g.workplaces.add(r.workspace_name);
      if (r.cuisine) g.cuisines.add(r.cuisine);
      g.wins += r.wins;
      g.orders += r.orders;
      groups.set(key, g);
    }
    const list = [...groups.values()].map((g) => ({ ...g, workplace_count: g.workplaces.size, workplace_names: [...g.workplaces].join(', '), cuisine: [...g.cuisines].join(', ') }));
    countEl.textContent = `${list.length} unique name${list.length === 1 ? '' : 's'}`;
    mount(body, sortableTable([
      { key: 'name', label: 'Restaurant', render: (g) => h('b', g.name) },
      { key: 'cuisine', label: 'Cuisine' },
      { key: 'workplace_count', label: 'Saved by', defaultDir: 'desc', render: (g) => h('span', { title: g.workplace_names }, `${g.workplace_count} workplace${g.workplace_count === 1 ? '' : 's'}`) },
      { key: 'workplace_names', label: 'Workplaces', render: (g) => h('span.small', g.workplace_names) },
      { key: 'wins', label: 'Picked', defaultDir: 'desc' },
      { key: 'orders', label: 'Orders', defaultDir: 'desc' },
    ], list, { initial: { key: 'workplace_count', dir: 'desc' } }));
  }

  search.addEventListener('input', render);
  oneoff.addEventListener('change', async () => {
    includeOneoff = oneoff.checked;
    try {
      rows = await api(`/admin/restaurants${includeOneoff ? '?include_oneoff=1' : ''}`);
      render();
    } catch (err) { toastError(err); }
  });

  mount(view,
    h('div.page-head', h('div', h('h1', 'Restaurants'), h('p', 'Every restaurant saved in every workplace.'))),
    h('div.card',
      h('div.row.between', { style: { marginBottom: '12px' } }, h('div.row', viewChips, h('span.muted.small', countEl)), search),
      h('label.check.small', { style: { marginBottom: '12px' } }, oneoff, 'Include one-off picks that weren\u2019t saved'),
      body,
    ),
  );
  render();
}

async function renderPeopleSearch() {
  const input = h('input', { type: 'search', placeholder: 'Name, email or phone…', 'aria-label': 'Search people' });
  const results = h('div');
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim();
      if (!q) return mount(results, h('p.muted', 'Type to search every workplace.'));
      try {
        const rows = await api(`/admin/users?q=${encodeURIComponent(q)}`);
        mount(results, sortableTable([
          { key: 'name', label: 'Name', render: (u) => h('b', u.name) },
          { key: 'email', label: 'Email' },
          { key: 'phone', label: 'Phone', render: (u) => fmtPhone(u.phone) },
          { key: 'workspace_name', label: 'Workplace', render: (u) => h('a', { href: `#/w/${u.workspace_id}` }, u.workspace_name) },
          { key: 'role', label: 'Role' },
          { key: 'created_at', label: 'Joined', defaultDir: 'desc', render: (u) => fmtDate(u.created_at) },
        ], rows, { initial: { key: 'name', dir: 'asc' } }), rows.length === 100 ? h('p.small.muted', 'Showing the first 100 matches.') : null);
      } catch (err) { toastError(err); }
    }, 250);
  });
  mount(results, h('p.muted', 'Type to search every workplace.'));
  mount(view, h('div.page-head', h('div', h('h1', 'Find a person'), h('p', 'Search all users across every workplace.'))),
    h('div.card', h('div', { style: { marginBottom: '12px', maxWidth: '420px' } }, input), results));
  input.focus();
}

function renderLogin(message) {
  const form = h('form', { novalidate: true },
    field('Email', h('input', { type: 'email', name: 'email', autocomplete: 'email' })),
    field('Password', h('input', { type: 'password', name: 'password', autocomplete: 'current-password' })),
    h('button.btn.primary.block', { type: 'submit' }, 'Log in'),
  );
  onSubmit(form, async (data) => {
    await api('/auth/login', { method: 'POST', body: data });
    await start();
  });
  nav.hidden = true;
  mount(view, h('div.card.admin-login', h('h1', 'Admin'), message ? h('p.notice', message) : h('p.muted', 'Log in with your EatAtRandom admin account.'), form));
}

// ---------------------------------------------------------------- router
async function route() {
  const path = location.hash.replace(/^#\/?/, '');
  for (const a of nav.querySelectorAll('a[data-route]')) a.classList.toggle('active', a.dataset.route === (['people', 'restaurants'].includes(path) ? path : 'home'));
  mount(view, h('div.loading', 'Loading…'));
  try {
    const m = path.match(/^w\/(\d+)$/);
    if (m) await renderWorkplace(m[1]);
    else if (path === 'people') await renderPeopleSearch();
    else if (path === 'restaurants') await renderRestaurants();
    else await renderHome();
  } catch (err) {
    if (err.status === 401) return renderLogin('Your session ended. Please log in again.');
    mount(view, h('div.card', h('h2', 'Couldn’t load this page'), h('p.muted', err.message), h('a.btn', { href: '#/' }, 'Back to dashboard')));
  }
  window.scrollTo(0, 0);
}

async function start() {
  me = (await api('/me')).user;
  if (!me) return renderLogin();
  if (!me.is_admin) {
    nav.hidden = true;
    mount(view, h('div.card.admin-login', h('h1', 'No admin access'),
      h('p', `You’re logged in as ${me.email}, which isn’t an admin account.`),
      h('div.row', h('a.btn', { href: '/' }, 'Back to the app'),
        h('button.btn.ghost', { type: 'button', onclick: async () => { await api('/auth/logout', { method: 'POST' }); renderLogin(); } }, 'Log in as someone else'))));
    return;
  }
  nav.hidden = false;
  route();
}

window.addEventListener('hashchange', () => { if (me?.is_admin) route(); });
window.addEventListener('ear:logged-out', () => renderLogin('Your session ended. Please log in again.'));
start().catch(toastError);

