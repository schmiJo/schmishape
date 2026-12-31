import { makeReady, readying } from './documents/ready';
import * as checks from './checks/store';
import { equations } from './assembly/dynamics';
import { runTool } from './ai/tools';
import { linksAt } from './assembly/mechanism';
import { mechanism } from './assembly/store';
import { simulation, wayTo } from './assembly/motion';
import { urdfFiles, zip } from './assembly/urdf';
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import { desktop } from './desktop';
import { wholeText } from './engine/blobs';
import * as built from './engine/built';
import * as steps from './engine/steps';
import { ErrorBoundary } from 'solid-js';
import { render } from 'solid-js/web';
import { engine, EngineCrash } from './engine/client';
import { openDialog, acceptDialog, cancelDialog, dialogError, setValue as dialogSetValue, startFeature, values as dialogValues } from './features/dialog';
import { work, faceList, busy, doc, documentText, lastTime, mesh, mutate, opens, pushUndo, sayOpening, setRollback, volumeNow, sketchRegions, StillOpening, stopEngine } from './store/doc';
import * as assembly from './assembly/store';
import * as tabs from './store/tabs';
import * as variables from './store/variables';
import { changeShared, commit, undo, redo, setParameters, useSharedFor } from './store/doc';
import * as drawing from './drawing/store';
import { finishSketch, session } from './sketch/controller';
import { view } from './viewport/instance';
import * as dimension from './sketch/dimension';
import { litDimensions } from './sketch/lit';
import { lit, selectedRegions, selection, setSelection, toast } from './store/ui';
import * as shortcuts from './shortcuts';
import { App, Crashed } from './ui/App';
import * as preview from './preview/store';
import * as variants from './variants/store';
import * as documents from './documents/store';
import * as tabView from './documents/here';
import * as thickness from './print/colors';
import { Tooltip } from './ui/Tooltip';
import { sheetParts } from './store/sheetmetal';
import './store/volumes';
import './store/kernel';
import * as folders from './store/varfolders';
import * as uses from './store/uses';
import { saveWholeDocument } from './files';
import { askToClose } from './ui/Closing';
import { finish } from './store/filed';
import { createVersion, documentFile, openDocumentFile, unsaved, versions, versionTexts } from './store/versions';
import * as branches from './versions/branches';
import { changesBetween } from './versions/changes';
import * as placing from './assembly/placing';

// The same tool API the UI uses, for scripts and the console.
(window as any).schmishape = { makeReady, readying, work, faceList, openDialog, acceptDialog, cancelDialog, dialogError, branches, createVersion, versions, changesBetween, shortcuts, steps, tabView, unsaved, askToClose, finish, documentFile, openDocumentFile, versionTexts, saveWholeDocument, runTool, dialogSetValue, get engine() { return engine; }, EngineCrash, stopEngine, busy, opens, lastTime, wholeText, built, doc, documentText, mesh, mutate, volumeNow, pushUndo, setRollback, sketchRegions, sheetParts, variables: { ...variables, ...folders, changeShared, commit, undo, redo, setParameters, useSharedFor }, uses, lit, litDimensions, dimension, robot: { mechanism, wayTo, equations, linksAt, urdfFiles, zip, simulation }, startFeature, tabs, assembly, placing, checks, drawing, preview, variants, documents, thickness, view, session, finishSketch, dialogValues, selection, setSelection, selectedRegions };

// Nothing should fail silently. Whatever nobody caught says so on screen.
const report = (message: string) => {
  if (!message.startsWith('ResizeObserver')) toast(`Something went wrong. ${message}`, 'error');
};
window.addEventListener('error', (e) => report(e.message));
window.addEventListener('unhandledrejection', (e) => {
  if (!(e.reason instanceof StillOpening)) return report(e.reason?.message ?? String(e.reason));
  // Nothing went wrong: it was asked for too early.
  e.preventDefault();
  sayOpening();
});

render(
  () => (
    <ErrorBoundary fallback={(error) => <Crashed error={error} />}>
      <App />
      <Tooltip />
    </ErrorBoundary>
  ),
  document.getElementById('root')!,
);

if (import.meta.env.PROD && !desktop && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
