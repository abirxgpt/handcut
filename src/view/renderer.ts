import type { Groove } from '../audio/groove';
import type { PersonMask } from '../hands/tracker';
import { fit, type Layout } from './layout';
import { BONE, BONE_VERTEX, COVER, INK, RECORD, SOFTEN } from './shaders';

const MEMORY = 64; // pictures kept, about two seconds: as far as the portrait can be pulled back
const INK_W = 448;
const INK_H = 336;
const SOFT_W = 40;
const SOFT_H = 30;
const BONES: [number, number, number][] = [
  // from, to, thickness in hand sizes
  [0, 1, 0.16],
  [1, 2, 0.13],
  [2, 3, 0.1],
  [3, 4, 0.085],
  [0, 5, 0.17],
  [5, 6, 0.095],
  [6, 7, 0.085],
  [7, 8, 0.075],
  [5, 9, 0.14],
  [0, 9, 0.2],
  [9, 10, 0.095],
  [10, 11, 0.085],
  [11, 12, 0.075],
  [9, 13, 0.14],
  [0, 13, 0.18],
  [13, 14, 0.09],
  [14, 15, 0.08],
  [15, 16, 0.07],
  [13, 17, 0.13],
  [0, 17, 0.16],
  [17, 18, 0.08],
  [18, 19, 0.07],
  [19, 20, 0.065],
];

export interface DrawnHand {
  /** 21 x, y pairs in CSS pixels. */
  points: Float32Array;
  size: number;
  /** The hand on the record glows hot, the other one cool. */
  hot: boolean;
  strength: number;
}

export interface Frame {
  /** Position on the record, in turns. */
  turns: number;
  /** CSS pixels from the middle. */
  needle: number;
  glow: number;
  wobble: number;
  reveal: number;
  /** Seconds the middle of the portrait and the whole portrait lag behind the camera. */
  lagMiddle: number;
  lagAll: number;
  hands: DrawnHand[];
  now: number;
}

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
export const COLOURS = { bone: '#f2efe6', black: '#0b0b0d', hot: '#ff5a2c', cool: '#ffc629' };

export class NoGraphics extends Error {}

type Uniforms = Record<string, WebGLUniformLocation | null>;
interface Program {
  id: WebGLProgram;
  at: Uniforms;
}

/** Draws the record. Everything it needs arrives in `picture` (camera), `press` (the sound) and `draw` (this moment). */
export class Renderer {
  /** Device pixels per CSS pixel; lowered by the page when the computer cannot keep up. */
  ratio = 1;
  lost = false;

