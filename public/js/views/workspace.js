import { api, h, mount, toast, toastError, field, onSubmit, fmtDate } from '../ui.js';
import { session, refreshSession } from '../main.js';

export async function renderWorkspace(view) {
  const members = await api('/workspace/members');
  const ws = session.workspace;
  const isOwner = session.user.role === 'owner';
  const inviteLink = () => `${location.origin}/?invite=${encodeURIComponent(session.workspace.invite_code)}`;
  const codeEl = h('span.code', ws.invite_code);

  const copy = async (text, msg) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg);
    } catch {
      toast('Couldn’t copy — select and copy it manually.', 'error');
    }
  };

  const nameForm = isOwner ? onSubmit(h('form.row', { style: { alignItems: 'end' } },
    h('div', { style: { flex: 1, minWidth: '200px' } }, field('Workplace name', h('input', { type: 'text', name: 'name', value: ws.name, maxlength: 80 }))),
    h('button.btn', { type: 'submit', style: { marginBottom: '12px' } }, 'Rename'),
  ), async (data) => {
    await api('/workspace', { method: 'PATCH', body: data });
    await refreshSession();
    toast('Workplace renamed.');
  }) : null;

  mount(view,
    h('div.page-head', h('div', h('div.eyebrow', 'Workplace'), h('h1', ws.name),
      h('p', `Created ${fmtDate(ws.created_at)} · signed in as ${session.user.name}`)),
      h('button.btn', { type: 'button', onclick: async () => {
        try {
          await api('/auth/logout', { method: 'POST' });
        } catch (err) { toastError(err); }
        window.dispatchEvent(new Event('ear:logged-out'));
      } }, 'Log out')),
    h('div.grid-2',
      h('div.card',
        h('h2', 'Invite your coworkers'),
        h('p.muted', 'EatAtRandom is free for your whole workplace. Share this code or link and teammates can create their own logins.'),
        h('div.row', codeEl, h('button.btn.sm', { type: 'button', onclick: () => copy(session.workspace.invite_code, 'Code copied.') }, 'Copy code')),
        h('div.row', { style: { marginTop: '12px' } },
          h('button.btn.primary.sm', { type: 'button', onclick: () => copy(inviteLink(), 'Invite link copied.') }, 'Copy invite link'),
          isOwner ? h('button.btn.ghost.sm', { type: 'button', onclick: async () => {
            try {
              const { invite_code: code } = await api('/workspace/invite-code', { method: 'POST' });
              await refreshSession();
              codeEl.textContent = code;
              toast('New code created. The old one no longer works.');
            } catch (err) { toastError(err); }
          } }, 'Make a new code') : null,
        ),
        nameForm ? h('div', { style: { marginTop: '18px' } }, nameForm) : null,
      ),
      h('div.card',
        h('h2', `Members (${members.length})`),
        h('ul.list', members.map((m) => h('li',
          h('div.grow', h('b', m.name), h('div.small.muted.truncate', m.email)),
          m.role === 'owner' ? h('span.tag', 'owner') : null,
        ))),
      ),
    ),
  );
}
