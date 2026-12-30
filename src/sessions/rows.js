// Turns the database's raw per-cup counts into the rows the screens print, with the SAME rules as tally.js's
// sampleResults: points 2 / 1 / 0 for like / neutral / dislike, the mean of a 1 to 10 scale, a cup nobody rated is
// 'answered: false' and is left out of the ranking (it comes after the rated ones, in the order it was poured), and
// "would buy" counts only guests who answered the buying question. Pure.
//
// Equal results share a place (1, 1, 3): `place` is one more than the number of cups that scored strictly higher, compared
// on the unrounded mean. A cup nobody rated has no place (null). tally.js uses the same function.
export function withRanks(rated) {
  return rated.map((r) => ({
    ...r,
    place: r.answered ? 1 + rated.filter((o) => o.answered && o.mean > r.mean).length : null,
  }));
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
  const rated = out.filter((r) => r.answered).sort((a, b) => b.mean - a.mean || a.order - b.order);
  return withRanks([...rated, ...out.filter((r) => !r.answered)]);
}
