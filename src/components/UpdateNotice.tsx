import './updateNotice.css';

interface Props {
  onReload: () => void;
  onDismiss: () => void;
}

/** Banner that tells an open tab when a newer app build is ready. */
export function UpdateNotice({ onReload, onDismiss }: Props) {
  return (
    <div className="update-notice" role="status" aria-live="polite">
      <span className="update-notice-text">A new version of VEX Lab is ready.</span>
      <div className="update-notice-actions">
        <button type="button" className="btn primary update-notice-btn" onClick={onReload}>
          Reload
        </button>
        <button type="button" className="btn update-notice-btn" onClick={onDismiss}>
          Later
        </button>
      </div>
    </div>
  );
}
