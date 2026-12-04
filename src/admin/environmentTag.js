// "Production", "Local" or "Preview", beside the search in the top bar at every width: the one thing that stops an
// operator acting on the wrong database (spec V7). Words, not colour alone.
import { el } from '../core/dom.js';

const PRODUCTION_HOSTS = new Set(['www.seduhscore.com', 'seduhscore.com']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function environmentOf(hostname) {
  const host = String(hostname ?? '').toLowerCase();
  if (PRODUCTION_HOSTS.has(host)) return { id: 'production', label: 'Production' };
  if (LOCAL_HOSTS.has(host) || host.endsWith('.localhost')) return { id: 'local', label: 'Local' };
  return { id: 'preview', label: 'Preview' };
}

export function environmentTag(hostname = window.location.hostname) {
  const env = environmentOf(hostname);
  return el('span', {
    className: 'adm-env',
    text: env.label,
    attrs: { 'data-env': env.id, title: `This console is on the ${env.label.toLowerCase()} site` },
  });
}
