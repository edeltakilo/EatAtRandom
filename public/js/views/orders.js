import { api, h, modal, toast, field, today, MEAL_LABEL } from '../ui.js';

/**
 * Modal for recording what everybody ordered from a restaurant.
 * Rows left blank are skipped. Resolves to the number of orders saved.
 */
export async function recordOrders({ restaurantId, spinId = null, mealType = 'lunch' }) {
  const [restaurant, people] = await Promise.all([api(`/restaurants/${restaurantId}`), api('/people')]);
  const usual = new Map(restaurant.usuals.map((u) => [u.person_id, u.item]));
  const listId = `items-${restaurantId}`;
  const datalist = h('datalist', { id: listId }, restaurant.items.map((i) => h('option', { value: i.name })));

  const rows = people.map((p) => ({
    person: p,
    input: h('input', {
      type: 'text', list: listId, maxlength: 200,
      placeholder: usual.get(p.id) ? `Usual: ${usual.get(p.id)}` : 'Not ordering',
      'aria-label': `${p.name}'s order`,
    }),
  }));
  const extra = h('div.order-grid');
  const addExtra = () => {
    extra.append(
      h('input', { type: 'text', placeholder: 'Name', maxlength: 80, 'data-extra': 'name', 'aria-label': 'New person name' }),
      h('input', { type: 'text', list: listId, placeholder: 'What they ordered', maxlength: 200, 'data-extra': 'item', 'aria-label': 'New person order' }),
    );
  };
  if (!people.length) addExtra();

  const dateInput = h('input', { type: 'date', value: today(), max: today() });
  const saveItems = h('input', { type: 'checkbox', checked: true });
  const errorEl = h('div.form-error', { role: 'alert' });

  return modal(`Orders from ${restaurant.name}`, (close) => {
    const fillUsuals = () => {
      let n = 0;
      for (const r of rows) {
        if (!r.input.value && usual.get(r.person.id)) {
          r.input.value = usual.get(r.person.id);
          n++;
        }
      }
      if (!n) toast('No usuals to fill in yet.');
    };
    const submit = async (e) => {
      e.preventDefault();
      errorEl.textContent = '';
      const payloads = rows.filter((r) => r.input.value.trim())
        .map((r) => ({ person_id: r.person.id, item: r.input.value.trim() }));
      const extras = [...extra.querySelectorAll('input')];
      for (let i = 0; i < extras.length; i += 2) {
        const name = extras[i].value.trim();
        const item = extras[i + 1].value.trim();
        if (name && item) payloads.push({ person_name: name, item });
        else if (name || item) {
          errorEl.textContent = 'New people need both a name and an order.';
          return;
        }
      }
      if (!payloads.length) {
        errorEl.textContent = 'Type at least one order, or close this window.';
        return;
      }
      const btn = e.submitter;
      if (btn) btn.disabled = true;
      try {
        for (const p of payloads) {
          await api('/orders', {
            method: 'POST',
            body: { ...p, restaurant_id: restaurantId, spin_id: spinId, ordered_on: dateInput.value, save_item: saveItems.checked, meal_type: mealType },
          });
        }
        toast(`Saved ${payloads.length} order${payloads.length === 1 ? '' : 's'}.`);
        close(payloads.length);
      } catch (err) {
        errorEl.textContent = err.message;
        if (btn) btn.disabled = false;
      }
    };
    return h('form', { onsubmit: submit },
      datalist,
      h('div.row.between', { style: { marginBottom: '10px' } },
        h('span.muted.small', `${MEAL_LABEL[mealType] || ''} · leave blank for anyone not ordering`),
        restaurant.usuals.length ? h('button.btn.sm', { type: 'button', onclick: fillUsuals }, 'Fill in the usuals') : null,
      ),
      rows.length ? h('div.order-grid', rows.map((r) => [h('span.who', { title: r.person.name }, r.person.name), r.input])) : null,
      h('div', { style: { marginTop: '12px' } }, extra),
      h('button.btn.ghost.sm', { type: 'button', onclick: addExtra, style: { marginTop: '6px' } }, '+ Add someone new'),
      h('div.field-row', { style: { marginTop: '14px' } },
        field('Date', dateInput),
        h('div.field', { style: { alignSelf: 'end' } }, h('label.check', saveItems, 'Add new dishes to this restaurant’s menu items')),
      ),
      errorEl,
      h('div.row', { style: { justifyContent: 'flex-end' } },
        h('button.btn.ghost', { type: 'button', onclick: () => close(0) }, 'Cancel'),
        h('button.btn.primary', { type: 'submit' }, 'Save orders'),
      ),
    );
  });
}
