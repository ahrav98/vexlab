import type { ReactNode } from 'react';
import type { AppView } from '../types';
import type { SyncStatus } from '../sync';
import { hashForView } from '../viewUrl';

// The short label is used on phones so all tabs fit in two rows.
const TABS: { id: AppView; label: string; short: string }[] = [
  { id: 'builder', label: 'Builder', short: 'Builder' },
  { id: 'plan', label: 'Path planner', short: 'Planner' },
  { id: 'photo', label: 'Photo scan', short: 'Photo' },
  { id: 'design', label: 'AI design', short: 'Design' },
  { id: 'ai', label: 'AI', short: 'AI' },
  { id: 'programs', label: 'Programs', short: 'Programs' },
  { id: 'robots', label: 'My robots', short: 'Robots' },
];

interface Props {
  robotName: string;
  savedLabel: string;
  storageOk: boolean;
  /** Another tab is the editor, or a team viewer is signed in; this tab does not save. */
  readOnly?: boolean;
  /** Tooltip that explains why saving is off. */
  readOnlyTitle?: string;
  view: AppView;
  programCount: number;
  robotCount: number;
  onNameChange: (name: string) => void;
  onNameBlur: (name: string) => void;
  onOpenView: (view: AppView) => void;
  onShare: () => void;
  onNewRobot: () => void;
  /** Open the install window with the install button, iPhone steps, and offline note. */
  onInstall: () => void;
  /** Optional actions for the guided mission, restore points, and trash. */
  onGuide?: () => void;
  onVersions?: () => void;
  onTrash?: () => void;
  /** Account and live sync state shown on the Sync button. */
  syncStatus: SyncStatus;
  syncUser: string | null;
  onSync: () => void;
  /** Optional action shown next to Share, such as the wiring sheet button. */
  wiringButton?: ReactNode;
}

export function TopBar({
  robotName,
  savedLabel,
  storageOk,
  readOnly = false,
  readOnlyTitle,
  view,
  programCount,
  robotCount,
  onNameChange,
  onNameBlur,
  onOpenView,
  onShare,
  onNewRobot,
  onInstall,
  onGuide,
  onVersions,
  onTrash,
  syncStatus,
  syncUser,
  onSync,
  wiringButton,
}: Props) {
  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src="/vex-logo.svg" alt="VEX Lab" width={284} height={90} />
        <div className="brand-sub">Build, check, and dry-run VEX robots</div>
      </div>

      <div className="topbar-mid">
        <input
          className="robot-name"
          value={robotName}
          maxLength={40}
          aria-label="Robot name"
          onChange={(e) => onNameChange(e.target.value)}
          onBlur={(e) => onNameBlur(e.target.value)}
        />
        <span
          className={readOnly ? 'saved saved-readonly' : storageOk ? 'saved' : 'saved saved-error'}
          role="status"
          title={
            readOnly
              ? readOnlyTitle ?? 'Another tab is the editor. Select Use this tab to edit and save here.'
              : storageOk
                ? 'Your work is saved in this browser'
                : 'Browser storage is full or blocked. Save all robots to a file in My robots.'
          }
        >
          <span className="saved-dot" aria-hidden="true" />
          {readOnly ? 'Read-only' : storageOk ? savedLabel : 'Not saved · storage full'}
        </span>
        {/* On phones the Install button shares the robot-name row, so the top bar keeps the same height. */}
        <button
          type="button"
          className="btn install-btn install-btn-mid"
          onClick={onInstall}
          aria-label="Install app"
          title="Install VEX Lab on this device and use it offline"
        >
          Install
        </button>
      </div>

      <div className="topbar-actions">
        <nav className="tabs" aria-label="Views">
          {TABS.map((tab) => (
            <a
              key={tab.id}
              href={hashForView(tab.id) || '#'}
              className={view === tab.id ? 'tab active' : 'tab'}
              aria-current={view === tab.id ? 'page' : undefined}
              onClick={(e) => {
                // Modified clicks open the view link in a new tab or window.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onOpenView(tab.id);
              }}
            >
              <span className="tab-long">{tab.label}</span>
              <span className="tab-short">{tab.short}</span>
              {tab.id === 'programs' && <span className="tab-count">{programCount}</span>}
              {tab.id === 'robots' && <span className="tab-count">{robotCount}</span>}
            </a>
          ))}
        </nav>
        <div className="topbar-buttons">
        <button
          type="button"
          className="btn sync-btn"
          onClick={onSync}
          aria-label={syncUser ? `Sync settings. Signed in as ${syncUser}.` : 'Sync settings. Sign in to sync devices.'}
          title={syncUser ? `Signed in as ${syncUser}` : 'Sign in to show your robots on your phone and computer'}
        >
          <span
            className={`sync-dot sync-dot-${syncUser ? syncStatus : 'off'}`}
            aria-hidden="true"
          />
          Sync
        </button>
        <button
          type="button"
          className="btn install-btn install-btn-action"
          onClick={onInstall}
          aria-label="Install app"
          title="Install VEX Lab on this device and use it offline"
        >
          Install
        </button>
        <button type="button" className="btn" onClick={onShare} title="Make a link that opens a copy of this robot">
          Share
        </button>
        {onGuide && (
          <button type="button" className="btn" onClick={onGuide} title="Open the guided missions">
            Guide
          </button>
        )}
        {onVersions && (
          <button type="button" className="btn" onClick={onVersions} title="Save or restore robot restore points">
            Restore points
          </button>
        )}
        {onTrash && (
          <button type="button" className="btn" onClick={onTrash} title="Restore robots and programs you deleted">
            Trash
          </button>
        )}
        {wiringButton}
        <button type="button" className="btn primary" onClick={onNewRobot}>
          + New robot
        </button>
        </div>
      </div>
    </header>
  );
}
