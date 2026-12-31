// The big screen. Reads projectorView() only: before the reveal it carries counts, never answers.
import { el } from '../../core/dom.js';
import { buildTable } from '../table.js';
import { buildQrBlock } from '../../core/qrBlock.js';

export function renderProjector(store, root, { full = false } = {}) {
  root.replaceChildren();
  root.classList.toggle('projector-full', full);
  const c = store.chrome();
  const v = store.projectorView();
  // The projector is always on the dark surface (stage on an ELEMENT is the projector, CONVENTIONS.md, "Night mode").
  const stage = el('div', { className: 'stage', attrs: { 'data-surface': 'stage' } });
  const lit = v.guestCount === 0 ? 0 : Math.max(1, Math.round((12 * v.guestCount) / v.guestLimit));
  const top = el('div', { className: 'stage-top band' }, [
    buildTable(12, lit),
    el('div', { className: 'logo big', text: c.ownLook ? 'KL' : '' }),
    el('div', { className: 'stage-title', text: v.name }),
    el('div', { className: 'stage-right', text: phaseText(v) }),
  ]);
  const main = el('div', { className: 'stage-main' });
  stage.append(
    top,
    main,
    el('div', { className: 'stage-foot' }, [
      el('span', { text: 'Powered by Seduh Sessions' }),
      el('span', { text: c.footer }),
    ]),
  );
  root.append(el('div', { className: 'stage-wrap' }, [stage]));

  if (c.problem) {
    main.append(el('div', { className: 'stage-h', text: 'That code does not match a session.' }));
    return;
  }
  if (v.phase === 'lobby') {
    main.append(
      el('div', { className: 'lobby' }, [
        el('div', {}, [
          el('div', { className: 'stage-h', text: 'Scan to join' }),
          el('div', {
            className: 'stage-sub',
            text: `${v.guestCount} of ${v.guestLimit} places taken`,
          }),
          el(
            'div',
            { className: 'names' },
            v.nicknames.slice(0, 12).map((n) => el('span', { className: 'guest-name', text: n })),
          ),
        ]),
        c.joinUrl
          ? buildQrBlock({
              url: c.joinUrl,
              caption: 'Scan to join',
              label: c.joinUrl.replace(/^https?:\/\//, ''),
            })
          : el('div', {
              className: 'qr',
              attrs: { role: 'img', 'aria-label': 'QR code placeholder' },
              text: 'QR (sample)',
            }),
      ]),
    );
  } else if (v.phase === 'tasting') {
    // A late guest can still join while the tasting runs (the database allows it until the reveal), so a smaller code
    // stays in the corner, until the session is full. The text column keeps clear of it.
    if (c.joinUrl && v.guestCount < v.guestLimit) {
      main.classList.add('has-corner-qr');
      main.append(
        el('div', { className: 'qr-corner' }, [
          buildQrBlock({
            url: c.joinUrl,
            caption: 'Late? Scan to join',
            label: c.joinUrl.replace(/^https?:\/\//, ''),
          }),
        ]),
      );
    }
    main.append(
      el('div', {
        className: 'stage-h',
        text:
          v.pace === 'open'
            ? 'All cups are open. Taste in any order.'
            : `Taste Cup ${v.samples[v.current]} now`,
      }),
    );
    // Many cups go in a grid that wraps, and the letters and details shrink with the count, so 12 (the paid limit) and
    // 20 (the most a session can be set to) both stay on the screen, clear of the join code.
    const n = v.samples.length;
    const row = el('div', {
      className: `cups ${n > 12 ? 'cups-denser' : n > 4 ? 'cups-dense' : ''}`.trim(),
      attrs: { style: `--cols: ${n <= 4 ? n : n <= 8 ? 4 : n <= 12 ? 6 : 7}` },
    });
    v.samples.forEach((id, i) => {
      const open = i <= v.current;
      row.append(
        el(
          'div',
          {
            className:
              `cupcard ${i === v.current && v.pace !== 'open' ? 'now' : ''} ${open ? '' : 'later'}`.trim(),
          },
          [
            el('div', { className: 'cupletter', text: id }),
            ...(open && v.info[id]
              ? [
                  el('div', {
                    className: 'stage-sub',
                    text: v.info[id].map((l) => l.value).join(' · '),
                  }),
                ]
              : []),
            el('div', {
              className: 'stage-sub',
              text: open ? `${v.locked[id]} of ${v.guestCount} locked` : 'Not yet',
            }),
          ],
        ),
      );
    });
    main.append(
      row,
      el('div', {
        className: 'stage-sub',
        text: 'Scores stay hidden until the reveal. No peeking.',
      }),
    );
  } else {
    main.append(el('div', { className: 'stage-h', text: 'The reveal' }));
    // Many cups go in two or three columns, reading down each, so the whole ranking stays on the screen (12 is the
    // paid limit, 20 the most a session can be set to).
    const n = v.results.length;
    const list = el('div', {
      className:
        `ranks ${n > 12 ? 'ranks-denser' : n > 4 ? 'ranks-dense' : n > 3 ? 'ranks-roomy' : ''}`.trim(),
      attrs: {
        style: `--rank-cols: ${n > 12 ? 3 : n > 6 ? 2 : 1}; --rank-rows: ${Math.ceil(n / (n > 12 ? 3 : n > 6 ? 2 : 1))}`,
      },
    });
    main.append(list);
    if (n > 3) main.classList.add('reveal-dense');
    v.results.forEach((r) => {
      const score = !r.answered
        ? 'no answers yet'
        : c.scale === 'reaction'
          ? `${r.percentLiked}% liked`
          : `${r.average}`;
      // buying interest sits under the score, on its own line, so a crowded screen never cuts it
      const buyLine = r.buy && r.buyN > 0 ? `${r.buy.yes} of ${r.buyN} would buy a bag` : '';
      list.append(
        el('div', { className: `rank ${r.place === 1 ? 'first' : ''}`.trim() }, [
          el('div', { className: 'rank-n', text: r.answered ? String(r.place) : '–' }),
          el('div', { className: 'rank-body' }, [
            el('div', { className: 'rank-name', text: `Cup ${r.id} · ${r.revealName}` }),
            el('div', {
              className: 'stage-sub',
              text: [...r.info.filter((l) => l.label !== 'Name').map((l) => l.value), r.revealNote]
                .filter(Boolean)
                .join(' · '),
            }),
          ]),
          el('div', { className: 'rank-end' }, [
            el('div', { className: 'rank-score', text: score }),
            ...(buyLine ? [el('div', { className: 'rank-buy', text: buyLine })] : []),
          ]),
        ]),
      );
    });
  }
}

function phaseText(v) {
  if (v.phase === 'tasting')
    return v.pace === 'open' ? 'All cups open' : `Cup ${v.current + 1} of ${v.samples.length}`;
  if (v.phase === 'revealed' || v.phase === 'ended')
    return `${v.guestCount} ${v.guestCount === 1 ? 'guest' : 'guests'}`;
  return 'Lobby';
}