  private gl: WebGL2RenderingContext;
  private soften!: Program;
  private ink!: Program;
  private bone!: Program;
  private record!: Program;
  private camera!: WebGLTexture;
  private person!: WebGLTexture;
  private memory!: WebGLTexture;
  private groove!: WebGLTexture;
  private paper!: WebGLTexture;
  private soft!: [Target, Target];
  private handMask!: Target;
  private inkTarget!: WebGLFramebuffer;
  private corners!: WebGLBuffer;
  private bones!: WebGLBuffer;
  private boneArray!: WebGLVertexArrayObject;
  private readonly empty: { rows: number; loop: boolean } = { rows: 1, loop: true };
  private pressed: { rows: number; loop: boolean } = this.empty;
  private layout: Layout | undefined;
  private aspect = 4 / 3;
  private head = 0;
  private headTime = 0;
  private interval = 1 / 30;
  private levels: [number, number] = [0.05, 0.75];
  private hasPerson = 0;
  private personWant = 0;
  private count = 0;
  private readonly boneData = new Float32Array(BONES.length * 2 * 7);
  private label: TexImageSource | undefined;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new NoGraphics('This browser cannot draw the record. Try a recent Chrome, Edge, Firefox or Safari.');
    this.gl = gl;
    this.build();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.build();
      if (this.label) this.print(this.label);
      if (this.layout) this.resize(this.layout);
      this.lost = false;
    });
  }

  /** True on a computer without a working graphics card, where the processor draws everything. */
  get software() {
    const info = this.gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(this.gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    return /swiftshader|llvmpipe|software|basic render|warp/i.test(name);
  }

  resize(layout: Layout) {
    this.layout = layout;
    // even numbers, because video cannot be recorded in odd sizes
    const w = Math.max(2, Math.round((layout.width * this.ratio) / 2) * 2);
    const h = Math.max(2, Math.round((layout.height * this.ratio) / 2) * 2);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const mw = Math.max(2, Math.round(layout.width / 2));
    const mh = Math.max(2, Math.round(layout.height / 2));
    if (this.handMask.width !== mw || this.handMask.height !== mh) this.handMask = this.target(mw, mh, this.handMask);
  }

  /** The label. */
  print(source: TexImageSource) {
    const { gl } = this;
    this.label = source;
    gl.bindTexture(gl.TEXTURE_2D, this.paper);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }

  /** The sound, as the shape of the groove. */
  press({ data, width, rows, loop }: Groove) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.groove);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, width, rows, 0, gl.RG, gl.UNSIGNED_BYTE, data);
    this.pressed = { rows, loop };
  }

  /** A new camera picture. */
  picture(source: TexImageSource, aspect: number, time: number, interval: number) {
    const { gl } = this;
    if (this.lost) return;
    if (aspect > 0) this.aspect = aspect;
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.camera);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    gl.useProgram(this.soften.id);
    gl.uniform2f(this.soften.at.uStep, 1 / SOFT_W, 1 / SOFT_H);
    this.pass(this.soft[0]);
    gl.bindTexture(gl.TEXTURE_2D, this.soft[0].texture);
    this.pass(this.soft[1]);
    if (this.count++ % 12 === 0) this.measure();

    this.head++;
    this.headTime = time;
    this.interval = interval;
    this.hasPerson += (this.personWant - this.hasPerson) * 0.08;
    gl.useProgram(this.ink.id);
    gl.uniform2f(this.ink.at.uSize, INK_W, INK_H);
    gl.uniform2f(this.ink.at.uLevels, this.levels[0], this.levels[1]);
    gl.uniform1f(this.ink.at.uHasPerson, this.hasPerson);
    this.bind(this.ink, 'uFrom', 0, this.camera);
    this.bind(this.ink, 'uSoft', 1, this.soft[1].texture);
    this.bind(this.ink, 'uPerson', 2, this.person);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.inkTarget);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.memory, 0, this.head % MEMORY);
    gl.viewport(0, 0, INK_W, INK_H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Who is in front of the camera. Without it, the whole room is engraved. */
  mask({ mask, width, height }: PersonMask) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.person);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, mask);
    this.personWant = 1;
  }

  draw(f: Frame) {
    const { gl, layout, record } = this;
    if (!layout || this.lost) return;
    this.drawHands(f.hands, layout);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(record.id);
    const k = this.ratio;
    const u = record.at;
    const whole = Math.floor(f.turns);
    const m = fit(layout, this.aspect);
    gl.uniform2f(u.uSize, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.uCentre, layout.x * k, (layout.height - layout.y) * k);
    gl.uniform1f(u.uPitch, layout.pitch * k);
    gl.uniform1f(u.uNeedle, f.needle * k);
    gl.uniform1f(u.uLabel, layout.label * k);
    gl.uniform1f(u.uTurnsAtNeedle, this.pressed.loop ? whole % this.pressed.rows : whole);
    gl.uniform1f(u.uPhase, f.turns - whole);
    gl.uniform1f(u.uRows, this.pressed.rows);
    gl.uniform1f(u.uLoop, this.pressed.loop ? 1 : 0);
    gl.uniform1f(u.uWobble, f.wobble);
    gl.uniform1f(u.uGlow, f.glow);
    gl.uniform1f(u.uReveal, f.reveal);
    gl.uniform1f(u.uSpan, layout.span);
    gl.uniform1f(u.uTime, f.now % 1000);
    gl.uniform4f(u.uFit, m.scaleX / this.canvas.width, m.scaleY / this.canvas.height, m.x, m.y);
    const since = Math.min(1, Math.max(0, (f.now - this.headTime) / this.interval));
    gl.uniform2f(u.uMemory, MEMORY * 4 + (this.head % MEMORY) - 1 + since, MEMORY);
    const most = MEMORY - 4;
    const all = Math.min(most, f.lagAll / this.interval);
    gl.uniform2f(u.uLag, Math.min(most - all, f.lagMiddle / this.interval), all);
    gl.uniform3f(u.uBone, ...rgb(COLOURS.bone));
    gl.uniform3f(u.uBlack, ...rgb(COLOURS.black));
    gl.uniform3f(u.uHot, ...rgb(COLOURS.hot));
    gl.uniform3f(u.uCool, ...rgb(COLOURS.cool));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.memory);
    gl.uniform1i(u.uInk, 0);
    this.bind(record, 'uGroove', 1, this.groove);
    this.bind(record, 'uHands', 2, this.handMask.texture);
    this.bind(record, 'uPaper', 3, this.paper);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  private drawHands(hands: DrawnHand[], { width, height }: Layout) {
    const { gl, boneData } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.handMask.buffer);
    gl.viewport(0, 0, this.handMask.width, this.handMask.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const shown = hands.slice(0, 2);
    if (!shown.length) return;
    let i = 0;
    for (const { points, size, hot, strength } of shown)
      for (const [a, b, thick] of BONES) {
        boneData.set(
          [
            points[a * 2],
            points[a * 2 + 1],
            points[b * 2],
            points[b * 2 + 1],
            thick * size,
            hot ? strength : 0,
            hot ? 0 : strength,
          ],
          i,
        );
        i += 7;
      }
    gl.useProgram(this.bone.id);
    gl.uniform2f(this.bone.at.uSize, width, height);
    gl.bindVertexArray(this.boneArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bones);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, boneData.subarray(0, i));
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, i / 7);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /** Finds the darkest and brightest parts of the picture, so that a dim room still gives a clear portrait. */
  private measure() {
    const { gl } = this;
    const pixels = new Uint8Array(SOFT_W * SOFT_H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.soft[0].buffer);
    gl.readPixels(0, 0, SOFT_W, SOFT_H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const light: number[] = [];
    for (let i = 0; i < pixels.length; i += 4) light.push(pixels[i] / 255);
    light.sort((a, b) => a - b);
    const low = light[Math.floor(light.length * 0.06)];
    const high = light[Math.floor(light.length * 0.96)];
    const speed = this.count < 30 ? 1 : 0.2;
    this.levels[0] += (low * 0.9 - this.levels[0]) * speed;
    this.levels[1] += (Math.max(high, low + 0.14) * 1.04 - this.levels[1]) * speed;
  }

  private bind(program: Program, name: string, unit: number, texture: WebGLTexture) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(program.at[name], unit);
  }

  private pass(to: Target) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.buffer);
    gl.viewport(0, 0, to.width, to.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private program(vertex: string, fragment: string, attributes: string[] = []): Program {
    const { gl } = this;
    const id = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new NoGraphics('The graphics driver refused to start.');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new NoGraphics(`Shader: ${gl.getShaderInfoLog(shader)}`);
      gl.attachShader(id, shader);
    }
    for (const [i, name] of attributes.entries()) gl.bindAttribLocation(id, i, name);
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost())
      throw new NoGraphics(`Program: ${gl.getProgramInfoLog(id)}`);
    const at: Uniforms = {};
    const count = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(id, i)?.name;
      if (name) at[name] = gl.getUniformLocation(id, name);
    }
    return { id, at };
  }

  private texture(filter: number) {
    const { gl } = this;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(width: number, height: number, old?: Target): Target {
    const { gl } = this;
    if (old) {
      gl.deleteTexture(old.texture);
      gl.deleteFramebuffer(old.buffer);
    }
    const texture = this.texture(gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, buffer, width, height };
  }

  private build() {
    const { gl } = this;
    this.soften = this.program(COVER, SOFTEN);
    this.ink = this.program(COVER, INK);
    this.bone = this.program(BONE_VERTEX, BONE, ['aCorner', 'aBone', 'aKind']);
    this.record = this.program(COVER, RECORD);
    this.camera = this.texture(gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.person = this.texture(gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
    this.paper = this.texture(gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 90, 44, 255]));
    this.groove = this.texture(gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([128, 0]));
    this.pressed = this.empty;
    this.soft = [this.target(SOFT_W, SOFT_H), this.target(SOFT_W, SOFT_H)];
    this.handMask = this.target(2, 2);

    this.memory = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.memory);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, INK_W, INK_H, MEMORY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.inkTarget = gl.createFramebuffer();

    this.boneArray = gl.createVertexArray();
    gl.bindVertexArray(this.boneArray);
    this.corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.bones = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bones);
    gl.bufferData(gl.ARRAY_BUFFER, this.boneData.byteLength, gl.DYNAMIC_DRAW);
    for (const [at, size, offset] of [
      [1, 4, 0],
      [2, 3, 16],
    ]) {
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 28, offset);
      gl.vertexAttribDivisor(at, 1);
    }
    gl.bindVertexArray(null);
  }
}

interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}
