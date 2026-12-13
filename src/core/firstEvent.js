import { el } from './dom.js';
import { loadBranding } from './brandingApi.js';
import { listTeamMembers } from './team.js';

// Mounted only for an empty event list. Use the owner's existing doors for the two optional steps.
export async function firstEvent(host, orgId, client, newEventHref) {
  const { data } = await client.auth.getSession();
  const user = data.session?.user;
  if (!user || user.user_metadata?.first_event_dismissed) {
    host.remove();
    return;
  }
  const [branding, team] = await Promise.all([
    loadBranding(orgId, client).catch(() => null),
    listTeamMembers(orgId, client).catch(() => null),
  ]);
  const steps = el('ol');
  function step(text, href, done = false) {
    steps.append(
      el('li', {}, [
        el('a', {
          className: 'events-org-link tap-target',
          attrs: { href },
          text: done ? 'Done · ' + text : text,
        }),
      ]),
    );
  }
  step('Add your logo and colour', '#/branding', branding?.logoPath && branding?.accentHex);
  step('Choose a format', newEventHref);
  step('Make a test event — tick “This is test data”', newEventHref);
  step('Invite a team member', '#/team', team?.length > 1);
  const dismiss = el('button', { className: 'btn btn-outline tap-target', text: 'Dismiss' });
  const status = el('p', { attrs: { role: 'status' } });
  dismiss.onclick = async () => {
    dismiss.disabled = true;
    try {
      const { error } = await client.auth.updateUser({ data: { first_event_dismissed: true } });
      if (!error) {
        host.remove();
        return;
      }
    } catch {
      /* keep the checklist on a failed save */
    }
    dismiss.disabled = false;
    status.textContent = 'Could not save. Try again.';
  };
  host.append(
    el('h2', { className: 'ok-card-heading', text: 'Make your first event' }),
    steps,
    dismiss,
    status,
  );
}
