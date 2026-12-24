import { useEffect, useRef } from 'react';
import type { AppView } from '../types';

interface Props {
  robotName: string;
  savedLabel: string;
  storageOk: boolean;
  view: AppView;
  programCount: number;
  robotCount: number;
  onNameChange: (name: string) => void;
  onNameBlur: (name: string) => void;
  onOpenView: (view: AppView) => void;
  onShare: () => void;
  onNewRobot: () => void;
}

export function TopBar({
  robotName,
  savedLabel,
  storageOk,
  view,
  programCount,
  robotCount,
  onNameChange,
  onNameBlur,
  onOpenView,
  onShare,
  onNewRobot,
}: Props) {
  const tabsRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const nav = tabsRef.current;
    const active = nav?.querySelector<HTMLElement>('.tab.active');
    if (!nav || !active) return;
    const navRect = nav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.left < navRect.left || activeRect.right > navRect.right) {
      nav.scrollLeft += activeRect.left - navRect.left - (nav.clientWidth - activeRect.width) / 2;
    }
  }, [view]);

  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src="/vex-logo.svg" alt="VEX Lab" width={284} height={90} />
        <div className="brand-sub">Plan, code, and build your robot</div>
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
          className={storageOk ? 'saved' : 'saved saved-error'}
          role="status"
          title={
            storageOk
              ? 'Your work is saved in this browser'
              : 'Browser storage is full or blocked. Save a backup file in My robots.'
          }
        >
          <span className="saved-dot" aria-hidden="true" />
          {storageOk ? savedLabel : 'Not saved · storage full'}
        </span>
      </div>

      <div className="topbar-actions">
        <nav className="tabs" ref={tabsRef} aria-label="Views">
          <button type="button" className={view === 'builder' ? 'tab active' : 'tab'} onClick={() => onOpenView('builder')}>
            Builder
          </button>
          <button type="button" className={view === 'plan' ? 'tab active' : 'tab'} onClick={() => onOpenView('plan')}>
            Path planner
          </button>
          <button type="button" className={view === 'photo' ? 'tab active' : 'tab'} onClick={() => onOpenView('photo')}>
            Photo scan
          </button>
          <button type="button" className={view === 'design' ? 'tab active' : 'tab'} onClick={() => onOpenView('design')}>
            AI design
          </button>
          <button type="button" className={view === 'ai' ? 'tab active' : 'tab'} onClick={() => onOpenView('ai')}>
            AI
          </button>
          <button
            type="button"
            className={view === 'programs' ? 'tab active' : 'tab'}
            onClick={() => onOpenView('programs')}
          >
            Programs <span className="tab-count">{programCount}</span>
          </button>
          <button type="button" className={view === 'robots' ? 'tab active' : 'tab'} onClick={() => onOpenView('robots')}>
            My robots <span className="tab-count">{robotCount}</span>
          </button>
        </nav>
        <button type="button" className="btn" onClick={onShare} title="Make a link that opens a copy of this robot">
          Share
        </button>
        <button type="button" className="btn primary" onClick={onNewRobot}>
          + New robot
        </button>
      </div>
    </header>
  );
}
