import { onCleanup, onMount, Show } from 'solid-js';
import { escapeTyping, handleKey, command } from '../commands';
import { SIDE_EVENTS, sideButton } from './backforward';
import { letGo, watchPointer } from './focus';
import { takeDropped, takePasted, takeOpened } from '../files';
import { AssemblyDialogs, AssemblyEmpty } from '../assembly/ui';
import { report } from '../assembly/report';
import { robotOpen, simulating } from '../assembly/motion';
import { ReportPanel } from '../assembly/Report';
import { loadsOpen } from '../assembly/holding';
import { LoadsPanel } from '../assembly/LoadsPanel';
import { RobotPanel, SimulatorPanel } from '../assembly/Simulator';
import { booted, doc, lastTime, opens, setAsideAutosave, setAutosaveKey } from '../store/doc';
import { watchShape } from '../store/last';
import { bootTabs, inAssembly, inDrawing, notStudio } from '../store/tabs';
import { DrawingForms, DrawingPanels, DrawingSheet } from '../drawing/ui';
import { flatOpen } from '../store/sheetmetal';
import { studioShown } from '../store/studio';
import { documentsOpen, glProblem, mode, setStopped, toast } from '../store/ui';
import { FeatureDialog } from './FeatureDialog';
import { NameHelp } from './NameHelp';
import { FlatPanel } from './FlatPanel';
import { MeasureBox } from './Measure';
import { SectionBar } from './SectionBar';
import { PatternBar } from './PatternBar';
import { PictureBar } from './PictureBar';
import { ThicknessBar } from './ThicknessBar';
import { PreviewMarks, PreviewPanel } from '../preview/ui';
import { ImportCard } from './ImportCard';
import { MassPanel, massOpen } from './MassPanel';
import { printOpen } from '../print/check';
import { PrintPanel } from './PrintPanel';
import { VersionsPanel } from './VersionsPanel';
import { ClaudePanel } from './ClaudePanel';
import { OnshapeJob } from './OnshapeJob';
import { OnshapePanel } from './OnshapePanel';
import { onshapeOpen } from '../onshape/open';
import { bootBridge, claudeOpen } from '../ai/bridge';
import { versionsOpen } from '../store/versions';
import { watchTabs } from '../documents/here';
import { Documents } from '../documents/ui';
import { CheckDialog, Checks } from '../checks/ui';
import { NoteDialog, RemarkMarks, Remarks } from '../remarks/ui';
import { AppearanceDialog } from './Appearance';
import { Icon } from './icons';
import { panelOpen, setPanelOpen } from './layout';
import { TabFinder } from './TabFinder';
import { Palette } from './Palette';
import { UsesPanel } from './UsesPanel';
import { VariableStudio } from './VariableStudio';
import { MergeStudio } from './MergeStudio';
import { mergeShown } from '../store/merging';
import { Panels, Sections, SideEdge } from './sections';
import { AssemblyPanels, Features, Parts, SharedVariables, Variables } from './Sidebar';
import { Settings, watchSettingsKeys } from './Settings';
import { Shortcuts } from './Shortcuts';
import { Closing } from './Closing';
import { bootFiled } from '../store/filed';
import { bootBranches } from '../versions/branches';
import { Readout } from './StatusBar';
import { Toasts } from './Toasts';
import { ToolBar } from './ToolBar';
import { TopBar } from './TopBar';
import { Viewport } from './Viewport';

/** If rendering itself fails, this is what's left: the reason, and a way out that doesn't depend on what broke. */
export function Crashed(props: { error: unknown }) {
  const said = () => (props.error instanceof Error ? props.error.message : String(props.error));
  setStopped(said());
  return (
    <div class="crashed" role="alert" data-testid="crashed">
      <h1>schmishape stopped</h1>
      <p>{said()}</p>
      <div>
        <button class="btn primary" onClick={() => location.reload()}>Reload</button>
        <button class="btn" onClick={() => { setAsideAutosave(); setAutosaveKey(null); location.reload(); }}>Reload with a new part</button>
      </div>
    </div>
  );
}

