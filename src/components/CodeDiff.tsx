import { diffCodeLines } from '../codeDiff';

interface Props {
  before: string;
  after: string;
  /** Short note about what the fix does or where it came from. */
  note?: string;
  busy?: boolean;
  onAccept: () => void;
  onCancel: () => void;
}

function countLabel(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Before and after view for a proposed code fix. The user accepts or cancels it. */
export function CodeDiff({ before, after, note, busy = false, onAccept, onCancel }: Props) {
  const diff = diffCodeLines(before, after);

  return (
    <div className="code-diff" role="region" aria-label="Proposed code fix">
      <div className="code-diff-top">
        <div className="code-diff-title">
          <strong>Review this fix</strong>
          <span className="code-diff-counts">
            {countLabel(diff.removed, 'line')} removed · {countLabel(diff.added, 'line')} added
          </span>
        </div>
        {note && <p className="code-diff-note">{note}</p>}
      </div>
      <div className="code-diff-scroll">
        <table className="code-diff-table">
          <thead>
            <tr>
              <th scope="col">Before</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            {diff.rows.map((row, i) => (
              <tr key={i} className={`code-diff-row ${row.kind}`}>
                <td className={row.kind === 'add' ? 'code-diff-cell code-diff-old code-diff-empty' : 'code-diff-cell code-diff-old'}>
                  {row.kind !== 'add' && (
                    <>
                      <span className="visually-hidden">{row.kind === 'remove' ? 'Removed: ' : ''}</span>
                      <span className="code-diff-ln" aria-hidden="true">
                        {row.oldLine}
                      </span>
                      <span className="code-diff-text">{row.text || ' '}</span>
                    </>
                  )}
                </td>
                <td className={row.kind === 'remove' ? 'code-diff-cell code-diff-new code-diff-empty' : 'code-diff-cell code-diff-new'}>
                  {row.kind !== 'remove' && (
                    <>
                      <span className="visually-hidden">{row.kind === 'add' ? 'Added: ' : ''}</span>
                      <span className="code-diff-ln" aria-hidden="true">
                        {row.newLine}
                      </span>
                      <span className="code-diff-text">{row.text || ' '}</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="code-diff-actions">
        <button type="button" className="btn primary code-diff-accept" onClick={onAccept} disabled={busy}>
          Use this fix
        </button>
        <button type="button" className="btn code-diff-cancel" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}
