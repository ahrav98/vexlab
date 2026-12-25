export type CodeDiffKind = 'same' | 'add' | 'remove';

export interface CodeDiffRow {
  kind: CodeDiffKind;
  text: string;
  /** 1-based line number in the before code, or null for an added line. */
  oldLine: number | null;
  /** 1-based line number in the after code, or null for a removed line. */
  newLine: number | null;
}

export interface CodeDiff {
  rows: CodeDiffRow[];
  added: number;
  removed: number;
  changed: boolean;
}

/** Above this many LCS cells, show the middle block as all removed then all added. */
const MAX_LCS_CELLS = 2_000_000;

function toLines(code: string): string[] {
  const clean = code.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return clean === '' ? [] : clean.split('\n');
}

interface Op {
  kind: CodeDiffKind;
  text: string;
  aIndex: number | null;
  bIndex: number | null;
}

function middleOps(a: string[], b: string[], aOffset: number, bOffset: number): Op[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text, j) => ({ kind: 'add', text, aIndex: null, bIndex: bOffset + j }));
  if (m === 0) return a.map((text, i) => ({ kind: 'remove', text, aIndex: aOffset + i, bIndex: null }));
  if (n * m > MAX_LCS_CELLS) {
    return [
      ...a.map((text, i): Op => ({ kind: 'remove', text, aIndex: aOffset + i, bIndex: null })),
      ...b.map((text, j): Op => ({ kind: 'add', text, aIndex: null, bIndex: bOffset + j })),
    ];
  }

  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'same', text: a[i], aIndex: aOffset + i, bIndex: bOffset + j });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'remove', text: a[i], aIndex: aOffset + i, bIndex: null });
      i += 1;
    } else {
      ops.push({ kind: 'add', text: b[j], aIndex: null, bIndex: bOffset + j });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: 'remove', text: a[i], aIndex: aOffset + i, bIndex: null });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: 'add', text: b[j], aIndex: null, bIndex: bOffset + j });
    j += 1;
  }
  return ops;
}

/**
 * Compare two code texts line by line. CRLF and CR become LF, and one final
 * newline is ignored so "x" and "x\n" count as the same code.
 */
export function diffCodeLines(before: string, after: string): CodeDiff {
  const a = toLines(before);
  const b = toLines(after);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: Op[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ kind: 'same', text: a[i], aIndex: i, bIndex: i });
  }
  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  ops.push(...middleOps(aMid, bMid, prefix, prefix));
  for (let i = 0; i < suffix; i += 1) {
    const ai = a.length - suffix + i;
    const bi = b.length - suffix + i;
    ops.push({ kind: 'same', text: a[ai], aIndex: ai, bIndex: bi });
  }

  const rows: CodeDiffRow[] = ops.map((op) => ({
    kind: op.kind,
    text: op.text,
    oldLine: op.aIndex === null ? null : op.aIndex + 1,
    newLine: op.bIndex === null ? null : op.bIndex + 1,
  }));
  const added = rows.filter((row) => row.kind === 'add').length;
  const removed = rows.filter((row) => row.kind === 'remove').length;
  return { rows, added, removed, changed: added + removed > 0 };
}
