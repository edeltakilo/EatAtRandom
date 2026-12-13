import { api, h, mount, toast, toastError, mealChips, emptyState, field, onSubmit, serves, MEAL_LABEL } from '../ui.js';
import { Wheel, sliceColor, tickSound, winSound, confetti } from '../wheel.js';
import { session } from '../main.js';
import { recordOrders, foodReady } from './orders.js';

const MAX_WHEEL = 40;

export async function renderSpin(view) {
  const wsKey = `ear:${session.workspace.id}`;
  const store = {
    get ids() { try { return JSON.parse(localStorage.getItem(`${wsKey}:wheel`)) || []; } catch { return []; } },
    set ids(v) { localStorage.setItem(`${wsKey}:wheel`, JSON.stringify(v)); },
    get meal() { return localStorage.getItem(`${wsKey}:meal`) || 'lunch'; },
    set meal(v) { localStorage.setItem(`${wsKey}:meal`, v); },
    get sound() { return localStorage.getItem('ear:sound') !== 'off'; },
    set sound(v) { localStorage.setItem('ear:sound', v ? 'on' : 'off'); },
  };

  let restaurants = await api('/restaurants');
  const byId = () => new Map(restaurants.map((r) => [r.id, r]));
  // Drop anything that was deleted since last visit.
  let wheelIds = store.ids.filter((rid) => byId().has(rid));
  let meal = store.meal;
  // Saved places are filtered to the chosen meal unless someone asks to see them all.
  let showAllSaved = false;
  const mealPlaces = () => `${MEAL_LABEL[meal].toLowerCase()} places`;
  let lastResult = null;
  // After a spin the group either accepts the pick or respins. A respun result is
  // thrown away on the server, so it never shows up in history or stats.
  let pending = false;
  const locked = () => {
    if (pending) toast('Accept or respin the current pick first.', 'error');
    return pending;
  };

  const canvas = h('canvas', { role: 'img', 'aria-label': 'Restaurant wheel' });
  const pointer = h('div.wheel-pointer', { 'aria-hidden': 'true' });
  pointer.innerHTML = '<svg viewBox="0 0 44 56" width="44" height="56"><path d="M4 6 Q22 -4 40 6 L22 54 Z" fill="#2b1d16"/><path d="M10 9 Q22 3 34 9 L22 42 Z" fill="#fff8ee"/><circle cx="22" cy="13" r="4" fill="#e2492f"/></svg>';
  const emptyMsg = h('div.wheel-empty', 'Add at least two restaurants to fill the wheel');
  const soundBtn = h('button.btn.ghost.sm.sound-toggle', { type: 'button' });
  const renderSound = () => {
    soundBtn.textContent = store.sound ? '🔊 Sound on' : '🔇 Sound off';
    soundBtn.setAttribute('aria-pressed', String(store.sound));
  };
  soundBtn.addEventListener('click', () => { store.sound = !store.sound; renderSound(); });
  renderSound();

  const spinBtn = h('button.spin-btn', { type: 'button' }, 'SPIN!');
  const resultWrap = h('div', { 'aria-live': 'polite', style: { width: '100%', display: 'flex', justifyContent: 'center' } });
  const stage = h('div.wheel-stage', pointer, canvas, emptyMsg, soundBtn);

  const wheel = new Wheel(canvas, {
    onTick: () => {
      if (store.sound) tickSound();
      pointer.classList.remove('tick');
      void pointer.offsetWidth;
      pointer.classList.add('tick');
    },
  });

  const onWheelList = h('ul.list.on-wheel');
  const wheelCount = h('span.muted.small');
  const savedPicker = h('div.saved-picker');
  const search = h('input', { type: 'search', placeholder: 'Filter saved places…', 'aria-label': 'Filter saved restaurants' });
  search.addEventListener('input', () => renderPicker());

  function persist() {
    store.ids = wheelIds;
  }

  function renderWheel() {
    const map = byId();
    const items = wheelIds.map((rid, i) => ({ id: rid, name: map.get(rid)?.name || '?', color: sliceColor(i, wheelIds.length) }));
    wheel.setItems(items);
    emptyMsg.hidden = items.length >= 2;
    spinBtn.disabled = items.length < 2 || wheel.spinning;
    wheelCount.textContent = `${items.length} / ${MAX_WHEEL}`;

    mount(onWheelList, items.length
      ? items.map((it) => h('li',
        h('span.swatch', { style: { background: it.color } }),
        h('span.grow.truncate', it.name,
          map.get(it.id)?.saved ? null : h('span.tag.unsaved', { style: { marginLeft: '6px' } }, 'one-off'),
          serves(map.get(it.id), meal) ? null : h('span.tag.unsaved', { style: { marginLeft: '6px' }, title: `Not marked as serving ${MEAL_LABEL[meal].toLowerCase()}` }, `no ${MEAL_LABEL[meal].toLowerCase()}`)),
        h('button.icon-btn', { type: 'button', 'aria-label': `Remove ${it.name} from wheel`, title: 'Remove', disabled: wheel.spinning || null, onclick: () => {
          if (locked()) return;
          wheelIds = wheelIds.filter((x) => x !== it.id);
          persist();
          renderAll();
        } }, '✕')))
      : h('li.muted.small', 'Nothing on the wheel yet. Pick from your saved places below or add a new one.'));
  }

  const addAllBtn = h('button.btn.sm', { type: 'button', onclick: () => {
    if (wheel.spinning || locked()) return;
    const ids = restaurants.filter((r) => r.saved && serves(r, meal)).map((r) => r.id);
    if (!ids.length) return toast(`No saved ${mealPlaces()} yet. Mark which meals a place serves on the Restaurants page.`, 'error');
    const before = wheelIds.length;
    wheelIds = [...new Set([...wheelIds, ...ids])].slice(0, MAX_WHEEL);
    if (wheelIds.length === before) toast(`All your ${mealPlaces()} are already on the wheel.`);
    persist();
    renderAll();
  } });

  function renderPicker() {
    addAllBtn.textContent = `Add all ${mealPlaces()}`;
    const q = search.value.trim().toLowerCase();
    const savedAll = restaurants.filter((r) => r.saved);
    const forMeal = savedAll.filter((r) => serves(r, meal));
    const hiddenCount = savedAll.length - forMeal.length;
    const pool = showAllSaved ? savedAll : forMeal;
    const saved = pool.filter((r) => !q || r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q));
    if (!savedAll.length) {
      mount(savedPicker, h('p.muted.small', 'No saved restaurants yet. Add one below and keep “Save for later” checked.'));
      return;
    }
    const foot = hiddenCount
      ? h('div.picker-foot.small.muted',
        showAllSaved ? 'Showing every saved place. ' : `${hiddenCount} saved place${hiddenCount === 1 ? ' doesn’t' : 's don’t'} serve ${MEAL_LABEL[meal].toLowerCase()}. `,
        h('button.text-link', { type: 'button', onclick: () => { showAllSaved = !showAllSaved; renderPicker(); } },
          showAllSaved ? `Only show ${mealPlaces()}` : 'Show them anyway'))
      : null;
    const empty = saved.length ? null : h('p.muted.small', q ? 'No matches.' : `No saved ${mealPlaces()} yet.`);
    mount(savedPicker, h('div.chips', saved.map((r) => {
      const on = wheelIds.includes(r.id);
      return h('button.chip', {
        type: 'button', 'aria-pressed': String(on), title: r.cuisine || r.name,
        onclick: () => toggle(r.id),
      }, on ? `✓ ${r.name}` : r.name);
    })), empty, foot);
  }

  function toggle(rid) {
    if (wheel.spinning || locked()) return;
    if (wheelIds.includes(rid)) wheelIds = wheelIds.filter((x) => x !== rid);
    else if (wheelIds.length >= MAX_WHEEL) return toast(`The wheel holds up to ${MAX_WHEEL} places.`, 'error');
    else wheelIds = [...wheelIds, rid];
    persist();
    renderAll();
  }

  function renderAll() {
    renderWheel();
    renderPicker();
  }

  // Add-a-new-place form.
  const addForm = onSubmit(h('form',
    field('Restaurant name', h('input', { type: 'text', name: 'name', maxlength: 120, placeholder: 'e.g. Taco Palace', autocomplete: 'off' })),
    h('div.row.between',
      h('label.check', h('input', { type: 'checkbox', name: 'saved', checked: true }), 'Save for later'),
      h('button.btn.primary.sm', { type: 'submit' }, 'Add to wheel'),
    ),
  ), async (data) => {
    if (pending) throw new Error('Accept or respin the current pick first.');
    if (wheelIds.length >= MAX_WHEEL) throw new Error(`The wheel holds up to ${MAX_WHEEL} places.`);
    const r = await api('/restaurants', { method: 'POST', body: { name: data.name, saved: data.saved } });
    restaurants = [...restaurants, { ...r, win_count: 0, order_count: 0 }];
    wheelIds = [...wheelIds, r.id];
    persist();
    addForm.reset();
    addForm.querySelector('input[name=saved]').checked = true;
    renderAll();
  });


  async function spin({ respin = false } = {}) {
    if (wheel.spinning || wheelIds.length < 2) return;
    spinBtn.disabled = true;
    const body = { restaurant_ids: wheelIds, meal_type: meal };
    if (respin && lastResult) body.respin_of = lastResult.spin_id;
    resultWrap.replaceChildren();
    let res;
    try {
      res = await api('/spins', { method: 'POST', body });
    } catch (err) {
      spinBtn.disabled = false;
      if (respin) showResult();
      return toastError(err);
    }
    spinBtn.hidden = true;
    renderWheel();
    await wheel.spinTo(res.winner_index);
    renderWheel();
    wheel.idle = false; // keep the winner under the pointer
    wheel.winner = res.winner_index;
    wheel.draw();
    if (store.sound) winSound();
    confetti();
    lastResult = { ...res, meal: body.meal_type };
    pending = true;
    showResult();
    resultWrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  spinBtn.addEventListener('click', () => spin());

  function accept() {
    pending = false;
    spinBtn.hidden = false;
    spinBtn.disabled = false;
    spinBtn.textContent = 'SPIN AGAIN';
    showResult();
  }

  function showResult() {
    const res = lastResult;
    const meal = res.meal;
    const respinNote = res.respins ? h('div.respins', `after ${res.respins} respin${res.respins === 1 ? '' : 's'}`) : null;
    if (pending) {
      mount(resultWrap, h('div.winner-card',
        h('div.eyebrow', `${MEAL_LABEL[meal]} is at…`),
        h('h2', res.winner.name),
        respinNote,
        h('div.row',
          h('button.btn.accept', { type: 'button', onclick: accept }, '✅ Accept'),
          h('button.btn', { type: 'button', onclick: () => spin({ respin: true }) }, '🔄 Respin'),
        ),
      ));
      return;
    }
    let ordered = false;
    const foodBtn = h('button.btn', { type: 'button', hidden: true, onclick: async () => {
      try {
        await foodReady({ spinId: res.spin_id });
      } catch (err) { toastError(err); }
    } }, '🔔 Food\u2019s here!');
    mount(resultWrap, h('div.winner-card',
      h('div.eyebrow', `${MEAL_LABEL[meal]} is at…`),
      h('h2', res.winner.name),
      respinNote,
      h('div.row',
        h('button.btn.primary', { type: 'button', onclick: async () => {
          try {
            const n = await recordOrders({ restaurantId: res.winner.id, spinId: res.spin_id, mealType: meal });
            if (n) ordered = true;
            foodBtn.hidden = !ordered;
          } catch (err) { toastError(err); }
        } }, meal === 'catering' ? '📝 Headcount & orders' : '📝 Record orders'),
        foodBtn,
        h('a.btn', { href: `#/restaurants/${res.winner.id}` }, 'Menus & usuals'),
      ),
    ));
  }

  const left = h('div.stack',
    h('div.card',
      h('div.row.between', h('h3', { style: { margin: 0 } }, 'What are we eating?')),
      h('div', { style: { marginTop: '10px' } }, mealChips(meal, (m) => {
        meal = m;
        store.meal = m;
        showAllSaved = false;
        // Mid-spin or while a pick is waiting, leave the wheel alone.
        if (wheel.spinning || pending) renderPicker();
        else renderAll();
      })),
    ),
    h('div.card',
      h('div.row.between', h('h3', { style: { margin: 0 } }, 'On the wheel'), wheelCount),
      onWheelList,
      h('div.row', { style: { marginTop: '6px' } },
        addAllBtn,
        h('button.btn.ghost.sm', { type: 'button', onclick: () => {
          if (wheel.spinning || locked()) return;
          wheelIds = [];
          persist();
          renderAll();
        } }, 'Clear'),
      ),
    ),
    h('div.card',
      h('h3', 'Your saved places'),
      h('div', { style: { marginBottom: '10px' } }, search),
      savedPicker,
    ),
    h('div.card', h('h3', 'Add a new place'), addForm),
  );

  mount(view,
    h('div.page-head',
      h('div', h('div.eyebrow', session.workspace.name), h('h1', 'Spin the wheel'),
        h('p', 'Load up the wheel, hit spin, and let fate choose.')),
    ),
    h('div.spin-layout', left, h('div.wheel-col', stage, spinBtn, resultWrap)),
  );
  if (!restaurants.length) {
    left.prepend(h('div.card', emptyState('🥡', 'Welcome! Add a few places your team likes below, then give the wheel a spin.')));
  }
  renderAll();

  const onKey = (e) => {
    if (e.code === 'Space' && e.target === document.body && !pending) {
      e.preventDefault();
      spin();
    }
  };
  document.addEventListener('keydown', onKey);
  return () => {
    wheel.destroy();
    document.removeEventListener('keydown', onKey);
  };
}
