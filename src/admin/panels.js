import { mountResultsOnlyPanel } from './resultsOnlyPanel.js';
import { mountResultsPublicPanel } from './resultsPublicPanel.js';
import { mountBillingPanel } from './billingPanel.js';
import { mountRequestsPanel } from './requestsPanel.js';
// The console's panel registry: the ONE list the shell renders its navigation and routes from. A new panel
// (and later gating's Plan panel) is an entry here plus a screen module; nothing in shell.js
// changes. Each entry is { id, label, route, mount(host, ctx) } and mount returns { unmount() }, and optionally
// `leaveWarning()`: a sentence when the panel holds something that exists only on its screen (a one-time
// password), which makes the shell ask before another panel or a sign-out replaces it. The shell routes by the FIRST segment of the URL hash (`#/orgs/<id>` is the `orgs` panel), and a
// panel with more than one view listens for hash changes itself (see orgsPanel.js). The first entry is the one
// shown when the hash names no panel.
//
// `group` puts the panel in a labelled section of the rail ("Platform", "Oversight", "Account"); sections appear in the order
// their first panel does.
//
// `ctx` carries { client, callAdmin, callFunction, onGateRefused }. A panel calls admin functions through
// ctx.callAdmin(name, args) (and Edge Functions through ctx.callFunction(name, body)), never client.rpc: a gate refusal in the answer (the second factor went stale, the
// session ended) then sends the whole console back through the access check, so no panel has to remember to
// look for it. Translate any other refusal with describeAdminError (adminErrors.js).
import { mountOverviewPanel } from './overviewPanel.js';
import { mountOrgsPanel } from './orgsPanel.js';
import { mountCreateOrgPanel } from './createOrgPanel.js';
import { mountAuditPanel } from './auditPanel.js';
import { mountPlanPanel } from './planPanel.js';
import { mountSeduhIdPanel } from './seduhIdPanel.js';
import { mountPasswordPanel } from './passwordPanel.js';
import { mountAdminsPanel } from './adminsPanel.js';

export const PANELS = Object.freeze([
  Object.freeze({
    id: 'overview',
    group: 'Platform',
    label: 'World overview',
    route: 'overview',
    mount: mountOverviewPanel,
  }),
  Object.freeze({
    id: 'orgs',
    group: 'Platform',
    label: 'Organisations',
    route: 'orgs',
    mount: mountOrgsPanel,
  }),
  Object.freeze({
    id: 'requests',
    group: 'Platform',
    label: 'Requests',
    route: 'requests',
    mount: mountRequestsPanel,
  }),
  Object.freeze({
    id: 'create-org',
    group: 'Platform',
    label: 'New organisation',
    route: 'new-org',
    mount: mountCreateOrgPanel,
  }),
  Object.freeze({
    id: 'billing',
    group: 'Platform',
    label: 'Billing',
    route: 'billing',
    mount: mountBillingPanel,
  }),
  Object.freeze({
    id: 'plan',
    group: 'Platform',
    label: 'Plans and keys',
    route: 'plan',
    mount: mountPlanPanel,
  }),
  Object.freeze({
    id: 'seduh-id',
    group: 'Platform',
    label: 'Seduh ID',
    route: 'seduh-id',
    mount: mountSeduhIdPanel,
  }),
  Object.freeze({
    id: 'results-review',
    group: 'Oversight',
    label: 'Results review',
    route: 'results-review',
    mount: mountResultsOnlyPanel,
  }),
  Object.freeze({
    id: 'results-public',
    group: 'Oversight',
    label: 'Sent-in results',
    route: 'results-public',
    mount: mountResultsPublicPanel,
  }),
  Object.freeze({
    id: 'audit',
    group: 'Oversight',
    label: 'Audit log',
    route: 'audit',
    mount: mountAuditPanel,
  }),
  Object.freeze({
    id: 'admins',
    group: 'Oversight',
    label: 'Admins and access',
    route: 'admins',
    mount: mountAdminsPanel,
  }),
  Object.freeze({
    id: 'password',
    group: 'Account',
    label: 'Change password',
    route: 'password',
    mount: mountPasswordPanel,
  }),
]);
