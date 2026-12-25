# src/formats/results-only/ — Results-only hosting

Follow the [root rules](../../../CLAUDE.md) and [hosting brief](../../../docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md).
This format takes final placings from an organiser. Preserve ties and gaps. Always show **Organiser-reported** and name the source.

The browser previews the public fields only. Submit through the injected callback after consent. The server owns review, publication and the organisation stamp. Keep roster, scoring, advancement, live screens and identity links out of this format. Do not persist the entry or import a database client.

## Sent-in results: claim links (Seduh ID phase A, branch on top of PR 805)

Unreleased. `/results-claims/#<secret>` (`public/claimsScreen.js`, `claimsMain.js`) is the sender's links page; the person's own link is
`/id/me/#claim-result=<token>` (`src/marketing/meScreen.js` asks first, then calls `seduh_claim_result`). Tokens are derived in the browser
from the secret and the position (`sha256(secret:i)`); the database keeps only hashes. Names are never matched. An organiser-reported
entry is labelled and not editable. Contract: `docs/specs/RESULTS-PUBLIC-SUBMISSION-BRIEF.md` section 9.1; migration `20270128100000`.
