import {
  api, h, mount, toast, toastError, modal, confirmDialog, field, onSubmit, emptyState, mealTag, mealChips,
  fmtDate, timeAgo, plural, today, servesList, MEALS, MEAL_LABEL, PALETTE,
} from '../ui.js';
import { recordOrders, foodReady } from './orders.js';

function restaurantForm(r = {}) {
  return h('form', { novalidate: true },
    field('Name', h('input', { type: 'text', name: 'name', value: r.name || '', maxlength: 120, required: true })),
    h('div.field-row',
      field('Cuisine', h('input', { type: 'text', name: 'cuisine', value: r.cuisine || '', maxlength: 60, placeholder: 'Thai, pizza, deli…' })),
      field('Phone', h('input', { type: 'tel', name: 'phone', value: r.phone || '', maxlength: 40 })),
    ),
    field('Address', h('input', { type: 'text', name: 'address', value: r.address || '', maxlength: 200 })),
    field('Website or online ordering link', h('input', { type: 'url', name: 'website', value: r.website || '', maxlength: 300, placeholder: 'https://' })),
    h('fieldset.serves',
      h('legend', 'Serves'),
      h('div.serves-row', MEALS.map((m) => h('label.check',
        h('input', { type: 'checkbox', name: `meal_${m}`, checked: servesList(r).includes(m) }), MEAL_LABEL[m]))),
      h('div.small.muted', 'The wheel uses this to suggest places for each meal.'),
    ),
    field('Notes', h('textarea', { name: 'notes', maxlength: 1000, placeholder: 'Closed Mondays, ask for extra napkins…' }, r.notes || '')),
    h('label.check', { style: { marginBottom: '8px' } }, h('input', { type: 'checkbox', name: 'saved', checked: r.saved ?? true }), 'Keep on our saved list'),
  );
}

async function editRestaurant(r) {
  return modal(r.id ? `Edit ${r.name}` : 'Add a restaurant', (close) => {
    const form = restaurantForm(r);
    form.append(h('div.row', { style: { justifyContent: 'flex-end' } },
      h('button.btn.ghost', { type: 'button', onclick: () => close(null) }, 'Cancel'),
      h('button.btn.primary', { type: 'submit' }, r.id ? 'Save changes' : 'Add restaurant')));
    return onSubmit(form, async (raw) => {
      const data = { ...raw, meals: MEALS.filter((m) => raw[`meal_${m}`]) };
      for (const m of MEALS) delete data[`meal_${m}`];
      if (!data.meals.length) throw new Error('Pick at least one meal this place serves.');
      const saved = r.id
        ? await api(`/restaurants/${r.id}`, { method: 'PATCH', body: data })
        : await api('/restaurants', { method: 'POST', body: data });
      close(saved);
    });
  });
}

