// Small DOM + API helpers. All user text goes through textContent — never innerHTML.

export const MEALS = ['breakfast', 'lunch', 'dinner', 'catering'];
export const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', catering: 'Catering' };
export const PALETTE = ['#e2492f', '#f4b63f', '#4f9d69', '#3d7fb8', '#8b4a7a', '#f08a3c', '#2f8f8a', '#c9566f'];

/**
 * h('div.card#id', {onclick, class, ...attrs}, ...children)
 * Strings become text nodes; null/false children are skipped; arrays are flattened.
 */
export function h(tag, attrs, ...children) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    children.unshift(attrs);
    attrs = {};
  }
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9-]*)(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    }
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

// ---------------------------------------------------------------- API
export async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    if (res.status === 401 && !path.startsWith('/auth')) window.dispatchEvent(new Event('ear:logged-out'));
    throw err;
  }
  return data;
}

// ------------------------------------------------------------- toasts
export function toast(message, kind = 'ok') {
  const el = h(`div.toast${kind === 'error' ? '.error' : ''}`, { role: kind === 'error' ? 'alert' : 'status' }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 5000 : 3000);
}
export const toastError = (err) => toast(err?.message || String(err), 'error');

// -------------------------------------------------------------- modal
/** Opens a <dialog>. body(close) returns the content. Resolves when closed. */
export function modal(title, body, { foot } = {}) {
  return new Promise((resolve) => {
    let result;
    const close = (value) => {
      result = value;
      dlg.close();
    };
    const dlg = h('dialog.modal', { 'aria-labelledby': 'modal-title' },
      h('div.modal-head', h('h2#modal-title', title),
        h('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: () => close() }, '✕')),
      h('div.modal-body', body(close)),
      foot ? h('div.modal-foot', foot(close)) : null,
    );
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('input, select, textarea')?.focus();
  });
}

export async function confirmDialog(title, message, confirmLabel = 'Delete') {
  return modal(title, () => h('p', message), {
    foot: (close) => [
      h('button.btn.ghost', { type: 'button', onclick: () => close(false) }, 'Cancel'),
      h('button.btn.danger', { type: 'button', onclick: () => close(true) }, confirmLabel),
    ],
  });
}

// --------------------------------------------------------- formatting
export function parseDate(s) {
  if (!s) return null;
  // SQLite datetime('now') is UTC without a zone marker.
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return new Date(s.replace(' ', 'T') + 'Z');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + 'T12:00:00');
  return new Date(s);
}
export function fmtDate(s, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const d = parseDate(s);
  return d ? d.toLocaleDateString(undefined, opts) : '';
}
export function fmtDateTime(s) {
  const d = parseDate(s);
  return d ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
}
export function timeAgo(s) {
  const d = parseDate(s);
  if (!d) return 'never';
  const days = Math.floor((Date.now() - d.getTime()) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months > 1 ? 's' : ''} ago`;
  const years = Math.floor(months / 12);
  return `${years} year${years > 1 ? 's' : ''} ago`;
}
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The meals a restaurant serves (older records count as serving everything). */
export function servesList(r) {
  const list = String(r?.meals ?? MEALS.join(',')).split(',').filter((m) => MEALS.includes(m));
  return list.length ? list : MEALS;
}
export const serves = (r, meal) => servesList(r).includes(meal);

export function mealTag(meal) {
  return h(`span.tag.${meal}`, MEAL_LABEL[meal] || meal);
}

/** Chip group for picking one meal type. */
export function mealChips(value, onChange, { meals = MEALS, label = 'Meal type' } = {}) {
  const wrap = h('div.chips', { role: 'group', 'aria-label': label });
  const render = () => {
    mount(wrap, meals.map((m) => h(`button.chip.meal-${m}`, {
      type: 'button',
      'aria-pressed': String(m === value),
      onclick: () => {
        value = m;
        render();
        onChange(m);
      },
    }, MEAL_LABEL[m])));
  };
  render();
  return wrap;
}

export function emptyState(emoji, text, action) {
  return h('div.empty', h('span.big', { 'aria-hidden': 'true' }, emoji), h('p', text), action || null);
}

/** Reads a form's named inputs into an object (checkboxes → booleans). */
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

export function field(labelText, input, hint) {
  const idAttr = input.id || `f-${Math.random().toString(36).slice(2, 9)}`;
  input.id = idAttr;
  return h('div.field', h('label', { for: idAttr }, labelText), input, hint ? h('div.small.muted', hint) : null);
}

/** Submits a form with a busy state + inline error. handler may throw. */
export function onSubmit(form, handler) {
  const errorEl = h('div.form-error', { role: 'alert' });
  form.append(errorEl);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.textContent = '';
    const btn = form.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    try {
      await handler(formData(form));
    } catch (err) {
      errorEl.textContent = err.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  return form;
}

/** "+15558675309" → "(555) 867-5309"; other countries are left as stored. */
export function fmtPhone(p) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p || '');
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p || '';
}
