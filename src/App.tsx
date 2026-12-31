import { useEffect, useRef, useState } from 'react';
import type { AppView } from './types';
import { fetchAiStatus } from './api';
import type { AiStatus } from './api';
import { loadChats, saveChats } from './clipboard';
import type { ChatMsg } from './clipboard';
import { RobotsView } from './components/RobotsView';
import { AiView } from './components/AiView';
import { PhotoScan } from './components/PhotoScan';
import { DesignView } from './components/DesignView';
import { ProgramsView } from './components/ProgramsView';
import { PathPlanner } from './components/PathPlanner';
import { TopBar } from './components/TopBar';
import { BuilderWorkspace } from './components/BuilderWorkspace';
import { ShareDialog } from './components/ShareDialog';
import { FirstRobotGuide } from './components/FirstRobotGuide';
import { TrashDialog } from './components/TrashDialog';
import { VersionsDialog } from './components/VersionsDialog';
import { UpdateNotice } from './components/UpdateNotice';
import { InstallDialog } from './components/InstallDialog';
import { useUpdateNotice } from './useUpdateNotice';
import { useOnlineStatus } from './useOnlineStatus';
import {
  OFFLINE_BANNER_NO_STORAGE,
  OFFLINE_BANNER_READ_ONLY,
  OFFLINE_BANNER_SAVED,
  OFFLINE_BANNER_WORKS,
  OFFLINE_NOTE,
} from './offline';
import { useBuilder } from './builder/useBuilder';
import { useRobotEditor } from './useRobotEditor';
import { useRobotCommands } from './useRobotCommands';
import { useToast } from './useToast';
import { useTabGuard } from './useTabSync';
import { WiringSheetButton } from './components/WiringSheetButton';
import { SyncDialog } from './components/SyncDialog';
import { useWorkspaceSync } from './useWorkspaceSync';
import { canSharePrograms } from './backup';
import { GUIDE_EXAMPLE_REQUEST, brokenExampleProgram, dismissGuide, guideDryRunProgram, shouldAutoOpenGuide } from './guide';
import { isShareHash, viewFromHash, viewUrlFor } from './viewUrl';
import { addAutoVersion, addVersion, forgetVersions, listVersions, removeVersion, restoreFromVersion } from './versionStore';
import type { RobotVersion } from './versionStore';
import { clearTrash, loadTrash } from './trash';
import type { TrashEntry } from './trash';

