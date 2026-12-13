import { api, h, mount, toast, toastError, field, onSubmit, confirmDialog, modal, fmtDate, fmtPhone } from '../ui.js';
import { session, refreshSession } from '../main.js';

export async function renderWorkspace(view) {
  await refreshSession();
  const members = await api('/workspace/members');
  const ws = session.workspace;
  const me = session.user;
  const isOwner = me.role === 'owner';
  const inviteLink = () => `${location.origin}/?invite=${encodeURIComponent(session.workspace.invite_code)}`;
  const codeEl = h('span.code', ws.invite_code);
  const rerender = () => renderWorkspace(view).catch(toastError);

  const copy = async (text, msg) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg);
    } catch {
      toast('Couldn’t copy — select and copy it manually.', 'error');
    }
  };

  // ---- invite
  const nameForm = isOwner ? onSubmit(h('form.row', { style: { alignItems: 'end' } },
    h('div', { style: { flex: 1, minWidth: '200px' } }, field('Workplace name', h('input', { type: 'text', name: 'name', value: ws.name, maxlength: 80 }))),
    h('button.btn', { type: 'submit', style: { marginBottom: '12px' } }, 'Rename'),
  ), async (data) => {
    await api('/workspace', { method: 'PATCH', body: data });
    await refreshSession();
    toast('Workplace renamed.');
  }) : null;

  const inviteCard = h('div.card',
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
  );

  // ---- members
  const membersCard = h('div.card',
    h('h2', `Members (${members.length})`),
    h('ul.list', members.map((m) => h('li',
      h('div.grow', { style: { minWidth: 0 } }, h('b', m.name, m.id === me.id ? ' (you)' : ''),
        h('div.small.muted.truncate', [m.email, fmtPhone(m.phone)].filter(Boolean).join(' · '))),
      m.role === 'owner' ? h('span.tag', 'owner') : null,
      isOwner && m.id !== me.id ? h('button.btn.ghost.sm', { type: 'button', title: 'Hand this workplace over', onclick: async () => {
        if (!(await confirmDialog(`Make ${m.name} the owner?`, 'They’ll be able to rename the workplace, change the invite code and remove members. You’ll become a regular member.', 'Make owner'))) return;
        try {
          await api(`/workspace/members/${m.id}/owner`, { method: 'POST' });
          toast(`${m.name} is now the owner.`);
          rerender();
        } catch (err) { toastError(err); }
      } }, 'Make owner') : null,
      isOwner && m.id !== me.id ? h('button.icon-btn', { type: 'button', 'aria-label': `Remove ${m.name}`, title: 'Remove from workplace', onclick: async () => {
        if (!(await confirmDialog(`Remove ${m.name}?`, 'Their login is deleted. Their name and order history stay on the People list.', 'Remove'))) return;
        try {
          await api(`/workspace/members/${m.id}`, { method: 'DELETE' });
          toast(`${m.name} was removed.`);
          rerender();
        } catch (err) { toastError(err); }
      } }, '✕') : null,
    ))),
  );

  // ---- my account
  const smsBox = h('input', { type: 'checkbox', name: 'sms_opt_in', checked: !!me.sms_opt_in });
  const accountForm = onSubmit(h('form', { novalidate: true },
    field('Your name', h('input', { type: 'text', name: 'name', value: me.name, maxlength: 80, required: true })),
    field('Email', h('input', { type: 'email', name: 'email', value: me.email, maxlength: 200, required: true })),
    field('Mobile phone (optional)', h('input', { type: 'tel', name: 'phone', value: fmtPhone(me.phone), maxlength: 30, placeholder: '(555) 123-4567' })),
    h('label.check.small', { style: { marginBottom: '6px' } }, smsBox, 'Text me when my food arrives. Msg & data rates may apply; reply STOP to opt out.'),
    session.features?.sms ? null : h('p.small.muted', 'Texting isn’t switched on for EatAtRandom yet, so for now “food’s here” messages come by email.'),
    h('button.btn.primary', { type: 'submit' }, 'Save'),
  ), async (data) => {
    await api('/account', { method: 'PATCH', body: data });
    await refreshSession();
    toast('Saved.');
    rerender();
  });

  const passwordForm = onSubmit(h('form', { novalidate: true },
    field('Current password', h('input', { type: 'password', name: 'current_password', autocomplete: 'current-password' })),
    field('New password', h('input', { type: 'password', name: 'new_password', autocomplete: 'new-password', minlength: 8 }), 'At least 8 characters. You’ll stay logged in here and be logged out everywhere else.'),
    h('button.btn', { type: 'submit' }, 'Change password'),
  ), async (data) => {
    await api('/account/password', { method: 'POST', body: data });
    passwordForm.reset();
    toast('Password changed.');
  });

  const deleteAccount = async () => {
    const alone = members.length === 1;
    if (isOwner && !alone) {
      toast('You own this workplace. Use “Make owner” to hand it to someone else first.', 'error');
      return;
    }
    const done = await modal('Delete your account?', (close) => {
      const form = h('form', { novalidate: true },
        h('p', alone
          ? `You’re the only member, so the whole “${ws.name}” workplace will be deleted too: restaurants, menus, history and orders. This can’t be undone.`
          : 'Your login is deleted. Your name and order history stay with the workplace.'),
        field('Enter your password to confirm', h('input', { type: 'password', name: 'password', autocomplete: 'current-password' })),
        h('div.row', { style: { justifyContent: 'flex-end' } },
          h('button.btn.ghost', { type: 'button', onclick: () => close(false) }, 'Cancel'),
          h('button.btn.danger', { type: 'submit' }, 'Delete my account')),
      );
      return onSubmit(form, async (data) => {
        await api('/account', { method: 'DELETE', body: data });
        close(true);
      });
    });
    if (done) {
      toast('Your account was deleted.');
      window.dispatchEvent(new Event('ear:logged-out'));
    }
  };

  mount(view,
    h('div.page-head', h('div', h('div.eyebrow', 'Workplace'), h('h1', ws.name),
      h('p', `Created ${fmtDate(ws.created_at)} · signed in as ${me.name}`)),
      h('div.row',
        me.is_admin ? h('a.btn', { href: '/ear-admin' }, 'Admin dashboard') : null,
        h('button.btn', { type: 'button', onclick: async () => {
          try {
            await api('/auth/logout', { method: 'POST' });
          } catch (err) { toastError(err); }
          window.dispatchEvent(new Event('ear:logged-out'));
        } }, 'Log out'))),
    h('div.grid-2',
      h('div.stack', inviteCard, membersCard),
      h('div.stack',
        h('div.card', h('h2', 'My account'), accountForm),
        h('div.card', h('h2', 'Password'), passwordForm),
        h('div.card', h('h2', 'Delete account'),
          h('p.muted.small', isOwner && members.length > 1
            ? 'You own this workplace. Hand it to someone else with “Make owner” before deleting your account.'
            : 'Permanently delete your EatAtRandom login.'),
          h('button.btn.danger', { type: 'button', onclick: deleteAccount }, 'Delete my account')),
      ),
    ),
  );
}
