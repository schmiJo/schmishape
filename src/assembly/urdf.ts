import type { Quat, V3 } from '../viewport/math';
import type { Mechanism } from './mechanism';
import type { PartMesh } from './parts';

/**
 * A mechanism as a URDF robot description, with each distinct part's mesh as an STL file beside it. Pure, so a test can
 * write one without the app.
 */
export interface UrdfOptions {
  name: string;
  /** `relative` for PyBullet, MuJoCo, Isaac Sim and most viewers; `package` for ROS. */
  paths: 'relative' | 'package';
  /** The most each joint may give, N m or N, and how fast it may go, rad/s or m/s, which URDF asks for. */
  effort: number;
  speed: number;
}
export interface ZipFile { name: string; data: Uint8Array; /** The same bytes packed with raw deflate, to keep in their place. */ packed?: Uint8Array }

const text = (s: string) => new TextEncoder().encode(s);
const plain = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'part';
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** Six figures after the point, or more for something tiny, and never -0. */
const n = (x: number) => (Math.abs(x) < 1e-12 ? '0' : Math.abs(x) < 1e-3 ? x.toExponential(6) : String(Number(x.toFixed(7))));
const three = (v: readonly number[]) => v.map(n).join(' ');

/** URDF's roll, pitch and yaw: turned about the fixed X, then Y, then Z. */
export function rollPitchYaw([x, y, z, w]: Quat): V3 {
  const down = 2 * (w * y - x * z);
  // Straight up or down, roll and yaw turn about the same line, so all of it is given as roll.
  if (Math.abs(down) > 1 - 1e-12) return [Math.sign(down) * 2 * Math.atan2(x, w), (Math.sign(down) * Math.PI) / 2, 0];
  return [Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)), Math.asin(down), Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))];
}

/** A part's mesh as a binary STL, in millimetres and its own coordinates. */
export function stl(p: PartMesh): Uint8Array {
  const count = p.indices.length / 3, out = new Uint8Array(84 + count * 50), v = new DataView(out.buffer);
  v.setUint32(80, count, true);
  const P = p.positions, N = p.normals;
  for (let t = 0; t < count; t++) {
    let [a, b, c] = [p.indices[t * 3], p.indices[t * 3 + 1], p.indices[t * 3 + 2]];
    const e = (i: number, k: number) => P[i * 3 + k] - P[a * 3 + k];
    let g = [e(b, 1) * e(c, 2) - e(b, 2) * e(c, 1), e(b, 2) * e(c, 0) - e(b, 0) * e(c, 2), e(b, 0) * e(c, 1) - e(b, 1) * e(c, 0)];
    // Not every face's triangles wind the same way, but the normals all point out.
    if (g[0] * N[a * 3] + g[1] * N[a * 3 + 1] + g[2] * N[a * 3 + 2] < 0) { [b, c] = [c, b]; g = g.map((x) => -x); }
    const l = Math.hypot(g[0], g[1], g[2]) || 1, at = 84 + t * 50;
    g.forEach((x, k) => v.setFloat32(at + k * 4, x / l, true));
    [a, b, c].forEach((i, m) => { for (let k = 0; k < 3; k++) v.setFloat32(at + 12 + m * 12 + k * 4, P[i * 3 + k], true); });
  }
  return out;
}