// ------------------------------------------------------------------ list
export async function renderRestaurants(view) {
  let all = await api('/restaurants');
  let filter = 'saved';
  const q = h('input', { type: 'search', placeholder: 'Search restaurants…', 'aria-label': 'Search restaurants' });
  const grid = h('div');
  const filterWrap = h('div.chips', { role: 'group', 'aria-label': 'Show' });

  function render() {
    mount(filterWrap, [['saved', 'Saved'], ['oneoff', 'One-off'], ['all', 'All']].map(([k, label]) =>
      h('button.chip', { type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; render(); } }, label)));
    const term = q.value.trim().toLowerCase();
    const list = all.filter((r) =>
      (filter === 'all' || (filter === 'saved' ? r.saved : !r.saved)) &&
      (!term || [r.name, r.cuisine, r.address].some((s) => s.toLowerCase().includes(term))));
    if (!all.length) {
      mount(grid, h('div.card', emptyState('🍜', 'No restaurants yet. Add the places your team orders from.',
        h('button.btn.primary', { type: 'button', onclick: add }, '+ Add restaurant'))));
      return;
    }
    if (!list.length) return mount(grid, h('p.muted', 'No restaurants match.'));
    mount(grid, h('div.r-grid', list.map((r, i) => h('a.r-card', { href: `#/restaurants/${r.id}`, style: { '--accent': PALETTE[i % PALETTE.length] } },
      h('div.row.between', h('h3.truncate', r.name), r.saved ? null : h('span.tag.unsaved', 'one-off')),
      h('div.muted.small.truncate', [r.cuisine, r.address].filter(Boolean).join(' · ') || ' '),
      servesList(r).length < MEALS.length ? h('div.serves-tags', servesList(r).map((m) => mealTag(m))) : null,
      h('div.meta',
        h('span', h('b', r.win_count), ' wins'),
        h('span', h('b', r.order_count), ' orders'),
        h('span', h('b', r.menu_count), ' menus'),
        h('span', r.last_won_at ? `last ${timeAgo(r.last_won_at)}` : 'never picked'),
      ),
    ))));
  }
  q.addEventListener('input', render);

  async function add() {
    const r = await editRestaurant({});
    if (r) {
      toast(`Added ${r.name}.`);
      all = await api('/restaurants');
      render();
    }
  }

  mount(view,
    h('div.page-head',
      h('div', h('h1', 'Restaurants'), h('p', 'Your workplace’s go-to spots, their menus, and who ordered what.')),
      h('button.btn.primary', { type: 'button', onclick: add }, '+ Add restaurant'),
    ),
    h('div.toolbar', q, filterWrap),
    grid,
  );
  render();
}

