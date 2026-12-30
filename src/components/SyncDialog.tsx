import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { copyText } from '../clipboard';
import { formatSyncBytes, syncStorageInfo } from '../sync';
import type { TeamRole } from '../sync';
import type { WorkspaceSync } from '../useWorkspaceSync';
import './syncExtras.css';

interface Props {
  sync: WorkspaceSync;
  onClose: () => void;
  /** Save a backup file of all robots, chats, routes, and restore points. */
  onBackup?: () => void;
}

type Mode = 'login' | 'register';

const ROLE_LABEL: Record<TeamRole, string> = {
  viewer: 'Viewer (view only)',
  editor: 'Editor (can change)',
};
const ROLE_SHORT: Record<TeamRole, string> = { viewer: 'Viewer', editor: 'Editor' };

function rolePhrase(role: TeamRole): string {
  return role === 'editor' ? 'an editor' : 'a viewer';
}

function statusLine(sync: WorkspaceSync): string {
  if (sync.status === 'live') {
    return sync.devices >= 2 ? `Live · ${sync.devices} connected` : 'Live · this device';
  }
  if (sync.status === 'offline') return 'Offline. Trying to reconnect…';
  return 'Connecting…';
}

function when(ts: number): string {
  const date = new Date(ts);
  return (
    date.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' ' +
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
}

export function SyncDialog({ sync, onClose, onBackup }: Props) {
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState(sync.user?.name ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const signedIn = Boolean(sync.user);
  const appUrl = typeof window === 'undefined' ? '' : window.location.origin + window.location.pathname;

  // True when the server keeps accounts and synced robots on a temporary disk.
  const [storageTemporary, setStorageTemporary] = useState(false);
  const [backupNote, setBackupNote] = useState<string | null>(null);

  // Sync details and extras helpers.
  const [extrasNote, setExtrasNote] = useState<string | null>(null);

  // Account controls.
  const [pwOpen, setPwOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [acctNote, setAcctNote] = useState<string | null>(null);
  const [acctError, setAcctError] = useState<string | null>(null);
  const [acctBusy, setAcctBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Team workspace.
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamNote, setTeamNote] = useState<string | null>(null);
  const [teamBusy, setTeamBusy] = useState(false);
  const [inviteRole, setInviteRole] = useState<TeamRole>('viewer');
  const [newInvite, setNewInvite] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Warn before sign-in when the server can erase accounts and synced robots on a restart or update.
  useEffect(() => {
    let live = true;
    void syncStorageInfo().then((info) => {
      if (live && info && !info.persistent) setStorageTemporary(true);
    });
    return () => {
      live = false;
    };
  }, []);

  // Load team details when the window opens for a signed-in account.
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    setTeamError(null);
    void sync.refreshTeam().then((message) => {
      if (live && message) setTeamError(message);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  function pickMode(next: Mode) {
    setMode(next);
    setError(null);
    setPassword('');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Type a name for your account.');
      return;
    }
    if (!password) {
      setError('Type your password.');
      return;
    }
    setError(null);
    setBusy(true);
    const message = mode === 'login' ? await sync.signIn(cleanName, password) : await sync.register(cleanName, password);
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    setPassword('');
    onClose();
  }

  async function copyLink() {
    const ok = await copyText(appUrl);
    setCopied(ok);
    if (ok) {
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setError('Could not copy the link. Select the address bar and copy it by hand.');
    }
  }

  async function copyInvite(code: string) {
    const ok = await copyText(code);
    if (!ok) {
      setTeamError('Could not copy the code. Select the code and copy it by hand.');
      return;
    }
    setCopiedInvite(code);
    window.setTimeout(() => setCopiedInvite((cur) => (cur === code ? null : cur)), 2000);
  }

  function removeOldChats() {
    const removed = sync.trimOldChats(10);
    if (removed === 0) {
      setExtrasNote('No old chats to remove. Each robot keeps its newest 10 messages.');
      return;
    }
    setExtrasNote(
      `Removed ${removed} old chat ${removed === 1 ? 'message' : 'messages'}. Each robot keeps its newest 10.`,
    );
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if (acctBusy) return;
    setPwError(null);
    setAcctNote(null);
    if (!pwCurrent) {
      setPwError('Type your current password.');
      return;
    }
    if (pwNew.length < 8 || pwNew.length > 128) {
      setPwError('Use a new password with 8 to 128 characters.');
      return;
    }
    if (pwNew !== pwConfirm) {
      setPwError('The new passwords do not match.');
      return;
    }
    setAcctBusy(true);
    const message = await sync.changePassword(pwCurrent, pwNew);
    setAcctBusy(false);
    if (message) {
      setPwError(message);
      return;
    }
    setPwOpen(false);
    setPwCurrent('');
    setPwNew('');
    setPwConfirm('');
    setAcctNote('Password changed.');
  }

  async function signOutOthers() {
    if (acctBusy) return;
    setAcctError(null);
    setAcctNote(null);
    setAcctBusy(true);
    const message = await sync.signOutOtherDevices();
    setAcctBusy(false);
    if (message) {
      setAcctError(message);
      return;
    }
    setAcctNote('Other devices were signed out.');
  }

  async function confirmDelete() {
    if (acctBusy) return;
    setDeleteError(null);
    if (!deletePassword) {
      setDeleteError('Type your password.');
      return;
    }
    setAcctBusy(true);
    const message = await sync.deleteAccount(deletePassword);
    setAcctBusy(false);
    if (message) {
      setDeleteError(message);
      return;
    }
    setDeletePassword('');
    onClose();
  }

  async function makeInvite() {
    if (teamBusy) return;
    setTeamError(null);
    setTeamNote(null);
    setTeamBusy(true);
    const res = await sync.createInvite(inviteRole);
    setTeamBusy(false);
    if (!res.ok) {
      setTeamError(res.error);
      return;
    }
    setNewInvite(res.invite.code);
    setTeamNote(`Made a new invite code for ${rolePhrase(res.invite.role)}.`);
  }

  async function revokeInvite(code: string) {
    if (teamBusy) return;
    setTeamError(null);
    setTeamNote(null);
    setTeamBusy(true);
    const message = await sync.revokeInvite(code);
    setTeamBusy(false);
    if (message) {
      setTeamError(message);
      return;
    }
    if (newInvite === code) setNewInvite(null);
    setTeamNote('Invite code revoked.');
  }

  async function changeMemberRole(memberName: string, role: TeamRole) {
    if (teamBusy) return;
    setTeamError(null);
    setTeamNote(null);
    setTeamBusy(true);
    const message = await sync.setMemberRole(memberName, role);
    setTeamBusy(false);
    if (message) {
      setTeamError(message);
      return;
    }
    setTeamNote(`${memberName} is now ${rolePhrase(role)}.`);
  }

  async function removeMember(memberName: string) {
    if (teamBusy) return;
    setTeamError(null);
    setTeamNote(null);
    setTeamBusy(true);
    const message = await sync.removeMember(memberName);
    setTeamBusy(false);
    if (message) {
      setTeamError(message);
      return;
    }
    setTeamNote(`Removed ${memberName} from the team workspace.`);
  }

  async function joinTeam(e: FormEvent) {
    e.preventDefault();
    if (teamBusy) return;
    setTeamError(null);
    setTeamNote(null);
    const clean = joinCode.trim();
    if (!clean) {
      setTeamError('Type an invite code first.');
      return;
    }
    setTeamBusy(true);
    const message = await sync.joinTeam(clean);
    setTeamBusy(false);
    if (message) {
      setTeamError(message);
      return;
    }
    setJoinCode('');
    setNewInvite(null);
    const reload = await sync.refreshTeam();
    if (reload) setTeamError(reload);
  }

  async function leaveTeam() {
    if (teamBusy) return;
    setTeamError(null);
    setTeamNote(null);
    setTeamBusy(true);
    const message = await sync.leaveTeam();
    if (message) {
      setTeamBusy(false);
      setTeamError(message);
      return;
    }
    setConfirmLeave(false);
    const reload = await sync.refreshTeam();
    setTeamBusy(false);
    if (reload) setTeamError(reload);
  }

  const isMember = Boolean(sync.workspace && sync.workspace.role !== 'owner');
  const team = sync.team;
  const members = team?.members ?? [];
  const invites = team?.invites ?? [];

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal sync-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sync-head">
          <h2 id="sync-title">{signedIn ? 'Live sync' : 'Sync your phone and computer'}</h2>
          <button type="button" className="sync-close" aria-label="Close sync window" onClick={onClose}>
            <span aria-hidden="true">×</span>
          </button>
        </div>

        {storageTemporary && (
          <div className="sync-warning" role="alert">
            <strong>Temporary storage: accounts can be erased</strong>
            <p>
              This site keeps Sync accounts and synced robots on temporary storage. A restart, sleep, or update can
              erase them. Robots in this browser stay on this device. Use Save all robots to a file to keep your own
              copy of all robots, programs, chats, routes, and restore points. To bring them back, use Add robots from
              a file in My robots.
            </p>
            {onBackup && (
              <div className="sync-warning-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onBackup();
                    setBackupNote('File saved to this device. Keep it safe.');
                  }}
                >
                  Save all robots to a file
                </button>
              </div>
            )}
            {backupNote && (
              <p className="sync-warning-note" role="status">
                {backupNote}
              </p>
            )}
            <p className="sync-warning-owner">
              Site owner: attach a persistent disk to keep accounts for good.
            </p>
          </div>
        )}

        {signedIn && sync.user ? (
          <>
            <div className="sync-who">
              <span className="sync-avatar" aria-hidden="true">
                {sync.user.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="sync-who-text">
                <strong>{sync.user.name}</strong>
                <span className={`sync-state sync-state-${sync.status}`} role="status">
                  <span className={`sync-dot sync-dot-${sync.status}`} aria-hidden="true" />
                  {statusLine(sync)}
                </span>
              </div>
            </div>
            <p>
              Your robots, parts, programs, and routes save to this account. Changes show on your other open devices.
            </p>
            <label className="sync-check">
              <input
                type="checkbox"
                checked={sync.extrasEnabled}
                onChange={(e) => {
                  setExtrasNote(null);
                  sync.setSyncExtras(e.currentTarget.checked);
                }}
              />
              <span>Sync AI chats and restore points</span>
            </label>
            <p className="sync-tip">
              Off by default. When on, this device also keeps its AI chats and robot restore points in the account. If
              they are too large to upload, robots and routes still sync.
            </p>
            {sync.extrasBlocked && (
              <p className="sync-error" role="status">
                Chats and restore points are too large to sync, so this device syncs robots and routes only. Turn this
                option off and on to try again.
              </p>
            )}
            {sync.canEdit && (sync.extrasBlocked || sync.extrasEnabled) && (
              <div className="sync-extras-actions">
                {sync.extrasBlocked && (
                  <button type="button" className="btn primary" onClick={() => sync.retryExtras()}>
                    Try again
                  </button>
                )}
                {sync.extrasEnabled && (
                  <button type="button" className="btn" onClick={removeOldChats}>
                    Remove old chats
                  </button>
                )}
              </div>
            )}
            {sync.canEdit && sync.extrasEnabled && (
              <p className="sync-tip sync-extras-hint">
                Remove old chats keeps the newest 10 messages for each robot, so more fits under the{' '}
                {formatSyncBytes(sync.maxBytes)} limit.
              </p>
            )}
            {extrasNote && (
              <p className="sync-acct-note" role="status">
                {extrasNote}
              </p>
            )}

            <div className="sync-details" aria-label="Sync details">
              <div className="sync-detail">
                <span className="sync-detail-label">Workspace size</span>
                <span
                  className={
                    sync.uploadBytes > sync.maxBytes ? 'sync-detail-value sync-detail-over' : 'sync-detail-value'
                  }
                >
                  {formatSyncBytes(sync.uploadBytes)} of {formatSyncBytes(sync.maxBytes)}
                </span>
              </div>
              <div className="sync-detail">
                <span className="sync-detail-label">Last sync</span>
                <span className="sync-detail-value">
                  {sync.lastSyncedAt ? when(sync.lastSyncedAt) : 'Not synced yet'}
                </span>
              </div>
            </div>

            <div className="sync-link-row">
              <input
                className="text-input sync-url"
                readOnly
                value={appUrl}
                aria-label="App link"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" className="btn primary" onClick={() => void copyLink()}>
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </div>
            <p className="sync-tip">
              Open this link on your phone and sign in with the same account. Keep the Builder open on the phone to
              watch the parts change while you work on the computer.
            </p>
            {sync.status === 'offline' && (
              <p className="sync-offline">This device is offline. Changes save here and upload when the connection returns.</p>
            )}

            <section className="sync-section" aria-labelledby="sync-team-title">
              <h3 id="sync-team-title" className="sync-section-title">
                Team workspace
              </h3>
              {isMember && sync.workspace ? (
                <>
                  <p>
                    You are in <strong>{sync.workspace.ownerName}</strong>&apos;s workspace as{' '}
                    <strong>{sync.workspace.role === 'viewer' ? 'a viewer (view only)' : 'an editor'}</strong>.
                  </p>
                  {sync.workspace.role === 'viewer' ? (
                    <p className="sync-tip">Changes you make on this device do not save to the team workspace.</p>
                  ) : (
                    <p className="sync-tip">
                      Your changes save to the team workspace and show on the other devices in the team.
                    </p>
                  )}
                  {teamError && (
                    <p className="sync-team-error" role="alert">
                      {teamError}
                    </p>
                  )}
                  {teamNote && (
                    <p className="sync-acct-note" role="status">
                      {teamNote}
                    </p>
                  )}
                  {confirmLeave ? (
                    <div className="sync-inline-actions">
                      <button type="button" className="btn danger solid" onClick={() => void leaveTeam()} disabled={teamBusy}>
                        {teamBusy ? 'Please wait…' : 'Yes, leave workspace'}
                      </button>
                      <button type="button" className="btn" onClick={() => setConfirmLeave(false)} disabled={teamBusy}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="sync-inline-actions">
                      <button type="button" className="btn" onClick={() => setConfirmLeave(true)}>
                        Leave workspace
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Share this workspace with a team or class. Invite codes let others join from their own account, as a
                    viewer or an editor.
                  </p>
                  {teamError && (
                    <p className="sync-team-error" role="alert">
                      {teamError}
                    </p>
                  )}
                  {teamNote && (
                    <p className="sync-acct-note" role="status">
                      {teamNote}
                    </p>
                  )}
                  {sync.teamLoading && team === null && <p className="sync-tip">Loading team…</p>}

                  <div className="sync-invite-create">
                    <label className="sync-field sync-role-field">
                      <span className="field-label">New invite role</span>
                      <select
                        className="text-input sync-select"
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.currentTarget.value as TeamRole)}
                        aria-label="New invite role"
                      >
                        <option value="viewer">{ROLE_LABEL.viewer}</option>
                        <option value="editor">{ROLE_LABEL.editor}</option>
                      </select>
                    </label>
                    <button type="button" className="btn primary" onClick={() => void makeInvite()} disabled={teamBusy}>
                      {teamBusy ? 'Please wait…' : 'Create invite code'}
                    </button>
                  </div>

                  {newInvite && (
                    <div className="sync-new-invite" role="status">
                      <span className="field-label">New invite code</span>
                      <div className="sync-link-row">
                        <input
                          className="text-input sync-url sync-code-input"
                          readOnly
                          value={newInvite}
                          aria-label="New invite code"
                          onFocus={(e) => e.currentTarget.select()}
                        />
                        <button type="button" className="btn primary" onClick={() => void copyInvite(newInvite)}>
                          {copiedInvite === newInvite ? 'Copied' : 'Copy code'}
                        </button>
                      </div>
                      <p className="sync-tip">
                        Send this code to a teammate. They sign in to their own account, open Sync, and join with the
                        code.
                      </p>
                    </div>
                  )}

                  {invites.length > 0 && (
                    <div className="sync-list-wrap">
                      <span className="field-label">Invite codes</span>
                      <ul className="sync-list" aria-label="Invite codes">
                        {invites.map((invite) => (
                          <li key={invite.code} className="sync-list-row">
                            <span className="sync-code">{invite.code}</span>
                            <span className="sync-list-meta">
                              {ROLE_SHORT[invite.role]} · {when(invite.createdAt)}
                            </span>
                            <div className="sync-list-actions">
                              <button type="button" className="btn" onClick={() => void copyInvite(invite.code)}>
                                {copiedInvite === invite.code ? 'Copied' : 'Copy'}
                              </button>
                              <button
                                type="button"
                                className="btn danger"
                                aria-label={`Revoke invite ${invite.code}`}
                                onClick={() => void revokeInvite(invite.code)}
                                disabled={teamBusy}
                              >
                                Revoke
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {members.length > 0 && (
                    <div className="sync-list-wrap">
                      <span className="field-label">Members</span>
                      <ul className="sync-list" aria-label="Team members">
                        {members.map((member) => (
                          <li key={member.name} className="sync-list-row">
                            <span className="sync-member-name">{member.name}</span>
                            <label className="sync-role-field sync-member-role">
                              <span className="sync-visually-hidden">Role for {member.name}</span>
                              <select
                                className="text-input sync-select sync-mini-select"
                                value={member.role}
                                aria-label={`Role for ${member.name}`}
                                onChange={(e) => void changeMemberRole(member.name, e.currentTarget.value as TeamRole)}
                                disabled={teamBusy}
                              >
                                <option value="viewer">{ROLE_LABEL.viewer}</option>
                                <option value="editor">{ROLE_LABEL.editor}</option>
                              </select>
                            </label>
                            <div className="sync-list-actions">
                              <button
                                type="button"
                                className="btn danger"
                                aria-label={`Remove ${member.name}`}
                                onClick={() => void removeMember(member.name)}
                                disabled={teamBusy}
                              >
                                Remove
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <form className="sync-join" onSubmit={(e) => void joinTeam(e)}>
                    <label className="sync-field">
                      <span className="field-label">Join a team workspace</span>
                      <div className="sync-link-row">
                        <input
                          className="text-input sync-url"
                          value={joinCode}
                          onChange={(e) => setJoinCode(e.target.value)}
                          placeholder="Invite code"
                          aria-label="Invite code"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                          maxLength={40}
                        />
                        <button type="submit" className="btn" disabled={teamBusy}>
                          Join
                        </button>
                      </div>
                    </label>
                    <p className="sync-tip">
                      Joining loads the team&apos;s workspace on this device. Your own workspace stays on your account
                      until you leave the team.
                    </p>
                  </form>
                </>
              )}
            </section>

            <section className="sync-section" aria-labelledby="sync-account-title">
              <h3 id="sync-account-title" className="sync-section-title">
                Account
              </h3>
              {acctNote && (
                <p className="sync-acct-note" role="status">
                  {acctNote}
                </p>
              )}
              {acctError && (
                <p className="sync-account-error" role="alert">
                  {acctError}
                </p>
              )}
              <div className="sync-section-actions">
                <button
                  type="button"
                  className="btn"
                  aria-expanded={pwOpen}
                  onClick={() => {
                    setPwOpen((open) => !open);
                    setPwError(null);
                    setAcctNote(null);
                    setAcctError(null);
                  }}
                >
                  {pwOpen ? 'Close password form' : 'Change password'}
                </button>
                <button type="button" className="btn" onClick={() => void signOutOthers()} disabled={acctBusy}>
                  Sign out other devices
                </button>
              </div>

              {pwOpen && (
                <form className="sync-form sync-subform" onSubmit={(e) => void savePassword(e)}>
                  <label className="sync-field">
                    <span className="field-label">Current password</span>
                    <input
                      className="text-input"
                      type="password"
                      name="currentPassword"
                      value={pwCurrent}
                      onChange={(e) => setPwCurrent(e.target.value)}
                      autoComplete="current-password"
                      maxLength={128}
                    />
                  </label>
                  <label className="sync-field">
                    <span className="field-label">New password</span>
                    <input
                      className="text-input"
                      type="password"
                      name="newPassword"
                      value={pwNew}
                      onChange={(e) => setPwNew(e.target.value)}
                      autoComplete="new-password"
                      maxLength={128}
                      placeholder="At least 8 characters"
                    />
                  </label>
                  <label className="sync-field">
                    <span className="field-label">Confirm new password</span>
                    <input
                      className="text-input"
                      type="password"
                      name="confirmPassword"
                      value={pwConfirm}
                      onChange={(e) => setPwConfirm(e.target.value)}
                      autoComplete="new-password"
                      maxLength={128}
                    />
                  </label>
                  {pwError && (
                    <p className="sync-account-error" role="alert">
                      {pwError}
                    </p>
                  )}
                  <div className="sync-inline-actions">
                    <button type="submit" className="btn primary" disabled={acctBusy}>
                      {acctBusy ? 'Please wait…' : 'Save new password'}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setPwOpen(false);
                        setPwError(null);
                        setPwCurrent('');
                        setPwNew('');
                        setPwConfirm('');
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="sync-tip">
                    After a password change, your other devices are signed out and must sign in again.
                  </p>
                </form>
              )}

              {deleteOpen ? (
                <div className="sync-danger-box" role="group" aria-label="Delete account">
                  <p className="sync-danger-text">
                    This deletes your account and the workspace saved to it. Robots saved on this device stay. This
                    cannot be undone.
                  </p>
                  <label className="sync-field">
                    <span className="field-label">Password</span>
                    <input
                      className="text-input"
                      type="password"
                      name="deletePassword"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      autoComplete="current-password"
                      maxLength={128}
                    />
                  </label>
                  {deleteError && (
                    <p className="sync-account-error" role="alert">
                      {deleteError}
                    </p>
                  )}
                  <div className="sync-inline-actions">
                    <button
                      type="button"
                      className="btn danger solid"
                      onClick={() => void confirmDelete()}
                      disabled={acctBusy}
                    >
                      {acctBusy ? 'Please wait…' : 'Delete account forever'}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setDeleteOpen(false);
                        setDeleteError(null);
                        setDeletePassword('');
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn danger sync-delete-btn"
                  onClick={() => {
                    setDeleteOpen(true);
                    setDeleteError(null);
                    setDeletePassword('');
                    setAcctNote(null);
                    setAcctError(null);
                  }}
                >
                  Delete account
                </button>
              )}
            </section>

            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void sync.signOut().then((ok) => {
                    if (ok) onClose();
                  });
                }}
              >
                Sign out
              </button>
              <button type="button" className="btn primary" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : (
          <form className="sync-form" onSubmit={(e) => void submit(e)}>
            <p>
              Use the same account on your phone and computer. Sign in on a new device to load the robots saved to this
              account.
            </p>
            <div className="sync-modes" role="group" aria-label="Account action">
              <button
                type="button"
                className={mode === 'login' ? 'sync-mode active' : 'sync-mode'}
                aria-pressed={mode === 'login'}
                onClick={() => pickMode('login')}
              >
                Sign in
              </button>
              <button
                type="button"
                className={mode === 'register' ? 'sync-mode active' : 'sync-mode'}
                aria-pressed={mode === 'register'}
                onClick={() => pickMode('register')}
              >
                Create account
              </button>
            </div>
            <label className="sync-field">
              <span className="field-label">Name</span>
              <input
                className="text-input"
                name="username"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={24}
                placeholder="3 to 24 letters or numbers"
              />
            </label>
            <label className="sync-field">
              <span className="field-label">Password</span>
              <input
                className="text-input"
                type="password"
                name="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                maxLength={128}
                placeholder={mode === 'login' ? 'Your password' : 'At least 8 characters'}
              />
            </label>
            {error && (
              <p className="sync-error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </div>
            <p className="sync-tip">
              The name and password stay on your own VEX Lab server. Do not use a password you use on other sites.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
