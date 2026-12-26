import type { MeshData } from '../engine/client';
import { Camera } from './camera';
import { add, scale, type Quat, type V3 } from './math';

const TEX_W = 2048;
const MARK_RGBA = [0.91, 0.55, 0.03, 1];

const SOLID_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in uint aFace;
uniform mat4 uVP;
uniform highp usampler2D uStates;
uniform highp sampler2D uColors;
out vec3 vN;
out vec3 vW;
flat out uint vState;
flat out uint vId;
flat out vec4 vColor;
void main(){
  vN = aNormal;
  vW = aPos;
  vId = aFace;
  vState = texelFetch(uStates, ivec2(int(aFace) % ${TEX_W}, int(aFace) / ${TEX_W}), 0).r;
  vColor = texelFetch(uColors, ivec2(int(aFace) % ${TEX_W}, int(aFace) / ${TEX_W}), 0);
  // State 4 is a hidden part: outside the clip volume, so it's neither drawn nor picked.
  gl_Position = vState == 4u ? vec4(2.0, 2.0, 2.0, 1.0) : uVP * vec4(aPos, 1.0);
}`;

const SOLID_FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
flat in uint vState;
flat in uint vId;
flat in vec4 vColor;
uniform vec3 uRight, uUp, uBack;
uniform float uOverlay;
uniform float uAlpha;
uniform float uPaper;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
const vec3 ALLOY = vec3(0.77, 0.80, 0.82);
const vec3 MARK = vec3(0.91, 0.55, 0.03);
// Whether a triangle faces the camera. Not every face's triangles wind the same way, so it goes by the normal, against
// the triangle's own plane turned toward the camera, which keeps curved faces right up to their outline.
bool facing(vec3 w, vec3 n, vec3 back){
  vec3 g = cross(dFdx(w), dFdy(w));
  if (dot(g, back) < 0.0) g = -g;
  return dot(n, g) >= 0.0;
}
void main(){
  // A section view cuts away what's in front of its plane. What's seen of the inside through the cut is the cap's,
  // drawn in a pass of its own.
  if (uClipOn > 0.5 && (dot(vW, uClip.xyz) > uClip.w || !facing(vW, vN, uBack))) discard;
  if (uOverlay > 0.5) {
    if (vState == 0u) discard;
    o = vec4(MARK, 0.5);
    return;
  }
  vec3 N = normalize(vN);
  vec3 V = uBack;
  vec3 L = normalize(uRight * 0.38 + uUp * 0.62 + uBack * 0.70);
  float wrap = dot(N, L) * 0.5 + 0.5;
  wrap *= wrap;
  float sky = 0.5 + 0.5 * N.z;
  vec3 H = normalize(L + V);
  float gloss = pow(max(dot(N, H), 0.0), 26.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float lum = 0.40 + 0.50 * wrap + 0.10 * sky;
  // A part given a color of its own has it in its faces' texel, and the rest stay alloy grey.
  vec3 base = vColor.a > 0.5 ? vColor.rgb : ALLOY;
  vec3 c = base * lum + vec3(gloss * 0.16 + rim * 0.10);
  // Hidden edges removed: a line drawing, the faces left as plain paper.
  if (uPaper > 0.5) c = vec3(0.985, 0.988, 0.99);
  if (vState == 1u) c = mix(c, MARK, 0.16);
  else if (vState >= 2u) c = mix(c, MARK, 0.4);
  o = vec4(c, uAlpha);
}`;

/** A preview of other values: tints what of the new model has come out in front of the old one, whose depth is in uWas. */
const CHANGED_FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
flat in uint vState;
uniform vec3 uBack;
uniform vec4 uClip;
uniform float uClipOn;
uniform highp sampler2D uWas;
uniform float uNear;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  // A part that's new all over has the colour already.
  if (vState == 3u) discard;
  // What lies behind the old surface was only uncovered, and isn't new.
  float was = texelFetch(uWas, ivec2(gl_FragCoord.xy), 0).r;
  if (was - gl_FragCoord.z < uNear + fwidth(gl_FragCoord.z) * 0.75) discard;
  vec3 N = normalize(vN);
  o = vec4(vec3(0.97, 0.68, 0.16) * (0.62 + 0.25 * abs(dot(N, uBack)) + 0.16 * abs(N.z)), 0.88);
}`;

/**
 * A section view's cap: the inside of a part, seen from behind through the cut, drawn flat and at the cut's depth, so
 * the cut looks filled in and nothing inside shows through it.
 */
const CAP_FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
flat in uint vState;
flat in uint vId;
flat in vec4 vColor;
uniform vec3 uBack;
uniform vec4 uClip;
uniform mat4 uVP;
out vec4 o;
const vec3 MARK = vec3(0.91, 0.55, 0.03);
// Whether a triangle faces the camera. Not every face's triangles wind the same way, so it goes by the normal, against
// the triangle's own plane turned toward the camera, which keeps curved faces right up to their outline.
bool facing(vec3 w, vec3 n, vec3 back){
  vec3 g = cross(dFdx(w), dFdy(w));
  if (dot(g, back) < 0.0) g = -g;
  return dot(n, g) >= 0.0;
}
void main(){
  if (facing(vW, vN, uBack) || dot(vW, uClip.xyz) > uClip.w) discard;
  float along = dot(uBack, uClip.xyz);
  vec3 p = abs(along) > 1e-6 ? vW + uBack * ((uClip.w - dot(vW, uClip.xyz)) / along) : vW;
  vec4 c = uVP * vec4(p, 1.0);
  gl_FragDepth = clamp((c.z / c.w) * 0.5 + 0.5, 0.0, 1.0);
  vec3 cap = vColor.a > 0.5 ? vColor.rgb * 0.8 : vec3(0.62, 0.66, 0.69);
  if (vState >= 2u) cap = mix(cap, MARK, 0.3);
  o = vec4(cap, 1.0);
}`;

