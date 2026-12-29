import type { FineMesh, MeshData } from '../engine/client';
import { Camera } from './camera';
import { FADE, gather, inView, movedSince, runsOf, type PartRuns, type Run } from './cull';
import { freeFine, lineArray, makeFine, spansOf, type Fine } from './fine';
import { Pictures, type PicturePlace } from './pictures';
import { openPicture } from '../sketch/picture-file';
import { Seen } from './seen';
import { add, cross, mat4Of, normalize, quatRotate, scale, type Quat, type V3 } from './math';

const TEX_W = 2048;
const MARK_RGBA = [0.91, 0.55, 0.03, 1];
/** Under the pointer, or going along with what's picked: the same amber, lighter. */
const LIGHT_MARK = [0.91, 0.55, 0.03, 0.62];

/** What's drawn with, on a light ground and on a dark one. What's marked is amber on both. */
export interface Shades {
  ground: number[];
  /** A part without a color of its own. On dark it's darker too, so that a sketch's light lines show on it. */
  alloy: number[];
  /** An alloy part where a section cuts it. */
  cut: number[];
  /** Edges with their own part's faces behind them, and with the ground or a see-through part behind them. */
  edge: number[]; bare: number[];
  /** How much of an edge shows behind faces, and on the glass of a preview. */
  behind: number; glass: number;
  sketch: number[];
  region: number[];
  plane: number[]; planeEdge: number[];
}
export const LIGHT: Shades = {
  ground: [0.985, 0.988, 0.99], alloy: [0.77, 0.8, 0.82], cut: [0.62, 0.66, 0.69], edge: [0.13, 0.16, 0.19], bare: [0.13, 0.16, 0.19], behind: 0.28, glass: 0.5,
  sketch: [0.72, 0.42, 0.02, 1], region: [0.157, 0.275, 0.431, 0.07], plane: [0.42, 0.52, 0.66, 0.035], planeEdge: [0.5, 0.63, 0.8, 0.5],
};
export const DARK: Shades = {
  ground: [0.086, 0.098, 0.106], alloy: [0.42, 0.447, 0.467], cut: [0.34, 0.365, 0.385], edge: [0.03, 0.04, 0.045], bare: [0.78, 0.81, 0.83], behind: 0.5, glass: 0.6,
  sketch: [0.94, 0.65, 0.24, 1], region: [0.55, 0.7, 0.92, 0.1], plane: [0.5, 0.63, 0.8, 0.035], planeEdge: [0.5, 0.63, 0.8, 0.5],
};

const SOLID_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in uint aFace;
uniform mat4 uVP;
uniform uint uFirst;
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
  vId = aFace + uFirst;
  vState = texelFetch(uStates, ivec2(int(vId) % ${TEX_W}, int(vId) / ${TEX_W}), 0).r;
  vColor = texelFetch(uColors, ivec2(int(vId) % ${TEX_W}, int(vId) / ${TEX_W}), 0);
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
uniform vec3 uAlloy, uGround;
uniform float uPlain;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
const vec3 MARK = vec3(0.91, 0.55, 0.03);
void main(){
  // A section view cuts away what's in front of its plane. The cut itself is filled in afterwards, over what's inside.
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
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
  vec3 base = vColor.a > 0.5 && uPlain < 0.5 ? vColor.rgb : uAlloy;
  vec3 c = base * lum + vec3(gloss * 0.16 + rim * 0.10);
  // Hidden edges removed: a line drawing, the faces left as plain paper.
  if (uPaper > 0.5) c = uGround;
  if (vState == 1u) c = mix(c, MARK, 0.16);
  else if (vState >= 2u) c = mix(c, MARK, 0.4);
  o = vec4(c, uAlpha);
}`;

/**
 * Counts, for a section view, how many of a part's faces are left behind the cut, those facing the camera and those
 * facing away apart. Where they differ the cut goes through the part, and the stencil keeps where that is.
 */
const COUNT_FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
flat in uint vState;
flat in uint vId;
flat in vec4 vColor;
uniform vec3 uBack;
uniform vec4 uClip;
uniform float uAway;
// Whether a triangle faces the camera. Not every face's triangles wind the same way, so it goes by the normal, against
// the triangle's own plane turned toward the camera, which keeps curved faces right up to their outline.
bool facing(vec3 w, vec3 n, vec3 back){
  vec3 g = cross(dFdx(w), dFdy(w));
  if (dot(g, back) < 0.0) g = -g;
  return dot(n, g) >= 0.0;
}
void main(){
  if (dot(vW, uClip.xyz) > uClip.w || facing(vW, vN, uBack) != (uAway < 0.5)) discard;
}`;