/** The robot's folder: its URDF, its meshes, and for ROS the package.xml. With what had to be left out or assumed. */
export function urdfFiles(m: Mechanism, o: UrdfOptions): { files: ZipFile[]; notes: string[] } {
  const robot = plain(o.name), notes = [...m.notes], files: ZipFile[] = [];
  const taken = new Set<string>();
  const unique = (s: string, of = '') => { let k = plain(s); for (let i = 2; taken.has(of + k); i++) k = `${plain(s)}_${i}`; taken.add(of + k); return k; };
  const links = m.links.map((l) => unique(l.name)), joints = m.joints.map((j) => unique(j.name, 'joint '));
  const meshes = new Map<PartMesh, string>();
  const colors = new Map<string, string>();
  const meshOf = (p: PartMesh) => {
    if (!meshes.has(p)) {
      meshes.set(p, `${unique(p.label, 'mesh ')}.stl`);
      files.push({ name: `${robot}/meshes/${meshes.get(p)}`, data: stl(p) });
    }
    return `${o.paths === 'package' ? `package://${robot}/` : ''}meshes/${meshes.get(p)}`;
  };
  const colorOf = (c: string) => { if (!colors.has(c)) colors.set(c, `color_${colors.size + 1}`); return colors.get(c)!; };

  const body: string[] = [];
  m.links.forEach((l, i) => {
    body.push(`  <link name="${links[i]}">`);
    if (l.mass > 0) {
      const I = l.inertia;
      body.push('    <inertial>', `      <origin xyz="${three(l.com)}" rpy="0 0 0"/>`, `      <mass value="${n(l.mass)}"/>`,
        `      <inertia ixx="${n(I[0][0])}" ixy="${n(I[0][1])}" ixz="${n(I[0][2])}" iyy="${n(I[1][1])}" iyz="${n(I[1][2])}" izz="${n(I[2][2])}"/>`, '    </inertial>');
    }
    for (const p of l.parts) {
      const shape = [`      <origin xyz="${three(p.at.p.map((x) => x * 1e-3))}" rpy="${three(rollPitchYaw(p.at.q))}"/>`, `      <geometry><mesh filename="${meshOf(p.part)}" scale="0.001 0.001 0.001"/></geometry>`];
      const color = /^#[0-9a-f]{6}$/i.test(p.part.color ?? '') ? p.part.color! : '#a9b1b8';
      body.push('    <visual>', ...shape, `      <material name="${colorOf(color.toLowerCase())}"/>`, '    </visual>');
      if (!p.part.sheet) body.push('    <collision>', ...shape, '    </collision>');
    }
    body.push('  </link>');
  });
  const endless: string[] = [];
  const follows = new Map(m.follows.map((f) => [f.joint, f]));
  m.joints.forEach((j, i) => {
    const [least, most] = j.limits, both = least !== null && most !== null;
    const type = j.type === 'revolute' && !both ? 'continuous' : j.type;
    // A joint with only one end, or a slide with none, isn't something URDF can say.
    if ((j.type === 'prismatic' && !both) || (j.type === 'revolute' && !both && (least !== null || most !== null))) endless.push(j.name);
    body.push(`  <joint name="${joints[i]}" type="${type}">`, `    <parent link="${links[j.parent]}"/>`, `    <child link="${links[j.child]}"/>`, `    <origin xyz="${three(j.origin)}" rpy="0 0 0"/>`);
    if (type !== 'fixed') {
      body.push(`    <axis xyz="${three(j.axis)}"/>`);
      body.push(`    <limit ${type === 'continuous' ? '' : `lower="${n(least ?? Math.min(-1, (most ?? 0) - 1))}" upper="${n(most ?? Math.max(1, (least ?? 0) + 1))}" `}effort="${n(o.effort)}" velocity="${n(o.speed)}"/>`);
    }
    const f = follows.get(i);
    // One a copy moves by goes where the one it's like goes, whatever that goes by.
    const by = f?.of.length === 1 ? { ...f.of[0], offset: f.offset } : f?.like !== undefined ? { joint: f.like, ratio: 1, offset: 0 } : null;
    if (by) {
      // A joint that turns without end is in the same place a whole turn on.
      const offset = type === 'continuous' ? by.offset - 2 * Math.PI * Math.round(by.offset / (2 * Math.PI)) : by.offset;
      body.push(`    <mimic joint="${joints[by.joint]}" multiplier="${n(by.ratio)}" offset="${n(offset)}"/>`);
    }
    body.push('  </joint>');
  });
  const free = m.joints.flatMap((j, i) => (j.type === 'revolute' && j.limits.every((v) => v === null) && !follows.has(i) ? [j.name] : []));
  if (free.length) notes.push(`${free.join(', ')} ${free.length === 1 ? 'has' : 'have'} no limits, so ${free.length === 1 ? 'it is a continuous joint, which turns' : 'they are continuous joints, which turn'} without end. Set the turn's limits in the mate if ${free.length === 1 ? 'it' : 'they'} shouldn't.`);
  if (endless.length) notes.push(`${endless.join(', ')} ${endless.length === 1 ? 'has' : 'have'} no limits at both ends, which URDF needs: a slide is given a metre, and a turn goes all the way round. Set limits in the mate to change that.`);

  const names = (which: (many: number) => boolean) => m.follows.filter((f) => which(f.like !== undefined ? 1 : f.of.length)).map((f) => m.joints[f.joint].name).join(', ');
  const one = names((k) => k === 1), several = names((k) => k > 1), none = names((k) => k === 0);
  if (one) notes.push(`${one} ${one.includes(', ') ? 'follow' : 'follows'} by URDF's mimic. Not every simulator acts on it: in PyBullet each needs a gear constraint of its own.`);
  if (several) notes.push(`${several} ${several.includes(', ') ? 'go' : 'goes'} by more than one other joint, which URDF's mimic can't say, so nothing ties ${several.includes(', ') ? 'them' : 'it'} there.`);
  if (none) notes.push(`${none} can't move with the relations as they are, which URDF's mimic can't say.`);

  const urdf = [
    '<?xml version="1.0"?>',
    '<!-- Made by schmishape. Metres, kilograms and radians; the meshes are in millimetres. -->',
    `<robot name="${robot}">`,
    // Only MuJoCo reads this. Without it, it would look for the meshes beside the file, and drop the colors.
    '  <mujoco><compiler strippath="false" discardvisual="false"/></mujoco>',
    ...[...colors].map(([hex, name]) => `  <material name="${name}"><color rgba="${[1, 3, 5].map((k) => n(Math.round((parseInt(hex.slice(k, k + 2), 16) / 255) * 1000) / 1000)).join(' ')} 1"/></material>`),
    ...body,
    '</robot>',
    '',
  ].join('\n');
  files.unshift({ name: `${robot}/${robot}.urdf`, data: text(urdf) });
  if (o.paths === 'package') {
    files.push({
      name: `${robot}/package.xml`,
      data: text(`<?xml version="1.0"?>\n<package format="3">\n  <name>${robot}</name>\n  <version>0.1.0</version>\n  <description>${attr(o.name)}</description>\n  <maintainer email="nobody@example.com">nobody</maintainer>\n  <license>Unlicensed</license>\n  <buildtool_depend>ament_cmake</buildtool_depend>\n  <export><build_type>ament_cmake</build_type></export>\n</package>\n`),
    }, {
      name: `${robot}/CMakeLists.txt`,
      data: text(`cmake_minimum_required(VERSION 3.8)\nproject(${robot})\nfind_package(ament_cmake REQUIRED)\ninstall(DIRECTORY meshes DESTINATION share/\${PROJECT_NAME})\ninstall(FILES ${robot}.urdf DESTINATION share/\${PROJECT_NAME})\nament_package()\n`),
    });
  }
  return { files, notes };
}