const LINE_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec3 aA;
layout(location=2) in vec3 aB;
layout(location=3) in uint aId;
uniform mat4 uVP;
uniform vec2 uRes;
uniform vec3 uWidths;
uniform float uBias;
uniform highp usampler2D uStates;
flat out uint vState;
flat out uint vId;
out float vDist;
out vec3 vW;
flat out float vHalf;
void main(){
  vId = aId;
  vW = mix(aA, aB, aCorner.x);
  vState = texelFetch(uStates, ivec2(int(aId) % ${TEX_W}, int(aId) / ${TEX_W}), 0).r;
  float width = vState == 0u ? uWidths.x : (vState == 1u ? uWidths.y : uWidths.z);
  float hw = width * 0.5 + 1.0;
  vec4 ca = uVP * vec4(aA, 1.0);
  vec4 cb = uVP * vec4(aB, 1.0);
  vec2 sa = ca.xy * uRes * 0.5;
  vec2 sb = cb.xy * uRes * 0.5;
  vec2 d = sb - sa;
  float len = length(d);
  d = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  vec2 s = mix(sa, sb, aCorner.x) + n * aCorner.y * hw + d * (aCorner.x * 2.0 - 1.0) * (hw - 1.0);
  float z = mix(ca.z, cb.z, aCorner.x) - uBias;
  vDist = aCorner.y * hw;
  vHalf = width * 0.5;
  gl_Position = vState == 4u ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(s / (uRes * 0.5), z, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
flat in uint vState;
in float vDist;
in vec3 vW;
flat in float vHalf;
uniform vec4 uColor0, uColor1, uColor2;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  vec4 c = vState == 0u ? uColor0 : (vState == 1u ? uColor1 : uColor2);
  // One pixel of fade centred on the edge of the line, so it comes out as wide as it says.
  float a = clamp(vHalf + 0.5 - abs(vDist), 0.0, 1.0);
  o = vec4(c.rgb, c.a * a);
}`;

const PICK_FS = `#version 300 es
precision highp float;
flat in uint vId;
in vec3 vW;
uniform float uKind;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  o = vec4(float(vId & 255u) / 255.0, float((vId >> 8u) & 255u) / 255.0, float((vId >> 16u) & 255u) / 255.0, uKind / 255.0);
}`;

const FILL_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
void main(){ gl_Position = uVP * vec4(aPos, 1.0); }`;
const FILL_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 o;
void main(){ o = uColor; }`;

const REGION_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in uint aRegion;
uniform mat4 uVP;
uniform highp usampler2D uStates;
flat out uint vState;
flat out uint vId;
out vec3 vW;
void main(){
  vId = aRegion;
  vW = aPos;
  vState = texelFetch(uStates, ivec2(int(aRegion) % ${TEX_W}, int(aRegion) / ${TEX_W}), 0).r;
  gl_Position = uVP * vec4(aPos, 1.0);
}`;
const REGION_FS = `#version 300 es
precision highp float;
flat in uint vState;
uniform uvec2 uShow;
out vec4 o;
void main(){
  if (vState < uShow.x || vState > uShow.y) discard;
  // A closed area is shaded, as in the sketch. The pointer and the selection light it the way they light a face.
  o = vState == 0u ? vec4(0.157, 0.275, 0.431, 0.07) : (vState == 1u ? vec4(0.91, 0.55, 0.03, 0.2) : vec4(0.91, 0.55, 0.03, 0.42));
}`;

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader failed');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link failed');
  const u: Record<string, WebGLUniformLocation | null> = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i)!.name;
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

interface GpuLines { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; states: StateTex }
interface GpuMesh { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; indexCount: number; lines: GpuLines; faceStates: StateTex; faceColors: ColorTex }
interface GpuRegions { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; states: StateTex }

/** A color for each face, as RGBA bytes. Alpha zero means the default. */
class ColorTex {
  tex: WebGLTexture;
  data = new Uint8Array(TEX_W * 8 * 4);
  dirty = true;
  constructor(private gl: WebGL2RenderingContext) {
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  set(colors: Map<number, [number, number, number]>) {
    this.data.fill(0);
    for (const [i, [r, g, b]] of colors) {
      if (i * 4 + 3 >= this.data.length) continue;
      this.data.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), 255], i * 4);
    }
    this.dirty = true;
  }
  bind(unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.dirty) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TEX_W, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.data);
      this.dirty = false;
    }
  }
  dispose() {
    this.gl.deleteTexture(this.tex);
  }
}

