// Dev-only preview of the judging setup screen (not part of any build input). Add ?night to see the stage surface.
import '../../ui/tokens/components.css';
import './judgingControls.css';
import { mountJudgingSetup } from './setupSession.js';

if (new URLSearchParams(location.search).has('night')) {
  document.documentElement.setAttribute('data-surface', 'stage');
}
mountJudgingSetup(document.getElementById('root'), {
  orgId: 'preview',
  eventId: 'preview',
  client: { rpc: async () => ({ data: { ok: true } }) },
});
