/**
 * Lines that differ between two versions of a file, in hunks with some lines around them.
 * @returns {{ added: number, removed: number, hunks: { line: number, rows: { kind: ' '|'+'|'-', text: string }[] }[] }}
 */
export function lineDiff(before, after, around = 3) {
  const [a, b] = [before.split('\n'), after.split('\n')];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];

  const rows = a.slice(0, head).map((text) => ({ kind: ' ', text }));
  if (x.length * y.length > 4e6) {
    rows.push(...x.map((text) => ({ kind: '-', text })), ...y.map((text) => ({ kind: '+', text })));
  } else {
    // Longest common subsequence of the lines in the middle.
    const w = y.length + 1;
    const len = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i -= 1) {
      for (let j = y.length - 1; j >= 0; j -= 1) {
        len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
      }
    }
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { rows.push({ kind: ' ', text: x[i] }); i += 1; j += 1; }
      else if (i < x.length && (j >= y.length || len[(i + 1) * w + j] >= len[i * w + j + 1])) { rows.push({ kind: '-', text: x[i] }); i += 1; }
      else { rows.push({ kind: '+', text: y[j] }); j += 1; }
    }
  }
  rows.push(...a.slice(a.length - tail).map((text) => ({ kind: ' ', text })));

  const hunks = [];
  let line = 1;
  let last = -1;
  rows.forEach((r, i) => {
    r.line = line;
    if (r.kind !== '-') line += 1;
    if (r.kind === ' ') return;
    const from = Math.max(i - around, 0);
    if (from > last) hunks.push({ from, to: 0 });
    last = Math.min(i + around, rows.length - 1);
    hunks.at(-1).to = last;
  });
  return {
    added: rows.filter((r) => r.kind === '+').length,
    removed: rows.filter((r) => r.kind === '-').length,
    hunks: hunks.map(({ from, to }) => ({ line: rows[from].line, rows: rows.slice(from, to + 1).map(({ kind, text }) => ({ kind, text })) })),
  };
}
