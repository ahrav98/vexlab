interface Props {
  label: string;
  index: number;
  steps: number;
  playing: boolean;
  atEnd: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onClose: () => void;
  /** Small note about the preview scale. */
  note?: string;
}

export function DryRunBar({ label, index, steps, playing, atEnd, onTogglePlay, onRestart, onClose, note }: Props) {
  return (
    <div className="dryrun-bar" role="status" aria-live="polite">
      <div className="dryrun-info">
        <span className="dryrun-tag">Dry run</span>
        <span className="dryrun-step">{label}</span>
        <span className="dryrun-count">
          {index === 0 ? 'Start' : `Step ${index} of ${steps}`} · {note ?? 'rough preview, 6 in. per cell'}
        </span>
      </div>
      <div className="dryrun-actions">
        <button type="button" className="btn" onClick={onTogglePlay} disabled={atEnd}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="btn" onClick={onRestart}>
          Restart
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
