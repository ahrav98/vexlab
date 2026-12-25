import { useEffect } from 'react';
import './share.css';

interface Props {
  robotName: string;
  url: string;
  onCopy: () => void;
  onClose: () => void;
  /** True when the link also includes the robot's saved programs. Off by default. */
  includePrograms?: boolean;
  /** Number of saved programs on the robot. */
  programCount?: number;
  /** False when the programs are too large to fit in a share link. */
  canIncludePrograms?: boolean;
  /** Turn the saved programs option on or off. When missing, the option is disabled. */
  onIncludeProgramsChange?: (include: boolean) => void;
}

export function ShareDialog({
  robotName,
  url,
  onCopy,
  onClose,
  includePrograms = false,
  programCount = 0,
  canIncludePrograms = true,
  onIncludeProgramsChange,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const name = robotName || 'Untitled Robot';
  // Keep the box checked when the user asked for programs, even if the link is then too long to copy.
  const wantPrograms = includePrograms && programCount > 0;
  const tooLarge = wantPrograms && !canIncludePrograms;
  const programsLabel = `${programCount} saved ${programCount === 1 ? 'program' : 'programs'}`;
  const optionDisabled = !onIncludeProgramsChange || programCount === 0 || (!canIncludePrograms && !wantPrograms);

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
        {wantPrograms ? (
          <p>
            Anyone with this link can open a copy of <strong>{name}</strong> with its {programsLabel}. The link stores the
            build and those programs. Chat stays on this device. Nothing is uploaded.
          </p>
        ) : (
          <p>
            Anyone with this link can open a copy of <strong>{name}</strong>. The link stores the build only. Chat and
            saved programs stay on this device. Nothing is uploaded.
          </p>
        )}

        <div className="share-option">
          <label className="share-option-label" htmlFor="share-include-programs">
            <input
              id="share-include-programs"
              type="checkbox"
              checked={wantPrograms}
              disabled={optionDisabled}
              onChange={(e) => onIncludeProgramsChange?.(e.target.checked)}
            />
            <span>
              Include saved programs ({programCount})
            </span>
          </label>
          {programCount === 0 && (
            <p className="share-option-note">This robot has no saved programs. Save a program in Programs first.</p>
          )}
          {programCount > 0 && !canIncludePrograms && !wantPrograms && (
            <p className="share-option-note">
              The saved programs are too large for a link. Use Save file in My robots to share them.
            </p>
          )}
          {tooLarge && (
            <p className="share-option-note" role="alert">
              This link is too long for the app to open. Turn off saved programs or remove a program.
            </p>
          )}
        </div>

        <input
          className="text-input share-input"
          readOnly
          value={url}
          aria-label="Share link"
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="modal-actions">
          <button type="button" className="btn primary" onClick={onCopy} disabled={tooLarge}>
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