const CRC = new Uint32Array(256).map((_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (d: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Files as one .zip, stored as they are, or `packed` with deflate by whoever gives them. */
export function zip(files: ZipFile[], when = new Date()): Uint8Array {
  const day = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const names = files.map((f) => text(f.name)), kept = files.map((f) => f.packed ?? f.data);
  const size = files.reduce((t, _, i) => t + kept[i].length + names[i].length * 2 + 76, 22);
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  let at = 0;
  const put = (...parts: [number, number][]) => { for (const [bytes, x] of parts) { bytes === 4 ? v.setUint32(at, x, true) : v.setUint16(at, x, true); at += bytes; } };
  const starts: number[] = [], sums = files.map((f) => crc32(f.data));
  // What both a file's own header and the list at the end say of it. The names are UTF-8.
  const about = (i: number): [number, number][] => [[2, 20], [2, 0x800], [2, files[i].packed ? 8 : 0], [2, time], [2, day], [4, sums[i]], [4, kept[i].length], [4, files[i].data.length], [2, names[i].length], [2, 0]];
  files.forEach((_, i) => { starts.push(at); put([4, 0x04034b50], ...about(i)); out.set(names[i], at); at += names[i].length; out.set(kept[i], at); at += kept[i].length; });
  const list = at;
  files.forEach((_, i) => { put([4, 0x02014b50], [2, 20], ...about(i), [2, 0], [2, 0], [2, 0], [4, 0], [4, starts[i]]); out.set(names[i], at); at += names[i].length; });
  put([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, at - list], [4, list], [2, 0]);
  return out;
}
