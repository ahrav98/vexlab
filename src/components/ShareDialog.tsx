import { useEffect } from 'react';

interface Props {
  robotName: string;
  url: string;
  onCopy: () => void;
  onClose: () => void;
}

export function ShareDialog({ robotName, url, onCopy, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="share-title">Share this robot</h2>
        <p>
          Anyone with this link can open a copy of <strong>{robotName || 'Untitled Robot'}</strong>. The link stores the
          build only. Chat and saved programs stay on this device. Nothing is uploaded.
        </p>
        <input
          className="text-input share-input"
          readOnly
          value={url}
          aria-label="Share link"
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="modal-actions">
          <button type="button" className="btn primary" onClick={onCopy}>
            Copy link
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