export default function App() {
  const tabGuard = useTabGuard();
  const {
    state,
    setState,
    robot,
    robotRef,
    savedAt,
    saveOk,
    changeCurrent,
    undoStep,
    redoStep,
    forgetHistory,
    replaceState,
    canUndo,
    canRedo,
  } = useRobotEditor({ allowSave: tabGuard.isOwner });
  const { toast, showToast } = useToast();
  const [chats, setChats] = useState<Record<string, ChatMsg[]>>(() => loadChats());
  const sync = useWorkspaceSync({
    state,
    chats,
    applyRemoteState: replaceState,
    applyRemoteChats: setChats,
    isOwner: tabGuard.isOwner,
    showToast,
  });
  const updateNotice = useUpdateNotice();
  const online = useOnlineStatus();
  const [syncOpen, setSyncOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [view, setViewState] = useState<AppView>(() =>
    typeof window === 'undefined' ? 'builder' : viewFromHash(window.location.hash),
  );
  const [chatOk, setChatOk] = useState(true);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiChecked, setAiChecked] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharePrograms, setSharePrograms] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<RobotVersion[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([]);
  const [guideOpen, setGuideOpen] = useState(false);
  // Guide evidence is kept per robot for this session: which program was dry run, fixed, or selected.
  const [guideDryRun, setGuideDryRun] = useState<{ robotId: string; programId: string | null } | null>(null);
  const [guideRouteDryRunRobotId, setGuideRouteDryRunRobotId] = useState<string | null>(null);
  const [guideFix, setGuideFix] = useState<{ robotId: string; programId: string } | null>(null);
  const [programFocus, setProgramFocus] = useState<{ robotId: string; programId: string } | null>(null);
  const guideChecked = useRef(false);

  const builder = useBuilder({
    robotRef,
    changeCurrent,
    undoStep,
    redoStep,
    canUndo,
    canRedo,
    showToast,
    shortcutsEnabled: view === 'builder' && !shareUrl && !syncOpen && !versionsOpen && !trashOpen && !installOpen,
  });

  const commands = useRobotCommands({
    state,
    setState,
    robotRef,
    changeCurrent,
    forgetHistory,
    builder,
    setView: showView,
    shareUrl,
    setShareUrl,
    chats,
    setChats,
    showToast,
  });

  useEffect(() => {
    // A read-only tab must not overwrite chats saved by the editor tab.
    if (!tabGuard.isOwner) return;
    setChatOk(saveChats(chats));
  }, [chats, tabGuard.isOwner]);

  async function refreshAi() {
    const s = await fetchAiStatus();
    setAiStatus(s);
    setAiChecked(true);
  }

  useEffect(() => {
    void refreshAi();
  }, []);

  // Open the first-robot guide by itself only for a fresh, unused starter robot.
  useEffect(() => {
    if (guideChecked.current) return;
    guideChecked.current = true;
    if (shouldAutoOpenGuide(state)) setGuideOpen(true);
  }, [state]);

  // Keep the open view in the URL, so refresh, Back, and shared view links work.
  // A #share= link is left alone for the share handler, which adds the robot and moves to Builder.
  useEffect(() => {
    function readUrl() {
      if (isShareHash(window.location.hash)) return;
      const next = viewFromHash(window.location.hash);
      setViewState((cur) => (cur === next ? cur : next));
    }
    window.addEventListener('popstate', readUrl);
    window.addEventListener('hashchange', readUrl);
    return () => {
      window.removeEventListener('popstate', readUrl);
      window.removeEventListener('hashchange', readUrl);
    };
  }, []);

  /** Set the open view, add a history entry, and put the view in the URL. */
  function showView(next: AppView) {
    setViewState(next);
    try {
      const target = viewUrlFor(next, window.location.href);
      if (target !== window.location.href) window.history.pushState({ view: next }, '', target);
    } catch {
      // The URL API can be blocked in some sandboxes. The app still works without URL updates.
    }
  }

  function openView(next: AppView) {
    showView(next);
    window.scrollTo(0, 0);
    if (next !== 'builder') builder.closeDryRun();
    if (next === 'ai' || next === 'photo' || next === 'design') void refreshAi();
  }

  function handlePreviewCode(code: string, programId?: string) {
    const current = robotRef.current;
    const started = commands.previewCode(code);
    if (!started) return;
    // A preview of saved code counts as a dry run of that program; other previews have no program id.
    const saved = programId ? { id: programId } : (current.programs ?? []).find((program) => program.code === code);
    setGuideDryRun({ robotId: current.id, programId: saved?.id ?? null });
  }

  function openGuide() {
    openView('builder');
    setGuideOpen(true);
  }

  function closeGuide() {
    dismissGuide();
    setGuideOpen(false);
  }

  function openVersions() {
    setVersions(listVersions(robotRef.current.id));
    setVersionsOpen(true);
  }

  function createVersion(name: string) {
    const current = robotRef.current;
    const saved = addVersion(current.id, name, current, false);
    if (!saved) {
      showToast('Could not save a restore point. Browser storage may be full or blocked.');
      return;
    }
    setVersions(listVersions(current.id));
    showToast(`Saved restore point "${saved.name}".`);
  }

  function restoreVersion(versionId: string) {
    const current = robotRef.current;
    const version = listVersions(current.id).find((v) => v.id === versionId);
    if (!version) {
      setVersions(listVersions(current.id));
      showToast('That restore point is no longer there.');
      return;
    }
    // Keep the current robot as an automatic point before it is replaced.
    addAutoVersion(current, 'Before restore');
    changeCurrent(() => restoreFromVersion(current, version));
    builder.selectPart(null);
    builder.closeDryRun();
    setShareUrl(null);
    setSharePrograms(false);
    setVersions(listVersions(current.id));
    showToast(`Restored "${version.name}".`);
  }

  function deleteVersion(versionId: string) {
    const current = robotRef.current;
    const removed = removeVersion(current.id, versionId);
    setVersions(listVersions(current.id));
    showToast(removed ? 'Restore point deleted.' : 'That restore point was already gone.');
  }

  function openTrash() {
    setTrashEntries(loadTrash());
    setTrashOpen(true);
  }

  function restoreTrashRobot(entryId: string) {
    commands.restoreTrashedRobot(entryId);
    setTrashEntries(loadTrash());
  }

  function restoreTrashProgram(entryId: string) {
    commands.restoreTrashedProgram(entryId);
    setTrashEntries(loadTrash());
  }

  function emptyTrash() {
    const items = loadTrash();
    for (const item of items) {
      if (item.kind === 'robot') forgetVersions(item.robot.id);
    }
    clearTrash();
    setTrashEntries([]);
    showToast('Trash emptied.');
  }

  const savedLabel = `Saved ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const storageOk = saveOk && chatOk;
  const robotChats = chats[robot.id] ?? [];
  const programCount = robot.programs?.length ?? 0;
  // A team viewer can look at the shared workspace, but changes do not save to it.
  const teamViewer = Boolean(sync.workspace && sync.workspace.role === 'viewer');
  const readOnly = Boolean(tabGuard.banner) || teamViewer;
  const readOnlyTitle =
    teamViewer && sync.workspace
      ? `View only: you are viewing ${sync.workspace.ownerName}'s team workspace. Changes here do not save to it.`
      : undefined;
  const offlineSaveNote = readOnly ? OFFLINE_BANNER_READ_ONLY : !storageOk ? OFFLINE_BANNER_NO_STORAGE : OFFLINE_BANNER_SAVED;

  return (
    <div className="app">
      <TopBar
        robotName={robot.name}
        savedLabel={savedLabel}
        storageOk={storageOk}
        readOnly={readOnly}
        readOnlyTitle={readOnlyTitle}
        view={view}
        programCount={programCount}
        robotCount={state.robots.length}
        onNameChange={(name) => changeCurrent((r) => ({ ...r, name }), { mergeKey: 'robot-name' })}
        onNameBlur={(name) => {
          if (!name.trim()) changeCurrent((r) => ({ ...r, name: 'Untitled Robot' }), { mergeKey: 'robot-name' });
        }}
        onOpenView={openView}
        onShare={() => {
          setSharePrograms(false);
          commands.openShare(false);
        }}
        onNewRobot={commands.newRobot}
        onInstall={() => setInstallOpen(true)}
        onGuide={openGuide}
        onVersions={openVersions}
        onTrash={openTrash}
        syncStatus={sync.status}
        syncUser={sync.user?.name ?? null}
        onSync={() => setSyncOpen(true)}
        wiringButton={<WiringSheetButton robot={robot} compact />}
      />

      {tabGuard.banner && (
        <div className="tab-guard-banner" role="status">
          <span>{tabGuard.banner}</span>
          {tabGuard.canTakeOver && (
            <button type="button" className="btn tab-guard-btn" onClick={tabGuard.takeOver}>
              Use this tab
            </button>
          )}
        </div>
      )}

      {teamViewer && sync.workspace && (
        <div className="tab-guard-banner team-viewer-banner" role="status">
          <span>
            View only: you are viewing {sync.workspace.ownerName}&rsquo;s team workspace. Changes you make here do not
            save to the team workspace.
          </span>
        </div>
      )}

      {!online && (
        <div className="offline-banner" role="status">
          <strong>{OFFLINE_NOTE}.</strong> {OFFLINE_BANNER_WORKS} {offlineSaveNote}
        </div>
      )}

      {updateNotice.updateReady && <UpdateNotice onReload={updateNotice.reload} onDismiss={updateNotice.dismiss} />}

      {view === 'builder' && (
        <BuilderWorkspace robot={robot} applyTemplate={commands.applyTemplate} builder={builder} />
      )}

      {view === 'plan' && (
        <PathPlanner
          key={`${robot.id}:${sync.pathsVersion}`}
          robot={robot}
          onSaveProgram={(code, request) => Boolean(commands.saveProgram(code, request))}
          onOpenBuilder={() => openView('builder')}
          onNotify={showToast}
          onRouteDryRun={() => setGuideRouteDryRunRobotId(robotRef.current.id)}
        />
      )}

      {view === 'photo' && (
        <PhotoScan
          key={robot.id}
          robotId={robot.id}
          robotName={robot.name}
          status={aiStatus}
          statusChecked={aiChecked}
          offline={!online}
          onRefreshStatus={() => void refreshAi()}
          onBuild={commands.buildFromPhoto}
        />
      )}

      {view === 'design' && (
        <DesignView
          key={robot.id}
          robot={robot}
          status={aiStatus}
          statusChecked={aiChecked}
          offline={!online}
          onRefreshStatus={() => void refreshAi()}
          onApply={commands.applyDesign}
        />
      )}

      {view === 'ai' && (
        <AiView
          robot={robot}
          status={aiStatus}
          statusChecked={aiChecked}
          offline={!online}
          onRefreshStatus={() => {
            void refreshAi();
            showToast('AI status refreshed.');
          }}
          messages={robotChats}
          setMessages={(updater) =>
            setChats((prev) => ({ ...prev, [robot.id]: updater(prev[robot.id] ?? []).slice(-80) }))
          }
          onClearChat={() => setChats((prev) => ({ ...prev, [robot.id]: [] }))}
          onSaveProgram={(code, request, undoFix) => Boolean(commands.saveProgram(code, request, undoFix))}
          onPreviewCode={handlePreviewCode}
          onApplyChatFix={commands.applyChatFix}
          onUndoChatFix={commands.undoChatFix}
        />
      )}

      {view === 'programs' && (
        <ProgramsView
          robot={robot}
          onRename={commands.renameProgram}
          onDelete={commands.deleteProgram}
          onPreview={handlePreviewCode}
          onGoAi={() => openView('ai')}
          onSaveCode={commands.saveEditedProgram}
          onDuplicate={commands.duplicateSavedProgram}
          onImportProgram={commands.importProgram}
          onApplyProgramFix={commands.applyProgramFix}
          onUndoProgramFix={commands.undoProgramFix}
          onCodeFixed={(programId) => setGuideFix({ robotId: robotRef.current.id, programId })}
          fixedProgramId={guideFix?.robotId === robot.id ? guideFix.programId : null}
          focusProgramId={programFocus?.robotId === robot.id ? programFocus.programId : null}
          onFocusApplied={() => setProgramFocus(null)}
        />
      )}

      {view === 'robots' && (
        <RobotsView
          robots={state.robots}
          currentId={robot.id}
          onOpen={commands.openRobot}
          onDelete={commands.deleteRobot}
          onNew={commands.newRobot}
          onUseTemplate={commands.applyTemplate}
          onBackup={commands.saveBackup}
          onRestore={(file) => void commands.restoreBackup(file)}
          onSaveRobotFile={commands.saveRobotFile}
          onLoadRobotFile={(file) => void commands.importRobotFile(file)}
          lastBackupAt={commands.lastBackupAt}
          storageOk={storageOk}
          readOnly={readOnly}
          readOnlyTitle={readOnlyTitle}
        />
      )}

      {syncOpen && <SyncDialog sync={sync} onClose={() => setSyncOpen(false)} onBackup={commands.saveBackup} />}

      {installOpen && <InstallDialog onClose={() => setInstallOpen(false)} />}

      {versionsOpen && (
        <VersionsDialog
          robot={robot}
          versions={versions}
          onClose={() => setVersionsOpen(false)}
          onCreate={createVersion}
          onRestore={restoreVersion}
          onDelete={deleteVersion}
        />
      )}

      {trashOpen && (
        <TrashDialog
          entries={trashEntries}
          onRestoreRobot={restoreTrashRobot}
          onRestoreProgram={restoreTrashProgram}
          onEmpty={emptyTrash}
          onClose={() => setTrashOpen(false)}
        />
      )}

      {shareUrl && (
        <ShareDialog
          robotName={robot.name}
          url={shareUrl}
          onCopy={() => void commands.copyShareLink()}
          onClose={() => {
            setShareUrl(null);
            setSharePrograms(false);
          }}
          includePrograms={sharePrograms}
          programCount={programCount}
          canIncludePrograms={canSharePrograms(robot)}
          onIncludeProgramsChange={(include) => {
            setSharePrograms(include);
            commands.openShare(include);
          }}
        />
      )}

      {/* The guide stays out of views its steps do not use, so it never covers their actions. */}
      {(view === 'builder' || view === 'ai' || view === 'programs') && (
      <FirstRobotGuide
        robot={robot}
        open={guideOpen}
        hasChat={robotChats.some((message) => message.mode === 'code')}
        dryRunDone={guideDryRun?.robotId === robot.id}
        dryRunProgramId={guideDryRun?.robotId === robot.id ? guideDryRun.programId : null}
        fixedProgramId={guideFix?.robotId === robot.id ? guideFix.programId : null}
        routeDryRun={guideRouteDryRunRobotId === robot.id}
        onPlacePart={(partId) => {
          openView('builder');
          builder.placeFromLibrary(partId);
        }}
        onAutoSetupDrive={commands.autoSetupDrive}
        onUseTemplate={commands.applyTemplate}
        onSelectPart={(id) => {
          openView('builder');
          builder.selectPart(id);
        }}
        onOpenView={(next) => openView(next)}
        onOpenPrograms={() => openView('programs')}
        onOpenPlan={() => openView('plan')}
        onAddExampleProgram={() => {
          const current = robotRef.current;
          const code = brokenExampleProgram(current);
          if (!code) {
            showToast('Set the drive ports and roles first.');
            return;
          }
          const id = commands.saveProgram(code, GUIDE_EXAMPLE_REQUEST);
          if (!id) return;
          // Open Programs on the new example, even when other programs are already saved.
          setProgramFocus({ robotId: current.id, programId: id });
          openView('programs');
          setGuideOpen(false);
        }}
        onDryRun={(mission) => {
          const current = robotRef.current;
          const fixedId = guideFix?.robotId === current.id ? guideFix.programId : null;
          const program =
            guideDryRunProgram(current, mission, { fixedProgramId: fixedId }) ?? current.programs?.[0];
          if (!program) {
            showToast('Save a program first. Ask for code in AI, then press Save.');
            return;
          }
          const started = commands.previewCode(program.code);
          if (started) {
            setGuideDryRun({ robotId: current.id, programId: program.id });
            setGuideOpen(false);
          }
        }}
        onClose={closeGuide}
      />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
