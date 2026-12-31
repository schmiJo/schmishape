import type { CheckData } from '../checks/model';
import type { Frame, Limits, MateType, Offset, Pose } from './solver';

/**
 * An edge that makes a connector's point, such as a hole's rim or one of the two that meet at a corner: the kernel's
 * selection of it, which piece of how many if that picks several (null if they have no order), and which end is there.
 */
export interface Mark { on: unknown; piece?: [number, number] | null; end?: 0 | 1 }

/**
 * What an Assembly tab keeps. Parts are referred to by their Part Studio's tab and the kernel's body name, and connectors
 * by the kernel's stable name for a face or edge, so they follow the part when it changes.
 */
export interface ConnectorRef {
  /** On a face or an edge, or midway between two parallel flat faces, as a width mate takes them. */
  kind: 'face' | 'edge' | 'between';
  /** A face's key or an edge's name, or for `between` the two faces' keys as `a|b`. */
  ref: string;
  /** For an edge, the kernel's own selection of it, which tells it from others with its name. Older ones have none. */
  select?: unknown;
  /** Which of that entity's inference points. */
  how: string;
  /** Where it was last, in the part's own coordinates. */
  frame: Frame;
  /**
   * The edges that tell it from other points of the same kind there, none where it's the only one. Connectors kept before
   * 2026-12-26 don't have it until they've been found where they were.
   */
  at?: Mark[];
  /** On a round face, whether Z goes along the kernel's own axis of it, or against it. */
  way?: 1 | -1;
  /** Set where the part was replaced by one it can't be told on: the part it was on. It holds nothing until it's picked again. */
  lost?: string;
}

/** What a joint can be set to: how far it's turned, in degrees, and how far along it is, in mm. */
export interface JointValue { turn?: number; travel?: number }

export interface InstanceData {
  id: string;
  tab: string;
  body: string;
  /** The n in "Part 1 <n>". */
  number: number;
  /** A name given by hand, if any. */
  name: string | null;
  pose: Pose;
  fixed: boolean;
  hidden: boolean;
  /** For a standard part whose size goes by the shared variables: the expressions, by `thread`, `length`, `bore`, `outside` or `width`, what they came to last, and the size that was picked. See src/standard/sized.ts. */
  typed?: Record<string, string>;
  wants?: Record<string, number>;
  picked?: { size: string; length?: number };
}

export interface MateData {
  id: string;
  name: string;
  type: MateType;
  /** The first and second connectors picked, and the instances they're on. */
  a: string;
  b: string;
  ca: ConnectorRef;
  cb: ConnectorRef;
  flip: boolean;
  quarter: number;
  /** Its Z offset counts against the second connector's Z as flipped, so that more of it takes the parts apart. Mates made before 2026-12-28 don't have it. */
  back?: true;
  offset?: Offset;
  limits?: Limits;
  /** For a subassembly's mate: the limits, and what was typed for them, are this assembly's and not the subassembly's. */
  ownLimits?: true;
  /**
   * Which of those were typed as expressions of the shared variables, by where they are: `offset.z`, or `limits.travel.0`
   * for the least travel. The number beside it is what it came to last.
   */
  typed?: Record<string, string>;
  suppressed: boolean;
  /** How far it's turned, in degrees and counting whole turns, while a relation needs that told apart. */
  turned?: number;
}

/**
 * Two mates that move together. A gear has either both tooth counts or a ratio, how many turns the second makes for one
 * of the first; a rack and pinion either the pinion's pitch radius or mm per turn, and a screw mm per turn, of one
 * cylindrical mate, which is its first and second; a linear one has how many mm the second goes for one of the first.
 */
export interface RelationData {
  id: string;
  name: string;
  type: 'gear' | 'rack' | 'screw' | 'linear';
  first: string;
  second: string;
  ratio?: number;
  teeth?: [number, number];
  radius?: number;
  perTurn?: number;
  /** The second goes the other way as the first goes up. */
  reverse: boolean;
  /** Where the second is with the first at zero, in degrees or mm. It's taken from where they are when they're coupled. */
  phase?: number;
  /** Which of its numbers were typed as expressions, by `teeth.0`, `teeth.1`, `ratio`, `radius` or `perTurn`. */
  typed?: Record<string, string>;
  /** A shared variable has changed how fast the second goes, and its parts haven't been put where that has them yet. */
  loose?: boolean;
  suppressed: boolean;
}

/**
 * Instances that keep where they are from each other and move as one. The poses are where they were when they were
 * grouped, or where their own mates have put them since.
 */
