import { api, h, mount, toast, toastError, modal, confirmDialog, field, onSubmit, emptyState, fmtDate, plural } from '../ui.js';

export async function renderPeople(view) {
  let people = await api('/people');
  const listEl = h('div');

  function render() {
    if (!people.length) return mount(listEl, emptyState('🧑‍🍳', 'No one here yet.'));
    mount(listEl, h('ul.list', people.map((p) => h('li',
      h('a.grow', { href: `#/people/${p.id}`, style: { minWidth: 0 } }, h('b', p.name),
        p.has_account ? h('span.tag', { style: { marginLeft: '6px' }, title: 'Has an EatAtRandom login' }, 'account') : null,
        h('div.small.muted.truncate', p.email || (p.has_account ? '' : 'No email \u2014 won\u2019t get \u201cfood\u2019s here\u201d messages'))),
      h('span.muted.small', plural(p.order_count, 'order')),
      h('span.muted.small', { style: { minWidth: '110px', textAlign: 'right' } }, p.last_order_on ? `last ${fmtDate(p.last_order_on, { month: 'short', day: 'numeric' })}` : '—'),
      h('button.icon-btn', { type: 'button', 'aria-label': `Edit ${p.name}`, title: 'Edit', onclick: () => rename(p) }, '✎'),
      p.has_account ? null : h('button.icon-btn', { type: 'button', 'aria-label': `Remove ${p.name}`, title: 'Remove', onclick: async () => {
        if (!(await confirmDialog(`Remove ${p.name}?`, `Their ${plural(p.order_count, 'order')} will be deleted too.`, 'Remove'))) return;
        try {
          await api(`/people/${p.id}`, { method: 'DELETE' });
          people = await api('/people');
          render();
        } catch (err) { toastError(err); }
      } }, '✕'),
    ))));
  }

  async function rename(p) {
    const ok = await modal(`Edit ${p.name}`, (close) => onSubmit(h('form',
      field('Name', h('input', { type: 'text', name: 'name', value: p.name, maxlength: 80 })),
      p.has_account
        ? h('p.small.muted', `${p.name} has an account, so they manage their own email and phone under \u201cMy account\u201d.`)
        : field('Email (optional)', h('input', { type: 'email', name: 'email', value: p.email || '', maxlength: 200 }),
          'Used only to tell them when their food arrives.'),
      h('div.row', { style: { justifyContent: 'flex-end' } }, h('button.btn.primary', { type: 'submit' }, 'Save')),
    ), async (data) => {
      await api(`/people/${p.id}`, { method: 'PATCH', body: data });
      close(true);
    }));
    if (ok) {
      people = await api('/people');
      render();
    }
  }

  const addForm = onSubmit(h('form.row', { style: { alignItems: 'end' } },
    h('div', { style: { flex: 1, minWidth: '200px' } }, field('Add a person', h('input', { type: 'text', name: 'name', maxlength: 80, placeholder: 'Name' }))),
    h('div', { style: { flex: 1, minWidth: '200px' } }, field('Email (optional)', h('input', { type: 'email', name: 'email', maxlength: 200, placeholder: 'For \u201cfood\u2019s here\u201d messages' }))),
    h('button.btn.primary', { type: 'submit', style: { marginBottom: '12px' } }, 'Add'),
  ), async (data) => {
    await api('/people', { method: 'POST', body: data });
    addForm.reset();
    people = await api('/people');
    render();
    toast(`Added ${data.name.trim()}.`);
  });

  mount(view,
    h('div.page-head', h('div', h('h1', 'People'),
      h('p', 'The names orders get recorded under. Coworkers don’t need an account to be on this list.'))),
    h('div.card', addForm, listEl),
  );
  render();
}

export async function renderPerson(view, pid) {
  const people = await api('/people');
  const p = people.find((x) => x.id === Number(pid));
  if (!p) throw new Error('Person not found.');
  const orders = await api(`/orders?person_id=${p.id}&limit=1000`);

  // Favourite dish per restaurant.
  const counts = new Map();
  for (const o of orders) {
    const key = `${o.restaurant_id}|${o.item.toLowerCase()}`;
    const e = counts.get(key) || { restaurant_id: o.restaurant_id, restaurant_name: o.restaurant_name, item: o.item, n: 0 };
    e.n++;
    counts.set(key, e);
  }
  const favs = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 8);
  const places = new Set(orders.map((o) => o.restaurant_id)).size;

  mount(view,
    h('p', h('a', { href: '#/people' }, '← Everyone')),
    h('div.page-head', h('div', h('h1', p.name), h('p', `${plural(orders.length, 'order')} from ${plural(places, 'place')}`))),
    h('div.grid-2',
      h('div.card', h('h2', 'Go-to orders'),
        favs.length ? h('ul.bars', favs.map((f) => h('li',
          h('span.label', f.item, ' ', h('small', `at ${f.restaurant_name}`)),
          h('span.num', `×${f.n}`),
          h('div.track', h('div.fill', { style: { width: `${(f.n / favs[0].n) * 100}%` } })),
        ))) : h('p.muted', 'Nothing yet.')),
      h('div.card', h('h2', 'Order history'),
        orders.length ? h('div.table-wrap', h('table.table',
          h('thead', h('tr', h('th', 'Date'), h('th', 'Restaurant'), h('th', 'Order'))),
          h('tbody', orders.map((o) => h('tr',
            h('td', { style: { whiteSpace: 'nowrap' } }, fmtDate(o.ordered_on)),
            h('td', h('a', { href: `#/restaurants/${o.restaurant_id}` }, o.restaurant_name)),
            h('td', o.item)))),
        )) : emptyState('🥪', `${p.name} hasn’t had any orders recorded yet.`)),
    ),
  );
}