class StateTex {
  tex: WebGLTexture;
  data = new Uint8Array(TEX_W * 8);
  dirty = true;
  constructor(private gl: WebGL2RenderingContext) {
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  set(states: Map<number, number>) {
    this.data.fill(0);
    for (const [i, v] of states) if (i < this.data.length) this.data[i] = v;
    this.dirty = true;
  }
  bind(unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.dirty) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, TEX_W, 8, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.data);
      this.dirty = false;
    }
  }
  dispose() {
    this.gl.deleteTexture(this.tex);
  }
}

/** A plane drawn as a square. `pickable: false` shows it without letting a click land on it, as the plane being made. */
export interface PlaneQuad { id: number; origin: V3; u: V3; v: V3; half: number; lit: boolean; pickable?: boolean }
export interface PickHit { kind: 'face' | 'edge' | 'plane' | 'region'; id: number }

export class Renderer {
  gl: WebGL2RenderingContext;
  camera = new Camera();
  private solid; private cap; private line; private pickSolid; private changed; private pickLine; private fill; private region; private pickRegion;
  private regions: GpuRegions | null = null;
  private quad: WebGLBuffer;
  private fillVao: WebGLVertexArrayObject;
  private fillBuf: WebGLBuffer;
  private mesh: GpuMesh | null = null;
  private pickMesh: GpuMesh | null = null;
  /** The model before the feature being previewed, drawn solid under the preview. */
  private previewBase: GpuMesh | null = null;
  private sketchLines: GpuLines | null = null;
  /** A revolve's axis, or a line about to become it, drawn over everything. */
  private axisLines: GpuLines | null = null;
  private planeLines: GpuLines | null = null;
  private planes: PlaneQuad[] = [];
  private meshSize = 1;
  private emptyStates: StateTex;
  private pickFbo: WebGLFramebuffer; private pickColor: WebGLTexture; private pickDepth: WebGLRenderbuffer;
  private pickW = 0; private pickH = 0; private pickDirty = true;
  dpr = 1;
  dirty = true;
  afterRender: (() => void) | null = null;
  pickMask = { faces: true, edges: true, planes: true, regions: true };
  /** While a dialog takes regions they can't hide behind its preview, which grows straight out of them. */
  regionsOnTop = false;
  /** While picking regions, the preview is glass over the model before it, so the sketch stays in sight underneath. */
  ghostPreview = false;
  /** How parts are drawn: see DisplayMode. */
  displayMode: 'shaded' | 'no-edges' | 'hidden-edges' | 'hidden-removed' | 'translucent' | 'wireframe' = 'shaded';
  /** A section view: what's on the far side of this plane, along its normal, is cut away. */
  section: { normal: V3; offset: number } | null = null;
  private meshLines = new WeakSet<GpuLines>();
  /** How solid the preview's glass is, from 0 to 1. */
  previewOpacity = 0.35;
  private raf = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('This browser has no WebGL2.');
    this.gl = gl;
    this.solid = program(gl, SOLID_VS, SOLID_FS);
    this.cap = program(gl, SOLID_VS, CAP_FS);
    this.line = program(gl, LINE_VS, LINE_FS);
    this.pickSolid = program(gl, SOLID_VS, PICK_FS);
    this.changed = program(gl, SOLID_VS, CHANGED_FS);
    this.pickLine = program(gl, LINE_VS, PICK_FS);
    this.fill = program(gl, FILL_VS, FILL_FS);
    this.region = program(gl, REGION_VS, REGION_FS);
    this.pickRegion = program(gl, REGION_VS, PICK_FS);
    this.emptyStates = new StateTex(gl);
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.fillVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.fillVao);
    this.fillBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fillBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.pickFbo = gl.createFramebuffer()!;
    this.pickColor = gl.createTexture()!;
    this.pickDepth = gl.createRenderbuffer()!;
    this.loop();
  }

  private makeLines(segments: Float32Array, ids: Uint32Array): GpuLines {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const seg = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, seg);
    gl.bufferData(gl.ARRAY_BUFFER, segments, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 24, 12);
    gl.vertexAttribDivisor(2, 1);
    const id = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, id);
    gl.bufferData(gl.ARRAY_BUFFER, ids, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
    return { vao, buffers: [seg, id], count: ids.length, states: new StateTex(gl) };
  }

  private freeLines(l: GpuLines | null) {
    if (!l) return;
    this.gl.deleteVertexArray(l.vao);
    l.buffers.forEach((b) => this.gl.deleteBuffer(b));
    l.states.dispose();
  }

  private makeMesh(m: MeshData): GpuMesh {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const pos = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.bufferData(gl.ARRAY_BUFFER, m.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const nor = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, nor);
    gl.bufferData(gl.ARRAY_BUFFER, m.normals, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    const face = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, face);
    gl.bufferData(gl.ARRAY_BUFFER, m.faceIds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_INT, 0, 0);
    const idx = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const lines = this.makeLines(m.segments, m.segmentIds);
    this.meshLines.add(lines);
    return { vao, buffers: [pos, nor, face, idx], indexCount: m.indices.length, lines, faceStates: new StateTex(gl), faceColors: new ColorTex(gl) };
  }

  private freeMesh(m: GpuMesh | null) {
    if (!m) return;
    this.gl.deleteVertexArray(m.vao);
    m.buffers.forEach((b) => this.gl.deleteBuffer(b));
    m.faceStates.dispose();
    m.faceColors.dispose();
    this.freeLines(m.lines);
  }

  /** Other values being previewed: `now` is drawn in place of the model, with `outline`, what differs of the old one, as thin lines. */
  private other: { now: GpuMesh | null; was: GpuMesh | null; outline: GpuMesh | null } | null = null;
  private wasFbo: WebGLFramebuffer | null = null;
  private wasDepth: WebGLTexture | null = null;
  private wasSize = '';
  /** The radius of the model itself, for when the preview ends. */
  private ownRadius = this.camera.sceneRadius;
  private otherRadius = 0;
  get previewing() {
    return !!this.other;
  }
  setOther(m: { now: MeshData; was: MeshData; outline: MeshData; colors: Map<number, [number, number, number]>; marked: number[] } | null) {
    if (this.other) for (const x of Object.values(this.other)) this.freeMesh(x);
    const make = (x: MeshData) => (x.indices.length ? this.makeMesh(x) : null);
    this.other = m && { now: make(m.now), was: make(m.was), outline: make(m.outline) };
    this.other?.now?.faceColors.set(m!.colors);
    this.other?.now?.faceStates.set(new Map(m!.marked.map((f) => [f, 3])));
    // How deep the view reaches goes by it, so a larger model isn't cut off.
    const { min, max } = m?.now ?? { min: [0, 0, 0], max: [0, 0, 0] };
    this.otherRadius = m?.now.indices.length ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + Math.hypot(...min) : 0;
    this.camera.sceneRadius = Math.max(this.ownRadius, this.otherRadius);
    this.invalidate();
  }
  /** The old model's depth, from here, into a texture of its own. */
  private drawWas(vp: Float32Array) {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
    this.wasFbo ??= gl.createFramebuffer();
    this.wasDepth ??= gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.wasDepth);
    if (this.wasSize !== `${w} ${h}`) {
      this.wasSize = `${w} ${h}`;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    // While it's drawn into it can't be bound for reading.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.wasFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.wasDepth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if (this.other?.was) {
      gl.useProgram(this.pickSolid.p);
      this.drawMeshSolid(this.pickSolid, this.other.was, vp);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  /** What's new tinted, and what was there before in outline. */
  private drawChanged(vp: Float32Array, back: V3, opaque: boolean) {
    const gl = this.gl;
    if (opaque && this.other?.now) {
      gl.useProgram(this.changed.p);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.wasDepth);
      gl.uniform1i(this.changed.u.uWas, 2);
      gl.uniform3fv(this.changed.u.uBack, back);
      // Two hundredths of a millimetre, in the depth buffer's terms.
      gl.uniform1f(this.changed.u.uNear, 0.01 * Math.hypot(vp[2], vp[6], vp[10]));
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(0.5, 0.5);
      this.drawMeshSolid(this.changed, this.other.now, vp);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    if (this.other?.outline) {
      gl.useProgram(this.line.p);
      const c = [0.3, 0.34, 0.38, 0.55];
      this.drawLines(this.line, this.other.outline.lines, vp, [1, 1, 1], [c, c, c]);
    }
  }

  setMesh(m: MeshData | null) {
    this.freeMesh(this.mesh);
    this.mesh = m && m.indices.length ? this.makeMesh(m) : null;
    this.mesh?.faceColors.set(this.colors.main);
    if (m && m.indices.length) {
      const r = Math.hypot(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]) / 2;
      this.meshSize = r * 2;
      this.ownRadius = Math.max(r + Math.hypot(...m.min, 0), 10);
      this.camera.sceneRadius = Math.max(this.ownRadius, this.otherRadius);
    }
    this.invalidate();
  }

  /** While a dialog takes a selection, what you pick from is the model before that feature. */
  setPickMesh(m: MeshData | null) {
    this.freeMesh(this.pickMesh);
    this.pickMesh = m && m.indices.length ? this.makeMesh(m) : null;
    this.invalidate();
  }

  /** The model as it stood before the feature being previewed. */
  setPreviewBase(m: MeshData | null) {
    this.freeMesh(this.previewBase);
    this.previewBase = m && m.indices.length ? this.makeMesh(m) : null;
    this.previewBase?.faceColors.set(this.colors.base);
    this.invalidate();
  }

  /** A hidden part stays hidden in the model under the preview. */
  setPreviewBaseHidden(faces: number[], edges: number[]) {
    if (!this.previewBase) return;
    this.previewBase.faceStates.set(new Map(faces.map((f) => [f, 4])));
    this.previewBase.lines.states.set(new Map(edges.map((e) => [e, 4])));
    this.invalidate();
  }

  /** What's lit, and which faces and edges belong to hidden parts. While picking, the lit ones belong to the pick mesh. */
  setStates(faces: Map<number, number>, edges: Map<number, number>, hiddenFaces: number[], hiddenEdges: number[]) {
    const main = this.mesh;
    if (this.pickMesh) {
      this.pickMesh.faceStates.set(faces);
      this.pickMesh.lines.states.set(edges);
      if (main) {
        main.faceStates.set(new Map(hiddenFaces.map((f) => [f, 4])));
        main.lines.states.set(new Map(hiddenEdges.map((e) => [e, 4])));
      }
    } else if (main) {
      for (const f of hiddenFaces) faces.set(f, 4);
      for (const e of hiddenEdges) edges.set(e, 4);
      main.faceStates.set(faces);
      main.lines.states.set(edges);
    }
    this.invalidate();
  }

  /** Sketches that aren't being edited: world-space polylines, flat as line segments. */
  setSketchLines(segments: Float32Array) {
    this.freeLines(this.sketchLines);
    const n = segments.length / 6;
    this.sketchLines = n ? this.makeLines(segments, new Uint32Array(n)) : null;
    this.invalidate();
  }

  /** Each part's own color, by face, on the model and on the model under a see-through preview. */
  /** Kept, so that a mesh made after them gets them too, whichever comes first. */
  private colors = { main: new Map<number, [number, number, number]>(), base: new Map<number, [number, number, number]>() };
  setFaceColors(main: Map<number, [number, number, number]>, base: Map<number, [number, number, number]> = new Map()) {
    this.colors = { main, base };
    this.mesh?.faceColors.set(main);
    this.previewBase?.faceColors.set(base);
    this.invalidate();
  }

  /** Lines to stand out over everything: a revolve's axis, and in a fainter way the line under the pointer. */
  setAxisLines(segments: Float32Array, ids: Uint32Array, states: Map<number, number>) {
    this.freeLines(this.axisLines);
    this.axisLines = segments.length ? this.makeLines(segments, ids) : null;
    this.axisLines?.states.set(states);
    this.invalidate();
  }

  /** The closed areas of the sketches on show: three world points per triangle, and which region each vertex is in. */
  setRegions(positions: Float32Array, ids: Uint32Array) {
    const gl = this.gl;
    if (this.regions) {
      gl.deleteVertexArray(this.regions.vao);
      this.regions.buffers.forEach((b) => gl.deleteBuffer(b));
      this.regions.states.dispose();
      this.regions = null;
    }
    if (ids.length) {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const pos = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      const id = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, id);
      gl.bufferData(gl.ARRAY_BUFFER, ids, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
      gl.bindVertexArray(null);
      this.regions = { vao, buffers: [pos, id], count: ids.length, states: new StateTex(gl) };
    }
    this.invalidate();
  }

  setRegionStates(states: Map<number, number>) {
    this.regions?.states.set(states);
    this.invalidate();
  }

  private drawRegions(prog: { u: Record<string, WebGLUniformLocation | null> }, vp: Float32Array) {
    const gl = this.gl;
    gl.uniformMatrix4fv(prog.u.uVP, false, vp);
    this.regions!.states.bind(0);
    gl.uniform1i(prog.u.uStates, 0);
    gl.bindVertexArray(this.regions!.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.regions!.count);
  }

  setPlanes(planes: PlaneQuad[]) {
    this.planes = planes;
    this.freeLines(this.planeLines);
    const seg: number[] = [];
    const ids: number[] = [];
    const lit = new Map<number, number>();
    planes.forEach((p, n) => {
      const c = this.corners(p);
      for (let i = 0; i < 4; i++) {
        seg.push(...c[i], ...c[(i + 1) % 4]);
        ids.push(n);
      }
      if (p.lit) lit.set(n, 1);
    });
    // A lit plane's outline is lit too.
    this.planeLines = seg.length ? this.makeLines(new Float32Array(seg), new Uint32Array(ids)) : null;
    this.planeLines?.states.set(lit);
    this.invalidate();
  }

  private corners(p: PlaneQuad): V3[] {
    const a = scale(p.u, p.half), b = scale(p.v, p.half);
    return [add(add(p.origin, scale(a, -1)), scale(b, -1)), add(add(p.origin, a), scale(b, -1)), add(add(p.origin, a), b), add(add(p.origin, scale(a, -1)), b)];
  }

  invalidate() {
    this.dirty = true;
    this.pickDirty = true;
  }

  resize(w: number, h: number, dpr: number) {
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.camera.width = w;
    this.camera.height = h;
    this.invalidate();
  }

  /**
   * The view as a PNG in base64, as it is or from another side with a box fitted in, at most `longest` pixels across.
   * The view on screen stays where it was. It draws at once, so it works while the page is in the background.
   */
  picture(from: { rot: Quat; min: V3; max: V3 } | null, longest = 1200): string {
    const cam = this.camera;
    const was = { target: cam.target, rot: cam.rot, halfH: cam.halfH };
    if (from) cam.fitBox(from.min, from.max, 0, from.rot);
    // It's of the document as it is, whatever values are being previewed.
    const other = this.other;
    this.other = null;
    this.draw();
    this.other = other;
    const k = Math.min(1, longest / Math.max(this.canvas.width, this.canvas.height));
    const copy = document.createElement('canvas');
    copy.width = Math.max(1, Math.round(this.canvas.width * k));
    copy.height = Math.max(1, Math.round(this.canvas.height * k));
    const g = copy.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.canvas, 0, 0, copy.width, copy.height);
    if (from) cam.animateTo(was, 0);
    this.invalidate();
    return copy.toDataURL('image/png').replace(/^[^,]*,/, '');
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (this.camera.tick(now)) this.invalidate();
    if (this.dirty) {
      this.dirty = false;
      this.draw();
      this.afterRender?.();
    }
  };

  /** The section plane, for what it cuts: the parts and their edges, not sketches or planes. */
  private setClip(prog: { u: Record<string, WebGLUniformLocation | null> }, on: boolean) {
    const gl = this.gl;
    const s = on ? this.section : null;
    gl.uniform1f(prog.u.uClipOn, s ? 1 : 0);
    if (s) gl.uniform4f(prog.u.uClip, s.normal[0], s.normal[1], s.normal[2], s.offset);
  }

  private drawMeshSolid(prog: { u: Record<string, WebGLUniformLocation | null> }, m: GpuMesh, vp: Float32Array) {
    const gl = this.gl;
    this.setClip(prog, true);
    gl.uniformMatrix4fv(prog.u.uVP, false, vp);
    m.faceStates.bind(0);
    gl.uniform1i(prog.u.uStates, 0);
    m.faceColors.bind(1);
    gl.uniform1i(prog.u.uColors, 1);
    gl.bindVertexArray(m.vao);
    gl.drawElements(gl.TRIANGLES, m.indexCount, gl.UNSIGNED_INT, 0);
  }

  private drawLines(prog: { u: Record<string, WebGLUniformLocation | null> }, l: GpuLines, vp: Float32Array, widths: [number, number, number], colors?: number[][], bias = 3e-4) {
    const gl = this.gl;
    const d = this.dpr;
    this.setClip(prog, this.meshLines.has(l));
    gl.uniformMatrix4fv(prog.u.uVP, false, vp);
    gl.uniform2f(prog.u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform3f(prog.u.uWidths, widths[0] * d, widths[1] * d, widths[2] * d);
    gl.uniform1f(prog.u.uBias, bias);
    l.states.bind(0);
    gl.uniform1i(prog.u.uStates, 0);
    if (colors) {
      gl.uniform4fv(prog.u.uColor0, colors[0]);
      gl.uniform4fv(prog.u.uColor1, colors[1]);
      gl.uniform4fv(prog.u.uColor2, colors[2]);
    }
    gl.bindVertexArray(l.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.count);
  }

  /** Edges get finer as the part gets smaller on screen, so a part seen from far away isn't all outline. */
  private edgeWidth() {
    const across = this.meshSize / this.camera.worldPerPixel;
    return Math.max(0.65, Math.min(1, 0.65 + across / 1400));
  }

  private draw() {
    if (!this.other) return this.drawModel();
    const own = this.mesh, sketches = this.sketchLines, regions = this.regions;
    // Sketches are where the model as it is has them, and would lie across the other.
    this.mesh = this.other.now;
    this.sketchLines = this.regions = null;
    this.drawModel();
    this.mesh = own;
    this.sketchLines = sketches;
    this.regions = regions;
  }

  private drawModel() {
    const gl = this.gl, cam = this.camera;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.985, 0.988, 0.99, 1);
    gl.clearDepth(1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = cam.viewProj();
    const r = cam.right(), u = cam.up(), b = cam.back();
    const display = this.displayMode;
    const opaque = display !== 'translucent' && display !== 'wireframe';
    if (this.other && opaque) this.drawWas(vp);

    if (this.ghostPreview && this.mesh) {
      this.drawGlass(vp, r, u, b);
      return;
    }

    if (this.mesh && opaque) {
      gl.useProgram(this.solid.p);
      gl.uniform3fv(this.solid.u.uRight, r);
      gl.uniform3fv(this.solid.u.uUp, u);
      gl.uniform3fv(this.solid.u.uBack, b);
      gl.uniform1f(this.solid.u.uOverlay, 0);
      gl.uniform1f(this.solid.u.uAlpha, 1);
      gl.uniform1f(this.solid.u.uPaper, display === 'hidden-removed' ? 1 : 0);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 1.5);
      this.drawMeshSolid(this.solid, this.mesh, vp);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      if (this.section) {
        gl.useProgram(this.cap.p);
        gl.uniform3fv(this.cap.u.uBack, b);
        this.drawMeshSolid(this.cap, this.mesh, vp);
      }
    }

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

    if (this.other) this.drawChanged(vp, b, opaque);

    if (this.mesh && display === 'translucent') {
      // Glass: every face shows, the near ones over the far, and the edges show through.
      gl.useProgram(this.solid.p);
      gl.uniform3fv(this.solid.u.uRight, r);
      gl.uniform3fv(this.solid.u.uUp, u);
      gl.uniform3fv(this.solid.u.uBack, b);
      gl.uniform1f(this.solid.u.uOverlay, 0);
      gl.uniform1f(this.solid.u.uAlpha, 0.28);
      gl.uniform1f(this.solid.u.uPaper, 0);
      this.drawMeshSolid(this.solid, this.mesh, vp);
    }

    if (this.mesh) {
      gl.useProgram(this.line.p);
      const base = [0.13, 0.16, 0.19, 0.82];
      const width = this.edgeWidth();
      // Edges behind faces, faint, for the modes that show them.
      if (display === 'hidden-edges' || display === 'translucent' || display === 'wireframe') {
        gl.disable(gl.DEPTH_TEST);
        const faint = display === 'wireframe' ? base : [0.13, 0.16, 0.19, 0.28];
        this.drawLines(this.line, this.mesh.lines, vp, [width * (display === 'wireframe' ? 1 : 0.8), 2.25, 2.25], [faint, MARK_RGBA, MARK_RGBA]);
        gl.enable(gl.DEPTH_TEST);
      }
      if (display !== 'no-edges' && display !== 'wireframe') this.drawLines(this.line, this.mesh.lines, vp, [width, 2.25, 2.25], [base, MARK_RGBA, MARK_RGBA]);
      else if (display === 'no-edges') this.drawLines(this.line, this.mesh.lines, vp, [0, 2.25, 2.25], [[0, 0, 0, 0], MARK_RGBA, MARK_RGBA]);
    }

    if (this.pickMesh) {
      // Overlay of what was picked, on top of the preview.
      gl.useProgram(this.solid.p);
      gl.uniform3fv(this.solid.u.uRight, r);
      gl.uniform3fv(this.solid.u.uUp, u);
      gl.uniform3fv(this.solid.u.uBack, b);
      gl.uniform1f(this.solid.u.uOverlay, 1);
      gl.uniform1f(this.solid.u.uAlpha, 1);
      this.drawMeshSolid(this.solid, this.pickMesh, vp);
      gl.useProgram(this.line.p);
      this.drawLines(this.line, this.pickMesh.lines, vp, [1.1, 2.25, 2.25], [[0.91, 0.55, 0.03, 0.42], MARK_RGBA, MARK_RGBA], 8e-4);
    }

    if (this.regions) {
      gl.useProgram(this.region.p);
      gl.uniform2ui(this.region.u.uShow, 0, this.regionsOnTop ? 0 : 2);
      this.drawRegions(this.region, vp);
      if (this.regionsOnTop) {
        gl.disable(gl.DEPTH_TEST);
        gl.uniform2ui(this.region.u.uShow, 1, 2);
        this.drawRegions(this.region, vp);
        gl.enable(gl.DEPTH_TEST);
      }
    }

    this.drawSketchLines(vp);

    this.drawPlanes(vp);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.pickDirty = true;
  }

  /** While a dialog takes regions, a sketch's outlines stay readable whatever is in front of them. */
  private drawSketchLines(vp: Float32Array) {
    if (!this.sketchLines) return;
    const gl = this.gl;
    gl.useProgram(this.line.p);
    const c = [0.72, 0.42, 0.02, 1];
    if (this.regionsOnTop) gl.disable(gl.DEPTH_TEST);
    this.drawLines(this.line, this.sketchLines, vp, [1.2, 1.2, 1.2], [c, c, c], 1e-3);
    gl.enable(gl.DEPTH_TEST);
    if (this.axisLines) {
      gl.disable(gl.DEPTH_TEST);
      this.drawLines(this.line, this.axisLines, vp, [2.25, 2.25, 2.25], [MARK_RGBA, [0.91, 0.55, 0.03, 0.55], MARK_RGBA], 1e-3);
      gl.enable(gl.DEPTH_TEST);
    }
  }

  private drawPlanes(vp: Float32Array) {
    if (!this.planes.length) return;
    const gl = this.gl;
    gl.useProgram(this.fill.p);
    gl.uniformMatrix4fv(this.fill.u.uVP, false, vp);
    gl.bindVertexArray(this.fillVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fillBuf);
    for (const p of this.planes) {
      const c = this.corners(p);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...c[0], ...c[1], ...c[3], ...c[2]]), gl.DYNAMIC_DRAW);
      gl.uniform4fv(this.fill.u.uColor, p.lit ? [0.91, 0.55, 0.03, 0.07] : [0.42, 0.52, 0.66, 0.035]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (this.planeLines) {
      gl.useProgram(this.line.p);
      const c = [0.5, 0.63, 0.8, 0.5];
      const lit = [0.91, 0.55, 0.03, 0.8];
      this.drawLines(this.line, this.planeLines, vp, [1, 1.5, 1.5], [c, lit, lit]);
    }
  }

  /**
   * The model before this feature stays solid, the sketch sits on it, and the preview goes over them as glass. A depth
   * pass first leaves only the preview's nearest surface to blend, so its back faces don't muddy what's behind.
   */
  private drawGlass(vp: Float32Array, r: V3, u: V3, b: V3) {
    const gl = this.gl;
    const mesh = this.mesh!;
    const offsetSolid = (m: GpuMesh) => {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 1.5);
      this.drawMeshSolid(this.solid, m, vp);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    };
    gl.useProgram(this.solid.p);
    gl.uniform3fv(this.solid.u.uRight, r);
    gl.uniform3fv(this.solid.u.uUp, u);
    gl.uniform3fv(this.solid.u.uBack, b);
    gl.uniform1f(this.solid.u.uOverlay, 0);
    gl.uniform1f(this.solid.u.uAlpha, 1);
    if (this.previewBase) offsetSolid(this.previewBase);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    const edge = [0.13, 0.16, 0.19, 0.82];
    if (this.previewBase) {
      gl.useProgram(this.line.p);
      this.drawLines(this.line, this.previewBase.lines, vp, [this.edgeWidth(), 2.25, 2.25], [edge, MARK_RGBA, MARK_RGBA]);
    }
    // What's picked on the model before the feature, such as the face an extrude goes up to, shows through the glass.
    if (this.pickMesh) {
      gl.useProgram(this.solid.p);
      gl.uniform1f(this.solid.u.uOverlay, 1);
      this.drawMeshSolid(this.solid, this.pickMesh, vp);
      gl.uniform1f(this.solid.u.uOverlay, 0);
      gl.useProgram(this.line.p);
      this.drawLines(this.line, this.pickMesh.lines, vp, [1.1, 2.25, 2.25], [[0.91, 0.55, 0.03, 0.42], MARK_RGBA, MARK_RGBA], 8e-4);
    }
    if (this.regions) {
      gl.useProgram(this.region.p);
      gl.uniform2ui(this.region.u.uShow, 0, 0);
      this.drawRegions(this.region, vp);
    }
    this.drawPlanes(vp);

    gl.useProgram(this.solid.p);
    gl.colorMask(false, false, false, false);
    gl.depthMask(true);
    offsetSolid(mesh);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.uniform1f(this.solid.u.uAlpha, this.previewOpacity);
    offsetSolid(mesh);
    gl.uniform1f(this.solid.u.uAlpha, 1);
    gl.useProgram(this.line.p);
    const faint = [0.13, 0.16, 0.19, 0.5];
    this.drawLines(this.line, mesh.lines, vp, [this.edgeWidth(), 2.25, 2.25], [faint, MARK_RGBA, MARK_RGBA]);

    if (this.regions) {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.region.p);
      gl.uniform2ui(this.region.u.uShow, 1, 2);
      this.drawRegions(this.region, vp);
      gl.enable(gl.DEPTH_TEST);
    }
    this.drawSketchLines(vp);

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.pickDirty = true;
  }

  private ensurePickTarget() {
    const gl = this.gl;
    const w = this.canvas.width, h = this.canvas.height;
    if (w === this.pickW && h === this.pickH) return;
    this.pickW = w;
    this.pickH = h;
    gl.bindTexture(gl.TEXTURE_2D, this.pickColor);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.pickDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pickColor, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.pickDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private drawPick() {
    const gl = this.gl;
    this.ensurePickTarget();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.viewport(0, 0, this.pickW, this.pickH);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = this.camera.viewProj();
    // Planes go first, and the depth is cleared after them, so the model always wins a click. They're only picked
    // where nothing is in front of them or behind them on the part.
    if (this.pickMask.planes && this.planes.length) {
      gl.useProgram(this.fill.p);
      gl.uniformMatrix4fv(this.fill.u.uVP, false, vp);
      gl.bindVertexArray(this.fillVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.fillBuf);
      for (const p of this.planes) {
        if (p.pickable === false) continue;
        const c = this.corners(p);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...c[0], ...c[1], ...c[3], ...c[2]]), gl.DYNAMIC_DRAW);
        gl.uniform4fv(this.fill.u.uColor, [(p.id & 255) / 255, ((p.id >> 8) & 255) / 255, ((p.id >> 16) & 255) / 255, 3 / 255]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    const m = this.pickMesh ?? this.mesh;
    const pickRegions = () => {
      if (!this.regions || !this.pickMask.regions) return;
      gl.useProgram(this.pickRegion.p);
      gl.uniform1f(this.pickRegion.u.uKind, 4);
      if (this.regionsOnTop) gl.disable(gl.DEPTH_TEST);
      this.drawRegions(this.pickRegion, vp);
      gl.enable(gl.DEPTH_TEST);
    };
    if (m) {
      gl.useProgram(this.pickSolid.p);
      // A part that can't be picked right now still blocks what's behind it, and still counts as being there.
      gl.uniform1f(this.pickSolid.u.uKind, this.pickMask.faces ? 1 : 5);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 1.5);
      this.drawMeshSolid(this.pickSolid, m, vp);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    // A sketch lying on a face beats the face, and a part's edges stay easy to hit across it.
    pickRegions();
    if (m && this.pickMask.edges) {
      gl.useProgram(this.pickLine.p);
      gl.uniform1f(this.pickLine.u.uKind, 2);
      // Edges are easier to hit than to draw: picking uses a wide line, whatever the state. Hidden stays hidden.
      const saved = m.lines.states.data.slice();
      m.lines.states.data.forEach((v, i, a) => { a[i] = v === 4 ? 4 : 0; });
      m.lines.states.dirty = true;
      // The band reaches over the faces either side, which at a glancing angle sit nearer than the edge, so it gets more lift than a drawn line.
      this.drawLines(this.pickLine, m.lines, vp, [10, 10, 10], undefined, 1.5e-3);
      m.lines.states.data.set(saved);
      m.lines.states.dirty = true;
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.pickDirty = false;
  }

  private readPick(sx: number, sy: number) {
    const gl = this.gl;
    if (this.pickDirty) this.drawPick();
    const x = Math.round(sx * this.dpr), y = this.pickH - 1 - Math.round(sy * this.dpr);
    if (x < 0 || y < 0 || x >= this.pickW || y >= this.pickH) return null;
    const px = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }

  /** Whether the model or a sketch region is under a pixel, whether or not it can be picked right now. */
  overModel(sx: number, sy: number) {
    const kind = this.readPick(sx, sy)?.[3];
    return kind === 1 || kind === 2 || kind === 4 || kind === 5;
  }

  pick(sx: number, sy: number): PickHit | null {
    const px = this.readPick(sx, sy);
    if (!px) return null;
    const id = px[0] | (px[1] << 8) | (px[2] << 16);
    if (px[3] === 1) return { kind: 'face', id };
    if (px[3] === 2) return { kind: 'edge', id };
    if (px[3] === 3) return { kind: 'plane', id };
    if (px[3] === 4) return { kind: 'region', id };
    return null;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
  }
}