// ---------------------------------------------------------------- detail
export async function renderRestaurant(view, rid) {
  let r = await api(`/restaurants/${rid}`);
  let menuMeal = MEALS.find((m) => r.menus.some((x) => x.meal_type === m)) || 'lunch';
  let itemMeal = 'all';

  async function reload() {
    r = await api(`/restaurants/${rid}`);
    render();
  }

  // ---- menus
  function menusCard() {
    const counts = Object.fromEntries(MEALS.map((m) => [m, r.menus.filter((x) => x.meal_type === m).length]));
    const tabs = h('div.chips.menu-tabs', { role: 'tablist', 'aria-label': 'Menu type' }, MEALS.map((m) =>
      h(`button.chip.meal-${m}`, { type: 'button', role: 'tab', 'aria-selected': String(m === menuMeal), 'aria-pressed': String(m === menuMeal), onclick: () => { menuMeal = m; render(); } },
        `${MEAL_LABEL[m]}${counts[m] ? ` (${counts[m]})` : ''}`)));
    const files = r.menus.filter((m) => m.meal_type === menuMeal);

    const input = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg,image/webp,image/gif', multiple: true });
    const zone = h('label.dropzone', input,
      h('div', h('b', `Upload a ${MEAL_LABEL[menuMeal].toLowerCase()} menu`)),
      h('div.small', 'PDF or photo, up to 15 MB. Drop files here or click to choose.'));
    const upload = async (fileList) => {
      const list = [...fileList];
      if (!list.length) return;
      zone.classList.add('over');
      try {
        for (const f of list) {
          const form = new FormData();
          form.append('meal_type', menuMeal);
          form.append('file', f);
          await api(`/restaurants/${rid}/menus`, { method: 'POST', form });
        }
        toast(`Uploaded ${plural(list.length, 'menu')}.`);
        await reload();
      } catch (err) {
        toastError(err);
        zone.classList.remove('over');
      }
    };
    input.addEventListener('change', () => upload(input.files));
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); upload(e.dataTransfer.files); });

    return h('div.card',
      h('h2', 'Menus'),
      tabs,
      files.length
        ? h('div.menu-files', { style: { marginBottom: '14px' } }, files.map((m) => {
          const url = `/api/menus/${m.id}/file`;
          const isImg = m.mime_type.startsWith('image/');
          const move = h('select', { 'aria-label': 'Move menu to', style: { padding: '2px 4px', fontSize: '.75rem', width: 'auto' } },
            MEALS.map((x) => h('option', { value: x, selected: x === m.meal_type || null }, MEAL_LABEL[x])));
          move.addEventListener('change', async () => {
            try {
              await api(`/menus/${m.id}`, { method: 'PATCH', body: { meal_type: move.value } });
              toast(`Moved to ${MEAL_LABEL[move.value]}.`);
              reload();
            } catch (err) { toastError(err); }
          });
          return h('div.menu-file',
            h('a.thumb', { href: url, target: '_blank', rel: 'noopener', title: `Open ${m.original_name}` },
              isImg ? h('img', { src: url, alt: m.original_name, loading: 'lazy' }) : h('span.pdf', '📄')),
            h('div.cap', h('span.grow.truncate', { title: m.original_name, style: { flex: 1 } }, m.original_name),
              h('button.icon-btn', { type: 'button', 'aria-label': `Delete ${m.original_name}`, onclick: async () => {
                if (!(await confirmDialog('Delete menu?', `Remove “${m.original_name}”?`))) return;
                try {
                  await api(`/menus/${m.id}`, { method: 'DELETE' });
                  reload();
                } catch (err) { toastError(err); }
              } }, '🗑')),
            h('div.cap', move),
          );
        }))
        : h('p.muted.small', `No ${MEAL_LABEL[menuMeal].toLowerCase()} menus yet.`),
      zone,
    );
  }

  // ---- menu items
  function itemsCard() {
    const items = r.items.filter((i) => itemMeal === 'all' || i.meal_type === itemMeal);
    const filter = h('div.chips', { style: { marginBottom: '8px' } },
      ['all', ...MEALS].map((m) => h(`button.chip${m === 'all' ? '' : `.meal-${m}`}`, { type: 'button', 'aria-pressed': String(m === itemMeal), onclick: () => { itemMeal = m; render(); } }, m === 'all' ? 'All' : MEAL_LABEL[m])));
    let newMeal = itemMeal === 'all' ? 'lunch' : itemMeal;
    const form = onSubmit(h('form',
      h('div.row', { style: { alignItems: 'end', flexWrap: 'nowrap' } },
        h('div', { style: { flex: 2 } }, field('Dish', h('input', { type: 'text', name: 'name', maxlength: 120, placeholder: 'e.g. Pad see ew' }))),
        h('div', { style: { flex: 1 } }, field('Price', h('input', { type: 'text', name: 'price', maxlength: 20, placeholder: '$12' }))),
      ),
      h('div.row.between', mealChips(newMeal, (m) => { newMeal = m; }), h('button.btn.sm.primary', { type: 'submit' }, 'Add dish')),
    ), async (data) => {
      await api(`/restaurants/${rid}/items`, { method: 'POST', body: { ...data, meal_type: newMeal } });
      await reload();
    });

    return h('div.card',
      h('h2', 'Menu items'),
      h('p.muted.small', 'Dishes people order here. Typing an order also offers these as suggestions.'),
      filter,
      items.length
        ? h('ul.list', items.map((i) => h('li',
          h('div.grow', h('div.truncate', h('b', i.name), i.price ? h('span.muted', ` · ${i.price}`) : null),
            h('div.small.muted', mealTag(i.meal_type), ` ordered ${plural(i.times_ordered, 'time')}`)),
          h('button.icon-btn', { type: 'button', 'aria-label': `Delete ${i.name}`, onclick: async () => {
            try {
              await api(`/items/${i.id}`, { method: 'DELETE' });
              reload();
            } catch (err) { toastError(err); }
          } }, '✕'))))
        : h('p.muted.small', 'No dishes saved yet.'),
      h('hr', { style: { border: 0, borderTop: '1px solid var(--line)', margin: '14px 0' } }),
      form,
    );
  }

  // ---- orders
  function ordersCard() {
    return h('div.card',
      h('div.row.between', h('h2', { style: { margin: 0 } }, 'Who ordered what'),
        h('div.row',
          r.orders.some((o) => o.ordered_on === today()) ? h('button.btn.sm', { type: 'button', title: 'Tell everyone who ordered from here today', onclick: async () => {
            try {
              await foodReady({ restaurantId: r.id, orderedOn: today() });
            } catch (err) { toastError(err); }
          } }, '🔔 Food\u2019s here') : null,
          h('button.btn.primary.sm', { type: 'button', onclick: async () => {
            if (await recordOrders({ restaurantId: r.id }).catch(toastError)) reload();
          } }, '+ Record orders'))),
      r.usuals.length
        ? h('div', { style: { marginTop: '14px' } }, h('h3', 'The usuals'),
          h('ul.list', r.usuals.map((u) => h('li',
            h('a.grow.truncate', { href: `#/people/${u.person_id}` }, h('b', u.person_name)),
            h('span.truncate', { style: { maxWidth: '60%' } }, u.item))))) : null,
      h('h3', { style: { marginTop: '18px' } }, 'Order history'),
      r.orders.length
        ? h('div.table-wrap', h('table.table',
          h('thead', h('tr', h('th', 'Date'), h('th', 'Person'), h('th', 'Order'), h('th', ''))),
          h('tbody', r.orders.map((o) => h('tr',
            h('td', { style: { whiteSpace: 'nowrap' } }, fmtDate(o.ordered_on)),
            h('td', h('a', { href: `#/people/${o.person_id}` }, o.person_name)),
            h('td', o.item, o.notes ? h('div.small.muted', o.notes) : null),
            h('td', h('button.icon-btn', { type: 'button', 'aria-label': 'Delete order', onclick: async () => {
              if (!(await confirmDialog('Delete order?', `${o.person_name}: ${o.item}`))) return;
              try {
                await api(`/orders/${o.id}`, { method: 'DELETE' });
                reload();
              } catch (err) { toastError(err); }
            } }, '✕'))))),
        ))
        : h('p.muted.small', 'No orders recorded yet.'),
    );
  }

  function render() {
    const info = [r.cuisine, r.address, r.phone].filter(Boolean);
    mount(view,
      h('p', h('a', { href: '#/restaurants' }, '← All restaurants')),
      h('div.page-head.detail-head',
        h('div',
          h('h1', r.name, ' ', r.saved ? null : h('span.tag.unsaved', 'one-off')),
          h('div.meta',
            info.map((s) => h('span', s)),
            r.website ? h('a', { href: r.website, target: '_blank', rel: 'noopener noreferrer' }, 'Website ↗') : null,
            h('span', `Picked ${plural(r.win_count, 'time')}`),
          ),
          h('div.serves-tags', h('span.small.muted', 'Serves '), servesList(r).map((m) => mealTag(m))),
          r.notes ? h('p.muted', { style: { marginTop: '8px', whiteSpace: 'pre-wrap' } }, r.notes) : null,
        ),
        h('div.row',
          h('button.btn.sm', { type: 'button', onclick: async () => {
            try {
              await api(`/restaurants/${r.id}`, { method: 'PATCH', body: { saved: !r.saved } });
              toast(r.saved ? 'Removed from saved list.' : 'Saved for later.');
              reload();
            } catch (err) { toastError(err); }
          } }, r.saved ? '☆ Unsave' : '★ Save for later'),
          h('button.btn.sm', { type: 'button', onclick: async () => { if (await editRestaurant(r)) reload(); } }, 'Edit'),
          h('button.btn.sm.danger', { type: 'button', onclick: async () => {
            if (!(await confirmDialog(`Delete ${r.name}?`, 'This also deletes its menus, dishes and order history. Past spins keep the name.'))) return;
            try {
              await api(`/restaurants/${r.id}`, { method: 'DELETE' });
              toast(`Deleted ${r.name}.`);
              location.hash = '#/restaurants';
            } catch (err) { toastError(err); }
          } }, 'Delete'),
        ),
      ),
      h('div.grid-2', h('div.stack', menusCard(), itemsCard()), ordersCard()),
    );
  }
  render();
}
