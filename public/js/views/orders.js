import { api, h, modal, toast, field, today, fmtDateTime, MEAL_LABEL } from '../ui.js';

/**
 * Modal for recording what everybody ordered from a restaurant.
 * Rows left blank are skipped. Resolves to the number of orders saved.
 * Catering spins also get a headcount and notes, which can be saved on their own.
 */
export async function recordOrders({ restaurantId, spinId = null, mealType = 'lunch' }) {
  const catering = mealType === 'catering' && spinId;
  const [restaurant, people, spin] = await Promise.all([
    api(`/restaurants/${restaurantId}`), api('/people'), catering ? api(`/spins/${spinId}`) : null,
  ]);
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
  const headcount = h('input', { type: 'number', min: 1, max: 10000, step: 1, inputmode: 'numeric', value: spin?.headcount ?? '', placeholder: 'e.g. 25' });
  const cateringNotes = h('textarea', { maxlength: 2000, rows: 3, placeholder: 'Delivery time, dietary needs, setup, who to call…' }, spin?.notes || '');
  const cateringBox = catering ? h('fieldset.catering-box',
    h('legend', 'Catering details'),
    h('div.field-row',
      field('Headcount', headcount, 'How many people to feed'),
      field('Notes', cateringNotes),
    ),
  ) : null;
  const cateringChanged = () => catering && (
    String(spin.headcount ?? '') !== headcount.value.trim() || (spin.notes || '') !== cateringNotes.value.trim());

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
      const saveDetails = cateringChanged();
      if (!payloads.length && !saveDetails) {
        errorEl.textContent = catering
          ? 'Add a headcount, notes or at least one order, or close this window.'
          : 'Type at least one order, or close this window.';
        return;
      }
      const btn = e.submitter;
      if (btn) btn.disabled = true;
      try {
        if (saveDetails) {
          await api(`/spins/${spinId}`, { method: 'PATCH', body: { headcount: headcount.value.trim(), notes: cateringNotes.value.trim() } });
        }
        for (const p of payloads) {
          await api('/orders', {
            method: 'POST',
            body: { ...p, restaurant_id: restaurantId, spin_id: spinId, ordered_on: dateInput.value, save_item: saveItems.checked, meal_type: mealType },
          });
        }
        const saved = [];
        if (saveDetails) saved.push('catering details');
        if (payloads.length) saved.push(`${payloads.length} order${payloads.length === 1 ? '' : 's'}`);
        toast(`Saved ${saved.join(' and ')}.`);
        close(payloads.length);
      } catch (err) {
        errorEl.textContent = err.message;
        if (btn) btn.disabled = false;
      }
    };
    return h('form', { onsubmit: submit },
      datalist,
      cateringBox,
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
        h('button.btn.primary', { type: 'submit' }, catering ? 'Save' : 'Save orders'),
      ),
    );
  });
}

/**
 * "Food's here!" — previews who will be told (and how), then sends.
 * Pass { spinId } or { restaurantId, orderedOn }. Resolves true if sent.
 */
export async function foodReady({ spinId, restaurantId, orderedOn }) {
  const q = spinId ? `spin_id=${spinId}` : `restaurant_id=${restaurantId}&ordered_on=${orderedOn}`;
  const p = await api(`/notify/preview?${q}`);
  if (!p.recipients.length) {
    toast('Record some orders first, then you can tell everyone the food is here.', 'error');
    return false;
  }
  const note = h('input', { type: 'text', maxlength: 200, placeholder: 'e.g. It’s in the kitchen on 3' });
  const errorEl = h('div.form-error', { role: 'alert' });
  const unreachable = p.recipients.filter((r) => !r.email && !r.text);
  const last = p.sent[0];

  return modal(`Food’s here from ${p.restaurant.name}!`, (close) => {
    const send = async (e) => {
      e.preventDefault();
      errorEl.textContent = '';
      const btn = e.submitter;
      if (btn) btn.disabled = true;
      try {
        const body = { note: note.value, ...(spinId ? { spin_id: spinId } : { restaurant_id: restaurantId, ordered_on: orderedOn }) };
        const r = await api('/notify/food-ready', { method: 'POST', body });
        const parts = [`${r.emailed} email${r.emailed === 1 ? '' : 's'}`];
        if (p.sms_enabled) parts.push(`${r.texted} text${r.texted === 1 ? '' : 's'}`);
        toast(`Sent! ${parts.join(', ')}.${r.unreachable.length ? ` Couldn’t reach: ${r.unreachable.join(', ')}.` : ''}`);
        close(true);
      } catch (err) {
        errorEl.textContent = err.message;
        if (btn) btn.disabled = false;
      }
    };
    return h('form', { onsubmit: send },
      last ? h('p.notice', `Already sent ${fmtDateTime(last.created_at)}${last.sent_by_name ? ` by ${last.sent_by_name}` : ''}. Sending again will message everyone again.`) : null,
      h('p.muted.small', 'Everyone below gets a message that their order has arrived.'),
      h('ul.list', p.recipients.map((r) => h('li',
        h('div.grow', h('b', r.name), h('div.small.muted.truncate', r.items.join(', '))),
        r.email ? h('span.tag', { title: 'Email' }, '✉ email') : null,
        r.text ? h('span.tag', { title: 'Text message' }, '💬 text') : null,
        !r.email && !r.text ? h('span.tag.unsaved', { title: 'No email on file' }, 'no contact') : null,
      ))),
      unreachable.length ? h('p.small.muted', 'People marked “no contact” don’t have an email on file. Add one on the ',
        h('a', { href: '#/people', onclick: () => close(false) }, 'People page'), '.') : null,
      h('div', { style: { marginTop: '12px' } }, field('Add a note (optional)', note)),
      errorEl,
      h('div.row', { style: { justifyContent: 'flex-end' } },
        h('button.btn.ghost', { type: 'button', onclick: () => close(false) }, 'Cancel'),
        h('button.btn.primary', { type: 'submit' }, `🔔 Tell ${p.recipients.length === 1 ? p.recipients[0].name : `all ${p.recipients.length}`}`),
      ),
    );
  });
}