const LINE_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec3 aA;
layout(location=2) in vec3 aB;
layout(location=3) in uint aId;
// How large the part it's on is.
layout(location=4) in float aSize;
uniform mat4 uVP;
uniform vec2 uRes;
uniform vec3 uWidths;
uniform float uBias;
// Pixels to a millimetre, or 0 where every edge is drawn in full.
uniform float uFade;
uniform uint uFirst;
uniform highp usampler2D uStates;
flat out uint vState;
flat out uint vId;
flat out float vFade;
out float vDist;
out vec3 vW;
flat out float vHalf;
// Its ends on the screen, in pixels from the bottom left, and how deep each is. Only picking goes by them.
flat out vec4 vEnds;
flat out vec2 vDeep;
void main(){
  vId = aId + uFirst;
  vW = mix(aA, aB, aCorner.x);
  vState = texelFetch(uStates, ivec2(int(vId) % ${TEX_W}, int(vId) / ${TEX_W}), 0).r;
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
  vEnds = vec4(sa, sb) + uRes.xyxy * 0.5;
  vDeep = (vec2(ca.z, cb.z) - uBias) * 0.5 + 0.5;
  // What's marked shows however small its part is.
  vFade = uFade > 0.0 && vState == 0u ? clamp((aSize * uFade - ${FADE[0].toFixed(1)}) / ${(FADE[1] - FADE[0]).toFixed(1)}, 0.0, 1.0) : 1.0;
  gl_Position = vState == 4u || vFade <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(s / (uRes * 0.5), z, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
flat in uint vState;
in float vDist;
in vec3 vW;
flat in float vHalf;
flat in float vFade;
uniform vec4 uColor0, uColor1, uColor2;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  vec4 c = vState == 0u ? uColor0 : (vState == 1u ? uColor1 : uColor2);
  // One pixel of fade centred on the edge of the line, so it comes out as wide as it says.
  float a = clamp(vHalf + 0.5 - abs(vDist), 0.0, 1.0);
  o = vec4(c.rgb, c.a * a * vFade);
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

/** How deep the faces are, as a color, as a depth buffer can't be read back. */
const DEEP_FS = `#version 300 es
precision highp float;
flat in uint vId;
in vec3 vW;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  uint z = uint(clamp(gl_FragCoord.z, 0.0, 1.0) * 16777215.0);
  o = vec4(float(z & 255u) / 255.0, float((z >> 8u) & 255u) / 255.0, float((z >> 16u) & 255u) / 255.0, 1.0);
}`;

/**
 * Of edges whose bands lie over each other, the one drawn nearest to the pixel is picked, and of two in the same place
 * the one in front. One that's itself behind a face comes after all that can be seen, so it's only picked by itself.
 */
const PICK_LINE_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
flat in uint vId;
in vec3 vW;
flat in vec4 vEnds;
flat in vec2 vDeep;
uniform float uKind;
uniform vec4 uClip;
uniform float uClipOn;
// How deep the faces are.
uniform sampler2D uFaces;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  if (gl_FragCoord.z > texelFetch(uFaces, ivec2(gl_FragCoord.xy), 0).r) discard;
  vec2 along = vEnds.zw - vEnds.xy;
  float t = clamp(dot(gl_FragCoord.xy - vEnds.xy, along) / max(dot(along, along), 1e-6), 0.0, 1.0);
  vec2 at = vEnds.xy + along * t;
  float deep = mix(vDeep.x, vDeep.y, t);
  // On an outline the pixel at the edge can be either side of it, so those around it count too.
  ivec2 px = ivec2(at), last = textureSize(uFaces, 0) - 1;
  float far = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) far = max(far, texelFetch(uFaces, clamp(px + ivec2(i, j), ivec2(0), last), 0).r);
  float away = min(distance(gl_FragCoord.xy, at), 60.0) + (deep > far ? 64.0 : 0.0);
  gl_FragDepth = (away + deep * 4.0) / 132.0;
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

/** How thick each part is, in color: its surface in small triangles over the part itself, where there's a wall. */
const THICK_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in uint aFace;
layout(location=3) in float aThick;
uniform mat4 uVP;
uniform mat3 uTurn;
uniform vec3 uMove;
uniform float uBias;
uniform uint uFirst;
uniform highp usampler2D uStates;
out vec3 vN;
out vec3 vW;
centroid out float vThick;
flat out uint vState;
void main(){
  int face = int(aFace + uFirst);
  vN = uTurn * aNormal;
  vW = uTurn * aPos + uMove;
  vThick = aThick;
  vState = texelFetch(uStates, ivec2(face % ${TEX_W}, face / ${TEX_W}), 0).r;
  gl_Position = vState == 4u || aThick < 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : uVP * vec4(vW, 1.0);
  gl_Position.z -= uBias;
}`;
const THICK_FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
// Never past a triangle's own edge, where a value between its corners would become one of its own.
centroid in float vThick;
flat in uint vState;
uniform vec3 uRight, uUp, uBack;
uniform vec3 uNone, uUnder, uOver, uThick;
uniform float uLimit, uTop, uStripe;
uniform vec4 uClip;
uniform float uClipOn;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  // The same as toneOf.
  vec3 base = vThick < uLimit ? mix(uNone, uUnder, max(vThick, 0.0) / uLimit) : mix(uOver, uThick, min(1.0, log(vThick / uLimit) / log(uTop / uLimit)));
  vec3 N = normalize(vN);
  vec3 L = normalize(uRight * 0.38 + uUp * 0.62 + uBack * 0.70);
  float wrap = dot(N, L) * 0.5 + 0.5;
  // Flatter than a part is lit, so that a color in the shade is still the legend's.
  vec3 c = base * (0.78 + 0.22 * wrap * wrap);
  // Selected, it's striped, as a tint would change what the color says.
  if (vState >= 2u && vState != 4u) c = mix(c, vec3(1.0), 0.75 * smoothstep(0.55, 0.75, abs(fract((gl_FragCoord.x + gl_FragCoord.y) / uStripe) * 2.0 - 1.0)));
  else if (vState == 1u) c = mix(c, vec3(1.0), 0.18);
  o = vec4(c, 1.0);
}`;

/** What a print check marks on a part: thin walls plain, and what overhangs striped, so the two tell apart in one color. */
const MARKS_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
uniform float uBias;
out vec3 vW;
void main(){
  vW = aPos;
  gl_Position = uVP * vec4(aPos, 1.0);
  gl_Position.z -= uBias;
}`;
const MARKS_FS = `#version 300 es
precision highp float;
in vec3 vW;
uniform vec4 uClip;
uniform float uClipOn;
uniform float uStripe;
uniform float uStrength;
out vec4 o;
void main(){
  if (uClipOn > 0.5 && dot(vW, uClip.xyz) > uClip.w) discard;
  float a = 0.8;
  if (uStripe > 0.0) a = mix(0.2, 0.62, smoothstep(0.4, 0.6, abs(fract((gl_FragCoord.x + gl_FragCoord.y) / uStripe) * 2.0 - 1.0)));
  o = vec4(0.91, 0.55, 0.03, a * uStrength);
}`;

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
uniform vec4 uShade;
out vec4 o;
void main(){
  if (vState < uShow.x || vState > uShow.y) discard;
  // A closed area is shaded, as in the sketch. The pointer and the selection light it the way they light a face.
  o = vState == 0u ? uShade : (vState == 1u ? vec4(0.91, 0.55, 0.03, 0.2) : vec4(0.91, 0.55, 0.03, 0.42));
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

interface GpuLines { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; states: StateTex; /** The mesh whose edges they are. */ of?: GpuMesh }
interface GpuMesh { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; indexCount: number; lines: GpuLines; faceStates: StateTex; faceColors: ColorTex; data: MeshData; /** Where its parts are, if it has many. */ runs: PartRuns | null; /** Each part's triangles, once a section view wants them apart. */ parts?: PartRange[]; cut?: Cut; finer?: Finer }
interface PartRange { /** Which part, by its place among them. */ part: number; start: number; count: number; face: number; faces: number[]; sheet: boolean; /** Its finer mesh, if that's drawn. */ piece?: Piece }
/** A body's finer mesh, and the numbers of its first face and edge in the whole. */
interface Piece { fine: Fine; face: number; edge: number }
/** Which bodies of a mesh are drawn finer, by their place among its parts, and what's left to draw of the mesh itself. */
interface Finer { of: string; pieces: Map<number, Piece>; corners: [number, number][]; lines: { vao: WebGLVertexArrayObject; count: number }[] }
/** Where a section plane goes through a mesh: the parts it cuts, and the outlines it makes. */
interface Cut { of: string; parts: PartRange[]; lines: GpuLines | null }
interface GpuRegions { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; states: StateTex }

/** A color for each face, as RGBA bytes. Alpha zero means the default. */
class ColorTex {
  tex: WebGLTexture;
  /** As many rows as the faces or edges take, so that none is left without a place. */
  private rows: number;
  data: Uint8Array;
  dirty = true;
  constructor(private gl: WebGL2RenderingContext, count = 0) {
    this.rows = Math.max(8, Math.ceil(count / TEX_W));
    this.data = new Uint8Array(TEX_W * this.rows * 4);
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
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TEX_W, this.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.data);
      this.dirty = false;
    }
  }
  dispose() {
    this.gl.deleteTexture(this.tex);
  }
}

class StateTex {
  tex: WebGLTexture;
  /** As many rows as the faces or edges take, so that none is left without a place. */
  private rows: number;
  data: Uint8Array;
  dirty = true;
  constructor(private gl: WebGL2RenderingContext, count = 0) {
    this.rows = Math.max(8, Math.ceil(count / TEX_W));
    this.data = new Uint8Array(TEX_W * this.rows);
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  /** Whether anything has a state at all. */
  any = false;
  set(states: Map<number, number>) {
    this.any = states.size > 0;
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
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, TEX_W, this.rows, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.data);
      this.dirty = false;
    }
  }
  dispose() {
    this.gl.deleteTexture(this.tex);
  }
}

/** A part's surface in small triangles, nine numbers each, with its face's number and how thick it is at each corner, or -1. */
export interface ThickShape { positions: Float32Array; normals: Int8Array; faces: Uint32Array; mm: Float32Array }
/** Parts to show by thickness: their shapes, where each stands, and the mesh's number for its first face. */
export interface Thickness { items: { shape: ThickShape; pose: { p: V3; q: Quat } | null; first: number }[]; limit: number; top: number; tones: { none: V3; under: V3; over: V3; thick: V3 } }

/** A plane drawn as a square. `pickable: false` shows it without letting a click land on it, as the plane being made. */
export interface PlaneQuad { id: number; origin: V3; u: V3; v: V3; half: number; lit: boolean; pickable?: boolean }
export interface PickHit { kind: 'face' | 'edge' | 'plane' | 'region'; id: number }

export class Renderer {
  gl: WebGL2RenderingContext;
  camera = new Camera();
  private solid; private count; private line; private pickSolid; private pickLine; private fill; private region; private pickRegion; private deep; private marked; private byThickness;
  private marks: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; thin: number; over: number; spot: number } | null = null;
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
  /** How deep the faces are in the picture that's picked from, kept apart so that edges can be told by how near they are. */
  private facesFbo: WebGLFramebuffer; private facesDepth: WebGLTexture;
  private pickW = 0; private pickH = 0; private pickDirty = true;
  dpr = 1;
  dirty = true;
  afterRender: (() => void) | null = null;
  pickMask = { faces: true, edges: true, planes: true, regions: true };
  /** While a dialog takes regions they can't hide behind its preview, which grows straight out of them. */
  regionsOnTop = false;
  /** While picking regions, the preview is glass over the model before it, so the sketch stays in sight underneath. */
  ghostPreview = false;
  shades = LIGHT;
  /** How parts are drawn: see DisplayMode. */
  displayMode: 'shaded' | 'no-edges' | 'hidden-edges' | 'hidden-removed' | 'translucent' | 'wireframe' = 'shaded';
  /** A section view: what's on the far side of this plane, along its normal, is cut away. */
  section: { normal: V3; offset: number } | null = null;
  private meshLines = new WeakSet<GpuLines>();
  /** How solid the preview's glass is, from 0 to 1. */
  previewOpacity = 0.35;
  private raf = 0;
  readonly pictures: Pictures;
  /** Another model is being drawn, by itself. */
  private alone = false;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, stencil: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('This browser has no WebGL2.');
    this.gl = gl;
    this.solid = program(gl, SOLID_VS, SOLID_FS);
    this.count = program(gl, SOLID_VS, COUNT_FS);
    this.line = program(gl, LINE_VS, LINE_FS);
    this.pickSolid = program(gl, SOLID_VS, PICK_FS);
    this.pickLine = program(gl, LINE_VS, PICK_LINE_FS);
    this.fill = program(gl, FILL_VS, FILL_FS);
    this.region = program(gl, REGION_VS, REGION_FS);
    this.pickRegion = program(gl, REGION_VS, PICK_FS);
    this.deep = program(gl, SOLID_VS, DEEP_FS);
    this.marked = program(gl, MARKS_VS, MARKS_FS);
    this.byThickness = program(gl, THICK_VS, THICK_FS);
    this.emptyStates = new StateTex(gl);
    this.pictures = new Pictures(gl, program, openPicture, () => { this.dirty = true; });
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
    this.facesFbo = gl.createFramebuffer()!;
    this.facesDepth = gl.createTexture()!;
    this.loop();
  }

  private makeLines(segments: Float32Array, ids: Uint32Array, states = 0, sizes?: Float32Array): GpuLines {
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
    const buffers = [seg, id];
    if (sizes) {
      const size = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, size);
      gl.bufferData(gl.ARRAY_BUFFER, sizes, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(4, 1);
      buffers.push(size);
    }
    gl.bindVertexArray(null);
    return { vao, buffers, count: ids.length, states: new StateTex(gl, states) };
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
    const runs = runsOf(m);
    let sizes: Float32Array | undefined;
    if (runs) {
      sizes = new Float32Array(m.segmentIds.length);
      runs.sizes.forEach((s, i) => sizes!.fill(s, runs.segments[i], runs.segments[i + 1]));
    }
    const lines = this.makeLines(m.segments, m.segmentIds, m.edges, sizes);
    this.meshLines.add(lines);
    return (lines.of = { vao, buffers: [pos, nor, face, idx], indexCount: m.indices.length, lines, faceStates: new StateTex(gl, m.faces), faceColors: new ColorTex(gl, m.faces), data: m, runs });
  }

  private freeMesh(m: GpuMesh | null) {
    if (!m) return;
    this.gl.deleteVertexArray(m.vao);
    m.buffers.forEach((b) => this.gl.deleteBuffer(b));
    m.faceStates.dispose();
    m.faceColors.dispose();
    this.freeLines(m.lines);
    this.freeLines(m.cut?.lines ?? null);
    m.finer?.lines.forEach((l) => this.gl.deleteVertexArray(l.vao));
  }

  /** Bodies' finer meshes, by the engine's name for each, which stays the same while the body does. */
  readonly fine = new Map<string, Fine>();
  private fineTurn = 0;
  /** Only the meshes as they are, as for a picture that isn't of the view. */
  private plain = false;
  /** Draws a body by a finer mesh from now on, or by the model's own again. */
  setFine(shape: string, data: FineMesh | null, level = 0) {
    const had = this.fine.get(shape);
    if (data) this.fine.set(shape, makeFine(this.gl, this.quad, data, level));
    else this.fine.delete(shape);
    if (had) freeFine(this.gl, had);
    this.fineTurn++;
    this.invalidate();
  }
  /** What of a mesh is drawn finer. Nothing is while parts are colored by thickness, which is by the meshes as they are. */
  private finerOf(m: GpuMesh): Finer | null {
    if (!this.fine.size || this.plain || this.showsThickness) return null;
    // What's picked from lies on what's drawn, so a body in it is as fine as it is there.
    const under = m !== this.pickMesh ? null : (this.ghostPreview && this.previewBase) || this.mesh;
    const of = `${this.fineTurn} ${this.ghostPreview}`;
    if (m.finer?.of !== of) {
      const pieces: Finer['pieces'] = new Map(), drawn = under && new Set(under.data.parts.map((p) => p.shape));
      m.finer?.lines.forEach((l) => this.gl.deleteVertexArray(l.vao));
      m.finer = { of, pieces, corners: [], lines: [] };
      m.data.parts.forEach((p, i) => {
        const fine = p.shape && (!drawn || drawn.has(p.shape)) ? this.fine.get(p.shape) : undefined;
        if (fine) pieces.set(i, { fine, face: p.faces[0] ?? 0, edge: p.edges[0] ?? 0 });
      });
      const spans = pieces.size ? spansOf(m.data) : null;
      if (!spans) pieces.clear();
      else {
        // What's left, in as few stretches as there are.
        const left = (key: 'corners' | 'lines') => {
          const out: [number, number][] = [];
          spans.forEach((s, i) => {
            const [from, count] = s[key], last = out.at(-1);
            if (!count || pieces.has(i)) return;
            if (last && last[0] + last[1] === from) last[1] += count;
            else out.push([from, count]);
          });
          return out;
        };
        m.finer.corners = left('corners');
        m.finer.lines = left('lines').map(([from, count]) => ({ vao: lineArray(this.gl, this.quad, m.lines.buffers[0], m.lines.buffers[1], from, m.lines.buffers[2]), count }));
      }
    }
    return m.finer.pieces.size ? m.finer : null;
  }

  /** What's being put down: drawn where the pointer has it, see-through, and never picked. */
  private carried: GpuMesh | null = null;
  private carriedAt: { p: V3; q: Quat; lit: boolean } | null = null;
  /** How far it reaches from its own origin. */
  private carriedReach = 0;
  /** Whether only that has moved since the last frame, so what can be picked is where it was. */
  private onlyCarried = false;
  setCarried(m: { mesh: MeshData; colors: Map<number, V3> } | null) {
    this.freeMesh(this.carried);
    this.carried = m?.mesh.indices.length ? this.makeMesh(m.mesh) : null;
    this.carriedAt = null;
    this.carriedReach = 0;
    if (this.carried) {
      // Its parts are looked for in view where they are in it, and not where it's drawn, so all of it always is.
      this.carried.runs = null;
      this.carried.faceColors.set(m!.colors);
      const { min, max } = m!.mesh;
      this.carriedReach = Math.hypot(...min.map((v, i) => Math.max(Math.abs(v), Math.abs(max[i]))));
    }
    this.reach();
    this.invalidate();
  }
  /** Puts it somewhere else, or out of sight. Nothing is made anew for it, however large it is. */
  moveCarried(at: { p: V3; q: Quat; lit: boolean } | null) {
    if (!this.carried || (!at && !this.carriedAt)) return;
    this.carriedAt = at;
    this.reach();
    this.onlyCarried ||= !this.dirty;
    this.dirty = true;
  }
  get carrying() { return this.carried && { at: this.carriedAt, triangles: this.carried.indexCount / 3 }; }
  /** How deep the view has to reach, so nothing in it is cut off. */
  private reach() {
    const at = this.carriedAt;
    this.camera.sceneRadius = Math.max(this.ownRadius, this.otherRadius, at ? Math.hypot(...at.p) + this.carriedReach : 0, this.pictures.reach);
  }

  /** Its nearest surface over what's behind it, so its back faces don't muddy that. */
  private drawCarried(r: V3, u: V3, b: V3) {
    const m = this.carried, at = this.carriedAt;
    if (!m || !at || this.aside || this.other) return;
    const gl = this.gl, { section, plain } = this, vp = mat4Of(this.camera.viewProj(), at);
    const back: Quat = [-at.q[0], -at.q[1], -at.q[2], at.q[3]];
    // A section cuts what's there. This isn't yet.
    this.section = null;
    this.plain = true;
    gl.useProgram(this.solid.p);
    gl.uniform3fv(this.solid.u.uRight, quatRotate(back, r));
    gl.uniform3fv(this.solid.u.uUp, quatRotate(back, u));
    gl.uniform3fv(this.solid.u.uBack, quatRotate(back, b));
    gl.uniform1f(this.solid.u.uOverlay, 0);
    gl.uniform1f(this.solid.u.uPaper, 0);
    gl.uniform1f(this.solid.u.uAlpha, 0.66);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 1.5);
    gl.depthMask(true);
    gl.colorMask(false, false, false, false);
    this.drawMeshSolid(this.solid, m, vp);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    this.drawMeshSolid(this.solid, m, vp);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.useProgram(this.line.p);
    const edge = at.lit ? MARK_RGBA : [...this.shades.edge, 0.82];
    this.drawLines(this.line, m.lines, vp, [at.lit ? 1.4 : 1, 2.25, 2.25], [edge, MARK_RGBA, MARK_RGBA]);
    this.section = section;
    this.plain = plain;
  }

  /** Other values being previewed: how the model would be, drawn in place of the one there is, with its planes and sketches. */
  private other: { now: GpuMesh | null } | null = null;
  private otherPlanes: { planes: PlaneQuad[]; planeLines: GpuLines | null } | null = null;
  private otherLines: GpuLines | null = null;
  /** The radius of the model itself, for when the preview ends. */
  private ownRadius = this.camera.sceneRadius;
  private otherRadius = 0;
  get previewing() {
    return !!this.other;
  }
  setOther(m: { mesh: MeshData; colors: Map<number, [number, number, number]> } | null) {
    this.freeMesh(this.other?.now ?? null);
    this.other = m && { now: m.mesh.indices.length ? this.makeMesh(m.mesh) : null };
    this.other?.now?.faceColors.set(m!.colors);
    // How deep the view reaches goes by it, so a larger model isn't cut off.
    const { min, max } = m?.mesh ?? { min: [0, 0, 0], max: [0, 0, 0] };
    this.otherRadius = m?.mesh.indices.length ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + Math.hypot(...min) : 0;
    this.reach();
    this.invalidate();
  }
  /** Where the planes and sketches would be, or null where they stay as they are, as in an assembly. */
  setOtherPlaced(planes: PlaneQuad[] | null, segments: Float32Array | null) {
    this.freeLines(this.otherLines);
    this.freeLines(this.otherPlanes?.planeLines ?? null);
    this.otherPlanes = planes && { planes, planeLines: this.outlinesOf(planes) };
    this.otherLines = segments?.length ? this.makeLines(segments, new Uint32Array(segments.length / 6)) : null;
    this.invalidate();
  }

  /** Puts the parts that were moved where they are now, as in a drag, and leaves the rest of the mesh as it is on the GPU. */
  private moveParts(g: GpuMesh, m: MeshData): boolean {
    const parts = movedSince(m, g.data), runs = runsOf(m), at = runs?.vertices;
    if (!parts || !runs || !at) return false;
    const gl = this.gl;
    const put = (buffer: WebGLBuffer, data: Float32Array, from: number, to: number) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      if (to > from) gl.bufferSubData(gl.ARRAY_BUFFER, from * 4, data, from, to - from);
    };
    for (const p of parts) {
      put(g.buffers[0], m.positions, at[p] * 3, at[p + 1] * 3);
      put(g.buffers[1], m.normals, at[p] * 3, at[p + 1] * 3);
      put(g.lines.buffers[0], m.segments, runs.segments[p] * 6, runs.segments[p + 1] * 6);
    }
    this.freeLines(g.cut?.lines ?? null);
    g.cut = undefined;
    g.data = m;
    g.runs = runs;
    return true;
  }

  setMesh(m: MeshData | null) {
    this.fineTurn++;
    if (!m || !this.mesh || !this.moveParts(this.mesh, m)) {
      this.freeMesh(this.mesh);
      this.mesh = m && m.indices.length ? this.makeMesh(m) : null;
    }
    this.mesh?.faceColors.set(this.colors.main);
    if (m && m.indices.length) {
      const r = Math.hypot(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]) / 2;
      this.meshSize = r * 2;
      this.ownRadius = Math.max(r + Math.hypot(...m.min, 0), 10);
      this.reach();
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
    this.fineTurn++;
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
  /** The pictures behind the sketches on show. */
  setPictures(list: PicturePlace[]) {
    this.pictures.set(list);
    this.reach();
    this.dirty = true;
  }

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
  /** Lines on top of everything, by state: 0 is there to click, 1 under the pointer and 2 taken. */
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
    if (prog.u.uShade) gl.uniform4fv(prog.u.uShade, this.shades.region);
    gl.bindVertexArray(this.regions!.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.regions!.count);
  }

  /** Areas marked on the parts, three world points to a triangle, wound to face outward: thin walls and overhangs. */
  setMarks(m: { thin: Float32Array; over: Float32Array; spot?: Float32Array | null } | null) {
    const gl = this.gl;
    if (this.marks) {
      gl.deleteVertexArray(this.marks.vao);
      gl.deleteBuffer(this.marks.buffer);
      this.marks = null;
    }
    const spot = m?.spot ?? new Float32Array(0);
    if (m && m.thin.length + m.over.length + spot.length) {
      const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, (m.thin.length + m.over.length + spot.length) * 4, gl.STATIC_DRAW);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.thin);
      gl.bufferSubData(gl.ARRAY_BUFFER, m.thin.length * 4, m.over);
      gl.bufferSubData(gl.ARRAY_BUFFER, (m.thin.length + m.over.length) * 4, spot);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      this.marks = { vao, buffer, thin: m.thin.length / 3, over: m.over.length / 3, spot: spot.length / 3 };
    }
    this.invalidate();
  }

  private thickness: Thickness | null = null;
  private thickShapes = new Map<ThickShape, { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number }>();
  /** Shows the parts by how thick they are. A shape stays with the graphics card for as long as it's among them. */
  setThickness(t: Thickness | null) {
    const gl = this.gl, used = new Set(t?.items.map((i) => i.shape));
    for (const [shape, g] of this.thickShapes) {
      if (used.has(shape)) continue;
      gl.deleteVertexArray(g.vao);
      g.buffers.forEach((b) => gl.deleteBuffer(b));
      this.thickShapes.delete(shape);
    }
    for (const shape of used) {
      if (this.thickShapes.has(shape)) continue;
      const vao = gl.createVertexArray()!, corners = shape.mm.length, faces = new Uint32Array(corners);
      for (let i = 0; i < corners; i++) faces[i] = shape.faces[(i / 3) | 0];
      gl.bindVertexArray(vao);
      const buffers = ([[shape.positions, 3, gl.FLOAT], [shape.normals, 3, gl.BYTE], [faces, 1, gl.UNSIGNED_INT], [shape.mm, 1, gl.FLOAT]] as const).map(([data, n, type], at) => {
        const b = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(at);
        if (type === gl.UNSIGNED_INT) gl.vertexAttribIPointer(at, n, type, 0, 0);
        else gl.vertexAttribPointer(at, n, type, type === gl.BYTE, 0, 0);
        return b;
      });
      gl.bindVertexArray(null);
      this.thickShapes.set(shape, { vao, buffers, count: corners });
    }
    this.thickness = t;
    this.invalidate();
  }
  /** Whether that's what's to be seen just now, and not a preview. */
  private get showsThickness() { return !!this.thickness && !this.other; }

  private drawThickness(vp: Float32Array, r: V3, u: V3, b: V3) {
    if (!this.showsThickness || !this.mesh) return;
    const gl = this.gl, p = this.byThickness, { items, limit, top, tones } = this.thickness!;
    gl.useProgram(p.p);
    this.setClip(p, true);
    gl.uniformMatrix4fv(p.u.uVP, false, vp);
    gl.uniform1f(p.u.uBias, 3e-4 + (1e-3 * this.meshSize) / this.camera.depthRange());
    gl.uniform3fv(p.u.uRight, r);
    gl.uniform3fv(p.u.uUp, u);
    gl.uniform3fv(p.u.uBack, b);
    gl.uniform3fv(p.u.uNone, tones.none);
    gl.uniform3fv(p.u.uUnder, tones.under);
    gl.uniform3fv(p.u.uOver, tones.over);
    gl.uniform3fv(p.u.uThick, tones.thick);
    gl.uniform1f(p.u.uLimit, limit);
    gl.uniform1f(p.u.uTop, top);
    gl.uniform1f(p.u.uStripe, 9 * this.dpr);
    this.mesh.faceStates.bind(0);
    gl.uniform1i(p.u.uStates, 0);
    gl.enable(gl.CULL_FACE);
    for (const { shape, pose, first } of items) {
      const g = this.thickShapes.get(shape)!, q = pose?.q ?? [0, 0, 0, 1];
      gl.uniformMatrix3fv(p.u.uTurn, false, ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[]).flatMap((v) => quatRotate(q, v)));
      gl.uniform3fv(p.u.uMove, pose?.p ?? [0, 0, 0]);
      gl.uniform1ui(p.u.uFirst, first);
      gl.bindVertexArray(g.vao);
      gl.drawArrays(gl.TRIANGLES, 0, g.count);
    }
    gl.disable(gl.CULL_FACE);
  }

  /** They're from a finer mesh than what's drawn, so they're brought forward by as much as the two can be apart. */
  private drawMarks(vp: Float32Array) {
    if (!this.marks) return;
    const gl = this.gl, p = this.marked;
    gl.useProgram(p.p);
    this.setClip(p, true);
    gl.uniformMatrix4fv(p.u.uVP, false, vp);
    gl.uniform1f(p.u.uBias, 3e-4 + (1e-3 * this.meshSize) / this.camera.depthRange());
    gl.uniform1f(p.u.uStrength, 1);
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(this.marks.vao);
    gl.uniform1f(p.u.uStripe, 9 * this.dpr);
    gl.drawArrays(gl.TRIANGLES, this.marks.thin, this.marks.over);
    gl.uniform1f(p.u.uStripe, 0);
    gl.drawArrays(gl.TRIANGLES, 0, this.marks.thin);
    gl.disable(gl.CULL_FACE);
  }

  /** The place clicked, through whatever is before it. */
  private drawSpot(vp: Float32Array) {
    if (!this.marks?.spot) return;
    const gl = this.gl, p = this.marked;
    gl.useProgram(p.p);
    this.setClip(p, true);
    gl.uniformMatrix4fv(p.u.uVP, false, vp);
    gl.uniform1f(p.u.uBias, 0);
    gl.uniform1f(p.u.uStripe, 0);
    gl.uniform1f(p.u.uStrength, 0.45);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.marks.vao);
    gl.drawArrays(gl.TRIANGLES, this.marks.thin + this.marks.over, this.marks.spot);
    gl.enable(gl.DEPTH_TEST);
  }

  setPlanes(planes: PlaneQuad[]) {
    this.planes = planes;
    this.freeLines(this.planeLines);
    this.planeLines = this.outlinesOf(planes);
    this.invalidate();
  }
  private outlinesOf(planes: PlaneQuad[]): GpuLines | null {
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
    const lines = seg.length ? this.makeLines(new Float32Array(seg), new Uint32Array(ids)) : null;
    lines?.states.set(lit);
    return lines;
  }

  private corners(p: PlaneQuad): V3[] {
    const a = scale(p.u, p.half), b = scale(p.v, p.half);
    return [add(add(p.origin, scale(a, -1)), scale(b, -1)), add(add(p.origin, a), scale(b, -1)), add(add(p.origin, a), b), add(add(p.origin, scale(a, -1)), b)];
  }

  invalidate() {
    this.dirty = true;
    this.pickDirty = true;
    this.onlyCarried = false;
  }

  resize(w: number, h: number, dpr: number) {
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.camera.width = w;
    this.camera.height = h;
    this.invalidate();
  }

  /** What's drawn to in place of the canvas, for a picture. */
  private aside: { fbo: WebGLFramebuffer; w: number; h: number } | null = null;
  private get outW() { return this.aside?.w ?? this.canvas.width; }
  private get outH() { return this.aside?.h ?? this.canvas.height; }

  /**
   * The view as a PNG in base64: as it is, or from another side with some points fitted in, cut by a section of its own.
   * It's drawn apart from the canvas, so what's on screen stays as it is, and at once, so it works while the page is in
   * the background.
   */
  picture(o: Parameters<Renderer['drawn']>[0] = {}, longest = 1200): string {
    return this.drawn(o, longest).toDataURL('image/png').replace(/^[^,]*,/, '');
  }

  /** The same on a canvas of its own, in other shades than the view's if they're given. */
  drawn(o: { rot?: Quat; points?: Float32Array; size?: [number, number]; section?: Renderer['section']; /** Another model instead, by itself. */ model?: { mesh: MeshData; colors: Map<number, V3> }; shades?: Shades } = {}, longest = 1200): HTMLCanvasElement {
    const gl = this.gl, cam = this.camera;
    const k = Math.min(1, longest / Math.max(this.canvas.width, this.canvas.height));
    const [w, h] = o.size ?? [Math.max(1, Math.round(this.canvas.width * k)), Math.max(1, Math.round(this.canvas.height * k))];
    const { dpr, section, displayMode, ghostPreview, other, mesh, sketchLines, regions, pickMesh, planes, marks, thickness, meshSize, shades } = this;
    const model = o.model && this.makeMesh(o.model.mesh);
    const fbos = [gl.createFramebuffer()!, gl.createFramebuffer()!], buffers = [gl.createRenderbuffer()!, gl.createRenderbuffer()!, gl.createRenderbuffer()!];
    const [drawn, flat] = fbos, [color, depth, plain] = buffers;
    const pixels = new Uint8ClampedArray(w * h * 4);
    this.plain = !!(o.points || o.size || o.model);
    this.alone = !!o.model;
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH24_STENCIL8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth);
      gl.bindFramebuffer(gl.FRAMEBUFFER, flat);
      gl.bindRenderbuffer(gl.RENDERBUFFER, plain);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, plain);
      this.aside = { fbo: drawn, w, h };
      // It's of the document as it is, whatever values are being previewed.
      this.other = null;
      if (o.shades) this.shades = o.shades;
      if (o.section !== undefined) this.section = o.section;
      if (model) {
        const { min, max } = o.model!.mesh;
        model.faceColors.set(o.model!.colors);
        Object.assign(this, { mesh: model, sketchLines: null, regions: null, pickMesh: null, planes: [], marks: null, thickness: null, section: null, displayMode: 'shaded', ghostPreview: false, meshSize: Math.hypot(...max.map((v, i) => v - min[i])) });
      }
      if (o.section) {
        // Only what's drawn solid is filled in where it's cut.
        if (displayMode === 'translucent' || displayMode === 'wireframe') this.displayMode = 'shaded';
        this.ghostPreview = false;
      }
      cam.aside(() => {
        this.dpr = w / cam.width;
        if (o.size) {
          // All that's in view stays in view, whatever the picture's shape.
          cam.halfH *= Math.max(1, cam.width / cam.height / (w / h));
          cam.width = w;
          cam.height = h;
          this.dpr = Math.max(1, Math.max(w, h) / 1200);
        }
        if (o.points) cam.fitPoints(o.points, o.rot);
        this.draw();
      });
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawn);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, flat);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } finally {
      this.aside = null;
      this.plain = this.alone = false;
      Object.assign(this, { dpr, section, displayMode, ghostPreview, other, mesh, sketchLines, regions, pickMesh, planes, marks, thickness, meshSize, shades });
      this.freeMesh(model ?? null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      fbos.forEach((f) => gl.deleteFramebuffer(f));
      buffers.forEach((b) => gl.deleteRenderbuffer(b));
    }
    const copy = document.createElement('canvas');
    copy.width = w;
    copy.height = h;
    const image = new ImageData(w, h);
    // WebGL's rows go from the bottom up.
    for (let y = 0; y < h; y++) image.data.set(pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    copy.getContext('2d')!.putImageData(image, 0, 0);
    return copy;
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (this.camera.tick(now)) this.invalidate();
    if (this.dirty) {
      const same = this.onlyCarried && !this.pickDirty;
      this.dirty = this.onlyCarried = false;
      this.draw();
      if (same) this.pickDirty = false;
      this.afterRender?.();
    }
  };

  /** The section plane, for what it cuts: the parts and their edges, not sketches or planes. */
  private setClip(prog: { u: Record<string, WebGLUniformLocation | null> }, on: boolean) {
    const gl = this.gl;
    const s = on ? this.section : null;
    gl.uniform1f(prog.u.uClipOn, s ? 1 : 0);
    if (s) gl.uniform4f(prog.u.uClip, s.normal[0], s.normal[1], s.normal[2], this.cutAt(s));
  }

  /** A hair behind the plane, so a face lying in it is always cut off, and a part only touching it from the far side is gone. */
  private cutAt = (s: { offset: number }) => s.offset - Math.max(1e-4, this.meshSize * 1e-5);

  /** Each part's triangles together in the index buffer, which is put in that order if it isn't yet. */
  private partRanges(m: GpuMesh): PartRange[] {
    if (m.parts) return m.parts;
    const { data, runs } = m, gl = this.gl;
    if (runs) return (m.parts = data.parts.map((p, i) => ({ part: i, start: runs.indices[i], count: runs.indices[i + 1] - runs.indices[i], face: p.faces[0] ?? 0, faces: p.faces, sheet: p.sheet })));
    const partOf = new Map(data.parts.flatMap((p, i) => p.faces.map((f) => [f, i] as const)));
    const triangles: number[][] = data.parts.map(() => []);
    for (let t = 0; t < data.indices.length; t += 3) triangles[partOf.get(data.faceIds[data.indices[t]]) ?? 0]?.push(t);
    const sorted = new Uint32Array(data.indices.length);
    let at = 0;
    m.parts = triangles.map((list, i) => {
      const start = at;
      for (const t of list) for (let k = 0; k < 3; k++) sorted[at++] = data.indices[t + k];
      return { part: i, start, count: at - start, face: data.parts[i].faces[0] ?? 0, faces: data.parts[i].faces, sheet: data.parts[i].sheet };
    });
    m.data = { ...data, indices: sorted };
    gl.bindVertexArray(m.vao);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sorted, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return m.parts;
  }

  /** Which parts the section goes through, and the outlines of the cut, worked out once for each place of the plane. */
  private cutOf(m: GpuMesh, s: { normal: V3; offset: number }): Cut {
    const finer = this.finerOf(m), of = `${s.normal} ${s.offset} ${finer?.of ?? ''}`;
    if (m.cut?.of === of) return m.cut;
    this.freeLines(m.cut?.lines ?? null);
    const ranges = this.partRanges(m).map((r, i): PartRange => { const piece = finer?.pieces.get(i); return piece ? { ...r, start: 0, count: piece.fine.data.indices.length, piece } : r; });
    const [nx, ny, nz] = s.normal, w = this.cutAt(s);
    const parts: PartRange[] = [], segments: number[] = [], ids: number[] = [];
    for (const r of ranges) {
      const before = ids.length, { positions: p, indices, faceIds } = r.piece?.fine.data ?? m.data, first = r.piece?.face ?? 0;
      for (let t = r.start; t < r.start + r.count; t += 3) {
        const v = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
        const d = v.map((i) => p[i] * nx + p[i + 1] * ny + p[i + 2] * nz - w);
        if (d[0] > 0 === d[1] > 0 && d[1] > 0 === d[2] > 0) continue;
        for (let k = 0; k < 3; k++) {
          const a = v[k], b = v[(k + 1) % 3], da = d[k], db = d[(k + 1) % 3];
          if (da > 0 === db > 0) continue;
          const f = da / (da - db);
          segments.push(p[a] + (p[b] - p[a]) * f, p[a + 1] + (p[b + 1] - p[a + 1]) * f, p[a + 2] + (p[b + 2] - p[a + 2]) * f);
        }
        ids.push(faceIds[indices[t]] + first);
      }
      if (ids.length > before) parts.push(r);
    }
    m.cut = { of, parts, lines: ids.length ? this.makeLines(new Float32Array(segments), new Uint32Array(ids)) : null };
    return m.cut;
  }

  /**
   * Fills in where a section cuts the parts, each in its own color. Part by part, as in a part's hole there may be
   * another, and parts that fit into each other have their faces in the same place.
   */
  private drawCut(m: GpuMesh, vp: Float32Array, back: V3, width: number) {
    const gl = this.gl, s = this.section!, cut = this.cutOf(m, s);
    const n = s.normal, t = this.camera.target, away = this.cutAt(s) - (t[0] * n[0] + t[1] * n[1] + t[2] * n[2]);
    // A square in the plane, large enough to go past the view's edges.
    const half = 4 * this.camera.depthRange(), u = normalize(cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n)), v = cross(n, u);
    const c = this.corners({ id: 0, origin: add(t, scale(n, away)), u, v, half, lit: false });
    gl.bindVertexArray(this.fillVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fillBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...c[0], ...c[1], ...c[3], ...c[2]]), gl.DYNAMIC_DRAW);
    gl.enable(gl.STENCIL_TEST);
    const seen = m.runs && inView(m.runs, this.camera, this.dpr);
    for (const r of cut.parts) {
      // A finer mesh reaches out a little past the box, which is round the part's own.
      if (seen && !r.piece && !seen[r.part]) continue;
      const state = m.faceStates.data[r.face];
      if (r.sheet || state === 4) continue;
      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      gl.disable(gl.DEPTH_TEST);
      gl.stencilFunc(gl.ALWAYS, 0, 255);
      gl.useProgram(this.count.p);
      gl.uniformMatrix4fv(this.count.u.uVP, false, vp);
      gl.uniform3fv(this.count.u.uBack, back);
      this.setClip(this.count, true);
      m.faceStates.bind(0);
      gl.uniform1i(this.count.u.uStates, 0);
      m.faceColors.bind(1);
      gl.uniform1i(this.count.u.uColors, 1);
      gl.uniform1ui(this.count.u.uFirst, r.piece?.face ?? 0);
      gl.bindVertexArray(r.piece?.fine.solid ?? m.vao);
      for (const facingAway of [1, 0]) {
        gl.stencilOp(gl.KEEP, gl.KEEP, facingAway ? gl.INCR_WRAP : gl.DECR_WRAP);
        gl.uniform1f(this.count.u.uAway, facingAway);
        gl.drawElements(gl.TRIANGLES, r.count, gl.UNSIGNED_INT, r.start * 4);
      }
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      // It leaves the stencil empty for the next part.
      gl.stencilFunc(gl.NOTEQUAL, 0, 255);
      gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
      const own = this.showsThickness ? undefined : this.colors.main.get(r.face);
      // A part selected whole is marked, as in the rest of the view, and one with only a face selected isn't.
      const marked = r.faces.every((f) => m.faceStates.data[f] >= 2);
      const base = own ? own.map((x) => x * 0.8) : this.shades.cut;
      gl.useProgram(this.fill.p);
      gl.uniformMatrix4fv(this.fill.u.uVP, false, vp);
      gl.uniform4fv(this.fill.u.uColor, [...(marked ? base.map((x, i) => x * 0.7 + MARK_RGBA[i] * 0.3) : base), 1]);
      gl.bindVertexArray(this.fillVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.STENCIL_TEST);
    if (!cut.lines) return;
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.line.p);
    const edge = [...this.shades.edge, 1];
    // By the faces' states, so a hidden part has no outline.
    this.drawLines(this.line, { ...cut.lines, states: m.faceStates }, vp, [width, width, width], [edge, edge, edge]);
    gl.disable(gl.BLEND);
  }

  private drawMeshSolid(prog: { u: Record<string, WebGLUniformLocation | null> }, m: GpuMesh, vp: Float32Array) {
    const gl = this.gl;
    this.setClip(prog, true);
    gl.uniformMatrix4fv(prog.u.uVP, false, vp);
    m.faceStates.bind(0);
    gl.uniform1i(prog.u.uStates, 0);
    m.faceColors.bind(1);
    gl.uniform1i(prog.u.uColors, 1);
    if (prog.u.uAlloy) gl.uniform3fv(prog.u.uAlloy, this.shades.alloy);
    if (prog.u.uPlain) gl.uniform1f(prog.u.uPlain, this.showsThickness ? 1 : 0);
    if (prog.u.uGround) gl.uniform3fv(prog.u.uGround, this.shades.ground);
    const finer = this.finerOf(m);
    gl.uniform1ui(prog.u.uFirst, 0);
    gl.bindVertexArray(m.vao);
    if (!finer) {
      const runs: Run[] = m.runs ? gather(m.runs.indices, inView(m.runs, this.camera, this.dpr), 1500) : [{ start: 0, count: m.indexCount }];
      for (const r of runs) gl.drawElements(gl.TRIANGLES, r.count, gl.UNSIGNED_INT, r.start * 4);
      if (m.runs) this.drew.triangles += runs.reduce((n, r) => n + r.count / 3, 0);
      return;
    }
    for (const [from, count] of finer.corners) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, from * 4);
    for (const { fine, face } of finer.pieces.values()) {
      gl.uniform1ui(prog.u.uFirst, face);
      gl.bindVertexArray(fine.solid);
      gl.drawElements(gl.TRIANGLES, fine.data.indices.length, gl.UNSIGNED_INT, 0);
    }
  }

  private drawLines(prog: { u: Record<string, WebGLUniformLocation | null> }, l: GpuLines, vp: Float32Array, widths: [number, number, number], colors?: number[][], bias = 3e-4, fade = false) {
    const gl = this.gl;
    const d = this.dpr;
    this.setClip(prog, this.meshLines.has(l));
    gl.uniformMatrix4fv(prog.u.uVP, false, vp);
    gl.uniform2f(prog.u.uRes, this.outW, this.outH);
    gl.uniform3f(prog.u.uWidths, widths[0] * d, widths[1] * d, widths[2] * d);
    gl.uniform1f(prog.u.uBias, bias);
    const perMm = fade && l.of?.runs && !this.aside ? 1 / this.camera.worldPerPixel : 0;
    gl.uniform1f(prog.u.uFade, perMm);
    l.states.bind(0);
    gl.uniform1i(prog.u.uStates, 0);
    if (colors) {
      gl.uniform4fv(prog.u.uColor0, colors[0]);
      gl.uniform4fv(prog.u.uColor1, colors[1]);
      gl.uniform4fv(prog.u.uColor2, colors[2]);
    }
    const finer = l.of && this.finerOf(l.of);
    gl.uniform1ui(prog.u.uFirst, 0);
    if (finer) {
      for (const s of finer.lines) {
        gl.bindVertexArray(s.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.count);
      }
      for (const [i, { fine, edge }] of finer.pieces) {
        gl.uniform1ui(prog.u.uFirst, edge);
        gl.bindVertexArray(fine.lines);
        // It's all of one part, so it has one size.
        gl.vertexAttrib1f(4, l.of!.runs?.sizes[i] ?? 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, fine.data.segmentIds.length);
      }
      return;
    }
    gl.bindVertexArray(l.vao);
    if (!l.of?.runs) return gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.count);
    const { data, runs } = l.of, wanted = inView(runs, this.camera, this.dpr);
    // Of a part too small for its edges, only what's marked is drawn.
    if (perMm) for (let i = 0; i < wanted.length; i++) if (wanted[i] && runs.sizes[i] * perMm <= FADE[0] && !(l.states.any && data.parts[i].edges.some((e) => l.states.data[e]))) wanted[i] = 0;
    // An instanced draw can only start at the first, so each stretch is one of its own by where its buffers start.
    const from = (start: number) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, l.buffers[0]);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, start * 24);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 24, start * 24 + 12);
      gl.bindBuffer(gl.ARRAY_BUFFER, l.buffers[1]);
      gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_INT, 0, start * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, l.buffers[2]);
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 0, start * 4);
    };
    let at = 0;
    for (const r of gather(runs.segments, wanted, 250)) {
      if (r.start !== at) from((at = r.start));
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.count);
      this.drew.lines += r.count;
    }
    if (at) from(0);
  }

  /** How much of the models with many parts was drawn since it was last set to nothing, for the tests. */
  drew = { triangles: 0, lines: 0 };

  /** Edges get finer as the part gets smaller on screen, so a part seen from far away isn't all outline. */
  private edgeWidth() {
    const across = this.meshSize / this.camera.worldPerPixel;
    return Math.max(0.65, Math.min(1, 0.65 + across / 1400));
  }

  /** Whether the edges of small parts fade out. Where a part shows by its edges, or through others, they stay. */
  private get fades() {
    return !this.ghostPreview && (this.displayMode === 'shaded' || this.showsThickness);
  }

  private draw() {
    if (!this.other) return this.drawModel();
    const { mesh, sketchLines, regions, planes, planeLines } = this;
    // The areas of sketches are where they are now, and would lie across the other.
    Object.assign(this, { mesh: this.other.now, sketchLines: this.otherLines, regions: null, ...this.otherPlanes });
    this.drawModel();
    Object.assign(this, { mesh, sketchLines, regions, planes, planeLines });
  }

  private drawModel() {
    const gl = this.gl, cam = this.camera, shades = this.shades;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.aside?.fbo ?? null);
    gl.viewport(0, 0, this.outW, this.outH);
    gl.clearColor(shades.ground[0], shades.ground[1], shades.ground[2], 1);
    gl.clearDepth(1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    const vp = cam.viewProj();
    const r = cam.right(), u = cam.up(), b = cam.back();
    // Colors by thickness are for a solid part.
    const display = this.showsThickness && this.displayMode !== 'no-edges' && this.displayMode !== 'hidden-edges' ? 'shaded' : this.displayMode;
    const opaque = display !== 'translucent' && display !== 'wireframe';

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
      if (this.section) this.drawCut(this.mesh, vp, b, this.edgeWidth() * 1.2);
    }

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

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

    if (this.showsThickness) this.drawThickness(vp, r, u, b);
    else this.drawMarks(vp);
    this.drawSpot(vp);

    if (this.mesh) {
      gl.useProgram(this.line.p);
      const base = [...(display === 'shaded' || display === 'hidden-edges' ? shades.edge : shades.bare), 0.82];
      const width = this.edgeWidth();
      // Edges behind faces, faint, for the modes that show them.
      if (display === 'hidden-edges' || display === 'translucent' || display === 'wireframe') {
        gl.disable(gl.DEPTH_TEST);
        const faint = display === 'wireframe' ? base : [...base.slice(0, 3), shades.behind];
        this.drawLines(this.line, this.mesh.lines, vp, [width * (display === 'wireframe' ? 1 : 0.8), 2.25, 2.25], [faint, MARK_RGBA, MARK_RGBA]);
        gl.enable(gl.DEPTH_TEST);
      }
      if (display !== 'no-edges' && display !== 'wireframe') this.drawLines(this.line, this.mesh.lines, vp, [width, 2.25, 2.25], [base, MARK_RGBA, MARK_RGBA], undefined, this.fades);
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
      this.drawLines(this.line, this.pickMesh.lines, vp, [1.1, 2.25, 2.25], [[0.91, 0.55, 0.03, 0.42], LIGHT_MARK, MARK_RGBA], 8e-4);
    }

    this.drawPictures(vp);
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
    this.drawCarried(r, u, b);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.pickDirty = true;
  }

  /** They're behind this document's sketches, so not in a picture of another model. */
  private drawPictures(vp: Float32Array) {
    if (!this.alone) this.pictures.draw(vp);
  }

  /** While a dialog takes regions, a sketch's outlines stay readable whatever is in front of them. */
  private drawSketchLines(vp: Float32Array) {
    if (!this.sketchLines) return;
    const gl = this.gl;
    gl.useProgram(this.line.p);
    const c = this.shades.sketch;
    if (this.regionsOnTop) gl.disable(gl.DEPTH_TEST);
    this.drawLines(this.line, this.sketchLines, vp, [1.2, 1.2, 1.2], [c, c, c], 1e-3);
    gl.enable(gl.DEPTH_TEST);
    if (this.axisLines) {
      gl.disable(gl.DEPTH_TEST);
      this.drawLines(this.line, this.axisLines, vp, [2.25, 2.25, 2.25], [[0.55, 0.6, 0.66, 0.75], [0.91, 0.55, 0.03, 0.55], MARK_RGBA], 1e-3);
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
      gl.uniform4fv(this.fill.u.uColor, p.lit ? [0.91, 0.55, 0.03, 0.07] : this.shades.plane);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (this.planeLines) {
      gl.useProgram(this.line.p);
      const c = this.shades.planeEdge;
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
    const edge = [...this.shades.edge, 0.82];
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
      this.drawLines(this.line, this.pickMesh.lines, vp, [1.1, 2.25, 2.25], [[0.91, 0.55, 0.03, 0.42], LIGHT_MARK, MARK_RGBA], 8e-4);
    }
    this.drawPictures(vp);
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
    const faint = [...this.shades.bare, this.shades.glass];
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
    gl.bindTexture(gl.TEXTURE_2D, this.facesDepth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.facesFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.facesDepth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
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
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.pickFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.facesFbo);
      gl.blitFramebuffer(0, 0, this.pickW, this.pickH, 0, 0, this.pickW, this.pickH, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.pickLine.p);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.facesDepth);
      gl.uniform1i(this.pickLine.u.uFaces, 3);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1f(this.pickLine.u.uKind, 2);
      // Edges are easier to hit than to draw: picking uses a wide line, whatever the state. Hidden stays hidden.
      const saved = m.lines.states.data.slice();
      m.lines.states.data.forEach((v, i, a) => { a[i] = v === 4 ? 4 : 0; });
      m.lines.states.dirty = true;
      // The band reaches over the faces either side, which at a glancing angle sit nearer than the edge, so it gets more lift than a drawn line.
      this.drawLines(this.pickLine, m.lines, vp, [10, 10, 10], undefined, 1.5e-3, this.fades && !this.pickMesh);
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

  /** The model's edge that can be seen closest to a pixel, within so many of them, read in one go. */
  edgeNear(sx: number, sy: number, reach: number): number | null {
    const gl = this.gl;
    if (this.pickDirty) this.drawPick();
    const r = Math.round(reach * this.dpr), cx = Math.round(sx * this.dpr), cy = this.pickH - 1 - Math.round(sy * this.dpr);
    const x0 = Math.max(0, cx - r), y0 = Math.max(0, cy - r), w = Math.min(this.pickW, cx + r + 1) - x0, h = Math.min(this.pickH, cy + r + 1) - y0;
    if (w <= 0 || h <= 0) return null;
    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let best: number | null = null, bestD = r * r + 1;
    for (let k = 0; k < w * h; k++) {
      if (px[k * 4 + 3] !== 2) continue;
      const d = (x0 + (k % w) - cx) ** 2 + (y0 + Math.floor(k / w) - cy) ** 2;
      if (d < bestD) { bestD = d; best = px[k * 4] | (px[k * 4 + 1] << 8) | (px[k * 4 + 2] << 16); }
    }
    return best;
  }

  /** What of the model can be seen within a box, in CSS pixels, however wide its edges are to click. */
  seenIn(b: { x: number; y: number; w: number; h: number }): Seen | null {
    const gl = this.gl, m = this.pickMesh ?? this.mesh, d = this.dpr;
    if (!m) return null;
    this.ensurePickTarget();
    const x0 = Math.max(0, Math.floor(b.x * d) - 3), y0 = Math.max(0, Math.floor(this.pickH - (b.y + b.h) * d) - 3);
    const w = Math.min(this.pickW, Math.ceil((b.x + b.w) * d) + 4) - x0, h = Math.min(this.pickH, Math.ceil(this.pickH - b.y * d) + 4) - y0;
    if (w <= 0 || h <= 0) return null;
    const vp = this.camera.viewProj();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.viewport(0, 0, this.pickW, this.pickH);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    const read = (prog: typeof this.deep) => {
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(prog.p);
      if (prog.u.uKind) gl.uniform1f(prog.u.uKind, 1);
      this.drawMeshSolid(prog, m, vp);
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    };
    const ids = read(this.pickSolid), deep = read(this.deep);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.pickDirty = true;
    const s = this.section;
    return new Seen(ids, deep, x0, y0, w, h, this.pickH, d, this.camera, s && { normal: s.normal, at: this.cutAt(s) });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
  }
}
