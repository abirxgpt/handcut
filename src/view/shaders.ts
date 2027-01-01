/** Draws one triangle that covers the whole screen. */
export const COVER = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Shrinks and blurs the camera picture, to learn how bright each neighbourhood is. */
export const SOFTEN = /* glsl */ `#version 300 es
precision mediump float;
uniform sampler2D uFrom;
uniform vec2 uStep;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy * uStep.xy;
  vec3 k = vec3(0.299, 0.587, 0.114);
  float s = 0.0;
  for (int y = -2; y <= 2; y++)
    for (int x = -2; x <= 2; x++) s += dot(texture(uFrom, uv + vec2(x, y) * uStep * 0.9).rgb, k);
  o = vec4(vec3(s / 25.0), 1.0);
}`;

/**
 * Turns a camera picture into how much ink each spot of the engraving gets, 0 to 1. Faces need their own light and
 * shade, whatever the room looks like, so each spot is measured against its surroundings and not against the room.
 */
export const INK = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uSoft;
uniform sampler2D uPerson;
uniform vec2 uSize;
uniform vec2 uLevels;
uniform float uHasPerson;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 k = vec3(0.299, 0.587, 0.114);
  vec2 px = 1.0 / uSize;
  float fine = dot(texture(uFrom, uv).rgb, k);
  float near = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854;
    near += dot(texture(uFrom, uv + vec2(cos(a), sin(a)) * px * 3.5).rgb, k);
  }
  near /= 8.0;
  float wide = texture(uSoft, uv).r;
  float level = clamp((fine - uLevels.x) / max(0.08, uLevels.y - uLevels.x), 0.0, 1.0);
  float local = (fine - wide) * 1.25 + (fine - near) * 3.2;
  float ink = clamp(pow(level, 1.18) * 0.8 + local * smoothstep(0.0, 0.18, level + 0.05), 0.0, 1.0);
  float person = mix(1.0, smoothstep(0.25, 0.75, texture(uPerson, uv).r), uHasPerson);
  ink *= mix(0.1, 1.0, person);
  o = vec4(ink, 0.0, 0.0, 1.0);
}`;

/** One finger bone: a soft capsule between two joints. */
export const BONE_VERTEX = /* glsl */ `#version 300 es
in vec2 aCorner;
in vec4 aBone;
in vec3 aKind;
uniform vec2 uSize;
out vec2 vAt;
flat out vec4 vBone;
flat out vec3 vKind;
void main() {
  vec2 a = aBone.xy;
  vec2 b = aBone.zw;
  float r = aKind.x * 1.5;
  vec2 along = b - a;
  float len = length(along);
  along = len > 0.01 ? along / len : vec2(1.0, 0.0);
  vec2 across = vec2(-along.y, along.x);
  vec2 p = (aCorner.x < 0.0 ? a - along * r : b + along * r) + across * aCorner.y * r;
  vAt = p;
  vBone = aBone;
  vKind = aKind;
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0);
}`;

export const BONE = /* glsl */ `#version 300 es
precision highp float;
in vec2 vAt;
flat in vec4 vBone;
flat in vec3 vKind;
out vec4 o;
void main() {
  vec2 a = vBone.xy;
  vec2 b = vBone.zw - a;
  float t = clamp(dot(vAt - a, b) / max(1e-4, dot(b, b)), 0.0, 1.0);
  float d = length(vAt - a - b * t) / vKind.x;
  float v = smoothstep(1.35, 0.85, d);
  // blue is highest along the bone and lowest between two fingers, which keeps them apart in the engraving
  o = vec4(v * vKind.y, v * vKind.z, max(0.0, 1.0 - d * 0.85) * max(vKind.y, vKind.z), 1.0);
}`;

/**
 * The record. Everything on the screen is one line: a spiral from the edge to the label. Its thickness is the
 * camera picture, its wiggle is the sound that is really at that spot, and it turns as the record turns.
 */
export const RECORD = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;

uniform vec2 uSize;        // pixels
uniform vec2 uCentre;      // pixels, from the bottom left
uniform float uPitch;      // pixels between two turns of the groove
uniform float uNeedle;     // pixels from the centre
uniform float uLabel;      // radius of the label in pixels
uniform float uTurnsAtNeedle; // position on the record in turns, whole part
uniform float uPhase;         // and the rest, 0 to 1
uniform float uRows;       // turns stored in the groove picture
uniform float uLoop;       // 1 when every turn repeats the first rows
uniform float uWobble;     // how far the sound pushes the line, in pitches
uniform float uGlow;       // how brightly the last turn still shines
uniform float uReveal;     // 0 to 1: how much of the record has been cut
uniform float uSpan;       // turns from the outer corner to the label
uniform float uTime;
uniform vec4 uFit;         // page to camera: scale x, y and offset x, y
uniform vec2 uMemory;      // newest picture (with fraction) and number of pictures kept
uniform vec2 uLag;         // how many pictures the middle and the whole portrait lag behind
uniform vec3 uBone;
uniform vec3 uBlack;
uniform vec3 uHot;
uniform vec3 uCool;
uniform sampler2DArray uInk;
uniform sampler2D uGroove;
uniform sampler2D uHands;
uniform sampler2D uPaper;
out vec4 o;

const float TAU = 6.28318530718;

vec2 groove(float turns) {
  float n = uTurnsAtNeedle + floor(turns);
  float row = uLoop > 0.5 ? mod(n, uRows) : n;
  if (row < 0.0 || row >= uRows) return vec2(0.0);
  float w = float(textureSize(uGroove, 0).x);
  float x = fract(turns) * w;
  vec2 a = texelFetch(uGroove, ivec2(int(x), int(row)), 0).rg;
  vec2 b = texelFetch(uGroove, ivec2(min(int(x) + 1, int(w) - 1), int(row)), 0).rg;
  vec2 v = mix(a, b, fract(x));
  return vec2(v.x * 2.0 - 1.0, v.y);
}

float ink(vec2 page, float lag) {
  vec2 uv = page * uFit.xy + uFit.zw;
  vec2 edge = smoothstep(vec2(-0.01), vec2(0.03), uv) * smoothstep(vec2(1.01), vec2(0.97), uv);
  float at = uMemory.x - lag;
  float a = floor(at);
  float n = uMemory.y;
  float p = texture(uInk, vec3(uv, mod(a, n))).r;
  float q = texture(uInk, vec3(uv, mod(a + 1.0, n))).r;
  return mix(p, q, at - a) * edge.x * edge.y;
}

float noise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 q = gl_FragCoord.xy - uCentre;
  float r = length(q);
  float a = atan(q.y, q.x);
  float phi = (a < 0.0 ? a + TAU : a) / TAU; // in turns, against the clock from the needle

  /* the label turns with the record */
  float paper = uLabel * 1.42;
  vec3 colour = uBlack;
  float turn = (uPhase) * TAU;
  if (r < paper) {
    float c = cos(turn);
    float s = sin(turn);
    vec2 uv = vec2(c * q.x - s * q.y, s * q.x + c * q.y) / paper * 0.5 + 0.5;
    vec4 t = texture(uPaper, vec2(uv.x, 1.0 - uv.y));
    colour = mix(uBlack, t.rgb, t.a * smoothstep(paper, paper - 1.5, r));
  }

  /* which turn of the groove is this, and how far from its middle */
  float s = (uNeedle - r) / uPitch - phi;
  float n = floor(s + 0.5);
  float ahead = n + phi;                  // turns until this spot reaches the needle
  vec2 sound = groove(uPhase + ahead);
  float d = s - n - sound.x * uWobble;

  /* the portrait, read on the line itself so the line has even edges */
  vec2 on = uCentre + q * ((r + (s - n) * uPitch) / max(r, 1.0));
  float depth = 1.0 - clamp(r / (min(uSize.x, uSize.y) * 0.75), 0.0, 1.0);
  float shade = ink(vec2(on.x, uSize.y - on.y), uLag.y + uLag.x * depth);

  /* the head that cuts the record travels inwards once, when a new picture goes on */
  float corner = length(max(uCentre, uSize - uCentre));
  float cutTurns = (corner - r) / uPitch + phi;
  float head = uReveal * (uSpan + 6.0) - cutTurns;
  float cut = smoothstep(0.0, 2.5, head);
  float spark = uReveal < 1.0 ? exp(-abs(head) * 1.4) : 0.0;

  float heat = ahead < 0.0 ? exp(ahead * 1.5) * uGlow : 0.0;
  vec3 hand = texture(uHands, gl_FragCoord.xy / uSize).rgb;
  float hot = smoothstep(0.1, 0.5, hand.r);
  float cool = smoothstep(0.1, 0.5, hand.g);

  /* light on vinyl: two bright wedges that stay put while the record turns */
  float gleam = pow(abs(cos(a - 2.18)), 26.0) + 0.55 * pow(abs(cos(a - 0.72)), 60.0);

  float ease = shade * shade * (3.0 - 2.0 * shade);
  float half_ = mix(0.045, 0.43, mix(shade, ease, 0.5)) * mix(0.35, 1.0, cut);
  half_ += sound.y * 0.035 + heat * 0.07 + gleam * 0.02 + spark * 0.2;
  half_ = max(half_, max(hot, cool) * (0.06 + 0.2 * hand.b));
  half_ = min(half_, 0.47);
  float soft = 0.62 / uPitch;
  float line = smoothstep(half_ + soft, half_ - soft, abs(d));
  line *= min(1.0, half_ / soft * 1.25);

  vec3 tint = uBone * (0.58 + 0.42 * shade + gleam * 0.34);
  tint = mix(tint, uHot, clamp(heat * 0.95 + spark, 0.0, 1.0));
  tint = mix(tint, uCool, cool);
  tint = mix(tint, uHot * 1.06, hot);
  float groovy = smoothstep(paper - 1.0, paper + 1.0, r) * smoothstep(-0.5, 0.5, (r - paper) / uPitch);
  colour = mix(colour, tint, line * groovy);
  colour += uBone * gleam * 0.022 * groovy;

  /* the needle */
  vec2 tip = vec2(uNeedle, 0.0);
  float dot_ = length(q - tip);
  float arm = smoothstep(1.1, 0.2, abs(q.y)) * step(uNeedle, q.x) * 0.55;
  colour = mix(colour, uHot, max(arm * uGlow, smoothstep(5.0, 3.8, dot_)));
  colour += uHot * exp(-dot_ * 0.07) * 0.3 * uGlow;

  colour += (noise(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.022;
  o = vec4(colour, 1.0);
}`;
