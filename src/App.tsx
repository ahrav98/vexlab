import { useEffect, useState } from 'react';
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
import { useBuilder } from './builder/useBuilder';
import { useRobotEditor } from './useRobotEditor';
import { useRobotCommands } from './useRobotCommands';
import { useToast } from './useToast';

export default function App() {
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
    canUndo,
    canRedo,
  } = useRobotEditor();
  const { toast, showToast } = useToast();
  const [view, setView] = useState<AppView>('builder');
  const [chatOk, setChatOk] = useState(true);
  const [chats, setChats] = useState<Record<string, ChatMsg[]>>(() => loadChats());
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiChecked, setAiChecked] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);

  const builder = useBuilder({
    robotRef,
    changeCurrent,
    undoStep,
    redoStep,
    canUndo,
    canRedo,
    showToast,
    shortcutsEnabled: view === 'builder' && !shareUrl,
  });

  const commands = useRobotCommands({
    state,
    setState,
    robotRef,
    changeCurrent,
    forgetHistory,
    builder,
    setView,
    shareUrl,
    setShareUrl,
    chats,
    setChats,
    showToast,
  });

  useEffect(() => {
    setChatOk(saveChats(chats));
  }, [chats]);

  async function refreshAi() {
    const s = await fetchAiStatus();
    setAiStatus(s);
    setAiChecked(true);
  }

  useEffect(() => {
    void refreshAi();
  }, []);

  function openView(next: AppView) {
    setView(next);
    window.scrollTo(0, 0);
    if (next !== 'builder') builder.closeDryRun();
    if (next === 'ai' || next === 'photo' || next === 'design') void refreshAi();
  }

  const savedLabel = `Saved ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const storageOk = saveOk && chatOk;
  const robotChats = chats[robot.id] ?? [];
  const programCount = robot.programs?.length ?? 0;

  return (
    <div className="app">
      <TopBar
        robotName={robot.name}
        savedLabel={savedLabel}
        storageOk={storageOk}
        view={view}
        programCount={programCount}
        robotCount={state.robots.length}
        onNameChange={(name) => changeCurrent((r) => ({ ...r, name }), { mergeKey: 'robot-name' })}
        onNameBlur={(name) => {
          if (!name.trim()) changeCurrent((r) => ({ ...r, name: 'Untitled Robot' }), { mergeKey: 'robot-name' });
        }}
        onOpenView={openView}
        onShare={commands.openShare}
        onNewRobot={commands.newRobot}
      />

      {view === 'builder' && (
        <BuilderWorkspace robot={robot} applyTemplate={commands.applyTemplate} builder={builder} />
      )}

      {view === 'plan' && (
        <PathPlanner
          key={robot.id}
          robot={robot}
          onSaveProgram={commands.saveProgram}
          onOpenBuilder={() => openView('builder')}
          onNotify={showToast}
        />
      )}

      {view === 'photo' && (
        <PhotoScan
          robotName={robot.name}
          status={aiStatus}
          statusChecked={aiChecked}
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
          onRefreshStatus={() => void refreshAi()}
          onApply={commands.applyDesign}
        />
      )}

      {view === 'ai' && (
        <AiView
          robot={robot}
          status={aiStatus}
          statusChecked={aiChecked}
          onRefreshStatus={() => {
            void refreshAi();
            showToast('AI status refreshed.');
          }}
          messages={robotChats}
          setMessages={(updater) =>
            setChats((prev) => ({ ...prev, [robot.id]: updater(prev[robot.id] ?? []).slice(-80) }))
          }
          onClearChat={() => setChats((prev) => ({ ...prev, [robot.id]: [] }))}
          onSaveProgram={commands.saveProgram}
          onPreviewCode={commands.previewCode}
          onApplyChatFix={commands.applyChatFix}
          onUndoChatFix={commands.undoChatFix}
        />
      )}

      {view === 'programs' && (
        <ProgramsView
          robot={robot}
          onRename={commands.renameProgram}
          onDelete={commands.deleteProgram}
          onPreview={commands.previewCode}
          onGoAi={() => openView('ai')}
          onApplyProgramFix={commands.applyProgramFix}
          onUndoProgramFix={commands.undoProgramFix}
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
        />
      )}

      {shareUrl && (
        <ShareDialog
          robotName={robot.name}
          url={shareUrl}
          onCopy={() => void commands.copyShareLink()}
          onClose={() => setShareUrl(null)}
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
