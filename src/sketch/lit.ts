import { createEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import { engine } from '../engine/client';
import { doc, mesh, namedValues } from '../store/doc';
import { sketchPlane } from '../store/planes';
import { notStudio } from '../store/tabs';
import { lit } from '../store/ui';
import { view } from '../viewport/instance';
import { sketchLinksOf, session } from './controller';
import { loadPlaces, type DimSpace } from './dimension';
import { drawn, toWorld, type Con, type SketchData, type V2 } from './geometry';
import { conHidden } from './links';
import { drawLitDimension } from './overlay';
import { pointIn } from './session';

interface Shown { space: DimSpace; con: Con; place?: V2 }
const [shown, setShown] = createSignal<Shown[]>([]);
export const litDimensions = shown;

/** A sketch that isn't open, as it is with the variables as they are now, for its dimensions to be drawn on. */
async function spaceOf(id: number): Promise<DimSpace | null> {
  const f = doc.features.find((x) => x.id === id), camera = view.renderer?.camera;
  if (f?.type !== 'constrained_sketch' || !camera) return null;
  const sketch: SketchData = JSON.parse(JSON.stringify(f.sketch)), plane = sketchPlane(f);
  const context = sketch.entities.some((e) => e.type === 'projected') ? { context: { plane: f.plane, position: doc.features.indexOf(f) } } : {};
  const r = await engine.call('sketch_solve', { sketch, parameters: namedValues(), ...context });
  if (!r.ok) return null;
  const data: SketchData = JSON.parse(r.text).sketch;
  const entity = (n: number) => { const e = data.entities.find((x) => x.id === n); return e ? drawn(e) : undefined; };
  return { data, camera, entity, pointAt: (ref: string) => pointIn(entity, ref), screen: (p: V2) => camera.project(toWorld(plane, p)) };
}

createRoot(() => createEffect(() => {
  const wanted = lit()?.dims ?? [];
  // It follows the model.
  mesh();
  if (!wanted.length || session() || notStudio()) {
    if (shown().length) { setShown([]); view.redraw(); }
    return;
  }
  let live = true;
  onCleanup(() => { live = false; });
  void Promise.all([...new Set(wanted.map((d) => d.feature))].map(async (id): Promise<Shown[]> => {
    const space = await spaceOf(id).catch(() => null);
    if (!space) return [];
    const places = loadPlaces(id), links = sketchLinksOf(id);
    return space.data.constraints.filter((c) => wanted.some((d) => d.feature === id && d.id === c.id) && !conHidden(links, c)).map((con) => ({ space, con, place: places.get(con.id) }));
  })).then((all) => {
    if (!live) return;
    setShown(all.flat());
    view.redraw();
  });
}));

export const drawLitDimensions = (ctx: CanvasRenderingContext2D) => { for (const x of shown()) drawLitDimension(ctx, x.space, x.con, x.place); };
