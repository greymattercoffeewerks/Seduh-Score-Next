// Turns the database's raw per-cup counts into the rows the screens print, with the SAME rules as tally.js's
// sampleResults: points 2 / 1 / 0 for like / neutral / dislike, the mean of a 1 to 10 scale, a cup nobody rated is
// 'answered: false' and is left out of the ranking (it comes after the rated ones, in the order it was poured), and
// "would buy" counts only guests who answered the buying question. Pure.
//
// Places follow the number that is SHOWN: "% liked" on the simple scale, the average to one decimal on the 1 to 10 scale.
// Two cups with the same number on the screen share a place (1, 1, 3), so the room never sees equal numbers with
// different places. Inside a place the cup with fewer "Not for me" comes first, then the cup letter's pour order. A cup
// nobody rated has no place (null) and comes last. tally.js uses the same function.
const shown = (r) => r.percentLiked ?? r.average;

export function rankRows(rows) {
  const rated = rows
    .filter((r) => r.answered)
    .sort(
      (a, b) => shown(b) - shown(a) || (a.dislike ?? 0) - (b.dislike ?? 0) || a.order - b.order,
    );
  const ranked = rated.map((r) => ({
    ...r,
    place: 1 + rated.filter((o) => shown(o) > shown(r)).length,
  }));
  return [...ranked, ...rows.filter((r) => !r.answered).map((r) => ({ ...r, place: null }))];
}

export function normaliseResults(rows, { scale, askBuy }) {
  const out = (rows ?? []).map((r, order) => {
    const n = Number(r.n) || 0;
    const row = {
      id: r.id,
      order,
      revealName: r.revealName ?? '',
      revealNote: r.revealNote ?? '',
      info: r.info ?? [],
      n,
      answered: n > 0,
      topTags: [],
    };
    if (scale === 'reaction') {
      row.like = Number(r.like) || 0;
      row.neutral = Number(r.neutral) || 0;
      row.dislike = Number(r.dislike) || 0;
      row.mean = n === 0 ? 0 : (2 * row.like + row.neutral) / n;
      row.percentLiked = n === 0 ? null : Math.round((row.like / n) * 100);
    } else {
      row.mean = n === 0 ? 0 : (Number(r.tenSum) || 0) / n;
      row.average = n === 0 ? null : Math.round(row.mean * 10) / 10;
    }
    if (askBuy) {
      row.buy = {
        yes: Number(r.buyYes) || 0,
        maybe: Number(r.buyMaybe) || 0,
        no: Number(r.buyNo) || 0,
      };
      row.buyN = row.buy.yes + row.buy.maybe + row.buy.no;
    }
    return row;
  });
  return rankRows(out);
}
