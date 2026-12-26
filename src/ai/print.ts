import { AXIS_NAMES, alike, checkPart, setPrintSettings, solidParts, targetOf, threeMfFile, tooNarrow, tooThin, upFor, wrongSettings, type PrintSettings, type Target } from '../print/check';
import { asm, instanceName } from '../assembly/store';
import { partLabel } from '../features/words';
import { mesh, partLooks } from '../store/doc';
import { inAssembly } from '../store/tabs';
import type { V3 } from '../viewport/math';

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;
const at = (p: V3) => p.map(round);

/** The part asked about, or in words why there's none. */
async function partFor(a: any): Promise<Target | string> {
  if (inAssembly()) {
    if (a.body !== undefined) return 'In an assembly, say which instance rather than which body.';
    const all = asm().instances, i = a.instance === undefined ? (all.length === 1 ? all[0] : undefined) : all.find((x) => x.id === a.instance || instanceName(x) === a.instance);
    if (!i) return `Say which instance to check: ${all.map((x) => `${x.id} ${instanceName(x)}`).join(', ') || 'there are none yet'}.`;
    return (await targetOf(i.id)) ?? `${instanceName(i)} is no solid part, or its Part Studio can't be read.`;
  }
  if (a.instance !== undefined) return 'instance is for an assembly. In a Part Studio, say which body.';
  const list = solidParts(), label = (name: string) => partLabel(mesh()?.parts ?? [], name, partLooks());
  if (!list.length) return 'There is no solid part in this Part Studio yet.';
  const p = a.body === undefined ? (list.length === 1 ? list[0] : undefined) : list.find((x) => x.name === a.body) ?? list.find((x) => label(x.name) === a.body);
  if (!p) return `Say which body to check: ${list.map((x) => `${x.name} ${label(x.name)}`).join(', ')}.`;
  return (await targetOf(p.name)) ?? 'That part is gone.';
}

function upWrong(t: Target, up: unknown): string | null {
  if (up === undefined || AXIS_NAMES.includes(up as string)) return null;
  return typeof up === 'string' && !upFor(t, up).lost ? null : `up is ${AXIS_NAMES.join(', ')}, or the key of a flat face of the part that goes on the bed, from faces_list. ${up} is neither.`;
}
const kept = (up: string) => (AXIS_NAMES.includes(up) || up.startsWith('face:') ? up : `face:${up}`);

/** What a print check finds, for an AI, or a string with what was wrong with asking. */
export async function printCheck(a: any): Promise<object | string> {
  const t = await partFor(a);
  if (typeof t === 'string') return t;
  const given: Partial<PrintSettings> = Object.fromEntries(['wall', 'overhang', 'bridge', 'bed'].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
  const why = wrongSettings(given) ?? upWrong(t, a.up);
  if (why) return why;
  if (a.keep && inAssembly()) return `The settings belong to the part's own Part Studio, ${t.studio}. Open it to keep them.`;
  const set = { ...t.settings, ...given }, up = upFor(t, a.up ?? set.up[t.body]), r = await checkPart(t, set, up.up);
  if (a.keep) await setPrintSettings({ ...given, ...(a.up !== undefined ? { up: { ...t.settings.up, [t.body]: kept(a.up) } } : {}) });
  const key = (f: number) => t.faces[f]?.key ?? t.faces[f]?.name ?? null;
  const wall = (g: typeof r.walls.places) => ({ mm: round(g[0].thickness), off_by_up_to: round(g[0].offBy), between: g[0].faces.map(key), at: at(g[0].from), ...(g[0].runsOut ? { runs_out_to_a_sharp_edge: true } : {}), ...(g.length > 1 ? { places_like_it: g.length } : {}) });
  const thin = alike(tooThin(r.walls, set.wall)), narrow = tooNarrow(r.walls, set.wall), lay = r.lay;
  const wrong = [
    thin.length ? `walls under ${set.wall} mm, the thinnest ${round(r.walls.places[0].thickness)} mm` : '',
    narrow.length ? `${narrow.length} narrow ${narrow.length === 1 ? 'tip' : 'tips'}, down to ${round(narrow[0].width)} mm` : '',
    lay.area > 0.5 ? `${Math.round(lay.area)} mm² that needs support` : '',
    lay.fits ? '' : 'it doesn\'t fit the bed',
    lay.tips ? 'it would tip over' : '',
  ].filter(Boolean);
  return {
    part: t.name,
    result: wrong.length ? `${wrong.join('; ')}.` : 'Nothing found that would make it hard to print.',
    settings: { wall: set.wall, overhang: set.overhang, bridge: set.bridge, bed: set.bed, ...(a.keep ? { kept: true } : {}) },
    ...(up.lost ? { note: 'The face it was laid on is gone, so this is with Z up.' } : {}),
    thinnest_wall: r.walls.places.length ? wall([r.walls.places[0]]) : null,
    ...(thin.length ? { thin_walls: thin.slice(0, 10).map(wall), ...(thin.length > 10 ? { more_thin_walls: thin.length - 10 } : {}) } : {}),
    ...(narrow.length ? { narrow_tips: { count: narrow.length, narrowest: narrow.slice(0, 5).map((x) => ({ mm: round(x.width), off_by_up_to: round(x.offBy), between: x.faces.map(key), at: at(x.from) })) } } : {}),
    can_miss_thin_spots_smaller_than: round(r.walls.span),
    as_it_lies: {
      up: at(lay.up), stands_on: lay.on.map(key), foot_mm2: round(lay.foot), size: at(lay.size), fits_the_bed: lay.fits, ...(lay.fits && lay.turned ? { turned_on_the_bed_by: lay.turned } : {}),
      overhang_mm2: round(lay.area), bridged_mm2: round(lay.bridged),
      overhangs: lay.overhangs.slice(0, 10).map((o) => ({ face: key(o.face), mm2: round(o.area), steepest: round(o.steepest), at: at(o.at) })),
      ...(lay.overhangs.length > 10 ? { more_overhangs: lay.overhangs.length - 10 } : {}),
    },
    best_faces_to_lay_it_on: r.ways.map((w) => ({ up: key(w.face), overhang_mm2: round(w.area), foot_mm2: round(w.foot), height: round(w.height), ...(w.tips ? { tips_over: true } : {}) })),
  };
}

/** A 3MF of everything, or of one part, turned if it's said which way is up. */
export async function threeMfFor(a: any): Promise<Uint8Array | string> {
  if (a.body === undefined && a.instance === undefined && a.up === undefined) return threeMfFile();
  const t = await partFor(a);
  if (typeof t === 'string') return t;
  return upWrong(t, a.up) ?? threeMfFile({ target: t, ...(a.up !== undefined ? { up: upFor(t, a.up).up } : {}) });
}