export function App() {
  watchSettingsKeys();
  watchShape();
  watchTabs();
  const showFlat = () => flatOpen() && !notStudio();
  onMount(() => {
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keydown', escapeTyping, true);
    window.addEventListener('pointerdown', watchPointer, true);
    window.addEventListener('keydown', watchPointer, true);
    for (const type of SIDE_EVENTS) window.addEventListener(type, sideButton, true);
    for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, takeDropped);
    window.addEventListener('paste', takePasted);
    window.addEventListener('click', letGo);
    window.addEventListener('change', letGo);
    bootTabs().then(bootBridge).then(takeOpened).then(bootFiled).then(bootBranches).catch((e) => toast(`The kernel couldn't start. ${(e as Error).message}`, 'error'));
    onCleanup(() => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keydown', escapeTyping, true);
      window.removeEventListener('pointerdown', watchPointer, true);
      window.removeEventListener('keydown', watchPointer, true);
      for (const type of SIDE_EVENTS) window.removeEventListener(type, sideButton, true);
      for (const type of ['dragover', 'drop'] as const) window.removeEventListener(type, takeDropped);
      window.removeEventListener('paste', takePasted);
      window.removeEventListener('click', letGo);
      window.removeEventListener('change', letGo);
    });
  });
  return (
    <div class="app stage">
      <Viewport />
      <Show when={inDrawing()}><DrawingSheet /></Show>
      <PreviewMarks />
      <RemarkMarks />
      <div class="ui" classList={{ drawing: inDrawing(), studied: !!studioShown() || !!mergeShown() }}>
        <TopBar />
        <div class="left">
          <div class="left-panel" classList={{ away: !panelOpen() }}>
            <Sections kind={() => (inDrawing() ? 'drawing' : notStudio() ? 'assembly' : 'studio')}>
              <Show when={!notStudio()} fallback={<>{inDrawing() ? <DrawingPanels /> : <AssemblyPanels />}<SharedVariables folds /></>}>
                <Features />
                <Parts />
                <Variables />
                <SharedVariables />
              </Show>
              <Remarks />
              <Checks />
            </Sections>
            <SideEdge />
            <button class="mini panel-toggle" aria-label="Hide the panel" data-tip="Hide the panel" onClick={() => setPanelOpen(false)} data-testid="panel-hide"><Icon name="panel" /></button>
          </div>
          <Show when={!panelOpen()}>
            <button class="panel-opener" aria-label="Show the panel" data-tip="Show the panel" onClick={() => setPanelOpen(true)} data-testid="panel-show"><Icon name="panel" /></button>
          </Show>
        </div>
        <div class="over-top">
          <SectionBar />
          <ThicknessBar />
          <PatternBar />
          <PictureBar />
        </div>
        <VariableStudio />
        <NameHelp />
        <MergeStudio />
        <div class="over-tools">
          <Show when={!documentsOpen()}><Toasts /></Show>
          <Show when={booted() && !opens() && !notStudio() && doc.features.length === 0 && mode() === 'part' && !glProblem()}>
            <div class="empty" data-testid="empty">
              <p>Right-click a plane to create a sketch.</p>
              <button class="link" onClick={() => void command('example').run()}>Open the example bracket</button>
            </div>
          </Show>
          <Show when={booted() && inAssembly() && !glProblem()}><AssemblyEmpty /></Show>
          <PreviewPanel />
        </div>
        <ToolBar />
        <div class="right">
          <Panels>
            <FeatureDialog />
            <AppearanceDialog />
            <CheckDialog />
            <NoteDialog />
            <Show when={booted() && inAssembly() && !glProblem()}><AssemblyDialogs /></Show>
            <Show when={inDrawing()}><DrawingForms /></Show>
            <Show when={showFlat()}><FlatPanel /></Show>
            <Show when={massOpen() && !notStudio() && mode() === 'part'}><MassPanel /></Show>
            <Show when={booted() && printOpen() && !lastTime() && !inDrawing() && !glProblem() && mode() !== 'sketch'}><PrintPanel /></Show>
            <Show when={booted() && inAssembly() && !glProblem() && report()}><ReportPanel /></Show>
            <Show when={booted() && inAssembly() && !glProblem() && simulating()}><SimulatorPanel /></Show>
            <Show when={booted() && inAssembly() && !glProblem() && loadsOpen()}><LoadsPanel /></Show>
            <Show when={booted() && inAssembly() && !glProblem() && robotOpen()}><RobotPanel /></Show>
            <UsesPanel />
            <Show when={versionsOpen() && mode() !== 'sketch'}><VersionsPanel /></Show>
            <Show when={claudeOpen()}><ClaudePanel /></Show>
            <Show when={onshapeOpen()}><OnshapePanel /></Show>
            <ImportCard />
          </Panels>
          <MeasureBox />
          <OnshapeJob />
          <Readout />
        </div>
      </div>
      <Palette />
      <TabFinder />
      <Documents />
      <Shortcuts />
      <Closing />
      <Settings />
    </div>
  );
}
