export type PyTokenKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'call';

export interface PyToken {
  text: string;
  kind: PyTokenKind;
}

const PY_KEYWORDS =
  'from|import|def|return|if|elif|else|for|while|in|not|and|or|is|None|True|False|pass|break|continue|class|try|except|finally|with|as|lambda|global|await|async|raise|yield';

/**
 * Split one line of Python into colored tokens. Comments, strings, numbers, keywords, and
 * function calls each get a kind; everything else is plain text. Joining the token texts
 * always gives back the exact input line.
 */
export function tokenizePythonLine(line: string): PyToken[] {
  const pattern = new RegExp(
    `(#.*$)|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')|\\b(\\d+(?:\\.\\d+)?)\\b|\\b(${PY_KEYWORDS})\\b|\\b([A-Za-z_]\\w*)(?=\\()`,
    'g',
  );
  const out: PyToken[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line))) {
    if (match.index > last) out.push({ text: line.slice(last, match.index), kind: 'plain' });
    const kind: PyTokenKind =
      match[1] !== undefined
        ? 'comment'
        : match[2] !== undefined
          ? 'string'
          : match[3] !== undefined
            ? 'number'
            : match[4] !== undefined
              ? 'keyword'
              : 'call';
    out.push({ text: match[0], kind });
    last = match.index + match[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), kind: 'plain' });
  return out;
}
