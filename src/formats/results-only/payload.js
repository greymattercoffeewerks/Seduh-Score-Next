import { cleanText } from './placings.js';

export const isOrganiserReported = (payload) => payload?.source === 'organiser_reported';

// Preview only. The server stamps the organisation and records actual consent.
export function buildResultsOnlyPayload({ event, placings, now }) {
  return {
    format: 'results_only',
    source: 'organiser_reported',
    competition_name: cleanText(event.competition_name),
    event_name: cleanText(event.name),
    event_date: cleanText(event.event_date),
    venue: cleanText(event.venue),
    city: cleanText(event.city),
    placings: placings.map(({ place, name, team, country }) => ({
      place,
      name: cleanText(name),
      team: cleanText(team),
      country: cleanText(country),
    })),
    consent: { by_role: 'organiser', at: now },
  };
}
