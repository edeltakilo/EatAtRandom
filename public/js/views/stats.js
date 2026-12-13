import { api, h, mount, emptyState, timeAgo, MEAL_LABEL, PALETTE } from '../ui.js';

const MEAL_COLOR = { breakfast: '#f4b63f', lunch: '#e2492f', dinner: '#8b4a7a', catering: '#4f9d69' };

function bars(rows, { label, value, sub, color, fmt = (v) => v, link }) {
  if (!rows.length) return h('p.muted.small', 'Not enough data yet.');
  const max = Math.max(...rows.map(value), 1);
  return h('ul.bars', rows.map((r, i) => {
    const text = h('span', label(r), sub ? h('small', ' ', sub(r)) : null);
    return h('li',
      h('span.label', link?.(r) ? h('a', { href: link(r), style: { color: 'inherit', textDecoration: 'none' } }, text) : text),
      h('span.num', fmt(value(r))),
      h('div.track', h('div.fill', { style: { width: `${(value(r) / max) * 100}%`, background: color ? color(r, i) : PALETTE[i % PALETTE.length] } })),
    );
  }));
}

/** "Download for Excel" links for orders and spins (CSV opens in Excel, Numbers and Google Sheets). */
export function exportButtons() {
  const tz = new Date().getTimezoneOffset();
  return h('div.row',
    h('a.btn.sm', { href: '/api/export/orders.csv', download: '', title: 'Every recorded order, as a spreadsheet' }, '⬇ Orders spreadsheet'),
    h('a.btn.sm', { href: `/api/export/spins.csv?tz=${tz}`, download: '', title: 'Every spin, as a spreadsheet' }, '⬇ Spins spreadsheet'),
  );
}

function card(title, sub, body) {
  return h('div.card', h('h2', title), sub ? h('p.muted.small', sub) : null, body);
}

export async function renderStats(view) {
  const s = await api('/stats');
  const t = s.totals;

  const kpis = h('div.kpis', [
    [t.spins, 'Spins'],
    [t.distinct_winners, 'Places visited'],
    [t.orders, 'Orders recorded'],
    [t.restaurants, 'Saved restaurants'],
    [t.people, 'People'],
  ].map(([v, l]) => h('div.kpi', h('div.v', v), h('div.l', l))));

  if (!t.spins && !t.orders) {
    mount(view,
      h('div.page-head', h('div', h('h1', 'Stats'), h('p', 'Numbers on where your team eats and what it orders.'))),
      kpis,
      h('div.card', emptyState('📊', 'Spin the wheel and record some orders, and the stats will show up here.',
        h('a.btn.primary', { href: '#/spin' }, 'Spin the wheel'))),
    );
    return;
  }

  const weekdayMax = Math.max(...s.by_weekday.map((d) => d.spins), 1);
  const weekdays = h('div.cols', s.by_weekday.map((d) => h('div.col',
    h('span.n', d.spins || ''),
    h('div.bar', { style: { height: `${(d.spins / weekdayMax) * 100}%` }, title: `${d.day}: ${d.spins}` }),
    h('span.cap', d.day))));

  const monthMax = Math.max(...s.by_month.map((d) => d.spins), 1);
  const months = s.by_month.length ? h('div.cols', s.by_month.map((d) => {
    const label = new Date(`${d.month}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short' });
    return h('div.col', h('span.n', d.spins), h('div.bar', { style: { height: `${(d.spins / monthMax) * 100}%`, background: 'var(--basil)' } }), h('span.cap', label));
  })) : h('p.muted.small', 'Not enough data yet.');

  mount(view,
    h('div.page-head', h('div', h('h1', 'Stats'), h('p', 'Numbers on where your team eats and what it orders.')), exportButtons()),
    kpis,
    h('div.grid-3',
      card('Most visited', 'Times each place won the wheel.',
        bars(s.most_visited, { label: (r) => r.name, value: (r) => r.visits, sub: (r) => `· ${timeAgo(r.last_visit)}`, link: (r) => r.restaurant_id && `#/restaurants/${r.restaurant_id}` })),
      card('Most ordered dishes', null,
        bars(s.most_ordered_items, { label: (r) => r.item, sub: (r) => `at ${r.restaurant_name}`, value: (r) => r.times, fmt: (v) => `×${v}`, link: (r) => `#/restaurants/${r.restaurant_id}` })),
      card('Biggest eaters', 'Most orders recorded.',
        bars(s.top_eaters, { label: (r) => r.name, sub: (r) => `· ${r.places} place${r.places === 1 ? '' : 's'}`, value: (r) => r.orders, link: (r) => `#/people/${r.person_id}` })),
      card('Everyone’s go-to', 'Each person’s most-ordered dish.',
        s.favorites.length ? h('ul.list', s.favorites.map((f) => h('li',
          h('b', { style: { minWidth: '90px' } }, f.name),
          h('span.grow.truncate', f.item, h('span.muted.small', ` at ${f.restaurant_name}`)),
          h('span.muted.small', `×${f.times}`)))) : h('p.muted.small', 'Not enough data yet.')),
      card('Most orders by restaurant', null,
        bars(s.most_ordered_from, { label: (r) => r.name, sub: (r) => `· ${r.days} day${r.days === 1 ? '' : 's'}`, value: (r) => r.orders, link: (r) => `#/restaurants/${r.restaurant_id}` })),
      card('Meals', 'Spins by meal type.',
        bars(s.meal_types, { label: (r) => MEAL_LABEL[r.meal_type] || r.meal_type, value: (r) => r.spins, color: (r) => MEAL_COLOR[r.meal_type] })),
      card('Spins by weekday', null, weekdays),
      card('Spins by month', 'Last 12 months.', months),
      card('Luckiest on the wheel', 'Won more often than fair odds predict.',
        bars(s.luckiest, { label: (r) => r.name, sub: (r) => `· ${r.wins} won vs ${r.expected} expected`, value: (r) => r.luck, fmt: (v) => `+${v.toFixed(1)}`, color: () => 'var(--basil)' })),
      card('Unluckiest', 'Keeps landing on the wheel, rarely wins.',
        bars(s.unluckiest, { label: (r) => r.name, sub: (r) => `· ${r.wins} won vs ${r.expected} expected`, value: (r) => -r.luck, fmt: (v) => `\u2212${v.toFixed(1)}`, color: () => 'var(--ink-3)' })),
      card('Overdue', 'Saved places that haven’t won in a while.',
        s.overdue.length ? h('ul.list', s.overdue.map((r) => h('li',
          h('a.grow.truncate', { href: `#/restaurants/${r.id}` }, r.name),
          h('span.muted.small', r.last_visit ? timeAgo(r.last_visit) : 'never')))) : h('p.muted.small', 'Nothing saved yet.')),
    ),
  );
}
