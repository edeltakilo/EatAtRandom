import { api, h, mount, toast, toastError, confirmDialog, emptyState, mealTag, parseDate, fmtDateTime, plural, MEALS, MEAL_LABEL } from '../ui.js';
import { recordOrders, foodReady } from './orders.js';
import { exportButtons } from './stats.js';

export async function renderHistory(view) {
  let spins = await api('/spins?limit=500');
  let filter = 'all';
  const listEl = h('div');
  const filterWrap = h('div.chips', { role: 'group', 'aria-label': 'Filter by meal' });

  async function reload() {
    spins = await api('/spins?limit=500');
    render();
  }

  async function ordersFor(spin, el) {
    const orders = await api(`/orders?spin_id=${spin.id}`);
    mount(el, orders.length
      ? h('ul', orders.map((o) => h('li', h('b', o.person_name), ': ', o.item)))
      : h('span.muted', 'No orders recorded.'));
  }

  function render() {
    mount(filterWrap, ['all', ...MEALS].map((m) => h(`button.chip${m === 'all' ? '' : `.meal-${m}`}`, {
      type: 'button', 'aria-pressed': String(filter === m), onclick: () => { filter = m; render(); },
    }, m === 'all' ? 'All' : MEAL_LABEL[m])));
    const list = spins.filter((s) => filter === 'all' || s.meal_type === filter);
    if (!list.length) {
      return mount(listEl, emptyState('🎡', spins.length ? 'No spins for that meal yet.' : 'No spins yet — head to the wheel!',
        spins.length ? null : h('a.btn.primary', { href: '#/spin' }, 'Spin the wheel')));
    }
    mount(listEl, list.map((s) => {
      const d = parseDate(s.created_at);
      const ordersEl = h('div.spin-orders');
      if (s.order_count) ordersFor(s, ordersEl).catch(() => {});
      return h('div.spin-row',
        h('div.date-badge', { title: fmtDateTime(s.created_at) },
          h('div.m', d.toLocaleDateString(undefined, { month: 'short' })), h('div.d', d.getDate())),
        h('div', { style: { minWidth: 0 } },
          h('div', s.restaurant_id ? h('a', { href: `#/restaurants/${s.restaurant_id}` }, h('b', s.restaurant_name)) : h('b', s.restaurant_name), ' ', mealTag(s.meal_type)),
          h('div.small.muted', `${fmtDateTime(s.created_at)} · beat ${plural(s.candidates.length - 1, 'other')}${s.respins ? ` · after ${plural(s.respins, 'respin')}` : ''}${s.spun_by_name ? ` · spun by ${s.spun_by_name}` : ''}`),
          h('div.small.muted.truncate', { title: s.candidates.map((c) => c.name).join(', ') }, 'On the wheel: ', s.candidates.map((c) => c.name).join(', ')),
          s.headcount || s.notes ? h('div.small.catering-info',
            s.headcount ? h('b', `🍽 Feeds ${s.headcount}`) : null,
            s.headcount && s.notes ? ' · ' : null,
            s.notes || null) : null,
        ),
        h('div.row',
          s.restaurant_id ? h('button.btn.sm', { type: 'button', onclick: async () => {
            try {
              await recordOrders({ restaurantId: s.restaurant_id, spinId: s.id, mealType: s.meal_type });
              reload();
            } catch (err) { toastError(err); }
          } }, s.order_count ? `Orders (${s.order_count})` : s.meal_type === 'catering' ? 'Catering details' : 'Record orders') : null,
          s.order_count && s.restaurant_id ? h('button.btn.sm', { type: 'button', title: 'Tell everyone on this order the food has arrived', onclick: async () => {
            try {
              await foodReady({ spinId: s.id });
            } catch (err) { toastError(err); }
          } }, '🔔 Food\u2019s here') : null,
          h('button.icon-btn', { type: 'button', 'aria-label': 'Delete spin', title: 'Delete from history', onclick: async () => {
            if (!(await confirmDialog('Delete this spin?', `${s.restaurant_name} on ${fmtDateTime(s.created_at)}. Orders stay on record.`))) return;
            try {
              await api(`/spins/${s.id}`, { method: 'DELETE' });
              toast('Spin deleted.');
              reload();
            } catch (err) { toastError(err); }
          } }, '✕'),
        ),
        ordersEl,
      );
    }));
  }

  mount(view,
    h('div.page-head', h('div', h('h1', 'Past winners'), h('p', 'Every spin, what was on the wheel, and what people ordered.')), exportButtons()),
    h('div.toolbar', filterWrap),
    h('div.card', listEl),
  );
  render();
}