export interface GroupData { id: string; name: string; poses: Record<string, Pose>; suppressed: boolean }

/** Copies of instances in a row or round an axis, placed after the mates are solved so they follow their instances. */
export interface PatternData {
  id: string;
  name: string;
  of: string[];
  type: 'linear' | 'circular';
  /** X, Y or Z through the origin, or a connector's Z, which follows its part. */
  axis: 'x' | 'y' | 'z' | { instance: string; connector: ConnectorRef };
  /** For a linear one, millimetres between copies; for a circular one, degrees. */
  spacing: number;
  degrees: number;
  /** How many in all, the instances first. */
  count: number;
  /** Which of `count`, `spacing` and `degrees` were typed as expressions of the shared variables. */
  typed?: Record<string, string>;
  suppressed: boolean;
}

/** Copies of instances at every face of another part like the one the connector's on, such as a screw in every hole. */
export interface ReplicateData { id: string; name: string; of: string[]; target: string; connector: ConnectorRef; suppressed: boolean; /** Only holes that are the same out to where they start as well: not a countersunk one for one that's plain. */ whole?: boolean }

/**
 * An exploded view: steps that move instances by a shift, one after another, only for showing. `spread` is how far apart its
 * dialog's slider last put everything, 1 or none for as it was made: the shifts are what they came to.
 */
export interface ExplodeData { id: string; name: string; steps: { instances: string[]; shift: [number, number, number] }[]; spread?: number }

/**
 * A named position: where each instance was, to take them all back there, as far as the mates let them go. Ones saved since
 * 2026-12-25 also have each joint's value, by its mate's id, which of them were at a limit, 0 for the least and 1 for the
 * most, and under `typed`, as `m4.travel`, those given as expressions of the shared variables.
 */
export interface PositionData {
  id: string;
  name: string;
  poses: Record<string, Pose>;
  joints?: Record<string, JointValue>;
  ends?: Record<string, { turn?: 0 | 1; travel?: 0 | 1 }>;
  typed?: Record<string, string>;
}

/**
 * Another assembly used in this one. Its parts are instances here too, with the way down to them as their id, such as
 * `i5/i2`, and so are its mates, groups, relations, patterns and replicates: they go on working here, as in Onshape. What
 * they are follows the other assembly, and where its parts have got to is kept here. src/assembly/sub.ts keeps them so.
 */
export interface SubData {
  id: string;
  /** The Assembly tab it's of. */
  tab: string;
  number: number;
  name: string | null;
  /** Its parts stay as their own assembly has them, and move as one. */
  locked: boolean;
  /** Where its origin goes while none of its parts is here yet. */
  at: Pose;
}

/** What the joints' loads are worked out for: which way gravity pulls, if not along -Z, a weight on a part or at a mate, and the most each joint's motor gives, in N m or N, by `m4.turn`. */
export interface LoadsData { down?: 'x' | 'y' | 'z' | '-x' | '-y' | '-z' | [number, number, number]; payload?: { grams: number; at: { instance: string } | { mate: string } }; motors?: Record<string, number> }

export interface AssemblyData {
  format: 'schmishape-assembly';
  version: 1;
  instances: InstanceData[];
  mates: MateData[];
  next: number;
  subs?: SubData[];
  groups?: GroupData[];
  relations?: RelationData[];
  patterns?: PatternData[];
  replicates?: ReplicateData[];
  explodes?: ExplodeData[];
  positions?: PositionData[];
  /** What has to hold, as src/checks/model.ts has it. */
  checks?: CheckData[];
  loads?: LoadsData;
  /** What an import from Onshape couldn't bring over, as src/onshape/faults.ts has it. */
  onshape?: { faults: unknown[] };
}

export const emptyAssembly = (): AssemblyData => ({ format: 'schmishape-assembly', version: 1, instances: [], mates: [], next: 1 });

function read(text: string): AssemblyData | null {
  try {
    const v = JSON.parse(text);
    if (v?.format === 'schmishape-assembly' && Array.isArray(v.instances) && Array.isArray(v.mates)) return v;
  } catch {
    /* It can't be read, so it's as if there were none. */
  }
  return null;
}
export const readable = (text: string) => read(text) !== null;
export const parseAssembly = (text: string | null): AssemblyData => (text && read(text)) || emptyAssembly();

export const MATE_TYPES: MateType[] = ['fastened', 'revolute', 'slider', 'planar', 'cylindrical', 'pin-slot', 'ball', 'parallel', 'tangent', 'width'];
