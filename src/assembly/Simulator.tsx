import { createSignal, For, Index, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { Icon } from '../ui/icons';
import { aim, closeSimulator, forgetPeaks, gravity, motors, readings, resetSimulator, robotName, running, runSimulator, saveRobot, setGravity, setMotorsOn, setRobotOpen, setStrength, simNotes, strength, type Reading } from './motion';
import { mechanism } from './store';
import { NumberField } from './ui';

const far = (r: Reading, v: number) => (r.type === 'revolute' ? `${v.toFixed(0)}°` : `${v.toFixed(1)} mm`);
const force = (r: Reading, v: number) => `${fmtNum(Number(Math.abs(v).toPrecision(3)))} ${r.type === 'revolute' ? 'N·m' : 'N'}`;

/** Gravity and motors on the assembly's joints: what each motor has to give, and what happens if it can't. */
export function SimulatorPanel() {
  const tooWeak = (r: Reading) => motors() && r.type === 'revolute' && strength() !== null && Math.abs(r.load) >= strength()! * 0.999;
  return (
    <section class="mass-panel" aria-label="Simulator" data-testid="simulator" data-card="simulator">
      <header class="flat-head">
        <h2>Simulator</h2>
        <button class="mini" aria-label="Close the simulator" data-tip="Close, and put the parts back" onClick={() => closeSimulator()}><Icon name="close" /></button>
      </header>
      <div class="mass-body sim-body">
        <div class="sim-row">
          <button class="btn primary" data-testid="sim-run" onClick={() => runSimulator(!running())}><Icon name={running() ? 'pause' : 'play'} size={13} />{running() ? 'Pause' : 'Run'}</button>
          <button class="btn" data-testid="sim-reset" onClick={resetSimulator}>Reset</button>
        </div>
        <label class="check"><input type="checkbox" data-testid="sim-gravity" checked={gravity()} onChange={(e) => setGravity(e.currentTarget.checked)} />Gravity</label>
        <label class="check"><input type="checkbox" data-testid="sim-motors" checked={motors()} onChange={(e) => setMotorsOn(e.currentTarget.checked)} />Motors on</label>
        <label class="field" classList={{ off: !motors() }}>
          <span class="field-label">Strongest</span>
          <span class="field-input">
            <input data-testid="sim-strength" placeholder="No limit" value={strength() ?? ''} disabled={!motors()} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => { const v = Number(e.currentTarget.value); setStrength(e.currentTarget.value.trim() && v > 0 ? v : null); e.currentTarget.value = strength() === null ? '' : String(strength()); }} />
            <span class="unit">N·m</span>
          </span>
        </label>
        <div class="sim-joints" data-testid="sim-joints">
          <Index each={readings()}>
            {(r) => (
              <div class="sim-joint" data-joint={r().name}>
                <span class="sim-name">{r().name}</span>
                <span class="sim-value">{far(r(), r().value)}</span>
                <input type="range" min={r().least} max={r().most} step={r().type === 'revolute' ? 1 : 0.5} value={r().goal} disabled={!motors() || (!!r().by && r().by!.includes(' and '))} aria-label={`Send ${r().name} to`} onInput={(e) => aim(r().joint, Number(e.currentTarget.value))} />
                <span class="sim-load" classList={{ weak: tooWeak(r()) }} data-tip={r().by ? `Moved by the motor of ${r().by}, through a relation` : `Most so far: ${force(r(), r().peak)}`}>{r().by ? 'Coupled' : motors() ? force(r(), r().load) : 'Off'}</span>
              </div>
            )}
          </Index>
        </div>
        <div class="sim-row">
          <button class="btn" data-testid="sim-keep" data-tip="Close, and leave the parts where they are now" onClick={() => closeSimulator(true)}>Keep this pose</button>
          <button class="btn" data-tip="Start the most each motor has given again" onClick={forgetPeaks}>Clear peaks</button>
        </div>
        <For each={simNotes()}>{(n) => <p class="report-note">{n}</p>}</For>
        <p class="report-note">Parts pass through each other and the floor. Contact isn’t simulated.</p>
      </div>
    </section>
  );
}

/** The assembly as a URDF robot, with its meshes, as one .zip. */
export function RobotPanel() {
  const [name, setName] = createSignal(robotName());
  const [paths, setPaths] = createSignal<'relative' | 'package'>('relative');
  const [effort, setEffort] = createSignal(10);
  const [speed, setSpeed] = createSignal(3);
  const m = () => mechanism();
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  return (
    <section class="mass-panel" aria-label="Export robot" data-testid="robot-panel" data-card="robot">
      <header class="flat-head">
        <h2>Export robot (URDF)</h2>
        <button class="mini" aria-label="Close Export robot" data-tip="Close" onClick={() => setRobotOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="mass-body sim-body">
        <p class="report-note" data-testid="robot-what">{count(m().links.length, 'link')} and {count(m().joints.filter((j) => j.type !== 'fixed').length, 'moving joint')}, {fmtNum(Number(m().links.reduce((t, l) => t + l.mass, 0).toPrecision(4)))} kg</p>
        <label class="field"><span class="field-label">Name</span><span class="field-input"><input class="left" data-testid="robot-name" value={name()} onKeyDown={(e) => e.stopPropagation()} onInput={(e) => setName(e.currentTarget.value)} /></span></label>
        <label class="field"><span class="field-label">For</span>
          <select class="select" data-testid="robot-paths" value={paths()} onChange={(e) => setPaths(e.currentTarget.value as 'relative')}>
            <option value="relative">MuJoCo, PyBullet, Isaac Sim</option>
            <option value="package">ROS 2, as a package</option>
          </select>
        </label>
        <NumberField label="Motor limit" unit="N·m" value={effort()} testid="robot-effort" set={(v) => setEffort(Math.max(0, v))} />
        <NumberField label="Speed limit" unit="rad/s" value={speed()} testid="robot-speed" set={(v) => setSpeed(Math.max(0, v))} />
        <Show when={m().notes.length}><For each={m().notes}>{(n) => <p class="report-note">{n}</p>}</For></Show>
        <button class="btn primary" data-testid="robot-save" disabled={!m().links.length} onClick={() => void saveRobot({ name: name().trim() || 'Robot', paths: paths(), effort: effort(), speed: speed() })}>Export</button>
        <p class="report-note">Slides take the two limits as N and m/s. Masses come from each part’s material, or the mass typed for it.</p>
      </div>
    </section>
  );
}
