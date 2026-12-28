// The pictures behind sketches, each a flat rectangle in its sketch's plane. Parts in front of one hide it, as they do the
// sketch's lines, and it's never picked.
import type { V3 } from './math';

export interface PicturePlace { hash: string; /** Bottom left, bottom right, top right, top left. */ corners: V3[]; opacity: number }

const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aAt;
uniform mat4 uVP;
out vec2 vAt;
void main(){ vAt = aAt; gl_Position = uVP * vec4(aPos, 1.0); }`;
const FS = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uPicture;
uniform float uAlpha;
out vec4 o;
void main(){ o = texture(uPicture, vAt) * uAlpha; }`;

export class Pictures {
  private prog: { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> } | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buf: WebGLBuffer | null = null;
  private textures = new Map<string, WebGLTexture | null>();
  private list: PicturePlace[] = [];
  /** How far they reach from the model's origin. */
  reach = 0;

  constructor(private gl: WebGL2RenderingContext, private compile: (gl: WebGL2RenderingContext, vs: string, fs: string) => { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }, private load: (hash: string, longest: number) => Promise<ImageBitmap | null>, private loaded: () => void) {}

  set(list: PicturePlace[]) {
    const gl = this.gl, used = new Set(list.map((p) => p.hash));
    this.list = list;
    this.reach = Math.max(0, ...list.flatMap((p) => p.corners.map((c) => Math.hypot(...c))));
    for (const [hash, t] of this.textures) if (!used.has(hash)) { gl.deleteTexture(t); this.textures.delete(hash); }
    for (const hash of used) if (!this.textures.has(hash)) {
      this.textures.set(hash, null);
      void this.load(hash, gl.getParameter(gl.MAX_TEXTURE_SIZE)).then((image) => {
        // It may have gone from view meanwhile, and even come back, and then the first one to be there counts.
        if (image && this.textures.get(hash) === null) { this.textures.set(hash, this.textureOf(image)); this.loaded(); }
        image?.close();
      });
    }
  }

  private textureOf(image: ImageBitmap) {
    const gl = this.gl, t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return t;
  }

  /** The room they take, if there are any. */
  box(): [V3, V3] | null {
    const all = this.list.flatMap((p) => p.corners);
    return all.length ? [[0, 1, 2].map((k) => Math.min(...all.map((c) => c[k]))) as V3, [0, 1, 2].map((k) => Math.max(...all.map((c) => c[k]))) as V3] : null;
  }

  /** Whether all of them are there to be drawn. */
  ready = () => this.list.every((p) => this.textures.get(p.hash));

  /** Over what's drawn solid so far, with blending on and the depths left as they are, both of which it leaves so. */
  draw(vp: Float32Array) {
    if (!this.list.some((p) => this.textures.get(p.hash))) return;
    const gl = this.gl;
    this.prog ??= this.compile(gl, VS, FS);
    if (!this.vao) {
      this.vao = gl.createVertexArray();
      this.buf = gl.createBuffer();
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    }
    gl.useProgram(this.prog.p);
    gl.uniformMatrix4fv(this.prog.u.uVP, false, vp);
    gl.uniform1i(this.prog.u.uPicture, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    // Its colors have their own see-through parts in them already.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const { hash, corners: [a, b, c, d], opacity } of this.list) {
      const t = this.textures.get(hash);
      if (!t) continue;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1f(this.prog.u.uAlpha, opacity);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...a, 0, 1, ...b, 1, 1, ...d, 0, 0, ...c, 1, 0]), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
}
